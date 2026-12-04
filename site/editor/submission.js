// The challenge is loaded only after the visitor chooses the accountless channel.
// Its words are the page's: /i18n/editor.<locale>.js gives messages.submit.* and the
// service's refusals, said by code (messages.worker.<code>, or a format issue as the editor says it).
import lib from '/editor/lib.js';
import { storage } from '/editor/dom.js';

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
  'messages.submit.challenge': '请完成人机验证。',
  'messages.submit.verified': '已完成人机验证。',
  'messages.submit.expired': '验证已过期，请重新验证。',
  'messages.submit.timedOut': '验证已超时，请重新验证。',
  'messages.submit.challengeFailed': '人机验证失败，请重新验证。',
  'messages.submit.unavailable': '免账号投稿暂时不可用。可以重试、下载文件，或自行在 GitHub 提交。',
  'messages.submit.sending': '正在创建投稿记录…',
  'messages.submit.entrySending': '{label}：正在投稿…',
  'messages.submit.entryResult': '{label}：{reason}',
  'messages.submit.failed': '投稿失败，请稍后重试。',
  'messages.submit.noReceipt': '未收到可核对的投稿记录链接，请稍后重试。',
  'messages.submit.receiptLink': '查看投稿 #{number}',
  'messages.submit.done': '投稿已创建。请保存链接，随时查看检查与审核进度。',
  'messages.submit.unknown': '暂时无法确认投稿结果，草稿仍可编辑。请重新验证后重试。',
});

// `onResult(result)`, when given, hears the service's answer to a submission that went through (the edit key's outcome).
export function setupSubmission($, prepare, onResult = null) {
  const t = lib.i18n.liveTranslator(() => globalThis.CB_MESSAGES, { fallback: FALLBACK, warn: text => console.warn(text) });
  // What a refusal says: the service's code in the page's language, its Chinese sentence when the page lacks the word.
  const refusal = result => lib.messages.workerMessage(result, t.locale, globalThis.CB_MESSAGES?.messages || null) || t('messages.submit.failed');
  const panel = $('submission-panel'), name = $('submission-name'), contact = $('submission-contact');
  const rights = $('submission-rights'), message = $('submission-status'), send = $('submission-send');
  const retry = $('submission-retry'), receipt = $('submission-receipt'), done = $('submission-done');
  let generation = 0, widget = null, api = null, token = '', sending = false, submitted = false;

  const updateButton = $('submission-update'), dialog = $('submission-update-dialog'), confirm = $('submission-update-confirm');
  let pathFor = null, revisions = new Map(), loadingIndex = false, offered = null;
  const match = () => revisions.get(pathFor?.(name.value.trim()));

  // The index identifies a published revision without opening it over the visitor's draft.
  async function loadRevisions(attempt) {
    if (!pathFor) return;
    loadingIndex = true;
    update();
    try {
      const response = await fetch('/index.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      const index = response.ok && await response.json();
      if (attempt !== generation || !Array.isArray(index?.cheers)) return;
      revisions = new Map(index.cheers.filter(item => typeof item?.path === 'string' && /^[a-f0-9]{64}$/.test(item.sha256))
        .map(({ path, sha256 }) => [path, { path, sha256 }]));
    } catch { /* A new submission can still proceed: the service refuses every unconfirmed overwrite. */ }
    finally {
      if (attempt === generation) { loadingIndex = false; update(); }
    }
  }

  let statusKey = null;
  function say(key) {
    statusKey = key;
    message.textContent = t(key);
  }
  document.addEventListener?.('cb-locale-change', () => { if (statusKey) say(statusKey); });
  function update() {
    send.disabled = loadingIndex || sending || submitted || !name.value.trim() || !rights.checked || !token;
    // Once the submission exists there is nothing left to send: the way out takes its place.
    const target = match();
    send.hidden = submitted || !!target;
    updateButton.hidden = submitted || !target;
    updateButton.disabled = send.disabled;
    confirm.disabled = send.disabled || !offered || target !== offered;
    done.hidden = !submitted;
  }

  function clearWidget() {
    generation++;
    token = '';
    if (widget !== null) api.remove(widget);
    widget = null;
    retry.hidden = true;
    update();
  }

  async function verify() {
    clearWidget();
    const attempt = generation;
    void loadRevisions(attempt);
    say('messages.submit.loading');
    try {
      const response = await fetch(endpoint + '/config', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const config = response.ok && await response.json();
      if (!config || typeof config.siteKey !== 'string' || !config.siteKey) throw new Error();
      if (attempt !== generation) return;
      api = await challengeAPI();
      if (attempt !== generation) return;
      function unavailable(key) {
        if (attempt !== generation || submitted || sending) return;
        token = '';
        say(key);
        retry.hidden = false;
        update();
      }
      say('messages.submit.challenge');
      widget = api.render($('submission-challenge'), {
        sitekey: config.siteKey, action: 'submit_chart', 'refresh-expired': 'manual', retry: 'never',
        language: lib.messages.challengeLanguage(t.locale),
        callback(value) {
          if (attempt !== generation) return;
          token = value;
          retry.hidden = true;
          say('messages.submit.verified');
          update();
        },
        'expired-callback': () => unavailable('messages.submit.expired'),
        'timeout-callback': () => unavailable('messages.submit.timedOut'),
        'error-callback': () => { unavailable('messages.submit.challengeFailed'); return true; },
      });
    } catch {
      if (attempt !== generation) return;
      say('messages.submit.unavailable');
      retry.hidden = false;
    }
  }

  function close() {
    if (dialog.open) dialog.close();
    pathFor = null;
    revisions.clear();
    loadingIndex = false;
    offered = null;
    clearWidget();
    sending = false;
    submitted = false;
    panel.hidden = true;
    receipt.hidden = true;
    receipt.removeAttribute('href');
    $('share-submit').setAttribute('aria-expanded', 'false');
    rights.checked = false;
    update();
  }

  function open(defaultName, candidatePath = null) {
    if (!panel.hidden) { $('submission-title').focus(); return; }
    panel.hidden = false;
    $('share-submit').setAttribute('aria-expanded', 'true');
    $('submission-title').focus();
    pathFor = candidatePath;
    const { nickname, contact: address } = storage.get(submitterKey) ?? {};
    // Only what the service accepted is ever stored (see submit), so its rules are not repeated here:
    // a record of the wrong shape or beyond the form's own limits is simply not used.
    const validName = typeof nickname === 'string' && nickname.trim() && [...nickname].length <= name.maxLength;
    const validContact = typeof address === 'string' && address.length <= contact.maxLength;
    name.value = validName ? nickname : defaultName;
    contact.value = validContact ? address : '';
    verify();
  }

  async function submit(target = null) {
    if (send.disabled || (match() ?? null) !== target) return;
    let payload;
    try { payload = prepare(target); }
    catch (error) { statusKey = null; message.textContent = error.message; return; }
    const nickname = name.value.trim(), address = contact.value.trim();
    if (!nickname || !rights.checked || !token) return;
    sending = true;
    receipt.hidden = true;
    receipt.removeAttribute('href');
    // The language the page is in, for the maintainer; the Worker keeps only one of the four.
    const lang = document.documentElement?.lang;
    const locale = PAGE_LOCALES.includes(lang) ? { locale: lang } : {};
    const body = JSON.stringify({ ...payload, nickname, contact: address, token, rightsConfirmed: true, ...locale });
    clearWidget();
    const attempt = generation;
    const song = JSON.parse(payload.chart).song;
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
        const retryHere = pathFor && (result?.code === 'fileExists' || (target && result?.code === 'originalChanged'));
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
      if (attempt !== generation) return;
      onResult?.(result);
      submitted = true;
      receipt.href = result.url;
      receipt.hidden = false;
      say('messages.submit.done');
    } catch (error) {
      const reason = error instanceof TypeError || error.name === 'TimeoutError' || error instanceof SyntaxError
        ? t('messages.submit.unknown') : error.message;
      entry.textContent = t('messages.submit.entryResult', { label, reason });
      if (attempt !== generation) return;
      statusKey = null;
      message.textContent = reason;
      retry.hidden = false;
    } finally {
      if (attempt === generation) {
        sending = false;
        update();
      }
    }
  }

  for (const field of [name, contact, rights]) field.addEventListener('input', update);
  $('share-target').addEventListener('input', update);
  send.addEventListener('click', () => submit());
  updateButton.addEventListener('click', () => {
    offered = match();
    if (!offered || updateButton.disabled) return;
    $('submission-update-target').textContent = offered.path;
    update();
    dialog.showModal();
  });
  confirm.addEventListener('click', () => {
    if (!dialog.open || confirm.disabled) return;
    const target = offered;
    dialog.close();
    return submit(target);
  });
  dialog.addEventListener('close', () => { offered = null; });
  retry.addEventListener('click', verify);
  return { open, close };
}
