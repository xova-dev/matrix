<h1 align="center">
  <a href="https://matrix.xovajs.com/en"><img src="docs/public/xova-matrix-wordmark.svg" width="280" alt="Xova Matrix"></a>
</h1>

English · [简体中文](README.zh-CN.md)

`@xova/matrix` runs the same workspace projects as different products. Matrix selects the projects, environment and command order for each run. Your existing tools still serve, build and package the applications.

## Run an existing app

This example uses an existing Vite app at `apps/web`. Matrix requires Node.js 22.22.0 or later. Upgrade older Node.js installations before installing Matrix as a development dependency at the workspace root.

```sh
pnpm add -Dw @xova/matrix
```

Create `matrix.config.ts` in the workspace root. The `web` project owns its commands. The `app` product selects it through a variant of the same name.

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

The first command prints the execution plan. The second starts Vite in `apps/web`. Stop the server with `Ctrl+C`.

## Build a second product

[Build two products from one project](https://matrix.xovajs.com/en/start/two-products) shows how to give each product a staging backend and a versioned archive while sharing the Vite build command.

Use the native host API when your app already reads environment variables. Add a Matrix adapter when application code needs a typed build-time snapshot such as `virtual:matrix/runtime`. [Integration guide](https://matrix.xovajs.com/en/guides/integrations)

Try the [framework-free example](examples/basic/README.md) for readiness and output archives, or the [Electron + Web example](examples/electron-web/README.md) for two products sharing a desktop project.

[Documentation](https://matrix.xovajs.com/en/) · [CLI reference](https://matrix.xovajs.com/en/reference/cli) · [MIT](LICENSE)
