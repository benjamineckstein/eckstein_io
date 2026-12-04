// The proof that check-browser.mjs can fail. Run after "pnpm build":
//
//   pnpm check:browser:breaks              every group
//   pnpm check:browser:breaks --only=film  some groups
//
// A check that cannot fail says nothing, and looks exactly like one that passes. This copies the built site,
// breaks the copy in a way a group has to notice (a style or a script put into a page, a line of a file
// changed), runs that group on the copy and asks for the finding. A break that is not noticed is a hole in the
// check. Exits with 1 if there is one. When a check is added to check-browser.mjs, its break is added here.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const only = process.argv.slice(2).filter((arg) => arg.startsWith('--only=')).flatMap((arg) => arg.slice(7).split(','))
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const check = fileURLToPath(new URL('./check-browser.mjs', import.meta.url))

const fileOf = (site, page) => join(site, page, page.endsWith('/') ? 'index.html' : '')
const edit = (site, page, change) => {
  const before = readFileSync(fileOf(site, page), 'utf8')
  const after = change(before)
  if (after === before) throw new Error(`${page}: the break changed nothing`)
  writeFileSync(fileOf(site, page), after)
}
/** first thing in the head: runs before the film's script */
const first = (site, page, html) => edit(site, page, (text) => text.replace(/<head[^>]*>/, (head) => head + html))
/** last thing in the head: a style here wins over the page's own, with !important */
const head = (site, page, html) => edit(site, page, (text) => text.replace('</head>', `${html}</head>`))
/** at the end of the page */
const foot = (site, page, html) => edit(site, page, (text) => text.replace('</body>', `${html}</body>`))

/* Each run is one copy of the site with one or more breaks and one run of a group. Breaks share a copy where
   they do not get in each other's way. `expect` is what the group has to say. */
const runs = [
  {
    group: 'pages',
    breaks: [
      { what: 'long words on a legal page that do not break', apply: (site) => head(site, '/datenschutz/', '<style>.legal { overflow-wrap: normal !important; }</style>'), expect: /\/datenschutz\/ at 320 px, .*text spacing.*scrolls sideways/ },
      { what: 'a script that throws', apply: (site) => foot(site, '/impressum/', '<script>throw new Error("broken on purpose")</script>'), expect: /broken on purpose/ },
      { what: 'a headline that does not give way', apply: (site) => head(site, '/en/', '<style>html { --bS: 96px !important; }</style>'), expect: /\/en\/ at 320 px scrolls sideways/ },
      { what: 'an end screen wider than a window zoomed to 200 %', apply: (site) => head(site, '/impressum/', '<style>@media (min-width: 600px) and (max-width: 700px) { .legal { min-width: 720px; } }</style>'), expect: /\/impressum\/ at 640 px scrolls sideways/ },
      { what: 'a status line that may not wrap beside the button', apply: (site) => head(site, '/', '<style>@media (max-width: 640px) { .st { flex-wrap: nowrap !important; } }</style>'), expect: /\/ at 320 px, laid out with a reader's text spacing: \d+ part\(s\) of the status line stand under the replay button/ },
    ],
  },
  {
    group: 'axe',
    breaks: [{ what: 'an image without a text', apply: (site) => foot(site, '/en/', '<img src="/favicon.svg" width="20" height="20">'), expect: /\/en\/ at \d+ px: image-alt/ }],
  },
  {
    group: 'keys',
    breaks: [
      { what: 'links that show nothing with the focus on them', apply: (site) => head(site, '/impressum/', '<style>:focus-visible { outline: none !important; }</style>'), expect: /\/impressum\/ at \d+ px: .* shows no ring/ },
      { what: 'a link that takes the focus above the window, where no scrolling reaches it', apply: (site) => foot(site, '/datenschutz/', '<a href="/" style="position:fixed;top:-80px;left:1rem">draußen</a>'), expect: /\/datenschutz\/ at \d+ px: a "draußen" takes the focus outside the window/ },
      { what: 'a link that stops three pixels short of the window', apply: (site) => foot(site, '/impressum/', '<a href="/" style="position:fixed;top:-3px;left:1rem;line-height:1">knapp</a>'), expect: /\/impressum\/ at \d+ px: a "knapp" takes the focus outside the window/ },
    ],
  },
  {
    group: 'film',
    breaks: [{ what: 'a Tab that skips the film', apply: (site) => first(site, '/', `<script>addEventListener('keydown', (event) => { if (event.key === 'Tab') document.getElementById('skip').click() }, true)</script>`), expect: /half a second into the film, Tab leaves the film "run" and the focus on "rp"/ }],
  },
  {
    group: 'film',
    breaks: [
      { what: 'Skip, invisible with the focus on it', apply: (site) => head(site, '/', '<style>#skip:focus-visible { opacity: 0 !important; }</style>'), expect: /Skip has the keyboard's focus and is drawn at 0: an invisible button/ },
      { what: 'a Skip button a finger gets 30 px of', apply: (site) => head(site, '/', '<style>#skip::after { inset: 0 !important; }</style>'), expect: /a finger gets 30 px of Skip/ },
    ],
  },
  {
    group: 'film',
    breaks: [
      { what: 'a film that does not know a visitor came back', apply: (site) => first(site, '/', `<script>performance.getEntriesByType = () => []</script>`), expect: /back from the Impressum the film is "run"/ },
      { what: 'a kept page that goes on with the film', apply: (site) => first(site, '/', `<script>addEventListener('pageshow', (event) => event.stopImmediatePropagation(), true)</script>`), expect: /a kept page shown again mid-film leaves the film "run"/ },
    ],
  },
  {
    // (in a run of its own: late, the button is also invisible when the keyboard finds it, which is the break above)
    group: 'film',
    breaks: [{ what: 'a Skip button that comes six seconds late', apply: (site) => head(site, '/', '<style>#skip { transition: opacity 0s 6s; }</style>'), expect: /on a slow phone Skip (comes after|is not shown)/ }],
  },
  {
    group: 'film',
    breaks: [
      {
        what: 'a replay button that acts while the film still fades into the end screen',
        apply: (site) => edit(site, '/', (text) => text.replace("{if(mode==='end')guarded(startTrailer)}", '{guarded(startTrailer)}')),
        expect: /the replay button pressed while the end screen comes leaves the film "run": it started again/,
      },
    ],
  },
  {
    group: 'phone',
    breaks: [
      { what: 'the first film line at 30 px on a small phone', apply: (site) => head(site, '/en/', '<style>.bt { font-size: 30px !important; }</style>'), expect: /\/en\/ at 320 px: the film's line "Everyone can use AI now\." runs \d+ px out of the window/ },
      { what: 'a film whose own footer link runs into the language switch', apply: (site) => edit(site, '/en/', (text) => text.replace('<=f.max-f.sz*.7', '<=1e9')), expect: /\/en\/ at 320 px: before its deploy the film paints into the strip beside the language switch/ },
      { what: 'a status line that wraps in the deploy', apply: (site) => head(site, '/', '<style>html.dp .st { flex-wrap: wrap !important; }</style>'), expect: /\/ at 320 px: in the film's deploy the status line stands in \d rows/ },
    ],
  },
  {
    group: 'legal',
    breaks: [
      { what: 'footer links made a finger high by padding', apply: (site) => head(site, '/', '<style>.ft a { padding: 16px 6px !important; margin: -12px -6px !important; }</style>'), expect: /\/\?end=1: the box of "Impressum" starts -6 px from its text/ },
      { what: 'footer links without a reach', apply: (site) => head(site, '/en/', '<style>.ft a::after { content: none !important; }</style>'), expect: /\/en\/\?end=1: a finger 10 px (above|below) "Impressum" misses it/ },
      { what: 'an Impressum that always leads back to the German page', apply: (site) => foot(site, '/impressum/', `<script>document.querySelector('a.back').setAttribute('href', '/?end=1')</script>`), expect: /the Impressum, come to from \/en\/, leads back to \/\?end=1/ },
      { what: 'legal links whose reach lies across the line above', apply: (site) => head(site, '/datenschutz/', '<style>.site-footer a { padding: 13px 0 !important; margin: -13px 0 !important; }</style>'), expect: /\/datenschutz\/: \d+ pair\(s\) of links reach across each other/ },
      { what: 'an end screen that is there and not seen without JavaScript', apply: (site) => head(site, '/en/', '<noscript><style>#end { visibility: hidden; }</style></noscript>'), expect: /\/en\/ without JavaScript shows no name and 0 of the three links/ },
      { what: 'a 404 page whose English line does not say so', apply: (site) => edit(site, '/404.html', (text) => text.replace(' lang="en">Page not found', '>Page not found')), expect: /the 404 page marks no line as English/ },
    ],
  },
  {
    group: 'html',
    breaks: [
      { what: 'the language switch inside a span again', apply: (site) => edit(site, '/en/', (text) => text.replace(/<div class="r"([^>]*)>([\s\S]*?<\/nav>)<\/div>/, '<span class="r"$1>$2</span>')), expect: /en\/index\.html: <nav> element is not permitted as content under <span> \(element-permitted-content\)/ },
      { what: 'a paragraph that is given a name', apply: (site) => foot(site, '/impressum/', '<p aria-label="Hinweis">Text</p>'), expect: /impressum\/index\.html: .*aria-label.* \(aria-label-misuse\)/ },
      { what: 'a media query written for the newest browsers only', apply: (site) => head(site, '/en/', '<style>@media (width<=640px){.cp{margin-bottom:1px}}</style>'), expect: /en\/index\.html: @media \(width<=640px\): a range is read by Safari from 16\.4 on/ },
      { what: 'a comment that switches the rule off for a block inside a list', apply: (site) => foot(site, '/datenschutz/', '<ul><!-- [html-validate-disable-next element-permitted-content] --><p>kein Eintrag</p></ul>'), expect: /datenschutz\/index\.html: .* \(element-permitted-content\)/ },
    ],
  },
  {
    group: 'html',
    breaks: [{ what: 'a page that was not built', apply: (site) => rmSync(fileOf(site, '/404.html')), expect: /only 4 pages were found to read/ }],
  },
  {
    group: 'host',
    breaks: [
      { what: 'a canonical address at the host that redirects', apply: (site) => edit(site, '/', (text) => text.replace('rel="canonical" href="https://www.', 'rel="canonical" href="https://')), expect: /index\.html: the canonical address is https:\/\/eckstein\.io\// },
      { what: 'a sitemap line in robots.txt at the other host', apply: (site) => edit(site, '/robots.txt', (text) => text.replace('https://www.eckstein.io/', 'https://eckstein.io/')), expect: /robots\.txt: https:\/\/eckstein\.io\/sitemap-index\.xml is not at/ },
      { what: 'an English page that shows the German end screen as its picture', apply: (site) => edit(site, '/en/', (text) => text.replaceAll('/og-image-en.png', '/og-image.png')), expect: /en\/index\.html: the preview image is https:\/\/www\.eckstein\.io\/og-image\.png, the end screen in its language is og-image-en\.png/ },
      { what: 'a vCard with plain line ends', apply: (site) => edit(site, '/benjamin.vcf', (text) => text.replace(/\r\n/g, '\n')), expect: /benjamin\.vcf: its lines do not end with CR LF/ },
    ],
  },
]

let missed = 0
let asked = 0
for (const run of runs) {
  if (only.length && !only.includes(run.group)) continue
  const site = mkdtempSync(join(tmpdir(), 'card-break-'))
  try {
    cpSync(dist, site, { recursive: true })
    for (const one of run.breaks) one.apply(site)
    const result = spawnSync(process.execPath, [check, site, `--only=${run.group}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const said = `${result.stdout ?? ''}${result.stderr ?? ''}`
    for (const one of run.breaks) {
      asked++
      if (one.expect.test(said)) console.log(`noticed      ${run.group}: ${one.what}`)
      else {
        missed++
        console.log(`NOT NOTICED  ${run.group}: ${one.what}\n             expected ${one.expect}\n             the check said: ${said.trim().split('\n').slice(-6).join('\n             ')}`)
      }
    }
  } finally {
    rmSync(site, { recursive: true, force: true })
  }
}
if (missed) {
  console.log(`\n${missed} of ${asked} breaks went unnoticed: the check has a hole`)
  process.exitCode = 1
} else console.log(`\nall ${asked} as they should be: the check notices what it claims to`)
