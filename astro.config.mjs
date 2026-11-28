import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'
import { Features } from 'lightningcss'

export default defineConfig({
  site: 'https://www.eckstein.io',
  trailingSlash: 'always',
  output: 'static',
  build: {
    // Keep the whole page in one request: styles go inline into the HTML.
    inlineStylesheets: 'always',
  },
  vite: {
    build: {
      // The styles are written for browsers as old as these; the build must not rewrite them for newer ones only.
      // Left to its default it turned every `max-width: 640px` into `width<=640px`, which Safari reads from
      // 16.4 on: an iPhone that stops at iOS 15 got the wide layout and the film's desktop sizes.
      cssTarget: ['safari15', 'ios15', 'chrome109', 'firefox115'],
    },
    // (one rewrite it is to leave: a stand-in for light-dark(), which the card does not use. It still wrote the
    // stand-in's two variables beside every color-scheme, four declarations a page that nothing reads)
    css: { lightningcss: { exclude: Features.LightDark } },
  },
  integrations: [
    sitemap({
      filter: (page) => !page.includes('/404'),
    }),
  ],
})
