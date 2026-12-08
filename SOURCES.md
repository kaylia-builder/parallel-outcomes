# 市场来源与同步

| 来源 | 当前覆盖 | 行情 / 分析 | 应用内交易 | 资产与结算 |
| --- | --- | --- | --- | --- |
| pm-AMM | 已验证的完整结果组，含到期与已裁定组 | 链上报价、真实持仓与组合情景 | Solana Devnet，Phantom 签名 | 指定 mUSDC；创建者 authority 裁定 |
| Kalshi | KXFEDDECISION 美联储决议系列 | 公开买卖价与规则；互斥完整事件参考组合 | 另有 Demo API 模拟交易入口，待账户验收 | 实盘行情与 Demo 分开 |
| Polymarket | 当前成交量排序前 30 个事件中的完整 2–32 结果事件 | 公开价格与规则；标准负风险事件参考组合 | 已有账户 EVM 授权 + 限价交易代码，待账户验收 | Polygon / pUSD；以原平台为准 |

不同来源的同名事件不合并，不假定同一裁定口径，不共用钱包余额。公开行情无需登录；平台交易需独立账户授权，并不自动获得原平台的交易资格。未接通 DFlow：本次官方生产接口返回 403，开发域名无法解析；产品未展示其为可用来源。

## 同步行为

前台轮询：pm-AMM 目录 60 秒、当前交易页 15 秒、钱包 30 秒；外部目录 60 秒、当前外部事件 30 秒。请求在浏览器隐藏、离线或交易预览 / 签名过程中暂停，恢复前台 / 网络 / iOS App 时尝试同步。强制恢复请求仍有 5 秒防抖；每个通道只有一个在途请求，失败指数退避至最多 120 秒。

金额输入 DOM 在后台报价更新时保留。页面内切换事件、买卖方向和 YES / NO 时保留本会话草稿；刷新整个页面后不保证恢复未提交草稿。行情更新时间仅在实际读取成功时更新。更新失败保留上次快照并显示错误，超过 90 秒的参考报价停止试算。交易始终重新读取账户、检查资金、模拟；签名前再次模拟，20 秒预览有效期保持不变。

外部情景按卖一价估算份额，不代表深度可成交，不含费用和已有持仓，不自动归一化概率。只有明确互斥的结果集会计算组合情景；未确认穷尽时保留“以上结果均未胜出”情景。特殊无效 / 分拆兑付不在 1 USD 条件兑付模型内。缺失结果不被静默删除。

## 接口

Web 经 Cloudflare 的 `/api/markets/kalshi` 和 `/api/markets/polymarket` 只读代理，事件详情路径仅允许受限 ID。代理不接收任意目标 URL，不透传鉴权或交易请求。iOS 使用原生 HTTP 访问相同官方接口。Solana RPC 与签名白名单保持原有范围。

- [Kalshi 官方公开行情文档](https://docs.kalshi.com/getting_started/quick_start_market_data)
- [Polymarket 官方市场发现文档](https://docs.polymarket.com/market-data/discover-markets)
- [Polymarket 负风险与增补结果规则](https://docs.polymarket.com/concepts/negative-risk)
- [DFlow API 访问](https://pond.dflow.net/get-started/api-key)

REST 是周期同步，并非逐笔 WebSocket 推送。Kalshi 官方说明行情接口可能存在短暂缓存；展示接收时间不等于撮合引擎最新变动时间。当前没有桥接资金、跨平台原子下单或自动套利。

更新：两家平台的交易代码与入口已实现，详见 [BROKER-INTEGRATION.md](BROKER-INTEGRATION.md)。上文只读描述对应公开行情 API；账户交易为独立认证通道。尚未完成用户账户授权与成交验收。
