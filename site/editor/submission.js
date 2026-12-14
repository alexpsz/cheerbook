// Load the challenge on submit or confirmed update. Use messages.submit, messages.worker or translated editor errors.
import lib from '/editor/lib.js';
import { h, setText, storage, optionalAttribute } from '/editor/dom.js';
const submitterKey = 'cheerbook.editor.submission.v1';
export const FALLBACK = Object.freeze({
  // On translation failure use messages.submit verbatim in Chinese (tests/submission-form.test.js).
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
// onResult reports the edit key outcome on success. keyOnPageOnly indicates a key the browser failed to persist.
export function setupSubmission($, prepare, onResult = null, keyOnPageOnly = () => false) {
  const t = lib.i18n.liveTranslator(() => globalThis.CB_MESSAGES, {
    fallback: FALLBACK,
    warn: text => console.warn(text),
  });
  // What a refusal says: the service's code in the page's language, its Chinese sentence when the page lacks the word.
  const refusal = result =>
    lib.messages.workerMessage(result, t.locale, globalThis.CB_MESSAGES?.messages || null) ||
    t('messages.submit.failed');
  const name = $('submission-name'),
    contact = $('submission-contact'),
    nameError = $('submission-name-error'),
    separate = $('submission-separate');
  const nameField = $('submission-name-field'),
    message = $('submission-status'),
    send = $('share-submit'),
    challenge = $('submission-challenge');
  const verification = $('submission-verification'),
    hint = $('submission-challenge-hint'),
    receipt = $('submission-receipt'),
    done = $('submission-done');
  const agreement = $('submission-agreement'),
    share = $('share-dialog'),
    dialog = $('submission-update-dialog'),
    confirm = $('submission-update-confirm');
  let session = null,
    pending = null,
    offered = null,
    statusKey = null;
  /** Who sends it: the one author in 作者名, unless 不用作者名，换个昵称投稿 is ticked. */
  const nickname = () =>
    separate.checked ? name.value.trim() : session.authors?.length === 1 ? session.authors[0] : '';
  function showSeparate(on) {
    separate.checked = on;
    nameField.hidden = !on;
    if (!on) clearNameError();
  }
  const requestedPath = () => session.original?.path ?? session.pathFor?.(nickname());
  function target() {
    // Pin drafts to the opened revision even after path reuse. Follow the index only on explicit replacement by nickname.
    const { original, source, revisions } = session;
    if (original) return original;
    const path = requestedPath();
    return source?.sha256 && path === source.path ? source : (revisions.get(path) ?? null);
  }
  function say(key, text = key ? t(key) : '') {
    statusKey = key;
    message.textContent = text;
  }
  function showChecking() {
    say(null, message.getAttribute('data-checking-label'));
  }
  function update() {
    const revision = session && target(),
      busy = session?.loading || pending || session?.sending;
    Object.assign(send, {
      disabled: !!(busy || !session?.eligible || !session.siteKey || session.submitted),
      hidden: !!session?.submitted,
    });
    agreement.hidden = !!session?.submitted;
    done.hidden = !session?.submitted;
    setText(send, send.getAttribute(revision ? 'data-update-label' : 'data-submit-label'));
    optionalAttribute(send, 'aria-haspopup', revision ? 'dialog' : null);
    const key = $('edit-key'); // After submission the receipt offers a copy. Only reopen the key panel when copying fails.
    if (key && !session?.submitted) key.hidden = !revision && !keyOnPageOnly();
    confirm.disabled =
      send.disabled || !offered || revision?.path !== offered.path || revision.sha256 !== offered.sha256;
  }
  const isCurrent = attempt => pending === attempt && share.open;
  function clearChallenge() {
    const attempt = pending;
    pending = null;
    verification.hidden = true;
    hint.hidden = true;
    if (attempt?.widget == null) return;
    try {
      attempt.api.remove(attempt.widget);
    } catch {
      challenge.replaceChildren();
    }
  }
  function describeChallenge() {
    Object.assign(hint, { textContent: t('messages.submit.interactive'), hidden: false });
  }
  function stopVerification(key) {
    clearChallenge();
    say(key);
    update();
  }
  function invalidate() {
    if (pending) stopVerification('messages.submit.detailsChanged');
  }
  async function loadRevisions(current) {
    try {
      const response = await fetch('/index.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      const index = response.ok && (await response.json());
      if (!Array.isArray(index?.cheers)) return;
      current.revisions = new Map(
        index.cheers
          .filter(item => typeof item?.path === 'string' && /^[a-f0-9]{64}$/.test(item.sha256))
          .map(({ path, sha256 }) => [path, { path, sha256 }])
      );
    } catch {
      /* The service still refuses unconfirmed overwrites. */
    }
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
    const current = (session = {
      pathFor,
      revisions: new Map(),
      loading: true,
      remembered: validName ? last.trim() : '',
    });
    showChecking();
    update();
    const [siteKey] = await Promise.all([submissionKey().catch(() => null), pathFor && loadRevisions(current)]);
    if (session !== current) return;
    Object.assign(current, { siteKey, loading: false });
    say(siteKey ? null : 'messages.submit.editorUnavailable');
    update();
  }
  /** Keep inherited authors separate from the submitter and retain the original revision across choices. */
  function refresh(eligible, { authors, foreign }, original, chart, source = null) {
    if (!session) return;
    if (
      session.eligible !== eligible ||
      session.chart !== chart ||
      session.original?.path !== original?.path ||
      session.original?.sha256 !== original?.sha256 ||
      session.source?.path !== source?.path ||
      session.source?.sha256 !== source?.sha256
    )
      invalidate();
    Object.assign(session, { eligible, original, chart, source, authors });
    const several = authors.length > 1;
    if (!session.decided) separate.checked = several || (foreign && authors[0] !== session.remembered); // Prefill once, then leave the box alone.
    session.decided = true;
    separate.disabled = several;
    showSeparate(separate.checked);
    update();
  }
  function clearNameError() {
    nameError.hidden = true;
    name.removeAttribute('aria-invalid');
  }
  /** An author's name may hold what a submitter name cannot (a joined emoji, say): then the visitor names themself. */ function checkName() {
    if (lib.paths.submitterName(nickname())) return true;
    showSeparate(true);
    update(); // The name that names the file has changed with it, so 投稿 or 更新已有文件… is said again.
    Object.assign(nameError, {
      textContent: name.value.trim() ? t('messages.worker.nickname') : nameError.getAttribute('data-required-label'),
      hidden: false,
    });
    name.setAttribute('aria-invalid', 'true');
    name.focus();
    return false;
  }

  async function verify(revision) {
    let payload;
    try {
      payload = prepare(revision);
    } catch (error) {
      say(null, error.message);
      return;
    }
    const lang = document.documentElement.lang,
      locale = lib.i18n.LOCALES.includes(lang) ? { locale: lang } : {};
    const fields = {
      ...payload,
      nickname: nickname(),
      contact: contact.value.trim(),
      rightsConfirmed: true,
      ...locale,
    };
    const attempt = (pending = {
      fields,
      path: requestedPath(),
      fromSource: !!revision && revision.path === session.source?.path && revision.sha256 === session.source.sha256,
    });
    say('messages.submit.loading');
    update();
    const fail = key => {
      if (isCurrent(attempt)) stopVerification(key);
    };
    try {
      const api = await challengeAPI();
      if (!isCurrent(attempt)) return;
      attempt.api = api;
      verification.hidden = false;
      attempt.widget = api.render(challenge, {
        sitekey: session.siteKey,
        action: 'submit_chart',
        execution: 'execute',
        appearance: 'interaction-only',
        'refresh-expired': 'manual',
        'refresh-timeout': 'never',
        retry: 'never',
        language: lib.messages.challengeLanguage(t.locale),
        'before-interactive-callback': () => {
          if (!isCurrent(attempt)) return;
          say(null);
          describeChallenge();
        },
        callback: token => {
          if (isCurrent(attempt)) void submit(attempt, token);
        },
        'expired-callback': () => fail('messages.submit.expired'),
        'timeout-callback': () => fail('messages.submit.timedOut'),
        'error-callback': () => {
          fail('messages.submit.challengeFailed');
          return true;
        },
      });
      if (isCurrent(attempt)) api.execute(challenge);
      else if (attempt.widget != null) api.remove(attempt.widget);
    } catch {
      fail('messages.submit.editorUnavailable'); // If blocked or offline, retry or use another sharing route.
    }
  }

  async function submit(attempt, token) {
    const current = session,
      { fields } = attempt,
      { nickname, contact: address, target: revision } = fields;
    current.sending = true;
    clearReceipt();
    clearChallenge();
    update();
    const body = JSON.stringify({ ...fields, token }),
      song = JSON.parse(fields.chart).song;
    const label = song ? song.artist + ' · ' + song.title : nickname,
      entry = h('li', {}, t('messages.submit.entrySending', { label }));
    const history = $('submission-history');
    history.hidden = false;
    history.prepend(entry);
    say('messages.submit.sending');
    try {
      const result = await postSubmission(
        body,
        async reply => {
          const retryHere =
            current.pathFor &&
            !attempt.fromSource &&
            (reply?.code === 'fileExists' || (revision && reply?.code === 'originalChanged'));
          if (retryHere && session === current) {
            current.refreshPath = attempt.path;
            current.revisions.delete(attempt.path);
            say('editor.share.retryUpdate');
            await loadRevisions(current);
          }
          return retryHere ? t('editor.share.retryUpdate') : refusal(reply);
        },
        () => t('messages.submit.noReceipt')
      );
      storage.set(submitterKey, { nickname, contact: address });
      entry.replaceChildren(
        label + ' · ',
        h(
          'a',
          { href: result.url, target: '_blank', rel: 'noopener noreferrer' },
          t('messages.submit.receiptLink', { number: result.url.split('/').pop() })
        )
      );
      if (session !== current || !share.open) return;
      onResult?.(result);
      current.submitted = true;
      Object.assign(receipt, { href: result.url, hidden: false });
      say('messages.submit.done');
    } catch (error) {
      const reason =
        error instanceof TypeError || error.name === 'TimeoutError' || error instanceof SyntaxError
          ? t('messages.submit.unknown')
          : error.message;
      entry.textContent = t('messages.submit.entryResult', { label, reason });
      if (session === current && share.open) say(null, reason);
    } finally {
      current.sending = false;
      if (session === current) update();
    }
  }
  name.addEventListener('input', () => {
    clearNameError();
    update();
  });
  separate.addEventListener('change', () => {
    showSeparate(separate.checked);
    invalidate();
    update();
  });
  share.addEventListener('input', event => {
    if (!event.target.closest('#edit-key')) invalidate();
  });
  send.addEventListener('click', async () => {
    if (send.disabled || !checkName()) return;
    const current = session,
      path = requestedPath();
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
  dialog.addEventListener('close', () => {
    if (!dialog.open) offered = null;
  });
  document.addEventListener?.('cb-locale-change', () => {
    if (statusKey) say(statusKey);
    else if (session?.loading) showChecking();
    if (!hint.hidden) describeChallenge();
    update();
  });
  return { open, close, refresh };
}
