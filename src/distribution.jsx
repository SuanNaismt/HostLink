import React, { useEffect, useState } from 'react';
import {
  Alert, App, Button, Card, Descriptions, Form, Input, InputNumber, Modal,
  Select, Space, Switch, Table, Tag, Typography,
} from 'antd';
import { PageIntro } from './resources.jsx';
import { fmtDate } from './ui.jsx';

const required = [{ required: true, message: '请填写此项' }];
const text = (name, value, control = <Input />, rules = required) =>
  <Form.Item name={name} label={value} rules={rules}>{control}</Form.Item>;
const capped = (max = 1000000) => <InputNumber min={1} max={max} precision={0} style={{ width: '100%' }} />;
const planOptions = (plans) => plans.map((p) => ({ value: p.id, label: p.name + ' · ' + p.code }));

function useRows(path, call) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  async function load() {
    setBusy(true);
    try {
      setRows(await call(path));
      setError('');
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { load(); }, [path, call]);
  return { rows, error, busy, load };
}

export function SalesDialog({ dialog, close, submit, plans, resellers = [] }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const { kind, item } = dialog;
  const parentId = Form.useWatch('parentId', form);
  const title = { issue: '发放对接账户', edit: '编辑对接账户', login: '配置密码登录',
    voucher: '生成开通卡密', redeem: '兑换主机', notice: '发布站内公告' }[kind];
  const parent = resellers.find((row) => row.id === (item?.parentId ?? parentId));
  const allowed = parent ? plans.filter((plan) => parent.planIds.includes(plan.id)) : plans;
  const initial = kind === 'edit' ? { ...item, enabled: !!item.enabled } : { count: 1, quota: 5, days: 30, validDays: 30 };
  async function finish(value) {
    setBusy(true);
    try {
      if (kind === 'voucher' && value.redeemBy) value.redeemBy = new Date(value.redeemBy).toISOString();
      if (kind === 'issue') {
        for (const key of ['email', 'domain', 'login']) if (!value[key]?.trim()) delete value[key];
      }
      if (kind === 'edit' && item.customer) value.domain = value.domain?.trim() || null;
      await submit(value);
    } finally {
      setBusy(false);
    }
  }
  return <Modal open title={title} onCancel={() => !busy && close()} onOk={() => form.submit()} confirmLoading={busy}>
    <Form form={form} layout="vertical" initialValues={initial} className="editor-form" onFinish={finish}>
      {kind === 'issue' && <>
        {text('name', '客户备注名')}
        <div className="form-grid">
          {text('count', '发放数量', capped(50))}
          {text('login', '单个账户自定义登录名', <Input placeholder="留空自动生成" />, [])}
        </div>
        {text('email', '联系邮箱', <Input type="email" />, [])}
        {!!resellers.length && text('parentId', '上级分销商', <Select allowClear placeholder="留空由管理员直属发放"
          options={resellers.filter((row) => row.enabled).map((row) => ({ value: row.id, label: row.name }))}
          onChange={() => form.setFieldValue('planIds', [])} />, [])}
      </>}
      {(kind === 'issue' || kind === 'edit') && <>
        {(kind === 'issue' || item.customer) && text('domain', '授权站点域名', <Input placeholder="留空由客户激活时绑定" />, [])}
        <div className="form-grid">
          {text('quota', '主机额度', capped())}
          {kind === 'issue' && text('days', '激活后有效天数', capped(3650))}
          {kind === 'edit' && !!item.customer && text('addDays', '延长有效期（天）', capped(3650), [])}
        </div>
        {text('planIds', '授权套餐', <Select mode="multiple" placement="topLeft" options={planOptions(allowed)} />, kind === 'edit' ? [] : required)}
        {kind === 'edit' && <Form.Item name="enabled" label="启用账号" valuePropName="checked"><Switch /></Form.Item>}
      </>}
      {kind === 'login' && text('login', '账号登录名', <Input autoComplete="off" />)}
      {kind === 'voucher' && <>
        {text('planId', '开通套餐', <Select options={planOptions(plans.filter((plan) => plan.enabled))} />)}
        <div className="form-grid">{text('count', '生成数量', capped(50))}{text('validDays', '主机有效天数', capped(3650))}</div>
        {text('redeemBy', '最迟兑换时间', <Input type="datetime-local" />, [])}
      </>}
      {kind === 'redeem' && <>
        {text('secret', '开通卡密', <Input.Password autoComplete="off" />)}
        {text('domain', '主机域名', <Input placeholder="site.example.com" />)}
      </>}
      {kind === 'notice' && <>{text('title', '公告标题')} {text('body', '公告正文', <Input.TextArea rows={5} maxLength={4000} />)}</>}
    </Form>
  </Modal>;
}

export function SalesAccounts({ call, plans, resellers, showSecrets, refresh, openHost }) {
  const { message, modal } = App.useApp();
  const { rows, error, busy, load } = useRows('/accounts', call);
  const [dialog, setDialog] = useState();
  const [search, setSearch] = useState('');
  async function save(value) {
    try {
      if (dialog.kind === 'issue') {
        const issued = await call('/accounts', 'POST', value);
        showSecrets('对接账号凭据', issued.map(({ login, password, token }) => [login, password, token].join('\t')).join('\n'),
          '每行依次为登录账号、初始密码和 API 令牌。请在关闭前复制。');
      } else {
        value.planIds ??= [];
        await call('/accounts/' + dialog.item.id, 'PUT', value);
        message.success('账户已更新');
      }
      setDialog(undefined);
      await Promise.all([load(), refresh()]);
    } catch (error) { message.error(error.message); }
  }
  function reset(row) {
    modal.confirm({ title: '重置 ' + row.login + ' 的登录密码？', content: '旧密码和密码登录会话会失效。',
      onOk: async () => {
        const value = await call('/accounts/' + row.id + '/reset', 'POST').catch((error) => { message.error(error.message); });
        if (value) showSecrets('新的登录密码', value.login + '\t' + value.password, '请将密码交付给对应账户。');
      } });
  }
  const status = (row) => {
    if (!row.enabled) return <Tag>待审核 / 已停用</Tag>;
    if (row.customer && !row.activatedAt) return <Tag color="gold">待激活</Tag>;
    if (row.expiresAt && +new Date(row.expiresAt) <= Date.now()) return <Tag color="red">已到期</Tag>;
    return <Tag color="green">已启用</Tag>;
  };
  return <>
    <PageIntro title="对接账户" description="发放客户账号，管理授权域名、可售套餐、主机额度和有效期。">
      <Button type="primary" onClick={() => setDialog({ kind: 'issue' })}>发放对接账户</Button>
    </PageIntro>
    {error && <Alert type="error" title={error} showIcon />}
    <section className="surface resource-table">
      <div className="filters"><Input allowClear placeholder="搜索登录名、客户名或域名" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <Table rowKey="id" loading={busy} scroll={{ x: 900 }}
        dataSource={rows.filter((row) => [row.login, row.name, row.domain, row.email].some((v) => v?.toLowerCase().includes(search.trim().toLowerCase())))}
        columns={[
          { title: '登录账号', dataIndex: 'login' }, { title: '备注名', dataIndex: 'name' },
          { title: '类型', render: (_, row) => row.customer ? '客户' : '分销商' },
          { title: '域名授权', render: (_, row) => row.domain || '—' },
          { title: '主机额度', render: (_, row) => row.used + ' / ' + row.quota },
          { title: '到期日', render: (_, row) => fmtDate(row.expiresAt) },
          { title: '状态', render: (_, row) => status(row) },
          { title: '操作', render: (_, row) => <Space wrap>
            <Button size="small" type="link" onClick={() => setDialog({ kind: 'edit', item: row })}>编辑授权</Button>
            <Button size="small" type="link" onClick={() => reset(row)}>重置密码</Button>
            {!!row.customer && !!row.enabled && !!row.activatedAt && (!row.expiresAt || Date.parse(row.expiresAt) > Date.now())
              && <Button size="small" type="link" onClick={() => openHost(row)}>代开主机</Button>}
          </Space> },
        ]} />
    </section>
    {dialog && <SalesDialog dialog={dialog} close={() => setDialog(undefined)} submit={save} plans={plans} resellers={resellers} />}
  </>;
}

export function Vouchers({ call, identity, plans, refresh, showSecrets }) {
  const { message, modal } = App.useApp();
  const { rows, error, busy, load } = useRows('/vouchers', call);
  const [dialog, setDialog] = useState();
  const admin = identity.role === 'admin';
  async function save(value) {
    try {
      if (dialog.kind === 'voucher') {
        const result = await call('/vouchers', 'POST', value);
        showSecrets('新生成的开通卡密', result.codes.join('\n'), '每行一张卡密，请在关闭前复制。');
      } else {
        await call('/vouchers/redeem', 'POST', value);
        message.success('主机已开通，可前往虚拟主机查看');
      }
      setDialog(undefined);
      await Promise.all([load(), refresh()]);
    } catch (error) { message.error(error.message); await load(); }
  }
  function revoke(row) {
    modal.confirm({ title: '撤销卡密 · ' + row.hint, content: '撤销后的卡密无法兑换。',
      onOk: async () => {
        try { await call('/vouchers/' + row.id + '/revoke', 'POST'); await load(); }
        catch (error) { message.error(error.message); }
      } });
  }
  return <>
    <PageIntro title="开通卡密" description="用指定套餐和有效期生成卡密，客户可在线兑换主机。">
      <Space wrap>
        {!admin && <Button onClick={() => setDialog({ kind: 'redeem' })}>兑换主机</Button>}
        {!identity.customer && <Button type="primary" onClick={() => setDialog({ kind: 'voucher' })}>生成卡密</Button>}
      </Space>
    </PageIntro>
    {error && <Alert type="error" title={error} showIcon />}
    <section className="surface resource-table">
      <Table rowKey="id" dataSource={rows} loading={busy} scroll={{ x: 640 }} columns={[
        { title: '卡密尾号', dataIndex: 'hint' }, { title: '套餐', dataIndex: 'planName' },
        { title: '有效天数', dataIndex: 'validDays' }, { title: '兑换截止', render: (_, row) => fmtDate(row.redeemBy) },
        { title: '兑换域名', render: (_, row) => row.domain || '—' },
        { title: '状态', render: (_, row) => row.revokedAt ? <Tag>已撤销</Tag> : row.redeemerId
          ? <Tag color="gold">{['active', 'suspended', 'terminated'].includes(row.hostStatus) ? '已兑换' : '已领取 · 待完成开通'}</Tag>
          : row.redeemBy && Date.parse(row.redeemBy) <= Date.now() ? <Tag>已过期</Tag> : <Tag color="green">可兑换</Tag> },
        { title: '操作', render: (_, row) => !row.revokedAt && !row.redeemerId && (admin || row.issuerId === identity.id)
          && <Button type="link" danger onClick={() => revoke(row)}>撤销</Button> },
      ]} />
    </section>
    {dialog && <SalesDialog dialog={dialog} close={() => setDialog(undefined)} submit={save} plans={plans} />}
  </>;
}

export function AccountCenter({ identity, call, reloadIdentity, showSecrets, logout }) {
  const { message } = App.useApp();
  const { rows, error, busy, load } = useRows('/account', call);
  const [working, setWorking] = useState('');
  const [emailHint, setEmailHint] = useState('');
  const account = rows.account;
  async function submit(key, value, done) {
    setWorking(key);
    try {
      const output = await call('/account/' + key, 'POST', value);
      if (done) await done(output);
    } catch (error) { message.error(error.message); }
    finally { setWorking(''); }
  }
  return <>
    <PageIntro title="账户中心" description="管理登录凭据、域名授权和邮箱验证。" />
    {error && <Alert type="error" title={error} showIcon />}
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card title="账号资料" loading={busy}>
        <Descriptions column={{ xs: 1, sm: 2, lg: 3 }} items={[
          { key: 'name', label: '名称', children: identity.name },
          { key: 'login', label: '登录名', children: account?.login || '令牌登录' },
          { key: 'email', label: '邮箱', children: account?.email || '—' },
          { key: 'domain', label: '授权站点域名', children: account?.domain || '—' },
          { key: 'expiry', label: '账号到期', children: fmtDate(account?.expiresAt) },
          { key: 'token', label: '令牌尾号', children: account?.tokenHint || '—' },
        ]} />
      </Card>
      {identity.expired && <Alert type="warning" title="账号已到期，请联系上级分销商延长有效期。" showIcon />}
      {identity.needsActivation && <Card title="绑定域名并激活">
        <Form layout="vertical" initialValues={{ domain: account?.domain }} key={account?.domain || ''}
          onFinish={(value) => submit('activate', value, async () => { message.success('账户已激活'); await reloadIdentity(); })}>
          {text('domain', '授权域名', <Input placeholder="example.com" readOnly={!!account?.domain} />)}
          <Button htmlType="submit" type="primary" loading={working === 'activate'}>激活账户</Button>
        </Form>
      </Card>}
      {account?.login && <Card title="修改登录密码">
        <Form layout="vertical" onFinish={(value) => submit('password', value, () => { message.success('密码已更新，请重新登录'); logout(); })}>
          {text('current', '当前密码', <Input.Password autoComplete="current-password" />)}
          {text('password', '新密码（至少 12 位）', <Input.Password autoComplete="new-password" />)}
          <Button htmlType="submit" loading={working === 'password'}>更新密码</Button>
        </Form>
      </Card>}
      {account?.login && account.email && <Card title="邮箱验证">
        {account.verifiedAt ? <Tag color="green">已验证</Tag> : rows.emailAvailable
          ? <Form layout="vertical" onFinish={(value) => submit('email/verify', value, async () => { message.success('邮箱已验证'); await load(); })}>
            <Space orientation="vertical">
              <Button loading={working === 'email/send'} onClick={() => submit('email/send', {}, (data) => {
                setEmailHint(data.demoCode ? '演示验证码 ' + data.demoCode : '验证码已发往 ' + account.email);
              })}>发送验证码</Button>
              {emailHint && <Typography.Text>{emailHint}</Typography.Text>}
            </Space>
            {text('code', '邮件验证码', <Input inputMode="numeric" maxLength={6} />)}
            <Button htmlType="submit" loading={working === 'email/verify'}>验证邮箱</Button>
          </Form> : <Typography.Text type="secondary">主控尚未设置 SMTP 邮件服务。</Typography.Text>}
      </Card>}
      {identity.id && <Card title="对接令牌">
        <Button loading={working === 'token'} onClick={() => submit('token', {}, (data) =>
          showSecrets('新的对接令牌', data.token, '旧令牌已失效，请更新财务接口或下次登录使用的令牌。'))}>轮换对接令牌</Button>
        <Typography.Paragraph type="secondary">轮换会使当前 API 令牌失效。</Typography.Paragraph>
      </Card>}
    </Space>
  </>;
}

export function Announcements({ call, admin }) {
  const { message } = App.useApp();
  const { rows, error, busy, load } = useRows('/announcements', call);
  const [show, setShow] = useState(false);
  async function publish(value) {
    try { await call('/announcements', 'POST', value); setShow(false); await load(); }
    catch (error) { message.error(error.message); }
  }
  async function unpublish(id) {
    try { await call('/announcements/' + id + '/unpublish', 'POST'); await load(); }
    catch (error) { message.error(error.message); }
  }
  return <>
    <PageIntro title="站内公告" description="查看平台发布的通知。">
      {admin && <Button type="primary" onClick={() => setShow(true)}>发布公告</Button>}
    </PageIntro>
    {error && <Alert type="error" title={error} />}
    <Space orientation="vertical" style={{ width: '100%' }}>
      {!busy && !rows.length && <Card>暂无公告</Card>}
      {rows.map((row) => <Card key={row.id} title={row.title} extra={<Space>
        <Typography.Text type="secondary">{fmtDate(row.createdAt, true)}</Typography.Text>
        {admin && (row.publishedAt ? <Button type="link" onClick={() => unpublish(row.id)}>撤下</Button> : <Tag>已撤下</Tag>)}
      </Space>}><Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{row.body}</Typography.Paragraph></Card>)}
    </Space>
    {show && <SalesDialog dialog={{ kind: 'notice' }} close={() => setShow(false)} submit={publish} plans={[]} />}
  </>;
}
