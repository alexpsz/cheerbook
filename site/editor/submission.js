// Load the challenge only after the visitor presses Submit or confirms an update.
// Its words are the page's: /i18n/editor.<locale>.js gives messages.submit.* and the
// service's refusals, said by code (messages.worker.<code>, or a format issue as the editor says it).
import lib from '/editor/lib.js';
import { setText, storage } from '/editor/dom.js';

const endpoint = '/api/submissions';
const submitterKey = 'cheerbook.editor.submission.v1';
const challengeURL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptReady;

function challengeAPI() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptReady) return scriptReady;
  scriptReady = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    function fail() {
      clearTimeout(timer);
      script.remove();
      scriptReady = null;
      reject(new Error('challenge'));
    }
    const timer = setTimeout(fail, 15000);
    script.src = challengeURL;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return scriptReady;
}

const PAGE_LOCALES = ['zh-Hans', 'ja', 'en', 'ko'];
// When the page's words are missing (their script failed to load, or a language lacks one), the panel
// still speaks: these are i18n/zh-Hans/messages.json's messages.submit.*, word for word
// (tests/submission-form.test.js keeps them so). CJK on purpose: the last resort, not the source.
export const FALLBACK = Object.freeze({
  'messages.submit.loading': '正在加载人机验证…',
  'messages.submit.interactive': '完成验证后会自动提交。',
  'messages.submit.detailsChanged': '资料有改动，请重新提交。',
  'messages.submit.expired': '验证已过期，请重新验证。',
  'messages.submit.timedOut': '验证已超时，请重新验证。',
  'messages.submit.challengeFailed': '人机验证失败，请重新验证。',
  'messages.submit.editorUnavailable': '免账号投稿暂时不可用。可以下载分享文件，或自行在 GitHub 提交。',
  'messages.submit.sending': '正在创建投稿记录…',
  'messages.submit.entrySending': '{label}：正在投稿…',
  'messages.submit.entryResult': '{label}：{reason}',
  'messages.submit.failed': '投稿失败，请稍后重试。',
  'messages.submit.noReceipt': '未收到可核对的投稿记录链接，请稍后重试。',
  'messages.submit.receiptLink': '查看投稿 #{number}',
  'messages.submit.done': '投稿已创建。请保存链接，随时查看检查与审核进度。',
  'messages.submit.unknown': '暂时无法确认投稿结果，草稿仍可编辑。请重新验证后重试。',
});

// `onResult(result)`, when given, hears the service's answer to a submission that went through (the edit key's outcome);
// `keyOnPageOnly()` says whether the edit key in use lives on this page only (the browser would not save it).
export function setupSubmission($, prepare, onResult = null, keyOnPageOnly = () => false) {
  const t = lib.i18n.liveTranslator(() => globalThis.CB_MESSAGES, { fallback: FALLBACK, warn: text => console.warn(text) });
  // What a refusal says: the service's code in the page's language, its Chinese sentence when the page lacks the word.
  const refusal = result => lib.messages.workerMessage(result, t.locale, globalThis.CB_MESSAGES?.messages || null) || t('messages.submit.failed');
  const name = $('submission-name'), contact = $('submission-contact'), nameError = $('submission-name-error');
  const separate = $('submission-separate'), nameField = $('submission-name-field');
  const message = $('submission-status'), send = $('share-submit'), challenge = $('submission-challenge');
  const verification = $('submission-verification'), hint = $('submission-challenge-hint');
  const receipt = $('submission-receipt'), done = $('submission-done'), agreement = $('submission-agreement');
  const share = $('share-dialog'), dialog = $('submission-update-dialog'), confirm = $('submission-update-confirm');
  let session = null, pending = null, offered = null, statusKey = null;

  // Who sends it: the one author in 作者名, unless 不用作者名，换个昵称投稿 is ticked.
  function nickname() {
    if (separate.checked) return name.value.trim();
    return session.authors?.length === 1 ? session.authors[0] : '';
  }

  function showSeparate(on) {
    separate.checked = on;
    nameField.hidden = !on;
    if (!on) clearNameError();
  }

  function requestedPath() {
    return session.original?.path ?? session.pathFor?.(nickname());
  }

  // A draft opened from a community file is that revision edited, and is only ever sent against it: over a newer
  // revision the whole file would replace it and drop what changed there. That holds for a new file at the same
  // path too. Another file matched by the nickname's path is replaced whole on purpose, so it follows the index.
  function target() {
    const { original, source, revisions } = session;
    if (original) return original;
    const path = requestedPath();
    if (source?.sha256 && path === source.path) return source;
    return revisions.get(path) ?? null;
  }

  function isSource(revision) {
    return !!revision && revision.path === session.source?.path && revision.sha256 === session.source.sha256;
  }

  function say(key, text = key ? t(key) : '') {
    statusKey = key;
    message.textContent = text;
  }

  function showChecking() {
    say(null, message.getAttribute('data-checking-label'));
  }

  function update() {
    const revision = session && target();
    const busy = session?.loading || pending || session?.sending;
    send.disabled = !!(busy || !session?.eligible || !session.siteKey || session.submitted);
    send.hidden = !!session?.submitted;
    agreement.hidden = !!session?.submitted;
    done.hidden = !session?.submitted;
    setText(send, send.getAttribute(revision ? 'data-update-label' : 'data-submit-label'));
    if (revision) send.setAttribute('aria-haspopup', 'dialog');
    else send.removeAttribute('aria-haspopup');
    // The edit key (editkey.js) shows only when it asks something of the visitor: a change to a file already in the
    // library (from another browser, that is where they paste theirs), or a key the browser would not save (gone
    // with the page, so it stays at hand to copy). A new file otherwise makes and sends it by itself, and its
    // receipt offers the copy. Once sent, the panel is left as it is (a failed copy opens it to show the key).
    const key = $('edit-key');
    if (key && !session?.submitted) key.hidden = !revision && !keyOnPageOnly();
    confirm.disabled = send.disabled || !offered || revision?.path !== offered.path || revision.sha256 !== offered.sha256;
  }

  function isCurrent(attempt) {
    return pending === attempt && share.open;
  }

  function clearChallenge() {
    const attempt = pending;
    pending = null;
    verification.hidden = true;
    hint.hidden = true;
    if (attempt?.widget != null) {
      try { attempt.api.remove(attempt.widget); }
      catch { challenge.replaceChildren(); }
    }
  }

  function describeChallenge() {
    hint.textContent = t('messages.submit.interactive');
    hint.hidden = false;
  }

  function invalidate() {
    if (!pending) return;
    clearChallenge();
    say('messages.submit.detailsChanged');
    update();
  }

  async function loadRevisions(current) {
    try {
      const response = await fetch('/index.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      const index = response.ok && await response.json();
      if (!Array.isArray(index?.cheers)) return;
      current.revisions = new Map(index.cheers.filter(item => typeof item?.path === 'string' && /^[a-f0-9]{64}$/.test(item.sha256))
        .map(({ path, sha256 }) => [path, { path, sha256 }]));
    } catch { /* The service still refuses unconfirmed overwrites. */ }
  }

  async function loadConfig(current) {
    try {
      const response = await fetch(endpoint + '/config', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const config = response.ok && await response.json();
      if (typeof config?.siteKey === 'string') current.siteKey = config.siteKey;
    } catch { /* Keep the other ways to share available. */ }
  }

  function clearReceipt() {
    receipt.hidden = true;
    receipt.removeAttribute('href');
  }

  function close() {
    if (dialog.open) dialog.close();
    clearChallenge();
    clearReceipt();
    offered = null;
    session = null;
    update();
  }

  async function open(pathFor = null) {
    close();
    const { nickname: last, contact: address } = storage.get(submitterKey) ?? {};
    // Only what the service accepted is stored. Ignore records of the wrong shape or beyond the form's limits.
    const validName = typeof last === 'string' && last.trim() && [...last].length <= name.maxLength;
    const validContact = typeof address === 'string' && address.length <= contact.maxLength;
    name.value = validName ? last : '';
    contact.value = validContact ? address : '';
    showSeparate(false);
    const current = session = { pathFor, revisions: new Map(), loading: true, remembered: validName ? last.trim() : '' };
    showChecking();
    update();
    await Promise.all([loadConfig(current), pathFor && loadRevisions(current)]);
    if (session !== current) return;
    current.loading = false;
    say(current.siteKey ? null : 'messages.submit.editorUnavailable');
    update();
  }

  // `authors`: the names in 作者名; `foreign`: they came with a file (from the community or imported), so they may be
  // someone else's, and the visitor is taken for the author only when that is the name they last sent under.
  // `original`: the revision to update when "修改原文件" is chosen; `source`: the revision the draft was opened from,
  // whatever is chosen (null for a draft of the visitor's own).
  function refresh(eligible, { authors, foreign }, original, chart, source = null) {
    if (!session) return;
    if (session.eligible !== eligible || session.chart !== chart ||
      session.original?.path !== original?.path || session.original?.sha256 !== original?.sha256 ||
      session.source?.path !== source?.path || session.source?.sha256 !== source?.sha256) invalidate();
    Object.assign(session, { eligible, original, chart, source, authors });
    const several = authors.length > 1;
    // Set once as the dialog opens; after that the box is the visitor's. (Ticking it re-renders the dialog first.)
    if (!session.decided) separate.checked = several || (foreign && authors[0] !== session.remembered);
    session.decided = true;
    separate.disabled = several;
    showSeparate(separate.checked);
    update();
  }

  function clearNameError() {
    nameError.hidden = true;
    name.removeAttribute('aria-invalid');
  }

  // An author's name may hold what a submitter name cannot (a joined emoji, say): then the visitor names themself.
  function checkName() {
    if (lib.paths.submitterName(nickname())) return true;
    showSeparate(true);
    // The name that names the file has changed with it, so 投稿 or 更新已有文件… is said again.
    update();
    nameError.textContent = name.value.trim() ? t('messages.worker.nickname') : nameError.getAttribute('data-required-label');
    nameError.hidden = false;
    name.setAttribute('aria-invalid', 'true');
    name.focus();
    return false;
  }

  async function verify(revision) {
    let payload;
    try { payload = prepare(revision); }
    catch (error) { say(null, error.message); return; }
    const lang = document.documentElement.lang;
    const locale = PAGE_LOCALES.includes(lang) ? { locale: lang } : {};
    const fields = { ...payload, nickname: nickname(), contact: contact.value.trim(), rightsConfirmed: true, ...locale };
    const attempt = pending = { fields, path: requestedPath(), fromSource: isSource(revision) };
    say('messages.submit.loading');
    update();
    function fail(key) {
      if (!isCurrent(attempt)) return;
      clearChallenge();
      say(key);
      update();
    }
    try {
      const api = await challengeAPI();
      if (!isCurrent(attempt)) return;
      attempt.api = api;
      verification.hidden = false;
      attempt.widget = api.render(challenge, {
        sitekey: session.siteKey, action: 'submit_chart', execution: 'execute', appearance: 'interaction-only',
        'refresh-expired': 'manual', 'refresh-timeout': 'never', retry: 'never',
        language: lib.messages.challengeLanguage(t.locale),
        'before-interactive-callback': () => {
          if (!isCurrent(attempt)) return;
          say(null);
          describeChallenge();
        },
        callback: token => { if (isCurrent(attempt)) void submit(attempt, token); },
        'expired-callback': () => fail('messages.submit.expired'),
        'timeout-callback': () => fail('messages.submit.timedOut'),
        'error-callback': () => { fail('messages.submit.challengeFailed'); return true; },
      });
      if (isCurrent(attempt)) api.execute(challenge);
      else if (attempt.widget != null) api.remove(attempt.widget);
    } catch {
      // The challenge could not load (blocked or offline): pressing again may help, and the other ways to share do.
      fail('messages.submit.editorUnavailable');
    }
  }

  async function submit(attempt, token) {
    const current = session;
    const { fields } = attempt;
    const { nickname, contact: address, target: revision } = fields;
    current.sending = true;
    clearReceipt();
    clearChallenge();
    update();
    const body = JSON.stringify({ ...fields, token });
    const song = JSON.parse(fields.chart).song;
    const label = song ? song.artist + ' · ' + song.title : nickname;
    const entry = document.createElement('li');
    entry.textContent = t('messages.submit.entrySending', { label });
    const history = $('submission-history');
    history.hidden = false;
    history.prepend(entry);
    say('messages.submit.sending');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        signal: AbortSignal.timeout(45000), redirect: 'error', credentials: 'omit',
      });
      const result = await response.json();
      if (!response.ok) {
        const retryHere = current.pathFor && !attempt.fromSource && (result?.code === 'fileExists' || (revision && result?.code === 'originalChanged'));
        if (retryHere && session === current) {
          current.refreshPath = attempt.path;
          current.revisions.delete(attempt.path);
          say('editor.share.retryUpdate');
          await loadRevisions(current);
        }
        throw new Error(retryHere ? t('editor.share.retryUpdate') : refusal(result));
      }
      if (typeof result?.url !== 'string' || !/^https:\/\/github\.com\/alexpsz\/cheerbook\/pull\/[1-9]\d*$/.test(result.url)) {
        throw new Error(t('messages.submit.noReceipt'));
      }
      storage.set(submitterKey, { nickname, contact: address });
      const link = document.createElement('a');
      link.href = result.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = t('messages.submit.receiptLink', { number: result.url.split('/').pop() });
      entry.replaceChildren(label + ' · ', link);
      if (session !== current || !share.open) return;
      onResult?.(result);
      current.submitted = true;
      receipt.href = result.url;
      receipt.hidden = false;
      say('messages.submit.done');
    } catch (error) {
      const reason = error instanceof TypeError || error.name === 'TimeoutError' || error instanceof SyntaxError
        ? t('messages.submit.unknown') : error.message;
      entry.textContent = t('messages.submit.entryResult', { label, reason });
      if (session === current && share.open) say(null, reason);
    } finally {
      current.sending = false;
      if (session === current) update();
    }
  }

  name.addEventListener('input', clearNameError);
  separate.addEventListener('change', () => {
    showSeparate(separate.checked);
    invalidate();
    update();
  });
  share.addEventListener('input', event => { if (!event.target.closest('#edit-key')) invalidate(); });
  send.addEventListener('click', async () => {
    if (send.disabled || !checkName()) return;
    const current = session;
    const path = requestedPath();
    if (path && current.refreshPath === path && !current.revisions.has(path)) {
      current.loading = true;
      update();
      await loadRevisions(current);
      if (session !== current || !share.open) return;
      current.loading = false;
      update();
      if (requestedPath() !== path || !current.revisions.has(path) || send.disabled) return;
    }
    const revision = target();
    if (!revision) return verify(null);
    offered = revision;
    $('submission-update-target').textContent = revision.path;
    update();
    dialog.showModal();
  });
  confirm.addEventListener('click', () => {
    if (!dialog.open || confirm.disabled) return;
    const revision = offered;
    offered = null;
    dialog.close();
    return verify(revision);
  });
  dialog.addEventListener('close', () => { if (!dialog.open) offered = null; });
  document.addEventListener?.('cb-locale-change', () => {
    if (statusKey) say(statusKey);
    else if (session?.loading) showChecking();
    if (!hint.hidden) describeChallenge();
    update();
  });
  return { open, close, refresh };
}
