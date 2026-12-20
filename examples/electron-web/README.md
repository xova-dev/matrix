# 双 Web / 共享 Electron 示例

这是一个真实消费项目：两个独立 Vite 页面、一个使用 electron-vite 构建 main/preload 的共享 Electron 工程、两个 Matrix Product。保留 `../basic` 作为无框架入门示例，本例用于按需的框架集成与平台应用验收。

| Product | Web 项目  | Desktop 项目 | 应用标识         |
| ------- | --------- | ------------ | ---------------- |
| alpha   | web-alpha | desktop      | dev.matrix.alpha |
| beta    | web-beta  | desktop      | dev.matrix.beta  |

Web 页面分别具有固定的 Alpha/Beta 页面标识，并显示真实 `virtual:matrix/runtime`。Electron main 使用 `virtual:matrix/runtime/main`，sandbox preload 使用 `virtual:matrix/runtime/preload`，通过 contextBridge 向页面提供验收快照。共享 Electron 通过配置选择开发地址或构建资源，不在应用代码里按产品写分支。

Desktop 按产品键选择 [Alpha](apps/desktop/icons/alpha.png) 或 [Beta](apps/desktop/icons/beta.png) 图标。打包时只将当前产品的 PNG 放入应用，并交给 electron-builder；运行时将同一图片用于窗口和 macOS Dock。

本例使用 electron-vite 6、Vite 8 和 Electron 45；旧版组合继续由独立打包消费者覆盖。main/preload 分别使用 electron-vite 默认的 `MAIN_VITE_` / `PRELOAD_VITE_` 前缀，两者也能访问 `VITE_`；独立 Web 构建只能访问 `VITE_`。

## 只查看产品计划

从仓库根目录执行。`plan` 会加载配置，但不会运行准备或构建命令，无需下载 Electron 二进制。

```bash
pnpm install --frozen-lockfile
pnpm build
cd examples/electron-web
pnpm exec matrix plan alpha --variant desktop --target build --env staging
pnpm exec matrix plan beta --variant desktop --target build --env staging
pnpm exec matrix plan -p beta -p alpha -t build -v desktop -e staging
```

[入口](matrix.config/index.ts)通过 `products: { alpha, beta }` 显式注册产品，不扫描目录。不要同时保留 `matrix.config.ts`。工作区根目录仍是 `examples/electron-web`，项目路径、`.env` 和 `artifacts` 都从这里解析。

- [shared.ts](matrix.config/shared.ts) 定义项目命令、端口、Desktop 对 Web 的依赖和 `VITE_ENABLED` 的默认值。两个产品都用 `satisfies Product` 校验项目名，`Product` 来自 `ProductConfig<typeof projects>`。
- [alpha.ts](matrix.config/products/alpha.ts) 和 [beta.ts](matrix.config/products/beta.ts) 分别定义品牌、环境值和 Web 项目。只把 Alpha 的 `VITE_PRODUCT_LABEL` 改为 `Alpha Preview`，再运行上面两条 `plan`。检查 `tasks` 的 `product`、`project`、`target` 和 `env`：Alpha 的 `web-alpha` 和 `desktop` 两个构建任务都应显示新标签，Beta 的完整计划应保持不变。对比后还原标签，计划中的环境值请勿公开。

## 本地运行

从 Matrix 仓库根目录执行（Node 24）：

```bash
pnpm example:electron-web
cd examples/electron-web
pnpm run check:types
pnpm run dev:alpha
# 或 pnpm run dev:beta；用 Ctrl+C 停止后再执行其他命令
```

要在同一环境按 Beta → Alpha 的顺序打包，使用一次 `dist`。每个产品都先构建自己的 Web，再打包共享 Desktop。`-v desktop` 会自动带上依赖；本例的 Web 和 Desktop 都支持 `dist`，所以也可以省略 `-v desktop`。

```bash
pnpm exec matrix dist -p beta -p alpha -v desktop -e staging
```

`plan` 可以预览多产品 `build`，但实际多产品执行只支持 `dist`。要分别选择环境，仍可单独构建：

```bash
pnpm run build:alpha
pnpm run build:beta
pnpm run check:types
```

首次使用先在仓库根目录执行 `pnpm install --frozen-lockfile` 和 `pnpm build`。本例通过 `@xova/matrix: workspace:*` 使用本地包的公开入口，没有源码 alias；修改 Matrix 后需要重新构建。根级 `pnpm example:electron-web` 只负责准备项目，不再打包或安装 tarball。

本例与 basic 共用根级 pnpm 锁文件；框架版本仍在本例独立声明，不跟随核心测试的 Vite 版本，也不加入 Matrix 的运行时依赖。

首次准备会下载 Electron 二进制，需要网络。后续复用 Electron 自身的下载缓存。Desktop 的 `project.prepare` 只安装运行环境，并在 `.prepared` 记录每个产品／宿主上下文的调用；安装脚本复用 Electron 下载缓存；Web 的 dist 在 Desktop 消费前保留，桌面产物通过 Matrix 移至 `artifacts/<product>/<environment>`。

默认开发端口为 Alpha 5410、Beta 5420，可用 `EXAMPLE_ALPHA_PORT` 和 `EXAMPLE_BETA_PORT` 覆盖。共享 Desktop 只做串行构建。若某个产品失败，命令以非零状态退出，已交付的应用仍可从摘要中的 `Artifact` 路径启动。

## 完整验收

在仓库根目录运行：

```bash
pnpm test:electron-web
```

它在仓库外、带空格路径的临时消费项目中安装当前 tarball，结束后删除临时目录。从根级 pnpm 锁文件保留依赖版本、完整性和 peer snapshots，只把 Matrix workspace 链接替换为 tarball，然后执行 `pnpm install --frozen-lockfile --ignore-scripts`，不重新解析框架版本。临时项目沿用仓库的安全策略和精确例外，不借用源码或仓库的 node_modules。验收执行：

1. `matrix prepare`：两个产品共用 Desktop 时分别在 dev/build 上下文执行准备命令；读取真实 Vite/electron-vite 配置，生成两个 Web 项目及 main/preload 的 runtime 类型，并在没有任何构建产物时完成 TypeScript 检查。
2. Alpha/Beta 开发启动：electron-vite 实际编译 main/preload，Desktop 等待对应 Web 就绪，真实 Chromium 页面及 preload bridge 校验三端 runtime，随后自动退出；检查未启动另一 Web 且相关进程结束。
3. 同一次 `dist` 按 Beta → Alpha 顺序打包 staging。命令结束后，分别从两个产品的产物目录启动 unpacked 应用，核对 Electron 应用名、应用标识、Web 页面以及运行时解码的图标文件摘要，确保两张图标不同。
4. 在临时项目中移走 Beta 的图标，执行 `matrix dist -p alpha -p beta`。核对非零退出状态、Alpha 成功和 Beta 失败的摘要，确认没有 Beta production 产物，并在失败后实际启动已交付的 Alpha production 应用。恢复图标后再单独执行 Beta 的 production `build` 并启动。
5. 各次启动检查三端产品身份、目标、环境、API、布尔值和数字；两个 scope 的同名 `scopeValue` 分别为字符串和数字，并检查专属字段不串端。故意注入错误的宿主环境，确认打包资源不被后续环境污染。
6. Desktop 的 `dist` 直接构建，设置 `typegen: true`。与 `dev`、`build` 一样，验证共享收集后恢复当前产品和目标，再用 TypeScript 检查 main/preload 声明，关闭 `skipLibCheck`，不使用虚拟模块 paths 补丁。两份模块声明同时加载时应正确区分字段类型。

`check:config` 独立检查 `matrix.config/index.ts` 及其导入的模块；`check:types` 使用 TypeScript 7 检查 main/preload 的实际生成声明，包括 `acceptance/scopes.ts` 中的字段隔离、标量类型与只读反例。首次运行只需 `pnpm run prepare:projects`，不必启动开发或构建。scope 仍仅定义在 `electron.vite.config.ts` 中；该宿主配置由真实 electron-vite 构建验证。prepare 会执行配置代码和配置钩子，但不会启动 Electron 或开发服务器。

普通构建和启动脚本位于 `scripts/` 与 Desktop 目录；验收编排、类型探针和应用报告采集位于 `acceptance/`。不要在已有构建产物的本地工作区直接运行 `verify`：它要求干净的临时消费项目，应使用根级 `pnpm test:electron-web`。

如果开发或打包后启动命令正常退出，但报告缺失、无法解析或未通过断言，验收会打印产品、环境、阶段、退出码、报告路径及该命令已捕获的 stdout/stderr，然后保留原始错误。打包应用启动成功后，摘要列出应用名、应用标识、目标、环境、页面、图标 SHA-256 及临时消费项目内的可执行文件相对路径。图标检查验证应用读取并使用的 PNG，不检查操作系统外壳的显示效果。

应用自检通过 `EXAMPLE_SMOKE_OUTPUT` 启用：窗口隐藏，但页面确实由 Electron 加载并执行。普通启动仍显示窗口。验收使用 electron-builder 的 dir 目标，不制作安装器、不发布、不使用分发签名证书。

Linux 的按需图形验收需要显示服务器，可使用 `xvfb-run --auto-servernum pnpm test:electron-web`。所有平台的自检启动（开发态和打包后）均在启动命令中传入 `--no-sandbox`，不验证沙箱配置；普通手动启动不传该参数，保留 sandbox。窗口始终启用 context isolation，禁用 node integration。API 地址是示例数据，不会发起外部 API 请求。

## CI 边界

- 默认 Ubuntu / Node 24 运行完整宿主包验收，Ubuntu / Node 22.22.0 与 Windows / Node 24 运行 CLI/Vite 平台 smoke；三个组合均跑完整 Matrix 单测。
- Linux full 保留 electron-vite 配置、类型和虚拟模块验收；真实 Electron 开发、构建和应用启动只通过现有 `pnpm test:electron-web` 按需运行，不再是默认 CI 或发布门禁。
- POSIX 信号回调／超时强杀测试在 Linux 和本地 macOS 运行；Windows 保留取消、进程终止、后续任务不执行等可观察结果。macOS 无默认 CI 实机证据，不因此宣称平台等价。
- 本例不验证安装器、自动更新、签名／公证、移动端或多产品并行打包。GitHub runner 的实际结果才是该平台验收依据。
