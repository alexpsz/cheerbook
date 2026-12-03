# 启用免账号投稿

制作页和应援文件仍由现有 Cloudflare Pages 项目发布。投稿 API 是独立的 Cloudflare Worker，仅使用同域 `/api/submissions` 和 `/api/submissions/config`。GitHub 上的 PR 是唯一入库入口。实际启用前，保存到本机、自行提 PR 和在映场中打开都可继续使用。

## 1. 安装专用 GitHub App

在 GitHub 的 Settings → Developer settings → GitHub Apps → New GitHub App 注册一个仅此账号安装的 App，主页填写 CheerBook 正式首页。关闭 Webhook 和用户授权，不需要回调、客户端密钥或用户令牌。Repository permissions 仅给 Contents 和 Pull requests 各 Read and write，Metadata 保留默认只读。无组织、账号或其他仓库权限。安装时选 Only select repositories，只勾选 `alexpsz/cheerbook`。记录设置页的 App ID 和安装页面地址中的 Installation ID。在 App 的 Private keys 下 Generate a private key，将下载的 PEM 保存在自己的密钥管理位置。[GitHub 注册说明](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)

机器人仅向专用投稿分支写入文件、创建 PR。不给 App 绕过 main 保护的权限。GitHub 的 Contents 写入权限按仓库授权；保护 main 需要同时在仓库侧配置。机器人署名不能用来认定本次修改的原作者。可选 GitHub 登录将来可另外接入，当前没有回调或账号绑定。

## 2. 创建 Turnstile

在 Cloudflare 控制台打开 Turnstile，添加 Managed 类型的 widget，允许的生产 hostname 填 `cheerbook.kozueginko.com`。保留 site key 和 secret。制作页使用公开 site key；后端使用 secret 请求 Siteverify，同时核对 action `submit_chart` 和上述 hostname。在真实域名使用生产密钥。测试凭据只用于独立测试环境。[Cloudflare 服务端验证](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

## 3. 部署 Worker 并连接站点

1. 在仓库根运行 `npm ci --prefix worker --ignore-scripts`、`npm test`、`npm run check`、`npm run site`。用 Wrangler 4.36 或更新版运行 `wrangler deploy --dry-run`，检查入口指向 `worker/index.js`，rate-limit binding 为 `SUBMISSION_RATE_LIMITER`。锁定的 Worker 依赖是运行 JSON Schema 2020-12 的校验器。
2. 在 Cloudflare Workers & Pages 创建名称为 `cheerbook-submissions` 的 Worker。在该 Worker 的 Settings → Variables and Secrets 中，将 `TURNSTILE_SECRET` 与整个多行 PEM `GITHUB_PRIVATE_KEY` 分别设为 **Secret**；`TURNSTILE_SITE_KEY`、`GITHUB_APP_ID`、`GITHUB_INSTALLATION_ID` 设为变量。不要把 PEM、secret、安装令牌填入 GitHub PR、聊天、仓库或 Pages 的前端环境。
3. 检查仓库 `wrangler.jsonc` 的 zone 和路由，确认限流 namespace ID 在自己的账号内独立使用，然后由维护者从这个提交执行 `wrangler deploy`。配置只接管 `cheerbook.kozueginko.com/api/submissions*`，保留既有 Pages 自定义域名、静态构建和 DNS。Worker 每个 Cloudflare 机房对同一来源 IP 约限 5 次/分钟，这个计数不跨机房强一致。[限流说明](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
4. 先合入并启用新的检查与三档合并策略，再开放投稿入口。核对 main 的保护设置，将 `check` 和 `cheerbook/review-policy` 设为必需状态检查（来源 GitHub Actions），并要求合并前跟上最新 main，保证同时到达的投稿仍基于当前目录审核。合并后没有工作流写回 main：索引由 Cloudflare Pages 构建网站时生成，`contributors.json` 与通用 MIX 的并入由维护者手动运行“更新记录”、从它推送的 `records/` 分支发起 PR 并核准合并。因此规则的绕过名单只放仓库管理员（维护者自己的修改照常直接推送），不给 GitHub Actions 或投稿 App 绕过能力；规则只作用于 main，投稿 App 仍可创建 `submission/` 分支。若给所有 PR 一律要求人工 review，新文件将无法按第一档自动入库；原作者或维护者的人工审批按修改类 PR 单独处理。
5. 对需人工合并的 PR，原 GitHub 作者或维护者新发一条独立评论 `/cheerbook approve <该 PR 最新的完整提交 SHA>`。工作流以 GitHub 数字账号核对，旧 SHA 或编辑过的评论不能批准新版本。无账号、无可靠作者记录或通用 MIX 由仓库维护者核准。该状态满足后再手动合并。
6. GET `https://cheerbook.kozueginko.com/api/submissions/config` 应返回公开 site key。用无 GitHub 登录的浏览器打开制作页，确认人机验证、投稿结果及返回的 PR 链接均可见。日后停用可移除该 Worker 路由，保留 Pages 和已有 PR；泄露时先撤销相应 App 私钥或 Turnstile secret，再通过平台配置替换。

## 映场内投稿页（`/submit/`）

映场（Liveglow）的“分享…”面板可以直接投稿，不打开浏览器。表单（公开昵称、选填的公开联系方式、确认项）是映场的原生界面；人机验证只能在本站运行，接口也只接受本站发出的请求，所以面板内嵌本站的 `/submit/` 页面（`site/submit/embed.js`），由它显示验证并提交。

- 页面与映场之间只有一条带回复的消息通道 `window.webkit.messageHandlers.cheerbookSubmission`：页面报告状态（加载、待验证、已验证、不可用、提交中）、结果（PR 链接）或失败原因，并发出一次“请求作品”；映场在用户按下“确认投稿”后才回复作品、昵称与联系方式。映场不向页面注入脚本。
- 页面向同域的 `/api/submissions` 提交，请求内容与制作页相同，只是不带修改目标：本期只支持新投稿。服务端照常完整检查。
- 一次验证只用于一次提交；失败后由映场重新加载页面，得到新的验证。
- `/submit/` 有自己的内容安全策略：只允许本站脚本与样式、Cloudflare 的验证脚本与框架，只连接本站。页面不被搜索引擎收录，在浏览器里打开时只提示去制作页。
- 修改 `site/submit/embed.js` 时，同步更新映场仓库测试夹具里的副本，它用于离线联调。

## 4. 如何验收

离线检查使用编造的歌曲和注入的网络响应，不创建公开投稿。发布前可在维护者控制的测试部署和测试仓库做真实演练；代码中的正式仓库、域名及前端 PR 链接校验必须同时改成测试目标，测试 App 仅装测试仓库。真实正式站验收使用自愿投稿且可公开的内容。

| 场景 | 预期 |
| --- | --- |
| 无账号，合法文件，通过验证 | 显示可免登录查阅的 PR 链接。正常重试指向同一 PR。 |
| 非法格式、歌词键或与该录音参考歌词重合 | 显示原因，GitHub 中不产生投稿。 |
| 文件超过 512 KiB、挑战未通过或已过期、触发限流 | 显示可理解的失败与重试提示，原草稿可继续编辑。 |
| 含自由文字但没有能核对的参考歌词 | 创建草稿 PR，由维护者核对。网页不上传本机歌词及音频。 |
| 只新增时间轴或艺人专属 MIX | 普通 PR 全部检查通过、最新基准无冲突后自动合并；网站重新构建后，首页与 `index.json` 中出现该文件。 |
| 更新已有投稿、改名、删除，或涉及通用 MIX | 等原作者或维护者核准后人工合并；通用 MIX 一律人工合并。 |

对照一首歌时，先在网页本地用同一录音试听；投稿后保存 PR 链接。入库后用另一台 Mac 在映场按歌找到、导入并核对首段和后段的 MIX 时点。反馈可直接附 PR 链接、映场构建号与出现问题的时间点。

## 5. 维护：Actions 放行与自动更新投稿分支

### Actions 必须放行 `pull_request_target` 与 `issue_comment`

“投稿审核”（`review-policy.yml`）由 `pull_request_target` 和 `issue_comment` 事件启动。GitHub 自 2026-12-02 起对公开仓库默认拦截这两类事件，须由维护者在仓库 **Settings → Actions → General → Policies**（工作流事件策略）里放行 `pull_request_target` 与 `issue_comment`。

- **失效时的症状**：投稿 PR 的“投稿审核”运行显示 **startup_failure**（启动失败，不能重跑）；`cheerbook/review-policy` 状态一直不出现，“自动合并”等满约 2 分钟后报“审核状态尚未通过”。投稿者看不到报错，新投稿静默堆积在打开的 PR 里。
- **恢复办法**：先在上述位置放行两类事件。已经启动失败的运行不能重跑，要靠新的 PR 事件重新触发：在该 PR 上转为草稿再标记为可审核（Convert to draft → Ready for review），或推送新提交、点 **Update branch**。“投稿审核”通过后，在 Actions 里重新运行该 PR 最近一次失败的“自动合并”，或等下一次检查自动接上。
- 每次 GitHub 调整 Actions 默认策略后，用一份测试投稿走一遍“检查 → 投稿审核 → 自动合并”。

### 自动更新投稿分支

审核要求 PR 的基准等于当前 `main`，`main` 的保护也要求分支最新，所以合并一份投稿后，其余投稿会停在“等待原作者或维护者核准”。“更新投稿分支”工作流（`.github/workflows/update-branches.yml`，判定在 `tools/update-branches.js`）替维护者点 **Update branch**：

- **何时运行**：每次真正的“自动合并”（`.github/workflows/auto-merge.yml`）合并成功或失败后（作业被跳过、被取消的不算，PR 里同名的工作流也不算）、维护者推送或合并到 `main`、每小时一次，也可在 Actions 页面手动运行。多次触发按先后排队逐个运行，不会互相取消。“自动合并”结束后的那次只在 `main` 30 分钟内有变化时才扫描（“自动合并”没有合并时 `main` 不变，例如需人工合并的 PR 或 fork 来的 PR），否则直接结束，交给每小时的运行。
- **只处理哪些 PR**：由投稿 App 本身（账号 `<App 的 slug>[bot]`）从本仓库 `submission/<64 位十六进制>` 分支开出的、打开、非草稿、合并到 `main` 的 PR，且全部改动通过与“自动合并”相同的判定（仅新增应援文件或艺人专属 MIX）。别人用残留的 `submission/` 分支重开的 PR、维护者自己的 PR、需人工合并的 PR、来自其他仓库（fork）的 PR 一律不碰，落后时由投稿者或维护者点 **Update branch**。审核规则不变，更新后的提交照常经过检查、审核与自动合并。
- **按顺序**：一次运行最多更新一份，编号小的先；有一份已更新、仍在检查或合并时不更新其他投稿，最多等 30 分钟。这 30 分钟只从 GitHub 或 App 定下、评论改不了的时间算起：检查已结束的从结束时算，正在排队或运行的从开始时算，还没有检查的从最新提交的时间算；排队卡住的检查也一样只挡 30 分钟。合并后由下一次运行接着更新下一份。程序会读完全部打开的 PR（达到 10000 个时运行失败，不悄悄漏掉后面的）；逐份读取投稿详情时按编号从小到大，遇到正在检查或合并的就不再往下读。读满 3 分钟、且已找到可更新的一份时停下，用已读到的部分决定更新哪一份；还没找到就继续读，最多读 6 分钟。下次运行仍从最早的读起。代价：队列很长、读不完时，读不到的投稿里若有一份正在检查，可能两份同时进入检查与合并，多跑一轮检查，不会合错。已更新但 30 分钟后仍未合并的会写进运行日志，请维护者查看它的运行；每小时的运行会跳过它继续排队。
- **跳过**：与 `main` 冲突的留一条评论（每个提交只留一次；评论超过 2000 条时不再留）。检查未通过的等投稿者修改。GitHub 因这一份 PR 拒绝更新时（包括 `main` 改过 `.github/workflows/` 而这份分支较旧，见下）留评论，由维护者手动点 **Update branch**，并改试下一份；GitHub 还没算出能否合并时先不留言，下次运行再判断是冲突还是失败。更新时 PR 被关闭就改试下一份；有新提交或已合并则本次停止。
- **出错时**：
  - 更新某一份时 GitHub 出错（HTTP 5xx）或请求超时：那次更新可能已经生效，所以不留言、不再更新其他投稿，本次停止并让运行失败，下次运行重新核对。若同一份 PR 每次更新都报 5xx，队列会停在它这里、运行一直标红：请维护者在该 PR 手动点 **Update branch**，或把它转为草稿或关闭，后面的投稿就会继续。
  - 限流（HTTP 429，或提示 rate limit 的 403）：不留言，本次停止。
  - 投稿 App 的令牌被拒（HTTP 401 或其他 403）：不留言，本次停止并让运行失败（Actions 标红），请按下方“失效时”处理。
  - 读取单份 PR 时它已不存在或无法比较（HTTP 404、422）：只跳过那一份。读取时 GitHub 出错（5xx）、限流或请求超时：运行失败，下次运行重来（读不到的那份可能正在检查，不能同时更新另一份）。
  - 留言失败只记进日志。
- **未配置 App 时**只在日志里报告，不更新，也不留任何评论。
- **为什么要 App 身份**：用工作流自带的 `GITHUB_TOKEN` 更新分支不会触发新的工作流运行，更新后的提交不会被检查。所以由投稿 GitHub App（就是开投稿 PR 的那个机器人）的身份更新，GitHub 才会像收到新提交一样运行检查与审核。令牌在程序里现取，只限本仓库的 Contents 与 Pull requests，取到后立即在 Actions 日志里遮蔽，不打印、不传给其他步骤。评论用 `GITHUB_TOKEN`，不触发任何工作流。

**维护者需要在 GitHub 后台做一次的设置**（不做时工作流只在日志里列出待更新的投稿，不更新、不留言）：

1. 打开 Settings → Developer settings → GitHub Apps → 投稿 App → **Private keys**，点 Generate a private key，另生成一把专给 Actions 用的私钥（与 Worker 用的那把分开，泄露时可单独撤销）。
2. 在仓库 Settings → Secrets and variables → Actions：**Secrets** 新建 `CHEERBOOK_APP_PRIVATE_KEY`，内容是整份 PEM（含首尾行）；**Variables** 新建 `CHEERBOOK_APP_ID`，填 App 设置页的 App ID。
3. App 的权限保持 Contents 与 Pull requests 读写，不加 Workflows 权限。代价是：`main` 改过 `.github/workflows/` 而投稿分支还没有这些改动时，GitHub 不允许 App 更新该分支，工作流会留评论，由维护者手动点 **Update branch**，其余较新的投稿照常更新（之后新开的投稿分支已含新工作流，不再受影响）。
4. 建议在仓库 Settings → General 打开 **Automatically delete head branches**（它只在 PR 合并后删分支）；关闭不合并的投稿 PR 时，在 PR 页面点 **Delete branch** 手动删掉它的 `submission/` 分支，不留可被重开的旧分支（机器人本身只更新 App 开的 PR，这是多一层保险）。
5. 在 Actions 页面手动运行一次“更新投稿分支”，日志应显示“默认分支 main 当前提交 …”，没有报错。配置了 App 后每次运行都会先用私钥向 GitHub 确认 App 身份，私钥或 App ID 不对时运行会失败。

**上线后验证**：同时开两份测试投稿 PR（编造的曲名、组合与成员，只新增 `cheers/` 下的文件）。第一份自动合并后，几分钟内第二份应出现一次由 App 推送的 “Merge branch 'main' into submission/…” 提交，随后“检查”“投稿审核”“自动合并”依次运行并合并。再看“更新投稿分支”的运行日志：第一次写“#… 已更新到最新 main”，第二份合并后的那次写“没有需要更新的投稿”。验证完按下架流程删除两份测试文件。

**失效时**：投稿再次停在“等待原作者或维护者核准”，或“更新投稿分支”运行标红。先看它最近的运行日志：写着未配置 `CHEERBOOK_APP_ID`/`CHEERBOOK_APP_PRIVATE_KEY` 就补上设置；“取不到投稿 App 的身份或令牌”或 HTTP 401/403/404 多半是私钥被撤销、App ID 不对、App 权限被改或 App 不再装在本仓库，核对后重新生成私钥并更新 Secret。临时办法始终是在 PR 页面手动点 **Update branch**。

## 6. 编辑钥匙与免账号下架、勘误

**编辑钥匙**：制作页为每个浏览器生成一把钥匙（`cbk1_` 开头），随免账号投稿发出。带钥匙的投稿用自己的分支（钥匙哈希并入分支编号），重试只会找回同一把钥匙开的 PR。

- 新文件：在 Workers KV 里按“路径＋PR 编号”写一条只含钥匙哈希与时间的记录，只在没有记录时写入、不再改。已有同一把钥匙的记录视为重试；已有别的钥匙的记录则保留原样，本次回 `editKey: "unavailable"`。
- 修改：Worker 先查这把钥匙的分支是否已有 PR，有就不再核对。没有时先取 `main` 当前的提交 SHA，修改分支就建在这个提交上。核对也只读这个提交为止的历史（`/commits?sha=<SHA>&path=`、`/commits/<sha>`、`/commits/<sha>/pulls`，最多看最近 20 个提交），找出把这份文件**这一版**加进来的那个已合并 PR，只与该 PR 的记录核对。所以核对与修改看到的是同一个 `main`。一致才在 PR 标题与正文标明“原作者本人”；下架后被别人（不带钥匙或换钥匙）重新加入、手工加入、改名移入、历史读不到，一律不标。核对失败不拒绝投稿，只回 `editKey: "unavailable"`。
- 修改 PR 开出时的结论另记一条（`edit-verdict:<PR>`），重试找回已有 PR 时回复这条结论，不重新判断；这条读不到时回 `editKey: "unknown"`，页面提示到 PR 上查看。
- 修改仍需人工合并。钥匙丢了无法找回。没有 KV 时投稿照常，只是不登记、不核对（回复 `editKey: "unavailable"`）。

**免账号下架与勘误**：站内 `/report/` 经 Turnstile（action `report_issue`，与投稿共用同一个 widget 与 site key）后 POST `/api/submissions/report`，由投稿 App 代开公开 Issue（标签 `takedown` 或 `erratum`），填写内容一律作为缩进代码写入，标题固定。路由仍在既有的 `api/submissions*` 之下，不用改路由。

**维护者要做的设置**（代码假定已授予这些权限）：
1. GitHub → Settings → Developer settings → GitHub Apps → 投稿 App → Permissions → Repository permissions → **Issues: Read and write**，保存后到安装页（Installations）接受新权限。没做时 `/report/` 收到 `issuesPermissionMissing`，页面会指向 GitHub 表单。
2. 在仓库建标签 `erratum`（`takedown` 已有）。
3. 在 Cloudflare 创建 KV namespace，把它以绑定名 `SUBMISSION_KV` 加进 `wrangler.jsonc`（`"kv_namespaces": [{ "binding": "SUBMISSION_KV", "id": "<namespace id>" }]`）后部署。同一个 KV 也用来让一天内重复的下架请求指向同一条 Issue；这只是尽力而为，两份相同的请求几乎同时到达时仍可能各开一条，维护者关掉重复的即可。
