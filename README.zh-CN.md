<h1 align="center">
  <a href="https://matrix.xovajs.com/zh-cn"><img src="docs/public/xova-matrix-wordmark.svg" width="280" alt="Xova Matrix"></a>
</h1>

简体中文 · [English](README.md)

使用 `@xova/matrix`，一个工作区可以交付多个产品。Matrix 根据产品和环境选择要运行的项目、注入配置并安排命令顺序；开发服务、构建和打包仍由项目自己的工具负责。

## 运行已有应用

下面以 `apps/web` 中已经能独立运行的 Vite 应用为例。Matrix 要求 Node.js 22.22.0 或更高版本。使用旧版 Node.js 的用户请先升级，再在工作区根目录安装 Matrix。

```sh
pnpm add -Dw @xova/matrix
```

在工作区根目录创建 `matrix.config.ts`。`web` 项目定义命令，`app` 产品通过同名变体选用这个项目。

```ts
import { defineMatrixConfig } from '@xova/matrix'

export default defineMatrixConfig({
  projects: {
    web: {
      root: './apps/web',
      typegen: false,
      targets: { dev: 'pnpm exec vite', build: 'pnpm exec vite build' },
    },
  },
  products: {
    app: {
      variants: { web: 'web' }
    }
  },
})
```

```sh
pnpm exec matrix plan app --target dev
pnpm exec matrix dev app
```

第一条命令打印执行计划，第二条在 `apps/web` 启动 Vite。按 `Ctrl+C` 停止开发服务。

## 构建第二个产品

[用同一个项目构建两个产品](https://matrix.xovajs.com/zh-cn/start/two-products)演示如何复用一条 Vite 构建命令，为两个产品分别指定预发布后端和归档版本。

应用已经通过宿主 API 读取环境变量时，可以直接沿用。需要在代码中导入带类型的构建快照（如 `virtual:matrix/runtime`）时，再接入 Matrix 适配器。 [接入指南](https://matrix.xovajs.com/zh-cn/guides/integrations)

[无框架示例](examples/basic/README.md)演示服务就绪和产物归档；[Electron + Web 示例](examples/electron-web/README.md)演示两个产品共用桌面项目。

[文档](https://matrix.xovajs.com/zh-cn/) · [CLI 参考](https://matrix.xovajs.com/zh-cn/reference/cli) · [MIT](LICENSE)
