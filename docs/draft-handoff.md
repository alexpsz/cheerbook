# 草稿交接（映场 ⇄ 网页编辑器）

做到一半的应援草稿在映场（Liveglow）和网页编辑器（`/editor/`）之间来回时用的格式。它不是应援文件格式的一部分（`spec/` 不变），只规定两端怎么把一份草稿和少量上下文交给对方。

## 封套

一个 JSON 对象，只允许这三个字段：

| 字段 | 必填 | 内容 |
| --- | --- | --- |
| `chart` | 是 | 标准 `.cheer.json` 对象。按 `spec/README.md` §6 完整校验，按“只存在本机的副本”对待（可以没有作者）。 |
| `grid` | 否 | 手填或跟拍得到的拍子 `{ "bpm": 数字, "anchor": 数字 }`：`bpm` 在 40–320 之间，`anchor` 是某个小节第一拍所在的播放秒数，在 0 到 `chart.song.duration` 之间。本机分析音频得到的拍子不带（那是对方自己能算的）。 |
| `source` | 否 | 这份草稿对应的社区文件 `{ "path": "cheers/<艺人>/<歌曲>/<文件>.cheer.json", "sha256": 64 位小写十六进制 }`，供网页“提交修改”。路径每一段不能是空、`.`、`..`，不含反斜杠、控制字符或格式字符，每段少于 1024 字节。 |

不含歌词、音频、本机路径、账户或曲库标识（谱面自身的 `song` 字段照常）。任何层级出现其他字段、重复的键、`grid` / `source` 里多出或缺少字段，整份拒绝。

## 编码

1. 封套写成 UTF-8 JSON（不加 BOM），不超过 **528 384 字节**（应援文件上限 512 KiB 加 4 KiB 余量）。
2. raw deflate（RFC 1951，无 zlib 头；浏览器 `CompressionStream('deflate-raw')`，Apple Compression `COMPRESSION_ZLIB`）。
3. base64url（RFC 4648 §5，`-` `_`，不补 `=`）。
4. 前面加版本号 `v1.`。

读取顺序：认出 `v1.`（其他 `v<数字>.` 报“格式较新”）→ 内容超过 705 880 个字符即拒绝 → base64url 严格解码 → 解压时累计输出，超过 528 384 字节立刻放弃（防压缩炸弹），没有正常结束的流算损坏 → 按上表校验。任何一步不过就不载入，现有草稿不动。

deflate 流结束后若还有多余字节：浏览器的 `DecompressionStream` 按标准拒绝；Node 与 Apple Compression 读到流的结尾就停，看不到这些字节。它们不改变读出的内容，所以两种结果都可以接受。

`v1` 指这一版封套：字段、编码和上限如上。以后要改变含义或收紧规则时用 `v2.`，旧版读取方会提示更新而不是猜。

## 两个方向

**映场 → 网页**：编辑器“更多”菜单里的“在网页编辑器中继续…”。打开 `https://cheerbook.kozueginko.com/editor/#draft=v1.<内容>`。`#` 之后的部分浏览器不会发给服务器。整个网址超过 **32 000 个字符**时改走剪贴板：映场把标准 `.cheer.json` 复制到剪贴板，打开 `/editor/#paste`，网页提示用户按 ⌘V 粘贴；网页不请求读取剪贴板的权限。

32 000 是保守取值：现行 Chrome、Firefox、Safari 都能处理长得多的网址，但 macOS 把链接交给默认浏览器时以及各浏览器的实际上限没有实测（未验证）。一般的应援文件压缩后只有几 KB。

网页读到 `#draft=` 或 `#paste` 会先用 `history.replaceState` 把它从地址栏去掉，再解码；浏览器里有未保存的工作时，先把现有草稿存进备份（`cheerbook.editor.draft.backup.v1`），再问是否替换。载入后不自动连接任何第三方。制作页在焦点不在文本框时也可以直接粘贴一份 `.cheer.json` 载入（同样先确认）。

**网页 → 映场**：“在映场中打开…”把标准 `.cheer.json` 写进剪贴板，再打开

```
liveglow://cheer/draft?sha256=<剪贴板文本的 SHA-256>[&bpm=<数字>&anchor=<数字>][&path=<百分号编码的路径>&source=<sha256>]
```

`bpm` 与 `anchor`、`path` 与 `source` 成对出现，取值规则同封套；没有拍子也没有社区文件时，链接与以前完全相同。早于这一版的映场只认不带参数的链接，收到带参数的链接时不做任何事（草稿仍在网页和剪贴板里，不会丢）；网页的提示里写了“映场没有反应请更新”。映场在正在播放这首歌时把拍子存为这首歌的手动拍子，否则把数字告诉用户；社区文件信息随本机副本保存，再从映场带回网页时还能“提交修改”。

## 代码

- 网页：`lib/handoff.js`（编码、解码、校验、映场链接），页面接线在 `site/editor/app.js`。
- 映场：`native/MiraNative/Sources/MiraStageHost/CheerDraftEnvelope.swift`（封套）与 `CheerDraftHandoff.swift`（链接）。
- 对照样例：`tests/fixtures/draft-handoff.json`（映场有同一份），由 `tools/make-handoff-fixtures.js` 生成；`from: "liveglow"` 的几条由映场的编码器写出（`MIRA_WRITE_HANDOFF_CASES=<文件>` 跑 `CheerDraftEnvelopeTests`，再 `node tools/make-handoff-fixtures.js <文件>` 并入）。
