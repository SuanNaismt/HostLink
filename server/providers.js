import { createHash, randomInt } from 'node:crypto';

export class PanelError extends Error {
  constructor(message, uncertain = false) {
    super(message);
    this.uncertain = uncertain;
  }
}

const md5 = (value) => createHash('md5').update(value).digest('hex');
const remoteIdValid = (id) => /^[1-9]\d{0,14}$/.test(String(id));

async function post(node, route, params, mutation = false) {
  let response;
  let body;
  try {
    response = await fetch(node.url + route, {
      method: 'POST',
      body: new URLSearchParams(params),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    body = await response.text();
  } catch {
    throw new PanelError('节点连接失败或响应超时', mutation);
  }
  if (!response.ok) throw new PanelError(`节点返回 HTTP ${response.status}`, mutation);
  return body;
}

function parseJson(body) {
  try { return JSON.parse(body); } catch { return undefined; }
}

async function easyRequest(node, action, params = {}, mutation = false) {
  const r = String(randomInt(1000, 100000));
  const body = await post(node, '/api/index.php', {
    c: 'whm', a: action, r, s: md5(action + node.secret + r), json: '1', ...params,
  }, mutation);
  const data = parseJson(body);
  const status = Number.parseInt(data?.result ?? body.match(/<result\b[^>]*\bstatus=['"](\d{3})/i)?.[1], 10);
  if (status === 403) throw new PanelError('EasyPanel 拒绝鉴权，请检查通信安全码');
  if (status === 200) return data;
  throw new PanelError(Number.isNaN(status) ? 'EasyPanel 返回了无法识别的响应' : `EasyPanel 操作失败（${status}）`, mutation);
}

async function btRequest(node, route, action, params = {}, mutation = false) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = await post(node, route, {
    request_time: timestamp,
    request_token: md5(timestamp + md5(node.secret)),
    action, ...params,
  }, mutation);
  const data = parseJson(body);
  if (!data || typeof data !== 'object') throw new PanelError('宝塔返回了无法识别的响应', mutation);
  if (data.status === false || data.status === 0) {
    throw new PanelError('宝塔拒绝操作，请检查接口权限和节点日志', mutation);
  }
  return data;
}

async function btFind(node, table, name) {
  const response = await btRequest(node, '/data', 'getData', { table, search: name, limit: '100', p: '1' });
  const rows = Array.isArray(response) ? response : response.data;
  if (!Array.isArray(rows)) throw new PanelError('宝塔未返回资源列表');
  return rows.find((row) => row.name?.toLowerCase() === name);
}

const sitePath = (node, host) => node.siteRoot + '/' + host.username;
const baota = {
  async test(node) {
    await btFind(node, 'sites', 'hostlink-healthcheck.invalid');
  },
  async create(node, plan, host, password) {
    if (await btFind(node, 'sites', host.domain)) throw new PanelError('宝塔已经存在同名站点');
    if (password && await btFind(node, 'ftps', host.username)) throw new PanelError('宝塔已经存在同名 FTP 账号');
    const result = await btRequest(node, '/site', 'AddSite', {
      webname: JSON.stringify({ domain: host.domain, domainlist: [], count: 0 }),
      path: sitePath(node, host),
      type: plan.template === '00' ? '' : 'PHP',
      version: plan.template,
      port: '80', ps: 'HostLink ' + host.username,
      ftp: password ? 'true' : 'false', sql: 'false',
      ...(password && { ftp_username: host.username, ftp_password: password }),
    }, true);
    if (result.siteStatus !== true || !remoteIdValid(result.siteId)) {
      throw new PanelError('宝塔未确认新建站点 ID，请在节点核对', true);
    }
    if (password && (result.ftpStatus !== true || (result.ftpUser && result.ftpUser !== host.username)
      || (result.ftpPass && result.ftpPass !== password))) {
      throw new PanelError(`站点已创建（ID ${result.siteId}），请在节点核对 FTP 账号`, true);
    }
    return String(result.siteId);
  },
  async change(node, host, operation) {
    const site = await btFind(node, 'sites', host.domain);
    if ((!site && operation !== 'terminate') || (site && (String(site.id) !== host.remoteId || site.ps !== 'HostLink ' + host.username))) {
      throw new PanelError('宝塔站点归属无法确认，请核对站点 ID 和备注');
    }
    const ftp = host.password ? await btFind(node, 'ftps', host.username) : null;
    if ((host.password && !ftp && operation !== 'terminate') || (ftp && (ftp.path !== sitePath(node, host) || !remoteIdValid(ftp.id)))) {
      throw new PanelError('宝塔 FTP 账号归属无法确认，请核对账号和站点目录');
    }
    if (ftp) {
      const account = { id: String(ftp.id), username: host.username };
      const result = operation === 'terminate'
        ? await btRequest(node, '/ftp', 'DeleteUser', account, true)
        : await btRequest(node, '/ftp', 'SetStatus', { ...account, status: operation === 'suspend' ? '0' : '1' }, true);
      if (result.status !== true) throw new PanelError('宝塔未确认 FTP 操作成功', true);
    }
    if (site) {
      const name = host.domain;
      const id = host.remoteId;
      const result = operation === 'terminate'
        ? await btRequest(node, '/site', 'DeleteSite', { id, webname: name }, true)
        : await btRequest(node, '/site', operation === 'suspend' ? 'SiteStop' : 'SiteStart', { id, name }, true);
      if (result.status !== true) throw new PanelError('宝塔未确认站点操作成功', true);
    }
  },
  async password(node, host, password) {
    const account = await btFind(node, 'ftps', host.username);
    if (!account || account.path !== sitePath(node, host) || !remoteIdValid(account.id)) {
      throw new PanelError('无法确认宝塔 FTP 账号归属');
    }
    const result = await btRequest(node, '/ftp', 'SetUserPassword', {
      id: String(account.id), ftp_username: host.username, new_password: password,
    }, true);
    if (result.status !== true) throw new PanelError('宝塔未确认密码已修改', true);
  },
};

const easypanel = {
  async test(node) {
    await easyRequest(node, 'info');
  },
  async create(node, plan, host, password) {
    await easyRequest(node, 'add_vh', {
      init: '1', name: host.username, passwd: password, product_id: plan.template, domain: host.domain,
    }, true);
    return host.username;
  },
  async change(node, host, operation) {
    const params = { name: host.remoteId };
    if (operation === 'terminate') {
      await easyRequest(node, 'del_vh', params, true);
    } else {
      await easyRequest(node, 'update_vh', { ...params, status: operation === 'suspend' ? '1' : '0' }, true);
    }
  },
  async password(node, host, password) {
    await easyRequest(node, 'change_password', { name: host.remoteId, passwd: password }, true);
  },
  async replan(node, host, plan) {
    await easyRequest(node, 'add_vh', { edit: '1', name: host.remoteId, product_id: plan.template }, true);
  },
};

const simulation = {
  async test(node) {
    if (node.status === 'offline') throw new PanelError('演示节点离线');
  },
  async create(node, plan, host) {
    await this.test(node);
    return node.provider === 'easypanel' ? host.username : 'sim-' + host.id;
  },
  async change(node) {
    await this.test(node);
  },
  async password(node) {
    await this.test(node);
  },
  async replan(node) {
    await this.test(node);
  },
};

export function panel(provider, demo) {
  if (demo) return simulation;
  return provider === 'baota' ? baota : easypanel;
}
