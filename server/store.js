import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const now = () => new Date().toISOString();
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const newToken = () => 'hl_' + randomBytes(32).toString('base64url');

export function openStore(filename, keyHex, demo) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  const key = Buffer.from(keyHex, 'hex');
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS nodes (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, region TEXT NOT NULL,
      url TEXT NOT NULL, secret TEXT NOT NULL, capacity INTEGER NOT NULL, enabled INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'unknown', checkedAt TEXT, siteRoot TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS plans (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE,
      nodeId INTEGER NOT NULL REFERENCES nodes(id), storage INTEGER NOT NULL, traffic INTEGER NOT NULL,
      price INTEGER NOT NULL, template TEXT NOT NULL, enabled INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resellers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, quota INTEGER NOT NULL, enabled INTEGER NOT NULL,
      tokenHash TEXT NOT NULL UNIQUE, tokenHint TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reseller_plans (
      resellerId INTEGER NOT NULL REFERENCES resellers(id), planId INTEGER NOT NULL REFERENCES plans(id),
      PRIMARY KEY(resellerId, planId)
    );
    CREATE TABLE IF NOT EXISTS hosts (
      id INTEGER PRIMARY KEY, ownerKey TEXT NOT NULL, resellerId INTEGER REFERENCES resellers(id),
      externalId TEXT NOT NULL, planId INTEGER NOT NULL REFERENCES plans(id), nodeId INTEGER NOT NULL REFERENCES nodes(id),
      domain TEXT NOT NULL, username TEXT NOT NULL UNIQUE, password TEXT, remoteId TEXT,
      status TEXT NOT NULL, pending TEXT, expiresAt TEXT NOT NULL, createdAt TEXT NOT NULL,
      error TEXT, UNIQUE(ownerKey, externalId)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_domain ON hosts(domain) WHERE status != 'terminated';
    CREATE INDEX IF NOT EXISTS host_reseller ON hosts(resellerId, status);
    CREATE INDEX IF NOT EXISTS host_node ON hosts(nodeId, status);
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY, action TEXT NOT NULL, target TEXT NOT NULL, actor TEXT NOT NULL,
      resellerId INTEGER REFERENCES resellers(id), result TEXT NOT NULL, createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sales_accounts (
      resellerId INTEGER PRIMARY KEY REFERENCES resellers(id),
      parentId INTEGER REFERENCES resellers(id),
      login TEXT NOT NULL UNIQUE COLLATE NOCASE,
      passwordHash TEXT NOT NULL,
      customer INTEGER NOT NULL,
      registeredAt TEXT NOT NULL,
      activatedAt TEXT,
      expiresAt TEXT,
      validDays INTEGER,
      domain TEXT,
      verifiedAt TEXT
    );
    CREATE INDEX IF NOT EXISTS sales_parent ON sales_accounts(parentId);
    CREATE TABLE IF NOT EXISTS sales_sessions (
      hash TEXT PRIMARY KEY, resellerId INTEGER NOT NULL REFERENCES sales_accounts(resellerId), expiresAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sales_email_codes (
      resellerId INTEGER PRIMARY KEY REFERENCES sales_accounts(resellerId), hash TEXT NOT NULL,
      createdAt TEXT NOT NULL, expiresAt TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY, issuerId INTEGER REFERENCES resellers(id), planId INTEGER NOT NULL REFERENCES plans(id),
      hash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL, validDays INTEGER NOT NULL, createdAt TEXT NOT NULL,
      redeemBy TEXT, revokedAt TEXT, redeemerId INTEGER REFERENCES resellers(id), domain TEXT, hostExpiresAt TEXT
    );
    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, publishedAt TEXT, createdAt TEXT NOT NULL
    );
  `);
  if (!db.prepare('PRAGMA table_info(nodes)').all().some(({ name }) => name === 'ftpHost')) {
    db.exec("ALTER TABLE nodes ADD COLUMN ftpHost TEXT; ALTER TABLE nodes ADD COLUMN ftpPort INTEGER NOT NULL DEFAULT 21");
  }
  if (!db.prepare('PRAGMA table_info(hosts)').all().some(({ name }) => name === 'pendingValue')) {
    db.exec('ALTER TABLE hosts ADD COLUMN pendingValue TEXT');
  }
  const mode = demo ? 'demo' : 'production';
  const existing = db.prepare("SELECT value FROM settings WHERE key='mode'").get()?.value;
  if (existing && existing !== mode) throw new Error('演示数据库和正式数据库必须使用不同路径');
  db.prepare("INSERT OR IGNORE INTO settings VALUES ('mode', ?)").run(mode);
  // This value detects accidental key changes before any writes are accepted.
  const fingerprint = digest('hostlink-data-key:' + keyHex.toLowerCase());
  db.prepare("INSERT OR IGNORE INTO settings VALUES ('key', ?)").run(fingerprint);
  if (db.prepare("SELECT value FROM settings WHERE key='key'").get().value !== fingerprint) {
    throw new Error('DATA_KEY 与数据库不匹配');
  }

  function seal(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }
  function unseal(value) {
    const buffer = Buffer.from(value, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(0, 12));
    cipher.setAuthTag(buffer.subarray(12, 28));
    return Buffer.concat([cipher.update(buffer.subarray(28)), cipher.final()]).toString('utf8');
  }
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { db, seal, unseal, transaction };
}

export function seedDemo({ db, seal, transaction }) {
  transaction(() => {
    if (db.prepare("SELECT 1 FROM settings WHERE key='seeded'").get()) return;
    const date = (days, minutes = 0) => new Date(Date.now() + days * 86400000 + minutes * 60000).toISOString();
    const node = db.prepare(`INSERT INTO nodes (id,name,provider,region,url,secret,capacity,enabled,status,checkedAt,siteRoot)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`);
    node.run(1, '香港 · HK-01', 'easypanel', '中国香港', 'https://hk01.panel.example:3312', seal('simulated'), 160, 'online', now(), '/www/wwwroot');
    node.run(2, '上海 · SHA-01', 'baota', '中国上海', 'https://sha01.panel.example:8888', seal('simulated'), 120, 'online', now(), '/www/wwwroot');
    node.run(3, '新加坡 · SG-01', 'easypanel', '新加坡', 'https://sg01.panel.example:3312', seal('simulated'), 100, 'online', now(), '/www/wwwroot');
    node.run(4, '洛杉矶 · LAX-01', 'baota', '美国洛杉矶', 'https://lax01.panel.example:8888', seal('simulated'), 100, 'offline', now(), '/www/wwwroot');
    const plan = db.prepare('INSERT INTO plans VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)');
    plan.run(1, '轻量型', 'hk-starter', 1, 1024, 30, 1900, '1');
    plan.run(2, '标准型', 'sha-standard', 2, 5120, 100, 4900, '82');
    plan.run(3, '专业型', 'sg-pro', 3, 10240, 300, 8900, '3');
    plan.run(4, '静态站点', 'lax-static', 4, 1024, 20, 1500, '00');
    const reseller = db.prepare('INSERT INTO resellers VALUES (?, ?, ?, ?, 1, ?, ?)');
    for (const [id, name, email, quota] of [
      [1, '云帆科技', 'cloudsail@example.com', 120],
      [2, '星河网络', 'galaxy@example.com', 100],
      [3, '环宇互联', 'orbit@example.com', 80],
      [4, '北辰数据', 'polaris@example.com', 90],
      [5, '凌云互联', 'skyline@example.com', 60],
      [6, '云栖网络', 'cloudnest@example.com', 70],
    ]) {
      reseller.run(id, name, email, quota, digest(newToken()), '···· 演示');
      db.prepare('INSERT INTO reseller_plans VALUES (?, 1), (?, 2), (?, 3)').run(id, id, id);
    }
    const add = db.prepare(`INSERT INTO hosts (ownerKey,resellerId,externalId,planId,nodeId,domain,username,
      password,remoteId,status,expiresAt,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    let serial = 0;
    const domains = ['studio.novagrid.example', 'shop.cloudsail.example', 'docs.stellarhub.example', 'portal.orbitnet.example', 'blog.pixelworks.example'];
    const counts = [0, 5, 3, 6, 4, 6, 4, 8, 5, 7, 4, 9, 6, 7, 10];
    counts.forEach((count, day) => {
      for (let slot = 0; slot < count; slot += 1) {
        const number = ++serial;
        const index = count - slot - 1;
        const planId = day === 14 ? [1, 2, 1, 3, 2][index % 5] : number % 3 + 1;
        const resellerId = day === 14 ? [1, 2, 1, 3, 4][index % 5] : number % 6 + 1;
        const domain = day === 14 && index < domains.length ? domains[index] : `site-${number}.hosting.example`;
        const status = (day === 14 && index === 2) || (day !== 14 && number % 13 === 0) ? 'suspended' : 'active';
        add.run('reseller:' + resellerId, resellerId, 'demo-' + number, planId, planId, domain,
          'demo' + number, null, 'sim-' + number, status, date(number % 9 === 0 ? 4 : 15 + number % 36), date(day - 14));
      }
    });
    const log = db.prepare('INSERT INTO activity (action,target,actor,resellerId,result,createdAt) VALUES (?,?,?,?,?,?)');
    log.run('create', domains[0], '云帆科技', 1, 'success', date(0, -8));
    log.run('renew', domains[1], '星河网络', 2, 'success', date(0, -41));
    log.run('test', '洛杉矶 · LAX-01', '管理员', null, 'failed', date(0, -67));
    log.run('suspend', domains[2], '云帆科技', 1, 'success', date(0, -111));
    db.prepare("INSERT INTO settings VALUES ('seeded', '1')").run();
  });
}
