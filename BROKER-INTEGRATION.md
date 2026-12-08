# 平台交易接入 · 2026-12-08

入口：钱包页的平台链接，或行情详情中的交易入口。

| 平台 | 页面 | 当前执行环境 | 接入方式 |
| --- | --- | --- | --- |
| Kalshi | `#/broker/kalshi` | 官方 Demo 模拟盘 | 开发者 API；高级连接导入 Demo Key ID 和 API 签名文件 |
| Polymarket | `#/broker/polymarket` | 官方生产环境，Polygon / pUSD | 已有账户钱包 + EVM 钱包授权，官方 SDK 0.21.0 |

实现了独立账户读取、限价 YES / NO 买卖预览、提交、当前订单 / 持仓查询和撤单。外部订单逐笔执行，不具备 pm-AMM 单笔组合的原子性。提交被平台接受不代表成交。本轮没有用户账户凭证，授权、真实成交及撤单仍待账户端验收，不宣称闭环已跑通。

## Kalshi

固定官方 `https://external-api.demo.kalshi.co/trade-api/v2`，服务器和客户端均拒绝 production 环境。模拟市场从 Demo 本身读取，不拿实盘市场标识当作模拟数据。

API 签名支持 Ed25519 PKCS#8、RSA PKCS#1 / PKCS#8；通过 WebCrypto 生成不可导出的 CryptoKey，签名内容为 timestamp + method + 不含 query 的完整路径。浏览器将 API Key ID、时间戳和签名交给固定上游代理；API 私钥不上传、不保存到本地存储。iOS 使用原生 HTTP 直连相同 Demo API。

写入使用新版 `/portfolio/events/orders`，YES / NO 映射到 YES 价格单一订单簿。撤单携带 market_ticker 进行分片路由。账户连接要求开发者 API 凭证，已收进高级连接；没有实现普通用户的免文件 OAuth 交易授权。

## Polymarket

官方 `@polymarket/client@0.21.0` + `viem@2.58.10`，SDK 单独按需加载。要求用户提供已有 Polymarket 账户钱包地址，并通过 Phantom EVM 或注入式 Ethereum 钱包授权。检测 Polygon 链与签名者账户切换。

CTF 市场使用 tokenId，V2 市场使用 positionId。下单预览读取官方市场状态、订单簿价格步长、最小份额、余额、当前持仓和交易授权。SDK 登录 / 订单签名在钱包中完成。应用不自动部署账户、充值、跨链或发送链上授权交易；缺少开户 / 授权时提示在原平台完成。限价订单约 6 分钟有效，每次预览 20 秒。

iOS 原生 WebView 没有 EVM 注入式钱包，提供官方 Phantom browse deeplink 进入托管网页版继续。该路径未在安装了 Phantom 的真机完成验收。没有接入需要申请权限的 NEX Sandbox，不使用 Solana mUSDC 交易 Polymarket 实盘。

## 提交保护

发送前保存无密钥的本地 pending 记录；保存失败不发送。重复点击、过期预览、账户变化均阻止提交。确定未发送的签名取消 / 明确拒绝记为 rejected；网络超时等不确定结果保留 pending，阻止相同账户再次提交。用户需核对原平台后才能手动结束本地保护；结束保护不会撤销平台订单。

账户面板只展示接口返回的当前页，不是完整历史索引。撤单请求后重新查询订单，不将请求成功当作无剩余挂单。

## 验证

60 项自动测试通过，新增覆盖 Kalshi 单簿方向映射、Demo 主机限制、两类 API 签名跨实现验证、时间戳有效性、存储失败不发送、重载后 pending 保护、Polymarket 步长 / 份额 / 余额 / 授权检查、账户切换、签名取消和不确定提交。

实际接口读取：Kalshi Demo 事件 200；无授权余额 401；本地固定代理市场读取 200，切换 production 被拒绝 400。官方 Polymarket SDK 读取现有市场与订单簿，确认规范化的 state、tokenId、tickSize、minOrderSize 字段。

用户外部 Chrome 检查两个账户页、模拟市场列表、指定 Polymarket 市场、未连接时禁止预览；空凭证显示明确错误而不触发钱包请求。没有导入用户 API 文件，没有连接用户 EVM 账户，没有签名、充值或提交真实平台订单。

## 官方依据

- [Kalshi API Keys](https://docs.kalshi.com/getting_started/api_keys)
- [Kalshi Demo](https://docs.kalshi.com/getting_started/demo_env)
- [Kalshi Create Order V2](https://docs.kalshi.com/api-reference/orders/create-order-v2)
- [Kalshi Cancel Order V2](https://docs.kalshi.com/api-reference/orders/cancel-order-v2)
- [Polymarket 钱包与认证](https://docs.polymarket.com/trading/wallets-auth)
- [Polymarket 官方 SDK](https://docs.polymarket.com/getting-started/typescript)
- [Phantom Browse](https://docs.phantom.com/phantom-deeplinks/other-methods/browse)
