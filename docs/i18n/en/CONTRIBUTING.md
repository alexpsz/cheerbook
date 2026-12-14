<!-- translation-of: CONTRIBUTING.md @ 80c8a7ad87e6791757794e01c1837ca43d4b629c -->
> **Reference translation**: The Simplified Chinese version is authoritative. This is a reference translation; where they differ, the Chinese original prevails. Original: [`CONTRIBUTING.md`](../../../CONTRIBUTING.md) (based on version `80c8a7a`)

# Contribution guide

Thank you for sharing your cheers! One file covers one recording version of one song. After you submit, the format is checked automatically first; depending on the type of change, the submission is merged automatically or manually. After merging, the website is rebuilt and the file appears on the home page and in [`index.json`](https://cheerbook.kozueginko.com/index.json). To submit a MIX (propose a general MIX, or submit an artist-specific MIX), see [§7](#7-mix-submissions).

## 1. Preparing the file

- **Make it on the website**: open [Make a cheer](https://cheerbook.kozueginko.com/editor/) (制作应援), choose a local audio file, and tap along as you listen (you can also work from the lyrics and duration without audio; in that case, state in the “notes” (制作说明) field that it was not checked against audio). When done, click “Share / Submit” (分享 / 投稿); you can use no-account submission (no GitHub account required), or choose to open a PR yourself.
- **Make it with Liveglow (映场)**: edit in the “Cheer” (应援) tab of the “Now Playing” (正在播放) sidebar (shortcut ⌥⌘E), then click “Share…” (分享…) to export a `.cheer.json` file. When exporting, Liveglow checks the file and compares the text with the current lyrics, reminding you to change any part that overlaps with the lyrics.
- **Write it by hand or with other tools**: follow the format description in [`spec/README.md`](./README.md) ([Chinese original](../../../spec/README.md)); you can refer to the synthetic samples in `spec/samples/valid/`.

File requirements:

- **Personal version**: submit chants you heard at live shows, member-name calls, or a cheer timeline you arranged and calibrated yourself after watching videos. Use `credits.permission: "original"` in the file. If you want to share reference videos or live records, you may put them in `credits.references`. The same song may have several versions.
- **Reposting a finished work as-is**: when sharing a cheer timeline someone else has already made, fill in `open-license`, `credits.license` and `credits.sources` according to the original work's open license, or fill in `consented` and include a link or explanation in the Pull Request showing that the original author agreed to the repost.
- **No lyrics text**: do not copy sung lines into chants or cues; for a line to sing along with, mark it with the call's “sing-along” (跟唱) option (`"echo": true`) and leave the text out.
- **Author credit**: `credits.authors` must have at least one entry; you may use a nickname. Do not put email addresses, phone numbers or other personal information in the file.
- **No warnings**: please first fix any warnings reported by Liveglow or the checking tool (for example, readings that do not match).
- **Sync videos (optional)**: the YouTube or Bilibili videos you used for syncing may be attached to the file (`videos`, at most 4; format in [`spec/README.md`](./README.md) §3.6), so that when others open the file and click “Load video” (加载视频), the video is already in sync. The file stores only the platform, the video ID, the song's start point in the video and the video type, and these become public with the file. Only attach videos of the same version as the recording (live versions, short versions and videos with inserted story segments cannot be matched with a single start point); attaching a video does not affect the permission status, and you do not need to list `video` in the sources because of it.

## 2. License

Personal versions are licensed under **CC BY 4.0** by default: anyone may use, modify and reshare them, but must keep your credit. If you want a different license, state it in the file's `credits.license`; only the following three are accepted:

| `credits.license` | Meaning |
| --- | --- |
| (omitted) | Personal version released under CC BY 4.0 |
| `CC-BY-4.0` | Attribution |
| `CC-BY-SA-4.0` | Attribution, ShareAlike |
| `CC0-1.0` | Rights waived, no attribution required |

When reposting openly licensed material, `license` states the original material's license (it must be one of the licenses in the table above; ShareAlike material may only use `CC-BY-SA-4.0`). A file whose original author agreed to the repost is included under the conditions they agreed to (its `license` in the website's `index.json` is empty); please state the conditions in the Pull Request. By submitting, you confirm you have the right to share this file under the chosen license.

## 3. Where to put it

```
cheers/<艺人>/<歌名>/<文件名>.cheer.json
```

- `<艺人>` (artist) and `<歌名>` (song title) are generated from `song.artist` and `song.title` in the file: `/ \ : * ? " < > |` and control characters are replaced with `_`, zero-width and other invisible characters are removed, at most 80 characters are kept, and leading/trailing whitespace and trailing periods are removed; Windows reserved names such as `CON`, `NUL`, `COM1` have `_` appended. If you put the file in the wrong place, the automated checks will tell you the correct folder.
- Names that differ only in case count as the same (on macOS and Windows they are the same folder anyway): if `cheers/BiSH/` already exists, a file whose `song.artist` is `BISH` also goes into `cheers/BiSH/`.
- You choose `<文件名>` (file name) yourself, for example your nickname or a version description (“regular version”, “short version”). It must be 1–80 characters long, follows the same rules as above, and cannot be a Windows reserved name.
- Only put `.cheer.json` files under `cheers/`; do not upload audio, lyrics, screenshots or symbolic links.

## 4. Submitting

**Submitting directly from the editor page**: first save a draft, then open “Share / Submit”. By default the submission is credited to the creator name; to use a different public nickname, check “Submit under a name other than the creator's” and enter it. Contact details may be left blank. The social profile you fill in will be public along with the file and the PR; do not enter phone numbers, email addresses or private information. The original authors remain listed in the file's author field. Pressing “Submit” confirms the sharing license and the no-lyrics declaration; if a human verification appears, the submission is sent automatically once you complete it. Keep the PR link you get back; with it you can see the checks, feedback and whether it was accepted, without logging in. If the service is not enabled, you can still download the file or submit through GitHub.

When you submit a cheer that contains chants or notes, the server uses the song information to look up reference lyrics for the corresponding recording and checks for overlap. Local lyrics and audio in your browser always stay on your device. If the check finds overlap, please edit the text; for sing-along lines, use the sing-along marker with no text. When no usable reference is available, manual review may be needed.

**On the GitHub website** (no software to install):

1. Log in to GitHub, open this repository, and click **Add file → Create new file**. If you do not have write access to this repository, GitHub will offer to create a copy (fork) for you first; just follow the prompts.
2. In the file name box, enter the full path, for example `cheers/合成组合/合成曲目/我的昵称.cheer.json` (typing `/` creates folders automatically).
3. Open your `.cheer.json` in a text editor, select all, copy, and paste it into the edit box.
4. Click **Commit changes…** (shown as **Propose changes** in a fork), then click **Create pull request**, fill in the description following the template, and submit.

**With Git**: fork this repository, create a new branch and add the file. In the repository root, run `npm ci --ignore-scripts` and `npm ci --prefix worker --ignore-scripts` to install what the checks use, then run `npm test` and `npm run check`, and open a Pull Request.

A submission Pull Request may only change submission files under `cheers/` and `mix/`; to change documentation or code, please open a separate PR.

After you submit, the “检查” (Check) workflow runs automatically (the first time you open a PR from a personal fork, GitHub may require a maintainer to approve the run); if it fails, the **Checks** page of the Pull Request shows each problem and the file it is in. Fix them and commit the changes.

## 5. Review

| Change | How it is merged |
| --- | --- |
| Only adds cheer files or artist-specific MIXes | A regular (non-draft) PR that passes all checks can be merged automatically, including one with sync videos attached. PRs marked as draft are left to the maintainer. |
| Modifies, overwrites, moves or deletes existing files | Merged manually after approval by the original author or the maintainer. A PR that combines additions and modifications is also merged manually. |
| General MIX (including proposals) | Always merged manually according to the [review criteria](./review.md). |

After each merge, the website is rebuilt automatically and the index is updated. The no-account submission bot only creates the PR on your behalf; neither the author credit nor the contact details you enter are login credentials.

## 6. Updating or withdrawing

Open an existing cheer from the community library, edit it, and in “Share / Submit” choose to modify the original file, press “Update existing file…” and confirm to resubmit it for review. People who previously made a no-account submission may still do this, or open a PR on GitHub. No edit tokens are issued. The maintainer may verify identity from the original PR, the sources or a public confirmation by the author, record approval for the latest commit according to the [review guide](./review.md), and then merge manually; a new contributor cannot impersonate an author with the same name to approve a modification. Withdrawals are handled according to the [takedown guide](../../takedown.md) (in Chinese).

## 7. MIX submissions

The easiest way is to use the [Make a MIX](https://cheerbook.kozueginko.com/editor/mix/) (制作 MIX) page on the website to enter the chant, per-word readings, number of bars and common positions. The page checks your entry instantly and opens a pre-filled GitHub new-file page in one click. The file format is described in [`mix/README.md`](../../../mix/README.md) (in Chinese). How general and artist-specific MIXes are reviewed is in §5.

- **Proposing a general MIX** (`mix/proposals/<编号>.mix.json`, `<编号>` = ID): only MIXes and calls that are **general** at idol live shows are accepted: each must have a widely recognized name and an essentially consistent form, and contain no specific member, group, show name or in-joke (member names use the `{name}` slot). Attach at least two public web pages where it can be seen (preferably from mutually independent authors). Write only the chant itself, along with readings and usage notes you compiled yourself; do not copy those pages' descriptions, categories or order. After review and merge, the maintainer runs the “更新记录” (Update records) workflow and merges the Pull Request opened from its branch, which incorporates the proposal into the built-in MIX library `spec/mix-library.json` (published as CC0, credited to “cheer-community tradition” (应援圈传统)), and the proposal file is removed at the same time. Once incorporated, it is available for insertion and recommendations in the web editor, and later versions of Liveglow will include it.
- **Artist-specific MIX** (`mix/artists/<艺人>/<编号>.mix.json`): a chant belonging to a particular group or song, which may be limited to specified songs. You may publish a version you compiled yourself (`original`); reference links are optional. Personal versions are shared under CC BY 4.0 by default; you may also choose CC0 or CC BY-SA 4.0. When directly reposting an artist-specific MIX made by someone else, fill in the fields following the reposting rules above. After merging, it is published on the website's MIX page and anyone may download it; when making a cheer for this artist's songs, the web editor puts it at the top of the MIX library, and recommendations use it too. After insertion, the chant, readings and name are written into the cheer file, and Liveglow displays them as usual.
- Modifying or deleting an artist-specific MIX you submitted requires manual approval and merging, the same as cheer files (§6).

**Cross-artist evidence for general MIXes (draft)**: please list each separately: the different artists, show names, publicly verifiable recordings or live records, and the time points or sections where the chant appears. Multiple links to re-uploads of the same recording do not show that it is used across artists. The existing form's validation of public source links still applies; the minimum numbers of artists and shows are **pending maintainer confirmation**. The maintainer reviews the evidence; there is no voting in this phase.

## 8. Format

- `spec/` is the authoritative copy of the format, and players such as Liveglow implement it. For format changes (including new fields), please open an Issue for discussion first; within version 1 only optional fields are added (`spec/README.md` §11).
