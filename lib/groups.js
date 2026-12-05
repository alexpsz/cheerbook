'use strict';
// Built-in member lists: a whole group's members, with their penlight colours, added to a chart in
// one step (the web editor and Liveglow, which runs the copy of this file it pinned in
// JavaScriptCore, offer the same lists). Only current members.
//
// A member's `name` is what fans shout for that member in a name call, because the editor writes the
// chart's member names into {name} and the calls it makes; `fullName` is the name as the group
// writes it, shown when choosing and used to skip members already added. Where pages disagree both
// forms are given ("このあ/このたん") for the user to keep one. Call names: fan call guides and
// call tables (oshikatsu.co.jp, ikorabucall.com, idol-info.site, note.com and others), read
// 2026-12-01; no group publishes official call names.
//
// Source: the maintainer's own MyPick sites for the three groups (mypick.kozueginko.com and its
// ≒JOY and ≠ME sister sites), read 2026-12-01. The colours are those sites' member colours and
// have not been checked against each group's official penlight colours.

const GROUPS = [
  {
    id: 'equal-love', name: '＝LOVE', aliases: ['=LOVE', 'イコラブ', 'イコールラブ'],
    members: [
      { name: 'みりにゃ', fullName: '大谷 映美里', color: '#9B6BC8' },
      { name: 'はなちゃん', fullName: '大場 花菜', color: '#D97706' },
      { name: 'りさちゃん', fullName: '音嶋 莉沙', color: '#2F9FD0' },
      { name: 'きあら', fullName: '齋藤 樹愛羅', color: '#E26D9F' },
      { name: 'まいか', fullName: '佐々木 舞香', color: '#FFFFFF' },
      { name: 'ひとみ', fullName: '髙松 瞳', color: '#D64045' },
      { name: 'しょこちゃん', fullName: '瀧脇 笙古', color: '#C99700' },
      { name: 'いおり', fullName: '野口 衣織', color: '#7146A3' },
      { name: 'さなつん', fullName: '諸橋 沙夏', color: '#5F9E6E' },
      { name: 'あんな', fullName: '山本 杏奈', color: '#2F67B1' },
    ],
  },
  {
    id: 'not-equal-me', name: '≠ME', aliases: ['ノイミー', 'ノットイコールミー'],
    members: [
      { name: 'はにゃたん', fullName: '尾木 波菜', color: '#278EC7' },
      { name: 'きらりん/きらり', fullName: '落合 希来里', color: '#EBCF27' },
      { name: 'もえこ', fullName: '蟹沢 萌子', color: '#C80930' },
      { name: 'なっちゃん', fullName: '河口 夏音', color: '#EA8A28' },
      { name: 'なつみん', fullName: '川中子 奈月心', color: '#29261F' },
      { name: 'ももきゅん', fullName: '櫻井 もも', color: '#DA4E8D' },
      { name: 'ひぃちゃん', fullName: '鈴木 瞳美', color: '#ED98BE' },
      { name: 'さややん', fullName: '谷崎 早耶', color: '#FFFFFF' },
      { name: 'ななか', fullName: '冨田 菜々風', color: '#258D5B' },
      { name: 'しおりん', fullName: '永田 詩央里', color: '#1952A1' },
      { name: 'みるてん', fullName: '本田 珠由記', color: '#D2C3DC' },
    ],
  },
  {
    id: 'nearly-equal-joy', name: '≒JOY', aliases: ['ニアジョイ', 'ニアリーイコールジョイ'],
    members: [
      { name: 'じゅりい', fullName: '逢田 珠里依', color: '#7E2E2D' },
      { name: 'このあ/このたん', fullName: '天野 香乃愛', color: '#F79AB9' },
      { name: 'あゆみん', fullName: '市原 愛弓', color: '#83438D' },
      { name: 'れのん', fullName: '江角 怜音', color: '#014A8F' },
      { name: 'みっちゃん', fullName: '大信田 美月', color: '#1D9ADD' },
      { name: 'あおい', fullName: '大西 葵', color: '#FFFFFF' },
      { name: 'あいみ', fullName: '小澤 愛実', color: '#E7BD19' },
      { name: 'まいちゃん', fullName: '髙橋 舞', color: '#E19D54' },
      { name: 'りこ/りこちゃん', fullName: '藤沢 莉子', color: '#08843C' },
      { name: 'ゆうか', fullName: '村山 結香', color: '#C0292E' },
      { name: 'ももか/ももちゃん', fullName: '山田 杏佳', color: '#D4447F' },
      { name: 'ありす', fullName: '山野 愛月', color: '#76BFB4' },
    ],
  },
];

// Names compared as a reader would: full-width forms folded (＝ is =), case and spaces ignored.
// The ≠ and ≒ signs stay, so "≠ME" never matches a group called "ME".
/**
 * 现场喊法内置为平假名，MIX 库与不少谱用片假名。在两种假名之间转写：
 * 只换 ぁ–ゖ 与 ァ–ヶ 一一对应的字，长音“ー”、汉字、拉丁字母等保持不变。
 */
const toKatakana = text => (typeof text === 'string' ? text.replace(/[\u3041-\u3096]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60)) : text);
const toHiragana = text => (typeof text === 'string' ? text.replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60)) : text);
/** `text` written in `script` ('katakana' or 'hiragana'); anything else leaves it as it is. */
const inScript = (text, script) => (script === 'katakana' ? toKatakana(text) : script === 'hiragana' ? toHiragana(text) : text);
// 比较名字时不分平假名与片假名：“アユミン”与“あゆみん”是同一个喊法。
const key = text => (typeof text === 'string' ? toHiragana(text.normalize('NFKC')).toLowerCase().replace(/[\s　]+/g, '') : '');

/** The groups as a list of `{ id, name, count }`, in the order shown. */
function groupList() {
  return GROUPS.map(group => ({ id: group.id, name: group.name, count: group.members.length }));
}

// A song's artist written as the group's name, another way of writing it, or its id: a file in the
// community library may carry the id its folder is named after ("nearly-equal-joy").
const groupOf = artist => {
  const wanted = key(artist);
  return wanted ? GROUPS.find(entry => [entry.name, ...entry.aliases, entry.id].some(name => key(name) === wanted)) || null : null;
};

/** The group a song's artist names (its name, another way of writing it, or its id), or null. */
function groupForArtist(artist) {
  const group = groupOf(artist);
  return group ? group.id : null;
}

/** The artist as shown: a built-in group's own name ("nearly-equal-joy" shows as ≒JOY), else as written. The file is not changed. */
function artistName(artist) {
  const group = groupOf(artist);
  return group ? group.name : (typeof artist === 'string' ? artist.trim() : '');
}

/**
 * What adding group `id` to a chart would add: `{ group, add, skipped }` — `add` the members, in
 * the group's order, not in the chart yet under their call name or full name (`{ name, color }`,
 * the name being the call name), `skipped` how many were already there under any of their names. Null for an unknown group. The chart is not changed.
 */
// Every name a member may be listed under: the call name, each form of a two-form one ("このあ/このたん",
// once renamed to keep one), and the full name.
const names = member => [member.name, ...member.name.split('/'), member.fullName].map(key);

// `script` ('katakana' / 'hiragana') writes the call names in that script; without it they stay as listed.
function membersToAdd(chart, id, script = null) {
  const group = GROUPS.find(entry => entry.id === id);
  if (!group) return null;
  const have = new Set(((chart && Array.isArray(chart.members)) ? chart.members : []).map(member => key(member && member.name)));
  const add = group.members.filter(member => !names(member).some(name => have.has(name)))
    .map(member => ({ name: inScript(member.name, script), color: member.color }));
  return { group: group.name, add, skipped: group.members.length - add.length };
}

/** The full name of a built-in member added under call name `name` (or one form of it), or null. */
function fullNameFor(name) {
  const member = builtIn(name);
  return member ? member.fullName : null;
}

// The built-in member a chart's member name stands for: her full name, her call name, or either form of
// a two-form one. No name form is shared by two built-in members (tests/groups.test.js).
const builtIn = name => {
  const wanted = key(name);
  if (!wanted) return null;
  for (const group of GROUPS) for (const member of group.members) if (names(member).includes(wanted)) return member;
  return null;
};
const forms = member => member.name.split('/');

/**
 * The names fans shout for the built-in member listed as `name` (full name, call name or one form of
 * it): `{ fullName, choices }`, `choices` being the call name's forms ("このあ/このたん" gives two), for
 * renaming. Null when `name` is no built-in member's.
 */
function callNamesFor(name) {
  const member = builtIn(name);
  return member ? { fullName: member.fullName, choices: forms(member) } : null;
}

/**
 * The chart's members that can still take the name fans shout, in the chart's order: listed under a
 * built-in member's full name, or under both forms of a two-form call name as added. Each is
 * `{ id, name, fullName, choices }`; `choices` leaves out a name another member of the chart already
 * has, and a member left with none is not listed; a built-in member listed twice is offered once,
 * for the first. So no two of them can end with one name. One choice can be applied as it is; two
 * are for the user to keep one. The chart is not changed.
 */
// With `script`, choices are written in it, and a member already under a call name written in the other
// script is offered that same name in `script`, so call names can be switched between hiragana and katakana.
function callNameUpdates(chart, script = null) {
  const members = chart && Array.isArray(chart.members) ? chart.members.filter(member => member && typeof member.name === 'string') : [];
  const out = [];
  const seen = new Set();
  for (const member of members) {
    const match = builtIn(member.name);
    // Listed twice (her full name with and without the space, say): only the first can take her call name.
    if (!match || seen.has(match)) continue;
    seen.add(match);
    const listed = key(member.name);
    const twoForms = forms(match).length > 1 && listed === key(match.name);
    const taken = new Set(members.filter(other => other !== member).map(other => key(other.name)));
    if (listed !== key(match.fullName) && !twoForms) {
      const rewritten = inScript(member.name, script);
      if (script && rewritten !== member.name) out.push({ id: member.id, name: member.name, fullName: match.fullName, choices: [rewritten] });
      continue;
    }
    const choices = forms(match).filter(form => !taken.has(key(form))).map(form => inScript(form, script));
    if (choices.length) out.push({ id: member.id, name: member.name, fullName: match.fullName, choices });
  }
  return out;
}

module.exports = { GROUPS, groupList, groupForArtist, artistName, membersToAdd, fullNameFor, callNamesFor, callNameUpdates, toKatakana, toHiragana, inScript };
