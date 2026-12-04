// What only a browser can show of the card. Run after "pnpm build":
//
//   pnpm check:browser                  the build in dist/
//   pnpm check:browser <folder>         another build (a copy broken on purpose, to see a check fail)
//   pnpm check:browser --only=film,host some groups
//
// It serves the built site itself and uses it in Chromium the way a visitor does. Each group asks for something
// that went wrong once and that no build step sees: a page that scrolls sideways with a reader's own text
// spacing, a Tab key that restarted the film, a Skip button that came nine seconds late on a slow phone, a
// film line cut off on a small one, addresses that named a host which only redirects, markup HTML does not
// allow (a browser repairs it and says nothing).
//
// Exits with 1 on a finding. BROWSER_PATH names another Chromium (GitHub's runner has the headless shell).
import { createServer } from 'node:http'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium, devices } = require('playwright')

const args = process.argv.slice(2)
const only = args.filter((arg) => arg.startsWith('--only=')).flatMap((arg) => arg.slice(7).split(','))
const dist = resolve(args.find((arg) => !arg.startsWith('--')) ?? fileURLToPath(new URL('../dist/', import.meta.url)))
if (!existsSync(join(dist, 'index.html'))) {
  console.error(`no built site in ${dist}: run "pnpm build" first`)
  process.exit(1)
}

/* ---------------------------------------------------------------- the site, served as GitHub Pages serves it */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.vcf': 'text/vcard' }
const server = createServer((request, response) => {
  let file = join(dist, decodeURIComponent(request.url.split('?')[0]))
  if (!file.startsWith(dist + sep) && file !== dist) return void response.writeHead(403).end()
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file)) return void response.writeHead(404, { 'content-type': TYPES['.html'] }).end(readFileSync(join(dist, '404.html')))
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
})
await new Promise((listening) => server.listen(0, '127.0.0.1', listening))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {})

/* ---------------------------------------------------------------- helpers */
const findings = []
async function check(name, run) {
  if (only.length && !only.includes(name)) return
  const lines = []
  let summary = ''
  try {
    summary = (await run(lines)) ?? ''
  } catch (error) {
    lines.push(`the check itself failed: ${String(error?.message ?? error).split('\n')[0]}`)
  }
  for (const line of lines) findings.push(`${name}: ${line}`)
  console.log(lines.length ? `FAIL  ${name}: ${lines.length} finding(s)` : `ok    ${name}: ${summary}`)
}
const wait = (ms) => new Promise((later) => setTimeout(later, ms))
/** asks again until the answer is good or `ms` have passed; gives the last answer */
async function until(ask, good, ms = 3000) {
  let answer = await ask()
  for (const end = Date.now() + ms; !good(answer) && Date.now() < end; ) {
    await wait(100)
    answer = await ask()
  }
  return answer
}
const PAGES = ['/', '/en/', '/impressum/', '/datenschutz/']
const UNKNOWN = '/an-address-that-is-not-there/'
/** the spacing WCAG 1.4.12 names: a page must hold with it */
const SPACING = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }'
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const state = (page) => page.evaluate(() => ({ film: document.documentElement.className, focus: document.activeElement?.id || document.activeElement?.tagName, endLive: !document.getElementById('end')?.inert }))

/* ---------------------------------------------------------------- pages: no error, nothing out of the window */
await check('pages', async (lines) => {
  // Phones, a tablet, a laptop, a wide screen; and 640 by 400: a laptop's window zoomed to 200 % (WCAG 1.4.4).
  // Zoom is what enlarges this site's type: every size on it is set in px, which a browser's larger default
  // type does not move. (An earlier version of this check set `font-size: 200%` on the page and enlarged nothing.)
  const screens = [[320, 700], [390, 700], [640, 400], [768, 900], [1280, 900], [1920, 900]]
  for (const [width, height] of screens) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error).slice(0, 140)))
    page.on('console', (message) => message.type() === 'error' && !/status of 404/.test(message.text()) && errors.push(message.text().slice(0, 140)))
    page.on('requestfailed', (request) => errors.push(`not loaded: ${request.url()}`))
    page.on('response', (response) => response.status() >= 400 && !response.url().endsWith(UNKNOWN) && errors.push(`${response.status()} ${response.url()}`))
    for (const url of [...PAGES, UNKNOWN]) {
      await page.goto(base + url, { waitUntil: 'load' })
      await wait(300)
      const over = await sideways(page)
      if (over > 0) lines.push(`${url} at ${width} px scrolls sideways by ${over} px`)
      // a reader's own spacing, added to the open page (a bookmarklet) ...
      await page.addStyleTag({ content: SPACING })
      await wait(250)
      const spaced = await sideways(page)
      if (spaced > 0) lines.push(`${url} at ${width} px, a reader's text spacing added to the open page: scrolls sideways by ${spaced} px`)
    }
    for (const error of new Set(errors)) lines.push(`at ${width} px: ${error}`)
    await context.close()
    // ... and the spacing there before the page is laid out (a user style)
    const styled = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })
    await styled.addInitScript((css) => {
      addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: css })))
    }, SPACING)
    const own = await styled.newPage()
    for (const url of PAGES) {
      await own.goto(base + url, { waitUntil: 'load' })
      await wait(400)
      const over = await sideways(own)
      if (over > 0) lines.push(`${url} at ${width} px, laid out with a reader's text spacing: scrolls sideways by ${over} px`)
      if (width <= 390 && (url === '/' || url === '/en/')) {
        // beside the replay button the status line takes a second line; it never runs under the button
        const under = await own.evaluate(() => {
          const button = document.getElementById('rp').getBoundingClientRect()
          return [...document.getElementById('st').children].filter((part) => part.getClientRects().length && part.getBoundingClientRect().width > 0 && part.getBoundingClientRect().right > button.left + 0.5 && part.getBoundingClientRect().bottom > button.top && part.getBoundingClientRect().top < button.bottom).length
        })
        if (under) lines.push(`${url} at ${width} px, laid out with a reader's text spacing: ${under} part(s) of the status line stand under the replay button`)
      }
    }
    await styled.close()
  }
  return `${PAGES.length + 1} pages on ${screens.length} screens, a laptop's window zoomed to 200 % among them: no error, no sideways scroll, also with a reader's text spacing`
})

/* ---------------------------------------------------------------- axe */
await check('axe', async (lines) => {
  const axe = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    for (const url of [...PAGES, UNKNOWN]) {
      await page.goto(base + url, { waitUntil: 'load' })
      await wait(300)
      await page.evaluate(axe)
      const result = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] }))
      for (const violation of result.violations) lines.push(`${url} at ${width} px: ${violation.id} (${violation.nodes.length}): ${violation.nodes[0].target.join(' ')}`)
    }
    await context.close()
  }
  return 'axe finds nothing on the end screens, the legal pages and the 404 page, on a phone and on a laptop'
})

/* ---------------------------------------------------------------- the keyboard on the pages that stand still */
await check('keys', async (lines) => {
  let stops = 0
  // on a laptop, and in its window zoomed to 200 %, where a stop has to be scrolled into view
  for (const [url, viewport] of PAGES.flatMap((url) => [{ width: 1280, height: 800 }, { width: 640, height: 400 }].map((viewport) => [url, viewport]))) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
    await page.goto(base + url, { waitUntil: 'load' })
    await wait(400)
    let first = null
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab')
      const at = await page.evaluate(() => {
        const el = document.activeElement
        if (!el || el === document.body) return null
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        // (Within a pixel: the browser scrolls a stop into view flush with the window's edge, by whole pixels, and
        // the stop stands on a fraction of one. With the fonts of GitHub's runner the footer's links ended 0.08 px
        // below the edge of a window 800 px high, and that was three findings.)
        return { name: `${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 24)}"`, inside: box.top >= -1 && box.bottom <= innerHeight + 1 && box.left >= -1 && box.right <= innerWidth + 1, ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 }
      })
      if (!at || at.name === first) break
      first ??= at.name
      stops++
      if (!at.inside) lines.push(`${url} at ${viewport.width} px: ${at.name} takes the focus outside the window`)
      if (!at.ring) lines.push(`${url} at ${viewport.width} px: ${at.name} shows no ring with the focus on it`)
    }
    await page.close()
  }
  if (stops < 40) lines.push(`only ${stops} stops of the Tab key on ${PAGES.length} pages in two windows`)
  return `${stops} stops of the Tab key on ${PAGES.length} pages, on a laptop and zoomed to 200 %, each inside the window and with a ring`
})

/* ---------------------------------------------------------------- the film: keys, Skip, replay, coming back */
await check('film', async (lines) => {
  const viewport = { width: 1280, height: 800 }
  // Tab is no "any key": it reaches Skip, which is shown with the focus on it even where the film hides it
  const page = await browser.newPage({ viewport })
  await page.goto(base + '/', { waitUntil: 'load' })
  await wait(500)
  await page.keyboard.press('Tab')
  await wait(120)
  const tabbed = await state(page)
  const shown = await page.evaluate(() => Number(getComputedStyle(document.getElementById('skip')).opacity))
  if (tabbed.film !== 'run' || tabbed.focus !== 'skip') lines.push(`half a second into the film, Tab leaves the film "${tabbed.film}" and the focus on "${tabbed.focus}" (the film runs on, Skip has the focus)`)
  else if (shown < 0.99) lines.push(`half a second into the film Skip has the keyboard's focus and is drawn at ${shown}: an invisible button`)
  // Enter on Skip: the end screen, and the focus on the name (from nowhere the next Tab left the page)
  await page.keyboard.press('Enter')
  await wait(150)
  const skipped = await state(page)
  if (!skipped.endLive || skipped.focus !== 'H1') lines.push(`after Enter on Skip the end screen is ${skipped.endLive ? 'live' : 'not live'} and the focus is on "${skipped.focus}" (the name)`)
  await page.keyboard.press('Tab')
  const next = await state(page)
  if (next.focus !== 'rp') lines.push(`from the name the next Tab leads to "${next.focus}", not to the replay button`)
  // The replay button, pressed while the film still fades into the end screen (the keys meant for Skip landed
  // there): nothing starts over. Pressed in the page, in the moment it is asked whether the fade still runs:
  // a slow machine that comes after the fade has not asked the question, and says so.
  const pressed = await page.evaluate(() => {
    const fading = document.documentElement.className === 'run' && !document.getElementById('end').inert
    if (fading) document.getElementById('rp').click()
    return fading
  })
  await wait(1400)
  const settled = await state(page)
  if (!pressed) lines.push('the replay button could not be pressed while the film fades into the end screen: the fade was over (a slow machine?)')
  else if (settled.film !== 'fin') lines.push(`the replay button pressed while the end screen comes leaves the film "${settled.film}": it started again`)
  await page.keyboard.press('Enter')
  const again = await until(() => state(page), (now) => now.film === 'run', 1500)
  if (again.film !== 'run') lines.push(`on the end screen, Enter on the replay button leaves the film "${again.film}"`)
  // any other key skips
  await wait(2000)
  await page.keyboard.press('Space')
  const spaced = await until(() => state(page), (now) => now.film === 'fin', 2500)
  if (spaced.film !== 'fin') lines.push(`Space in the film leaves it "${spaced.film}"`)
  await page.close()

  // a page the browser kept whole and shows again mid-film: the end screen, not the film going on
  const kept = await browser.newPage({ viewport })
  await kept.goto(base + '/', { waitUntil: 'load' })
  await wait(2500)
  await kept.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  const restored = await until(() => state(kept), (now) => now.film === 'fin', 2500)
  if (restored.film !== 'fin') lines.push(`a kept page shown again mid-film leaves the film "${restored.film}"`)
  // coming back with the Back button: the end screen at once; a reload plays the film
  await kept.goto(base + '/', { waitUntil: 'load' })
  await wait(800)
  await kept.goto(base + '/impressum/', { waitUntil: 'load' })
  await kept.goBack({ waitUntil: 'load' })
  await wait(400)
  const back = await state(kept)
  if (back.film !== 'fin') lines.push(`back from the Impressum the film is "${back.film}": it plays again`)
  await kept.reload({ waitUntil: 'load' })
  await wait(400)
  const reloaded = await state(kept)
  if (reloaded.film !== 'run') lines.push(`after a reload the film is "${reloaded.film}": it does not play`)
  await kept.close()

  // Skip comes by the clock on the wall, also on a slow phone, and holds on the film's white wall
  const phone = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined })
  const slow = await phone.newPage()
  const session = await phone.newCDPSession(slow)
  await session.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  const started = Date.now()
  await slow.goto(base + '/', { waitUntil: 'commit' })
  // (a page that has no button yet shows none: the body's own opacity, 1, once answered for it)
  const seen = await until(() => slow.evaluate(() => (document.getElementById('skip') ? Number(getComputedStyle(document.getElementById('skip')).opacity) : 0)).catch(() => 0), (opacity) => opacity > 0.9, 8000)
  const after = Date.now() - started
  if (seen <= 0.9) lines.push(`on a slow phone Skip is not shown ${Math.round(after / 100) / 10} s in`)
  else if (after > 4500) lines.push(`on a slow phone Skip comes after ${Math.round(after / 100) / 10} s`)
  const button = await slow.evaluate(() => {
    const skip = document.getElementById('skip')
    const [r, g, b, a = 1] = getComputedStyle(skip).backgroundColor.match(/[\d.]+/g).map(Number)
    const reach = getComputedStyle(skip, '::after')
    return { ground: a, ink: getComputedStyle(skip).color, high: skip.getBoundingClientRect().height - parseFloat(reach.top) - parseFloat(reach.bottom) }
  })
  if (button.ground < 0.85 || button.ink !== 'rgb(255, 255, 255)') lines.push(`Skip is ${button.ink} on a ground of ${button.ground}: on the film's white wall it does not stand out`)
  if (!(button.high >= 44)) lines.push(`a finger gets ${button.high} px of Skip`)
  await phone.close()
  return 'Tab reaches Skip, Enter there ends the film with the focus on the name, replay acts from the end screen only, any other key skips; Back and a kept page show the end screen; Skip comes on time on a slow phone'
})

/* ---------------------------------------------------------------- small phones, while the film runs */
await check('phone', async (lines) => {
  const screens = [[320, 568], [360, 640], [390, 844]]
  await Promise.all(
    screens.flatMap(([width, height]) =>
      ['/', '/en/'].map(async (url) => {
        const page = await browser.newPage({ viewport: { width, height } })
        await page.goto(base + url, { waitUntil: 'load' })
        let widest = -Infinity
        let line = ''
        let deploy = null
        // (what the film paints, in the seconds before its deploy, into the strip just left of the language
        // switch: its last page has a footer link of its own, "Cookies", which ran into "DE" on a 320 px phone)
        const strip = []
        // by the clock, not by a number of looks: the film is 46 s long and may hold up to 7 s before it starts
        for (const end = Date.now() + 65_000; Date.now() < end && !deploy; ) {
          await wait(100)
          const now = await page.evaluate(() => {
            // a line of the film counts while it stands in its box (it slides in from below)
            const lines = [...document.querySelectorAll('#bt1, #bt2')]
              .filter((span) => span.textContent.trim())
              .map((span) => ({ box: span.getBoundingClientRect(), frame: span.parentElement.getBoundingClientRect(), text: span.textContent.trim() }))
              .filter(({ box, frame }) => box.top < frame.bottom - 4 && box.bottom > frame.top + 4)
              .map(({ box, text }) => ({ over: Math.round(box.right - innerWidth), text }))
            const status = document.getElementById('st')
            const deploying = document.documentElement.classList.contains('dp') && Number(getComputedStyle(status).opacity) > 0.9
            const parts = [...status.children].filter((part) => part.getClientRects().length)
            // the canvas's own pixels, 7 px wide, as high as the footer's links, ending 2 px before the switch
            const canvas = document.getElementById('cv')
            const [switcher, link] = [document.querySelector('.ft nav'), document.querySelector('.ft a')].map((el) => el?.getBoundingClientRect())
            let ink = null
            if (canvas?.width && switcher && link) {
              const scale = canvas.width / innerWidth
              const pixels = canvas.getContext('2d').getImageData(Math.round((switcher.left - 9) * scale), Math.round(link.top * scale), Math.round(7 * scale), Math.round(link.height * scale)).data
              ink = 0
              for (let i = 0; i < pixels.length; i += 4) if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 180) ink++
            }
            return { lines, ink, deploy: deploying ? new Set(parts.map((part) => Math.round(part.getBoundingClientRect().top + part.getBoundingClientRect().height / 2))).size : null }
          })
          for (const one of now.lines) if (one.over > widest) [widest, line] = [one.over, one.text]
          strip.push([Date.now(), now.ink])
          deploy = now.deploy
        }
        // From five and a half seconds to one second before the deploy the film shows its last page, standing
        // still. Earlier something passes through that strip: the wall of pages fills the whole window, and
        // about seven seconds before the deploy the page change crosses it for a moment. A label that stands
        // there is seen in look after look; three are asked for.
        const before = strip.filter(([at]) => at >= Date.now() - 5500 && at <= Date.now() - 1000)
        if (deploy !== null && !before.some(([, ink]) => ink !== null)) lines.push(`${url} at ${width} px: the film's canvas could not be read beside the language switch`)
        else if (before.filter(([, ink]) => ink > 0).length >= 3) lines.push(`${url} at ${width} px: before its deploy the film paints into the strip beside the language switch (its own footer link runs into "DE")`)
        if (widest === -Infinity) lines.push(`${url} at ${width} px: none of the film's lines was seen`)
        else if (widest > 0) lines.push(`${url} at ${width} px: the film's line "${line}" runs ${widest} px out of the window`)
        if (deploy === null) lines.push(`${url} at ${width} px: the film's deploy was not seen`)
        else if (deploy !== 1) lines.push(`${url} at ${width} px: in the film's deploy the status line stands in ${deploy} rows`)
        await page.close()
      }),
    ),
  )
  return `the film's lines stay inside a phone from ${screens[0][0]} px, in both languages, its status line on one row, and its last page's footer clear of the language switch`
})

/* ---------------------------------------------------------------- the end screen's footer and the legal pages */
await check('legal', async (lines) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  // the footer's links: their boxes where their text is (the film draws them from their boxes), a finger's reach around
  for (const url of ['/?end=1', '/en/?end=1']) {
    await page.goto(base + url, { waitUntil: 'load' })
    await wait(700)
    const links = await page.evaluate(() =>
      [...document.querySelectorAll('.ft a')].map((link) => {
        const box = link.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(link)
        const middle = box.left + box.width / 2
        return { name: link.textContent.trim(), off: Math.round((box.left - range.getBoundingClientRect().left) * 10) / 10, above: document.elementFromPoint(middle, box.top - 10) === link, below: document.elementFromPoint(middle, box.bottom + 10) === link }
      }),
    )
    if (links.length < 4) lines.push(`${url}: the footer has ${links.length} links`)
    for (const link of links) {
      if (Math.abs(link.off) > 0.5) lines.push(`${url}: the box of "${link.name}" starts ${link.off} px from its text: the film draws the word that far off`)
      if (!link.above || !link.below) lines.push(`${url}: a finger 10 px ${link.above ? 'below' : 'above'} "${link.name}" misses it`)
    }
  }
  // from the English page: the legal pages lead back to it, and say so to each other
  await page.click('a[href="/impressum/"]')
  await page.waitForLoadState('load')
  const first = await page.evaluate(() => ({ back: document.querySelector('a.back')?.getAttribute('href'), next: document.querySelector('.footer-links a[href^="/datenschutz/"]')?.getAttribute('href') }))
  if (first.back !== '/en/?end=1' || first.next !== '/datenschutz/#en') lines.push(`the Impressum, come to from /en/, leads back to ${first.back} and on to ${first.next}`)
  await page.click('.footer-links a[href^="/datenschutz/"]')
  await page.waitForLoadState('load')
  const second = await page.evaluate(() => document.querySelector('a.back')?.getAttribute('href'))
  if (second !== '/en/?end=1') lines.push(`the Datenschutz page, come to from that Impressum, leads back to ${second}`)
  await page.click('a.back')
  await page.waitForLoadState('load')
  await wait(400)
  const home = await page.evaluate(() => ({ lang: document.documentElement.lang, film: document.documentElement.className }))
  if (home.lang !== 'en' || home.film !== 'fin') lines.push(`back from the legal pages the page is "${home.lang}" and the film "${home.film}"`)
  // from the German page nothing changes
  await page.goto(base + '/?end=1', { waitUntil: 'load' })
  await wait(500)
  await page.click('a[href="/impressum/"]')
  await page.waitForLoadState('load')
  const german = await page.evaluate(() => document.querySelector('a.back')?.getAttribute('href'))
  if (german !== '/?end=1') lines.push(`the Impressum, come to from /, leads back to ${german}`)
  // the legal pages' own links: none reaches across another
  for (const url of ['/impressum/', '/datenschutz/']) {
    await page.goto(base + url, { waitUntil: 'load' })
    const crossing = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('a.back, .site-footer a')].map((link) => link.getBoundingClientRect())
      let n = 0
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (boxes[i].left < boxes[j].right - 0.5 && boxes[j].left < boxes[i].right - 0.5 && boxes[i].top < boxes[j].bottom - 0.5 && boxes[j].top < boxes[i].bottom - 0.5) n++
      return { n, low: boxes.filter((box) => box.height < 24).length }
    })
    if (crossing.n) lines.push(`${url}: ${crossing.n} pair(s) of links reach across each other`)
    if (crossing.low) lines.push(`${url}: ${crossing.low} link(s) are lower than 24 px`)
  }
  // the 404 page: German with one English line that says so, and no address of its own
  await page.goto(base + UNKNOWN, { waitUntil: 'load' })
  const lost = await page.evaluate(() => ({ canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null, english: document.querySelector('[lang="en"]')?.textContent.trim() ?? null }))
  if (lost.canonical) lines.push(`the 404 page gives ${lost.canonical} as its address`)
  if (!lost.english) lines.push('the 404 page marks no line as English')
  await page.close()

  // without JavaScript the end screen is all there is
  const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  const still = await plain.newPage()
  for (const url of ['/', '/en/']) {
    await still.goto(base + url, { waitUntil: 'load' })
    const seen = await still.evaluate(() => {
      // seen: laid out, not hidden and not transparent (a box alone is also what an invisible element has)
      const shown = (el) => !!el?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true })
      return { name: shown(document.querySelector('#who h1')), links: [...document.querySelectorAll('.ln a')].filter(shown).length }
    })
    if (!seen.name || seen.links < 3) lines.push(`${url} without JavaScript shows ${seen.name ? 'the name' : 'no name'} and ${seen.links} of the three links`)
  }
  await plain.close()
  return 'the footer links stand where the film draws them and take a finger; the legal pages lead back to the language a visitor came from; the 404 page; no JavaScript'
})

/* ---------------------------------------------------------------- one host in every address the site gives */
await check('host', async (lines) => {
  const text = (file) => readFileSync(join(dist, file), 'utf8')
  const host = text('CNAME').trim()
  const own = `https://${host}/`
  for (const [file, path] of [['index.html', ''], ['en/index.html', 'en/'], ['impressum/index.html', 'impressum/'], ['datenschutz/index.html', 'datenschutz/']]) {
    const html = text(file)
    const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1]
    if (canonical !== own + path) lines.push(`${file}: the canonical address is ${canonical}, the page is served at ${own}${path}`)
    for (const [, address] of html.matchAll(/(?:hreflang="[^"]*" href|property="og:(?:url|image)" content)="([^"]*)"/g)) if (!address.startsWith(own)) lines.push(`${file}: ${address} is not at ${host}`)
  }
  if (/<link rel="canonical"/.test(text('404.html'))) lines.push('404.html gives a canonical address')
  // the preview image a page names: there, in the page's language, at the size the page says (a PNG's header)
  for (const [file, image] of [['index.html', 'og-image.png'], ['en/index.html', 'og-image-en.png']]) {
    const html = text(file)
    const named = html.match(/property="og:image" content="([^"]*)"/)?.[1]
    const says = ['width', 'height'].map((side) => Number(html.match(new RegExp(`property="og:image:${side}" content="(\\d+)"`))?.[1]))
    if (named !== own + image) lines.push(`${file}: the preview image is ${named}, the end screen in its language is ${image}`)
    else if (!existsSync(join(dist, image))) lines.push(`${file}: the preview image ${image} is not in the build`)
    else {
      const png = readFileSync(join(dist, image))
      const size = [png.readUInt32BE(16), png.readUInt32BE(20)]
      if (size[0] !== says[0] || size[1] !== says[1]) lines.push(`${file}: the preview image is ${size.join(' by ')} px, the page says ${says.join(' by ')}`)
    }
    if (html.match(/name="twitter:image" content="([^"]*)"/)?.[1] !== named) lines.push(`${file}: twitter:image and og:image name two images`)
  }
  for (const [, address] of text('sitemap-0.xml').matchAll(/<loc>([^<]*)<\/loc>/g)) if (!address.startsWith(own)) lines.push(`the sitemap lists ${address}, not at ${host}`)
  // every other absolute address of the site's own name, in the files a machine reads
  for (const file of ['robots.txt', 'llms.txt', 'benjamin.json', 'benjamin.vcf', 'sitemap-index.xml']) {
    for (const [address] of text(file).matchAll(/https:\/\/(?:www\.)?eckstein\.io[^\s"<]*/g)) if (!address.startsWith(own)) lines.push(`${file}: ${address} is not at ${host}`)
  }
  // RFC 6350: a vCard's lines end with CR LF
  const card = text('benjamin.vcf')
  if (/[^\r]\n/.test(card) || !card.includes('\r\n')) lines.push('benjamin.vcf: its lines do not end with CR LF')
  return `every address the site gives of itself is at ${host}; each language's preview image is there at the size its page says; the vCard's lines end as its format asks`
})

/* ---------------------------------------------------------------- html: every page is HTML as HTML allows it */
// The footer's language switch, a <nav>, stood inside a <span> for as long as the end screen exists: a browser
// takes it, axe says nothing, and it is not HTML. A validator reads every built page: which element may stand
// in which, which attribute an element takes, no id twice, and what a screen reader needs of the markup.
await check('html', async (lines) => {
  const { HtmlValidate, StaticConfigLoader } = require('html-validate')
  const validator = new HtmlValidate(new StaticConfigLoader({ root: true, extends: ['html-validate:standard', 'html-validate:a11y'] }))
  const walk = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]))
  const built = walk(dist).filter((file) => file.endsWith('.html'))
  for (const file of built) {
    // (without its comments: one can switch a rule off for the line after it, and says nothing to a visitor)
    const report = await validator.validateString(readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, ''), file)
    for (const result of report.results) for (const message of result.messages) lines.push(`${file.slice(dist.length + 1)}: ${message.message} (${message.ruleId}) at ${message.selector ?? `line ${message.line}`}`)
  }
  if (built.length < 5) lines.push(`only ${built.length} pages were found to read`)
  // And the styles in them: no media query that only the newest browsers read. The source says
  // "max-width: 640px"; the build, left to its default, wrote "width<=640px", which Safari reads from 16.4 on:
  // an iPhone on iOS 15 got the wide layout and the film's desktop sizes. astro.config.mjs names the browsers.
  const unread = (query) => {
    for (const one of query.split(',').map((part) => part.trim().toLowerCase())) {
      if (/\(\s*[\w-]+\s*(?:[<>]=?|=)|(?:[<>]=?|=)\s*[\w-]+\s*\)/.test(one)) return 'a range is read by Safari from 16.4 on'
      // (a media type in front may be negated, alone or with conditions after it: "not print", "not all and (…)")
      const rest = one.replace(/^(?:not|only)\s+[a-z-]+(?:\s+and\s+|$)/, '')
      if (/(^|[\s(])not[\s(]/.test(rest)) return 'a "not" inside the condition is read by Safari from 16.4 on'
      if (/\)\s*or\s*\(|\(\s*\(/.test(rest)) return 'an "or", or a condition in brackets of its own, is read by Safari from 16.4 on'
    }
    return null
  }
  let queries = 0
  for (const file of built) {
    const said = new Set()
    for (const [, css] of readFileSync(file, 'utf8').matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
      for (const [, query] of css.matchAll(/@media\s*([^{;]+)\{/gi)) {
        queries++
        const why = unread(query.trim())
        if (why && !said.has(query)) said.add(query) && lines.push(`${file.slice(dist.length + 1)}: @media ${query.trim()}: ${why}`)
      }
    }
  }
  if (!queries) lines.push('no media query was found in any page: the styles are not where this looks')
  return `${built.length} pages are HTML as HTML allows it, and their ${queries} media queries are ones every browser since 2021 reads`
})

await browser.close()
server.close()
if (findings.length) {
  const text = `\n${findings.length} finding(s):\n${findings.map((line) => `  ${line}`).join('\n')}\n`
  process.exitCode = 1
  await new Promise((written) => process.stderr.write(text, written))
} else console.log('\nthe card behaves in a browser as it should')
