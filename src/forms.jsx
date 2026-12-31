import React from 'react';
import { Alert, Button, Descriptions, Form, Input, InputNumber, Modal, Select, Space, Switch, Typography } from 'antd';
import { CopyOutlined, ExportOutlined } from '@ant-design/icons';
import { actions, fmtDate, hostStatus, localInput, Provider, Status } from './ui.jsx';

const { Item } = Form;
const required = [{ required: true, message: '请填写此项' }];
const field = (name, label, control, options = {}) => <Item name={name} label={label} rules={required} {...options}>{control}</Item>;
const numeric = (min = 1) => <InputNumber min={min} precision={0} style={{ width: '100%' }} />;
const initialDate = () => localInput(Date.now() + 30 * 86400000);

export function Editor({ state, data, isAdmin, save, close, busy }) {
  const [form] = Form.useForm();
  const current = state.item;
  const target = state.target;
  const kind = state.kind;
  const name = { hosts: '开通主机', nodes: current ? '编辑节点' : '添加节点',
    plans: current ? '编辑套餐' : '创建套餐', resellers: current ? '编辑分销商' : '添加分销商' }[kind];
  const defaults = {
    hosts: { externalId: 'manual-' + crypto.randomUUID().slice(0, 12), expiresAt: initialDate(),
      ...(target && { resellerId: target.id, domain: target.domain || undefined }) },
    nodes: { provider: 'easypanel', capacity: 100, siteRoot: '/www/wwwroot', ftpPort: 21, enabled: true },
    plans: { storage: 1024, traffic: 30, price: 19, enabled: true },
    resellers: { quota: 50, planIds: [], enabled: true },
  };
  const initial = current ? { ...current, enabled: !!current.enabled,
    ...(kind === 'plans' && { price: current.price / 100 }) } : defaults[kind];
  const provider = Form.useWatch('provider', form) || initial.provider;
  const nodeId = Form.useWatch('nodeId', form) || initial.nodeId;
  const resellerId = Form.useWatch('resellerId', form);
  const account = target ?? data.resellers.find((item) => item.id === resellerId);
  const choices = data.plans.filter((item) => item.enabled && (!account || account.planIds.includes(item.id))
    && (!isAdmin || data.nodes.find((node) => node.id === item.nodeId)?.enabled));

  function submit(values) {
    if (kind === 'hosts') {
      values.expiresAt = new Date(values.expiresAt).toISOString();
      if (target) values.resellerId = target.id;
    }
    if (kind === 'plans') values.price = Math.round(values.price * 100);
    if (kind === 'nodes' && !values.secret?.trim()) delete values.secret;
    if (kind === 'nodes' && !values.ftpHost?.trim()) delete values.ftpHost;
    if (kind === 'nodes' && !values.siteRoot) values.siteRoot = initial.siteRoot || '/www/wwwroot';
    save(kind, current, values);
  }
  return <Modal open title={name} onCancel={close} onOk={() => form.submit()} okText={current ? '保存' : kind === 'hosts' ? '开通' : '创建'} confirmLoading={busy} width={520}>
    <Form layout="vertical" form={form} initialValues={initial} onFinish={submit} className="editor-form">
      {kind === 'hosts' && <>
        {field('domain', '主机域名', <Input placeholder="www.example.com" />)}
        {target && <Alert title={`代开给 ${target.login}`} type="info" showIcon />}
        {!target && isAdmin && field('resellerId', '分销商', <Select allowClear placeholder="直管主机" onChange={() => form.setFieldValue('planCode', undefined)}
          options={data.resellers.filter((item) => item.enabled).map((item) => ({ value: item.id, label: item.name }))} />, { rules: [] })}
        {field('planCode', '主机套餐', <Select placeholder="选择可用套餐" options={choices.map((item) => ({ value: item.code, label: `${item.name} · ${item.code}` }))} />)}
        <div className="form-grid">
          {field('externalId', '业务编号', <Input />)}
          {field('expiresAt', '到期时间', <Input type="datetime-local" />)}
        </div>
      </>}
      {kind === 'nodes' && <>
        <div className="form-grid">{field('name', '节点名称', <Input placeholder="香港 · HK-01" />)}
          {field('region', '所在区域', <Input placeholder="中国香港" />)}</div>
        {field('provider', '面板类型', <Select options={[{ value: 'easypanel', label: 'EasyPanel (Kangle)' }, { value: 'baota', label: '宝塔面板' }]} />)}
        {field('url', '面板地址', <Input placeholder={provider === 'baota' ? 'https://panel.example.com:8888' : 'https://panel.example.com:3312'} />)}
        {field('secret', provider === 'baota' ? 'API 密钥' : '通信安全码', <Input.Password autoComplete="new-password"
          placeholder={current ? '留空沿用已保存的密钥' : '输入节点接口密钥'} />, { rules: [] })}
        <div className="form-grid">{field('capacity', '主机容量（台）', numeric())}
          {provider === 'baota' && field('siteRoot', '网站根目录', <Input placeholder="/www/wwwroot" />)}</div>
        {provider === 'baota' && <div className="form-grid">
          {field('ftpHost', 'FTPS 域名（可选）', <Input placeholder="ftp.example.com" />, { rules: [] })}
          {field('ftpPort', 'FTPS 端口', numeric(), { rules: [] })}
        </div>}
        <Item name="enabled" label="允许开通" valuePropName="checked"><Switch /></Item>
      </>}
      {kind === 'plans' && <>
        <div className="form-grid">{field('name', '套餐名称', <Input placeholder="标准型" />)}
          {field('code', '套餐编码', <Input placeholder="standard-hk" disabled={!!current} />)}</div>
        {field('nodeId', '目标节点', <Select disabled={!!current} placeholder="选择节点" options={data.nodes.map((node) => ({ value: node.id, label: node.name }))} />)}
        {field('template', data.nodes.find((node) => node.id === nodeId)?.provider === 'baota' ? '宝塔 PHP 版本（00 表示纯静态）' : 'EasyPanel 上游产品 ID',
          <Input inputMode="numeric" placeholder="输入对应的上游配置" />)}
        <div className="form-grid three">
          {field('storage', '标称空间（MB）', numeric())}{field('traffic', '标称月流量（GB）', numeric())}
          {field('price', '参考月价（元）', <InputNumber min={0} precision={2} style={{ width: '100%' }} />)}
        </div>
        <Item name="enabled" label="上架销售" valuePropName="checked"><Switch /></Item>
      </>}
      {kind === 'resellers' && <>
        {field('name', '分销商名称', <Input />)}
        {field('email', '联系邮箱', <Input type="email" />)}
        {field('quota', '主机额度（台）', numeric())}
        {field('planIds', '授权套餐', <Select mode="multiple" placeholder="选择允许开通的套餐"
          options={data.plans.map((plan) => ({ value: plan.id, label: `${plan.name} · ${plan.code}` }))} />, { rules: [] })}
        <Item name="enabled" label="允许登录与调用 API" valuePropName="checked"><Switch /></Item>
      </>}
    </Form>
  </Modal>;
}

export function HostDialog({ state, close, run, busy, host, credentials, showCredentials, isAdmin, plans }) {
  const [form] = Form.useForm();
  const { mode } = state;
  const applied = Form.useWatch('applied', form);
  if (mode === 'details') {
    const rows = [
      ['域名', host.domain], ['业务编号', host.externalId], ['平台', <Provider value={host.provider} />],
      ['节点', host.nodeName], ['套餐', host.planName], ['状态', <Status value={hostStatus(host)} />],
      ['创建时间', fmtDate(host.createdAt, true)], ['到期时间', fmtDate(host.expiresAt, true)], ['面板账号', host.username],
    ];
    return <Modal open title="主机详情" onCancel={close} footer={<Button onClick={close}>关闭</Button>} width={590}>
      <Descriptions size="small" column={2} items={rows.map(([label, children]) => ({ key: label, label, children }))} />
      {host.error && <Alert className="dialog-alert" showIcon type="warning" title={host.error} />}
      {isAdmin && host.pending && host.error && <Button className="credentials" onClick={() => run(host, 'resolve')}>核对上游结果</Button>}
      {!!host.hasCredentials && <div className="credentials">
        {credentials ? <Space direction="vertical">
          <Typography.Text copyable={{ text: credentials.password, icon: <CopyOutlined /> }} className="mono">{credentials.password}</Typography.Text>
          {credentials.type === 'ftps'
            ? <Typography.Text>FTPS（显式 TLS） {credentials.hostname}:{credentials.port}</Typography.Text>
            : <Button href={credentials.panelUrl} target="_blank" rel="noreferrer" icon={<ExportOutlined />}>打开 EasyPanel 用户面板</Button>}
        </Space> : <Button onClick={() => showCredentials(host)}>查看主机凭据</Button>}
      </div>}
    </Modal>;
  }
  const title = mode === 'retry' ? '重试开通' : mode === 'resolve' ? '核对上游结果' : actions[mode][0];
  const messages = {
    suspend: '暂停后，上游面板将停止该站点服务。',
    resume: '恢复后，上游面板将重新启用该站点。',
    terminate: host.provider === 'easypanel' ? 'EasyPanel 将删除虚拟主机，站点数据可能被清除。请确认已完成备份。'
      : '将删除宝塔站点配置。请确认业务已终止。',
    retry: '将按当前套餐重新向上游发起开通。',
    resolve: '请先在上游面板核对实际状态。选择结果会解除待核对状态。',
  };
  const commit = (values) => {
    if (values.expiresAt) values.expiresAt = new Date(values.expiresAt).toISOString();
    run(host, mode, values);
  };
  return <Modal open title={title} okText={mode === 'terminate' ? '确认终止' : '确认'} onCancel={close}
    onOk={() => form.submit()} okButtonProps={{ danger: mode === 'terminate' }} confirmLoading={busy}>
    <div className="dialog-host">{host.domain}</div>
    {messages[mode] && <p className="muted">{messages[mode]}</p>}
    <Form layout="vertical" form={form} onFinish={commit}
      initialValues={{ expiresAt: localInput(Math.max(Date.now(), +new Date(host.expiresAt)) + 30 * 86400000) }}>
      {(mode === 'renew' || mode === 'retry') && field('expiresAt', '到期时间', <Input type="datetime-local" />)}
      {mode === 'password' && field('password', '新的主机密码', <Input.Password autoComplete="new-password" placeholder="12–64 位，允许 !@._-" />)}
      {mode === 'replan' && field('planCode', '同节点的新套餐', <Select options={plans.filter((plan) =>
        plan.enabled && plan.nodeId === host.nodeId && plan.id !== host.planId)
        .map((plan) => ({ value: plan.code, label: plan.name }))} />)}
      {mode === 'resolve' && <>
        {field('applied', '上游实际结果', <Select options={[{ value: true, label: '上游已完成该操作' }, { value: false, label: '上游未执行该操作' }]} />)}
        {applied && host.provider === 'baota' && host.pending === 'create' && field('remoteId', '宝塔站点 ID', <Input inputMode="numeric" />)}
      </>}
    </Form>
  </Modal>;
}
