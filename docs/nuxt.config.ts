import { readFileSync, writeFileSync } from 'node:fs'
import { version } from '../package.json'
import { redirects } from './redirects.mjs'

const siteUrl = 'https://matrix.xovajs.com'
const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').replace(/^# .*\n/, '')
for (const [locale, title] of [
  ['en', 'Changelog'],
  ['zh-cn', '更新日志'],
]) {
  const source = locale === 'en'
    ? 'View release notes on GitHub'
    : '在 GitHub 查看发布记录'
  writeFileSync(new URL(`./content/${locale}/5.project/9.changelog.md`, import.meta.url), `---\ntitle: ${title}\n---\n\n[${source}](https://github.com/xova-dev/matrix/blob/v${version}/CHANGELOG.md)\n${changelog}`)
}

export default defineNuxtConfig({
  extends: ['docus'],
  css: ['~/app.css'],
  modules: ['@nuxtjs/i18n'],
  site: { name: 'Matrix', url: siteUrl },
  i18n: {
    defaultLocale: 'zh-cn',
    detectBrowserLanguage: false,
    locales: [
      { code: 'zh-cn', language: 'zh-CN', name: '简体中文' },
      { code: 'en', language: 'en', name: 'English' },
    ],
  },
  routeRules: {
    ...redirects,
    '/': { prerender: false, redirect: '/zh-cn' },
    '/raw/**': {
      headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
    },
    // The Worker selects HTML or Markdown from Accept on the same page URL.
    '/en': { prerender: false },
    '/en/**': { prerender: false },
    '/zh-cn': { prerender: false },
    '/zh-cn/**': { prerender: false },
  },
  nitro: {
    prerender: { failOnError: true },
    cloudflare: { deployConfig: true },
  },
  docus: {
    assistant: { enabled: false },
  },
  ogImage: { enabled: false },
  mcp: { name: 'Matrix' },
  llms: {
    domain: siteUrl,
    description: `Configure products, inspect execution plans and run workspace projects with Matrix. [Chinese documentation](${siteUrl}/zh-cn) is also available.`,
    sections: [
      { title: 'English guides and reference', contentCollection: 'docs_en' },
    ],
  },
  fonts: {
    families: [
      { name: 'Inter', provider: 'none' },
    ],
  },
  hooks: {
    'content:file:beforeParse': function ({ file }) {
      if (file.extension === '.md' && !file.path.endsWith('contributing.md')) {
        file.body = file.body.replace(/(https:\/\/github\.com\/xova-dev\/matrix\/(?:blob|tree)\/)main\//g, `$1v${version}/`)
      }
    },
  },
})
