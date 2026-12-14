#!/usr/bin/env node
'use strict';
// Regenerate the four 1200×630 cards when npm test reports a change to the template, words or logo.
// PLAYWRIGHT_PATH=/path/to/playwright-core node tools/make-og.cjs
// Commit site/og/*.png with tools/og-cards.json. The build copies the images unchanged.
// Original rendering used macOS 27.0.1, Chrome 158 and playwright-core 1.61.0 on 2026-12-03.
// Other systems can substitute fonts. Install Chromium with node <playwright-core>/cli.js install --no-shell chromium.
const crypto = require('node:crypto'),
  fs = require('node:fs'),
  path = require('node:path'),
  T = require('./i18n'),
  I = require('../lib/i18n');
const { launchBrowser } = require('../tests/browser-matrix.cjs'),
  { OG_SIZE, ogImage } = require('./build-pages'),
  { escapeHTML } = require('./html');
const ROOT = path.join(__dirname, '..'),
  RECORD = path.join(__dirname, 'og-cards.json');
const FONTS = {
  'zh-Hans': '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif',
  ja: '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", sans-serif',
  en: '-apple-system, "Helvetica Neue", Arial, sans-serif',
  ko: '"Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif',
};
function words(catalogs, locale) {
  const messages = T.flatten(catalogs, locale);
  return { name: messages['common.brand'].replace(/^CheerBook\s*/, ''), tagline: messages['pages.og.tagline'] };
}
function card(locale, { name, tagline }, logo) {
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><style>
html, body { margin: 0; width: ${OG_SIZE.width}px; height: ${OG_SIZE.height}px; }
body { box-sizing: border-box; display: grid; grid-template-columns: 220px 1fr; align-items: center; gap: 64px; padding: 0 96px;
  background: radial-gradient(120% 140% at 100% 0%, #3A1F33 0%, #1C1B22 55%); color: #F5F5F7; font-family: ${FONTS[locale]}; }
.logo svg { width: 220px; height: 220px; display: block; }
h1 { margin: 0; font-size: 92px; line-height: 1; letter-spacing: -0.02em; font-weight: 700; }
h1 span { display: block; margin-top: 18px; font-size: 52px; letter-spacing: 0; color: #FF8FA3; }
p { margin: 40px 0 0; font-size: 38px; line-height: 1.35; font-weight: 500; text-wrap: balance; }
small { display: block; margin-top: 36px; font-size: 26px; color: #A1A1AA; letter-spacing: 0.02em; }
</style></head><body><div class="logo">${logo}</div><div><h1>CheerBook<span>${escapeHTML(name)}</span></h1><p>${escapeHTML(tagline)}</p><small>cheerbook.kozueginko.com</small></div></body></html>`;
}
/** Each language's card as HTML, from the repository at `root`. */ function cards(root = ROOT) {
  const catalogs = T.loadCatalogs(root),
    logo = fs.readFileSync(path.join(root, 'site', 'favicon.svg'), 'utf8');
  return Object.fromEntries(I.LOCALES.map(locale => [locale, card(locale, words(catalogs, locale), logo)]));
}
/** { locale: SHA-256 of its card's HTML }, as recorded in tools/og-cards.json. */
const digests = (root = ROOT) =>
  Object.fromEntries(Object.entries(cards(root)).map(([locale, html]) => [locale, crypto.hash('sha256', html)]));
async function main() {
  const playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright-core'),
    html = cards(),
    browser = await launchBrowser(playwright, 'chromium');
  try {
    const page = await browser.newPage({ viewport: OG_SIZE, deviceScaleFactor: 1 });
    for (const locale of I.LOCALES) {
      await page.setContent(html[locale]);
      await page.evaluate(() => document.fonts.ready);
      const file = path.join(ROOT, 'site', ogImage(locale));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await page.screenshot({ path: file, type: 'png' });
      console.log(`${path.relative(ROOT, file)}（${fs.statSync(file).size} 字节）`);
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(RECORD, JSON.stringify(digests(), null, 2) + '\n');
}
module.exports = { cards, digests, RECORD };
if (require.main === module)
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
