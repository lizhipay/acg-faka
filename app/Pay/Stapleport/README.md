# Stapleport Collect · 商品订单

适配 [acg-faka 3.8.8](https://github.com/lizhipay/acg-faka/tree/435ffc66ac359c3a086e9408304830b32de552b7)。每家商店独立部署一个 [Collect EPay 0.1.0](https://collect.stapleport.com/downloads/stapleport-collect-epay-0.1.0.zip) 网关，适合低单量。商品订单可选择 BSC USDT，测试网 USDSP 仅供联调。请关闭本通道的余额充值。插件不提供退款、自动汇率和后台模拟支付。

## 安装

1. 按下载包内 Stapleport_EPay/README.md 准备 Node.js 24 及同级 SDK，运行网关自检。每个数据库仅运行一个进程。先用独立测试商店、商户号、密钥、收款地址、数据库和域名。不要提供钱包私钥或助记词。
2. 保留目录结构，把 `app/Pay/Stapleport` 和 `app/Controller/User/Api/Stapleport.php` 复制到商店根目录下。无需改表。检查 PHP 已启用 BCMath，商店自带 Guzzle 能校验 HTTPS 证书。生产环境可省略 Tests 目录。
3. 商店回调域名 `callback_domain` 设为下表通知地址的域名，示例为 `https://shop.example.org`。在 PHP-FPM 进程池和网关中配置以下前五个变量，后面三个只给网关。使用受保护的服务配置，逐项传入 FPM，保留环境变量隔离。重载后检查生效。密钥不能写入网页、日志或仓库。

| 变量 | 示例或要求 |
| --- | --- |
| EPAY_NETWORK | 测试用 `sp-testnet`，正式用 `bsc` |
| EPAY_PID | `1234`，1 至 12 位数字，首位非零 |
| EPAY_KEY | 两端共享同一份随机密钥，建议将 32 个随机字节转成 64 位十六进制字符串 |
| EPAY_ORIGIN | `https://gateway.example.org`，网关独立域名，无末尾斜线 |
| EPAY_NOTIFY_URL | `https://shop.example.org/user/api/stapleport/notify`，固定路径 |
| EPAY_RETURN_URL | `https://shop.example.org/user/api/stapleport/back`，网关配置必填 |
| EPAY_TREASURY | 商户公开的链上归集地址 |
| EPAY_DB | 持久化 SQLite 文件的绝对路径，放在 Web 根目录外 |

4. 域名使用标准 HTTPS 端口。通知要求公网 IPv4 可达，反代保留原始 REQUEST_URI 和查询参数，禁缓存、跳转、人机挑战及完整 URL 日志。启用商店回调 IP 白名单时加入网关出口 IP。保留应用的 WAF 和验签。禁止公开调试信息及请求体日志。
5. 在支付插件配置中为 Stapleport Collect 新建配置档，填写每枚代币对应的人民币报价，正数且最多 6 位小数。创建支付接口，选择商店已有的支付图标并绑定此档，仅用于商品，测试用 `usdsp`，正式用 `usdt`。通道名称标明链和币种，向买家说明报价、舍入和网络费。保留订单号，在收银页核对代币金额。正式付款确认后，点击收银页 Return to store 返回同一商店域名的订单查询或会员购买记录。返回链接会验签查单，不发货。若通知仍在重试，稍后刷新订单。商店需保留原有的登录和查单权限校验。

商店按自身币种设置将含手续费订单折算为人民币。插件用这个金额除以手动报价，向上取整到 0.01 枚。举例，72.01 元按每枚 7.2 元折算为 10.01 USDT。订单扩展表保存原报价、金额及网关流水号，调整报价只影响新单。待处理通知清零前保留原网关、密钥、商户号和支付接口。

## 验收与对账

- 测试商店用无价值测试订单检查收银页。测试链支付后网关显示 `test_paid` 和 `status=0`，商店保持未支付且不发货。正式环境需单独配置。
- 商店下单时生成逐单回调地址。插件校验地址与订单号后，向网关发送固定通知路径。网关用签名 GET 发送通知。插件核对签名和原订单快照，用签名 POST 查询网关，核对商户、双订单号、BSC、USDT、金额、`paid` 和 `status=1`。0.1.0 用网关的固定网络和币种标识，若查询返回链 ID 或合约，则要求两者都正确。
- 通过后调用商店的订单事务。已支付订单重复通知仍须验证，成功后返回纯文本 `success`，不会重复调用发货。失败时网关退避重试。监控通知积压，遇 `review`、`expired` 或已付款未发货请人工核对，避免重复付款。到账确认和后续归集分开处理。

## 离线回归

在有 Tests 目录的干净源码副本执行，需 PHP CLI、PDO SQLite、proc_open、Node.js 24 和前述解压包。上游依赖在 PHP 8.3 会输出弃用提示，下列命令仅在测试进程忽略弃用提示。测试会生成商店常规支付日志。

```sh
php -d error_reporting=22527 app/Pay/Stapleport/Tests/run.php /path/to/Stapleport_EPay
```

使用回环 HTTP、内存 SQLite、网关真实协议和商店回调流程。模拟 Collect、网络传输桥接、WAF、数据库迁移和发货。未覆盖生产代理、MySQL 并发事务或真实链上资金操作。

## English quick start

Install both paths listed in step 2. Run the linked EPay 0.1.0 package privately with Node 24 and its sibling SDK. Share the first five settings with the shop PHP process. Keep the last three on the gateway. Match the shop callback origin to EPAY_NOTIFY_URL, preserve its exact GET path and query, and redact URL logs. Allow the gateway egress IP if callback filtering is enabled.

Enable product orders only. Set a positive CNY price per token with up to six decimal places in the payment profile. The checkout rounds token amounts up to two decimals and keeps the original quote per order. Use isolated `sp-testnet` / `usdsp` for testing. Test payments never release goods. Only `bsc` / `usdt` can pass the signed notification and server-side status checks. After live confirmation the Return to store link opens the order lookup or member purchase history on the configured shop domain. The browser never triggers delivery. Review overdue or disputed orders before requesting any further payment. The offline check above uses simulated settlement and delivery.
