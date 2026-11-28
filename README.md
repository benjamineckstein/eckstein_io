# eckstein.io

Personal site of Benjamin Eckstein, freelance agentic engineer near Berlin: a 46-second film
over a real HTML end screen that holds three links. German at `/`, English at `/en/`, plus
Impressum and Datenschutz. Built with Astro, static output, deployed to GitHub Pages.

The film plays on every visit. Any tap, click, scroll or key press skips to the end screen (the
Tab key does not: it reaches the "Skip" button, which comes two seconds in by the clock on the
wall), and a button there plays it again. Reduced motion, `?end=1` and coming back with the
browser's Back button (a page loaded again, or one the browser kept and shows again mid-film)
go straight to the end screen (the DE / EN switch and the legal pages'
back links use `?end=1`, so they never replay the film; a visitor who came to a legal page from
the English page goes back to the English one).
Without JavaScript the end screen is all there is. It is rendered from `src/lib/copy.ts`; the
film is a canvas drawn over it that reads its copy and positions from the page itself.

There is no framework on the client, no tracking, no cookies, no storage and no external
request of any kind at runtime. Epilogue and Fragment Mono are self-hosted under the OFL
(`public/fonts`). A machine layer (`/llms.txt`, `/benjamin.json`, `/benjamin.vcf`, JSON-LD)
serves visiting agents.

## Status

Live at https://www.eckstein.io on GitHub Pages. The Pages custom domain is `www.eckstein.io`;
the apex 301s to it and HTTPS is enforced. Every push to `main` deploys automatically via
GitHub Actions, with a page-weight gate in the pipeline. The external link check runs on
demand via workflow dispatch, there are no scheduled jobs.

## Checks

`pnpm build && pnpm check:browser` uses the built site in Chromium the way a visitor does
(`scripts/check-browser.mjs`, about two minutes): no page scrolls sideways, also with a
reader's own text spacing and in a window zoomed to 200 % (zoom is what enlarges the type here:
every size is set in px, which a browser's larger default type does not move); axe; every stop of the Tab key; the film's keys, its
Skip button on a slow phone, replay, the Back button; the film's lines and status on a small
phone; the footer's links and the legal pages' way back; no JavaScript; one host in every
address the site gives of itself; every page HTML as HTML allows it (html-validate: a browser
repairs what is not, and says nothing) and no media query that only the newest browsers read
(the build is told the oldest ones the styles are for, `cssTarget` in `astro.config.mjs`:
left to its default it wrote `width<=640px` for `max-width: 640px`, which Safari reads from
16.4 on). `pnpm check:browser:breaks` is the proof that it can fail:
copies of the build, each broken on purpose, and the finding each has to cause. Both run on
GitHub beside the deploy ("Check in a browser"), never in it. They need Playwright's Chromium
once: `pnpm exec playwright install chromium`.

## Weight budget

A page view is the HTML document (styles and the film script inlined), two woff2 fonts and the
favicon.

- Target: under 105 kB total transfer (what actually goes over the wire; GitHub Pages serves
  text assets compressed, woff2 already is).
- Hard CI gate: 180 kB raw, enforced by `scripts/bundle-gate.mjs` on every deploy.
- Measured: about 161.3 kB raw and 94.2 kB transfer per page. The HTML is 111.5 kB raw,
  44.4 kB gzipped; the two fonts are 49.6 kB.

Run `pnpm build && pnpm bundle-gate` to see the current numbers.

## Development

```
pnpm install
pnpm dev                    # local dev server
pnpm build                  # static build into dist/
pnpm bundle-gate            # after a build: page weight against the budget
node scripts/gen-og.mjs     # after a build: regenerate public/og-image.png and og-image-en.png ("en" or "de" for one)
bash scripts/linkcheck.sh   # after a build: curl every external link
```

The film's source is `src/film/*.js`, seven parts that `src/components/Film.astro` joins into
one inline script. `pnpm dev` and `FILM_DEV=1 pnpm build` switch on the review hooks
(`?t=<seconds>` seeks, `?perf=1`, `window.__m`). The plain build that CI runs still ships their
code, inert behind `const DEV=false`. The build fails if the joined script does not parse.

`scripts/gen-og.mjs` is a one-off generator, not part of the build; the PNGs are committed, one
per language (`og-image.png`, `og-image-en.png`: each page names the end screen in its own
language as its preview). It serves `dist/` locally and screenshots the end screen at 1200x630
as a reduced-motion visitor sees it, in headless Chrome (macOS default path; `CHROME` names
another browser, `CHROME_ARGS` what it needs) over DevTools, with Node 22 or newer.
The viewport is set through DevTools, not `--window-size`: in headless Chrome a 1200x630
window gives a 1200x543 page, and the film lays itself out for the page it measures.

The footer of the legal pages and the 404 page shows the short hash of the commit the build
was made from (`git rev-parse`, executed at build time in `src/lib/site.ts`, falls back to
"dev").

## Future ideas

- Reserved subdomains: `cv.eckstein.io` for a machine-readable CV, `talks.eckstein.io` for
  slides and recordings.
