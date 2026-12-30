import express from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { domainToASCII } from 'node:url';
import { z } from 'zod';
import { digest, newToken, now } from './store.js';
import { panel, PanelError } from './providers.js';

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const label = z.string().trim().min(1, '请填写名称').max(80, '名称最多 80 字');
const code = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, '套餐编码需为 2–40 位小写字母、数字或连字符');
const positive = z.number().int().min(1).max(1000000);
const externalId = z.string().trim().regex(/^[\w.:-]{1,80}$/, '业务编号格式不正确');
const validDate = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const future = validDate.refine((value) => value > now(), '到期时间必须晚于当前时间');
const domain = z.string().trim().max(253)
  .refine((value) => !/[/:@?#\\%\s]/u.test(value), '请输入域名，去除路径、端口和协议')
  .transform((value) => domainToASCII(value).toLowerCase().replace(/\.$/, ''))
  .refine((value) => value.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/i.test(value), '请填写有效的完整域名');
const nodeInput = z.object({
  name: label, provider: z.enum(['easypanel', 'baota']), region: label, url: z.url(),
  secret: z.string().trim().min(1).max(512).optional(), capacity: positive, enabled: z.boolean(),
  siteRoot: z.string().regex(/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/, '请输入 Linux 绝对目录').default('/www/wwwroot'),
  ftpHost: domain.optional(), ftpPort: z.number().int().min(1).max(65535).default(21),
});
const planInput = z.object({
  name: label, code, nodeId: positive, storage: positive, traffic: positive, price: z.number().int().min(0).max(10000000),
  template: z.string().regex(/^\d{1,9}$/, '请输入数字格式的上游模板'), enabled: z.boolean(),
});
const resellerInput = z.object({
  name: label, email: z.email(), quota: positive, enabled: z.boolean(), planIds: z.array(positive).max(1000),
});
const hostInput = z.object({ externalId, domain, planCode: code, expiresAt: future, resellerId: positive.optional() });
const renewInput = z.object({ expiresAt: future });
const resolutionInput = z.object({ applied: z.boolean(), remoteId: z.string().regex(/^[1-9]\d{0,14}$/).optional() });
const hostSelect = `SELECT h.id,h.resellerId,h.externalId,h.planId,h.nodeId,h.domain,h.username,h.status,h.pending,
  (h.password IS NOT NULL AND h.remoteId IS NOT NULL AND h.status IN ('active','suspended')) AS hasCredentials,
  h.expiresAt,h.createdAt,h.error,p.name AS planName,p.code AS planCode,n.provider,n.name AS nodeName,r.name AS resellerName
  FROM hosts h JOIN plans p ON p.id=h.planId JOIN nodes n ON n.id=h.nodeId LEFT JOIN resellers r ON r.id=h.resellerId`;
const planSelect = `SELECT p.*,n.provider,n.name AS nodeName FROM plans p JOIN nodes n ON n.id=p.nodeId`;
const targetStatus = { create: 'active', suspend: 'suspended', resume: 'active', terminate: 'terminated' };

function read(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(422, result.error.issues[0].message);
  return result.data;
}

export function createApi({ store, demo, adminToken, allowHttp }) {
  const { db, seal, unseal, transaction } = store;
  const router = express.Router();
  const adminHash = Buffer.from(digest(adminToken), 'hex');
  const getNode = (id) => db.prepare('SELECT * FROM nodes WHERE id=?').get(id);
  const nodeView = (id) => db.prepare(`
    SELECT n.id,n.name,n.provider,n.region,n.url,n.capacity,n.enabled,n.status,n.checkedAt,n.siteRoot,n.ftpHost,n.ftpPort,
    (SELECT count(*) FROM hosts h WHERE h.nodeId=n.id AND h.status!='terminated') AS used FROM nodes n WHERE n.id=?`).get(id);
  const hostView = (id) => db.prepare(hostSelect + ' WHERE h.id=?').get(id);
  const getReseller = (id) => db.prepare('SELECT * FROM resellers WHERE id=?').get(id);
  const planIds = (id) => db.prepare('SELECT planId FROM reseller_plans WHERE resellerId=? ORDER BY planId').all(id).map((row) => row.planId);
  const used = (id) => db.prepare("SELECT count(*) AS total FROM hosts WHERE resellerId=? AND status!='terminated'").get(id).total;
  const log = (actor, action, target, result, resellerId = actor.id) =>
    db.prepare('INSERT INTO activity (action,target,actor,resellerId,result,createdAt) VALUES (?,?,?,?,?,?)')
      .run(action, target, actor.name, resellerId ?? null, result, now());

  function accessibleHosts(actor) {
    return actor.role === 'admin'
      ? db.prepare(hostSelect + ' ORDER BY h.id DESC').all()
      : db.prepare(hostSelect + ' WHERE h.resellerId=? ORDER BY h.id DESC').all(actor.id);
  }
  function accessiblePlans(actor) {
    if (actor.role === 'admin') return db.prepare(planSelect + ' ORDER BY p.id').all();
    return db.prepare(planSelect + ` JOIN reseller_plans rp ON rp.planId=p.id
      WHERE rp.resellerId=? AND p.enabled=1 AND n.enabled=1 ORDER BY p.id`).all(actor.id);
  }
  function connection(node) {
    return { ...node, secret: unseal(node.secret) };
  }
  function resellerView(item) {
    const { id, name, email, quota, enabled, tokenHint } = item;
    return { id, name, email, quota, enabled, tokenHint, used: used(id), planIds: planIds(id) };
  }
  function owned(actor, reference) {
    const host = db.prepare('SELECT * FROM hosts WHERE ownerKey=? AND externalId=?').get('reseller:' + actor.id, reference);
    if (!host) throw new ApiError(404, '找不到此业务编号');
    return host;
  }
  function byId(actor, id) {
    const host = db.prepare('SELECT * FROM hosts WHERE id=?').get(id);
    if (!host || (actor.role !== 'admin' && host.resellerId !== actor.id)) throw new ApiError(404, '找不到此主机');
    return host;
  }
  function record(id) {
    const host = hostView(id);
    return host;
  }
  function credentials(host) {
    if (!host.password || host.status === 'terminated' || !host.remoteId) throw new ApiError(404, '该主机没有可用的面板凭据');
    const node = getNode(host.nodeId);
    const data = { username: host.username, password: unseal(host.password) };
    return node.provider === 'easypanel'
      ? { ...data, type: 'easypanel', panelUrl: node.url + '/vhost/' }
      : { ...data, type: 'ftps', hostname: node.ftpHost, port: node.ftpPort };
  }

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && !req.is('application/json')) return next(new ApiError(415, '请提交 application/json'));
    const token = req.get('authorization')?.match(/^Bearer ([\w-]{1,200})$/i)?.[1];
    if (token) {
      const tokenHash = digest(token);
      if (timingSafeEqual(Buffer.from(tokenHash, 'hex'), adminHash)) {
        req.actor = { role: 'admin', name: '管理员', id: null };
      } else {
        const reseller = db.prepare('SELECT id,name FROM resellers WHERE tokenHash=? AND enabled=1').get(tokenHash);
        if (reseller) req.actor = { ...reseller, role: 'reseller' };
      }
    } else if (demo && !req.get('authorization')) {
      req.actor = { role: 'admin', name: '管理员', id: null };
    }
    if (!req.actor) return next(new ApiError(401, '令牌无效或分销商已停用'));
    return next();
  });
  router.use(express.json({ limit: '24kb' }));

  function admin(req, res, next) {
    if (req.actor.role !== 'admin') return next(new ApiError(403, '需要管理员权限'));
    next();
  }
  function reseller(req, res, next) {
    if (req.actor.role !== 'reseller') return next(new ApiError(403, '请使用分销商令牌'));
    next();
  }
  router.get('/me', (req, res) => res.json({ ...req.actor, demo }));
  router.get('/overview', (req, res) => {
    const actor = req.actor;
    const hosts = accessibleHosts(actor);
    const plans = accessiblePlans(actor);
    const nodes = actor.role === 'admin'
      ? db.prepare('SELECT id FROM nodes ORDER BY id').all().map(({ id }) => nodeView(id)) : [];
    const resellers = actor.role === 'admin'
      ? db.prepare('SELECT * FROM resellers ORDER BY id').all().map(resellerView) : [];
    const activity = actor.role === 'admin'
      ? db.prepare('SELECT * FROM activity ORDER BY createdAt DESC,id DESC LIMIT 150').all()
      : db.prepare('SELECT * FROM activity WHERE resellerId=? ORDER BY createdAt DESC,id DESC LIMIT 150').all(actor.id);
    res.json({ hosts, plans, nodes, resellers, activity });
  });

  function saveNode(req, res) {
    const id = req.params.id ? read(z.coerce.number().pipe(positive), req.params.id) : null;
    const value = read(nodeInput, req.body);
    const previous = id ? getNode(id) : null;
    if (id && !previous) throw new ApiError(404, '找不到节点');
    const url = new URL(value.url);
    if ((!demo && !allowHttp && url.protocol !== 'https:') || !['http:', 'https:'].includes(url.protocol)
      || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new ApiError(422, '请输入纯面板地址，格式为 https://域名:端口');
    }
    if (!previous && !value.secret && !demo) throw new ApiError(422, '请填写节点 API 密钥');
    if (previous && previous.provider !== value.provider && db.prepare('SELECT 1 FROM plans WHERE nodeId=?').get(id)) {
      throw new ApiError(409, '已有套餐的节点不能更改面板类型');
    }
    if (previous && db.prepare("SELECT 1 FROM hosts WHERE nodeId=? AND status!='terminated'").get(id)
      && (previous.url !== url.origin || previous.provider !== value.provider || previous.siteRoot !== value.siteRoot)) {
      throw new ApiError(409, '已有主机的节点不能更改面板类型、地址或网站根目录');
    }
    const ftpHost = value.provider === 'baota' ? value.ftpHost ?? null : null;
    if (previous?.provider === 'baota' && previous.ftpHost && !ftpHost
      && db.prepare("SELECT 1 FROM hosts WHERE nodeId=? AND password IS NOT NULL AND status!='terminated'").get(id)) {
      throw new ApiError(409, '已有 FTPS 主机，不能清空连接地址');
    }
    const secret = value.secret ? seal(value.secret) : previous?.secret || seal('simulated');
    const values = [value.name, value.provider, value.region, url.origin, secret, value.capacity, +value.enabled, value.siteRoot, ftpHost, value.ftpPort];
    const result = id
      ? db.prepare('UPDATE nodes SET name=?,provider=?,region=?,url=?,secret=?,capacity=?,enabled=?,siteRoot=?,ftpHost=?,ftpPort=? WHERE id=?').run(...values, id)
      : db.prepare('INSERT INTO nodes (name,provider,region,url,secret,capacity,enabled,siteRoot,ftpHost,ftpPort) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...values);
    const nodeId = id ?? Number(result.lastInsertRowid);
    if (previous && (previous.url !== url.origin || previous.provider !== value.provider || value.secret)) {
      db.prepare("UPDATE nodes SET status='unknown', checkedAt=NULL WHERE id=?").run(nodeId);
    }
    log(req.actor, id ? 'updateNode' : 'addNode', value.name, 'success');
    res.status(id ? 200 : 201).json(nodeView(nodeId));
  }
  router.post('/nodes', admin, saveNode);
  router.put('/nodes/:id', admin, saveNode);
  router.post('/nodes/:id/test', admin, async (req, res) => {
    const node = getNode(req.params.id);
    if (!node) throw new ApiError(404, '找不到节点');
    try {
      await panel(node.provider, demo).test(connection(node));
      db.prepare("UPDATE nodes SET status='online',checkedAt=? WHERE id=? AND secret=? AND url=?").run(now(), node.id, node.secret, node.url);
      log(req.actor, 'test', node.name, 'success');
      res.json(nodeView(node.id));
    } catch (error) {
      db.prepare("UPDATE nodes SET status='offline',checkedAt=? WHERE id=? AND secret=? AND url=?").run(now(), node.id, node.secret, node.url);
      log(req.actor, 'test', node.name, 'failed');
      throw error;
    }
  });

  function savePlan(req, res) {
    const value = read(planInput, req.body);
    const id = req.params.id ? read(z.coerce.number().pipe(positive), req.params.id) : null;
    const node = getNode(value.nodeId);
    if (!node) throw new ApiError(422, '请选择有效节点');
    if (node.provider === 'baota' && !/^(00|[1-9]\d)$/.test(value.template)) throw new ApiError(422, '宝塔版本格式应为两位数字，如 82 或 00');
    if (node.provider === 'easypanel' && Number(value.template) < 1) throw new ApiError(422, 'EasyPanel 产品 ID 必须大于 0');
    if (id) {
      const previous = db.prepare('SELECT * FROM plans WHERE id=?').get(id);
      if (!previous) throw new ApiError(404, '找不到套餐');
      if (previous.code !== value.code || previous.nodeId !== value.nodeId) throw new ApiError(409, '已上线的套餐编码和节点保持固定，请创建另一个套餐');
    }
    if (db.prepare('SELECT 1 FROM plans WHERE code=? AND id!=?').get(value.code, id ?? 0)) throw new ApiError(409, '套餐编码已存在');
    const values = [value.name, value.code, value.nodeId, value.storage, value.traffic, value.price, value.template, +value.enabled];
    const result = id
      ? db.prepare('UPDATE plans SET name=?,code=?,nodeId=?,storage=?,traffic=?,price=?,template=?,enabled=? WHERE id=?').run(...values, id)
      : db.prepare('INSERT INTO plans (name,code,nodeId,storage,traffic,price,template,enabled) VALUES (?,?,?,?,?,?,?,?)').run(...values);
    log(req.actor, id ? 'updatePlan' : 'addPlan', value.name, 'success');
    res.status(id ? 200 : 201).json(db.prepare(planSelect + ' WHERE p.id=?').get(id ?? Number(result.lastInsertRowid)));
  }
  router.post('/plans', admin, savePlan);
  router.put('/plans/:id', admin, savePlan);

  function saveReseller(req, res) {
    const value = read(resellerInput, req.body);
    const id = req.params.id ? read(z.coerce.number().pipe(positive), req.params.id) : null;
    if (id && !getReseller(id)) throw new ApiError(404, '找不到分销商');
    const token = id ? null : newToken();
    const savedId = transaction(() => {
      const fields = [value.name, value.email, value.quota, +value.enabled];
      const result = id
        ? db.prepare('UPDATE resellers SET name=?,email=?,quota=?,enabled=? WHERE id=?').run(...fields, id)
        : db.prepare('INSERT INTO resellers (name,email,quota,enabled,tokenHash,tokenHint) VALUES (?,?,?,?,?,?)')
          .run(...fields, digest(token), '···· ' + token.slice(-6));
      const target = id ?? Number(result.lastInsertRowid);
      db.prepare('DELETE FROM reseller_plans WHERE resellerId=?').run(target);
      for (const planId of new Set(value.planIds)) {
        if (!db.prepare('SELECT 1 FROM plans WHERE id=?').get(planId)) throw new ApiError(422, '请选择有效套餐');
        db.prepare('INSERT INTO reseller_plans VALUES (?,?)').run(target, planId);
      }
      log(req.actor, id ? 'updateReseller' : 'addReseller', value.name, 'success');
      return target;
    });
    res.status(id ? 200 : 201).json({ ...resellerView(getReseller(savedId)), ...(token && { token }) });
  }
  router.post('/resellers', admin, saveReseller);
  router.put('/resellers/:id', admin, saveReseller);
  router.post('/resellers/:id/token', admin, (req, res) => {
    const item = getReseller(req.params.id);
    if (!item) throw new ApiError(404, '找不到分销商');
    const token = newToken();
    db.prepare('UPDATE resellers SET tokenHash=?,tokenHint=? WHERE id=?').run(digest(token), '···· ' + token.slice(-6), item.id);
    log(req.actor, 'rotate', item.name, 'success');
    res.json({ token });
  });

  async function provision(actor, value) {
    const resellerId = actor.role === 'reseller' ? actor.id : value.resellerId ?? null;
    const ownerKey = resellerId ? 'reseller:' + resellerId : 'admin';
    const existing = db.prepare('SELECT * FROM hosts WHERE ownerKey=? AND externalId=?').get(ownerKey, value.externalId);
    if (existing) {
      const plan = db.prepare('SELECT code FROM plans WHERE id=?').get(existing.planId);
      if (existing.domain !== value.domain || plan.code !== value.planCode) throw new ApiError(409, '业务编号已用于其他域名或套餐');
      if (existing.pending) throw new ApiError(409, '该业务有进行中或待核对的操作');
      if (existing.status === 'terminated') throw new ApiError(409, '业务已终止，请使用新的业务编号');
      if (existing.status !== 'failed') return { host: record(existing.id), created: false };
    }
    const reserved = transaction(() => {
      const plan = db.prepare('SELECT * FROM plans WHERE code=? AND enabled=1').get(value.planCode);
      if (!plan) throw new ApiError(422, '套餐未上架或编码不存在');
      const node = getNode(plan.nodeId);
      if (!node.enabled) throw new ApiError(409, '节点已停用');
      if (resellerId) {
        const account = getReseller(resellerId);
        if (!account?.enabled || !planIds(resellerId).includes(plan.id)) throw new ApiError(403, '分销商无权开通此套餐');
        if (!existing && used(resellerId) >= account.quota) throw new ApiError(409, '分销商主机额度已用完');
      }
      if (!existing && nodeView(node.id).used >= node.capacity) throw new ApiError(409, '节点主机容量已满');
      if (existing) {
        db.prepare("UPDATE hosts SET pending='create',status='provisioning',expiresAt=?,error=NULL WHERE id=?").run(value.expiresAt, existing.id);
        return { id: existing.id, node, plan, password: existing.password ? unseal(existing.password) : null };
      }
      if (db.prepare("SELECT 1 FROM hosts WHERE domain=? AND status!='terminated'").get(value.domain)) {
        throw new ApiError(409, '该域名已被占用');
      }
      const username = 'hl' + randomBytes(7).toString('hex');
      const password = node.provider === 'easypanel' || node.ftpHost ? 'Hl9' + randomBytes(12).toString('hex') : null;
      const insert = db.prepare(`INSERT INTO hosts (ownerKey,resellerId,externalId,planId,nodeId,domain,username,password,status,pending,expiresAt,createdAt)
        VALUES (?,?,?,?,?,?,?,?,'provisioning','create',?,?)`);
      const { lastInsertRowid } = insert.run(ownerKey, resellerId, value.externalId, plan.id, node.id,
        value.domain, username, password ? seal(password) : null, value.expiresAt, now());
      return { id: Number(lastInsertRowid), node, plan, password };
    });
    const { id, node, plan, password } = reserved;
    const host = byId(actor, id);
    let remoteId;
    try {
      remoteId = await panel(node.provider, demo).create(connection(node), plan, host, password);
    } catch (error) {
      finishFailure(actor, host, 'create', error);
      throw error;
    }
    finishSuccess(actor, host, 'create', remoteId);
    return { host: record(id), created: true };
  }

  function finishFailure(actor, host, operation, error) {
    const uncertain = !(error instanceof PanelError) || error.uncertain;
    const message = error instanceof PanelError ? error.message : '操作结果待核对';
    transaction(() => {
      db.prepare('UPDATE hosts SET status=?,pending=?,error=? WHERE id=?').run(
        operation === 'create' ? 'failed' : host.status, uncertain ? operation : null, message, host.id);
      log(actor, operation, host.domain, uncertain ? 'uncertain' : 'failed', host.resellerId);
    });
  }
  function finishSuccess(actor, host, operation, remoteId = host.remoteId) {
    transaction(() => {
      db.prepare("UPDATE hosts SET status=?,pending=NULL,error=NULL,remoteId=?,password=CASE WHEN ?='terminated' THEN NULL ELSE password END WHERE id=?")
        .run(targetStatus[operation], remoteId ?? null, targetStatus[operation], host.id);
      log(actor, operation, host.domain, 'success', host.resellerId);
    });
  }
  async function operate(actor, host, operation, body) {
    if (host.pending) throw new ApiError(409, '该主机有进行中或待核对的操作');
    if (operation === 'renew') {
      const { expiresAt } = read(renewInput, body);
      if (!['active', 'suspended'].includes(host.status)) throw new ApiError(409, '当前状态不能续费');
      if (host.expiresAt < expiresAt) {
        transaction(() => {
          db.prepare('UPDATE hosts SET expiresAt=? WHERE id=?').run(expiresAt, host.id);
          log(actor, operation, host.domain, 'success', host.resellerId);
        });
      }
      return record(host.id);
    }
    if (!Object.hasOwn(targetStatus, operation) || operation === 'create') throw new ApiError(404, '未知操作');
    if (targetStatus[operation] === host.status) return record(host.id);
    if (host.status === 'failed' && operation === 'terminate') {
      finishSuccess(actor, host, operation);
      return record(host.id);
    }
    if (!['active', 'suspended'].includes(host.status)) throw new ApiError(409, '当前状态不能执行该操作');
    if (operation === 'resume' && host.expiresAt <= now()) throw new ApiError(409, '主机已到期，请先续费');
    const node = getNode(host.nodeId);
    db.prepare('UPDATE hosts SET pending=?,error=NULL WHERE id=?').run(operation, host.id);
    try {
      await panel(node.provider, demo).change(connection(node), host, operation);
    } catch (error) {
      finishFailure(actor, host, operation, error);
      throw error;
    }
    finishSuccess(actor, host, operation);
    return record(host.id);
  }

  router.post('/hosts', async (req, res) => {
    const { host, created } = await provision(req.actor, read(hostInput, req.body));
    res.status(created ? 201 : 200).json(host);
  });
  router.get('/hosts/:id', (req, res) => res.json(record(byId(req.actor, req.params.id).id)));
  router.get('/hosts/:id/credentials', (req, res) => res.json(credentials(byId(req.actor, req.params.id))));
  router.post('/hosts/:id/actions/resolve', admin, (req, res) => {
    const host = byId(req.actor, req.params.id);
    if (!host.pending || !host.error) throw new ApiError(409, '该主机没有待核对的操作');
    const { applied, remoteId } = read(resolutionInput, req.body);
    if (applied) {
      const provider = getNode(host.nodeId).provider;
      const recoveredId = host.pending === 'create' ? (provider === 'easypanel' ? host.username : remoteId) : host.remoteId;
      if (host.pending === 'create' && !recoveredId) throw new ApiError(422, '请填写核对后的宝塔站点 ID');
      finishSuccess(req.actor, host, host.pending, recoveredId);
    } else {
      db.prepare('UPDATE hosts SET pending=NULL,error=NULL WHERE id=?').run(host.id);
    }
    log(req.actor, 'resolve', host.domain, 'success', host.resellerId);
    res.json(record(host.id));
  });
  router.post('/hosts/:id/actions/:action', async (req, res) => res.json(
    await operate(req.actor, byId(req.actor, req.params.id), req.params.action, req.body)));

  router.get('/v1/plans', reseller, (req, res) => {
    res.json(accessiblePlans(req.actor).map(({ code, name, provider, storage, traffic, price }) =>
      ({ code, name, provider, storage, traffic, price })));
  });
  router.post('/v1/services', reseller, async (req, res) => {
    const { host, created } = await provision(req.actor, read(hostInput, req.body));
    res.status(created ? 201 : 200).json(host);
  });
  router.get('/v1/services/:externalId', reseller, (req, res) => res.json(record(owned(req.actor, req.params.externalId).id)));
  router.get('/v1/services/:externalId/credentials', reseller, (req, res) => res.json(credentials(owned(req.actor, req.params.externalId))));
  router.post('/v1/services/:externalId/:action', reseller, async (req, res) => res.json(
    await operate(req.actor, owned(req.actor, req.params.externalId), req.params.action, req.body)));
  router.use((req, res) => res.status(404).json({ message: '接口不存在' }));
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof ApiError) return res.status(error.status).json({ message: error.message });
    if (error instanceof PanelError) {
      return res.status(502).json({ message: error.message, ...(error.uncertain && { requiresReview: true }) });
    }
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'JSON 格式有误' });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: '请求过大' });
    console.error(error.name, error.code ?? '');
    return res.status(500).json({ message: '服务器处理请求失败' });
  });
  return router;
}
