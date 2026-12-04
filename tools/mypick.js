'use strict';
// Links from CheerBook to the MyPick sites: the maintainer's own fan sites,
// one per group, with each group's songs, releases and credits. CheerBook only links to them: nothing of
// theirs is loaded, so the Content-Security-Policy stays as it is. The addresses are website data
// (tools/mypick-sites.json), read when the site is built; they are not in lib/groups.js, which the native
// player carries byte for byte.
//
// The rules live here and nowhere else: which groups have a site, where a song's link goes, and how every
// such link opens. tools/build-site.js (home page) and tools/build-pages.js (song pages) call these.
const { GROUPS, groupForArtist } = require('../lib/groups');

/** `sites` (group id → address) checked: every key a built-in group, every value an https origin and nothing more. */
function checkedSites(sites) {
  if (sites === null || typeof sites !== 'object' || Array.isArray(sites)) throw new Error('tools/mypick-sites.json：sites 须是“组合编号 → 地址”的对象。');
  for (const [id, address] of Object.entries(sites)) {
    if (!GROUPS.some(group => group.id === id)) throw new Error(`tools/mypick-sites.json：没有编号为 ${JSON.stringify(id)} 的内置组合（见 lib/groups.js）。`);
    let url = null;
    try { url = new URL(address); } catch { url = null; }
    if (typeof address !== 'string' || !url || url.protocol !== 'https:' || url.origin !== address) throw new Error(`tools/mypick-sites.json：${id} 的地址须是 https 开头的根地址，不带路径和结尾的斜杠。`);
  }
  return Object.freeze({ ...sites });
}
const SITES = checkedSites(require('./mypick-sites.json').sites);

// Every link to MyPick opens in a new tab, and that tab gets neither this page (noopener) nor its address (noreferrer).
const LINK_ATTRIBUTES = ' target="_blank" rel="noopener noreferrer"';

/** The MyPick sites as `{ id, name, url }`, in the order the groups are listed; `name` is the group's own name. */
function siteList(sites = SITES) {
  return GROUPS.filter(group => Object.hasOwn(sites, group.id)).map(group => ({ id: group.id, name: group.name, url: sites[group.id] + '/' }));
}

/**
 * Where "this song on MyPick" goes: the group's song catalogue searched for the title
 * (`<site>/songs/?q=<title>`), which lists that one song. Null unless the artist is one of the groups with a
 * site, written as its name, another way of writing it, or its id (lib/groups.js groupForArtist): a solo or
 * joint credit is not guessed at. Null too for a title with nothing to search for.
 */
function songSearchURL(artist, title, sites = SITES) {
  const group = groupForArtist(artist);
  const query = typeof title === 'string' ? title.trim() : '';
  if (!group || !Object.hasOwn(sites, group) || !query) return null;
  const url = new URL('/songs/', sites[group]);
  url.searchParams.set('q', query);
  return url.href;
}

module.exports = { SITES, LINK_ATTRIBUTES, checkedSites, siteList, songSearchURL };
