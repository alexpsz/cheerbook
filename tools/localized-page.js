'use strict'; // Bind differences at matching template positions. Escaped contributor data must never serve as a lookup key.
const crypto = require('node:crypto');
const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const raw = html => '<!--cb-rich-->' + html + '<!--/cb-rich-->';
const tokenize = html =>
  html.match(/<!--cb-rich-->[\s\S]*?<!--\/cb-rich-->|<!--[\s\S]*?-->|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g) || [];
const decode = text =>
  text.replace(
    /&(amp|lt|gt|quot|#39);/g,
    (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]
  );
const attributes = tag =>
  Object.fromEntries([...tag.matchAll(/\s+([\w:-]+)="([^"]*)"/g)].map(([, name, value]) => [name, decode(value)]));
function writePage(file, variants, catalogs, write) {
  if (!variants.en) throw new Error(file + ': missing English template');
  const pages = Object.entries(variants).map(([locale, html]) => ({ locale, tokens: tokenize(html), words: [] }));
  const output = pages.find(page => page.locale === 'en').tokens;
  if (pages.some(page => page.tokens.length !== output.length))
    throw new Error(file + ': inconsistent locale template structure');
  const stack = [],
    slots = [],
    nodes = new Map(),
    kind = token => /^(<!--cb-rich-->|<!--[\s\S]*?-->|<\/?[\w-]+|<!)/.exec(token)?.[1] || 'text';
  function bind(index, property, values) {
    if (!nodes.has(index)) nodes.set(index, nodes.size);
    slots.push([nodes.get(index), property]);
    pages.forEach((page, i) => page.words.push(values[i]));
  }
  for (let index = 0; index < output.length; index++) {
    const original = output[index];
    // Keep only the differences. Every language still has to match the English token kinds.
    const values = pages.some(page => page.tokens[index] !== original) && pages.map(page => page.tokens[index]);
    if (values && values.some(value => kind(value) !== kind(original)))
      throw new Error(file + ': inconsistent token at ' + index);
    if (original.startsWith('<!--cb-rich-->')) {
      const body = value => value.slice(14, -15);
      output[index] = '<span>' + body(original) + '</span>';
      if (values) bind(index, 'html', values.map(body));
    } else if (original.startsWith('</')) {
      if (stack.pop()?.tag !== original.slice(2, -1)) throw new Error(file + ': unexpected ' + original);
    } else if (/^<[a-z]/i.test(original)) {
      const tag = /^<([\w-]+)/.exec(original)[1];
      if (values && tag !== 'html' && !(tag === 'meta' && /(?:property="og:|name="twitter:)/.test(original))) {
        const attrs = values.map(attributes);
        for (const name of new Set(attrs.flatMap(obj => Object.keys(obj)))) {
          const fields = attrs.map(obj => obj[name] ?? null);
          if (fields.every(value => value === fields[0])) continue;
          if (
            !/^(?:aria-label|aria-description|title|placeholder|content|lang|data-(?:template|title|title-lang|takedown|erratum|[a-z-]+-label))$/.test(
              name
            )
          )
            throw new Error(file + ': unexpected localized attribute ' + name);
          bind(index, '@' + name, fields);
        }
      }
      if (!voidTags.has(tag) && !original.endsWith('/>')) stack.push({ tag, index, text: 0 });
    } else if (!original.startsWith('<') && stack.length) {
      const parent = stack.at(-1);
      if (values && !stack.some(node => node.tag === 'noscript')) bind(parent.index, parent.text, values.map(decode));
      parent.text++;
    }
  }
  for (const [index, id] of nodes) output[index] = output[index].replace(/^(<[\w-]+)/, '$1 data-cb="' + id + '"');
  let manifest = '';
  for (const { locale, words } of pages) {
    const pack = { locale, slots, words, messages: catalogs[locale] },
      js = 'globalThis.CBLocale?.register(' + JSON.stringify(pack) + ');\n';
    const asset = 'i18n/page-' + crypto.hash('sha256', js).slice(0, 16) + '.' + locale + '.js';
    write(asset, js);
    manifest += ' data-pack-' + locale.toLowerCase() + '="/' + asset + '"';
  }
  write(file, output.join('').replace('src="/locale.js"', 'src="/locale.js"' + manifest));
}
module.exports = { raw, writePage };
