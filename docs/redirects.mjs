// VitePress served English without a locale and used zh-CN for Chinese.
export const redirects = {}
for (const [section, pages] of Object.entries({
  start: ['getting-started', 'concepts'],
  guides: [
    'environments',
    'execution',
    'integrations',
    'troubleshooting',
  ],
  reference: ['cli', 'configuration', 'plugins'],
  project: ['changelog', 'contributing'],
})) {
  for (const page of pages) {
    const legacy = ['guides', 'reference'].includes(section)
      ? `${section}/${page}`
      : page
    for (const [prefix, locale] of [
      ['', 'en'],
      ['/zh-cn', 'zh-cn'],
    ]) {
      const oldPath = `${prefix}/${legacy}`
      const to = `/${locale}/${section}/${page}`
      for (const from of [oldPath, `${oldPath}.html`]) {
        if (from !== to) {
          redirects[from] = {
            prerender: false,
            redirect: { to, statusCode: 301 },
          }
        }
      }
    }
  }
}
