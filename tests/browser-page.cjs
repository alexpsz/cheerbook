'use strict';
// What the browser regressions share to open a page of the built site and to finish with it. Each regression
// keeps its own way of watching page errors: it is passed in, never made alike here.
const { youtube } = require('./cover-morph-browser.cjs');
const { localOnly } = require('./drafts-browser.cjs');
const { watchPageErrors } = require('./browser-matrix.cjs');

/** A context of `options` that reaches only this site; with `video`, YouTube is answered by the stand-in
 *  player (true) or by `video(route)`. */
async function siteContext(browser, origin, options, video) {
  const context = await browser.newContext(options);
  await localOnly(context, origin);
  if (video) await youtube(context, ...(video === true ? [] : [video]));
  return context;
}

/** Every request to this site's API answered with an empty object. */
const emptyApi = (context, origin) => context.route(url => url.origin === origin && url.pathname.startsWith('/api/'),
  route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));

/**
 * Before every page of `context` loads: `record` (a chart, and what else a draft keeps) as the editor's local
 * draft "fixture", each of `local` as one more localStorage entry (written as JSON), and `mode` as the mode the
 * editor opens in.
 */
const seedDraft = (context, record, { mode, local = {} } = {}) => context.addInitScript(({ record, mode, local }) => {
  if (window !== window.top) return;
  localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ ...record, version: 2, id: 'fixture', updatedAt: 1 }));
  for (const [key, value] of Object.entries(local)) localStorage.setItem(key, JSON.stringify(value));
  if (mode) sessionStorage.setItem('cheerbook.editor.mode.v1', mode);
}, { record, mode, local });

/**
 * A page of `context`, its errors watched by `watch(page)`, gone to `url` when one is given:
 * { context, page, assertNoErrors, close }. close() closes the context, then fails on a page error.
 */
async function pageAt(context, url, { watch = watchPageErrors } = {}) {
  const page = await context.newPage();
  const assertNoErrors = watch(page);
  page.setDefaultTimeout(8000);
  if (url) await page.goto(url);
  return { context, page, assertNoErrors, close: async () => { await context.close(); assertNoErrors(); } };
}

/**
 * Runs `check(page, opened)` on what an opening call gave ({ context, page, assertNoErrors }, or a promise of
 * it), then fails on a page error; the context is closed whatever happened. Gives back what `check` returned.
 */
async function withPage(opened, check) {
  const at = await opened;
  try {
    const result = await check(at.page, at);
    at.assertNoErrors();
    return result;
  } finally { await at.context.close(); }
}

module.exports = { siteContext, emptyApi, seedDraft, pageAt, withPage };
