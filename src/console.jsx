import React, { useEffect, useState } from 'react';
import { App, Alert, Avatar, Button, Dropdown, Form, Input, Layout, Modal, Spin, Typography } from 'antd';
import { ApiOutlined, ArrowRightOutlined, DownOutlined, HomeOutlined, LogoutOutlined, MenuOutlined,
  QuestionCircleOutlined, ReloadOutlined, SwapOutlined, UserOutlined } from '@ant-design/icons';
import { Brand, actions, pages } from './ui.jsx';
import { Dashboard } from './dashboard.jsx';
import { Activity, Hosts, Integrations, Nodes, Plans, Resellers } from './resources.jsx';
import { Editor, HostDialog } from './forms.jsx';

const sessionKey = 'hostlink.token';
function getPage() {
  const key = window.location.hash.slice(1);
  return pages.some((item) => item.key === key) ? key : 'overview';
}
async function request(path, bearer, method = 'GET', payload = {}) {
  const response = await fetch('/api' + path, {
    method,
    headers: { ...(bearer && { Authorization: 'Bearer ' + bearer }),
      ...(method !== 'GET' && { 'Content-Type': 'application/json' }) },
    ...(method !== 'GET' && { body: JSON.stringify(payload) }),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message || '请求失败'), { status: response.status });
  return data;
}

export function Console() {
  const { message, modal } = App.useApp();
  const [token, setToken] = useState(() => sessionStorage.getItem(sessionKey) || '');
  const [identity, setIdentity] = useState();
  const [availableDemo, setAvailableDemo] = useState(false);
  const [data, setData] = useState();
  const [failure, setFailure] = useState('');
  const [loginError, setLoginError] = useState('');
  const [page, setPage] = useState(getPage);
  const [filters, setFilters] = useState({});
  const [mobileNav, setMobileNav] = useState(false);
  const [editor, setEditor] = useState();
  const [hostDialog, setHostDialog] = useState();
  const [credentials, setCredentials] = useState();
  const [shownToken, setShownToken] = useState();
  const [testing, setTesting] = useState();
  const [busy, setBusy] = useState(false);

  async function authenticate(value, initial = false) {
    setBusy(true);
    setLoginError('');
    try {
      const actor = await request('/me', value);
      const overview = await request('/overview', value);
      if (value) sessionStorage.setItem(sessionKey, value);
      setToken(value);
      setIdentity(actor);
      setAvailableDemo(actor.demo);
      setData(overview);
    } catch (error) {
      if (initial && error.status !== 401) setFailure(error.message);
      if (!initial || value) setLoginError(error.message);
      if (initial && error.status === 401) {
        sessionStorage.removeItem(sessionKey);
        setToken('');
      }
      setIdentity(null);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { authenticate(token, true); }, []);
  useEffect(() => {
    const listener = () => setPage(getPage());
    window.addEventListener('hashchange', listener);
    return () => window.removeEventListener('hashchange', listener);
  }, []);
  const isAdmin = identity?.role === 'admin';
  const available = pages.filter((item) => isAdmin || !item.admin);
  const route = available.find((item) => item.key === page) || available[0];

  function navigate(key, nextFilters = {}) {
    setPage(key);
    setFilters(nextFilters);
    setMobileNav(false);
    if (window.location.hash !== '#' + key) window.location.hash = key;
    window.scrollTo(0, 0);
  }
  async function refresh() {
    try {
      setData(await request('/overview', token));
    } catch (error) {
      if (error.status === 401) logout();
      message.error(error.message);
    }
  }
  function logout() {
    sessionStorage.removeItem(sessionKey);
    setToken('');
    setIdentity(null);
    setData(undefined);
    setLoginError('');
    setEditor(undefined);
    setHostDialog(undefined);
    setCredentials(undefined);
    setShownToken(undefined);
    navigate('overview');
  }
  function edit(kind, item) {
    setEditor({ kind, item });
  }
  async function save(kind, item, values) {
    setBusy(true);
    try {
      const response = await request('/' + kind + (item ? '/' + item.id : ''), token, item ? 'PUT' : 'POST', values);
      setEditor(undefined);
      if (response.token) setShownToken(response.token);
      message.success(kind === 'hosts' ? '主机已开通' : '已保存');
    } catch (error) {
      message.error(error.message);
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  async function testNode(node) {
    setTesting(node.id);
    try {
      await request(`/nodes/${node.id}/test`, token, 'POST');
      message.success('节点连接正常');
    } catch (error) {
      message.error(error.message);
    } finally {
      await refresh();
      setTesting(undefined);
    }
  }
  function rotate(row) {
    modal.confirm({
      title: '轮换分销商令牌',
      content: `轮换后，「${row.name}」原令牌会立即失效，请更新魔方财务中的配置。`,
      onOk: async () => {
        try {
          const response = await request(`/resellers/${row.id}/token`, token, 'POST');
          setShownToken(response.token);
          await refresh();
        } catch (error) { message.error(error.message); }
      },
    });
  }
  function hostAction(host, mode) {
    setCredentials(undefined);
    setHostDialog({ id: host.id, mode });
  }
  async function run(host, mode, values) {
    if (values === undefined) return hostAction(host, mode);
    setBusy(true);
    try {
      if (mode === 'retry') {
        const { domain, planCode, externalId, resellerId } = host;
        await request('/hosts', token, 'POST', { ...values, domain, planCode, externalId, resellerId: resellerId ?? undefined });
      } else {
        await request(`/hosts/${host.id}/actions/${mode}`, token, 'POST', values);
      }
      setHostDialog(undefined);
      message.success('操作成功');
    } catch (error) {
      message.error(error.message);
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  async function showCredentials(host) {
    try {
      const details = await request(`/hosts/${host.id}/credentials`, token);
      setCredentials({ ...details, id: host.id });
    } catch (error) { message.error(error.message); }
  }

  if (identity === undefined) return <div className="initial"><Brand /><Spin /></div>;
  if (!identity || !data) return <div className="login">
    <div className="login-card surface">
      <Brand /><h1>登录分销控制台</h1><p>使用管理员或分销商令牌访问 HostLink。</p>
      {(loginError || failure) && <Alert title={loginError || failure} type="error" showIcon />}
      <Form layout="vertical" onFinish={({ bearer }) => authenticate(bearer.trim())}>
        <Form.Item name="bearer" label="访问令牌" rules={[{ required: true, whitespace: true, message: '请输入令牌' }]}>
          <Input.Password prefix={<ApiOutlined />} autoComplete="current-password" placeholder="输入访问令牌" />
        </Form.Item>
        <Button block type="primary" htmlType="submit" loading={busy}>登录 <ArrowRightOutlined /></Button>
      </Form>
      {availableDemo && <Button block type="link" onClick={() => authenticate('')}>返回演示工作台</Button>}
    </div>
  </div>;

  const activeHost = hostDialog && data.hosts.find((item) => item.id === hostDialog.id);
  const grouped = Object.groupBy(available, (item) => item.group);
  return <Layout className="workspace">
    {mobileNav && <button className="nav-overlay" aria-label="关闭导航" onClick={() => setMobileNav(false)} />}
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <button className="brand-button" onClick={() => navigate('overview')} aria-label="HostLink 运营总览"><Brand /></button>
      <nav aria-label="工作台导航">
        {Object.entries(grouped).map(([group, items]) => <div className="nav-group" key={group}>
          <div className="nav-label">{group}</div>
          {items.map(({ key, icon: Icon, title }) => <button className={key === route.key ? 'nav-item nav-active' : 'nav-item'}
            aria-current={key === route.key ? 'page' : undefined} key={key} onClick={() => navigate(key)}>
            <Icon aria-hidden="true" /><span>{title}</span>{key === route.key && <i />}
          </button>)}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        <button onClick={() => navigate('integrations')} className="sidebar-help"><QuestionCircleOutlined /> 接入指南 <ArrowRightOutlined /></button>
        <div className="workspace-state"><i className={identity.demo ? 'demo-dot' : ''} />{identity.demo ? '演示工作区' : '正式工作区'}</div>
      </div>
    </aside>
    <Layout className="workspace-body">
      <header className="topbar">
        <div className="breadcrumbs">
          <Button aria-label="展开导航" className="menu-trigger" type="text" icon={<MenuOutlined />} onClick={() => setMobileNav(true)} />
          <HomeOutlined /><span className="breadcrumb-root">控制台</span><span className="breadcrumb-slash">/</span><b>{route.title}</b>
        </div>
        <div className="top-actions">
          <Button className="refresh-action" type="text" aria-label="刷新数据" title="刷新数据" icon={<ReloadOutlined />} onClick={refresh} />
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'switch', icon: identity.demo ? <SwapOutlined /> : <LogoutOutlined />, label: identity.demo ? '切换身份' : '退出登录', onClick: logout },
          ] }}>
            <button className="profile"><Avatar size={32} icon={<UserOutlined />} /><span>{identity.name}</span><DownOutlined className="profile-arrow" /></button>
          </Dropdown>
        </div>
      </header>
      <main className="content">
        {route.key === 'overview' && <Dashboard data={data} isAdmin={isAdmin} navigate={navigate} openHost={(item) => hostAction(item, 'details')} createHost={() => edit('hosts')} />}
        {route.key === 'hosts' && <Hosts hosts={data.hosts} filters={filters} setFilters={setFilters} isAdmin={isAdmin}
          show={(item) => hostAction(item, 'details')} create={() => edit('hosts')} action={hostAction} />}
        {route.key === 'nodes' && <Nodes rows={data.nodes} edit={(item) => edit('nodes', item)} test={testNode} testing={testing} />}
        {route.key === 'plans' && <Plans rows={data.plans} edit={(item) => edit('plans', item)} isAdmin={isAdmin} />}
        {route.key === 'resellers' && <Resellers rows={data.resellers} edit={(item) => edit('resellers', item)} rotate={rotate} />}
        {route.key === 'integrations' && <Integrations isAdmin={isAdmin} go={navigate} plans={data.plans} />}
        {route.key === 'activity' && <Activity rows={data.activity} />}
      </main>
    </Layout>
    {editor && <Editor state={editor} data={data} isAdmin={isAdmin} save={save} busy={busy} close={() => !busy && setEditor(undefined)} />}
    {activeHost && <HostDialog key={hostDialog.mode} state={hostDialog} host={activeHost}
      close={() => { if (!busy) { setHostDialog(undefined); setCredentials(undefined); } }} run={run} busy={busy}
      credentials={credentials?.id === activeHost.id ? credentials : null} showCredentials={showCredentials} isAdmin={isAdmin} />}
    {shownToken && <Modal open title="分销商 API 令牌" onCancel={() => setShownToken(undefined)} onOk={() => setShownToken(undefined)} cancelButtonProps={{ style: { display: 'none' } }} okText="完成">
      <p>请现在复制令牌。关闭窗口后，系统只显示令牌尾号。</p>
      <Typography.Text copyable className="mono token-output">{shownToken}</Typography.Text>
    </Modal>}
  </Layout>;
}
