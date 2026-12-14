# CheerBook 应援本

**网站 / Website**：[cheerbook.kozueginko.com](https://cheerbook.kozueginko.com/)（简体中文 · 日本語 · English · 한국어 共用这一个地址，按浏览器语言显示，可在页面的语言菜单里切换）　|　[English summary of this README](#english)

网站上的投稿指南、下架请求与隐私说明都有四种语言；仓库文档以中文为正本。

CheerBook 是偶像歌曲应援 / MIX 时间轴的社区库：什么时候喊 MIX、喊 call、哪位成员在唱、什么时候举灯，按秒记在一个 `.cheer.json` 文件里，大家通过 PR 投稿，任何人都可以下载使用。

- **只有时间轴，不含歌词**：文件里只有时间、口号、成员与署名，唱词由播放端从自己的歌词来源显示。
- **可免 GitHub 账号投稿**：网页表单由机器人代开 Pull Request，返回公开进度链接。只新增应援或专属 MIX 的普通 PR 通过检查后可自动入库；改动已有文件和通用 MIX 需人工审核。
- **格式公开**：`.cheer.json` 的格式说明、JSON Schema 与对照样例在 [`spec/`](./spec/)，以 CC0 公开，任何播放器或工具都可以实现。

CheerBook 与 [映场 Liveglow](https://github.com/alexpsz/liveglow)（Apple 芯片 Mac 上的音乐与视觉播放器）由同一位维护者发起，映场可以读取和制作这种文件；CheerBook 本身是独立项目，不隶属于任何偶像组合、事务所或音乐平台。

## 使用应援文件

1. 在[网站](https://cheerbook.kozueginko.com)或 [`cheers/`](./cheers/) 里按艺人、歌名找到文件，下载 `.cheer.json`。所有收录文件也列在网站的 [`index.json`](https://cheerbook.kozueginko.com/index.json) 中。
2. 在映场中打开“正在播放”侧栏的“应援”标签，点“导入…”选择文件。

文件按录音匹配（ISRC、Apple Music 编号，或歌名、艺人与时长）。导入时映场会显示它是否与正在播放的歌匹配；不匹配的文件也会保存，播放到匹配的录音时使用。同一首歌的现场版、长度不同的版本可能对不上。

## 在网页上制作

打开[制作应援](https://cheerbook.kozueginko.com/editor/)，不用安装任何软件：

1. **选择本地音频**：歌曲只在你的浏览器里播放，节拍也在浏览器里分析，不会上传。
2. **加载歌词**：粘贴或导入 LRC，或点“在线查找”从 [LRCLIB](https://lrclib.net) 查询（只发送歌名、艺人，以及已知的时长）。歌词只用来对时间，不会写进应援文件。
3. **边听边点**：按住成员按钮或数字键 1–9 记录演唱段落，M / C / N 记录 MIX、call、提示；右侧的通用 MIX 一点就插入并对齐到拍子；“✦ 推荐”会按歌词空位和节拍推荐 MIX，点了才会采纳。
4. **即时反馈**：每一下都会马上出现在歌词旁边，底部的应援带像播放时一样显示当前和下一条；格式问题和与歌词重合的文字在侧栏实时提示。
5. **保存与投稿**：草稿自动保存在这个浏览器里；“保存到本机”下载 `.cheer.json`，“分享 / 投稿”可免账号提交，也保留自行提 GitHub PR 的入口。

**没有音频也能做**：加载带时间的歌词（粘贴、导入 LRC，或“在线查找”选一条），点“播放”，歌词和应援就跟着页面自己的时钟走（没有声音）；还没填时长时，按选中的歌词记录或最后一句估出时长。也可以只填歌曲时长。可以直接在歌词行和前奏、间奏上添加应援，手填 BPM 或跟着心里的节奏敲 8 下来估。这样做出来的时间不会很准，请在“分享 / 投稿”的“制作说明”里写明没有对着音频校对。

**卡拉 OK 字幕**：在「更多 → 加载歌词」选择「导入卡拉 OK 字幕…」，打开带逐字时长的 ASS 文件，再点「使用这些歌词」。如果已有同曲同步歌词，编辑器会用匹配的句首校准字幕时间。已有应援打点和视频起点保留。同一转换器也可在命令行使用：

```sh
node tools/ass-to-lrc.js 字幕.ass 对照歌词.lrc > 逐字歌词.lrc
```

省略对照歌词时使用字幕原时间。

**对准时间**：在歌词旁点选一条 MIX 或 Call，按 T（或点“逐词跟拍”）：页面从前面一点开始播放，每喊一个词按一下空格，按满自动写回，Esc 取消，可以撤销。“这一条”里还能把它对齐到歌词空档，或把开始、结束、整条提前 / 推后 0.1 秒或一拍；“更多…”里可以把全部 MIX 一次对齐（逐词跟拍过的只调结尾）。没选中 MIX 或 Call 时，T 仍是“跟拍 8 下估 BPM”。

**喊成员的名字**：先在“成员”栏添加成员（名字写现场喊的叫法，如“レノン”），再点歌词行右侧的“＋”：“喊名字”在这一句唱完后喊一次（レノンー！），“名字 4 連”压着这一段喊 4 次（レーノン！×4）。喊谁取这一句标的演唱成员，没标就用当前成员。拉长的写法可以在“这一条”里改，改过后再给这位成员加时会沿用。

**跟着视频看、对着视频做**：点“贴视频链接…”，粘贴 YouTube 或 Bilibili 的完整链接。使用 YouTube 时，应援会跟随视频播放、暂停和拖动。需要校准时打开「对时」：载入了带时间的歌词，就在第一句开唱时点「对齐首句」；没有歌词，就在歌曲开始的位置点「设为起点」（指应援谱的 0:00，前奏也算在内）。Bilibili 的视频能放在页面里，但页面读不到它播到哪，所以在歌响起时点一下“开始”（载入了带时间的歌词时，也可以在第一句开唱时点「首句起跑」），再用“提前 / 推后 0.1 秒”微调；视频在别的网站或设备上播放时也可以这样手动对时。视频链接和对时位置默认只留在你的浏览器里；对好以后点“附带到这份应援”，视频的平台、编号和歌曲起点才会写进应援文件，别人打开分享的应援时，视频起点就已对好（可以撤销，也可以在“分享 / 投稿”里移除）。打开带视频的应援会直接连接视频网站，已选本地音频时会继续用音频。

网站上每份应援都有“在网页中播放”：不用音频就能按时间看应援；选择你自己的音频文件或贴一个视频链接，就能看着应援带跟着唱。从网站打开的应援改好后，“分享 / 投稿”可以直接提交对原文件的修改。

## MIX

[MIX 页](https://cheerbook.kozueginko.com/mix/)收录两种 MIX：

- **通用 MIX**：偶像现场通用的口号（内置 MIX 库，CC0，映场也内置这份库）。任何人都可以在[制作 MIX](https://cheerbook.kozueginko.com/editor/mix/?type=proposal) 页面提议新的通用 MIX，附上至少两个能看到它的公开网页；维护者审核后把它并入内置库，并入后网页编辑器的插入和推荐就能用，映场之后的版本会带上。
- **艺人专属 MIX**：某个组合或某首歌自己的口号，可以只用于指定的歌。在[制作 MIX](https://cheerbook.kozueginko.com/editor/mix/?type=artist) 页面填写后投稿，审核后公开；制作这位艺人的歌时，网页编辑器把它排在 MIX 库最前面，推荐也会用到。

文件格式见 [`mix/README.md`](./mix/README.md)。

## 隐私

网站不设访问统计。完整说明见网站的[隐私说明](https://cheerbook.kozueginko.com/privacy/)。免账号投稿会加载 Cloudflare Turnstile，并由服务端使用来源 IP 限流。制作页会加载应援对应的 YouTube、哔哩哔哩或 niconico 播放器，已选本地音频时除外。你也可以自己贴链接加载视频。YouTube 通过 YouTube API 服务播放，适用 YouTube 服务条款与 Google 隐私权政策。网页编辑器里选择的音频只在你的浏览器里播放和分析，不会上传；草稿保存在这个浏览器的本地存储里。在线查找歌词、或确认提交需要校对歌词的文件时，使用录音元数据向 LRCLIB 查询。投稿的昵称与自愿填写的公开联系方式会出现在文件及公开 PR 中；写进应援文件的视频（平台、视频编号与歌曲起点）也随文件公开。

## 投稿

先读[投稿指南](./CONTRIBUTING.md)。要点：

- 新增应援及艺人专属 MIX 检查通过可自动合并。改动已有文件和所有通用 MIX 均需人工合并。

- 每个人都可以发布自己制作的版本。同一首歌可以有多个版本，现场喊法、成员名 call 和参考视频都可以帮你打轴；参考链接选填。直接转载他人做好的文件时，写明开放许可或原作者的同意。
- 文件里**不能有歌词原文**；跟唱的那一句用“跟唱”（`echo`）标记。
- 可以在[网页编辑器](https://cheerbook.kozueginko.com/editor/)里做好后直接投稿，也可以用映场制作。
- 个人版本默认以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.zh-hans) 授权，也可以选 CC0 或 CC BY-SA 4.0；转载的文件按来源的许可或原作者同意的条件。

参考译文（中文为正本 · reference translations; the Chinese originals prevail）：日本語 [投稿ガイド](./docs/i18n/ja/CONTRIBUTING.md) · [フォーマット](./docs/i18n/ja/README.md) · [審査基準](./docs/i18n/ja/review.md)｜English [Contributing](./docs/i18n/en/CONTRIBUTING.md) · [Format](./docs/i18n/en/README.md) · [Review](./docs/i18n/en/review.md)｜한국어 [제출 안내](./docs/i18n/ko/CONTRIBUTING.md) · [형식](./docs/i18n/ko/README.md) · [심사 기준](./docs/i18n/ko/review.md)

## 下架

如果你是歌曲、编舞或应援法的权利人，或者某个文件是从你的作品转来的，请按[下架规则](./docs/takedown.md)提出，维护者在 7 天内处理，先下架再核实。

## 目录

| 路径 | 内容 |
| --- | --- |
| [`cheers/`](./cheers/) | 社区投稿的应援文件：`cheers/<艺人>/<歌名>/<文件名>.cheer.json` |
| [`mix/`](./mix/) | MIX 投稿：通用 MIX 提议（`mix/proposals/`，审核后由维护者并入内置库）与艺人专属 MIX（`mix/artists/<艺人>/`） |
| 网站的 [`index.json`](https://cheerbook.kozueginko.com/index.json) | 全部收录的应援文件与艺人专属 MIX 的索引（网站每次构建时生成，不存放在仓库里） |
| [`contributors.json`](./contributors.json) | 可核实的 GitHub 投稿账号（供人工审核原作者修改；免账号代投稿不登记机器人的身份） |
| [`spec/`](./spec/) | 格式说明、JSON Schema、对照样例与内置 MIX 库 |
| [`lib/`](./lib/)、[`tools/`](./tools/)、[`tests/`](./tests/) | 读取器、自动检查与网站生成（Node.js；读取器和网站不依赖第三方包，代码排版检查用 prettier） |
| [`site/`](./site/) | 网站的样式、脚本与图标；[`site/editor/`](./site/editor/) 是网页编辑器与 MIX 表单 |
| [`docs/`](./docs/) | 审核标准与下架规则 |

在本地运行检查（需要 Node.js 22 或更新版本）：

```sh
npm ci --ignore-scripts                  # 代码排版检查用的 prettier
npm ci --prefix worker --ignore-scripts  # 服务器使用的 JSON Schema 校验器
npm test          # 读取器对照 spec/ 的样例、社区规则与网站生成的测试
npm run check     # 检查 cheers/、mix/ 下的全部文件、MIX 库与代码排版
npm run site      # 生成网站到 _site/
```

投稿服务的 GitHub App、Turnstile、Worker 路由配置与测试见[维护者部署指南](./docs/submission-service.md)。

## 路线

1. **社区库**（现在）：格式说明、投稿与审核、自动检查、索引。
2. **映场接入**（计划中）：在映场里按正在播放的歌浏览、下载社区应援。
3. **网页编辑器**（已上线第一版）：在浏览器里选择本机音频、分析节拍并打轴，不上传音频，让没有 Mac 的人也能制作和投稿；MIX 提议与艺人专属 MIX 的投稿、免账号提交应援文件。以后加入 Mineradio 舞台作背景。

## 许可

| 内容 | 许可 |
| --- | --- |
| 代码、样式、界面文字与译文、文档（`lib/`、`site/`、`i18n/`、`docs/`、`tools/`、`worker/`、`tests/` 等，下面另列的除外） | [PolyForm Noncommercial 1.0.0](./LICENSE)：仅限非商业用途；分发任何一部分都要带上这份许可（全文或链接）和 [NOTICE.md](./NOTICE.md) 开头的两行 `Required Notice:` |
| 格式说明、Schema 与样例（`spec/`），格式说明的参考译文（`docs/i18n/*/README.md`） | [CC0 1.0](./spec/LICENSE) |
| 内置 MIX 库（`spec/mix-library.json`） | CC0 1.0，署名“应援圈传统” |
| 社区投稿（`cheers/`、`mix/artists/`） | 每个文件自己的许可：个人版本默认 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，转载的按来源许可或原作者同意的条件；见 `index.json` 中的 `license` |

署名要求：使用 CC BY / CC BY-SA 授权的文件时，请保留文件中的作者署名。

“CheerBook”名称和标志（`site/favicon.svg`、`site/og/`）保留所有权利：在自己的电脑上运行或原样复刻时可以带着，修改后另外发布请换名称和标志，可以如实写“基于 CheerBook”；官方只有网站 <https://cheerbook.kozueginko.com> 和 GitHub 仓库 <https://github.com/alexpsz/cheerbook>，见 [TRADEMARKS.md](./TRADEMARKS.md)。仓库历史里 `LICENSE` 还是 GPL-3.0-only 的版本按 GPL-3.0-only 授权。

---

## English

Website: <https://cheerbook.kozueginko.com>

CheerBook is a community library of cheer timelines for idol songs: when to shout a MIX or a call, which member is singing, when to raise light sticks, kept as `.cheer.json` files. Files carry timing, chants, members and credits only, never lyrics. Contributions arrive as pull requests and are checked automatically; the website's editor can send one without a GitHub account.

- The file format, its JSON Schema and reference samples are in [`spec/`](./spec/) (CC0, in Chinese).
- You can publish your own version of a cheer chart, or repost someone else's only under an open licence or with their consent. Your own versions default to CC BY 4.0.
- Anyone can propose a generic MIX for the built-in library, or contribute an artist's own MIX (optionally for some songs only). The web editor offers an artist's MIX once it is merged, and a generic MIX once a maintainer has reviewed it and added it to the library. See [`mix/README.md`](./mix/README.md).
- New cheer files and new artist MIX are merged automatically once the checks pass. Changes to existing files need the approval of the original author or a maintainer and are merged by hand, and every generic MIX (including proposals) is reviewed by hand. Contributions without a GitHub account are sent as pull requests by the site's bot under a public nickname.
- Rights holders can ask for removal under the [takedown rules](https://cheerbook.kozueginko.com/takedown/) ([Chinese original](./docs/takedown.md)), in any language; requests are handled within 7 days, removing first and checking afterwards.
- [Liveglow](https://github.com/alexpsz/liveglow), a music player for Apple silicon Macs, reads and makes these files. CheerBook is an independent project and is not affiliated with any idol group, agency or music platform.

Code, styles, interface text and documents are under the PolyForm Noncommercial License 1.0.0 (noncommercial use only; whatever you pass on under it must carry the licence, in full or as its link, and the two `Required Notice:` lines in [NOTICE.md](./NOTICE.md)); versions in the history whose `LICENSE` is still GPL-3.0-only stay under GPL-3.0-only. The name and logo are all rights reserved, and the only official places are the website <https://cheerbook.kozueginko.com> and the GitHub repository <https://github.com/alexpsz/cheerbook> ([TRADEMARKS.md](./TRADEMARKS.md)); the format, its reference translations (`docs/i18n/*/README.md`) and the built-in MIX library are CC0; each contribution carries its own licence (CC BY 4.0 for self-transcribed files unless they say otherwise).
