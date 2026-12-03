<!-- translation-of: docs/review.md @ 7cc57ab1d052cdf7934430538e61946bb8be214f -->
> **Reference translation**: The Simplified Chinese version is authoritative. This is a reference translation; where they differ, the Chinese original prevails. Original: [`docs/review.md`](../../review.md) (based on version `7cc57ab`)

# Review criteria

Before merging a submission, the maintainer checks the following in order. Passing the automated checks (the “检查” (Check) workflow) is a precondition; they cover format, file location, permission status, license and duplicates. The items below need human judgment.

## 0. First look at what changed

- A submission Pull Request may only change submission files under `cheers/` and `mix/` (`mix/proposals/`, `mix/artists/`); the automated checks reject Pull Requests that mix submissions with other changes. A Pull Request that modifies `contributors.json` affects how original contributors' identities are verified and must be checked item by item.
- The automated checks use the checking code from the **base branch**; changes to `lib/` or `tools/` carried in a Pull Request do not affect their result. Conversely, for a Pull Request that modifies `lib/`, `tools/`, `tests/`, `spec/`, `.github/` or `package.json`, passing the checks does not mean the change is correct; it must be reviewed line by line. For changes to workflow files, pay particular attention to permissions and triggers.
- This repository is set up so that workflows from first-time contributors must be approved by the maintainer: on the Pull Request page, take a quick look at the changes first, then click **Approve and run**.

## 1. Is the permission credible?

- `original`: the file should have been transcribed and timed by the contributor themselves. Check whether the description is specific (for example, how it was transcribed, or which performance's recording was used as a reference); if it is nearly identical to a public call guide or the timeline of a video, ask the contributor to explain, and decline it if necessary.
- `open-license`: open the source link and confirm the license really is the one written in `license` and that it allows modification and resharing; ShareAlike (SA) sources may only be published under `CC-BY-SA-4.0`.
- `consented`: the Pull Request must contain a link or a verifiable explanation showing the original author's consent (for example, the original author's reply on a public page). If there is only a screenshot and it cannot be verified, ask the contributor to provide more.

## 2. No lyrics text

- Read through every chant, call and cue: they should be MIXes, member names, short shouts or action cues, not sung lines.
- A sing-along line should use `echo` and contain no text.
- When in doubt, import the file into Liveglow (映场), play the song, and click “Share…” (分享…): Liveglow compares the text with the lyrics line by line (`lyricOverlap`).

## 3. Appropriate content

- Do not accept insulting, harassing or discriminatory content, or content involving private information; author credits and links may only be the contributor's own.
- Do not accept files unrelated to cheering.
- A chant specific to one group may appear in that song's file, or be submitted as an artist-specific MIX; the built-in MIX library (`spec/mix-library.json`) only accepts general MIXes (see §7).

## 3a. Attached videos

- New cheer files are still merged automatically even with sync videos (`videos`) attached; the videos are not manually checked, and the website marks them “Video provided by the contributor, not verified” (视频由投稿者提供，未经核对). Format, ID and duplicates are covered by the automated checks; the file contains only the platform, ID and start point, with no URL and no text.
- In modifications that go through manual review, if `videos` has changed, open the link to the original site and take a quick look: check that it is this song, that it is the same version as the recording, and that it is not an ad or an unrelated video. If it is suspicious, ask the contributor to remove that entry before merging; the timeline itself is not affected.
- A file that only swaps the video while the timeline stays the same is treated as a duplicate (deduplication ignores videos); to change the video, modify the original file.

## 4. Duplicates and updates

- Files with exactly the same content are rejected by the automated checks.
- When the checks report “the same author already has a version of this song” (同一作者已有这首歌的版本), ask the contributor whether they want to replace the old file.
- Versions of the same song by different authors may coexist.

## 5. Merging

- Merge with “Squash and merge”; for no-account submissions, the credit is taken from the cheer file and the PR description, and the Git commit account is that of the submission bot.
- After merging, no workflow writes back to `main`. Cloudflare Pages rebuilds the website after receiving the merge; the home page and the website's `index.json` are generated on the fly from `cheers/` and `mix/` by the build; the repository does not store `index.json`. If the build fails, the website stays on the previous version; check the logs on the Cloudflare deployment page and retry, or wait for the next merge.
- `contributors.json` is not updated, and general MIXes are not incorporated, with every merge. When needed, choose “更新记录” (Update records) on the Actions page and click **Run workflow**: it commits the result to a `records/` branch and gives a link for opening a Pull Request, which the maintainer opens and merges after approval according to §6. While the records are behind, only the maintainer's approval is accepted for changes to the affected files.

## 6. How each kind of submission is merged

| All changes in the PR | Handling |
| --- | --- |
| Only adds cheer files or artist-specific MIXes | Automatically squash-merged after all checks pass. One PR may contain multiple new files. |
| Modifies, replaces, renames or deletes existing files | Approval of the current change is obtained file by file from the original author or the maintainer, and the maintainer merges manually. Even when the author opens the PR themselves, it goes through the manual process. |
| General MIX proposals, any change to the built-in library, or combined with other changes | Always reviewed and merged manually by the maintainer. Code, configuration and contributor records also go through manual review. |

Existing files are verified against the numeric GitHub account IDs in `contributors.json`. After reviewing the full text, the original author or the repository maintainer posts **a new comment** on that PR containing only `/cheerbook approve <full 40-character PR commit SHA>` (copy the latest commit ID from the PR's Commits page). The workflow verifies the commenter ID returned by GitHub; edited comments and approvals for old commits are invalid. When multiple contributors' files are changed at the same time, the original author of every affected existing file must agree, or the maintainer approves them all together. The maintainer may use the same command on their own PRs. The nickname of a no-account submission, a public profile, or the submission bot cannot prove that the submitter is the original author. When there is no reliable author record, the maintainer checks the sources and the reason for the revision, states the approval in the PR, and then merges. A public profile may be used for contact, but the submission bot account is not recorded as the original author. Authors without a GitHub account may submit a revision the same way as a first submission, with no edit token needed.

Automatic merging accepts only the complete list of additions reported by GitHub, checks the actual merge tree of the same commit against the current main branch, accepts only ordinary data files, and reruns the community checks. Real-world copyright and the provenance of sung lines may still need manual verification; reports received are handled according to the takedown rules. Automatic merges are queued and written one at a time; GitHub queues at most 100 items; beyond that, check Actions and rerun. The GitHub merge API only pins the submission commit. To have the platform also prevent the base from moving forward at the last moment, set `check` and `cheerbook/review-policy` as required status checks on `main`, with GitHub Actions as the source, and require branches to be up to date, with only repository administrators on the bypass list; since no workflow pushes directly to `main` after merging any longer, do not add GitHub Actions or the submission bot to the bypass list. The maintainer (administrator) may push their own code and documentation changes directly as usual; for submissions that need a manual merge, the maintainer may merge directly after reviewing, or post `/cheerbook approve` first and then merge. After another submission is merged first, a still-open submission falls behind `main`; click **Update branch** on that PR to trigger a recheck and automatic merge. Before protection is enabled, this conditional status check shows the result, but people with merge permission on the repository can still ignore it manually; a sole maintainer performs manual merges only after it passes. Protection must be in place before no-account submission is enabled and before additional collaborators join.

## 7. MIX submissions

First make sure “检查” (Check) passes (it checks format, number of readings, ID and path, source links, and duplication with the built-in library), then review:

- **General MIX proposals** (`mix/proposals/`):
  - Draft acceptance criteria: submit verifiable evidence that multiple different artists actually use the same chant at live shows, listing the artist, the show, the public source and the time point (or a locatable section). The number of sources and the number of shows by different artists are two separate things; the specific thresholds for the number of artists and shows are pending maintainer confirmation. There is no voting in this phase.
  - Is it general? The name is widely recognized in the cheering community and the form is essentially consistent across sources; it contains no specific member, group, show name or in-joke (member names may only use the `{name}` name slot). If it belongs to a particular group, ask the contributor to resubmit it as an artist-specific MIX.
  - Open every source link and confirm the chant can be seen there and that the sources are independent of each other (not reposts of one another); do not accept it if it appears in only one source or if the sources differ greatly.
  - Check the hiragana and romanization (per word and for the whole line); special readings need a `readingNote`; `note` should be in the contributor's own words, not a description copied from the sources.
  - After merging a proposal, manually run “更新记录” (Update records): it runs `tools/accept-mix-proposals.js`, which appends the proposal to the end of the built-in library (reusing existing source codes or assigning new ones), deletes the proposal file, and commits to a `records/` branch; the maintainer opens a Pull Request, approves and merges it, and only then is the proposal included. If it fails, the whole run fails without partially incorporating anything; fix the problem and run it again. “检查” (Check) allows changing proposal files and `spec/mix-library.json` together only when the proposal files are deleted; a PR adding a proposal still cannot change the built-in library at the same time. After the built-in library changes, Liveglow syncs `spec/cheer/` in its next version.
- **Artist-specific MIX** (`mix/artists/`): permission per §1 (original work, open license, or the original author's consent), content per §2–§3 (not sung lines, no inappropriate content); the artist name is written the same way as in that artist's cheer files, and the titles of any specified songs match the recording.

## Takedowns

When a takedown request is received, handle it according to the [takedown rules](../../takedown.md) (in Chinese), without waiting for the review process here.
