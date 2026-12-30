import React from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import './styles.css';
import { Console } from './console.jsx';

createRoot(document.getElementById('root')).render(
  <ConfigProvider locale={zhCN} theme={{
    token: {
      colorPrimary: '#6751e8', colorText: '#22233a', colorTextSecondary: '#646780',
      colorBorder: '#e5e6ef', borderRadius: 8, fontFamily: 'Inter, "Microsoft YaHei", "PingFang SC", system-ui, sans-serif',
    },
    components: {
      Button: { controlHeight: 37, fontWeight: 600, primaryShadow: 'none' },
      Table: { headerBg: '#f8f8fc', headerColor: '#666a82', headerSplitColor: 'transparent', rowHoverBg: '#f9f8ff' },
      Input: { controlHeight: 37 },
      Select: { controlHeight: 37 },
    },
  }}>
    <AntApp><Console /></AntApp>
  </ConfigProvider>,
);
