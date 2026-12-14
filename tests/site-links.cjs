'use strict';
function pageLinks(html, page) {
  // Read rendered links independently of quoting, spacing and attribute order.
  const links = [];
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const attributes = new Map();
    for (const [, key, double, single, bare] of tag.matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
      attributes.set(key.toLowerCase(), double ?? single ?? bare);
    links.push({
      rel: (attributes.get('rel') || '').toLowerCase().split(/\s+/),
      url: new URL(attributes.get('href') || '', page),
    });
  }
  return links;
}
module.exports = { pageLinks };
