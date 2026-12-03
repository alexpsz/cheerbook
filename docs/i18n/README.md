# 文档的参考译文 · Reference translations

中文为正本；这里的日本語、English、한국어 译本只供参考，二者不一致时以中文为准。

The Simplified Chinese documents are authoritative. The Japanese, English and Korean versions here are reference translations; where they differ, the Chinese original prevails.

| 原文 · Original | 日本語 | English | 한국어 |
| --- | --- | --- | --- |
| [`spec/README.md`](../../spec/README.md)（格式 · format） | [ja/README.md](./ja/README.md) | [en/README.md](./en/README.md) | [ko/README.md](./ko/README.md) |
| [`CONTRIBUTING.md`](../../CONTRIBUTING.md)（投稿指南 · contributing） | [ja/CONTRIBUTING.md](./ja/CONTRIBUTING.md) | [en/CONTRIBUTING.md](./en/CONTRIBUTING.md) | [ko/CONTRIBUTING.md](./ko/CONTRIBUTING.md) |
| [`docs/review.md`](../review.md)（审核标准 · review） | [ja/review.md](./ja/review.md) | [en/review.md](./en/review.md) | [ko/review.md](./ko/review.md) |

## 发现过期

每份译本第一行记着它依据的原文与提交：

```
<!-- translation-of: CONTRIBUTING.md @ <提交 SHA> -->
```

看原文在那之后改了什么：

```bash
git diff <提交 SHA> HEAD -- CONTRIBUTING.md
```

有改动就按差异更新译本，并把第一行与开头提示里的提交号换成新的。译本落后时仍可阅读，但以中文正本为准。
