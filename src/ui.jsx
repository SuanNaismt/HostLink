import React from 'react';
import {
  ApiOutlined, AppstoreOutlined, AuditOutlined, CloudServerOutlined, CodeOutlined,
  CreditCardOutlined, DashboardOutlined, DatabaseOutlined, DeploymentUnitOutlined, GlobalOutlined,
  PauseCircleOutlined, PlayCircleOutlined, PlusOutlined, ReloadOutlined, SettingOutlined,
  TeamOutlined, ThunderboltOutlined, UserOutlined,
} from '@ant-design/icons';
import { Tag } from 'antd';

export const pages = [
  { key: 'overview', title: '运营总览', icon: DashboardOutlined, group: '工作台' },
  { key: 'hosts', title: '虚拟主机', icon: CloudServerOutlined, group: '资源管理' },
  { key: 'nodes', title: '节点管理', icon: DeploymentUnitOutlined, group: '资源管理', admin: true },
  { key: 'plans', title: '套餐管理', icon: AppstoreOutlined, group: '资源管理' },
  { key: 'resellers', title: '分销商', icon: TeamOutlined, group: '分销运营', admin: true },
  { key: 'accounts', title: '对接账户', icon: TeamOutlined, group: '分销运营', manager: true },
  { key: 'vouchers', title: '开通卡密', icon: CreditCardOutlined, group: '分销运营' },
  { key: 'integrations', title: '财务对接', icon: ApiOutlined, group: '分销运营' },
  { key: 'account', title: '账户中心', icon: UserOutlined, group: '工作台' },
  { key: 'announcements', title: '站内公告', icon: AuditOutlined, group: '工作台' },
  { key: 'activity', title: '操作日志', icon: AuditOutlined, group: '分销运营' },
];
export const providers = { easypanel: 'EasyPanel', baota: '宝塔面板' };
export const statusLabels = {
  active: ['运行中', 'green'], suspended: ['已暂停', 'gold'], provisioning: ['开通中', 'blue'],
  failed: ['开通失败', 'red'], terminated: ['已终止', 'default'], expired: ['已到期', 'orange'],
  online: ['在线', 'green'], offline: ['离线', 'red'], unknown: ['未检测', 'default'],
  success: ['成功', 'green'], uncertain: ['待核对', 'orange'], pending: ['执行中', 'blue'],
};
export const actions = {
  create: ['开通主机', PlusOutlined, 'purple'], suspend: ['暂停主机', PauseCircleOutlined, 'amber'],
  resume: ['恢复主机', PlayCircleOutlined, 'green'], terminate: ['终止主机', PauseCircleOutlined, 'red'],
  renew: ['续费主机', CreditCardOutlined, 'blue'], test: ['检测节点', ThunderboltOutlined, 'blue'],
  addNode: ['添加节点', DeploymentUnitOutlined, 'purple'], updateNode: ['编辑节点', SettingOutlined, 'blue'],
  addPlan: ['添加套餐', AppstoreOutlined, 'purple'], updatePlan: ['编辑套餐', SettingOutlined, 'blue'],
  addReseller: ['添加分销商', UserOutlined, 'green'], updateReseller: ['编辑分销商', SettingOutlined, 'blue'],
  rotate: ['轮换令牌', ReloadOutlined, 'amber'], resolve: ['核对操作', AuditOutlined, 'blue'],
  password: ['修改主机密码', SettingOutlined, 'amber'], replan: ['更换主机套餐', AppstoreOutlined, 'purple'],
  issueAccount: ['发放对接账户', UserOutlined, 'green'], editAccount: ['编辑对接账户', SettingOutlined, 'blue'],
  activateAccount: ['激活对接账户', UserOutlined, 'green'], accountPassword: ['修改账户密码', SettingOutlined, 'amber'],
  issueVoucher: ['发放卡密', CreditCardOutlined, 'green'], revokeVoucher: ['撤销卡密', CreditCardOutlined, 'amber'],
  notice: ['发布公告', AuditOutlined, 'blue'],
  deleteNode: ['删除节点', DeploymentUnitOutlined, 'red'], deletePlan: ['删除套餐', AppstoreOutlined, 'red'],
};

export function Brand() {
  return <div className="brand"><div className="brand-icon"><DeploymentUnitOutlined /></div>
    <div className="brand-text"><b>HostLink</b><span>虚拟主机分销</span></div></div>;
}
export function Provider({ value }) {
  const Icon = value === 'baota' ? DatabaseOutlined : CodeOutlined;
  return <span className={`provider provider-${value}`}><Icon />{providers[value]}</span>;
}
export function Status({ value, context }) {
  const [label, color] = context === 'log' && value === 'failed' ? ['失败', 'red'] : statusLabels[value] || [value, 'default'];
  return <Tag className={`status status-${color}`}><i />{label}</Tag>;
}
export function hostStatus(host) {
  if (host.pending && host.error) return 'uncertain';
  if (host.pending && host.pending !== 'create') return 'pending';
  if (host.status === 'active' && new Date(host.expiresAt) <= new Date()) return 'expired';
  return host.status;
}
export function Domain({ domain }) {
  return <span className="domain"><span className="domain-icon" aria-hidden="true"><GlobalOutlined /></span><b>{domain}</b></span>;
}
export function ActionIcon({ action, failed }) {
  const [, Icon, color] = actions[action] || ['操作', AuditOutlined, 'purple'];
  return <span className={`action-icon tint-${failed ? 'red' : color}`}><Icon /></span>;
}
export function fmtDate(value, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  const options = { year: 'numeric', month: '2-digit', day: '2-digit',
    ...(withTime && { hour: '2-digit', minute: '2-digit', hour12: false }) };
  return date.toLocaleString('zh-CN', options).replaceAll('/', '-');
}
export function relative(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value)) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前';
  return fmtDate(value);
}
export function storage(value) {
  return value >= 1024 ? (value / 1024).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' GB' : value + ' MB';
}
export const money = (cents) => '¥' + (cents / 100).toFixed(2);
export function localInput(value) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
