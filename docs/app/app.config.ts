export default defineAppConfig({
  ui: {
    colors: { primary: 'indigo' },
  },
  header: {
    logo: {
      light: '/xova-matrix.svg',
      dark: '/xova-matrix.svg',
      display: 'wordmark',
      wordmark: { light: '/xova-matrix-wordmark.svg', dark: '/xova-matrix-wordmark.svg' },
      alt: 'Xova Matrix',
      favicon: '/xova-matrix.svg',
    },
  },
  github: { url: 'https://github.com/xova-dev/matrix', branch: 'main', rootDir: 'docs' },
})
