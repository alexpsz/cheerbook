# 应援文件格式 `.cheer.json`（liveglow-cheer 第 1 版）

本目录是映场（Liveglow）与 CheerBook 共用的应援 / MIX 文件公开规格：格式说明（本文）、JSON Schema、合成样例与期望结果、内置 MIX 库。映场、CheerBook 和其他读取方都以这里为准。权威副本是 [CheerBook 仓库](https://github.com/alexpsz/cheerbook)的 `spec/`，格式变更只在这里改；映场等读取方可以复制某一版使用。

- 许可：本目录全部文件为 CC0 1.0（见 [LICENSE](./LICENSE)）；读取它们的代码按各自仓库的许可：映场为 GPL-3.0-only，CheerBook 为 PolyForm Noncommercial 1.0.0。
- 实现：CheerBook（JavaScript，[`lib/cheer.js`](https://github.com/alexpsz/cheerbook/blob/main/lib/cheer.js)，为参考实现）跑本目录的全部样例；映场（Swift，[`CheerChart.swift`](https://github.com/alexpsz/liveglow/blob/main/native/MiraNative/Sources/MiraStageHost/CheerChart.swift) 中的 `CheerChart.parse`）按它复制的那一版跑同一组样例。实现与本文不一致时以本文与样例为准提出修正，不悄悄改任何一方。
- 第 1 版的格式语义已经固定（§11）；边界情况按 §14统一。

| 文件 | 内容 |
| --- | --- |
| `README.md` | 本说明 |
| `cheer.schema.json` | JSON Schema（2020-12），描述结构与能用 Schema 表达的规则 |
| `samples/valid/*.cheer.json` | 应当读取成功的合成样例 |
| `samples/invalid/*.cheer.json` | 应当被拒绝的合成样例 |
| `samples/expected.json` | 每个样例的期望结果（§12） |
| `samples/match-cases.json` | 歌曲匹配的期望结果（§8） |
| `mix-library.json` | 内置 MIX 库（§13） |
| `LICENSE` | CC0 1.0 |

## 1. 这是什么

一个 `.cheer.json` 文件描述**一首歌**的应援时间轴：什么时候喊 MIX、喊 call、哪位成员在唱、什么时候举灯，以及谁做的、来源和授权。文件**不含歌词**：唱词永远来自播放端自己的歌词来源，分享出去的文件只有时间、口号、成员与署名。

## 2. 文件

- UTF-8 编码的 JSON 对象；整个文件不超过 **512 KiB（524 288 字节）**。写文件时不加 BOM；读取时先去掉开头的 UTF-8 BOM（EF BB BF）。
- 扩展名 `.cheer.json`。
- 同一对象里**不得有重复的键**；读到重复键的文件无效（§6、§14）。
- 时间单位一律为**秒**（JSON 数字，可带小数）。
- 本文说的“字数”指 **Unicode 码位**个数：“é”写成一个码位（U+00E9）算 1，写成“e”加组合符（U+0301）算 2；一个组合表情按它包含的码位计。
- “空白”指以下集合（Unicode White_Space 属性的字符，加 U+200B 零宽空格与 U+FEFF）：U+0009–U+000D、U+0020、U+0085、U+00A0、U+1680、U+2000–U+200A、U+2028、U+2029、U+202F、U+205F、U+3000、U+200B、U+FEFF。所有首尾修剪都用这一个集合；“非空”指去掉首尾空白后还剩内容。
- “换行”指 U+000A–U+000D、U+0085、U+2028、U+2029。

最小的有效文件：

```json
{
  "format": "liveglow-cheer",
  "version": 1,
  "song": { "title": "合成曲目", "artist": "合成组合", "duration": 180 },
  "events": [],
  "credits": { "authors": [{ "name": "合成作者" }], "permission": "original" }
}
```

完整示例见 `samples/valid/full-fields.cheer.json`。

## 3. 字段

可选字段可以不写，也可以写 `null`，两者**完全相同**（必填字段不能写 `null`）。字数按 §2 计。

### 3.1 顶层

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `format` | 字符串 | 是 | 固定 `"liveglow-cheer"` |
| `version` | 整数 | 是 | 固定 `1`（写成 `1.0` 也可）；更高版本拒绝并提示更新（§11） |
| `song` | 对象 | 是 | §3.2 |
| `offset` | 数字 | 否 | 制作者对整条时间轴的校正，−10 ≤ offset ≤ 10，缺省 0；正值让事件提前（与歌词偏移同义） |
| `members` | 数组 | 否 | 成员表，最多 64 位，§3.3；缺省为空 |
| `events` | 数组 | 是 | 事件，§3.4；最多 2000 条（含不认识的种类） |
| `credits` | 对象 | 是 | 署名、来源与授权，§3.5 |
| `submittedBy` | 对象 | 否 | 投稿者公开署名。与作者条目使用相同的 `name`、可选 `url` 及校验规则。原作者仍列在 `credits.authors`；此署名不授予修改权。旧文件可以省略。 |
| `generator` | 字符串 | 否 | 制作工具名称，最多 64 字 |
| `language` | 字符串 | 否 | 内容语言：文件里应援文字（事件的 `text` 与 `name`）主要用的语言，写成 BCP 47 语言标签，§3.1.1；缺省为未标明 |
| `videos` | 数组 | 否 | 播放时可以对照的视频，最多 4 条（含不认识的平台），§3.6；缺省为空 |

#### 3.1.1 内容语言 `language`

- 说的是**应援文字**用哪种语言写，不是歌曲的语言，也不是播放端界面的语言：同一首日语歌，用日语写口号的文件写 `ja`，用中文写的写 `zh-Hans`。混用时写主要的一种。
- 取值是**可识别的标签**：格式正确（well-formed）的 [BCP 47](https://www.rfc-editor.org/info/bcp47) 语言标签，即 RFC 5646 的 `langtag`，或只有私用部分的 `x-…`；只用 ASCII 字母、数字和连字符 `-`，不区分大小写，最多 64 字；且不区分大小写地比较，同一个变体子标签（如 `1901`）不出现两次，同一个扩展单字符（如 `a`）不出现两次（`x` 之后的私用部分不查）。常用：`ja`、`ko`、`zh-Hans`、`zh-Hant`、`en`。
- 这是 BCP 47 的一个子集：不识别 RFC 5646 中不规则的旧式标签（如 `i-klingon`）与超过 64 字的标签（如很长的私用标签），也不核对子标签是否在 IANA 注册表里。
- `cheer.schema.json` 里的 `pattern` 是上面除“不重复”以外的规则（ECMA-262 语义）：**整个字符串**须与它匹配，前后不能多任何字符，包括结尾的换行；用 ICU、Python 等 `$` 会在末尾换行前匹配的正则引擎时，改用 `\z` 或另查结尾。
- **不是可识别的标签时不拒绝文件**：值写错（如 `ja_JP`、`日本语`、空字符串、重复的变体）或不是字符串（如 `["ja"]`），文件照常读取，给警告 `language`，这个值当作未标明（不显示、不参与筛选）。原因：第 1 版一直允许未知字段，加入本字段以前可能已有文件用同名键存了别的内容，旧读取方都能打开它们；把它们改为无效就是收紧限制（§11）。
- 会保存文件的读取方重新保存时，把这样的值当作未知字段**原样写回**（§14 第 7 条），不改写、不删除；分享给别人的文件不带它。社区库只收没有警告的文件，所以投稿里的 `language` 必须是可识别的标签。
- 读取成功后标签按 RFC 5646 §2.1.1 的习惯大小写给出（§6 第 10 步）：全部小写，但在第一个单字符子标签（如 `u`、`x`）之前，首个以外的两字母子标签（地区）大写、四字母子标签（文字）首字母大写，如 `ZH-hant-tw` → `zh-Hant-TW`。比较两个标签时按这个结果比较。
- 不写或写 `null`：未标明。读取方不得据此猜测语言，也不当作任何一种语言。按语言筛选时建议用 RFC 4647 的基本过滤：选 `zh` 也包含 `zh-Hans`、`zh-Hant`；未标明的文件不归入任何语言。
- 除上面的格式检查外，它不参与任何规则：时间轴、名字空位、拆词、歌曲匹配与授权都与它无关。

### 3.2 `song`：时间轴对应的录音

只存识别歌曲所需的元数据，不存歌词。

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `title` | 字符串 | 是 | 非空，最多 200 字 |
| `artist` | 字符串 | 是 | 非空，最多 200 字 |
| `duration` | 数字 | 是 | 打轴时那份录音的时长，0 < duration ≤ 7200 |
| `album` | 字符串 | 否 | 不校验 |
| `isrc` | 字符串 | 否 | 读取时去掉所有 `-` 与空白（§2 的集合），再把 ASCII 字母转大写；结果须为 2 个字母 + 3 个字母或数字 + 7 个数字（共 12 位，全部 ASCII），出现任何其他非 ASCII 字符即无效；读入后保存归一化的值 |
| `appleMusicID` | 字符串 | 否 | Apple Music 目录 ID，1–20 位数字 |

### 3.3 `members[]`：成员

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `id` | 字符串 | 是 | 1–32 位 `A–Z a–z 0–9 _ -`，文件内不重复 |
| `name` | 字符串 | 是 | 非空，最多 32 字 |
| `color` | 字符串 | 是 | `#RRGGBB`（十六进制，大小写均可） |

### 3.4 `events[]`：事件

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `start` | 数字 | 是 | ≥ 0 |
| `end` | 数字 | 是 | `end − start ≥ 0.05`（允许 1e-9 的舍入误差）；`end ≤ song.duration + 5` |
| `kind` | 字符串 | 是 | `mix`、`call`、`part`、`note`；其他值见 §4.5 |
| `text` | 字符串 | 视种类 | 口号或提示文字，可含名字空位（§5.1） |
| `members` | 字符串数组 | 视种类 | 成员 `id`，每个都必须在 `members` 表中 |
| `echo` | 布尔 | 否 | `true` 表示“跟唱这一句”（只用于 `call`） |
| `mixRef` | 字符串 | 否 | 只用于 `mix`：引用内置 MIX，`^[a-z0-9][a-z0-9:._-]{0,63}$`，如 `tradition:standard`；读取方不认识时照常显示 `text` |
| `steps` | 数字数组 | 否 | 只用于有文字的 `mix` / `call`：每个词从事件开始后第几秒喊起（§5.3） |
| `readings` | 对象 | 否 | 只用于有文字的 `mix` / `call`：每个词的读音（§5.4） |
| `tapped` | 布尔 | 否 | `true` 表示起点与逐词时间是边听边“逐词跟拍”得到的；只影响编辑器“对齐到歌词间隙”时是否移动起点。`false` 与不写相同 |
| `name` | 字符串 | 否 | 只用于 `mix` / `call`：制作者给这条起的名称，非空、最多 32 字、不含换行 |

事件可以重叠（成员段落和 call 常同时出现），顺序任意；读入后按 `start`、再按 `end`、再按原顺序排序。

### 3.5 `credits`：署名、来源与授权

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `authors` | 数组 | 是 | 每项 `{ "name": 字符串, "url"?: 字符串 }`；`name` 非空、最多 64 字；`url` 见下。**分享出去的文件至少一位作者**（只存在本机的副本可以为空，见 §6） |
| `sources` | 数组 | 否 | 每项 `{ "kind", "title"?, "url"?, "retrieved"? }`；`kind` 为 `self`（自己听写打轴）、`call-sheet`（粉丝 call 表）、`video`（视频）、`official`（官方应援法）、`other`；`title` 最多 120 字；`retrieved` 为日历上存在的日期 `YYYY-MM-DD` |
| `references` | 数组 | 否 | 制作者可列出参考视频、现场记录等，格式与 `sources` 相同。参考资料不参与 §9 的分享判断。转载他人已制作的时间轴仍按 §9 填写 `sources` 和 `permission` |
| `permission` | 字符串 | 是 | 授权状态，§9 |
| `license` | 字符串 | 视情况 | `permission` 为 `open-license` 时必填且非空，如 `CC-BY-4.0` |
| `note` | 字符串 | 否 | 说明，最多 200 字 |

链接（`authors[].url`、`sources[].url`、`references[].url`）必须以 `http://` 或 `https://` 开头（大小写不限），并能解析为 URL（§14 第 4 条）。

### 3.6 `videos[]`：对好时的视频

制作者对时用过、播放时可以对照着看的视频。每条只存平台、编号和起点，不存网址，也不存任何自由文字（标题、说明都不存）；播放端由平台和编号自己拼出原站链接或官方内嵌播放器。

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `platform` | 字符串 | 是 | `youtube`、`bilibili` 或 `niconico`；其他值见下文“不认识的平台” |
| `id` | 字符串 | 是 | `youtube`：11 位编号 `^[A-Za-z0-9_-]{11}$`；`bilibili`：BV 号 `^BV[0-9A-Za-z]{10}$`（不收 av 号）；`niconico`：`sm`、`so` 或 `nm` 加编号 `^(?:sm\|so\|nm)[1-9][0-9]{0,11}$`（不收频道或直播的其他编号） |
| `page` | 数字 | 否 | 只用于 `bilibili`：分 P，1–1000 的整数，缺省 1 |
| `start` | 数字 | 否 | **歌曲的 0 秒出现在视频的第几秒**，−7200 ≤ start ≤ 86400，缺省 0 |
| `kind` | 字符串 | 否 | 视频是什么：`mv`（MV）、`audio`（只有音频或静态画面）、`performance`（舞蹈或表演版）、`live`（现场）、`other` |

- **`start` 的含义**：视频播到 `start` 秒时，歌曲（`song` 描述的那份录音）正好在 0 秒。用这个视频播放时，`应援时间 = 视频位置 − start + 文件 offset + 用户偏移`（§8）。`start` 为负表示视频从歌曲中途开始（或录音开头比视频多出一段）。视频位置小于 `start` 时**还没进歌**：播放端不显示放在 0 秒的应援，倒计时照常走，不把这段时间当成歌曲的 0 秒。`start` 只在用这个视频播放时生效；文件的 `offset` 对所有播放方式都生效。
- **只能对一个起点**：视频与录音须是同一版本（同样的速度、没有剪辑）。现场版、短版、中间插了剧情的视频对不上一个起点，不写进这份文件。
- `videos` 用于跟随播放。自己记录的时间轴可在 `credits.references` 中列出参考过的视频；转载他人时间轴时在 `credits.sources` 中列出原谱来源（§9）。
- **同一个视频只写一条**：`platform` 与 `id` 相同（`bilibili` 另须 `page` 相同，缺省按 1）的两条指向同一个视频，后一条是错误 `duplicateVideo`。
- **第 1 版里新增的平台**：`niconico` 是在第 1 版发布后加入的。之前的读取方把它当作不认识的平台跳过，它们能打开的文件现在也必须能打开。所以 `niconico` 条目违反上表任何一条规则（编号、分 P、起点、种类），或与前面一条指向同一个视频时，**不报错**：这一条被跳过，并给出警告 `unusableVideo`（`detail` 是它违反的第一条规则的问题代码，如 `videoID`），文件照常读取。社区库不收有警告的文件（§7），所以投稿与新写出的文件仍须完全符合规则。JSON Schema 对 `niconico` 条目也只检查字段类型。
- **不认识的平台**：`platform` 不是 `youtube`、`bilibili`、`niconico` 的条目被**跳过**，并给出警告 `unknownPlatform`；文件照常读取。被跳过的条目只检查字段类型（`platform`、`id` 为字符串，`page`、`start` 为数字，`kind` 为字符串），不检查编号、分 P、起点与种类，但计入 4 条上限，也在问题编号中占位。这为以后在第 1 版里增加平台留出余地（§11）：`niconico` 就是这样加进来的（2026-12），只认得 `youtube`、`bilibili` 的旧读取方照旧把它当作不认识的平台跳过。
- **连接平台的时机**：读取方不得因为文件里有 `videos` 就去连接视频平台（取封面、标题或时长都不行）；只有使用者明确要求加载某个视频时才连接。

## 4. 事件种类

| 种类 | 含义 | `text` | `members` |
| --- | --- | --- | --- |
| `mix` | MIX 口号 | 必填，非空，最多 120 字 | 可选 |
| `call` | call | 二选一：文字（必填、非空、最多 60 字），或 `echo: true` 且不写文字 | 可选 |
| `part` | 成员演唱段落 | **不许有** | 必填，至少一位 |
| `note` | 提示（举灯、跳、换色等） | 必填，非空，最多 60 字 | 可选 |

### 4.1 跟唱 `echo`

`echo: true` 只能用于 `call`，且不能同时写 `text`：跟唱的那一句由播放端从自己的歌词来源显示，文件里不写原文。`echo: false` 与不写相同，任何种类都可以写。

### 4.2 成员段落 `part`

唱词来自播放端的歌词，所以 `part` 不带文字；播放端用 `part` 给歌词行标出演唱成员（与歌词行重叠最长的段落）。

### 4.3 MIX 与 call 的名称

倒计时“下一条：…”和无障碍朗读用下面第一个适用的名称（参考实现 `lib/editor.js` 的 `eventTitle`）：

1. `echo: true` 的 call 显示“跟唱”；
2. 有 `name` 时用它（去掉首尾空白）；
3. 对应到内置 MIX 库的条目时用库里的名称：先看 `mixRef`，没有 `mixRef`（或库里没有这一条）时，`text` 与某个库条目的 `text` 完全相同也算；
4. 否则 MIX 显示前两个词（§5.2，名字已填入），超过两个词时加“…”；call 显示“Call：”、提示显示“提示：”，后接前 8 个字，超过时加“…”；没有文字时只显示“MIX”“Call”或“提示”。

### 4.4 不认识的种类

`kind` 不是上面四种之一的事件被**跳过**，并给出警告 `unknownKind`；文件照常读取。被跳过的事件只检查字段类型（`start`、`end` 为数字，`text` 为字符串……），不检查时间、成员与文字规则，但计入 2000 条上限，也在问题编号中占位（§7）。这为以后在第 1 版里增加新的事件种类留出余地（§11）。

## 5. 文字、拆词与逐词数据

### 5.1 名字空位

`text` 中：

- `{name}`：填入这条事件 `members` 的名字，多位成员用“・”连接。用了 `{name}` 的事件必须有 `members`。
- `{name:<成员 id>}`：填入指定成员的名字，该 id 必须在成员表中。
- `{{`、`}}`：花括号本身。
- 其他任何花括号写法都是错误（如 `{nam}`、单独的 `}`）。

通用 MIX 因此可以套用到任何组合。等价的正则（整段匹配）：`^(?:[^{}]|\{\{|\}\}|\{name(?::[^{}]+)?\})*$`。

### 5.2 拆词

`steps` 与 `readings` 都按词对应。一段文字按下面的规则拆成词（与参考实现 `lib/cheer.js` 的 `words` 一致）：

1. 从头逐字读，遇到“！”（U+FF01）或“!”（U+0021）就在它之后切开，切出的这段去掉首尾空白（§2 的集合）。
2. 如果这段开头是右括号“）”或“)”而前面已有词，把这些括号依次移到前一个词末尾（`（合成！）甲！` → `（合成！）`、`甲！`）。
3. 剩下的部分非空就成为一个词。
4. 最后一个“！”之后的余下文字同样去掉首尾空白：全是右括号且前面有词时并入最后一个词，否则（非空时）成为最后一个词。

没有“！”的文字是一个词。名字空位按原样留在词里。

### 5.3 逐词时间 `steps`

- 只用于有文字的 `mix` / `call`（不能用于 `echo` 的 call）；
- 个数等于词数，词数为 1–64；
- 严格递增，每项 ≥ 0 且 < `end − start`。

不写时，播放端在事件时长内均分。

### 5.4 读音 `readings`

`{ "kana"?: [字符串…], "romaji"?: [字符串…] }`：每个词的平假名与平文式罗马音，不含“！”与括号；某一项可以是空串（这个词没有读音）；`{name}` 照文字保留为空位。

读音“对得上”指：事件是有文字的 `mix` / `call`（不是 `echo`），至少写了一种列表，写了的列表个数都等于词数，每项最多 120 字、不含换行。**对不上只给警告 `readings`，文件照常读取**，这一条的读音被丢弃，播放端按文字重新生成。只写一种列表时，另一种由播放端生成。

## 6. 校验规则与读取顺序

读取一个分享来的文件按以下顺序进行，前七步任何一步失败即停止：

1. 大小超过 524 288 字节（按原始字节计，含 BOM）→ `tooLarge`。然后去掉开头的 UTF-8 BOM。
2. 不是 JSON，或顶层不是对象 → `notJSON`。
3. 任何对象里有重复的键（键按转义还原后的码位比较：`"text"` 与 `"\u0074ext"` 相同，预组合与分解写法的“é”不同）→ `duplicateKey`，只报文件中第一个重复处。
4. `format` 不是 `"liveglow-cheer"`（含缺失）→ `wrongFormat`。
5. `version` 缺失、不是数字、是布尔或不是整数 → `malformed`；是其他整数 → `unsupportedVersion`。
6. 扫描整个文件：任何层级的对象里有歌词键（§10）→ 每个一条 `lyricField`；嵌套超过 8 层 → `tooDeep`（顶层对象为第 0 层，每进入一层对象或数组加一）。
7. 按 §3 检查结构与类型：缺必填字段、类型不对、枚举值不在列表中（`permission`、`sources[].kind`、`references[].kind`）→ `malformed`（只报第一个）。`videos[].platform` 与 `videos[].kind` 在这一步只检查是字符串；`language` 在这一步不检查。
8. 跳过不认识种类的事件（§4.4，警告）与不认识平台的视频（§3.6，警告）；`language` 不是可识别的标签时忽略它（§3.1.1，警告）。
9. 按 §3–§5 检查其余规则，列出全部错误与警告。有任何错误即拒绝。
10. 读取成功：丢弃对不上的读音，事件排序，`isrc` 归一化，可识别的 `language` 改为习惯大小写（§3.1.1）。

只存在本机的副本（读取方自己保存的文件）除“至少一位作者”外规则相同。

`cheer.schema.json` 能表达第 4–7 步与第 9 步中的大部分规则。以下规则 Schema **无法表达**，读取方须另外实现：文件大小、BOM、重复键、嵌套深度、链接能否解析、成员 id 不重复、事件与空位引用的成员存在、`end − start ≥ 0.05`、`end ≤ duration + 5`、`{name}` 需要成员、`steps` 的个数 / 递增 / 时长内、`readings` 是否对得上（警告）、`retrieved` 是否为真实日期，`original` 而引用他人材料的警告，以及 `videos` 的这几条：条数上限计入不认识的平台、不认识平台的条目只查类型（Schema 只在平台认识时检查编号、分 P、起点与种类）、同一个视频不得写两条，以及 `language` 的变体与扩展单字符不重复（§3.1.1）。另外 `language` 上 Schema 比读取器严：Schema 描述的是写对的文件，`language` 不是字符串或不符合 `pattern` 时 Schema 不通过，读取器只给警告并照常读取。

## 7. 原因代码

每个问题有代码 `code`、位置 `path`，部分有附带值 `detail`。`path` 用点分隔键、方括号写下标，如 `events[3].text`、`credits.sources[0].url`；`""` 表示整个文件。`events[i]` 一律按文件中的原始顺序编号（被跳过的不认识种类也占位）。

**错误**（文件被拒绝）：

| 代码 | detail | path | 含义 |
| --- | --- | --- | --- |
| `tooLarge` | | `""` | 超过 512 KiB |
| `notJSON` | | `""` | 不是 JSON 对象 |
| `duplicateKey` | 键名 | 重复的键的位置 | 同一对象里有重复的键 |
| `wrongFormat` | | `format` | 不是本格式 |
| `unsupportedVersion` | 版本号 | `version` | 更新的版本 |
| `malformed` | | 出错的位置 | 缺字段或类型不对 |
| `lyricField` | 键名（原样） | 键的位置 | 带有歌词键 |
| `tooDeep` | | `""` | 嵌套超过 8 层 |
| `songTitle` / `songArtist` | | `song.title` / `song.artist` | 空或超过 200 字 |
| `songDuration` | | `song.duration` | 不在 (0, 7200] |
| `isrc` | | `song.isrc` | ISRC 格式不对 |
| `appleMusicID` | | `song.appleMusicID` | 不是 1–20 位数字 |
| `offset` | | `offset` | 超过 ±10 |
| `generator` | | `generator` | 超过 64 字 |
| `tooManyMembers` | | `members` | 超过 64 位 |
| `memberID` | | `members[i].id` | id 格式不对 |
| `duplicateMember` | | `members[i].id` | id 与前面的成员重复 |
| `memberName` | | `members[i].name` | 空或超过 32 字 |
| `memberColor` | | `members[i].color` | 不是 `#RRGGBB` |
| `tooManyEvents` | | `events` | 事件超过 2000 条（含不认识的种类） |
| `eventTime` | | `events[i]` | 开始早于 0，或短于 0.05 秒 |
| `eventPastSongEnd` | | `events[i].end` | 结束晚于歌曲时长 + 5 秒 |
| `unknownMember` | 成员 id | `events[i].members` 或 `events[i].text` | 引用了成员表中没有的成员 |
| `partWithoutMember` | | `events[i].members` | `part` 没有成员 |
| `textRequired` | | `events[i].text` | 缺文字或文字为空 |
| `textForbidden` | | `events[i].text` | `part` 带了文字 |
| `textTooLong` | 上限（120 或 60） | `events[i].text` | 文字太长 |
| `echo` | | `events[i].echo` | `echo: true` 用在 call 以外，或同时写了文字 |
| `slot` | | `events[i].text` | 花括号写法不对 |
| `slotWithoutMember` | | `events[i].text` | 用了 `{name}` 但这条没有成员 |
| `mixRef` | | `events[i].mixRef` | 用在 MIX 以外，或格式不对 |
| `steps` | | `events[i].steps` | §5.3 任一条不满足 |
| `eventName` | | `events[i].name` | 用在 MIX / call 以外，或空、超长、含换行 |
| `authorMissing` | | `credits.authors` | 分享的文件没有作者 |
| `authorName` | | `credits.authors[i].name` | 空或超过 64 字 |
| `url` | | `…url` | 不以 http:// / https:// 开头，或不能解析为 URL |
| `retrievedDate` | | `credits.sources[i].retrieved` 或 `credits.references[i].retrieved` | 不是真实日期 `YYYY-MM-DD` |
| `sourceTitle` | | `credits.sources[i].title` 或 `credits.references[i].title` | 超过 120 字 |
| `licenseRequired` | | `credits.license` | `open-license` 却没写许可名称 |
| `note` | | `credits.note` | 超过 200 字 |
| `tooManyVideos` | | `videos` | 视频超过 4 条（含不认识的平台） |
| `videoID` | | `videos[i].id` | 编号不符合该平台的格式 |
| `videoPage` | | `videos[i].page` | 用在 `bilibili` 以外，或不是 1–1000 的整数 |
| `videoStart` | | `videos[i].start` | 不在 −7200 到 86400 之间 |
| `videoKind` | | `videos[i].kind` | 不是 `mv`、`audio`、`performance`、`live`、`other` 之一 |
| `duplicateVideo` | | `videos[i]` | 与前面的一条指向同一个视频 |

**警告**（文件照常读取）：

| 代码 | detail | path | 含义 |
| --- | --- | --- | --- |
| `unknownKind` | 种类名 | `events[i].kind` | 跳过了不认识的事件 |
| `readings` | | `events[i].readings` | 读音对不上，已丢弃 |
| `derivedMarkedOriginal` | | `credits.permission` | 标为原创但来源里有他人材料，只在本机使用 |
| `unknownPlatform` | 平台名 | `videos[i].platform` | 跳过了不认识的视频平台 |
| `unusableVideo` | 违反的规则代码 | `videos[i]` | 跳过了第 1 版里新增平台（`niconico`）上不合规则的视频条目（§3.6） |
| `language` | | `language` | 内容语言不是可识别的标签（§3.1.1），已忽略，当作未标明 |

映场另有两个与文件内容无关、在导入导出时对照当前歌词产生的警告：`lyricOverlap`、`lyricsUnchecked`（§10）。

## 8. 歌曲匹配

播放端用下面的规则判断一个文件是否属于正在播放的录音（参考实现 `lib/cheer.js` 的 `matchSong`）：

1. 两边都有非空 ISRC（按 §3.2 归一化后比较）：相同即匹配（强度 `isrc`），不同即**不匹配**——不同的 ISRC 是不同的录音（如现场版）。
2. 否则文件的 `appleMusicID` 非空且与正在播放的相同：匹配（强度 `catalog`）。不同不否决（各地区目录编号不同），继续第 3 步。
3. 否则比较元数据：标题与艺人各自归一化后相等且非空，两边时长都大于 0，且时长差 ≤ max(3 秒, 正在播放时长 × 1.5%)，即匹配（强度 `metadata`）。归一化：去掉 `<…>` 标签；忽略大小写、变音符号与全半角；只保留字母、数字与组合标记（Unicode L、M、N 类）。

一首歌有多份文件时，按强度（`isrc` > `catalog` > `metadata`）、再按导入时间取最新；用户可以手动换。`samples/match-cases.json` 列出了对照用例。

时间换算：`应援时间 = 播放位置 + 文件 offset + 用户偏移`。用户偏移由播放端按歌保存（映场为 ±5 秒、0.1 秒一档），不写进文件。用 `videos` 里的视频播放时，播放位置是 `视频位置 − start`（§3.6）。

## 9. 授权状态与分享

| `permission` | 含义 | 能否分享 |
| --- | --- | --- |
| `original` | 制作者自己记录、校准的版本，可附参考资料 | 可以；但 `sources` 里有 `self` 以外的来源时给警告并只在本机使用 |
| `open-license` | 来源有明确的开放许可（`license` 写明） | 可以，保留署名 |
| `consented` | 原作者或官方同意转载 | 可以，保留署名 |
| `public-only` | 转载的原谱仅公开可见 | 只在本机使用 |
| `official` | 官方应援法，未明确允许转载 | 只在本机使用 |
| `unknown` | 未标明 | 只在本机使用 |

“只在本机使用”的文件仍然是有效文件，可以读取和使用；播放端只是不把它当作可分享的文件导出。`references`（§3.5）和 `videos`（§3.6）不影响能否分享。

## 10. 不含歌词原文

分享的文件不得包含歌词原文。分三层保证：

1. **格式层（文件有效性的一部分）**：任何层级的对象里，键名转成小写后是 `lyrics`、`lyric`、`lrc`、`yrc`、`krc`、`qrc`、`tlyric`、`lines`、`words` 之一即拒绝（`lyricField`），未知字段里也一样；`part` 不许有文字；每段文字有长度上限。注意“K”（U+212A 开尔文符号）转小写是“k”。
2. **内容层（播放端在导入与导出时做，不属于文件有效性）**：把事件文字、读音与 `credits.note` 和当前已载入的歌词逐行比对：两边都按 §8 的方式归一化，名字空位去掉，中日韩字（U+2E80 及以上）计 2、其他计 1，两段共有一段权重 ≥ 8 的连续字符（约 4 个汉字或 8 个字母）即判为重合（`lyricOverlap`），须改写后才能分享。没有歌词可比对时给 `lyricsUnchecked`，分享前须制作者确认。
3. **表达层**：跟唱用 `echo: true`，不写原文。

## 11. 版本规则

- `version` 是整数。读取方只认自己支持的版本；遇到更高的版本拒绝读取并提示更新（`unsupportedVersion`），不尝试猜测。
- 第 1 版之内**只增加可选字段**（`steps`、`readings`、`tapped`、`name`，以及 2026-12 加入的顶层 `videos` 与 `language` 都是这样加入的）：新字段缺省时的行为必须与没有它的旧读取方一致；不改变已有字段的含义，不收紧已有限制，不新增必填字段。新的事件种类也可以在第 1 版内加入，旧读取方会跳过它（§4.4）。
- 旧文件永远照常读取：没有新字段的文件按缺省行为显示。
- 未知字段：读取时忽略，但仍受歌词键、重复键与嵌套深度检查。**重新保存或导出时原样保留**（§14 第 7 条），让新文件经旧版播放端保存也不丢内容。新增字段不得使用歌词键作名称。
- 旧读取方遇到 `videos`：把它当未知字段忽略。不保留未知字段的旧版映场（2026-12 以前的版本）重新保存时会丢掉它，时间轴本身不受影响。
- 旧读取方遇到 `language`：同样当未知字段忽略，读到的时间轴与没有它时完全相同；保留未知字段的读取方重新保存时原样写回（§14 第 7 条），不保留未知字段的读取方（2026-12 以前的映场与 CheerBook 网页编辑器）重新保存时会丢掉它。`language` 不是歌词键。反过来，加入本字段以前用同名键存了别的值的文件，新读取方照常读取，只给警告（§3.1.1）。
- 需要改变含义、收紧限制或增加必填项时，升为第 2 版；第 2 版的说明须写明如何读取第 1 版文件。

## 12. 对照样例

`samples/expected.json` 的 `samples` 列出每个样例：

| 字段 | 含义 |
| --- | --- |
| `file` | 相对 `samples/` 的路径 |
| `description` | 样例检验的是什么 |
| `valid` | 作为分享来的文件读取，是否成功 |
| `errors` | 失败时的全部错误：`{ code, path, detail? }` |
| `warnings` | 成功时的全部警告 |
| `sharing` | 成功时能否分享：`shareable` 或 `localOnly` |
| `eventStarts` | 成功时读入的事件（已跳过不认识的种类、已排序）的 `start` |
| `isrc` | 成功时归一化后的 ISRC（只在相关样例中给出） |
| `language` | 成功时按习惯大小写给出的内容语言（§3.1.1）；文件没有内容语言时不给出 |
| `schema` | 只用 `cheer.schema.json` 校验是否通过；`null` 表示文件不是 JSON。用于检查 Schema 本身，不代替第 6 节的完整规则 |

`errors` 与 `warnings` 按集合比较，不比较顺序。实现须让每个样例的 `valid`、`errors` / `warnings`、`sharing`、`eventStarts`，以及给出时的 `isrc` 与 `language` 都与清单一致；对照测试为 CheerBook 的 [`tests/cheer.test.js`](https://github.com/alexpsz/cheerbook/blob/main/tests/cheer.test.js)（JavaScript 读取器）与 [`tests/submission-worker.test.js`](https://github.com/alexpsz/cheerbook/blob/main/tests/submission-worker.test.js)（投稿服务用的 Schema 校验）；映场的 [`CheerSpecTests.swift`](https://github.com/alexpsz/liveglow/blob/main/native/MiraNative/Tests/MiraStageHostTests/CheerSpecTests.swift)（Swift 读取器）与 [`tests/cheer-spec.test.js`](https://github.com/alexpsz/liveglow/blob/main/tests/cheer-spec.test.js)（Schema）跑的是它复制的那一版。

样例只用合成内容：曲名、组合、成员、作者与口号都是编造的，链接只用 `example.com`，不含任何真实歌词或账号数据。

## 13. 内置 MIX 库 `mix-library.json`

偶像现场通用的 MIX 与 call，按“应援圈传统”署名，CC0。只收多个独立公开页面交叉核对为通用的口号，不收某个组合专属的口号；不照搬任何网站的分类、顺序或说明。新条目由社区在 CheerBook 提议（`mix/proposals/`，见 CheerBook 仓库的 `mix/README.md`），审核合并后追加到 `entries` 末尾；已有条目的编号与来源代码不变。

| 字段 | 含义 |
| --- | --- |
| `format` / `version` | `"liveglow-cheer-mix-library"` / `1` |
| `license` | `"CC0-1.0"` |
| `credit` | 署名“应援圈传统” |
| `retrieved` | 来源页面的读取日期 |
| `sources` | 来源代码 → 页面地址 |
| `entries[]` | 条目，顺序即显示顺序 |

文件头的规则：`format`、`version` 如上；`license` 必须是 `"CC0-1.0"`；`credit` 非空；`retrieved` 是真实日期；`sources` 至少一项，每个地址都是 http / https 链接。任何一条不满足，整份库不加载。

每个条目（除注明“可选”外都必填）：

| 字段 | 规则 |
| --- | --- |
| `id` | `^[a-z0-9][a-z0-9._-]{0,53}$`（这样 `tradition:<id>` 仍是合法的 `mixRef`），在库内唯一；事件用 `mixRef: "tradition:<id>"` 引用 |
| `name` | 名称，非空 |
| `kind` | `mix` 或 `call` |
| `text` | 插入时的日文原文，非空，`{name}` 为成员空位；按原样插入后必须是有效事件：名字空位合法（§5.1），长度不超过该种类的上限（§4） |
| `romaji` | 整句罗马音（显示用），非空 |
| `bars` | `[最少, 最多]` 小节数（约数），整数且 1 ≤ 最少 ≤ 最多；推荐按范围匹配，插入取下限 |
| `positions` | 常见位置，取自 `intro`（前奏）、`afterMix`（接在 MIX 后）、`interlude`（间奏）、`chorusLead`（副歌前）、`outro`（尾奏）、`verse`（有人唱时）；空数组表示不参与自动推荐 |
| `sources` | 来源代码，至少两个且不重复，都在文件头的 `sources` 中 |
| `note` | 可选，用法说明 |
| `readings` | 人工核对的每词平假名与罗马音，`kana` 与 `romaji` 两种都必须有，且按 §5.4 对得上 |
| `readingNote` | 可选，无词典可查的读音说明 |
| `retrieved` | 可选，这一条的来源页面的读取日期（真实日期 `YYYY-MM-DD`）；不写时为文件头的 `retrieved`。社区提议并入的条目都写这个字段 |

不合规的条目被跳过，其余条目照常使用。映场把它钉住的那一版打包进 App（`Contents/Resources/cheer-mix-library.json`，构建时核对与映场仓库 `spec/cheer/` 中的副本逐字节相同）读取；文件或条目被拒绝时，原因写入系统日志（分类 `Cheer`，只记文件名、条目 id 与违反的规则）。

## 14. 边界规则

以下七条是写规格时发现各实现天然不同的边界，现已定为唯一规则；映场照此实现，网页版与其他读取方也须照此实现，每条都有对照样例。正常文件不受影响。

1. **长度按码位**：所有字数上限按 Unicode 码位计（§2）。JavaScript 用 `[...text].length` 或逐码位计数，不要用 `text.length`（UTF-16 单元）或 `Intl.Segmenter`（字素）。样例：`valid/text-combining-at-limit`、`invalid/call-text-combining-too-long`。
2. **一个空白集合**：所有首尾修剪（是否为空、拆词、ISRC 去空白）都用 §2 的集合：Unicode White_Space 加 U+200B、U+FEFF。JavaScript 的 `trim()` 与 `\s` 不含 U+0085、U+200B，不能直接使用。样例：`valid/whitespace-set`、`invalid/blank-title-bom`、`invalid/blank-artist-nel`、`invalid/blank-artist-zero-width-space`。
3. **`null` 等同缺省**：可选字段写 `null` 与不写完全相同（§3）。样例：`valid/null-optional`。
4. **链接与 ISRC**：链接以 `http://` 或 `https://`（大小写不限）开头且能解析为 URL 即可（§3.5）；ISRC 只接受 ASCII 字母数字，去掉连字符与空白后把 ASCII 字母转大写，剩下任何非 ASCII 字符即无效（§3.2）。样例：`valid/link-forms`、`invalid/link-unparseable`、`invalid/link-bad-port`、`valid/isrc-spaced`、`invalid/isrc-non-ascii`。
5. **重复键与 BOM**：写文件不得有重复键；读到重复键即无效（`duplicateKey`）。JSON 解析器通常不报重复键（`JSON.parse` 取最后一个），读取方须在解析前另行检测：键按转义还原后的码位比较，报文件中第一个重复。读取前去掉开头的 UTF-8 BOM。样例：`invalid/duplicate-key-root`、`invalid/duplicate-key-escaped`、`valid/bom-prefixed`。
6. **事件编号与上限**：问题里的 `events[i]` 一律按文件中的原始顺序编号，被跳过的未知种类也占位；2000 条上限计入全部事件。样例：`invalid/unknown-kind-then-error`、`invalid/too-many-events-with-unknown`。
7. **重新保存保留未知字段**：读取方重新保存或导出一个读进来的文件时，原样保留它不认识的内容：顶层与每个已知对象（`song`、成员、事件、`readings`、`credits`、作者、来源、参考资料、`submittedBy`、视频）里的未知键，不认识种类的事件（§4.4），以及不认识平台的视频（§3.6）。“原样”指值不变：键的顺序、缩进与数字写法可以按写出方的规则重排（映场按键名排序，`1.0` 写成 `1`），超出双精度的数字可能失去精度；未知键的值是 `null` 时照样写出，已知可选字段的 `null` 仍等同不写（§3），写出时省略；写 `[]` 的可选数组与不写相同，写出时也可以省略。歌词键、重复键与嵌套深度的检查照旧，但保留下来的文字没有经过内容层的歌词核对（§10 第 2 条），所以**分享给别人的文件**（导出分享、投稿）只写本规格里的字段，不带保留的未知内容；社区投稿服务也只收这些字段。会保存文件的读取方都应这样做，至少保留不认识的顶层字段。映场照此实现（本机保存保留，分享导出不带）；CheerBook 网页编辑器保留不认识的顶层字段与不可识别的 `language` 值（保存到本机、交给映场的草稿），已知对象里的未知键、不认识种类的事件与不认识平台的视频仍不保留。不认识种类的事件与起止相同的已知事件之间保持文件中的先后。已知局限：同一对象里两个只差 Unicode 规范等价写法的未知键（如预组合的“é”与“e”加 U+0301），按 §6 第 3 步是两个不同的键，但映场重新保存后只剩其中一个；这只影响未知字段，样例不收这种情况。样例：`valid/unknown-fields-saved`（映场读入再保存逐字节不变）。

仍需注意的一点：“能解析为 URL”由各平台的 URL 解析器判断（映场为 Foundation `URL(string:)`，网页为 WHATWG `new URL()`），两者对极少数畸形链接（如只有 `https://`、主机名中带反斜杠）结论不同；样例只收两者一致的情况。
