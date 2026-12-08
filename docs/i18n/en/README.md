<!-- translation-of: spec/README.md @ 3615746724546ba58efee1e4ff4859afda37ed62 -->
> **Reference translation**: The Simplified Chinese version is authoritative. This is a reference translation; where they differ, the Chinese original prevails. Original: [`spec/README.md`](../../../spec/README.md) (based on version `3615746`)

# Cheer file format `.cheer.json` (liveglow-cheer version 1)

This directory is the public specification for cheer / MIX files shared by Liveglow (映场) and CheerBook: the format description (this document), the JSON Schema, synthetic samples with expected results, and the built-in MIX library. Liveglow, CheerBook and other readers all treat this as authoritative. The authoritative copy is `spec/` in the [CheerBook repository](https://github.com/alexpsz/cheerbook); `spec/cheer/` in the Liveglow repository is a byte-for-byte copy of it. Format changes are made in CheerBook first and then synced to Liveglow.

- License: every file in `spec/`, and this reference translation, is CC0 1.0 (see [LICENSE](../../../spec/LICENSE)); the other translations next to this one are not; the code that reads them is under each repository's own licence: GPL-3.0-only for Liveglow, PolyForm Noncommercial 1.0.0 for CheerBook.
- Implementations: Liveglow (Swift, `CheerChart.parse` in [`CheerChart.swift`](https://github.com/alexpsz/liveglow/blob/main/native/MiraNative/Sources/MiraStageHost/CheerChart.swift), the reference implementation) and CheerBook (JavaScript, [`lib/cheer.js`](https://github.com/alexpsz/cheerbook/blob/main/lib/cheer.js)). When an implementation disagrees with this document, propose a fix based on this document and the samples; do not quietly change either side.
- The format semantics of version 1 are fixed (§11); edge cases are unified as described in §14.

| File | Contents |
| --- | --- |
| `README.md` | This document |
| `cheer.schema.json` | JSON Schema (2020-12), describing the structure and the rules that a Schema can express |
| `samples/valid/*.cheer.json` | Synthetic samples that should be read successfully |
| `samples/invalid/*.cheer.json` | Synthetic samples that should be rejected |
| `samples/expected.json` | Expected result for each sample (§12) |
| `samples/match-cases.json` | Expected results for song matching (§8) |
| `mix-library.json` | Built-in MIX library (§13) |
| `LICENSE` | CC0 1.0 |

## 1. What this is

A `.cheer.json` file describes the cheer timeline of **one song**: when to shout a MIX, when to shout a call, which member is singing, when to raise light sticks, plus who made it, the sources and the permission status. The file **contains no lyrics**: sung lines always come from the player's own lyrics source, and a shared file holds only times, chants, members and credits.

## 2. The file

- A JSON object encoded in UTF-8; the whole file is at most **512 KiB (524 288 bytes)**. Do not add a BOM when writing; when reading, first strip a leading UTF-8 BOM (EF BB BF).
- Extension `.cheer.json`.
- An object **must not contain duplicate keys**; a file with duplicate keys is invalid (§6, §14).
- All times are in **seconds** (JSON numbers, decimals allowed).
- In this document, “length” means the number of **Unicode code points**: “é” written as one code point (U+00E9) counts as 1; written as “e” plus a combining mark (U+0301) it counts as 2; an emoji sequence counts as the number of code points it contains.
- “Whitespace” means the following set (characters with the Unicode White_Space property, plus U+200B zero-width space and U+FEFF): U+0009–U+000D, U+0020, U+0085, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+200B, U+FEFF. All leading/trailing trimming uses this one set; “non-empty” means something remains after trimming leading and trailing whitespace.
- “Line break” means U+000A–U+000D, U+0085, U+2028, U+2029.

The smallest valid file:

```json
{
  "format": "liveglow-cheer",
  "version": 1,
  "song": { "title": "合成曲目", "artist": "合成组合", "duration": 180 },
  "events": [],
  "credits": { "authors": [{ "name": "合成作者" }], "permission": "original" }
}
```

For a complete example see `samples/valid/full-fields.cheer.json`.

## 3. Fields

An optional field may be omitted or written as `null`; the two are **exactly the same** (a required field cannot be `null`). Lengths are counted in code points as in §2.

### 3.1 Top level

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `format` | string | yes | Always `"liveglow-cheer"` |
| `version` | integer | yes | Always `1` (`1.0` is also accepted); higher versions are rejected with a prompt to update (§11) |
| `song` | object | yes | §3.2 |
| `offset` | number | no | The maker's correction for the whole timeline, −10 ≤ offset ≤ 10, default 0; a positive value makes events earlier (same meaning as a lyrics offset) |
| `members` | array | no | Member list, at most 64 members, §3.3; default empty |
| `events` | array | yes | Events, §3.4; at most 2000 (including unrecognized kinds) |
| `credits` | object | yes | Credits, sources and permission, §3.5 |
| `submittedBy` | object | no | The contributor's public credit. Uses the same `name`, optional `url` and validation rules as an author entry. The original authors are still listed in `credits.authors`; this credit grants no right to modify. Older files may omit it. |
| `generator` | string | no | Name of the tool that made the file, at most 64 code points |
| `videos` | array | no | Videos that can be watched alongside playback, at most 4 (including unrecognized platforms), §3.6; default empty |

### 3.2 `song`: the recording the timeline belongs to

Only the metadata needed to identify the song is stored; no lyrics.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `title` | string | yes | Non-empty, at most 200 code points |
| `artist` | string | yes | Non-empty, at most 200 code points |
| `duration` | number | yes | Duration of the recording the timeline was made against, 0 < duration ≤ 7200 |
| `album` | string | no | Not validated |
| `isrc` | string | no | When reading, remove every `-` and all whitespace (the set in §2), then uppercase ASCII letters; the result must be 2 letters + 3 letters or digits + 7 digits (12 characters, all ASCII); any remaining non-ASCII character makes it invalid; after reading, the normalized value is kept |
| `appleMusicID` | string | no | Apple Music catalog ID, 1–20 digits |

### 3.3 `members[]`: members

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `id` | string | yes | 1–32 characters from `A–Z a–z 0–9 _ -`, unique within the file |
| `name` | string | yes | Non-empty, at most 32 code points |
| `color` | string | yes | `#RRGGBB` (hexadecimal, either case) |

### 3.4 `events[]`: events

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `start` | number | yes | ≥ 0 |
| `end` | number | yes | `end − start ≥ 0.05` (rounding error of 1e-9 allowed); `end ≤ song.duration + 5` |
| `kind` | string | yes | `mix`, `call`, `part`, `note`; for other values see §4.5 |
| `text` | string | depends on kind | Chant or cue text; may contain name slots (§5.1) |
| `members` | array of strings | depends on kind | Member `id`s; each must be in the `members` list |
| `echo` | boolean | no | `true` means “sing along with this line” (only for `call`) |
| `mixRef` | string | no | Only for `mix`: refers to a built-in MIX, `^[a-z0-9][a-z0-9:._-]{0,63}$`, e.g. `tradition:standard`; a reader that does not recognize it displays `text` as usual |
| `steps` | array of numbers | no | Only for `mix` / `call` with text: the second, counted from the event start, at which each word is shouted (§5.3) |
| `readings` | object | no | Only for `mix` / `call` with text: the reading of each word (§5.4) |
| `tapped` | boolean | no | `true` means the start and per-word times were obtained by “tapping word by word” (逐词跟拍) while listening; it only affects whether the editor moves the start when “aligning to lyric gaps” (对齐到歌词间隙). `false` is the same as omitting it |
| `name` | string | no | Only for `mix` / `call`: a name the maker gives this event; non-empty, at most 32 code points, no line breaks |

Events may overlap (singing parts and calls often occur together) and may be in any order; after reading they are sorted by `start`, then `end`, then original order.

### 3.5 `credits`: credits, sources and permission

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `authors` | array | yes | Each item is `{ "name": string, "url"?: string }`; `name` non-empty, at most 64 code points; `url` see below. **A shared file must have at least one author** (the list may be empty in a copy that exists only on the local device, see §6) |
| `sources` | array | no | Each item is `{ "kind", "title"?, "url"?, "retrieved"? }`; `kind` is `self` (transcribed and timed by the maker), `call-sheet` (fan call sheet), `video` (video), `official` (official cheer guide), or `other`; `title` at most 120 code points; `retrieved` is a valid calendar date, `YYYY-MM-DD` |
| `references` | array | no | The maker may list reference videos, live records and the like, in the same format as `sources`. References do not take part in the sharing decision of §9. When reposting a timeline made by someone else, still fill in `sources` and `permission` according to §9 |
| `permission` | string | yes | Permission status, §9 |
| `license` | string | depends | Required and non-empty when `permission` is `open-license`, e.g. `CC-BY-4.0` |
| `note` | string | no | Note, at most 200 code points |

Links (`authors[].url`, `sources[].url`, `references[].url`) must start with `http://` or `https://` (case-insensitive) and must parse as a URL (§14 item 4).

### 3.6 `videos[]`: sync videos

Videos the maker used for syncing that can be watched alongside playback. Each entry stores only the platform, the ID and the start point; no URL and no free text (no title or description). The player itself builds the original-site link or the official embedded player from the platform and ID.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `platform` | string | yes | `youtube` or `bilibili`; for other values see “Unrecognized platforms” below |
| `id` | string | yes | `youtube`: 11-character ID `^[A-Za-z0-9_-]{11}$`; `bilibili`: BV ID `^BV[0-9A-Za-z]{10}$` (av IDs not accepted) |
| `page` | number | no | Only for `bilibili`: the part (P) number, an integer 1–1000, default 1 |
| `start` | number | no | **The second in the video at which the song's 0 s appears**, −7200 ≤ start ≤ 86400, default 0 |
| `kind` | string | no | What the video is: `mv` (MV), `audio` (audio only or still image), `performance` (dance or performance version), `live` (live), `other` |

- **Meaning of `start`**: when the video reaches `start` seconds, the song (the recording described by `song`) is exactly at 0 s. When playing with this video, `cheer time = video position − start + file offset + user offset` (§8). A negative `start` means the video begins partway into the song (or the recording has extra material at its start that the video lacks). While the video position is less than `start`, **the song has not started yet**: the player does not show cheers placed at 0 s, the countdown runs as usual, and this stretch is not treated as the song's 0 s. `start` only applies when playing with this video; the file's `offset` applies to every way of playing.
- **Only one start point can be synced**: the video and the recording must be the same version (same speed, no edits). Live versions, short versions and videos with inserted story segments cannot be matched with a single start point and are not written into this file.
- `videos` is for following along during playback. For a timeline transcribed by the maker, the videos referred to may be listed in `credits.references`; when reposting someone else's timeline, list the original source in `credits.sources` (§9).
- **One entry per video**: two entries with the same `platform` and `id` (for `bilibili`, also the same `page`, defaulting to 1) point to the same video, and the later one produces the error `duplicateVideo`.
- **Unrecognized platforms**: entries whose `platform` is not `youtube` or `bilibili` are **skipped** with the warning `unknownPlatform`; the file is read as usual. Skipped entries are checked only for field types (`platform`, `id` are strings; `page`, `start` are numbers; `kind` is a string), not for ID, part, start point or kind, but they count toward the limit of 4 and keep their place in issue numbering. This leaves room to add platforms within version 1 later (§11).
- **When to connect to a platform**: a reader must not connect to a video platform just because the file contains `videos` (not even to fetch a thumbnail, title or duration); it connects only when the user explicitly asks to load a particular video.

## 4. Event kinds

| Kind | Meaning | `text` | `members` |
| --- | --- | --- | --- |
| `mix` | MIX chant | Required, non-empty, at most 120 code points | Optional |
| `call` | call | One of: text (required, non-empty, at most 60 code points), or `echo: true` with no text | Optional |
| `part` | Member singing part | **Not allowed** | Required, at least one |
| `note` | Cue (raise light sticks, jump, change color, etc.) | Required, non-empty, at most 60 code points | Optional |

### 4.1 Sing-along `echo`

`echo: true` may only be used on `call`, and cannot be combined with `text`: the player shows the line to sing along with from its own lyrics source, and the file does not contain the original text. `echo: false` is the same as omitting it and may be written on any kind.

### 4.2 Singing part `part`

Sung lines come from the player's lyrics, so `part` carries no text; the player uses `part` to mark which members sing each lyric line (the part that overlaps the lyric line the longest).

### 4.3 Names of MIXes and calls

The countdown “Next: …” (下一条：…) and accessibility announcements use the first applicable name below (reference implementation `CheerPresentation.title`):

1. A call with `echo: true` shows “Sing along” (跟唱);
2. If there is a `name`, use it (with leading and trailing whitespace removed);
3. If it corresponds to an entry in the built-in MIX library, use the library's name: check `mixRef` first; if there is no `mixRef` (or the library has no such entry), a `text` exactly equal to some library entry's `text` also counts;
4. Otherwise a MIX shows its first two words (§5.2, with names filled in), adding “…” if there are more than two words; a call shows “Call:” (Call：) and a cue shows “Cue:” (提示：), followed by the first 8 code points, adding “…” if longer; with no text, only “MIX”, “Call” or “Cue” (提示) is shown.

### 4.4 Unrecognized kinds

Events whose `kind` is not one of the four above are **skipped** with the warning `unknownKind`; the file is read as usual. Skipped events are checked only for field types (`start`, `end` are numbers, `text` is a string, …), not for time, member or text rules, but they count toward the limit of 2000 and keep their place in issue numbering (§7). This leaves room to add new event kinds within version 1 later (§11).

## 5. Text, word splitting and per-word data

### 5.1 Name slots

In `text`:

- `{name}`: filled with the names of this event's `members`, joined with “・” when there are several. An event that uses `{name}` must have `members`.
- `{name:<member id>}`: filled with the name of the given member; the id must be in the member list.
- `{{`, `}}`: literal braces.
- Any other brace usage is an error (e.g. `{nam}`, a lone `}`).

This lets a general MIX be applied to any group. Equivalent regular expression (whole-string match): `^(?:[^{}]|\{\{|\}\}|\{name(?::[^{}]+)?\})*$`.

### 5.2 Word splitting

`steps` and `readings` both correspond word by word. A piece of text is split into words by the following rules (consistent with the reference implementation `CheerSteps.words`):

1. Read character by character from the start; on encountering “！” (U+FF01) or “!” (U+0021), cut right after it, and trim leading and trailing whitespace (the set in §2) from the cut segment.
2. If the segment begins with closing parentheses “）” or “)” and there is already a previous word, move those parentheses in order to the end of the previous word (`（合成！）甲！` → `（合成！）`, `甲！`).
3. If what remains is non-empty, it becomes a word.
4. The remaining text after the last “！” is likewise trimmed of leading and trailing whitespace: if it consists entirely of closing parentheses and there is a previous word, it is merged into the last word; otherwise (if non-empty) it becomes the last word.

Text with no “！” is one word. Name slots stay in the word as written.

### 5.3 Per-word timing `steps`

- Only for `mix` / `call` with text (not for an `echo` call);
- The count equals the number of words, which is 1–64;
- Strictly increasing, each item ≥ 0 and < `end − start`.

If omitted, the player divides the event's duration evenly.

### 5.4 Readings `readings`

`{ "kana"?: [string…], "romaji"?: [string…] }`: the hiragana and Hepburn romanization of each word, without “！” or parentheses; an item may be an empty string (that word has no reading); `{name}` is kept as a slot, as in the text.

Readings “match” when: the event is a `mix` / `call` with text (not `echo`), at least one list is present, every list present has as many items as there are words, and each item is at most 120 code points with no line breaks. **A mismatch only produces the warning `readings`; the file is read as usual**, the readings of that event are discarded, and the player regenerates them from the text. When only one list is present, the player generates the other.

## 6. Validation rules and reading order

A shared file is read in the following order; if any of the first seven steps fails, reading stops:

1. Larger than 524 288 bytes (counting raw bytes, including the BOM) → `tooLarge`. Then strip a leading UTF-8 BOM.
2. Not JSON, or the top level is not an object → `notJSON`.
3. Any object has duplicate keys (keys are compared by code point after unescaping: `"text"` and `"\u0074ext"` are the same; precomposed and decomposed “é” are different) → `duplicateKey`, reporting only the first duplicate in the file.
4. `format` is not `"liveglow-cheer"` (including missing) → `wrongFormat`.
5. `version` missing, not a number, a boolean, or not an integer → `malformed`; any other integer → `unsupportedVersion`.
6. Scan the whole file: any object at any level containing a lyrics key (§10) → one `lyricField` each; nesting deeper than 8 levels → `tooDeep` (the top-level object is level 0; each object or array entered adds one).
7. Check structure and types according to §3: missing required field, wrong type, enum value not in the list (`permission`, `sources[].kind`, `references[].kind`) → `malformed` (only the first is reported). At this step, `videos[].platform` and `videos[].kind` are only checked to be strings.
8. Skip events of unrecognized kinds (§4.4, warning) and videos of unrecognized platforms (§3.6, warning).
9. Check the remaining rules of §3–§5 and list all errors and warnings. Any error means rejection.
10. Read succeeds: discard mismatched readings, sort events, normalize `isrc`.

A copy that exists only on the local device (a file saved by the reader itself) follows the same rules except for the “at least one author” requirement.

`cheer.schema.json` can express most of the rules in steps 4–7 and step 9. The following rules **cannot be expressed** by the Schema and readers must implement them separately: file size, BOM, duplicate keys, nesting depth, whether a link parses, member ids being unique, members referenced by events and slots existing, `end − start ≥ 0.05`, `end ≤ duration + 5`, `{name}` requiring members, the count / increasing order / within-duration rules of `steps`, whether `readings` match (warning), whether `retrieved` is a real date, the warning when `original` cites other people's material, and these rules for `videos`: the entry limit counting unrecognized platforms, entries on unrecognized platforms being checked only for types (the Schema checks ID, part, start point and kind only when the platform is recognized), and the rule that the same video must not be listed twice.

## 7. Reason codes

Each issue has a code (`code`) and a location (`path`), and some also have an accompanying value (`detail`). `path` separates keys with dots and writes indices in square brackets, e.g. `events[3].text`, `credits.sources[0].url`; `""` means the whole file. `events[i]` is always numbered by the original order in the file (skipped events of unrecognized kinds keep their place too).

**Errors** (the file is rejected):

| Code | detail | path | Meaning |
| --- | --- | --- | --- |
| `tooLarge` | | `""` | Larger than 512 KiB |
| `notJSON` | | `""` | Not a JSON object |
| `duplicateKey` | key name | location of the duplicate key | Duplicate keys in the same object |
| `wrongFormat` | | `format` | Not this format |
| `unsupportedVersion` | version number | `version` | A newer version |
| `malformed` | | location of the problem | Missing field or wrong type |
| `lyricField` | key name (as written) | location of the key | Contains a lyrics key |
| `tooDeep` | | `""` | Nested deeper than 8 levels |
| `songTitle` / `songArtist` | | `song.title` / `song.artist` | Empty or longer than 200 code points |
| `songDuration` | | `song.duration` | Not in (0, 7200] |
| `isrc` | | `song.isrc` | Malformed ISRC |
| `appleMusicID` | | `song.appleMusicID` | Not 1–20 digits |
| `offset` | | `offset` | Beyond ±10 |
| `generator` | | `generator` | Longer than 64 code points |
| `tooManyMembers` | | `members` | More than 64 members |
| `memberID` | | `members[i].id` | Malformed id |
| `duplicateMember` | | `members[i].id` | id duplicates an earlier member |
| `memberName` | | `members[i].name` | Empty or longer than 32 code points |
| `memberColor` | | `members[i].color` | Not `#RRGGBB` |
| `tooManyEvents` | | `events` | More than 2000 events (including unrecognized kinds) |
| `eventTime` | | `events[i]` | Starts before 0, or shorter than 0.05 s |
| `eventPastSongEnd` | | `events[i].end` | Ends later than song duration + 5 s |
| `unknownMember` | member id | `events[i].members` or `events[i].text` | Refers to a member not in the member list |
| `partWithoutMember` | | `events[i].members` | `part` has no members |
| `textRequired` | | `events[i].text` | Text missing or empty |
| `textForbidden` | | `events[i].text` | `part` has text |
| `textTooLong` | limit (120 or 60) | `events[i].text` | Text too long |
| `echo` | | `events[i].echo` | `echo: true` used on something other than a call, or together with text |
| `slot` | | `events[i].text` | Malformed braces |
| `slotWithoutMember` | | `events[i].text` | Uses `{name}` but the event has no members |
| `mixRef` | | `events[i].mixRef` | Used on something other than a MIX, or malformed |
| `steps` | | `events[i].steps` | Any rule in §5.3 not met |
| `eventName` | | `events[i].name` | Used on something other than a MIX / call, or empty, too long, or contains a line break |
| `authorMissing` | | `credits.authors` | A shared file has no author |
| `authorName` | | `credits.authors[i].name` | Empty or longer than 64 code points |
| `url` | | `…url` | Does not start with http:// / https://, or does not parse as a URL |
| `retrievedDate` | | `credits.sources[i].retrieved` or `credits.references[i].retrieved` | Not a real date `YYYY-MM-DD` |
| `sourceTitle` | | `credits.sources[i].title` or `credits.references[i].title` | Longer than 120 code points |
| `licenseRequired` | | `credits.license` | `open-license` without a license name |
| `note` | | `credits.note` | Longer than 200 code points |
| `tooManyVideos` | | `videos` | More than 4 videos (including unrecognized platforms) |
| `videoID` | | `videos[i].id` | ID does not match the platform's format |
| `videoPage` | | `videos[i].page` | Used on something other than `bilibili`, or not an integer 1–1000 |
| `videoStart` | | `videos[i].start` | Not between −7200 and 86400 |
| `videoKind` | | `videos[i].kind` | Not one of `mv`, `audio`, `performance`, `live`, `other` |
| `duplicateVideo` | | `videos[i]` | Points to the same video as an earlier entry |

**Warnings** (the file is read as usual):

| Code | detail | path | Meaning |
| --- | --- | --- | --- |
| `unknownKind` | kind name | `events[i].kind` | Skipped an unrecognized event |
| `readings` | | `events[i].readings` | Readings do not match and were discarded |
| `derivedMarkedOriginal` | | `credits.permission` | Marked original but the sources include other people's material; local use only |
| `unknownPlatform` | platform name | `videos[i].platform` | Skipped an unrecognized video platform |

Liveglow also has two warnings unrelated to the file content, produced at import and export by comparing against the current lyrics: `lyricOverlap` and `lyricsUnchecked` (§10).

## 8. Song matching

The player uses the following rules to decide whether a file belongs to the recording being played (reference implementation `CheerChart.Song.match`):

1. Both sides have a non-empty ISRC (compared after normalizing as in §3.2): equal means a match (strength `isrc`); different means **no match** — a different ISRC is a different recording (e.g. a live version).
2. Otherwise, if the file's `appleMusicID` is non-empty and equals that of the track being played: match (strength `catalog`). A difference does not veto (catalog IDs differ between regions); continue to step 3.
3. Otherwise compare metadata: if title and artist are each equal and non-empty after normalization, both durations are greater than 0, and the duration difference is ≤ max(3 s, playing duration × 1.5%), it is a match (strength `metadata`). Normalization: remove `<…>` tags; ignore case, diacritics and full-width/half-width differences; keep only letters, digits and combining marks (Unicode categories L, M, N).

When a song has multiple files, pick by strength (`isrc` > `catalog` > `metadata`), then by the most recent import time; the user may switch manually. `samples/match-cases.json` lists the reference cases.

Time conversion: `cheer time = playback position + file offset + user offset`. The user offset is saved per song by the player (in Liveglow ±5 s in steps of 0.1 s) and is not written into the file. When playing with a video from `videos`, the playback position is `video position − start` (§3.6).

## 9. Permission status and sharing

| `permission` | Meaning | Shareable? |
| --- | --- | --- |
| `original` | A version transcribed and calibrated by the maker; may include references | Yes; but if `sources` contains a source other than `self`, a warning is given and the file is for local use only |
| `open-license` | The source has an explicit open license (stated in `license`) | Yes, keeping the credit |
| `consented` | The original author or the official party agreed to the repost | Yes, keeping the credit |
| `public-only` | The reposted original timeline is merely publicly visible | Local use only |
| `official` | Official cheer guide, reposting not explicitly allowed | Local use only |
| `unknown` | Not stated | Local use only |

A “local use only” file is still a valid file and may be read and used; the player just does not export it as a shareable file. `references` (§3.5) and `videos` (§3.6) do not affect whether a file is shareable.

## 10. No lyrics text

A shared file must not contain lyrics text. This is ensured at three levels:

1. **Format level (part of file validity)**: in an object at any level, a key whose lowercase form is one of `lyrics`, `lyric`, `lrc`, `yrc`, `krc`, `qrc`, `tlyric`, `lines`, `words` causes rejection (`lyricField`), unknown fields included; `part` must not have text; every piece of text has a length limit. Note that “K” (U+212A KELVIN SIGN) lowercases to “k”.
2. **Content level (done by the player at import and export; not part of file validity)**: compare event text, readings and `credits.note` line by line with the currently loaded lyrics. Both sides are normalized as in §8, name slots are removed, CJK characters (U+2E80 and above) have weight 2 and others have weight 1; if the two share a run of consecutive characters with weight ≥ 8 (about 4 Chinese characters or 8 letters), it counts as lyric overlap (`lyricOverlap`), and the text must be rewritten before sharing. When there are no lyrics to compare against, `lyricsUnchecked` is given and the maker must confirm before sharing.
3. **Expression level**: sing-along uses `echo: true` without the original text.

## 11. Versioning rules

- `version` is an integer. A reader accepts only the versions it supports; on a higher version it refuses to read and prompts the user to update (`unsupportedVersion`), without trying to guess.
- Within version 1, **only optional fields are added** (`steps`, `readings`, `tapped`, `name`, and the top-level `videos` added in 2026-12 were all added this way): the behavior when a new field is absent must match that of an older reader that does not recognize it; the meaning of existing fields is not changed, existing limits are not tightened, and no required fields are added. New event kinds may also be added within version 1; older readers skip them (§4.4).
- Old files are always read as usual: a file without new fields is displayed with the default behavior.
- Unknown fields: ignored when reading, but still subject to the lyrics key, duplicate key and nesting depth checks. **They are kept as-is when re-saving or exporting** (§14 item 7), so that a new file saved through an older player does not lose content. New fields must not use a lyrics key as their name.
- Older readers encountering `videos`: they ignore it as an unknown field. Older versions of Liveglow that do not keep unknown fields (versions before 2026-12) drop it when re-saving; the timeline itself is not affected.
- When a meaning needs to change, a limit needs to be tightened, or a required field needs to be added, the version goes up to 2; the version 2 specification must state how to read version 1 files.

## 12. Reference samples

`samples` in `samples/expected.json` lists every sample:

| Field | Meaning |
| --- | --- |
| `file` | Path relative to `samples/` |
| `description` | What the sample tests |
| `valid` | Whether reading it as a shared file succeeds |
| `errors` | On failure, all errors: `{ code, path, detail? }` |
| `warnings` | On success, all warnings |
| `sharing` | On success, whether it can be shared: `shareable` or `localOnly` |
| `eventStarts` | On success, the `start` of the events read (unrecognized kinds skipped, sorted) |
| `isrc` | On success, the normalized ISRC (only given in relevant samples) |
| `schema` | Whether validation with `cheer.schema.json` alone passes; `null` means the file is not JSON. Used to check the Schema itself; it does not replace the full rules of section 6 |

`errors` and `warnings` are compared as sets, ignoring order. Implementations must make `valid`, `errors` / `warnings`, `sharing` and `eventStarts` of every sample match the list; the reference tests are Liveglow's [`CheerSpecTests.swift`](https://github.com/alexpsz/liveglow/blob/main/native/MiraNative/Tests/MiraStageHostTests/CheerSpecTests.swift) (Swift reader) and [`tests/cheer-spec.test.js`](https://github.com/alexpsz/liveglow/blob/main/tests/cheer-spec.test.js) (Schema), and CheerBook's [`tests/cheer.test.js`](https://github.com/alexpsz/cheerbook/blob/main/tests/cheer.test.js) (JavaScript reader).

Samples use only synthetic content: song titles, groups, members, authors and chants are all made up, links use only `example.com`, and there are no real lyrics or account data.

## 13. Built-in MIX library `mix-library.json`

MIXes and calls common to idol live shows, credited to “cheer-community tradition” (应援圈传统), CC0. Only chants confirmed as general by cross-checking several independent public pages are included; chants specific to one group are not. Categories, ordering and descriptions are not copied from any website. New entries are proposed by the community in CheerBook (`mix/proposals/`, see `mix/README.md` in the CheerBook repository) and, after review and merge, appended to the end of `entries`; the ids and source codes of existing entries do not change.

| Field | Meaning |
| --- | --- |
| `format` / `version` | `"liveglow-cheer-mix-library"` / `1` |
| `license` | `"CC0-1.0"` |
| `credit` | Credit “cheer-community tradition” (应援圈传统) |
| `retrieved` | Date the source pages were retrieved |
| `sources` | Source code → page address |
| `entries[]` | Entries; their order is the display order |

Rules for the file header: `format` and `version` as above; `license` must be `"CC0-1.0"`; `credit` non-empty; `retrieved` a real date; `sources` has at least one item and every address is an http / https link. If any of these is not met, the whole library is not loaded.

Each entry (all fields required unless marked “optional”):

| Field | Rules |
| --- | --- |
| `id` | `^[a-z0-9][a-z0-9._-]{0,53}$` (so that `tradition:<id>` is still a valid `mixRef`), unique within the library; events refer to it with `mixRef: "tradition:<id>"` |
| `name` | Name, non-empty |
| `kind` | `mix` or `call` |
| `text` | The original Japanese text to insert, non-empty, with `{name}` as the member slot; when inserted as-is it must form a valid event: valid name slots (§5.1) and length within the limit for that kind (§4) |
| `romaji` | Romanization of the whole line (for display), non-empty |
| `bars` | `[min, max]` number of bars (approximate), integers with 1 ≤ min ≤ max; recommendations match by range, and insertion uses the lower bound |
| `positions` | Common positions, taken from `intro` (intro), `afterMix` (following a MIX), `interlude` (interlude), `chorusLead` (before the chorus), `outro` (outro), `verse` (while someone is singing); an empty array means the entry takes no part in automatic recommendations |
| `sources` | Source codes, at least two and no duplicates, all present in the header's `sources` |
| `note` | Optional, usage notes |
| `readings` | Manually checked per-word hiragana and romanization; both `kana` and `romaji` must be present and must match according to §5.4 |
| `readingNote` | Optional, explanation of a reading that cannot be looked up in a dictionary |
| `retrieved` | Optional, the date the source pages for this entry were retrieved (a real date `YYYY-MM-DD`); if omitted, the header's `retrieved` applies. Entries merged from community proposals all include this field |

Non-conforming entries are skipped and the remaining entries are used as usual. Liveglow bundles this file into the app (`Contents/Resources/cheer-mix-library.json`; at build time it is verified to be byte-for-byte identical to the copy in `spec/cheer/` of the Liveglow repository) and reads it from there; when the file or an entry is rejected, the reason is written to the system log (category `Cheer`, recording only the file name, the entry id and the rule violated).

## 14. Edge-case rules

The following seven items are edge cases found while writing the specification where implementations naturally behave differently; each is now fixed as a single rule. Liveglow implements them; the web version and other readers must implement them as well, and each has reference samples. Normal files are unaffected.

1. **Length in code points**: all length limits count Unicode code points (§2). In JavaScript, use `[...text].length` or count code point by code point; do not use `text.length` (UTF-16 units) or `Intl.Segmenter` (graphemes). Samples: `valid/text-combining-at-limit`, `invalid/call-text-combining-too-long`.
2. **One whitespace set**: all leading/trailing trimming (emptiness checks, word splitting, ISRC whitespace removal) uses the set in §2: Unicode White_Space plus U+200B and U+FEFF. JavaScript's `trim()` and `\s` do not include U+0085 or U+200B and cannot be used directly. Samples: `valid/whitespace-set`, `invalid/blank-title-bom`, `invalid/blank-artist-nel`, `invalid/blank-artist-zero-width-space`.
3. **`null` equals absent**: writing `null` for an optional field is exactly the same as omitting it (§3). Sample: `valid/null-optional`.
4. **Links and ISRC**: a link is acceptable if it starts with `http://` or `https://` (case-insensitive) and parses as a URL (§3.5); an ISRC accepts only ASCII letters and digits: after removing hyphens and whitespace, ASCII letters are uppercased, and any remaining non-ASCII character makes it invalid (§3.2). Samples: `valid/link-forms`, `invalid/link-unparseable`, `invalid/link-bad-port`, `valid/isrc-spaced`, `invalid/isrc-non-ascii`.
5. **Duplicate keys and BOM**: files must not be written with duplicate keys; a file with duplicate keys is invalid when read (`duplicateKey`). JSON parsers usually do not report duplicate keys (`JSON.parse` takes the last one), so readers must detect them separately before parsing: keys are compared by code point after unescaping, and the first duplicate in the file is reported. Strip a leading UTF-8 BOM before reading. Samples: `invalid/duplicate-key-root`, `invalid/duplicate-key-escaped`, `valid/bom-prefixed`.
6. **Event numbering and the limit**: `events[i]` in issues is always numbered by the original order in the file, with skipped unknown kinds keeping their place; the limit of 2000 counts all events. Samples: `invalid/unknown-kind-then-error`, `invalid/too-many-events-with-unknown`.
7. **Re-saving keeps unknown fields**: when a reader re-saves or exports a file it has read, it keeps the content it does not recognize as-is: unknown keys at the top level and in every known object (`song`, members, events, `readings`, `credits`, authors, sources, references, `submittedBy`, videos), events of unrecognized kinds (§4.4), and videos on unrecognized platforms (§3.6). “As-is” means the values are unchanged: key order, indentation and number notation may change according to the writer's rules (Liveglow sorts by key name and writes `1.0` as `1`), and numbers beyond double precision can lose precision; an unknown key whose value is `null` is still written out, while `null` in a known optional field is still the same as absent (§3) and is omitted when writing; an optional array written as `[]` is the same as absent and may also be omitted when writing. The lyrics key, duplicate key and nesting depth checks still apply, but the retained text has not undergone the content-level lyrics check (§10 item 2), so **files shared with others** (shared exports, submissions) contain only the fields in this specification and carry no retained unknown content; the community submission service also accepts only these fields. Liveglow implements this (local saves keep it, shared exports do not); the CheerBook web editor currently writes only the fields it recognizes (including `videos`). Events of unrecognized kinds and known events with the same start and end keep their order from the file. Known limitation: two unknown keys in the same object that differ only by Unicode canonical equivalence (e.g. precomposed “é” and “e” plus U+0301) are two different keys according to §6 step 3, but only one of them remains after Liveglow re-saves; this only affects unknown fields, and the samples do not include this case. Sample: `valid/unknown-fields-saved` (byte-for-byte unchanged after Liveglow reads and re-saves it).

One point still needs attention: whether something “parses as a URL” is decided by each platform's URL parser (Foundation `URL(string:)` in Liveglow, WHATWG `new URL()` on the web), and the two disagree on a very small number of malformed links (such as just `https://`, or a backslash in the host name); the samples include only cases where both agree.
