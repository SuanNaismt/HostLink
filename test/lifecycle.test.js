import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import express from 'express';
import { createApi } from '../server/api.js';
import { openStore, newToken } from '../server/store.js';

const expiry = (days) => new Date(Date.now() + days * 86400000).toISOString();
const md5 = (value) => createHash('md5').update(value).digest('hex');

async function serve(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

test('分销授权、并发幂等与双面板生命周期', async (t) => {
  const calls = [];
  const sites = new Map();
  const ftp = new Map();
  let createPending;
  let releaseCreate;
  let loseStop = true;
  let loseEpPasswordResponse = true;
  const pending = new Promise((resolve) => { createPending = resolve; });
  const gate = new Promise((resolve) => { releaseCreate = resolve; });
  const upstream = express();
  upstream.use(express.urlencoded({ extended: false }));
  upstream.post('/api/index.php', async (req, res) => {
    const { c, a, r, s, name, domain, passwd, product_id, status } = req.body;
    assert.equal(c, 'whm');
    assert.equal(s, md5(a + 'ep-secret' + r));
    calls.push(a);
    if (a === 'add_vh' && req.body.edit === '1') {
      assert.equal(product_id, '4');
      assert.ok(name.startsWith('hl'));
    } else if (a === 'add_vh') {
      assert.equal(product_id, '3');
      assert.equal(domain, 'demo.example.com');
      assert.ok(passwd.startsWith('Hl9'));
      assert.ok(name.startsWith('hl'));
      createPending();
      await gate;
    }
    if (a === 'change_password') {
      assert.equal(passwd, 'NewEasyPanelPassword!');
      if (loseEpPasswordResponse) {
        loseEpPasswordResponse = false;
        return res.status(504).end();
      }
    }
    if (a === 'update_vh') assert.ok(['0', '1'].includes(status));
    return res.type('xml').send(`<${a}><result status="200"/></${a}>`);
  });
  upstream.post(/.*/, (req, res) => {
    const { action, request_time, request_token } = req.body;
    assert.equal(request_token, md5(request_time + md5('bt-secret')));
    calls.push(action);
    if (action === 'getData') {
      const rows = req.body.table === 'sites' ? sites : ftp;
      return res.json({ data: [...rows.values()].filter(({ name }) => name === req.body.search) });
    }
    if (action === 'AddSite') {
      const { domain: name } = JSON.parse(req.body.webname);
      assert.equal(req.body.type, 'PHP');
      assert.equal(req.body.ftp, 'true');
      sites.set(name, { id: 7, name, ps: req.body.ps });
      const username = req.body.ftp_username;
      ftp.set(username, { id: 8, name: username, path: req.body.path });
      return res.json({ siteStatus: true, siteId: 7, ftpStatus: true, ftpUser: username, ftpPass: req.body.ftp_password });
    }
    if (action === 'SetStatus') assert.equal(req.body.id, '8');
    if (action === 'SetUserPassword') {
      assert.equal(req.body.id, '8');
      assert.ok(ftp.has(req.body.ftp_username));
      assert.equal(req.body.new_password, 'NewBtPassword123');
    }
    if (action === 'SiteStop') {
      assert.equal(req.body.name, 'bt.example.com');
      if (loseStop) {
        loseStop = false;
        return res.status(504).end();
      }
    }
    if (action === 'DeleteUser') ftp.delete(req.body.username);
    if (action === 'DeleteSite') {
      assert.equal(req.body.path, undefined, '站点删除不应删除站点目录');
      sites.delete(req.body.webname);
    }
    return res.json({ status: true });
  });
  const url = await serve(t, upstream);
  const admin = newToken();
  const app = express();
  const store = openStore(':memory:', '9'.repeat(64), false);
  app.use('/api', createApi({ store, demo: false, adminToken: admin, allowHttp: true }));
  const service = await serve(t, app);

  async function request(path, { method = 'GET', token = admin, payload = {}, expected = 200 } = {}) {
    const response = await fetch(service + '/api' + path, {
      method, headers: {
        ...(token && { authorization: 'Bearer ' + token }),
        ...(method !== 'GET' && { 'content-type': 'application/json' }),
      }, ...(method !== 'GET' && { body: JSON.stringify(payload) }),
    });
    const json = await response.json();
    assert.equal(response.status, expected, JSON.stringify(json));
    return json;
  }
  const post = (path, payload, expected, token) => request(path, { method: 'POST', payload, expected, token });
  await request('/me', { token: '', expected: 401 });
  const ep = await post('/nodes', { url, name: 'EP', region: 'HK', provider: 'easypanel', secret: 'ep-secret', capacity: 3, enabled: true }, 201);
  const bt = await post('/nodes', { url, name: 'BT', region: 'SH', provider: 'baota', secret: 'bt-secret', capacity: 3,
    enabled: true, ftpHost: 'ftp.example.com' }, 201);
  assert.equal(ep.secret, undefined);
  await post(`/nodes/${ep.id}/test`, {});
  await post(`/nodes/${bt.id}/test`, {});
  const plan = { name: '主机套餐', storage: 1024, traffic: 30, price: 1900, enabled: true };
  const planA = await post('/plans', { ...plan, code: 'host-ep', nodeId: ep.id, template: '3' }, 201);
  const planB = await post('/plans', { ...plan, code: 'host-bt', nodeId: bt.id, template: '82' }, 201);
  const first = await post('/resellers', { name: 'A', email: 'a@example.com', quota: 1, enabled: true, planIds: [planA.id] }, 201);
  const second = await post('/resellers', { name: 'B', email: 'b@example.com', quota: 1, enabled: true, planIds: [planB.id] }, 201);
  const token = first.token;
  assert.deepEqual((await request('/v1/plans', { token })).map(({ code }) => code), ['host-ep']);
  await request('/nodes', { token, expected: 404 });
  await post('/nodes', {}, 403, token);
  const body = { planCode: 'host-ep', externalId: 'mf-1', expiresAt: expiry(20), domain: 'DEMO.example.com' };
  await post('/v1/services', { ...body, domain: 'demo.example.com/path' }, 422, token);
  await post('/v1/services', { ...body, planCode: 'host-bt' }, 403, token);
  const opening = post('/v1/services', body, 201, token);
  await Promise.race([pending, opening]);
  try {
    await post('/v1/services', body, 409, token);
    await post('/v1/services', { ...body, domain: 'other.example.com', externalId: 'mf-2' }, 409, token);
  } finally {
    releaseCreate();
  }
  const host = await opening;
  const replay = await post('/v1/services', body, 200, token);
  assert.equal(host.id, replay.id);
  assert.equal(host.password, undefined);
  assert.equal(calls.filter((action) => action === 'add_vh').length, 1);
  assert.equal((await request('/v1/services/mf-1/credentials', { token })).type, 'easypanel');
  await request(`/hosts/${host.id}`, { token: second.token, expected: 404 });
  await request('/v1/services/mf-1', { token: second.token, expected: 404 });
  assert.equal((await post('/v1/services/mf-1/suspend', {}, 200, token)).status, 'suspended');
  const renew = { expiresAt: expiry(40) };
  await post('/v1/services/mf-1/renew', renew, 200, token);
  assert.equal((await post('/v1/services/mf-1/renew', renew, 200, token)).expiresAt, renew.expiresAt);
  assert.equal((await post('/v1/services/mf-1/resume', {}, 200, token)).status, 'active');
  const updatedPlan = await post('/plans', { ...plan, code: 'host-ep-upgrade', nodeId: ep.id, template: '4' }, 201);
  await request('/resellers/' + first.id, { method: 'PUT',
    payload: { name: 'A', email: 'a@example.com', quota: 1, enabled: true, planIds: [planA.id, updatedPlan.id] } });
  assert.equal((await post('/v1/services/mf-1/replan', { planCode: updatedPlan.code }, 200, token)).planCode, updatedPlan.code);
  assert.equal((await post('/v1/services/mf-1/password', { password: 'NewEasyPanelPassword!' }, 502, token)).requiresReview, true);
  await request('/v1/services/mf-1/credentials', { token, expected: 409 });
  await post('/hosts/' + host.id + '/actions/resolve', { applied: true });
  assert.equal((await request('/v1/services/mf-1/credentials', { token })).password, 'NewEasyPanelPassword!');
  assert.equal((await post('/v1/services/mf-1/terminate', {}, 200, token)).status, 'terminated');

  const btHost = await post('/v1/services', { ...body, domain: 'bt.example.com', planCode: 'host-bt' }, 201, second.token);
  const details = await request('/v1/services/mf-1/credentials', { token: second.token });
  assert.equal(details.hostname, 'ftp.example.com');
  assert.equal(details.type, 'ftps');
  await post('/v1/services/mf-1/password', { password: 'NewBtPassword123' }, 200, second.token);
  assert.equal((await request('/v1/services/mf-1/credentials', { token: second.token })).password, 'NewBtPassword123');
  const failed = await post('/v1/services/mf-1/suspend', {}, 502, second.token);
  assert.equal(failed.requiresReview, true);
  await post('/v1/services/mf-1/resume', {}, 409, second.token);
  await post(`/hosts/${btHost.id}/actions/resolve`, { applied: false });
  assert.equal((await post('/v1/services/mf-1/suspend', {}, 200, second.token)).status, 'suspended');
  assert.equal((await post('/v1/services/mf-1/terminate', {}, 200, second.token)).status, 'terminated');
  assert.equal(sites.size + ftp.size, 0);
  await request('/v1/services/mf-1/credentials', { token: second.token, expected: 404 });
  const rotated = await post(`/resellers/${second.id}/token`, {});
  await request('/v1/plans', { token: second.token, expected: 401 });
  await request('/v1/plans', { token: rotated.token });
});
