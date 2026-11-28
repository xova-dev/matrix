import { matrix as main } from 'virtual:matrix/runtime/main'
import { matrix as preload } from 'virtual:matrix/runtime/preload'

export const expected: {
  main: { scopeValue: string, mainOnly: string, enabled: boolean, retryCount: number }
  preload: { scopeValue: number, preloadOnly: string, enabled: boolean, retryCount: number }
} = { main: main.config, preload: preload.config }

// @ts-expect-error Preload-only fields must not leak into main.
export const leakedPreload = main.config.preloadOnly
// @ts-expect-error Main-only fields must not leak into preload.
export const leakedMain = preload.config.mainOnly
// @ts-expect-error Main scalar types must not widen to any.
export const wrongMain: number = main.config.scopeValue
// @ts-expect-error Preload scalar types must not widen to any.
export const wrongPreload: string = preload.config.scopeValue
// @ts-expect-error Main config is read-only.
main.config.enabled = true
// @ts-expect-error Preload config is read-only.
preload.config.enabled = true
