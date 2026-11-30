'use strict';
// Built-in member lists: a whole group's members, with their penlight colours, added to a chart in
// one step (the web editor and Liveglow, which runs this same file in JavaScriptCore,
// offer the same lists). Only current members; names as the groups write them.
//
// Source: the maintainer's own MyPick sites for the three groups (mypick.kozueginko.com and its
// ≒JOY and ≠ME sister sites), read 2026-12-01. The colours are those sites' member colours and
// have not been checked against each group's official penlight colours.

const GROUPS = [
  {
    id: 'equal-love', name: '＝LOVE', aliases: ['=LOVE', 'イコラブ', 'イコールラブ'],
    members: [
      { name: '大谷 映美里', color: '#9B6BC8' },
      { name: '大場 花菜', color: '#D97706' },
      { name: '音嶋 莉沙', color: '#2F9FD0' },
      { name: '齋藤 樹愛羅', color: '#E26D9F' },
      { name: '佐々木 舞香', color: '#FFFFFF' },
      { name: '髙松 瞳', color: '#D64045' },
      { name: '瀧脇 笙古', color: '#C99700' },
      { name: '野口 衣織', color: '#7146A3' },
      { name: '諸橋 沙夏', color: '#5F9E6E' },
      { name: '山本 杏奈', color: '#2F67B1' },
    ],
  },
  {
    id: 'not-equal-me', name: '≠ME', aliases: ['ノイミー', 'ノットイコールミー'],
    members: [
      { name: '尾木 波菜', color: '#278EC7' },
      { name: '落合 希来里', color: '#EBCF27' },
      { name: '蟹沢 萌子', color: '#C80930' },
      { name: '河口 夏音', color: '#EA8A28' },
      { name: '川中子 奈月心', color: '#29261F' },
      { name: '櫻井 もも', color: '#DA4E8D' },
      { name: '鈴木 瞳美', color: '#ED98BE' },
      { name: '谷崎 早耶', color: '#FFFFFF' },
      { name: '冨田 菜々風', color: '#258D5B' },
      { name: '永田 詩央里', color: '#1952A1' },
      { name: '本田 珠由記', color: '#D2C3DC' },
    ],
  },
  {
    id: 'nearly-equal-joy', name: '≒JOY', aliases: ['ニアジョイ', 'ニアリーイコールジョイ'],
    members: [
      { name: '逢田 珠里依', color: '#7E2E2D' },
      { name: '天野 香乃愛', color: '#F79AB9' },
      { name: '市原 愛弓', color: '#83438D' },
      { name: '江角 怜音', color: '#014A8F' },
      { name: '大信田 美月', color: '#1D9ADD' },
      { name: '大西 葵', color: '#FFFFFF' },
      { name: '小澤 愛実', color: '#E7BD19' },
      { name: '髙橋 舞', color: '#E19D54' },
      { name: '藤沢 莉子', color: '#08843C' },
      { name: '村山 結香', color: '#C0292E' },
      { name: '山田 杏佳', color: '#D4447F' },
      { name: '山野 愛月', color: '#76BFB4' },
    ],
  },
];

// Names compared as a reader would: full-width forms folded (＝ is =), case and spaces ignored.
// The ≠ and ≒ signs stay, so "≠ME" never matches a group called "ME".
const key = text => (typeof text === 'string' ? text.normalize('NFKC').toLowerCase().replace(/[\s　]+/g, '') : '');

/** The groups as a list of `{ id, name, count }`, in the order shown. */
function groupList() {
  return GROUPS.map(group => ({ id: group.id, name: group.name, count: group.members.length }));
}

/** The group a song's artist names (its name or another way of writing it), or null. */
function groupForArtist(artist) {
  const wanted = key(artist);
  if (!wanted) return null;
  const group = GROUPS.find(entry => [entry.name, ...entry.aliases].some(name => key(name) === wanted));
  return group ? group.id : null;
}

/**
 * What adding group `id` to a chart would add: `{ group, add, skipped }` — `add` the members, in
 * the group's order, whose names are not in the chart yet (`{ name, color }`), `skipped` how many
 * were already there. Null for an unknown group. The chart is not changed.
 */
function membersToAdd(chart, id) {
  const group = GROUPS.find(entry => entry.id === id);
  if (!group) return null;
  const have = new Set(((chart && Array.isArray(chart.members)) ? chart.members : []).map(member => key(member && member.name)));
  const add = group.members.filter(member => !have.has(key(member.name))).map(member => ({ name: member.name, color: member.color }));
  return { group: group.name, add, skipped: group.members.length - add.length };
}

module.exports = { GROUPS, groupList, groupForArtist, membersToAdd };
