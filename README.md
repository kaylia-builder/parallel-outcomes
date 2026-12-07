# Parallel Outcomes · 平行

围绕同一事件，把多个结果的行情、仓位和结算情景放在一个工作台中。

公网 Demo：https://parallel-outcomes.jwu326720.workers.dev （已部署到 Cloudflare Workers）。此前网页验证过链上结果组读取、余额查询及无资金拦截；当前核心 Solana 请求由浏览器直接调用官方 Devnet RPC，原生端通过原生 HTTP 调用相同端点。公共 RPC 会拒绝托管平台出口 IP，因此不将核心交易依赖于云端公共 RPC 代理。参考页的 Kalshi 数据仍由 Worker 固定路径代理。

## 当前参赛版本：Solana Devnet

交易功能更新：已实现单结果 / 多结果 YES 买入与卖出、同笔原子执行、关联账户初始化、签名前模拟、滑点最少输出、Phantom 签名、签名校验、广播与确认、真实余额 / YES / NO 仓位回读和本设备交易记录。超过 1232 字节或 1,400,000 CU 的组合拒绝提交，不自动拆单。模型试算仍不包含历史持仓成本。

交易预览有效期 20 秒；签名前再次模拟。只广播与已模拟内容完全一致、签名有效的交易。广播前先保存签名；网络超时按“待确认”处理，不自动创建新订单。确认状态包含待确认 / 已确认 / 失败 / 过期，钱包切换、拒绝、余额不足与模拟失败均不得显示成功。Web Locks 可用时防止同浏览器多个页面同时提交；iOS 使用内存中的短期 Phantom 加密 session，重启后需重新授权。

验证边界：34 项自动测试通过；在隔离的 Surfpool Devnet 分叉上，实际 pm-AMM 程序的双腿买入、双腿卖出模拟成功，第二腿故意设置不可满足的 minOutput 时整笔失败（6007）。使用的是本地隔离余额，不是用户测试币；没有真实 Devnet 广播或 Phantom 签名成交验收。网页已实际核实用户观察地址的 SOL / mUSDC 为 0，并正确阻止交易预览进入签名阶段。真机 Phantom 回跳仍待验收。

本地真实程序模拟（需要 Surfpool，仅连接 localhost）：

```sh
NO_DNA=1 surfpool start --network devnet --port 8897 --ws-port 8898 --no-deploy --no-tui --no-studio
node scripts/test-trading-surfpool.mjs
```

默认入口已改为 **PREDICT pm-AMM 多结果组合规划器**。用户无需钱包即可从 Devnet 发现真实多结果组，分配各结果的测试 mUSDC 投入，查看含 2% 协议费、计入时间衰减和曲线价格影响的预计 YES 份额，以及每个结果胜出时的整个组合盈亏。

- 直接读已部署程序 `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` 的 GroupMarket 与 Market 账户；校验 owner、discriminator、布局、各腿关联、authority、截止时间和抵押币。
- Devnet 抵押币固定为 `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`（测试 mUSDC）。不支持切到 mainnet。
- 官方 MIT 数学和报价 helper 保留来源与许可证，详见 [src/vendor/README.md](src/vendor/README.md)；不引入旧版签名 SDK。RPC 代理只允许发现组与批量读取账户。
- 展示来源 slot、Explorer / YES mint 链接、人工裁定 authority、各腿价格总和偏移；超过 90 秒的快照停止试算。
- 计划可导出 JSON；模型输出不等于交易模拟或保证成交。点击交易预览后才检查资金、估算网络费 / ATA 租金和运行模拟，成功后由用户在 Phantom 审核确认。真实仓位从关联 token 账户读取，不承诺收益。
- 当前采用其他开发者的测试组，平台不背书其名称或结算条件。协议人工裁定，无预言机或争议流程。

先前只读版本验证：发现 13 个开放组、BTC / ETH / SOL 两腿试算、25 项测试及 390px 布局通过。更新后的公网版本已实际发现 17 个开放组并验证无资金拦截，交易测试和本地真实程序模拟见本节顶部。JSON 对话框内容可复制；文件下载尚未完成端到端复测。真机 Phantom 授权 / 签名成交及比赛提交仍待完成。参赛文案见 [SUBMISSION.md](SUBMISSION.md)。

旧版 Kalshi 行情和模拟账户保留在 `reference.html`，从主入口右上角“外部行情 / 演示”进入。

## 运行

需要 Node.js 24+。仓库包含构建好的界面文件；本地 Node 服务器复用交易 RPC 校验模块，需要先安装依赖。

```sh
npm ci
npm start
```

打开 http://localhost:5173 。运行 `npm test` 检查交易和组合计算，`npm run check` 检查脚本语法。

## iOS 应用

已增加 Capacitor 9 iOS 工程，复用产品界面，包含原生 UserDefaults 持久化、文件系统和系统分享、Safari 外链、键盘适配、状态栏、安全区域、应用图标及隐私声明。

```sh
npm ci
npm run ios:sync
npm run ios:open
```

在 Xcode 中选择 iPhone 模拟器，运行 `App`。详细环境与真机操作见 [IOS.md](IOS.md)。

早期版本已通过 GitHub 官方 Xcode 27 环境编译，生成未签名的 iOS 模拟器 App：[成功构建记录](https://github.com/kaylia-builder/parallel-outcomes/actions/runs/47182696679)。现已在本机 Xcode 27.2 重新编译，并在 iOS 27.2 / iPhone 18 Pro 模拟器启动；验证了原生真实行情与 Devnet 公开地址余额查询。仍未生成真机 IPA / TestFlight 版本，也未在已安装 Phantom 的设备完成授权连接。网页端仍可直接运行。

## 已实现

- 真实行情下的多结果计划：同时填写各结果 YES 份额，按公开最优卖价计算指示成本，并列出所有结局的兑付与盈亏。
- 可选手动费用预留、输入和缺失报价校验、带来源与抓取时间的只读计划 JSON 导出；计划不会扣款或创建订单。
- 三个明确标记的演示事件、分类、搜索、结果选择与多曲线对比。
- 按四档模拟订单簿计算买卖成交均价、份额和费用，拒绝深度不足、余额不足、超额卖出。
- 所有结果下的组合结算盈亏；计划订单与当前组合比较。
- 确认后模拟买入与卖出、成本归属、已实现盈亏、账户估值。
- 浏览器本地持久化 / iOS 原生本地保存、网页跨标签页同步、账户 JSON 导出与确认导入、CSV 成交导出、确认重置。
- iOS 原生系统分享导出文件；原生与网页存储独立，不会自动同步。
- 桌面和移动端布局、键盘操作、对话框、减少动画偏好支持。
- DFlow 公开事件接口的只读接入入口、超时和错误展示；实时数据不伪造历史或互斥关系。

## 数据、钱包与交易状态

参考页面 `reference.html` 从 Kalshi 官方公开 API 读取开放的美联储决议事件、YES 买卖报价和真实成交历史，每 30 秒轮询。报价单位为 USD。抓取时间与来源的更新时间分别展示；不伪装成逐笔推送，也不把最近成交价等同于当前可成交价。

真实计划的每种结局盈亏 = 该结果的 YES 份额 − 全部计划买入成本 − 手动费用预留（如有）。费用留空表示未知、未计入；填写预留也不表示实际费用已核实。未读取完整卖盘深度，未估算滑点，因此成本和盈亏仅供试算。份额最多四位小数，成本保留精度后统一展示。切换事件和刷新行情保留当前页内各事件的输入，重新加载页面会清空计划；可先导出 JSON 保存快照。

12 月 4 日参考页面验证：19 项自动测试通过；网页实际填入两种结果、修改费用、拒绝负数、切换事件保留输入及导出 JSON 均通过；393px 页面无横向溢出。该版本通过 Xcode 编译并安装到现有 iPhone 18 Pro 模拟器，确认显示真实行情与计划编辑器。尚未在真机验证。

缺失历史点不生成补点；报价无效或接口失败会展示错误并保留上一次成功数据，不自动降级成演示行情。内置三个演示事件只在用户主动切换“演示练习”后出现，模拟费率为 0.5%，没有真实资金。

Phantom 集成限定 Solana Devnet：桌面浏览器使用 Solana Kit Wallet Standard，iOS 使用官方 Phantom 加密深链接。主入口在交易预览、模拟和用户明确确认之后才请求 Phantom 签名；不读取钱包私钥、助记词或密钥文件。原生签名 session 和 dapp 加密密钥只在内存保留，退出后仅以“观察地址”恢复，不能凭保存的公开地址继续签名。

用户可单独查询公开地址，界面明确标记“仅观察、未授权连接”，不将公开地址查询冒充钱包连接。iOS 可用 `paralleloutcomes://watch?address=<PUBLIC_ADDRESS>` 填入观察地址，仍需要点查询。模拟器通常没有 Phantom 钱包 App，真正授权需安装了 Phantom 的真机或桌面 Chrome 扩展。

Kalshi 参考行情与 Solana 主入口是独立部分，测试 SOL 不能直接购买这些 Kalshi 合约。未接入 Kalshi 交易账户或其真实持仓；主入口的执行对象是 PREDICT pm-AMM Devnet 市场，尚无领取结算功能。DFlow 先前返回 HTTP 403，当前没有使用它。

网页和 iOS 的核心 Solana 请求都限定官方 Devnet 端点，网页直连、iOS 走原生 HTTP。共用的 RPC 校验模块只接受必要查询及 pm-AMM YES swap、关联账户初始化、计算预算；签名无效或未知程序拒绝广播，不开放 airdrop 或主网。本地服务器和 Worker 保留同一受限代理实现（托管平台出口的公共 RPC 可能被上游拒绝）；Kalshi 参考页需要服务器。端口冲突时可用 `PORT=5181 npm start`。

计算：单结果兑付 = 对应 YES 份额 × 1。当前情景盈亏 = 该结局兑付 − 该事件全部未平仓买入成本。拟买入增加份额和含费成本；拟卖出减少份额并计入该笔净回款，历史已实现盈亏单列。市值采用演示中间价，不等于可卖出净值。

金额两位小数，份额向下保留四位；这是演示精度，不是链上代币精度。

## Cloudflare 部署

使用当前已登录的 Cloudflare 账户运行 `npm run deploy:cloudflare`。Wrangler 会构建前端及包含公开资源的 Worker；配置见 `wrangler.jsonc`。不上传钱包数据或本地交易记录。原 ChatGPT Sites 公开访问已关闭。
