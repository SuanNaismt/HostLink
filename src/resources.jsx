import React, { useState } from 'react';
import {
  ApiOutlined, ArrowRightOutlined, BookOutlined, CheckCircleOutlined, CodeOutlined,
  DownloadOutlined, EllipsisOutlined, LockOutlined, PlusOutlined, SearchOutlined, SettingOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Dropdown, Empty, Input, Progress, Select, Space, Table, Tag, Typography } from 'antd';
import { ActionIcon, actions, Domain, fmtDate, hostStatus, money, Provider, providers, statusLabels, storage, Status } from './ui.jsx';

const empty = (text) => <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text} />;
const onMatch = (search, values) => values.join(' ').toLowerCase().includes(search.trim().toLowerCase());
const pageSize = { pageSize: 10, showSizeChanger: false, showTotal: (total) => `共 ${total} 条` };
export function PageIntro({ title, description, children }) {
  return <div className="page-intro"><div><h1>{title}</h1><p>{description}</p></div>{children}</div>;
}
function ActionMenu({ items, label }) {
  return <Dropdown trigger={['click']} menu={{ items: items.map(({ key, name, run, danger }) => ({
    key, label: name, danger, onClick: run,
  })) }}><Button type="text" icon={<EllipsisOutlined />} aria-label={label} /></Dropdown>;
}

export function Hosts({ hosts, filters, setFilters, show, create, action, isAdmin }) {
  const [search, setSearch] = useState('');
  const data = hosts.filter((item) => onMatch(search, [item.domain, item.externalId, item.planName, item.resellerName])
    && (!filters.provider || item.provider === filters.provider)
    && (!filters.status || (filters.status === 'expiring'
      ? ['active', 'suspended'].includes(item.status) && +new Date(item.expiresAt) > Date.now()
        && +new Date(item.expiresAt) <= Date.now() + 7 * 86400000
      : hostStatus(item) === filters.status)));
  const columns = [
    { title: '主机域名 / 业务编号', dataIndex: 'domain', render: (value, row) => <div className="cell-stack">
      <button className="text-button" onClick={() => show(row)}><Domain domain={value} /></button><small className="indent">{row.externalId}</small></div> },
    { title: '套餐 / 节点', dataIndex: 'planName', render: (value, row) => <div className="cell-stack"><b>{value}</b><small>{row.nodeName}</small></div> },
    { title: '上游平台', dataIndex: 'provider', render: (value) => <Provider value={value} /> },
    ...(isAdmin ? [{ title: '分销商', dataIndex: 'resellerName', render: (value) => value || '直管' }] : []),
    { title: '状态', render: (_, row) => <Status value={hostStatus(row)} /> },
    { title: '到期时间', dataIndex: 'expiresAt', render: (value) => fmtDate(value) },
    { title: '操作', width: 84, render: (_, row) => {
      const items = [{ key: 'view', name: '查看详情', run: () => show(row) }];
      if (!row.pending && ['active', 'suspended'].includes(row.status)) {
        const mode = row.status === 'active' ? 'suspend' : 'resume';
        items.push({ key: mode, name: actions[mode][0], run: () => action(row, mode) },
          { key: 'renew', name: '续费主机', run: () => action(row, 'renew') });
        if (row.hasCredentials) items.push({ key: 'password', name: actions.password[0], run: () => action(row, 'password') });
        if (row.provider === 'easypanel') items.push({ key: 'replan', name: actions.replan[0], run: () => action(row, 'replan') });
      }
      if (!row.pending && row.status === 'failed' && !row.externalId.startsWith('voucher:')) {
        items.push({ key: 'retry', name: '重试开通', run: () => action(row, 'retry') });
      }
      if (!row.pending && ['active', 'suspended', 'failed'].includes(row.status)) {
        items.push({ key: 'terminate', name: '终止主机', run: () => action(row, 'terminate'), danger: true });
      }
      if (isAdmin && row.pending && row.error) items.push({ key: 'resolve', name: '核对上游结果', run: () => action(row, 'resolve') });
      return <ActionMenu items={items} label={`${row.domain} 操作`} />;
    } },
  ];
  return <>
    <PageIntro title="虚拟主机" description="查看主机状态，处理开通、续费、暂停和终止。">
      <Button type="primary" icon={<PlusOutlined />} onClick={create}>开通主机</Button>
    </PageIntro>
    <section className="surface resource-table">
      <div className="filters">
        <Input allowClear prefix={<SearchOutlined />} placeholder="搜索域名、业务编号或套餐" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select allowClear placeholder="全部平台" value={filters.provider} onChange={(provider) => setFilters({ ...filters, provider })}
          options={Object.entries(providers).map(([value, label]) => ({ value, label }))} />
        <Select allowClear placeholder="全部状态" value={filters.status} onChange={(status) => setFilters({ ...filters, status })}
          options={['active', 'suspended', 'expiring', 'expired', 'provisioning', 'failed', 'terminated', 'uncertain'].map((value) => (
            { value, label: value === 'expiring' ? '7 天内到期' : statusLabels[value][0] }))} />
      </div>
      <Table rowKey="id" columns={columns} dataSource={data} scroll={{ x: 850 }} pagination={pageSize}
        locale={{ emptyText: empty('没有符合条件的主机') }} />
    </section>
  </>;
}

export function Nodes({ rows, edit, test, testing, remove }) {
  const columns = [
    { title: '节点', dataIndex: 'name', render: (value, row) => <div className="cell-stack"><b>{value}</b><small>{row.url}</small></div> },
    { title: '面板', dataIndex: 'provider', render: (value) => <Provider value={value} /> },
    { title: '区域', dataIndex: 'region' },
    { title: '容量', width: 160, render: (_, row) => <><small>{row.used} / {row.capacity} 台</small>
      <Progress size="small" showInfo={false} percent={Math.min(100, row.used / row.capacity * 100)} /></> },
    { title: '状态', render: (_, row) => row.enabled ? <Status value={row.status} /> : <Tag>已停用</Tag> },
    { title: '上次检测', dataIndex: 'checkedAt', render: (value) => fmtDate(value, true) },
    { title: '操作', render: (_, row) => <Space>
      <Button type="link" size="small" loading={testing === row.id} onClick={() => test(row)}>连接测试</Button>
      <Button type="link" size="small" onClick={() => edit(row)}>编辑</Button>
      <Button type="link" size="small" danger onClick={() => remove(row)}>删除</Button>
    </Space> },
  ];
  return <><PageIntro title="节点管理" description="接入 EasyPanel 与宝塔面板，配置节点容量并检测连接。">
    <Button type="primary" icon={<PlusOutlined />} onClick={() => edit()}>添加节点</Button>
  </PageIntro><section className="surface resource-table">
    <Table rowKey="id" columns={columns} dataSource={rows} scroll={{ x: 890 }} pagination={pageSize}
      locale={{ emptyText: empty('请先添加上游节点') }} />
  </section></>;
}

export function Plans({ rows, edit, isAdmin, remove }) {
  const columns = [
    { title: '套餐 / 编码', dataIndex: 'name', render: (value, row) => <div className="cell-stack"><b>{value}</b><small className="mono">{row.code}</small></div> },
    { title: '面板', dataIndex: 'provider', render: (value) => <Provider value={value} /> },
    { title: '节点', dataIndex: 'nodeName' },
    { title: '标称空间', dataIndex: 'storage', render: storage },
    { title: '标称月流量', dataIndex: 'traffic', render: (value) => value + ' GB' },
    { title: '参考月价', dataIndex: 'price', render: money },
    { title: '状态', dataIndex: 'enabled', render: (value) => <Tag color={value ? 'green' : 'default'}>{value ? '已上架' : '已下架'}</Tag> },
    ...(isAdmin ? [{ title: '操作', render: (_, row) => <Space>
      <Button size="small" type="link" onClick={() => edit(row)}>编辑</Button>
      <Button size="small" type="link" danger onClick={() => remove(row)}>删除</Button>
    </Space> }] : []),
  ];
  return <><PageIntro title={isAdmin ? '套餐管理' : '可用套餐'} description="按节点配置主机套餐。套餐编码用于魔方财务商品映射。">
    {isAdmin && <Button type="primary" icon={<PlusOutlined />} onClick={() => edit()}>创建套餐</Button>}
  </PageIntro><section className="surface resource-table">
    <Table rowKey="id" columns={columns} dataSource={rows} scroll={{ x: 820 }} pagination={pageSize}
      locale={{ emptyText: empty('暂无可用套餐') }} />
  </section></>;
}

export function Resellers({ rows, edit, rotate, enablePassword }) {
  const [search, setSearch] = useState('');
  const columns = [
    { title: '分销商', dataIndex: 'name', render: (value, row) => <div className="cell-stack"><b>{value}</b><small>{row.email}</small></div> },
    { title: '主机额度', render: (_, row) => `${row.used} / ${row.quota} 台` },
    { title: '已授权套餐', dataIndex: 'planIds', render: (value) => value.length + ' 个' },
    { title: '状态', dataIndex: 'enabled', render: (value) => <Tag color={value ? 'green' : 'default'}>{value ? '已启用' : '已停用'}</Tag> },
    { title: '令牌尾号', dataIndex: 'tokenHint', className: 'mono' },
    { title: '操作', render: (_, row) => <Space>
      <Button type="link" size="small" onClick={() => edit(row)}>编辑</Button>
      {!row.login && <Button type="link" size="small" onClick={() => enablePassword(row)}>配置密码登录</Button>}
      <Button type="link" size="small" onClick={() => rotate(row)}>轮换令牌</Button>
    </Space> },
  ];
  return <><PageIntro title="分销商" description="分配套餐与主机额度，为每家分销商管理独立的 API 令牌。">
    <Button type="primary" icon={<PlusOutlined />} onClick={() => edit()}>添加分销商</Button>
  </PageIntro><section className="surface resource-table">
    <div className="filters"><Input allowClear prefix={<SearchOutlined />} placeholder="搜索分销商或邮箱" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
    <Table rowKey="id" columns={columns} dataSource={rows.filter((item) => onMatch(search, [item.name, item.email]))}
      scroll={{ x: 790 }} pagination={pageSize} locale={{ emptyText: empty('暂无分销商') }} />
  </section></>;
}

export function Integrations({ go, isAdmin, plans }) {
  const apiBase = window.location.origin + '/api/v1';
  return <><PageIntro title="财务对接" description="将魔方财务商品映射到 HostLink 套餐，开通后同步主机生命周期。" />
    <div className="integration-grid">
      <Card className="surface integration-primary">
        <div className="integration-heading"><span className="metric-icon tint-purple"><ApiOutlined /></span>
          <div><h2>魔方财务</h2><p>PHP 服务器模块</p></div></div>
        <div className="integration-endpoint"><span>API 地址</span><Typography.Text className="mono" copyable>{apiBase}</Typography.Text></div>
        <ol className="steps">
          <li><LockOutlined /><div><b>配置分销商令牌</b><p>在魔方财务的子接口填写 HostLink HTTPS 地址，密码填写分销商令牌。</p></div></li>
          <li><SettingOutlined /><div><b>映射商品与套餐</b><p>选择 HostLink 模块，在商品配置填写套餐编码和域名后缀。</p></div></li>
          <li><CheckCircleOutlined /><div><b>测试订单生命周期</b><p>在目标版本中验证连接、开通、续费、暂停、恢复及终止。</p></div></li>
        </ol>
        <Space wrap>
          <Button type="primary" href="/downloads/hostlink.php" icon={<DownloadOutlined />}>下载服务器模块</Button>
          <Button href="/downloads/EP_Agent.php" icon={<DownloadOutlined />}>SWAPIDC / VHMS 模块</Button>
          {isAdmin && <Button onClick={() => go('resellers')}>管理分销商 <ArrowRightOutlined /></Button>}
        </Space>
      </Card>
      <Card className="surface integration-aside">
        <div className="integration-heading"><span className="metric-icon tint-blue"><CodeOutlined /></span><div><h2>API 接口</h2><p>使用 Bearer 令牌认证</p></div></div>
        <div className="endpoint-list">
          {[['GET', '/plans', '查询已授权套餐'], ['POST', '/services', '开通主机'],
            ['GET', '/services/{编号}', '查询主机状态'], ['POST', '/services/{编号}/{动作}', '续费、暂停、恢复、终止']].map(([method, path, desc]) => (
            <div key={method + path}><Tag color={method === 'GET' ? 'blue' : 'purple'}>{method}</Tag><b className="mono">{path}</b><small>{desc}</small></div>))}
        </div>
        <Button type="link" icon={<BookOutlined />} onClick={() => go('plans')}>查看套餐编码（{plans.length}）</Button>
      </Card>
    </div>
    <Alert className="integration-alert" showIcon type="info"
      title="联调要求" description="模块按 idcsmart_common 的回调结构开发。部署前用目标版本做测试订单，并检查续费回调传入的到期时间。" />
  </>;
}

export function Activity({ rows }) {
  const [filter, setFilter] = useState();
  return <><PageIntro title="操作日志" description="查看主机生命周期、节点检测和分销商配置的操作记录。" />
    <section className="surface resource-table">
      <div className="filters">
        <Select placeholder="全部执行结果" allowClear value={filter} onChange={setFilter}
          options={[{ value: 'success', label: '成功' }, { value: 'failed', label: '失败' }, { value: 'uncertain', label: '待核对' }]} />
      </div>
      <Table rowKey="id" dataSource={rows.filter((row) => !filter || row.result === filter)} columns={[
        { title: '操作', dataIndex: 'action', render: (value, row) => <Space><ActionIcon action={value} failed={row.result !== 'success'} />{actions[value]?.[0] || value}</Space> },
        { title: '对象', dataIndex: 'target' }, { title: '操作人', dataIndex: 'actor' },
        { title: '结果', dataIndex: 'result', render: (value) => <Status context="log" value={value} /> },
        { title: '时间', dataIndex: 'createdAt', render: (value) => fmtDate(value, true) },
      ]} scroll={{ x: 650 }} pagination={pageSize} locale={{ emptyText: empty('暂无操作记录') }} />
    </section>
  </>;
}
