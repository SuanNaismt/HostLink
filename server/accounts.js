import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { digest, newToken, now } from './store.js';

const derive = promisify(scrypt);
const password = z.string().min(12, '密码至少需要 12 个字符').max(128);
const login = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/, '账号需要 3–40 位字母、数字、点、下划线或连字符');
const days = z.number().int().min(1).max(3650);
const count = z.number().int().min(1).max(50);
const id = z.number().int().positive();
const dateAfter = (duration) => new Date(Date.now() + duration * 86400000).toISOString();

async function hashPassword(value) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(value, salt, 32)).toString('hex');
}

async function passwordMatches(value, stored) {
  const [salt, hash] = (stored || '00000000000000000000000000000000:' + '0'.repeat(64)).split(':');
  const actual = await derive(value, salt, 32);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

export function distribution({ store, read, ApiError, domain, admin, planIds, log, demo, mail, openRegistration }) {
  const { db, seal, transaction } = store;
  const select = `SELECT r.id,r.name,r.email,r.quota,r.enabled,r.tokenHint,a.login,a.parentId,a.customer,
    a.registeredAt,a.activatedAt,a.expiresAt,a.domain,a.validDays,a.verifiedAt,
    (SELECT count(*) FROM hosts h WHERE h.resellerId=r.id AND h.status!='terminated') AS used
    FROM sales_accounts a JOIN resellers r ON r.id=a.resellerId`;
  const profile = (accountId) => db.prepare(select + ' WHERE r.id=?').get(accountId);
  const attempts = new Map();
  const signup = z.object({ login, password, email: z.email(), name: z.string().trim().min(1).max(80) });
  const accountInput = z.object({
    login: login.optional(), count: count.default(1), name: z.string().trim().min(1).max(80),
    email: z.email().optional(), quota: id.max(1000000), planIds: z.array(id).max(1000),
    days, domain: domain.optional(), parentId: id.optional(),
  });

  function throttle(req, category, limit) {
    const timestamp = Date.now();
    const key = category + ':' + req.ip;
    const entry = attempts.get(key);
    if (entry?.until > timestamp) {
      if (++entry.used > limit) throw new ApiError(429, '操作过于频繁，请稍后再试');
      return;
    }
    if (attempts.size >= 1000) {
      for (const [name, bucket] of attempts) if (bucket.until <= timestamp) attempts.delete(name);
      if (attempts.size >= 1000) throw new ApiError(429, '请稍后再试');
    }
    attempts.set(key, { until: timestamp + 60000, used: 1 });
  }

  function actorFor(row) {
    if (!row?.enabled) return undefined;
    const account = profile(row.id);
    if (account?.parentId && !db.prepare('SELECT 1 FROM resellers WHERE id=? AND enabled=1').get(account.parentId)) return undefined;
    return { id: row.id, name: row.name, role: 'reseller', customer: !!account?.customer,
      parentId: account?.parentId ?? null, needsActivation: !!account?.customer && !account.activatedAt,
      expired: !!account?.expiresAt && account.expiresAt <= now() };
  }

  function fromToken(hash) {
    const row = db.prepare('SELECT id,name,enabled FROM resellers WHERE tokenHash=?').get(hash)
      ?? db.prepare(`SELECT r.id,r.name,r.enabled FROM sales_sessions s JOIN resellers r ON r.id=s.resellerId
        WHERE s.hash=? AND s.expiresAt>?`).get(hash, now());
    return actorFor(row);
  }

  function manager(req, res, next) {
    if (req.actor.customer) return next(new ApiError(403, '需要管理员或分销商权限'));
    next();
  }

  function managed(actor, accountId) {
    const account = profile(accountId);
    if (!account || (actor.role !== 'admin' && account.parentId !== actor.id)) throw new ApiError(404, '找不到对接账户');
    return account;
  }

  function checkPlans(actor, ids) {
    const permitted = actor.role === 'admin' ? null : new Set(planIds(actor.id));
    for (const planId of new Set(ids)) {
      if ((permitted && !permitted.has(planId)) || !db.prepare('SELECT 1 FROM plans WHERE id=?').get(planId)) {
        throw new ApiError(403, '包含无权授权的套餐');
      }
    }
  }

  function replacePlans(accountId, ids) {
    db.prepare('DELETE FROM reseller_plans WHERE resellerId=?').run(accountId);
    const insert = db.prepare('INSERT INTO reseller_plans VALUES (?,?)');
    for (const planId of new Set(ids)) insert.run(accountId, planId);
  }

  function insertAccount(value, { parentId = null, customer, enabled, passwordHash, validDays = null, domain = null }) {
    if (db.prepare('SELECT 1 FROM sales_accounts WHERE login=?').get(value.login)) throw new ApiError(409, '登录账号已经存在');
    const token = newToken();
    const { lastInsertRowid } = db.prepare(`INSERT INTO resellers (name,email,quota,enabled,tokenHash,tokenHint)
      VALUES (?,?,?,?,?,?)`).run(value.name, value.email ?? '', value.quota ?? 1, +enabled, digest(token), token.slice(-6));
    const resellerId = Number(lastInsertRowid);
    db.prepare(`INSERT INTO sales_accounts
      (resellerId,parentId,login,passwordHash,customer,registeredAt,validDays,domain) VALUES (?,?,?,?,?,?,?,?)`)
      .run(resellerId, parentId, value.login, passwordHash, +customer, now(), validDays, domain);
    replacePlans(resellerId, value.planIds ?? []);
    return { id: resellerId, token };
  }

  function publicRoutes(router) {
    router.get('/auth/options', (req, res) => res.json({ registration: openRegistration, email: !!mail || demo }));
    router.post('/auth/register', async (req, res) => {
      if (!openRegistration) throw new ApiError(403, '未开放分销商注册');
      throttle(req, 'register', 4);
      const value = read(signup, req.body);
      const passwordHash = await hashPassword(value.password);
      transaction(() => insertAccount(value, { customer: false, enabled: false, passwordHash }));
      res.status(201).json({ message: '申请已提交，请等待管理员启用并分配套餐' });
    });
    router.post('/auth/login', async (req, res) => {
      throttle(req, 'login', 10);
      const value = read(z.object({ login, password: z.string().min(1).max(128) }), req.body);
      const row = db.prepare(`SELECT r.id,r.name,r.enabled,a.passwordHash FROM sales_accounts a
        JOIN resellers r ON r.id=a.resellerId WHERE a.login=?`).get(value.login);
      if (!await passwordMatches(value.password, row?.passwordHash) || !row ||
          !db.prepare('SELECT 1 FROM sales_accounts WHERE resellerId=? AND passwordHash=?').get(row.id, row.passwordHash) ||
          !actorFor(db.prepare('SELECT id,name,enabled FROM resellers WHERE id=?').get(row.id))) {
        throw new ApiError(401, '账号或密码错误，或账户尚未启用');
      }
      const token = 'hs_' + randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sales_sessions WHERE expiresAt<=?').run(now());
      db.prepare('INSERT INTO sales_sessions VALUES (?,?,?)').run(digest(token), row.id, dateAfter(1));
      res.json({ token });
    });
  }

  function accountRoutes(router) {
    router.get('/account', (req, res) => {
      const account = req.actor.id && profile(req.actor.id);
      const reseller = req.actor.id && db.prepare('SELECT id,name,email,quota,tokenHint FROM resellers WHERE id=?').get(req.actor.id);
      res.json({ account: account || reseller || null, emailAvailable: !!mail || demo });
    });
    router.post('/auth/logout', (req, res) => {
      const token = req.get('authorization')?.slice(7);
      if (token?.startsWith('hs_')) db.prepare('DELETE FROM sales_sessions WHERE hash=?').run(digest(token));
      res.json({ ok: true });
    });
    router.post('/account/activate', (req, res) => {
      const account = req.actor.id && profile(req.actor.id);
      if (!account?.customer || account.activatedAt) throw new ApiError(409, '该账户无需激活');
      const value = read(z.object({ domain }), req.body);
      if (account.domain && account.domain !== value.domain) throw new ApiError(403, '域名与分配给此账户的域名不符');
      const result = db.prepare('UPDATE sales_accounts SET activatedAt=?, expiresAt=?, domain=? WHERE resellerId=? AND activatedAt IS NULL')
        .run(now(), dateAfter(account.validDays), value.domain, account.id);
      if (!result.changes) throw new ApiError(409, '账户已激活');
      log(req.actor, 'activateAccount', account.login, 'success');
      res.json(profile(account.id));
    });
    router.post('/account/password', async (req, res) => {
      throttle(req, 'change-password', 8);
      const value = read(z.object({ current: z.string().min(1).max(128), password }), req.body);
      const row = req.actor.id && db.prepare('SELECT passwordHash FROM sales_accounts WHERE resellerId=?').get(req.actor.id);
      if (!row || !await passwordMatches(value.current, row.passwordHash)) throw new ApiError(403, '原密码不正确或账户未启用密码登录');
      const hash = await hashPassword(value.password);
      transaction(() => {
        const result = db.prepare('UPDATE sales_accounts SET passwordHash=? WHERE resellerId=? AND passwordHash=?')
          .run(hash, req.actor.id, row.passwordHash);
        if (!result.changes) throw new ApiError(409, '账号密码已变化，请重新登录');
        db.prepare('DELETE FROM sales_sessions WHERE resellerId=?').run(req.actor.id);
        log(req.actor, 'accountPassword', req.actor.name, 'success');
      });
      res.json({ ok: true });
    });
    router.post('/account/email/send', async (req, res) => {
      const account = req.actor.id && profile(req.actor.id);
      if (!account?.email) throw new ApiError(422, '该账号没有配置验证邮箱');
      if (!mail && !demo) throw new ApiError(503, '主控尚未配置 SMTP');
      if (account.verifiedAt) throw new ApiError(409, '邮箱已经验证');
      throttle(req, 'email', 8);
      const previous = db.prepare('SELECT * FROM sales_email_codes WHERE resellerId=?').get(account.id);
      if (previous && Date.now() - Date.parse(previous.createdAt) < 60000) throw new ApiError(429, '请在一分钟后重新发送');
      const code = String(randomInt(100000, 1000000));
      const hash = seal(code);
      db.prepare('INSERT OR REPLACE INTO sales_email_codes (resellerId,hash,createdAt,expiresAt) VALUES (?,?,?,?)')
        .run(account.id, hash, now(), new Date(Date.now() + 10 * 60000).toISOString());
      try {
        if (!demo) await mail(account.email, code);
      } catch {
        db.prepare('DELETE FROM sales_email_codes WHERE resellerId=? AND hash=?').run(account.id, hash);
        throw new ApiError(502, '邮件发送失败，请检查 SMTP 配置');
      }
      res.json({ ok: true, ...(demo && { demoCode: code }) });
    });
    router.post('/account/email/verify', (req, res) => {
      throttle(req, 'verify', 12);
      const { code } = read(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
      const account = req.actor.id && profile(req.actor.id);
      const row = account && db.prepare('SELECT * FROM sales_email_codes WHERE resellerId=?').get(account.id);
      if (!row || row.expiresAt <= now() || row.attempts >= 5) throw new ApiError(422, '验证码已过期或尝试次数用完');
      if (store.unseal(row.hash) !== code) {
        db.prepare('UPDATE sales_email_codes SET attempts=attempts+1 WHERE resellerId=?').run(account.id);
        throw new ApiError(422, '验证码不正确');
      }
      transaction(() => {
        db.prepare('UPDATE sales_accounts SET verifiedAt=? WHERE resellerId=?').run(now(), account.id);
        db.prepare('DELETE FROM sales_email_codes WHERE resellerId=?').run(account.id);
      });
      res.json(profile(account.id));
    });
    router.get('/accounts', manager, (req, res) => {
      const rows = req.actor.role === 'admin' ? db.prepare(select + ' ORDER BY r.id DESC').all()
        : db.prepare(select + ' WHERE a.parentId=? ORDER BY r.id DESC').all(req.actor.id);
      res.json(rows.map((row) => ({ ...row, planIds: planIds(row.id) })));
    });
    router.post('/accounts', manager, async (req, res) => {
      const value = read(accountInput, req.body);
      const parentId = req.actor.role === 'admin' ? value.parentId ?? null : req.actor.id;
      if (parentId && (!db.prepare('SELECT 1 FROM resellers WHERE id=? AND enabled=1').get(parentId) || profile(parentId)?.customer)) {
        throw new ApiError(422, '请选择已启用的上级分销商');
      }
      const authorizer = parentId ? { role: 'reseller', id: parentId } : req.actor;
      checkPlans(authorizer, value.planIds);
      const issued = [];
      for (let i = 0; i < value.count; i += 1) {
        const username = value.count === 1 && value.login ? value.login : 'acct-' + randomBytes(8).toString('hex');
        const secret = randomBytes(18).toString('base64url');
        issued.push({ login: username, password: secret, passwordHash: await hashPassword(secret) });
      }
      const output = transaction(() => {
        checkPlans(authorizer, value.planIds);
        return issued.map(({ login, password, passwordHash }) => {
          const result = insertAccount({ ...value, login }, { parentId, customer: true, enabled: true,
            passwordHash, validDays: value.days, domain: value.domain });
          log(req.actor, 'issueAccount', login, 'success', result.id);
          return { ...result, login, password };
        });
      });
      res.status(201).json(output);
    });
    router.put('/accounts/:id', manager, (req, res) => {
      const account = managed(req.actor, req.params.id);
      const value = read(z.object({ enabled: z.boolean(), quota: id.max(1000000), planIds: z.array(id).max(1000),
        domain: domain.nullable().optional(), addDays: days.optional() }), req.body);
      checkPlans(account.parentId ? { role: 'reseller', id: account.parentId } : req.actor, value.planIds);
      if (value.addDays && !account.customer) throw new ApiError(422, '仅对接账户支持延长有效期');
      if (account.customer && account.activatedAt && value.domain === null) {
        throw new ApiError(422, '已激活账户必须保留授权域名');
      }
      transaction(() => {
        db.prepare('UPDATE resellers SET enabled=?,quota=? WHERE id=?').run(+value.enabled, value.quota, account.id);
        const expiresAt = value.addDays && account.expiresAt
          ? new Date(Math.max(Date.now(), Date.parse(account.expiresAt)) + value.addDays * 86400000).toISOString() : account.expiresAt;
      const validDays = value.addDays && !account.activatedAt ? account.validDays + value.addDays : account.validDays;
      if (validDays > 3650) throw new ApiError(422, '待激活账户的有效期最多为 3650 天');
        db.prepare('UPDATE sales_accounts SET domain=?,expiresAt=?,validDays=? WHERE resellerId=?')
          .run(value.domain === undefined ? account.domain : value.domain, expiresAt, validDays, account.id);
        replacePlans(account.id, value.planIds);
        if (!value.enabled) db.prepare('DELETE FROM sales_sessions WHERE resellerId=?').run(account.id);
        log(req.actor, 'editAccount', account.login, 'success', account.id);
      });
      res.json(profile(account.id));
    });
    router.post('/accounts/:id/reset', manager, async (req, res) => {
      const account = managed(req.actor, req.params.id);
      const secret = randomBytes(18).toString('base64url');
      const hash = await hashPassword(secret);
      transaction(() => {
        db.prepare('UPDATE sales_accounts SET passwordHash=? WHERE resellerId=?').run(hash, account.id);
        db.prepare('DELETE FROM sales_sessions WHERE resellerId=?').run(account.id);
        log(req.actor, 'accountPassword', account.login, 'success', account.id);
      });
      res.json({ login: account.login, password: secret });
    });
    router.post('/resellers/:id/login', admin, async (req, res) => {
      const accountId = Number(req.params.id);
      if (!db.prepare('SELECT 1 FROM resellers WHERE id=?').get(accountId)) throw new ApiError(404, '找不到分销商');
      const { login: username } = read(z.object({ login }), req.body);
      if (profile(accountId)) throw new ApiError(409, '已有登录账号，请从对接账户重置密码');
      if (db.prepare('SELECT 1 FROM sales_accounts WHERE login=?').get(username)) throw new ApiError(409, '登录账号已经存在');
      const secret = randomBytes(18).toString('base64url');
      const hash = await hashPassword(secret);
      transaction(() => {
        if (profile(accountId) || db.prepare('SELECT 1 FROM sales_accounts WHERE login=?').get(username)) {
          throw new ApiError(409, '分销商或账号已配置登录');
        }
        db.prepare(`INSERT INTO sales_accounts (resellerId,login,passwordHash,customer,registeredAt)
          VALUES (?,?,?,0,?)`).run(accountId, username, hash, now());
        log(req.actor, 'issueAccount', username, 'success', accountId);
      });
      res.status(201).json({ login: username, password: secret });
    });
    router.post('/account/token', (req, res) => {
      if (!req.actor.id) throw new ApiError(403, '管理员令牌通过环境变量配置');
      const token = newToken();
      transaction(() => {
        db.prepare('UPDATE resellers SET tokenHash=?,tokenHint=? WHERE id=?').run(digest(token), token.slice(-6), req.actor.id);
        log(req.actor, 'rotate', req.actor.name, 'success');
      });
      res.json({ token });
    });
    router.get('/announcements', (req, res) => {
      const clause = req.actor.role === 'admin' ? '' : ' WHERE publishedAt IS NOT NULL';
      res.json(db.prepare('SELECT * FROM announcements' + clause + ' ORDER BY id DESC LIMIT 100').all());
    });
    router.post('/announcements', admin, (req, res) => {
      const value = read(z.object({ title: z.string().trim().min(1).max(100), body: z.string().trim().min(1).max(4000) }), req.body);
      const { lastInsertRowid } = db.prepare('INSERT INTO announcements (title,body,createdAt,publishedAt) VALUES (?,?,?,?)')
        .run(value.title, value.body, now(), now());
      log(req.actor, 'notice', value.title, 'success');
      res.status(201).json({ id: Number(lastInsertRowid) });
    });
    router.post('/announcements/:id/unpublish', admin, (req, res) => {
      if (!db.prepare('UPDATE announcements SET publishedAt=NULL WHERE id=?').run(req.params.id).changes) throw new ApiError(404, '公告不存在');
      res.json({ ok: true });
    });
  }

  return { profile, publicRoutes, accountRoutes, fromToken, manager, checkPlans };
}
