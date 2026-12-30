import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightOutlined, CalendarOutlined, ClockCircleOutlined, CloudServerOutlined,
  CloudSyncOutlined, DeploymentUnitOutlined, PlusOutlined, TeamOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Button, Empty, Segmented, Table } from 'antd';
import { ActionIcon, actions, Domain, fmtDate, hostStatus, Provider, relative, Status } from './ui.jsx';

function Metric({ title, value, unit, icon: Icon, color, detail, onClick }) {
  return <button className="metric surface" onClick={onClick}>
    <div className="metric-top"><span className={`metric-icon tint-${color}`}><Icon /></span><span>{title}</span></div>
    <div className="metric-value">{value.toLocaleString('zh-CN')} <small>{unit}</small></div>
    <div className="metric-description">{detail}</div>
  </button>;
}

function groupByDay(hosts, count) {
  const result = Array.from({ length: count }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - count + index + 1);
    return { label: `${date.getMonth() + 1}/${date.getDate()}`, key: date.toDateString(), value: 0 };
  });
  const lookup = new Map(result.map((item) => [item.key, item]));
  for (const host of hosts) {
    if (host.status === 'failed' || host.status === 'provisioning') continue;
    const row = lookup.get(new Date(host.createdAt).toDateString());
    if (row) row.value += 1;
  }
  return result;
}

function ActivityChart({ hosts }) {
  const [range, setRange] = useState(7);
  const [hovered, setHovered] = useState(null);
  const canvas = useRef(null);
  const values = groupByDay(hosts, range);
  const key = JSON.stringify(values);
  useEffect(() => {
    const data = JSON.parse(key);
    const element = canvas.current;
    const draw = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      element.width = width * ratio;
      element.height = height * ratio;
      const ctx = element.getContext('2d');
      ctx.scale(ratio, ratio);
      const left = 29, right = width - 13, top = 12, bottom = height - 29;
      const step = Math.max(1, Math.ceil(Math.max(...data.map(({ value }) => value)) / 4));
      ctx.font = '11px Inter, system-ui, sans-serif';
      for (let i = 0; i <= 4; i += 1) {
        const y = bottom - (bottom - top) * i / 4;
        ctx.strokeStyle = '#ebedf4';
        ctx.setLineDash(i === 0 ? [] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(right, y);
        ctx.stroke();
        ctx.fillStyle = '#73768e';
        ctx.textAlign = 'right';
        ctx.fillText(String(i * step), left - 9, y + 4);
      }
      const points = data.map(({ value }, i) => [left + (right - left) * i / (data.length - 1), bottom - value / (step * 4) * (bottom - top)]);
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(...points[0]);
        for (let i = 1; i < points.length; i += 1) {
          const [x, y] = points[i];
          const [px, py] = points[i - 1];
          ctx.bezierCurveTo((px + x) / 2, py, (px + x) / 2, y, x, y);
        }
      };
      const gradient = ctx.createLinearGradient(0, top, 0, bottom);
      gradient.addColorStop(0, '#6e55f63b');
      gradient.addColorStop(1, '#6e55f603');
      trace();
      ctx.lineTo(right, bottom);
      ctx.lineTo(left, bottom);
      ctx.fillStyle = gradient;
      ctx.fill();
      trace();
      ctx.strokeStyle = '#6d55ed';
      ctx.setLineDash([]);
      ctx.lineWidth = 2.5;
      ctx.stroke();
      const skip = data.length <= 7 ? 1 : Math.ceil((data.length - 1) / 6);
      points.forEach(([x, y], i) => {
        if (i % skip === 0 || i === data.length - 1) {
          ctx.fillStyle = '#73768e';
          ctx.textAlign = 'center';
          const half = ctx.measureText(data[i].label).width / 2;
          ctx.fillText(data[i].label, Math.min(x, width - half - 1), height - 7);
        }
        if (data.length <= 7 || hovered === i) {
          ctx.beginPath();
          ctx.arc(x, y, hovered === i ? 5 : 3, 0, Math.PI * 2);
          ctx.fillStyle = '#fff';
          ctx.fill();
          ctx.stroke();
        }
      });
    };
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [key, hovered]);
  return <section className="surface chart-panel">
    <div className="panel-head">
      <div><h2>主机开通趋势</h2><p>按日统计新增主机</p></div>
      <Segmented size="small" value={range} onChange={(value) => { setRange(value); setHovered(null); }}
        options={[{ label: '近 7 天', value: 7 }, { label: '近 14 天', value: 14 }, { label: '近 30 天', value: 30 }]} />
    </div>
    <div className="plot-legend"><i />新增主机
      {hovered !== null && <span>{values[hovered].label} · {values[hovered].value} 台</span>}
    </div>
    <canvas ref={canvas} className="plot" role="img" aria-label={values.map(({ label, value }) => `${label} ${value} 台`).join('，')}
      onMouseMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const index = Math.round((event.clientX - rect.left - 29) / (rect.width - 42) * (values.length - 1));
        setHovered(Math.max(0, Math.min(values.length - 1, index)));
      }} onMouseLeave={() => setHovered(null)} />
  </section>;
}

function Distribution({ hosts, onOpen }) {
  const live = hosts.filter(({ status }) => status === 'active' || status === 'suspended');
  const easy = live.filter(({ provider }) => provider === 'easypanel').length;
  const bt = live.length - easy;
  const easyShare = live.length ? Math.round(easy / live.length * 100) : 0;
  return <section className="surface distribution">
    <div className="panel-head"><div><h2>主机平台分布</h2><p>按上游面板统计</p></div><DeploymentUnitOutlined className="panel-indicator" /></div>
    <div className="donut" style={{ '--share': easyShare + '%', '--base': live.length ? '#31bfa2' : '#ececf6' }}>
      <div><strong>{live.length}</strong><span>已开通主机</span></div>
    </div>
    <div className="dist-legend">
      <button onClick={() => onOpen('easypanel')}><i className="dot-purple" /><span>EasyPanel</span><b>{easy}</b><small>{easyShare}%</small></button>
      <button onClick={() => onOpen('baota')}><i className="dot-teal" /><span>宝塔面板</span><b>{bt}</b><small>{live.length ? 100 - easyShare : 0}%</small></button>
    </div>
  </section>;
}

export function Dashboard({ data, isAdmin, navigate, openHost, createHost }) {
  const { hosts, nodes, resellers, activity } = data;
  const running = hosts.filter((item) => hostStatus(item) === 'active').length;
  const limit = Date.now() + 7 * 86400000;
  const expiring = hosts.filter((item) => ['active', 'suspended'].includes(item.status)
    && +new Date(item.expiresAt) > Date.now() && +new Date(item.expiresAt) <= limit).length;
  const total = hosts.filter((item) => item.status !== 'terminated').length;
  const online = nodes.filter((item) => item.enabled && item.status === 'online').length;
  const partners = resellers.filter((item) => item.enabled).length;
  const columns = [
    { title: '主机域名', dataIndex: 'domain', render: (value, row) => <button className="text-button" onClick={() => openHost(row)}><Domain domain={value} /></button> },
    { title: '上游平台', dataIndex: 'provider', render: (value) => <Provider value={value} /> },
    { title: '状态', render: (_, row) => <Status value={hostStatus(row)} /> },
    { title: '到期时间', dataIndex: 'expiresAt', render: (value) => <span className="muted">{fmtDate(value)}</span> },
  ];
  return <>
    <div className="page-intro">
      <div><h1>运营总览</h1><p>查看主机、节点和分销业务的运行情况。</p></div>
      <span className="date-chip"><CalendarOutlined />{new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' }).format(new Date())}</span>
    </div>
    <section className="hero">
      <div className="hero-content">
        <span className="hero-platforms"><i /> EasyPanel <span>·</span> 宝塔面板</span>
        <h2>虚拟主机分销工作台</h2>
        <p>集中管理多面板节点、主机套餐与分销商开通流程。</p>
        <div className="hero-actions">
          <Button type="primary" icon={<PlusOutlined />} onClick={createHost}>开通主机</Button>
          <Button onClick={() => navigate(isAdmin ? 'nodes' : 'plans')}>{isAdmin ? '查看节点' : '查看套餐'}<ArrowRightOutlined /></Button>
        </div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <span className="orbit orbit-a" /><span className="orbit orbit-b" /><span className="orbit orbit-c" />
        <span className="orbit-light orbit-light-a" /><span className="orbit-light orbit-light-b" /><span className="orbit-light orbit-light-c" />
        <span className="floating-icon floating-left"><CloudSyncOutlined /></span>
        <span className="floating-icon floating-right"><ThunderboltOutlined /></span>
        <div className="server-stack"><i /><i /><i /></div>
      </div>
    </section>
    <div className="metric-grid">
      <Metric title="虚拟主机" value={total} unit="台" icon={CloudServerOutlined} color="purple"
        detail={<><b className="green-text">{running}</b> 台运行中</>} onClick={() => navigate('hosts')} />
      {isAdmin && <Metric title="在线节点" value={online} unit="个" icon={DeploymentUnitOutlined} color="blue"
        detail={`共接入 ${nodes.length} 个节点`} onClick={() => navigate('nodes')} />}
      {isAdmin && <Metric title="启用分销商" value={partners} unit="家" icon={TeamOutlined} color="green"
        detail={`共 ${resellers.length} 家分销商`} onClick={() => navigate('resellers')} />}
      <Metric title="即将到期" value={expiring} unit="台" icon={ClockCircleOutlined} color="amber"
        detail="未来 7 天内到期" onClick={() => navigate('hosts', { status: 'expiring' })} />
    </div>
    <div className="dashboard-grid">
      <ActivityChart hosts={hosts} />
      <Distribution hosts={hosts} onOpen={(provider) => navigate('hosts', { provider })} />
      <section className="surface recent-hosts">
        <div className="panel-head"><div><h2>最近开通</h2><p>近期新增的虚拟主机</p></div>
          <Button type="link" onClick={() => navigate('hosts')}>查看全部 <ArrowRightOutlined /></Button></div>
        <Table rowKey="id" columns={columns} dataSource={hosts.filter((item) => !['failed', 'provisioning'].includes(item.status)).slice(0, 5)}
          size="middle" pagination={false} scroll={{ x: 510 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有开通记录" /> }} />
      </section>
      <section className="surface recent-activity">
        <div className="panel-head"><div><h2>最近动态</h2><p>最近的分销与节点操作</p></div>
          <Button type="link" onClick={() => navigate('activity')}>全部 <ArrowRightOutlined /></Button></div>
        <div className="event-list">
          {activity.slice(0, 5).map((item) => <div key={item.id} className="event">
            <ActionIcon action={item.action} failed={item.result !== 'success'} />
            <div><b>{actions[item.action]?.[0] || item.action}</b><small title={item.target}>{item.target}</small></div>
            <time title={fmtDate(item.createdAt, true)}>{relative(item.createdAt)}</time>
          </div>)}
          {activity.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无操作记录" />}
        </div>
      </section>
    </div>
  </>;
}
