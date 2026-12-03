# iOS 开发与运行

应用名：平行（Parallel Outcomes）

Bundle ID：`com.kayliabuilder.paralleloutcomes`，这是工程标识，尚未在 Apple 开发者账户注册。版本：0.2.0。

## 当前交付

- `ios/App/App.xcodeproj`：官方 Capacitor 9 / SwiftUI 容器，使用本地 Swift Package Manager 依赖。
- 产品全部页面和交易试算资源随应用打包，不依赖运行本地 HTTP 服务。演示交互可离线运行；在线字体加载失败时使用系统字体。
- 模拟账户原生保存到 UserDefaults（Preferences 插件）；这不是密钥存储，未存放钱包密钥。
- JSON / CSV 导出写入应用缓存，再交给 iOS 系统分享面板；用户选择“存储到文件”或其他接收应用。
- 外部 HTTPS 链接使用原生 Safari 视图。
- 键盘弹出时调整视口并隐藏底部导航，安全区域避开状态栏和 Home 指示条。
- 独立应用图标、浅色模式和隐私 API 使用声明。

## 环境

- macOS、Node.js 24+。
- 完整 Xcode 27+（对应当前 Capacitor 9 官方要求），及一个已下载的 iOS 模拟器 runtime。
- 目标最低 iOS 16。未锁定某一个模拟器型号。

官方资料：[Capacitor iOS](https://capacitorjs.com/docs/ios)、[Preferences](https://capacitorjs.com/docs/apis/preferences)、[Filesystem](https://capacitorjs.com/docs/apis/filesystem)。

## 构建

```sh
npm ci
npm test
npm run ios:sync
npm run ios:open
```

资源与配置都位于此仓库内。`ios:sync` 会构建原生 JS 桥接代码、渲染既有 SVG 标识为 iOS 图标，再把 `dist/` 同步到 iOS 工程。不要设置开发服务器 URL 来替代应用打包内容。

在 Xcode 中选 `App` scheme 和一个 iPhone 模拟器，点击 Run。模拟器编译也可使用：

```sh
xcodebuild -project ios/App/App.xcodeproj -scheme App \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath ios/DerivedData CODE_SIGNING_ALLOWED=NO build
```

真机运行时，在 Xcode 的 Signing & Capabilities 中选择自己的 Team，再选择已配对的 iPhone。仓库不包含签名证书或 provisioning profile。

## 验收清单

1. 首次安装显示 1,000 虚拟 USDC，三种演示事件可切换。
2. 买入不同结果，检查情景盈亏、仓位和资金变化。
3. 杀掉并重新打开应用，检查原生保存的账户恢复。
4. 输入金额时键盘不遮挡确认操作，收起后底部导航恢复。
5. 通过系统分享导出 JSON / CSV，保存到文件；导入备份需再次确认替换。
6. 模拟卖出、切换页面，检查记录和盈亏。
7. 外部链接打开 Safari 视图，关闭后回到应用。
8. 断网后内置演示仍可使用，DFlow 读取失败显示错误，不替换成伪造行情。

## 已验证与未验证

本机已通过 9 项逻辑测试、JS 构建、语法检查、iOS 资源同步和 plist / Xcode 工程文件格式检查。

本机没有完整 Xcode，仅安装 Command Line Tools，因此改用 GitHub 官方 Xcode 27 runner 进行原生编译。

**云端模拟器编译已成功**：[构建记录](https://github.com/kaylia-builder/parallel-outcomes/actions/runs/47182696679)，源码提交 `7d8bafad6846d65939dd62813bafdcded6a937f8`。该 run 包含名为 `Parallel-Outcomes-iOS-Simulator` 的构建产物，内部 ZIP 为未签名的 `App.app`，用于 iPhone 模拟器，不能直接安装到真实 iPhone。

尚未进行模拟器启动、真机插件验证、Apple 签名、TestFlight 分发或商店提交。不能将编译通过或浏览器手机尺寸预览当作已运行 iOS 应用。

交易能力与网页版一致：只有本机模拟成交，真实行情接口未完成验证，没有真实钱包或真实下单。
