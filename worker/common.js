import { createHash } from 'node:crypto';

export const REPO = '/repos/alexpsz/cheerbook';
export const hex = /^[a-f\d]{40}$/;
export const sha256 = value => createHash('sha256').update(value).digest('hex');

// Every refusal carries a stable `code` beside its Chinese `error`: the page shows its own
// language's words for the code (i18n messages.worker.<code>), and the Chinese sentence when it has none.
// `extra` adds `params` (values for the words), or `issue` ({ code, path, detail }, a format problem).
export class SubmissionError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function reject(status, code, message, extra = {}) { throw new SubmissionError(status, code, message, extra); }

// Apply the cap even if Content-Length is absent or inaccurate.
export async function boundedText(message, limit) {
  const length = message.headers.get('content-length');
  if (length && Number(length) > limit) reject(413, 'bodyTooLarge', '内容太大，无法读取。');
  if (!message.body) reject(400, 'bodyMissing', '缺少内容。');
  const reader = message.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let text = '', bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        reject(413, 'bodyTooLarge', '内容太大，无法读取。');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
