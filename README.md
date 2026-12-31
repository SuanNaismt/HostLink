<h1 align="center">HostLink · 虚拟主机分销系统</h1>

<p align="center">
  在一个中文控制台管理 Kangle EasyPanel 和宝塔 Linux 节点，按分销商分配套餐与主机额度。
</p>

<p align="center">
  <a href="#本地演示">本地演示</a> ·
  <a href="docs/INSTALL.md"><strong>完整安装指南</strong></a> ·
  <a href="#上游配置">面板对比</a> ·
  <a href="#ep-分销业务">下级账号与卡密</a> ·
  <a href="docs/INSTALL.md#安装财务插件">财务插件</a> ·
  <a href="#分销-api">分销 API</a> ·
  <a href="LICENSE">MIT 许可证</a>
</p>

管理员可以直接开通主机，也可以让分销商通过控制台或 API 自助开通。接入魔方财务后，财务系统负责商品定价、收款和到期任务，HostLink 根据套餐编码选择节点，调用面板接口创建或停用站点。

分销商可批量发放下级对接账号和开通卡密。客户用账号登录并激活后，可以在授权域名下开通主机。财务插件支持魔方财务、SWAPIDC 和 VHMS。[EP 分销功能对照](docs/EP-FEATURES.md)

## 本地演示

准备好 **Node.js 24 或更高版本**、npm 和 Git。演示使用模拟节点和独立数据库，启动后直接以管理员身份进入，无需配置面板密钥。

```sh
git clone https://github.com/SuanNaismt/HostLink.git
cd HostLink
npm ci --include=dev
npm run build
npm run demo
```

打开 [本机控制台](http://127.0.0.1:5173)，点击 **开通主机**，用 `demo.example.com` 和一个演示套餐创建站点。要体验 EP 分销流程，可以到 **对接账户** 发放账号，再到 **开通卡密** 生成一张同套餐的卡密。切换到客户账号登录并激活后，即可试兑。演示数据保存在 `data/demo.sqlite`。

![HostLink 演示工作区，展示节点在线数、即将到期的主机、开通趋势与面板分布](docs/dashboard.png)

## 正式部署

首次安装请按 [Windows 与 Linux 安装指南](docs/INSTALL.md) 操作。主控使用 React、Ant Design、Node.js 和内置 SQLite，构建后由同一个服务提供控制台和 API。

| 步骤 | 怎么做 |
| --- | --- |
| 1. 安装主控 | [下载源码并构建](docs/INSTALL.md#2-安装与构建)，将数据库放在可持久化的本地磁盘上。 |
| 2. 获取管理员令牌 | 运行[初始化命令](docs/INSTALL.md#3-初始化密钥与首次登录)生成 `.env`，复制 `ADMIN_TOKEN=` 后面的值用于登录。 |
| 3. 启动正式服务 | 停止占用同一端口的演示进程，运行 `npm start`。登录后确认左下角显示 **正式工作区**。Linux 可用 [systemd 托管](docs/INSTALL.md#4-linux-常驻服务)。 |
| 4. 开放 HTTPS 访问 | 用 [宝塔或 Nginx 设置反向代理](docs/INSTALL.md#5-https-与宝塔反向代理)，让分销商和财务系统通过主控域名访问。 |
| 5. 授权分销 | 在 **节点管理** 测试连接，在 **套餐管理** 创建并上架套餐，再到 **分销商** 分配主机额度和可售套餐。 |

> [!IMPORTANT]
> `DATA_KEY` 用于加密节点密钥和主机密码。请将它与对应的数据库配套备份。轮换管理员令牌时只修改 `ADMIN_TOKEN`，然后重启服务。[备份、升级与回滚](docs/INSTALL.md#9-备份升级与回滚)

## 上游配置

每个套餐绑定一个节点。创建套餐前，先确认该节点能提供所需的运行环境和资源限制。

| 配置或操作 | EasyPanel（Kangle） | 宝塔 Linux |
| --- | --- | --- |
| 接口认证 | 面板地址与通信安全码 | 开启 API，将主控出口 IP 加入白名单，填写面板地址和 API 密钥 |
| 套餐模板 | 已有的数字产品 ID，如 `3` | 节点已安装的 PHP 版本，如 `82`。纯静态站点填 `00` |
| 交付内容 | 虚拟主机及用户面板登录凭据 | 独立网站，可选配 FTPS 账号 |
| 空间与月流量 | 由上游产品执行配额 | 套餐数值仅供展示，当前版本不会自动应用配额 |
| 终止主机 | 调用上游删除接口，可能清除站点文件 | 移除站点配置及 HostLink 创建的 FTP 账号，保留网站目录 |

宝塔节点如需提供文件上传，先安装 Pure-FTPd 并启用显式 TLS，再填写 FTPS 域名和端口。站点 DNS、证书及宝塔数据库由节点侧配置。[节点配置与套餐创建](docs/INSTALL.md#6-接入节点与创建套餐)

## EP 分销业务

| 任务 | 控制台操作 | 关键配置 |
| --- | --- | --- |
| 创建上级分销商 | **分销商 → 添加分销商** | 启用账号、授权套餐并分配总主机额度。下级主机计入上级额度 |
| 发放下级账号 | **对接账户 → 发放对接账户** | 分配套餐、主机额度和激活后有效天数。单次最多 50 个账号，可预设授权域名 |
| 激活账号 | **账号登录 → 账户中心 → 激活账户** | 确认授权域名。新主机可以使用该域名及其子域名 |
| 生成卡密 | **开通卡密 → 生成卡密** | 选择套餐、数量、主机有效天数和可选的兑换截止时间 |
| 兑换主机 | **开通卡密 → 兑换主机** | 已激活的客户输入卡密和授权范围内的主机域名。卡密对应的套餐须已授权给客户 |

发放完成后，请复制一次性显示的登录名、初始密码、API 令牌和卡密。账户有效期自激活起算，卡密对应的主机有效期自首次兑换起算。[下级账号与卡密的配置步骤](docs/INSTALL.md#发放和激活下级账号)

## 财务插件下载

在控制台打开 **财务对接**，也可以从仓库获取插件。业务先在财务系统绑定 HostLink 的套餐编码，财务接口地址填写主控 HTTPS 域名。

| 财务系统 | 插件文件 | 接口密码字段 |
| --- | --- | --- |
| 魔方财务 | [hostlink.php](integrations/idcsmart/hostlink/hostlink.php) | 已授权的分销商令牌 |
| SWAPIDC / VHMS | [EP_Agent.php](integrations/legacy/EP_Agent/EP_Agent.php) | 已激活且已授权套餐的对接账号 API 令牌 |

SWAPIDC 将 HTTPS 地址填入接口端口字段，VHMS 填入服务器域名字段。商品还需配置套餐编码与首次开通天数。[逐步安装三个财务插件](docs/INSTALL.md#安装财务插件)

## 魔方财务服务器模块

在控制台的 **财务对接** 页面下载模块，或直接查看 [hostlink.php](integrations/idcsmart/hostlink/hostlink.php)。模块兼容 PHP 7.4 语法，需要 cURL 扩展和可信的 TLS 根证书。

1. **安装模块**。在财务系统中找到现有的 `idcsmart_common/module` 目录，上传 `hostlink/hostlink.php`。常见完整路径为 `public/plugins/server/idcsmart_common/module/hostlink/hostlink.php`。
2. **创建子接口**。选择 **HostLink 虚拟主机**，接口地址填写主控 HTTPS 地址，密码填写该分销商的令牌。每个财务实例使用独立的分销商账号。
3. **绑定商品**。填写已授权的套餐编码，例如 `hk-starter`。如果下单时没有域名，配置默认域名后缀，并将泛域名解析至对应节点。
4. **验证一张测试订单**。依次检查开通、暂停、恢复、续费和终止。核对目标版本的模块加载路径、回调名称和到期字段更新顺序。[财务接入步骤](docs/INSTALL.md#7-分销商与魔方财务)

例如，财务业务 ID 为 `41`，默认后缀为 `sites.example.com`。未指定购买域名时，模块会创建 `hl-41.sites.example.com`，可在控制台用业务编号 `mf-41` 搜索。

**到期与续费**　控制台显示到期状态，实际暂停由财务计划任务触发。续费回调应传入更新后的到期时间。模块依次读取 `new_due_time`、`nextduedate`、`due_time`，缺失时尝试从 `HostModel` 读取。已到期的暂停主机需要先续费再恢复。

## 分销 API

使用分销商令牌调用 `/api/v1` 下的接口。每个请求都要发送 `Authorization: Bearer <分销商令牌>`，POST 请求还要发送 `Content-Type: application/json`。

**开通示例**　向 `POST /api/v1/services` 提交以下 JSON。将套餐编码换成已授权的编码，域名换成待开通的站点域名，到期时间使用带时区的未来时间。

```json
{
  "externalId": "mf-41",
  "domain": "hl-41.sites.example.com",
  "planCode": "hk-starter",
  "expiresAt": "2030-12-31T16:00:00Z"
}
```

<details>
<summary><strong>查看全部 8 个接口、重试规则与异常处理</strong></summary>

下表中的 `{externalId}` 是分销商自己的业务编号，例如 `mf-41`。

| 操作 | 方法与路径 | 请求或返回内容 |
| --- | --- | --- |
| 查询套餐 | `GET /api/v1/plans` | 返回已授权、已上架且节点启用的套餐 |
| 开通主机 | `POST /api/v1/services` | 见上方 JSON 示例 |
| 查询主机 | `GET /api/v1/services/{externalId}` | 返回业务详情和主机状态 |
| 获取凭据 | `GET /api/v1/services/{externalId}/credentials` | 返回已配置的 EasyPanel 或 FTPS 凭据 |
| 暂停 | `POST /api/v1/services/{externalId}/suspend` | `{}` |
| 恢复 | `POST /api/v1/services/{externalId}/resume` | `{}` |
| 续费 | `POST /api/v1/services/{externalId}/renew` | `{"expiresAt":"2031-01-31T16:00:00Z"}` |
| 终止 | `POST /api/v1/services/{externalId}/terminate` | `{}` |

- **重复开通**　同一分销商重试时沿用相同的业务编号、域名和套餐编码。已开通的主机会返回原记录。终止后重新开通需使用新编号。
- **重复续费**　系统只接受更晚的到期时间。重复提交同一时间不会多续一期。
- **结果待核对**　收到 HTTP 502 且 `requiresReview` 为 `true` 时，先在上游确认站点及 FTP 状态，再由管理员在主机详情中核对结果。宝塔开通还需要核对站点 ID 和备注 `HostLink <面板账号>`。核对完成前，系统会拒绝重复修改。

</details>

## 测试与排障

```sh
npm test
npm run build
php -l integrations/idcsmart/hostlink/hostlink.php
php -l integrations/legacy/EP_Agent/EP_Agent.php
```

自动化测试使用模拟面板，覆盖下级账号激活、分销权限隔离、卡密重复兑换、并发开通和上游异常处理。模块语法检查需要 PHP CLI。上线前请用实际面板和对应的财务系统完成测试订单。[订单验收与故障排查](docs/INSTALL.md#8-验收与故障排查)

<details>
<summary>接口文档与参考项目</summary>

- EasyPanel · [EasyPanel WHM 接口](https://www.cnblogs.com/kangleweb/p/8358376.html) · [KangleSoft 与 VHMS](https://www.kanglesoft.com/index.html)
- 宝塔 · [宝塔 API 站点操作](https://docs.bt.cn/api/site/actions/) · [宝塔 FTP API](https://docs.bt.cn/api/ftp/actions/) · [宝塔论坛双平台分销案例](https://www.bt.cn/bbs/forum.php?mod=viewthread&tid=116361)
- 魔方财务 · [魔方财务二次开发入口](https://docs.idcsmart.com/docs/%E5%B8%AE%E5%8A%A9%E4%B8%AD%E5%BF%83/%E9%AD%94%E6%96%B9%E8%B4%A2%E5%8A%A1/%E9%AD%94%E6%96%B9%E8%B4%A2%E5%8A%A1%E4%BA%8C%E6%AC%A1%E5%BC%80%E5%8F%91API%E6%96%87%E6%A1%A3) · [idcsmart_common 公开参考模块](https://github.com/anshi233/mf-virtualizor)

</details>
