# 开发与验证

示例分为轻量的 `examples/basic` 和真实的 [双 Web / 共享 Electron 示例](https://github.com/xova-dev/matrix/blob/main/examples/electron-web/README.md)，统一加入 pnpm workspace；安装方式和验证边界见 [示例导航](https://github.com/xova-dev/matrix/blob/main/examples/README.md)。根目录执行 `pnpm install --frozen-lockfile`、`pnpm build` 后，可用 `pnpm example:basic` 打开入门向导，或用 `pnpm example:electron-web` 准备 Electron 项目。`pnpm check:examples` 检查两个 Matrix 配置；`pnpm test:electron-web` 则在仓库外、依赖锁定的临时项目中独立安装本次 tarball，验收开发、构建和真实应用启动。

CI 在同一来源 SHA 上并行运行只读的 code、docs 任务；Publish 通过 Xova Actions 工作流验证带标签的完整最终候选。测试矩阵、发布检查和本地集成 fixture 统一见[测试指南](https://github.com/xova-dev/matrix/blob/main/test/README.md#ci-environments)。

开发依赖版本维护在 `pnpm-workspace.yaml` 的 pnpm catalog 中；发布包消费端测试版本与类型检查基线维护在 `scripts/compatibility-matrix.json` 中。

```bash
pnpm install
pnpm check
pnpm lint:fix
```

`pnpm lint:fix` 通过 ESLint 格式化 JavaScript、TypeScript 和 Markdown。`pnpm check` 会依次执行 lint、类型检查、测试和生产构建，不启动示例服务。

`pnpm test:pack` 在隔离消费项目中验证安装后的 tarball。full 保留全部采样宿主、electron-vite 准备和两个 Nuxt 端点；package 使用每类宿主的一个固定消费者、一个 electron-vite 组合和一个 Nuxt 混合 SSR/Node 端点验证实际发布 tarball，不重复版本和配置排列。它不替代同 SHA 的完整兼容性检查；旧 daily profile 已退役。platform 复用无宿主 CLI 和一个真实的固定版本 Vite 消费者，不安装隔离的 Nuxt/Electron 包验收消费者。手动触发 CI 并启用 `full`，会在受管的三个 Linux/Windows 组合运行完整套件，不增加 macOS 或真实 Electron 应用任务。支持范围由 `package.json` 声明，覆盖边界与组合定义见[测试指南](https://github.com/xova-dev/matrix/blob/main/test/README.md)。

## 发布准备与交付

在干净、与 `origin/main` 同步且跟踪它的本地 `main` 上运行原生 release-it。先提交必要的迁移指南，再预览目标版本和自动生成的发布说明（以 `0.5.0` 为例）：

```bash
mise exec -- pnpm exec release-it 0.5.0 --ci --dry-run
```

**仅在已授权正式发布时**运行 `mise exec -- pnpm exec release-it 0.5.0 --ci`。它会更新版本和根 `CHANGELOG.md`、提交、打标签并推送。需要 Git 推送权限，不需要本地 GitHub API token。推送 `v*` 标签触发 `Publish`：CI 校验候选、发布 npm，再用该标签的 changelog 创建 GitHub Release。手动创建 Release 不会触发发包。

如果标签已推送，查看该标签的运行，不要重新升版或移动标签。检查偶发失败可用 **Re-run failed jobs**；npm 已成功但公告失败，只重跑公告任务。若 npm 结果不明（包括回执失败），先核对 registry 和 provenance，不要直接重跑。确认已发包和原标签 SHA 后，可用该标签的发布说明手动补建缺失的 Release，保留预发布标记，不要为修复公告而重新发包。

CI 和发布共用产品自己的 `checks.yml`，命令和文档参数统一声明在 `.github/xova.json`。质量任务调用共享 `check.yml`；必需的 Linux/Windows 兼容性任务保留产品所有权，在质量检查成功后启动。普通 CI 可以使用共享纯文档判断。Publish 先查询精确原生 SHA 的完整成功 CI，包括这些产品任务；没有合格证据时，包括纯文档精简运行、查询失败或超时，执行完整 `checks.yml`；致命查询输入错误阻断发布。只有合格 CI，或成功且返回精确 SHA 的完整回退，才能进入共享 `release.yml`。只有查询任务授予 actions:read 并容忍可恢复故障，完整产品检查和发布不容错。通用 setup、配置校验、来源/恢复门禁与上游行为回归归 Xova Actions 维护。共享工作流默认读取 .github/xova.json，命令/setup 不提供工作流输入覆盖；文档检查、发布构建和恢复统一使用 check(kind=docs)，自定义任务仍可直接组合操作 actions。

标准 CI 和 Publish 回退在 Ubuntu / Node 24 跑 full，在 Ubuntu / Node 22.18.0 和 Windows / Node 24 跑 platform smoke。三个组合都执行完整 Vitest。Linux 负责宿主接入与 Node 下限，Windows 负责 OS 契约，不重复 Nuxt SSR 产品构建或 Electron 打包；默认不设 macOS 任务或重复的 Windows Node 22 任务。这不改变声明的支持范围，也不证明平台等价：涉及 macOS 时仍需单独验收。手动 `full: true` 只扩展这三个组合的场景，不扩展平台集合。

共享 setup 在 setup.cache 中仅声明 pnpm 缓存，以 pnpm-lock.yaml 区分；文档直接继承该选择。npm 下载缓存保留在执行 npm 消费验证的兼容性任务中，避免只跑 pnpm 的质量检查先写入空的 npm 缓存。兼容性步骤将 TMPDIR/TEMP/TMP 设为 runner.temp，让 Windows 临时消费项目使用检出所在卷和已缓存的 pnpm store。命中后仍执行安装、产品检查和来源校验。

真实 Electron 应用验收是按需的示例检查，不是默认 CI 或发布门禁：涉及其开发、打包或启动时，运行现有 `pnpm test:electron-web`。它在隔离 tarball 消费项目中安装完整的锁定依赖，检查准备、两个产品的开发和三种打包应用；Linux 图形验收需要 Xvfb 等显示服务。Linux full 仍验证 electron-vite 配置、类型和虚拟模块 scope，但不启动 Electron；示例配置/类型与普通文件产物归档仍属于 Matrix 检查。Vitest 保持默认 worker 并发与文件隔离；只有目标 runner 上的重复测量证实收益后才降低并发，并保留全部用例。

发布选择 pnpm 打包。在同一 SHA 的完整产品检查成功后，发布器只执行 `pnpm build`，不重复 lint、类型和示例检查；随后使用提供的绝对路径 `TARBALL` 执行 `pnpm test:pack --profile package`，直接消费该文件、不重新打包，发布前再次检查源码和 tarball 字节。提供 `TARBALL` 时不构建、不重新打包；未提供时，本地 `test:pack` 显式构建一次、禁用 lifecycle 打包一次，不根据 dist 存在猜测构建是否有效。发布工具使用 Node 24，产品的 Node 22.18.0 兼容性检查保持独立。

公告成功后，独立的 Pages 任务接收稳定版文档 SHA。只有部署和恢复任务获得 Pages 写权限；两者共用 `github-pages` 环境、并发组和 `latest-stable` 策略。手动入口 `docs-recover.yml` 从已确认的稳定 Release 标签和 SHA 重建文档，不重复发布 npm。

npm Trusted Publisher 继续标识 `xova-dev/matrix`、入口 `publish.yml` 与环境 `npm-publish`。环境和 Pages 策略仍由管理员配置。消费方测试只覆盖产品矩阵和接线，共享仓库负责通用发布与恢复回归。

release-it 预设、共享工作流和 action 引用统一固定到远端 CI 已通过的同一个工具库完整 SHA。普通 `mise exec -- pnpm check` 不依赖本地工具库绑定；可选使用 `XOVA_ACTIONS_ROOT=../actions mise exec -- pnpm check`，额外校验真实工作流/action 契约、配置解析器和 Publish 示例。绑定验证会在读取契约前拒绝不同 HEAD 或受跟踪文件、暂存区改动。工具库 CI 不代表嵌套必需检查名称、Matrix 托管运行、OIDC 或真实部署已经验收。

## 文档站点

VitePress 位于私有 `docs` workspace，使用独立的宿主依赖。不修改 Matrix 包导出，也不将文档加入 npm 发布包；根级 `build`、`prepack` 仍只构建库。

安装 workspace 依赖后，在仓库根目录运行：

```bash
pnpm docs:typecheck
pnpm docs:build
pnpm docs:preview
```

实时编辑使用 `pnpm docs:dev`；用 `Ctrl+C` 停止服务后再执行其他命令。重新构建后重启已运行的 preview，刷新缓存的文件信息。站点为 GitHub 项目 Pages 使用 `/matrix/` base，本地预览也保持该前缀，请使用 VitePress 打印的访问地址。

站点内容放在 `docs/site/en/` 和 `docs/site/zh-CN/`，两种语言保持相同页面路径。单文件 `.vitepress/config.ts` 使用 `srcDir: 'site'`，将英文路由重写到站点根路径；不增加 `site/index.md` 或语言选择页。默认入口为 `/matrix/` 和 `/matrix/zh-CN/`。指南解释操作流程，参考页维护字段及契约。`getting-started.md` 继续引用根 README 的 `installation`、`quick-start` 区域，修改内容时保留标记。package 元数据与 workspace README 位于站点源目录之外。指向外部示例、测试说明的链接使用 GitHub。

VitePress 默认主题在语言切换时保留 URL 锚点。切换会选择对应页面，但本地化标题的章节 ID 不同，因此从某个章节切换语言时，不保证定位到同一节。本站保留默认行为，不增加自定义兼容层。

站点只维护一份正式文档，不提供版本选择器、历史快照或 Next 站点。默认主题导航从根目录 `package.json` 读取版本号，并链接到对应 GitHub Release。中英文更新日志页直接引用根目录 `CHANGELOG.md`；发布记录在该文件中维护，不复制到站点页面。

构建后的用户文档和示例导航链接到包版本对应的 tag，避免 README 和示例说明随未发布的 `main` 改动而漂移。源码 Markdown 可保留 `main` 链接供仓库内浏览，渲染器在构建时自动固定版本；本页的贡献者链接继续使用 `main`。检查与发布任务使用独立并发组，因此对同一 tag 手动运行检查不会取消正式部署。

CI 的 docs 任务在每个 PR、main push 和手动 CI 运行中检查类型、构建并保存产物，不部署；它不依赖 code 任务，纯文档优化只影响代码路径。Publish 在 npm 发布前构建标签对应的站点，最新稳定 GitHub Release 创建成功后才部署本次运行的产物。预发布版和发布失败都不更新 Pages。

如果 npm 已成功而文档部署失败，先用原生 npm 日志、registry 状态与 provenance 确认已发布版本及准确 SHA；报告或上传失败可能让 npm 任务自身在发布后失败。共享发布 JSON/摘要可辅助核对，但不是独立 registry 证明。再运行 **Recover documentation**（`docs-recover.yml`），填写确认后的 `release-tag`、`published-sha`，不重复发布 npm。两条路径读取相同 `.github/xova.json`，共用锁，并在进入 `github-pages` 后检查最新正式 Release；来源错误失败，过期版本跳过。产物仓库、SHA 和内容摘要覆盖隐藏站点文件。

恢复运行的 ref 也必须选择同一个发布 tag；当前 `github-pages` 仅允许 `v*` 标签。原生 ref/SHA 不匹配时会在构建前失败。所选 tag 必须包含 `docs-recover.yml` 和 `.github/xova.json`。共享配置路径不能为空，文件缺失时在安装或执行产品命令前失败。

首次部署前，管理员需在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**，并允许 `github-pages` environment 从 `v*` 等发布 tag 部署，而不是仅允许 `main`。工作流不会自动启用 Pages 或修改环境保护规则。

包元数据与根 README 暂不假设在线文档地址。首次远端部署成功后再切换主入口；使用不同仓库名或自定义域名时，调整 VitePress `base`。
