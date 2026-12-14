'use strict'; // 每组共用一个到达方式和一组测量点。每个选择器量第一个匹配的元素，隐藏或消失也记入指纹。
const { desktop, phone, tablet, colorSchemes } = require('./browser-matrix.cjs'),
  { watchHref } = require('../tools/build-pages');
const chartFile = 'cheers/合成组合/合成之歌/合成作者.cheer.json';
const [light, dark] = colorSchemes,
  wide = { device: '桌面', viewport: desktop[0] },
  narrow = { device: '窄桌面', viewport: desktop[2] };
const pad = { device: '平板', viewport: tablet.portrait, touch: true },
  portrait = { device: '手机', viewport: phone.portrait, touch: true };
const landscape = { device: '手机横屏', viewport: phone.landscape, touch: true },
  pair = [
    [wide, light],
    [portrait, light],
  ];
const views = (title, scene, variants) =>
  variants.map(([device, colorScheme]) => ({
    name: [device.device, title, colorScheme === light ? '浅色' : '深色'].join('·'),
    ...device,
    colorScheme,
    ...scene,
  }));
const watch = {
  url: watchHref(chartFile, 'zh-Hans'),
  mode: 'watch',
  elements: {
    歌名: '#song-summary-text',
    播放器: '#video-frame',
    时间轴: '.ed-lyrics',
    没有歌词: '#watch-lyrics',
    在线查找: '#watch-lyrics-find',
    应援行: '#timeline .row.event',
    时间列: '#timeline .row.event .time',
    文字列: '#timeline .row.event .body',
    应援正文: '#timeline .row.event .tag > span:nth-child(2)',
    播放按钮: '#play',
  },
};
const draft = { url: '/editor/?draft=fixture', chartFile, mode: 'edit' };
module.exports = [
  ...views(
    '首页',
    {
      url: '/',
      ready: '.tiles:not(:has(.tile[data-videos] .cover:not(.has-thumb)))',
      elements: {
        标题: '#browse',
        搜索框: '#filter',
        卡片网格: '.tiles',
        首张封面: '.tile .cover',
        首张歌名: '.tile h3',
      },
    },
    [
      [wide, light],
      [portrait, dark],
    ]
  ),
  ...views(
    '歌曲页',
    {
      url: '/songs/合成组合/合成之歌/',
      elements: {
        导航: '.crumbs',
        歌名: '.hero h1',
        版本标题: '#versions',
        首个版本: '.version',
        版本操作: '.version .actions',
      },
    },
    pair
  ),
  ...views(
    'MIX 库',
    {
      url: '/mix/',
      elements: {
        标题: '.hero h1',
        内置库: '#builtin',
        网格: '.mix-grid',
        首张卡片: 'article.mix-card',
        喊词: '.chant',
      },
    },
    [[wide, light]]
  ),
  ...views('观看·没有歌词', watch, [
    [wide, light],
    [wide, dark],
    [narrow, light],
    [pad, light],
    [portrait, light],
    [portrait, dark],
    [landscape, light],
  ]),
  ...views(
    '观看·歌词下方应援',
    {
      ...draft,
      mode: 'watch',
      below: true,
      lyrics: '[00:01.00]合成第一行\n[00:10.00]合成第二行\n[00:20.00]合成第三行',
      elements: {
        播放器: '#video-frame',
        时间轴: '.ed-lyrics',
        歌词: '#timeline .line .text',
        行下应援: '#timeline .line .cues',
        喊词: '#timeline .line .cues .say',
      },
    },
    [
      [wide, light],
      [portrait, dark],
    ]
  ),
  ...views(
    '编辑',
    {
      ...draft,
      elements: {
        工具栏: '.ed-toolbar',
        歌名: '#song-summary-text',
        工作区: '#workarea',
        播放器: '#video-frame',
        时间轴: '.ed-lyrics',
        首行应援: '#timeline .row.event .tag',
        播放按钮: '#play',
      },
    },
    pair
  ),
  ...views(
    '分享投稿对话框',
    {
      ...draft,
      clicks: { desktop: ['#open-share'], phone: ['#more-button', '#phone-share'] },
      ready: '#share-dialog[open] #share-submit:enabled', // After configuration, 投稿 must be usable.
      unready: '投稿按钮一直不可用：tests/browser-page.cjs 的 serve() 须对 /api/submissions/config 回带 siteKey 的设置',
      elements: {
        对话框: '#share-dialog',
        标题: '#share-title',
        署名: '#share-author',
        来源说明: '#share-details summary',
        结果说明: '#share-outcome',
        另填昵称: '#submission-separate',
        同意句: '#submission-agreement',
        投稿按钮: '#share-submit',
      },
    },
    pair
  ),
  ...views(
    '内嵌页',
    {
      url: '/embed/合成组合/合成之歌/合成作者/',
      elements: {
        标题: '.viewer-head h1',
        播放控制: '.viewer-player',
        当前应援: '.viewer-cue',
        首行: '.viewer-event',
        应援正文: '.viewer-text',
      },
    },
    [[portrait, light]]
  ),
];
