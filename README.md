# Parallel Outcomes · 平行

Solana Devnet 的多结果交易工具。比较已有持仓与新订单在每种结局下的变化，预览后由 Phantom 签名执行。

**公网：** https://parallel-outcomes.jwu326720.workers.dev

## 页面

| 页面 | 用途 |
| --- | --- |
| 市场 | 搜索事件，按交易中、待裁定、已裁定筛选 |
| 交易 | YES / NO 买卖、多结果原子组合、滑点和模拟、持仓情景对比 |
| 持仓 | 跨事件份额、到期状态、按公布结果领取 mUSDC |
| 记录 | 本设备交易状态、真实余额变化、Explorer 和 JSON 导出 |
| 钱包 | Phantom 授权、只读观察、SOL / mUSDC 余额、官方测试币入口 |

独立 hash 路由支持直达、刷新、前进后退；手机使用底部导航。iOS 使用相同应用页面，通过 Capacitor 接入原生 HTTP、Phantom 回跳和系统分享。

## 自动同步与市场来源

pm-AMM 目录每 60 秒同步、当前事件报价每 15 秒同步、钱包每 30 秒同步；恢复前台或联网后尝试重新同步。报价更新保留订单输入，预览与签名期间暂停后台同步，签名前重新模拟。

市场来源菜单新增 Kalshi（美联储决议系列）和 Polymarket（热门完整多结果事件）公开行情，并提供独立的平台账户交易入口。Kalshi 当前使用 Demo 开发者 API；Polymarket 使用已有账户的 EVM 钱包授权。非互斥结果只展示行情，缺失结果不静默删腿。各来源能力、接口与限制见 [SOURCES.md](SOURCES.md)。

## 使用

```sh
npm ci
npm run dev
```

桌面需在安装 Phantom 扩展的浏览器打开；Codex 内置浏览器可查看市场和观察地址。网络固定为 Devnet，测试资产没有真实价值。

SOL 用于费用和账户租金，交易抵押币为协议指定 mUSDC：`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`。钱包页提供官方领取入口，不代用户领取或签名。

## 验证

```sh
npm test
npm run check
npm run ios:sync
```

60 项自动测试通过；隔离 Surfpool 分叉通过双腿买卖、第二腿失败原子回滚、官方裁定同步和领取模拟。测试不签名、不广播真实交易。本轮实际验收见 [ACCEPTANCE.md](ACCEPTANCE.md)，实现范围见 [AUDIT.md](AUDIT.md)。

**真实 Phantom 签名成交与领取、iOS 真机回跳仍待用户有测试币后验收。** 公网发布或模拟成功不等于真实成交。

## Cloudflare 部署

```sh
npm run deploy:cloudflare
```

使用已登录的 Cloudflare 账户，配置见 `wrangler.jsonc`。构建 Worker 和公开资源，不上传用户的钱包存储或交易记录。核心 Solana 请求直接连接官方 Devnet RPC；Worker 同时提供严格受限的可选代理。原 ChatGPT Sites 的公开访问已关闭。

## 交易边界

- pm-AMM 使用即时交易，不提供限价挂单；外部平台入口使用独立限价订单。组合单笔原子执行，超过字节或计算量上限会阻止，不自动拆单。
- 每笔交易先检查资金和模拟，再由用户在 Phantom 确认。签名内容必须与模拟消息相同。
- `claim_winnings` 全额销毁该市场的 YES / NO，获胜份额兑付，空账户可能关闭返还租金。
- 市场由创建者 authority 人工裁定，没有预言机或争议机制。
- 记录保存在本设备。历史成本未知时不计算累计盈利。
- GitHub 新版分支为 `codex/ios-app`。比赛材料草稿见 [SUBMISSION.md](SUBMISSION.md)。

## 来源

采用 Solana Kit 和 Wallet Standard；官方 pm-AMM SDK 0.2.0 的 MIT 数学、账户布局和指令 schema 见 [src/vendor/README.md](src/vendor/README.md)。

平台交易接入与验收边界见 [BROKER-INTEGRATION.md](BROKER-INTEGRATION.md)。代码与入口已实现，真实平台账户授权、成交和撤单仍待用户验收。
