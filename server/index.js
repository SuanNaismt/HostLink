import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import nodemailer from 'nodemailer';
import { createApi } from './api.js';
import { openStore, seedDemo } from './store.js';

const demo = process.argv.includes('--demo');
const development = process.argv.includes('--dev');
const hostname = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 5173);
const key = demo ? 'a'.repeat(64) : process.env.DATA_KEY || '';
const adminToken = demo ? randomBytes(32).toString('base64url') : process.env.ADMIN_TOKEN || '';
if (!/^[\da-f]{64}$/i.test(key) || !/^[\w-]{32,200}$/.test(adminToken)) {
  throw new Error('请先配置 DATA_KEY（64 位十六进制）和 ADMIN_TOKEN（至少 32 位）');
}

const store = openStore(resolve(demo ? './data/demo.sqlite' : process.env.DB_PATH || './data/hostlink.sqlite'), key, demo);
store.db.exec(`UPDATE hosts SET status=CASE WHEN pending='create' THEN 'failed' ELSE status END,
  error='服务重启，需到面板核对操作结果' WHERE pending IS NOT NULL AND error IS NULL`);
if (demo) seedDemo(store);

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  if (!development && !demo) {
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
  }
  next();
});
const smtp = process.env.SMTP_URL && process.env.SMTP_FROM
  ? nodemailer.createTransport(process.env.SMTP_URL, { requireTLS: true, connectionTimeout: 8000, socketTimeout: 10000 }) : null;
const mail = smtp && ((to, code) => smtp.sendMail({
  from: process.env.SMTP_FROM, to, subject: 'HostLink 邮箱验证码',
  text: `你的 HostLink 邮箱验证码为 ${code}，10 分钟内有效。`,
}));
app.use('/api', createApi({ store, demo, adminToken, allowHttp: process.env.ALLOW_HTTP_NODES === '1',
  mail, openRegistration: demo || process.env.ALLOW_RESELLER_REGISTRATION === '1' }));
app.get('/downloads/hostlink.php', (req, res) => {
  res.type('application/octet-stream').download(resolve('integrations/idcsmart/hostlink/hostlink.php'), 'hostlink.php');
});
app.get('/downloads/EP_Agent.php', (req, res) => {
  res.type('application/octet-stream').download(resolve('integrations/legacy/EP_Agent/EP_Agent.php'), 'EP_Agent.php');
});

if ((development || demo) && (development || !existsSync('dist/index.html'))) {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true, allowedHosts: true } });
  app.use(vite.middlewares);
} else {
  if (!existsSync('dist/index.html')) throw new Error('请先运行 npm run build');
  app.use(express.static(resolve('dist')));
  app.get(/.*/, (req, res) => res.sendFile(resolve('dist/index.html')));
}

app.listen(port, hostname, () => {
  console.log(`HostLink ${demo ? '演示' : '服务'} http://${hostname}:${port}`);
});
