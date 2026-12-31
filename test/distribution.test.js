import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { createApi } from '../server/api.js';
import { openStore, seedDemo } from '../server/store.js';

test('分销申请、下级账户激活、授权隔离、卡密与主机操作', async (t) => {
  const store = openStore(':memory:', 'a'.repeat(64), true);
  seedDemo(store);
  const app = express();
  const admin = 'admin-token-test';
  app.use('/api', createApi({ store, demo: true, adminToken: admin, openRegistration: true }));
  const listener = app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => listener.close());
  const base = 'http://127.0.0.1:' + listener.address().port + '/api';
  async function request(path, status, { token = admin, method = 'GET', payload = {} } = {}) {
    const response = await fetch(base + path, {
      method, headers: { Authorization: 'Bearer ' + token,
        ...(method !== 'GET' && { 'Content-Type': 'application/json' }) },
      ...(method !== 'GET' && { body: JSON.stringify(payload) }),
    });
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data));
    return data;
  }
  const post = (path, payload, status, token) => request(path, status, { method: 'POST', payload, token });
  const put = (path, payload, status, token) => request(path, status, { method: 'PUT', payload, token });
  const { nodes, plans } = await request('/overview', 200);
  const ep = plans.find((plan) => plan.provider === 'easypanel');
  const bt = plans.find((plan) => plan.provider === 'baota');
  const replacement = await post('/plans', {
    name: '升级套餐', nodeId: ep.nodeId, code: 'upgrade-test', storage: 3000, traffic: 300,
    price: 3000, template: '18', enabled: true,
  }, 201);
  assert.ok(nodes.find((node) => node.id === ep.nodeId));
  const applicant = { login: 'applicant-a', password: 'signup-password-992', email: 'applicant@example.com', name: '申请分销商' };
  await post('/auth/register', applicant, 201, 'anonymous');
  await post('/auth/login', applicant, 401, 'anonymous');
  const [agent] = await request('/accounts', 200);
  await put('/accounts/' + agent.id, { quota: 1, enabled: true, planIds: [ep.id, bt.id, replacement.id] }, 200);
  const { token: agentSession } = await post('/auth/login', applicant, 200, 'anonymous');
  const { demoCode } = await post('/account/email/send', {}, 200, agentSession);
  await post('/account/email/send', {}, 429, agentSession);
  await post('/account/email/verify', { code: demoCode }, 200, agentSession);
  const config = { days: 30, name: '演示对接账户', count: 2, quota: 2, planIds: [ep.id, replacement.id] };
  const accounts = await post('/accounts', config, 201, agentSession);
  const [first, second] = accounts;
  assert.notEqual(first.login, second.login);
  await post('/accounts', config, 403, first.token);
  await request('/v1/plans', 403, { token: first.token });
  const { token: firstSession } = await post('/auth/login', first, 200, 'anonymous');
  await post('/account/activate', { domain: 'authorized.example.com' }, 200, firstSession);
  await post('/account/activate', { domain: 'second.example.com' }, 200, second.token);
  const { codes: [voucher] } = await post('/vouchers', { planId: ep.id, count: 1, validDays: 20 }, 201, agentSession);
  await post('/vouchers/redeem', { secret: voucher, domain: 'outside.example.com' }, 403, firstSession);
  const body = { secret: voucher, domain: 'shop.authorized.example.com' };
  const firstHost = await post('/vouchers/redeem', body, 201, firstSession);
  const replay = await post('/vouchers/redeem', body, 200, firstSession);
  assert.equal(firstHost.id, replay.id);
  await post('/vouchers/redeem', { secret: voucher, domain: 'store.second.example.com' }, 409, second.token);
  await post('/v1/services', { externalId: 'extra', domain: 'store.second.example.com', planCode: ep.code,
    expiresAt: new Date(Date.now() + 86400000).toISOString() }, 409, second.token);
  await request('/hosts/' + firstHost.id, 404, { token: second.token });
  await request('/hosts/' + firstHost.id, 200, { token: agentSession });
  await post('/hosts/' + firstHost.id + '/actions/password', { password: 'new-panel-password' }, 200, firstSession);
  const credentials = await request('/hosts/' + firstHost.id + '/credentials', 200, { token: firstSession });
  assert.equal(credentials.password, 'new-panel-password');
  const host = await post('/hosts/' + firstHost.id + '/actions/replan', { planCode: replacement.code }, 200, firstSession);
  assert.equal(host.planCode, replacement.code);
  await post('/account/password', { current: first.password, password: 'new-client-password' }, 200, firstSession);
  await request('/me', 401, { token: firstSession });
  await post('/auth/login', { login: first.login, password: 'new-client-password' }, 200, 'anonymous');
  await put('/accounts/' + agent.id, { quota: 1, enabled: false, planIds: [ep.id] }, 200);
  await request('/me', 401, { token: first.token });
  const notice = await post('/announcements', { title: '系统公告', body: '测试公告内容' }, 201);
  assert.equal((await request('/announcements', 200)).length, 1);
  await post('/announcements/' + notice.id + '/unpublish', {}, 200);
});
