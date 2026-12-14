#!/usr/bin/env node
'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto'),
  { escapeHTML } = require('./html');
const {
  locales,
  reducedMotion,
  phone,
  resolvePlaywright,
  openSite,
  siteContext,
  seedDraft,
  clickThrough,
} = require('../tests/browser-page.cjs');
const screens = require('../tests/screens.cjs');
const root = path.resolve(__dirname, '..'),
  record = path.join(root, 'tests/fixtures/screen-layouts.json'),
  local = path.join(root, '.local/screens');
const fields = ['存在', '可见', '左', '上', '宽度', '高度', '行数']; // Rows are measurements. Columns are screens in this group.
const perEngine = value => value != null && Object.hasOwn(value, 'chromium') && Object.hasOwn(value, 'webkit');
const shape = scenes => Object.entries(scenes).map(([name, items]) => [name, Object.keys(items)]),
  same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function readLayouts(text) {
  const record = JSON.parse(text),
    scenes = record['chromium+webkit'];
  if (!record.画面组 && !scenes) return record;
  if (record.画面组 && !same(record.字段, fields)) throw Error('请核对画面记录的测量字段和顺序。');
  const groups =
    record.画面组 || Object.entries(scenes).map(([name, items]) => ({ 画面: [name], 测量: Object.entries(items) }));
  function* screensFor(engine) {
    for (const { 画面: names, 测量: rows } of groups)
      for (const [i, name] of names.entries()) {
        const items = rows.map(([label, ...columns]) => {
          if (columns.length !== names.length) throw Error('请核对画面记录的列数：' + label);
          const cell = columns[i],
            value = perEngine(cell) ? cell[engine] : cell;
          if (!record.画面组 || !Array.isArray(value)) return [label, structuredClone(value)];
          if (value.length !== fields.length) throw Error('请核对画面记录的字段数：' + label);
          return [label, Object.fromEntries(fields.map((key, k) => [key, value[k]]))];
        });
        yield [name, Object.fromEntries(items)];
      }
  }
  return { chromium: Object.fromEntries(screensFor('chromium')), webkit: Object.fromEntries(screensFor('webkit')) };
}
function layouts(record) {
  const { chromium, webkit } = record,
    hasArray = scenes => Object.values(scenes).some(items => Object.values(items).some(Array.isArray));
  if (
    !chromium ||
    !webkit ||
    Object.keys(record).length !== 2 ||
    !same(shape(chromium), shape(webkit)) ||
    hasArray(chromium) ||
    hasArray(webkit)
  )
    return JSON.stringify(record, null, 2) + '\n';
  const cell = value => (value && same(Object.keys(value), fields) ? Object.values(value) : value),
    groups = [];
  for (const [name, keys] of shape(chromium)) {
    const group = groups.at(-1);
    if (!group || group.names.length === 3 || !same(keys, group.keys)) groups.push({ keys, names: [name] });
    else group.names.push(name);
  }
  const rows = groups.map(({ keys, names }) => {
    const lines = keys.map(label => {
      const item = [label];
      for (const name of names) {
        const left = cell(chromium[name][label]),
          right = cell(webkit[name][label]);
        item.push(same(left, right) && !perEngine(left) ? left : { chromium: left, webkit: right });
      }
      const row = JSON.stringify(item);
      return row.length < 120 ? row : '[' + item.map(v => JSON.stringify(v)).join(',\n        ') + ']';
    });
    return '    { "画面": ' + JSON.stringify(names) + ', "测量": [\n      ' + lines.join(',\n      ') + '\n    ] }';
  });
  return '{\n  "字段": ' + JSON.stringify(fields) + ',\n  "画面组": [\n' + rows.join(',\n') + '\n  ]\n}\n';
}
const keys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])],
  object = value => value !== null && typeof value === 'object';
function differences(was, now, prefix = '') {
  return keys(was, now).flatMap(key => {
    const label = prefix + key;
    if (!Object.hasOwn(now, key)) return '移除：' + label;
    if (!Object.hasOwn(was, key)) return '新增：' + label;
    if (object(was[key]) && object(now[key])) return differences(was[key], now[key], label + ' · ');
    return was[key] === now[key] ? [] : label + '：' + JSON.stringify(was[key]) + ' → ' + JSON.stringify(now[key]);
  });
}
function compare(before, after) {
  const changes = name =>
    !Object.hasOwn(before, name)
      ? ['新增画面']
      : !Object.hasOwn(after, name)
        ? ['移除画面']
        : differences(before[name], after[name]);
  return keys(before, after)
    .map(name => ({ name, lines: changes(name) }))
    .filter(diff => diff.lines.length);
}
/** Count vertical bands so mixed fonts, nested spans and bidirectional runs can share a line. */ function measure(
  elements
) {
  const shown = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  function lines(el) {
    // Native single-line fields paint their value/placeholder outside the DOM text tree.
    if (el.matches('input:is([type="text"], [type="search"], :not([type]))')) return el.value || el.placeholder ? 1 : 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT),
      range = document.createRange(),
      bands = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent.trim() || !shown(node.parentElement)) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width && rect.height) bands.push(rect);
    }
    let count = 0,
      bottom = -Infinity;
    for (const rect of bands.sort((a, b) => a.top - b.top)) {
      if ((rect.top + rect.bottom) / 2 >= bottom) count++;
      bottom = Math.max(bottom, rect.bottom);
    }
    return count;
  }
  const viewport = document.documentElement,
    result = { 页面横向滚动: document.scrollingElement.scrollWidth > viewport.clientWidth };
  let horizontal = false,
    vertical = false; // Ordinary content below the fold must not mask horizontal overflow.
  for (const el of document.body.querySelectorAll('*')) {
    if (!shown(el)) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    horizontal ||= rect.left < -0.5 || rect.right > viewport.clientWidth + 0.5;
    vertical ||= rect.top < -0.5 || rect.bottom > viewport.clientHeight + 0.5;
    if (horizontal && vertical) break;
  }
  result.元素伸出窗口 = { 横向: horizontal, 纵向: vertical };
  for (const [label, selector] of Object.entries(elements)) {
    const el = document.querySelector(selector);
    if (!el) {
      result[label] = { 存在: false };
      continue;
    }
    const box = el.getBoundingClientRect(),
      visible = shown(el) && box.width > 0 && box.height > 0;
    result[label] = {
      存在: true,
      可见: visible,
      左: Math.round(box.x),
      上: Math.round(box.y),
      宽度: Math.round(box.width),
      高度: Math.round(box.height),
      行数: visible ? lines(el) : 0,
    };
  }
  return result;
}
function seedRandom() {
  let seed = 41;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
/** Keep Chinese names readable in Finder and escape separators (including % itself). */
const png = name => name.replace(/[%/\\:]/g, encodeURIComponent) + '.png';
async function capture(browser, origin, scene, dir) {
  const context = await siteContext(
    browser,
    origin,
    {
      viewport: scene.viewport,
      screen: scene.viewport,
      colorScheme: scene.colorScheme,
      locale: locales[0],
      reducedMotion: reducedMotion[1],
      isMobile: !!scene.touch,
      hasTouch: !!scene.touch,
      deviceScaleFactor: 1,
      timezoneId: 'UTC',
      serviceWorkers: 'block',
    },
    true
  );
  try {
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.addInitScript(seedRandom);
    if (scene.chartFile)
      await seedDraft(
        context,
        {
          chart: require(path.join(root, 'tests/fixtures/snapshot', scene.chartFile)),
          lyricsText: scene.lyrics || '',
          lyricsOwned: true,
        },
        scene.below && { local: { 'cheerbook.editor.cues.v1': { below: true, band: false } } }
      );
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(new Date('2026-01-01T00:00:00Z'));
    const response = await page.goto(origin + scene.url);
    if (!response.ok()) throw Error(scene.url + ' 返回 ' + response.status());
    await page.waitForFunction(
      lang => document.documentElement.lang === lang && !document.documentElement.hasAttribute('data-locale-pending'),
      locales[0]
    );
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(
        '*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; caret-color: transparent !important }'
      );
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    if (scene.mode) {
      await page.locator('#video-frame iframe[data-video="Synth0Video"]').waitFor({ state: 'attached' });
      await page.locator('#video-status.visually-hidden').waitFor({ state: 'attached' });
      if ((await page.locator('#editor').getAttribute('data-mode')) !== scene.mode)
        await page
          .locator('#mode-' + scene.mode + ':visible, #phone-' + scene.mode + ':visible')
          .first()
          .click();
      const state = '#editor[data-mode="' + scene.mode + '"][data-lyrics="' + (scene.lyrics ? 'timed' : 'none') + '"]';
      await page
        .locator(state + (scene.below ? '[data-cues="below"] .row.line .cues' : ' .row.event'))
        .first()
        .waitFor({ state: 'attached' });
    }
    if (scene.clicks) {
      const mobile = scene.viewport === phone.portrait || scene.viewport === phone.landscape;
      await clickThrough(page, ...scene.clicks[mobile ? 'phone' : 'desktop']);
    }
    // `unready` says what to fix when a screen never reaches the state it is meant to show.
    if (scene.ready)
      await page
        .locator(scene.ready)
        .waitFor()
        .catch(error => {
          throw scene.unready ? Error(scene.unready) : error;
        });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        [...document.images]
          .filter(img => img.loading !== 'lazy' || img.complete)
          .map(img => img.decode().catch(() => {}))
      );
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    const fingerprint = await page.evaluate(measure, scene.elements);
    await page.screenshot({ path: path.join(dir, png(scene.name)), animations: 'disabled', caret: 'hide' });
    return fingerprint;
  } catch (error) {
    throw Error(scene.name + '：' + error.message);
  } finally {
    await context.close();
  }
}
/** Stamped on the pretty-printed form the approved folders on disk were recorded with. */
const digest = fingerprint => crypto.hash('sha256', JSON.stringify(fingerprint, null, 2) + '\n');
function report(changed, folder, before, after) {
  const approved = path.join(folder, 'approved'),
    stamp = path.join(approved, 'fingerprint.sha256');
  const matched = fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === digest(before);
  function figure(label, src, available, missing) {
    const content = available ? '<img alt="' + label + '" src="' + escapeHTML(src) + '">' : '<p>' + missing + '</p>';
    return '<figure><figcaption>' + label + '</figcaption>' + content + '</figure>';
  }
  const sections = changed.map(({ name, lines }) => {
    const file = png(name),
      url = encodeURIComponent(file);
    return (
      '<section><h2>' +
      escapeHTML(name) +
      '</h2><ul>' +
      lines.map(line => '<li>' + escapeHTML(line) + '</li>').join('') +
      '</ul><div class="pair">' +
      figure(
        '认可版',
        'approved/' + url,
        matched && fs.existsSync(path.join(approved, file)),
        Object.hasOwn(before, name)
          ? '本机缺少与指纹配套的认可截图：请从记录这份指纹（npm run check:screens -- --update）的那台机器，把 .local/screens/' +
              path.basename(folder) +
              '/approved/ 复制到本机同一位置。'
          : '新增画面'
      ) +
      figure('本次', 'current/' + url, Object.hasOwn(after, name), '画面已移除') +
      '</div></section>'
    );
  });
  return (
    '<!doctype html><html lang="zh-Hans"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>画面前后对照</title><style>body{font:16px/1.5 system-ui;margin:1.5rem}section{margin-bottom:3rem}' +
    '.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}figure{margin:0}figcaption{font-weight:bold}img{max-width:100%;height:auto}</style>' +
    '<h1>画面前后对照</h1>' +
    sections.join('\n') +
    '</html>\n'
  );
}
/** Replace complete directories only after every capture succeeds. Keep the old set on a rename failure. */
function replaceDir(source, target, previous) {
  if (fs.existsSync(target)) fs.renameSync(target, previous);
  try {
    fs.renameSync(source, target);
  } catch (error) {
    if (fs.existsSync(previous)) fs.renameSync(previous, target);
    throw error;
  }
}
async function main(args) {
  const update = args.length === 1 && args[0] === '--update';
  if (args.length && !update) throw Error('用法：npm run check:screens [-- --update]');
  const engine = process.env.BROWSER || 'chromium';
  process.env.PLAYWRIGHT_PATH = resolvePlaywright([engine], 'check:screens');
  const folder = path.join(local, engine);
  fs.mkdirSync(folder, { recursive: true });
  const stage = fs.mkdtempSync(path.join(folder, '.run-'));
  let site;
  try {
    site = await openSite();
    const { browser, origin } = site;
    const shots = path.join(stage, 'shots');
    fs.mkdirSync(shots);
    const current = {};
    for (const scene of screens) {
      if (Object.hasOwn(current, scene.name)) throw Error('画面重名：' + scene.name);
      current[scene.name] = await capture(browser, origin, scene, shots);
    }
    const lock = path.join(local, '.publishing'); // Serialize publication across engines, including the shared JSON read/modify/write.
    try {
      fs.mkdirSync(lock);
    } catch (error) {
      if (error.code === 'EEXIST') throw Error('另一轮正在保存画面，请稍后重跑。中断遗留的目录为 ' + lock);
      throw error;
    }
    try {
      const recorded = fs.existsSync(record) ? readLayouts(fs.readFileSync(record, 'utf8')) : {};
      const page = path.join(folder, 'compare.html'),
        latest = path.join(folder, 'current');
      replaceDir(shots, latest, path.join(stage, 'old-current'));
      if (update) {
        const approved = path.join(stage, 'approved');
        fs.cpSync(latest, approved, { recursive: true });
        fs.writeFileSync(path.join(approved, 'fingerprint.sha256'), digest(current) + '\n');
        recorded[engine] = current;
        const pending = path.join(stage, 'record.json');
        fs.writeFileSync(pending, layouts(recorded));
        const target = path.join(folder, 'approved'),
          old = path.join(stage, 'old-approved');
        replaceDir(approved, target, old);
        try {
          fs.renameSync(pending, record);
        } catch (error) {
          fs.renameSync(target, approved);
          if (fs.existsSync(old)) fs.renameSync(old, target);
          throw error;
        }
        fs.rmSync(page, { force: true });
        console.log('已记录 ' + screens.length + ' 个画面的指纹和截图（' + engine + '）。');
        return 0;
      }
      if (!recorded[engine]) throw Error('缺少 ' + engine + ' 的认可版指纹：' + record);
      const changed = compare(recorded[engine], current);
      if (!changed.length) {
        fs.rmSync(page, { force: true });
        console.log('画面未变');
        return 0;
      }
      fs.writeFileSync(page, report(changed, folder, recorded[engine], current));
      for (const { name, lines } of changed) console.error(name + '\n  ' + lines.join('\n  '));
      console.error('前后对照：' + page);
      return 1;
    } finally {
      fs.rmdirSync(lock);
    }
  } finally {
    await site?.close();
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
module.exports = { compare, readLayouts, layouts };
if (require.main === module)
  main(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
