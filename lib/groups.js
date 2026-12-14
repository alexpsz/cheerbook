'use strict';
// Charts use the shouted name. Match members by full name and keep disputed calls as alternatives.
// Calls come from fan guides (oshikatsu.co.jp, ikorabucall.com, idol-info.site and note.com).
// Names and colors come from the maintainer’s three MyPick sites, read with the guides on 2026-12-01.
// The colors have not been checked against official penlight colors.
const defineGroup = (id, name, aliases, rows) => ({
  id,
  name,
  aliases,
  members: rows.map(([call, fullName, color]) => ({ name: call, fullName, color })),
});
const GROUPS = [
  defineGroup(
    'equal-love',
    '＝LOVE',
    ['=LOVE', 'イコラブ', 'イコールラブ'],
    [
      ['みりにゃ', '大谷 映美里', '#9B6BC8'],
      ['はなちゃん', '大場 花菜', '#D97706'],
      ['りさちゃん', '音嶋 莉沙', '#2F9FD0'],
      ['きあら', '齋藤 樹愛羅', '#E26D9F'],
      ['まいか', '佐々木 舞香', '#FFFFFF'],
      ['ひとみ', '髙松 瞳', '#D64045'],
      ['しょこちゃん', '瀧脇 笙古', '#C99700'],
      ['いおり', '野口 衣織', '#7146A3'],
      ['さなつん', '諸橋 沙夏', '#5F9E6E'],
      ['あんな', '山本 杏奈', '#2F67B1'],
    ]
  ),
  defineGroup(
    'not-equal-me',
    '≠ME',
    ['ノイミー', 'ノットイコールミー'],
    [
      ['はにゃたん', '尾木 波菜', '#278EC7'],
      ['きらりん/きらり', '落合 希来里', '#EBCF27'],
      ['もえこ', '蟹沢 萌子', '#C80930'],
      ['なっちゃん', '河口 夏音', '#EA8A28'],
      ['なつみん', '川中子 奈月心', '#29261F'],
      ['ももきゅん', '櫻井 もも', '#DA4E8D'],
      ['ひぃちゃん', '鈴木 瞳美', '#ED98BE'],
      ['さややん', '谷崎 早耶', '#FFFFFF'],
      ['ななか', '冨田 菜々風', '#258D5B'],
      ['しおりん', '永田 詩央里', '#1952A1'],
      ['みるてん', '本田 珠由記', '#D2C3DC'],
    ]
  ),
  defineGroup(
    'nearly-equal-joy',
    '≒JOY',
    ['ニアジョイ', 'ニアリーイコールジョイ'],
    [
      ['じゅりい', '逢田 珠里依', '#7E2E2D'],
      ['このあ/このたん', '天野 香乃愛', '#F79AB9'],
      ['あゆみん', '市原 愛弓', '#83438D'],
      ['れのん', '江角 怜音', '#014A8F'],
      ['みっちゃん', '大信田 美月', '#1D9ADD'],
      ['あおい', '大西 葵', '#FFFFFF'],
      ['あいみ', '小澤 愛実', '#E7BD19'],
      ['まいちゃん', '髙橋 舞', '#E19D54'],
      ['りこ/りこちゃん', '藤沢 莉子', '#08843C'],
      ['ゆうか', '村山 結香', '#C0292E'],
      ['ももか/ももちゃん', '山田 杏佳', '#D4447F'],
      ['ありす', '山野 愛月', '#76BFB4'],
    ]
  ),
];
const toKatakana = text =>
  typeof text === 'string'
    ? text.replace(/[\u3041-\u3096]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    : text;
const toHiragana = text =>
  typeof text === 'string'
    ? text.replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    : text;
/** `text` written in `script` ('katakana' or 'hiragana'); anything else leaves it as it is. */
const inScript = (text, script) =>
  script === 'katakana' ? toKatakana(text) : script === 'hiragana' ? toHiragana(text) : text;
// Ignore width, kana script, case and spacing. Keep ≠ and ≒ distinct from =.
const normalize = text =>
  typeof text === 'string'
    ? toHiragana(text.normalize('NFKC'))
        .toLowerCase()
        .replace(/[\s　]+/g, '')
    : '';
/** The groups as a list of `{ id, name, count }`, in the order shown. */
const groupList = () => GROUPS.map(group => ({ id: group.id, name: group.name, count: group.members.length }));
const groupsByName = new Map(),
  membersByName = new Map(),
  spellings = new Map(); // A full name, combined call or single call identifies one member.
const key = name => spellings.get(name) ?? normalize(name);
function indexNames(index, entry, names) {
  for (const name of names) {
    const folded = normalize(name);
    spellings.set(name, folded);
    index.set(folded, entry);
  }
}
const forms = member => member.name.split('/');
for (const group of GROUPS) {
  indexNames(groupsByName, group, [group.name, ...group.aliases, group.id]);
  for (const member of group.members)
    indexNames(membersByName, member, [member.fullName, member.name, ...forms(member)]);
}
const groupForArtist = artist => groupsByName.get(key(artist))?.id ?? null;
const artistName = artist => groupsByName.get(key(artist))?.name ?? (typeof artist === 'string' ? artist.trim() : '');
const fullNameFor = name => membersByName.get(key(name))?.fullName ?? null;
const roster = chart => (Array.isArray(chart?.members) ? chart.members.filter(m => typeof m?.name === 'string') : []);
/** `script` ('katakana' / 'hiragana') writes the call names in that script; without it they stay as listed. */
function membersToAdd(chart, id, script = null) {
  const group = GROUPS.find(entry => entry.id === id);
  if (!group) return null;
  const have = new Set(roster(chart).map(member => membersByName.get(key(member.name)))),
    add = group.members
      .filter(member => !have.has(member))
      .map(member => ({ name: inScript(member.name, script), color: member.color }));
  return { group: group.name, add, skipped: group.members.length - add.length };
}
/** Resolve a full name or any recognized shout to the member’s available calls. */
function callNamesFor(name) {
  const member = membersByName.get(key(name));
  return member ? { fullName: member.fullName, choices: forms(member) } : null;
}
/** Offer renames in chart order. Skip members already using the requested script and form. */ function callNameUpdates(
  chart,
  script = null
) {
  const listed = roster(chart).map(({ id, name }) => ({ id, name, nameKey: key(name) })),
    taken = new Set(listed.map(entry => entry.nameKey)),
    seen = new Set(),
    out = [];
  for (const { id, name, nameKey } of listed) {
    const match = membersByName.get(nameKey);
    if (!match || seen.has(match)) continue; // Only the first spelling of a member may take a new call.
    seen.add(match);
    const calls = forms(match),
      useCalls = nameKey === key(match.fullName) || (calls.length > 1 && nameKey === key(match.name));
    const offered = useCalls ? calls.filter(call => !taken.has(key(call))) : [name],
      choices = offered.map(call => inScript(call, script)).filter(call => call !== name);
    if (choices.length) out.push({ id, name, fullName: match.fullName, choices });
  }
  return out;
}
module.exports = {
  GROUPS,
  groupList,
  groupForArtist,
  artistName,
  membersToAdd,
  fullNameFor,
  callNamesFor,
  callNameUpdates,
  toKatakana,
  toHiragana,
  inScript,
};
