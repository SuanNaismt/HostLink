# HostLink 虚拟主机分销

HostLink 是独立的虚拟主机分销控制台。React 与 Ant Design 提供中文管理界面，Node.js 和 SQLite 保存节点、套餐、分销商、主机与操作日志。上游节点提供实际的站点资源，魔方财务负责订单、定价与收款。

**[完整安装指南](docs/INSTALL.md)** · [接入面板](#上游配置) · [安装魔方财务模块](#魔方财务服务器模块) · [分销 API](#分销-api) · [MIT 许可证](LICENSE)

## 本地演示

需要 Node.js 24 或更高版本。

```sh
git clone https://github.com/SuanNaismt/HostLink.git
cd HostLink
npm ci
npm run build
npm run demo
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。演示仅监听本机，使用 `data/demo.sqlite` 与模拟面板。可创建主机、编辑套餐、添加分销商，以及复制令牌后切换为分销商身份。

## 正式部署

首次安装请跟随[部署步骤](docs/INSTALL.md)，其中包含 Windows、Linux、systemd、宝塔反向代理、管理员登录以及数据库备份恢复。

1. 将 `.env.example` 复制为 `.env`。运行以下命令分别生成管理员令牌和数据库加密密钥，对应输出填入 `ADMIN_TOKEN` 和 `DATA_KEY`。备份数据库时另外保存 `DATA_KEY`。
2. 运行 `npm ci`、`npm run build` 和 `npm start`。用服务管理器托管一个 Node.js 进程，并用 HTTPS 反向代理到本机监听地址。SQLite 文件保存在持久化本地磁盘，备份时使用 SQLite 的备份工具或停服后备份。
3. 在控制台用管理员令牌登录。添加节点并测试连接，创建套餐，再添加分销商并授权套餐。分销商可通过自己的令牌登录控制台，或将令牌配置到魔方财务。

```sh
node -e "const c=require('node:crypto'); console.log('ADMIN_TOKEN='+c.randomBytes(32).toString('base64url')); console.log('DATA_KEY='+c.randomBytes(32).toString('hex'))"
```

### 上游配置

| 面板 | 节点配置 | 套餐配置 | 开通结果 |
| --- | --- | --- | --- |
| EasyPanel（Kangle） | 面板 HTTPS 地址、服务器设置中的通信安全码 | 填写面板内已存在的数字产品 ID，先在上游设置空间、数据库和流量规则 | Kangle 虚拟主机，账号密码可在主机详情查看 |
| 宝塔 Linux | 开启面板 API、将 HostLink 服务出口 IP 加入白名单，填写面板 HTTPS 地址与 API 密钥 | 填写节点已安装的 PHP 版本，例如 `82`，或填 `00` 创建静态站点 | 独立网站、按节点配置选配 FTPS 账号 |

宝塔节点填入 FTPS 域名才会为新站点创建 FTP 账号。请先在节点安装 Pure-FTPd 并启用显式 TLS，FTP 客户端使用该域名、端口及 HostLink 主机详情提供的凭据。网站根目录使用节点根目录和主机账号组合，避免复用先前业务遗留的目录。宝塔终止会移除站点配置及 HostLink 创建的 FTP 账号，网站目录留供备份。EasyPanel 的终止调用面板的虚拟主机删除接口，可能清除站点文件。

套餐中的空间、流量和价格用于展示。EasyPanel 由对应的上游产品执行配额，宝塔目前没有自动应用套餐空间和月流量配额。站点 DNS、站点证书和宝塔数据库由节点侧配置。旧 EasyPanel 只提供 HTTP 时，可在可信隔离网络中设置 `ALLOW_HTTP_NODES=1`。

主机续费用财务侧提供的绝对到期时间。控制台显示到期状态，实际停用由财务计划任务发起暂停，恢复前需先续费。如果面板超时、返回不确定结果，或服务在操作中途重启，主机会进入待核对状态。管理员在上游检查站点及 FTP 账号后，可在主机详情确认实际执行结果。宝塔开通还需核对站点备注 `HostLink <面板账号>` 与站点 ID。

## 魔方财务服务器模块

模块目录为 [integrations/idcsmart/hostlink](integrations/idcsmart/hostlink)，控制台「财务对接」页也可下载 PHP 文件。模块的 PHP 代码兼容 7.4 语法，需要 cURL 扩展以及可信的 TLS 根证书。

1. 参考目标版本现有的 `idcsmart_common` 子模块路径，上传 `hostlink/hostlink.php`。采用此加载方式的版本通常在 `public/plugins/server/idcsmart_common/module/` 下读取子模块。只使用其中一个实际生效目录。
2. 新建子接口并选择 **HostLink 虚拟主机**。接口地址填写分销系统 HTTPS 地址，例如 `https://hostlink.example.com`，接口密码填写已授权的分销商令牌。测试连接成功后，将商品绑定到该子接口。
3. 在商品模块配置中填写 `HostLink 套餐编码`。下单未提供域名时，模块使用 `hl-业务ID.默认站点域名后缀`。域名后缀需可解析到对应节点。多个财务实例共用 HostLink 时，每个财务实例应配置独立分销商令牌并使用各自的站点后缀，以免业务 ID 或默认域名冲突。
4. 提交测试订单并检查开通、暂停、恢复、续费及终止。续费回调应提供变更后的绝对到期时间。模块读取 `new_due_time`、`nextduedate` 或 `due_time`，并在可用时读取常见的 `HostModel` 到期字段。测试应覆盖目标版本的实际回调名及更新顺序。

这是通过第三方服务器模块对接财务。现已通过双面板模拟联调、PHP HTTPS 生命周期回调联调与桌面及移动浏览器验证。目标面板和魔方财务安装实例仍需验收。

## 分销 API

每个请求使用 `Authorization: Bearer <分销商令牌>`。POST 请求使用 `Content-Type: application/json`。

| 请求 | 路径 | 数据 |
| --- | --- | --- |
| GET | `/api/v1/plans` | 查询已授权且可开通的套餐 |
| POST | `/api/v1/services` | `externalId`、`domain`、`planCode`、`expiresAt` |
| GET | `/api/v1/services/{externalId}` | 查询该令牌所属的业务 |
| GET | `/api/v1/services/{externalId}/credentials` | 读取该业务的 EasyPanel 或 FTPS 连接信息 |
| POST | `/api/v1/services/{externalId}/suspend` | `{}` |
| POST | `/api/v1/services/{externalId}/resume` | `{}` |
| POST | `/api/v1/services/{externalId}/renew` | `{"expiresAt":"2027-12-31T01:00:00Z"}` |
| POST | `/api/v1/services/{externalId}/terminate` | `{}` |

开通时，同一分销商的业务编号与域名、套餐组合可安全重试。主机已终止后，用新的业务编号重新开通。续费只向后推进到期时间，重复提交同一到期时间不会多续一期。上游结果未知时返回 HTTP 502 和 `requiresReview: true`，待核对期间拒绝重复修改。错误响应的 `message` 可显示给接口管理员。

## 调研与验证

双面板通过各自的公开接口接入，没有引入其他分销系统源码。资料包括多节点运营、独立分销凭据和第三方财务模块的已有做法。 [KangleSoft 与 VHMS](https://www.kanglesoft.com/index.html) · [宝塔论坛双平台分销案例](https://www.bt.cn/bbs/forum.php?mod=viewthread&tid=116361) · [宝塔 API 站点操作](https://docs.bt.cn/api/site/actions/) · [宝塔 FTP API](https://docs.bt.cn/api/ftp/actions/) · [EasyPanel WHM 接口](https://www.cnblogs.com/kangleweb/p/8358376.html) · [魔方财务二次开发入口](https://docs.idcsmart.com/docs/%E5%B8%AE%E5%8A%A9%E4%B8%AD%E5%BF%83/%E9%AD%94%E6%96%B9%E8%B4%A2%E5%8A%A1/%E9%AD%94%E6%96%B9%E8%B4%A2%E5%8A%A1%E4%BA%8C%E6%AC%A1%E5%BC%80%E5%8F%91API%E6%96%87%E6%A1%A3) · [idcsmart_common 公开参考模块](https://github.com/anshi233/mf-virtualizor)

```sh
npm test
npm run build
php -l integrations/idcsmart/hostlink/hostlink.php
```
