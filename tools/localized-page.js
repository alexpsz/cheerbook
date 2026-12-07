// Compile the four renders of one trusted site template into its English document and
// bindings for the text nodes and attributes that differ at the same template position.
// Contributor data has already been escaped by the renderers. It is never a lookup key.
'use strict';
const crypto = require('node:crypto');
const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const raw = html => '<!--cb-rich-->' + html + '<!--/cb-rich-->';
const tokenize = html => html.match(/<!--cb-rich-->[\s\S]*?<!--\/cb-rich-->|<!--[\s\S]*?-->|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g) || [];
const decode = text => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ({amp:'&',lt:'<',gt:'>',quot:'"', '#39':"'"}[entity]));
const attributes = tag => Object.fromEntries([...tag.matchAll(/\s+([\w:-]+)="([^"]*)"/g)].map(([,name,value]) => [name, decode(value)]));

function writePage(file, variants, catalogs, write) {
  if (!variants.en) throw new Error(file + ': missing English template');
  const base = 'en';
  const locales = Object.keys(variants);
  const tokens = Object.fromEntries(locales.map(locale => [locale, tokenize(variants[locale])]));
  const output = tokens[base].slice();
  if (locales.some(locale => tokens[locale].length !== output.length)) throw new Error(file + ': inconsistent locale template structure');
  const stack = [];
  const slots = [];
  const words = Object.fromEntries(locales.map(locale => [locale, []]));
  const nodes = new Map();
  function bind(index, property, values) {
    if (!nodes.has(index)) nodes.set(index, nodes.size);
    slots.push([nodes.get(index), property]);
    locales.forEach((locale, i) => words[locale].push(values[i]));
  }
  for (let index = 0; index < output.length; index++) {
    const original = output[index];
    const values = locales.map(locale => tokens[locale][index]);
    const differs = values.some(value => value !== original);
    if (differs) {
      const kind = token => /^(<!--cb-rich-->|<!--[\s\S]*?-->|<\/?[\w-]+|<!)/.exec(token)?.[1] || 'text';
      if (values.some(value => kind(value) !== kind(original))) throw new Error(file + ': inconsistent token at ' + index);
    }
    if (original.startsWith('<!--cb-rich-->')) {
      const bodies = values.map(value => value.slice(14, -15));
      output[index] = '<span>' + bodies[locales.indexOf(base)] + '</span>';
      if (differs) bind(index, 'html', bodies);
    } else if (original.startsWith('</')) {
      const parent = stack.pop();
      if (parent?.tag !== original.slice(2,-1)) throw new Error(file + ': unexpected ' + original);
    } else if (/^<[a-z]/i.test(original)) {
      const tag = /^<([\w-]+)/.exec(original)[1];
      if (differs && tag !== 'html' && !(tag === 'meta' && /(?:property="og:|name="twitter:)/.test(original))) {
        const attrs = values.map(attributes);
        for (const name of new Set(attrs.flatMap(obj => Object.keys(obj)))) {
          const fields = attrs.map(obj => obj[name] ?? null);
          if (fields.every(value => value === fields[0])) continue;
          if (!/^(?:aria-label|aria-description|title|placeholder|content|lang|data-(?:template|title|title-lang|takedown|erratum|[a-z-]+-label))$/.test(name)) throw new Error(file + ': unexpected localized attribute ' + name);
          bind(index, '@' + name, fields);
        }
      }
      if (!voidTags.has(tag) && !original.endsWith('/>')) stack.push({tag, index, text:0});
    } else if (!original.startsWith('<') && stack.length) {
      const parent = stack.at(-1);
      if (differs && !stack.some(node => node.tag === 'noscript')) bind(parent.index, parent.text, values.map(decode));
      parent.text++;
    }
  }
  for (const [index, id] of nodes) output[index] = output[index].replace(/^(<[\w-]+)/, '$1 data-cb="' + id + '"');
  const assets = {};
  for (const locale of locales) {
    const pack = { locale, slots, words: words[locale], messages: catalogs[locale] };
    const js = 'globalThis.CBLocale?.register(' + JSON.stringify(pack) + ');\n';
    const asset = 'i18n/page-' + crypto.createHash('sha256').update(js).digest('hex').slice(0,16) + '.' + locale + '.js';
    write(asset, js);
    assets[locale] = '/' + asset;
  }
  const manifest = Object.entries(assets).map(([locale, asset]) => ` data-pack-${locale.toLowerCase()}="${asset}"`).join('');
  write(file, output.join('').replace('src="/locale.js"', 'src="/locale.js"' + manifest));
}
module.exports = { raw, writePage };
