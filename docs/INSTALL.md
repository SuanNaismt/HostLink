# HostLink 安装与运维指南

本指南涵盖安装主控、接入面板、发放下级账号和卡密，以及在魔方财务、SWAPIDC 或 VHMS 中创建测试订单。正式部署使用独立数据库和管理员令牌。首次体验可运行 [本机演示](../README.md#本地演示)。

- [准备环境](#1-准备环境)
- [安装与构建](#2-安装与构建)
- [初始化密钥与首次登录](#3-初始化密钥与首次登录)
- [Linux 常驻服务](#4-linux-常驻服务)
- [HTTPS 与宝塔反向代理](#5-https-与宝塔反向代理)
- [接入节点与创建套餐](#6-接入节点与创建套餐)
- [分销商、下级账号、卡密与财务插件](#7-分销商与魔方财务)
  - [发放和激活下级账号](#发放和激活下级账号)
  - [生成和兑换卡密](#生成和兑换卡密)
  - [安装财务插件](#安装财务插件)
- [验收与故障排查](#8-验收与故障排查)
- [备份、升级与回滚](#9-备份升级与回滚)

## 1. 准备环境

| 组件 | 要求 |
| --- | --- |
| HostLink 主控 | Windows 或 Linux，Node.js 24.x、npm、Git。SQLite 使用 Node.js 内置模块 |
| 公网访问 | 一个指向主控的域名、有效的 TLS 证书，及能转发请求的 Nginx 或宝塔网站 |
| 上游节点 | 至少一台支持 WHM 的 Kangle EasyPanel 或启用 API 的宝塔 Linux 面板，主控能访问其面板端口 |
| 财务侧 | 使用魔方财务、SWAPIDC 或 VHMS 时，需要服务器模块安装权限。模块使用 PHP 7.4 兼容语法，需要 cURL、JSON 和可信 CA 证书 |

主控、上游节点和魔方财务可以部署在不同机器上。浏览器和魔方财务访问主控的 HTTPS 域名，主控向上游面板发起 API 请求。主机客户的站点域名应解析至实际提供网站服务的节点。

从 [Node.js 下载页](https://nodejs.org/en/download) 选择 24.x 版本，并安装 [Git](https://git-scm.com/downloads)。在新终端检查环境。Linux 使用 systemd 时，确保服务用户也能运行 Node.js。

```sh
node -v
npm -v
git --version
node -e "const {DatabaseSync}=require('node:sqlite'); new DatabaseSync(':memory:').close(); console.log('SQLite OK')"
```

## 2. 安装与构建

Windows 用户可以在可写目录运行以下命令。Linux 服务器建议先按本节后半部分创建服务用户，再用该用户安装。

```sh
git clone https://github.com/SuanNaismt/HostLink.git
cd HostLink
npm ci --include=dev
npm test
npm run build
```

测试使用本机模拟面板。构建成功后会生成 `dist/index.html` 和静态资源。后端、PHP 模块和前端都由同一个 Node.js 进程提供。

### Linux 独立服务用户安装

以下命令以 Debian 或 Ubuntu 为例，在安装了全局 Node.js 和 Git 的机器上执行一次。已有同名用户或安装目录时，先检查现有部署。

```bash
sudo useradd --system --create-home --home-dir /var/lib/hostlink --shell /usr/sbin/nologin hostlink
sudo install -d -o hostlink -g hostlink -m 750 /opt/hostlink
sudo -u hostlink -H git clone https://github.com/SuanNaismt/HostLink.git /opt/hostlink
cd /opt/hostlink
sudo -u hostlink -H npm ci --include=dev
sudo -u hostlink -H npm test
sudo -u hostlink -H npm run build
sudo -u hostlink -H node -p "process.execPath"
```

记下最后一条命令输出的 Node.js 绝对路径，供第 4 节使用。

## 3. 初始化密钥与首次登录

在项目根目录执行一次以下命令。Linux 服务用户安装时，在命令开头的 `node` 前加 `sudo -u hostlink -H`。命令分别生成两组随机值，并以独占创建方式写入 `.env`。出现 `EEXIST` 说明已有配置，请直接打开检查。

```sh
node -e "const f=require('node:fs'),c=require('node:crypto'); const text=f.readFileSync('.env.example','utf8').replace(/^ADMIN_TOKEN=/m,'ADMIN_TOKEN='+c.randomBytes(32).toString('base64url')).replace(/^DATA_KEY=/m,'DATA_KEY='+c.randomBytes(32).toString('hex')); f.writeFileSync('.env',text,{flag:'wx',mode:0o600})"
```

用本机编辑器打开 `.env`，复制 `ADMIN_TOKEN=` 后的一整段字符。Linux 下可用 `sudo -u hostlink -H less .env`，Windows 下可用 `notepad .env`。令牌相当于管理员密码，请保存在密码管理器中。Windows 上限制项目目录的读取权限。

| 变量 | 默认值或格式 | 用途 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 同机反向代理监听地址 |
| `PORT` | `5173` | 后端和控制台共用的端口 |
| `DB_PATH` | `./data/hostlink.sqlite` | SQLite 文件路径，相对路径从项目根目录解析 |
| `ADMIN_TOKEN` | 32–200 位字母、数字、下划线或短横线 | 登录管理员控制台，可单独轮换 |
| `DATA_KEY` | 64 位十六进制 | 加密节点密钥和主机密码，必须与数据库配套保存 |
| `ALLOW_HTTP_NODES` | `0` | 对上游要求 HTTPS。仅在可信隔离网络必须接入旧版 HTTP 面板时设置为 `1` |
| `ALLOW_RESELLER_REGISTRATION` | `0` | 设为 `1` 后在登录页开放分销申请。管理员仍需启用账号并授权套餐 |
| `SMTP_URL` | 可选 | 邮箱验证码的发信连接。例如 `smtps://smtp.example.com:465`。邮件服务要求认证时，按服务商参数填写连接 URL |
| `SMTP_FROM` | 可选 | 邮件服务允许的发件地址，例如 `hostlink@example.com` |

先关闭占用相同端口的演示服务，或修改正式服务端口。Windows 或普通用户安装时执行 `npm start`。Linux 服务用户安装时执行 `sudo -u hostlink -H npm start`。看到监听地址后，通过本机浏览器访问 [控制台](http://127.0.0.1:5173)，粘贴管理员令牌。远程服务器可先完成第 4、5 节，再通过 HTTPS 登录。

正常结果是显示「正式工作区」和空的运营总览。页面显示「演示工作区」时，检查启动命令。演示数据库固定为 `data/demo.sqlite`，所有面板操作都由模拟器处理。只在本机使用演示模式和开发模式。

邮箱验证需要同时填写 `SMTP_URL` 和 `SMTP_FROM`。可使用 `smtps://` 或支持 STARTTLS 的 `smtp://`。修改 `.env` 后重启服务。配置好联系邮箱的账号可在「账户中心 → 邮箱验证」发送验证码并提交验证。本机演示会显示模拟验证码，适合验证页面流程。

忘记管理员令牌时，在主控上找回 `.env` 中的值。如需轮换，使用以下命令生成新值，单独替换 `ADMIN_TOKEN` 后重启服务。系统环境中同名变量优先于文件配置。

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

## 4. Linux 常驻服务

在前台测试的终端按 Ctrl+C 停止临时进程。将下列配置保存为 `/etc/systemd/system/hostlink.service`，按第 2 节的输出调整 `ExecStart` 中的 Node.js 路径。

```ini
[Unit]
Description=HostLink reseller console
After=network.target

[Service]
Type=simple
User=hostlink
Group=hostlink
WorkingDirectory=/opt/hostlink
ExecStart=/usr/bin/node --env-file=.env server/index.js
Environment=NODE_ENV=production
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now hostlink
sudo systemctl status hostlink --no-pager
sudo journalctl -u hostlink -n 50 --no-pager
curl -i http://127.0.0.1:5173/api/me
```

服务应为 `active (running)`，未带令牌的最后一条请求应返回 HTTP 401 和 JSON。每个数据库运行单个 HostLink 进程，避免重启时错误标记进行中的操作。

## 5. HTTPS 与宝塔反向代理

以下示例假定 HTTPS 域名为 `hostlink.example.com`。请替换成自己的真实域名，并将其 A 或 AAAA 记录指向主控反向代理。使用独立域名的根路径，外部访问走 443 端口。

### 使用宝塔网站

1. 在主控所在服务器添加一个纯静态网站，域名填写主控域名，网站目录使用单独的空目录。让源码、数据库与 `.env` 位于网站目录之外。
2. 在网站设置中申请或导入域名证书，启用 HTTPS。在反向代理中新增规则，代理目录填 `/`，目标 URL 填 `http://127.0.0.1:5173`，发送域名保留原始请求域名。
3. 关闭该代理规则的缓存，将读取超时设置为至少 70 秒。确保网站的 PHP 处理规则和静态资源缓存规则不会截走 `/downloads/hostlink.php`、`/api/` 或 `/assets/` 的请求。
4. 打开主控 HTTPS 地址登录。到「财务对接」下载所需插件，确认浏览器得到 PHP 文件。魔方财务使用 `hostlink.php`，SWAPIDC 和 VHMS 使用 `EP_Agent.php`。

### 直接使用 Nginx

若已使用上面的宝塔代理，跳过本段。将以下内容放入 Nginx 加载的站点配置目录，修改域名、证书和私钥路径。证书需包含完整中间证书链。

```nginx
server {
    listen 80;
    server_name hostlink.example.com;
    return 301 https://hostlink.example.com$request_uri;
}

server {
    listen 443 ssl;
    server_name hostlink.example.com;
    ssl_certificate /etc/letsencrypt/live/hostlink.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/hostlink.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:5173;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Authorization $http_authorization;
        proxy_read_timeout 75s;
        proxy_cache off;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -i https://hostlink.example.com/api/me
curl -I https://hostlink.example.com/downloads/hostlink.php
curl -I https://hostlink.example.com/downloads/EP_Agent.php
```

首条 HTTP 请求应返回 401。两个下载请求应返回 200，并带有包含文件名的 `Content-Disposition`。宝塔或 Nginx 应把整个 `/downloads/` 路径转发给 HostLink。[Nginx 反向代理参数](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

## 6. 接入节点与创建套餐

进入「节点管理 → 添加节点」。填写节点名称、区域、面板类型、面板地址、密钥和主机容量。面板地址仅包含协议、域名或 IP 和端口，去掉后台登录路径及查询参数。容量按主机台数计算。

| 项目 | EasyPanel | 宝塔 Linux |
| --- | --- | --- |
| 上游准备 | Kangle EasyPanel 的 WHM 接口和通信安全码 | 启用面板 API，允许主控出口 IP 访问，准备 API 密钥 |
| 地址示例 | `https://ep.example.com:3312` | `https://bt.example.com:8888` |
| 连接测试 | 调用 WHM 的 `info` | 查询 `sites` 表 |
| 套餐模板 | 上游已创建的数字产品 ID，例如 `3` | 已安装 PHP 版本，例如 `82`，纯静态填 `00` |
| 资源限制 | 在上游产品中设定 | HostLink 标称空间和流量仅供展示 |

保存后点「连接测试」。节点显示在线后，进入「套餐管理 → 创建套餐」，选择目标节点，填写名称、编码、模板、标称资源和参考月价，再上架。编码用 2–40 位小写字母、数字或短横线，首字符为字母或数字。建议使用 `hk-starter` 这样的稳定编码。套餐保存后编码与节点固定，迁移节点时创建新套餐并更新财务商品映射。

宝塔需要文件上传时，请先在节点配置 Pure-FTPd 和显式 TLS，再在 HostLink 节点填写 FTPS 域名与端口。新业务会请求创建独立 FTP 账号。默认网站根目录为 `/www/wwwroot`，下级目录为随机生成的主机账号。保留自动写入的站点备注，后续操作会核对站点 ID、备注和 FTP 路径。详见 [面板交付与终止行为](../README.md#上游配置)。

## 7. 分销商与魔方财务

### 创建分销商

1. 管理员进入「分销商 → 添加分销商」，填写名称、邮箱和主机额度，勾选已上架套餐并启用账号。保存后复制分销商令牌。
2. 分销商可通过令牌登录。如果需要账号密码登录，管理员在分销商列表中点击「配置密码登录」，设置登录名并复制生成的初始密码。
3. 如果开启了自助申请，申请人可从登录页提交资料。管理员在「对接账户 → 编辑授权」启用该分销商并分配套餐和主机额度。

### 发放和激活下级账号

1. 分销商登录后进入「对接账户 → 发放对接账户」。管理员在这里也可以发放直属客户账号，或选择一个已启用的上级分销商。
2. 填写客户备注名、主机额度和激活后有效天数，勾选客户可用的套餐。发放一个账号时可指定登录名，批量发放时系统生成登录名，每次最多 50 个。可选填邮箱和授权站点域名。上级分销商只能下放自己已获授权的套餐，下级客户开通的主机也计入上级主机额度。
3. 创建后立即复制登录名、初始密码和 API 令牌。登录名和密码用于控制台，「财务对接」和 API 使用令牌。交付后如需重置密码，可在账号列表中操作。
4. 客户用「账号登录」进入「账户中心」，在「绑定域名并激活」里确认域名并点击「激活账户」。发放时预设了域名的账号使用预设值。账号有效期从激活时起算。绑定 `customer.example.com` 后，可开通该域名及 `shop.customer.example.com` 等子域名。
5. 在「对接账户 → 编辑授权」可调整额度、套餐、域名和启用状态，也可填写「延长有效期（天）」给账号续期。主机自身的到期日通过主机续费或财务回调更新。

### 生成和兑换卡密

1. 管理员或分销商进入「开通卡密 → 生成卡密」，选择已上架的套餐，填写生成数量和主机有效天数。每批最多 50 张。可选填最迟兑换时间，留空时卡密可以随时首次兑换。
2. 保存后复制卡密并交付给客户。分销商签发的卡密可由该分销商或自己的下级账号使用。兑换方需有对应套餐授权，开通时还会检查节点容量及授权额度。
3. 客户激活账号后打开「开通卡密 → 兑换主机」，输入卡密及授权范围内的主机域名。成功后在「虚拟主机」查看开通结果、到期时间和面板凭据。主机有效天数从首次兑换起算。
4. 同一张卡密绑定一次开通业务。若显示待完成开通，请沿用原账号和原域名重试。上游结果不明时，由管理员先检查上游并核对主机状态。未领取的卡密可在列表中撤销。

### 安装财务插件

在财务服务器检查 PHP 版本和扩展。运行财务系统的 PHP 需要 cURL、JSON 和可信 CA 证书，并能通过 HTTPS 访问 HostLink 主控。同时核对反向代理会转发 `Authorization` 请求头。

#### 魔方财务

1. 在 HostLink「财务对接」下载服务器模块，或使用仓库里的 [hostlink.php](../integrations/idcsmart/hostlink/hostlink.php)。在财务安装目录定位现有的 `idcsmart_common/module` 目录，在其中新建 `hostlink` 文件夹并上传文件。常见完整路径为 `public/plugins/server/idcsmart_common/module/hostlink/hostlink.php`。
2. 创建子接口，模块选「HostLink 虚拟主机」。地址填主控 HTTPS 地址，例如 `https://hostlink.example.com`。端口填 443 或主控对外使用的 HTTPS 端口。密码填已授权对应套餐的分销商令牌。保存后测试连接。每个独立财务实例建议使用独立分销商账号，避免业务编号冲突。
3. 将商品绑定到子接口，在商品模块配置填写 HostLink 套餐编码，例如 `hk-starter`。如果下单未传域名，配置默认站点域名后缀，并让相应泛域名指向上游节点。例如后缀为 `sites.example.com`，业务 ID 为 41，站点域名为 `hl-41.sites.example.com`，业务编号为 `mf-41`。
4. 在财务系统设置商品价格、周期、付款开通及到期暂停任务。续费时向模块提供更新后的绝对到期时间。使用目标版本的安装目录和回调参数完成测试。[魔方财务回调字段](../README.md#魔方财务服务器模块)

#### SWAPIDC 和 VHMS

1. 在「财务对接」下载 SWAPIDC / VHMS 模块，或使用仓库里的 [EP_Agent.php](../integrations/legacy/EP_Agent/EP_Agent.php)。在目标财务系统的服务器模块目录放入 `EP_Agent/EP_Agent.php`，并创建模块接口。
2. SWAPIDC 在接口端口字段填写主控完整 HTTPS 地址，对应回调的 `serverport`。VHMS 在服务器域名字段填写同样的 HTTPS 地址，对应 `serverdomain`。两个系统都把已激活的对接账号 API 令牌填入接口密码字段，对应 `serverpassword`。保存后，测试接口是否能读取授权套餐。
3. 绑定商品并填写「HostLink 套餐编码」和「首次开通天数」。首次开通优先使用财务回调提供的到期日，缺少该字段时使用配置的天数。财务业务应传入唯一的 `username` 和授权范围内的站点 `domain`。例如 `username` 为 `shop01` 时，可在 HostLink 搜索业务编号 `ep-shop01`。
4. 提交测试订单。开通后在 HostLink 查看真实的主机用户名和凭据，并逐一验证暂停、恢复、改密、换套餐、续费和终止。改密适用于 EasyPanel 或配置了 FTPS 的宝塔主机，换套餐限同一 EasyPanel 节点。续费取决于财务版本是否调用模块续费回调并传入新的到期日。到期暂停由财务计划任务触发。

两个旧财务模块的回调约定均已通过本地 HTTPS 模拟测试。实际部署前，请在目标版本核对模块路径、回调加载和成功返回值，再完成验收。

## 8. 验收与故障排查

用一张测试订单按下面顺序验证。终止测试使用专门创建的测试站点，EasyPanel 的删除操作可能清除文件。

| 操作 | 预期结果 |
| --- | --- |
| 下单并付款 | HostLink 出现对应的 `mf-业务ID` 或 `ep-账号名`，上游生成站点，重复开通复用原业务 |
| 查看主机详情 | EasyPanel 可查看用户面板凭据，选配 FTPS 的宝塔主机可查看连接信息 |
| 暂停、恢复 | 上游站点状态随操作变化，选配的 FTP 账号同步停用、启用 |
| 续费 | 主控到期时间更新到财务的新日期，重复提交相同日期只更新一次 |
| 终止 | 上游站点被删除，主控保留已终止记录并释放主机额度 |

| 现象 | 排查方法 |
| --- | --- |
| npm 命令报错或缺少 Vite | 检查 Node.js 版本、当前目录和锁文件，执行 `npm ci --include=dev` 后重新构建 |
| `EADDRINUSE` | 检查演示或正式进程是否已监听该端口。修改端口后同步修改反向代理 |
| 反向代理 502 | 检查 systemd 日志和本机 `/api/me` 是否可达，核对代理目标及端口 |
| 主控 401 或 403 | 检查 Authorization 转发、令牌是否已轮换、分销商是否启用、套餐是否授权 |
| 主控 409 | 检查域名、业务编号、额度、节点容量与待核对操作 |
| 节点连接失败 | 检查主控出口 IP、节点端口、TLS 证书链、API 密钥与面板地址 |
| 魔方连接成功但找不到套餐 | 核对商品编码、分销商授权和主控套餐上架状态，确认节点允许开通 |
| 下级账号无法开通 | 检查账号是否已激活、授权域名是否覆盖站点、账号及上级分销商是否启用，以及套餐和主机额度 |
| 卡密无法兑换 | 检查卡密是否撤销或超过兑换截止时间，确认发行归属、套餐授权和域名。已领取卡密重试时使用原账号和原域名 |
| 发送邮箱验证码失败 | 核对 `SMTP_URL`、`SMTP_FROM`、SMTP 认证和邮件服务的 TLS 配置 |
| 续费失败或日期未推进 | 检查回调触发时机、财务 PHP 时区和传入的到期字段是否已经更新 |
| 主机显示待核对 | 对照上游站点和 FTP 的实际状态。部分执行时先修复到一致状态，再在详情核对结果。宝塔开通成功还需准确填写站点 ID |
| `DATA_KEY` 与数据库不匹配 | 恢复该数据库对应的原始密钥并检查服务环境变量。重新生成密钥无法解密旧数据 |

## 9. 备份、升级与回滚

下面使用 Linux 示例和默认数据库路径。备份包含密钥，请仅允许受信任的管理员读取，将密钥另存到受控的独立位置。Windows 用户可停止进程后，复制项目的 `.env` 和整个 `data` 目录，记录当前提交号。

### 停服备份

等进行中的开通和状态操作完成后，执行以下命令。数据库目录整体备份，包含可能存在的 SQLite WAL 文件。自定义 `DB_PATH` 时改成实际数据库位置。

```bash
cd /opt/hostlink
sudo systemctl stop hostlink
backup="/var/backups/hostlink/$(date +%Y%m%d-%H%M%S)"
sudo install -d -m 700 "$backup"
sudo cp -a data .env "$backup/"
sudo -u hostlink -H git rev-parse HEAD | sudo tee "$backup/commit.txt"
sudo systemctl start hostlink
```

### 升级

记录备份路径。先确认 `git status` 没有本地源码改动，停服后逐条执行。任一步失败时停止升级，检查报错或按下节恢复。

```bash
cd /opt/hostlink
sudo -u hostlink -H git status --short
sudo systemctl stop hostlink
sudo -u hostlink -H git pull --ff-only
sudo -u hostlink -H npm ci --include=dev
sudo -u hostlink -H npm test
sudo -u hostlink -H npm run build
sudo systemctl start hostlink
sudo systemctl status hostlink --no-pager
```

### 恢复与回滚

停止服务，先保存当前配置和数据目录以便比对。将以下示例的备份路径换成实际目录，确认备份可读、提交号存在后逐条执行。恢复到旧快照后，按财务业务编号核对快照之后发生的上游操作，防止重复开通。

```bash
cd /opt/hostlink
backup=/var/backups/hostlink/20261230-120000
sudo ls -la "$backup"
revision=$(sudo cat "$backup/commit.txt")
sudo -u hostlink -H git show -s --oneline "$revision"
sudo systemctl stop hostlink
saved=$(sudo mktemp -d /var/backups/hostlink/before-restore.XXXXXX)
sudo mv data .env "$saved/"
sudo cp -a "$backup/data" "$backup/.env" ./
sudo chown -R hostlink:hostlink data .env
sudo chmod 600 .env
sudo -u hostlink -H git switch --detach "$revision"
sudo -u hostlink -H npm ci --include=dev
sudo -u hostlink -H npm test
sudo -u hostlink -H npm run build
sudo systemctl start hostlink
sudo systemctl status hostlink --no-pager
```

回滚会将代码固定在指定提交。之后再次升级时，在停服后、拉取更新前用 `sudo -u hostlink -H git switch main` 返回主分支。
