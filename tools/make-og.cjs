#!/usr/bin/env node
'use strict';
// The social card pictures (Open Graph), one per language: site/og/<locale>.png, 1200×630. They are fixed
// files in the repository, made once with this script and copied as they are by tools/build-site.js; run it
// again only when the card's words or design change, and commit the pictures it writes.
//   PLAYWRIGHT_PATH=/path/to/playwright-core node tools/make-og.cjs
// Needs playwright-core and a Chrome or Chromium (CHROME_PATH, or the installed Google Chrome); neither is a
// dependency of the site. Each card shows the brand, the language's tagline (pages.og.tagline in
// i18n/<locale>/pages.json, else the draft below) and the address.
// The pictures in the repository were made on 2026-12-03 on macOS 27.0.1 with Google Chrome 158 and
// playwright-core 1.61.0, in the system fonts named in FONTS (PingFang SC, Hiragino Sans, Helvetica Neue,
// Apple SD Gothic Neo); another system's fonts give a slightly different picture.
// What each card is made from (its whole HTML: template, words, logo) is recorded as a SHA-256 in
// tools/og-cards.json; npm test compares it, so changing the words or the design without making the
// pictures again fails with a reminder to run this script.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const T = require('./i18n');
const I = require('../lib/i18n');
const { OG_SIZE, ogImage } = require('./build-pages');

const ROOT = path.join(__dirname, '..');
const RECORD = path.join(__dirname, 'og-cards.json');
// Drafts for the languages whose pages.json does not exist yet (each language's own pages.json replaces them).
const DRAFT = {
  ja: { name: '応援本', tagline: 'アイドル曲のコール・MIX、みんなで書く応援本。' },
  en: { name: 'Cheer guides', tagline: 'Call & MIX timelines for idol songs, written together.' },
  ko: { name: '응원본', tagline: '아이돌 노래의 콜과 MIX, 함께 쓰는 응원본.' },
};
const FONTS = {
  'zh-Hans': '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif',
  ja: '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", sans-serif',
  en: '-apple-system, "Helvetica Neue", Arial, sans-serif',
  ko: '"Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif',
};
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function words(catalogs, locale) {
  const messages = T.flatten(catalogs, locale);
  const brand = messages['common.brand'];
  return {
    name: brand ? brand.replace(/^CheerBook\s*/, '') : DRAFT[locale].name,
    tagline: messages['pages.og.tagline'] || DRAFT[locale].tagline,
  };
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

/** Each language's card as HTML, from the repository at `root`. */
function cards(root = ROOT) {
  const catalogs = T.loadCatalogs(root);
  const logo = fs.readFileSync(path.join(root, 'site', 'favicon.svg'), 'utf8');
  return Object.fromEntries(I.LOCALES.map(locale => [locale, card(locale, words(catalogs, locale), logo)]));
}
/** { locale: SHA-256 of its card's HTML }, as recorded in tools/og-cards.json. */
const digests = (root = ROOT) => Object.fromEntries(Object.entries(cards(root)).map(([locale, html]) => [locale, crypto.createHash('sha256').update(html).digest('hex')]));

async function main() {
  const playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
  const html = cards();
  const executablePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await playwright.chromium.launch({ executablePath });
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
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
