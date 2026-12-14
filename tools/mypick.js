'use strict'; // Keep external MyPick URLs in build code. Plain links load nothing from those sites.
const { GROUPS, groupForArtist } = require('../lib/groups');
/** `sites` (group id → address) checked: every key a built-in group, every value an https origin and nothing more. */
function checkedSites(sites) {
  if (sites === null || typeof sites !== 'object' || Array.isArray(sites))
    throw new Error('tools/mypick-sites.json：sites 须是“组合编号 → 地址”的对象。');
  for (const [id, address] of Object.entries(sites)) {
    if (!GROUPS.some(group => group.id === id))
      throw new Error(`tools/mypick-sites.json：没有编号为 ${JSON.stringify(id)} 的内置组合（见 lib/groups.js）。`);
    let url = null;
    try {
      url = new URL(address);
    } catch {
      url = null;
    }
    if (typeof address !== 'string' || !url || url.protocol !== 'https:' || url.origin !== address)
      throw new Error(`tools/mypick-sites.json：${id} 的地址须是 https 开头的根地址，不带路径和结尾的斜杠。`);
  }
  return Object.freeze({ ...sites });
}
const SITES = checkedSites(require('./mypick-sites.json').sites);
const LINK_ATTRIBUTES = ' target="_blank" rel="noopener noreferrer"'; // Open MyPick without an opener or referrer.
/** The MyPick sites as `{ id, name, url }`, in the order the groups are listed; `name` is the group's own name. */ const siteList =
  (sites = SITES) =>
    GROUPS.filter(group => Object.hasOwn(sites, group.id)).map(group => ({
      id: group.id,
      name: group.name,
      url: sites[group.id] + '/',
    }));
/** Search the group's MyPick catalogue for this title. Require an exact group or alias and a nonblank title. */
function songSearchURL(artist, title, sites = SITES) {
  const group = groupForArtist(artist),
    query = typeof title === 'string' ? title.trim() : '';
  if (!group || !Object.hasOwn(sites, group) || !query) return null;
  const url = new URL('/songs/', sites[group]);
  url.searchParams.set('q', query);
  return url.href;
}
module.exports = { SITES, LINK_ATTRIBUTES, checkedSites, siteList, songSearchURL };
