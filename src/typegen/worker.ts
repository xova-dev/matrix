import type { InlineConfig } from 'vite'
import type { GenerateMatrixTypesOptions } from './generate.js'
import type { TypePreparationRequest, TypePreparationResult } from './prepare.js'
import { createRequire } from 'node:module'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import path from 'pathe'

async function main(): Promise<void> {
  const { connectWorkerChannel } = (import.meta.url.endsWith('.ts')
    ? await import(new URL('../execution/channel.ts', import.meta.url).href)
    : await import('../execution/channel.js')) as typeof import('../execution/channel.js')
  const channel = connectWorkerChannel()
  channel.on('error', () => process.exit(1))
  channel.on('close', () => process.exit(1))
  const controller = new AbortController()

  // Keep the IPC channel referenced until the execution owner drains this tree.
  // A pending config Promise (or an unref'ed helper) does not keep Node alive.
  channel.on('message', async (request: TypePreparationRequest | 'cancel') => {
    if (request === 'cancel') {
      controller.abort()
      return
    }
    let result: TypePreparationResult
    try {
      const { resolveExistingPath } = (import.meta.url.endsWith('.ts')
        ? await import(new URL('../utils/path.ts', import.meta.url).href)
        : await import('../utils/path.js')) as typeof import('../utils/path.js')
      // Keep the packaged import statically visible so its exports survive tree shaking.
      const { setTypeCollector } = (import.meta.url.endsWith('.ts')
        ? await import(new URL('./collector.ts', import.meta.url).href)
        : await import('./collector.js')) as typeof import('./collector.js')
      const types: GenerateMatrixTypesOptions[] = []
      let plugins = 0
      setTypeCollector((options) => {
        plugins++
        if (options)
          types.push(options)
      }, request.automatic)
      const root = await resolveExistingPath(process.cwd())
      const require = createRequire(path.join(root, 'package.json'))
      if (request.host.name === 'nuxt') {
        const { resolveNuxtTypes } = (import.meta.url.endsWith('.ts')
          ? await import(new URL('./nuxt.ts', import.meta.url).href)
          : await import('./nuxt.js')) as typeof import('./nuxt.js')
        await resolveNuxtTypes(root, request, channel, controller.signal)
      }
      else {
        const hostEntry = require.resolve(request.host.name)
        const viteEntry = request.host.name === 'vite'
          ? hostEntry
          : createRequire(hostEntry).resolve('vite')
        type ViteApi = Pick<typeof import('vite'), 'resolveConfig'>
        const vite = await import(pathToFileURL(viteEntry).href) as Partial<ViteApi> & { default?: Partial<ViteApi> }
        const resolveConfig = vite.resolveConfig ?? vite.default?.resolveConfig
        if (typeof resolveConfig !== 'function')
          throw new TypeError(`Vite at ${viteEntry} does not expose resolveConfig`)
        const inline = { configFile: request.host.configFile, mode: request.mode, logLevel: 'silent' as const }
        const command = request.command ?? 'serve'
        const nodeEnv = request.nodeEnv ?? 'development'
        if (request.host.name === 'vite') {
          await resolveConfig(inline, command, nodeEnv, nodeEnv)
        }
        else {
          const electron = await import(pathToFileURL(hostEntry).href) as {
            resolveConfig: (config: InlineConfig, command: 'serve' | 'build', mode: string) => Promise<{ config?: { main?: InlineConfig, preload?: InlineConfig, renderer?: InlineConfig } }>
          }
          process.env.NODE_ENV_ELECTRON_VITE = nodeEnv
          const resolved = await electron.resolveConfig({ ...inline, root }, command, nodeEnv)
          // Electron's dev lifecycle builds main/preload but serves renderer. Only resolve those configs here.
          for (const context of ['main', 'preload', 'renderer'] as const) {
            const config = resolved.config?.[context]
            if (config) {
              await resolveConfig(config, context === 'renderer'
                ? command
                : 'build', nodeEnv, nodeEnv)
            }
          }
        }
      }
      // Send field names and schema only, never configuration values.
      // null means no plugin; an empty array preserves explicit types:false.
      result = {
        types: plugins
          ? await Promise.all(types.map(async options => ({
              ...options,
              cwd: await resolveExistingPath(options.cwd),
              env: Object.fromEntries(Object.keys(options.env).map(key => [key, ''])),
            })))
          : null,
      }
    }
    catch (error) {
      result = {
        error: error instanceof Error
          ? error.message
          : 'Host configuration failed',
      }
    }
    channel.send(result)
  })
}

void main().catch(() => process.exit(1))
