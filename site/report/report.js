// The takedown and correction form (/report/). Without a GitHub account: after Turnstile (action
// `report_issue`), POST /api/submissions/report and the service opens a public issue (worker/reports.js).
// The challenge script is loaded only when the page runs; nothing is sent before the person presses Send.
// Words: /i18n/takedown.<locale>.js (takedown.*), loaded before this script. `?kind=erratum&file=<path>`
// fills the form in, so a work page can link here.
const ENDPOINT = '/api/submissions/report';
const CONFIG = '/api/submissions/config';
const CHALLENGE = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const ISSUE = /^https:\/\/github\.com\/alexpsz\/cheerbook\/issues\/([1-9]\d*)$/;
const LOCALES = ['zh-Hans', 'ja', 'en', 'ko'];
const CONTACT = /^(?:@[A-Za-z0-9_]{1,15}|https:\/\/\S+\.\S+)$/;

const messages = globalThis.CB_MESSAGES?.messages || {};
/** The page's word for `key`, `{name}` filled from `params`; the key itself when the word is missing. */
function t(key, params = {}) {
  const text = typeof messages[key] === 'string' ? messages[key] : key;
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name) => (Object.hasOwn(params, name) ? String(params[name]) : whole));
}

let scriptReady = null;
function challengeAPI() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptReady) return scriptReady;
  scriptReady = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => { clearTimeout(timer); script.remove(); scriptReady = null; reject(new Error('challenge')); };
    const timer = setTimeout(fail, 15000);
    script.src = CHALLENGE;
    script.async = true;
    script.onload = () => { clearTimeout(timer); if (window.turnstile) resolve(window.turnstile); else fail(); };
    script.onerror = fail;
    document.head.append(script);
  });
  return scriptReady;
}

/** The first problem with the form as the service would see it, as { key, field }, or null. */
export function firstProblem(values) {
  const files = values.files.split('\n').map(line => line.trim()).filter(Boolean);
  if (!files.length || files.length > 20 || [...files.join('\n')].length > 2000) return { key: 'takedown.check.files', field: 'report-files' };
  if (!values.relation) return { key: 'takedown.check.relation', field: 'report-relation' };
  if (!values.reason.trim()) return { key: 'takedown.check.reason', field: 'report-reason' };
  if (values.contact && !CONTACT.test(values.contact)) return { key: 'takedown.check.contact', field: 'report-contact' };
  if (!values.confirmed) return { key: 'takedown.check.confirm', field: 'report-confirm' };
  return null;
}

/** The words for a refusal: this page's for its code, else the service's own sentence. */
export function refusal(result) {
  const code = typeof result?.code === 'string' && /^[A-Za-z]+$/.test(result.code) ? result.code : '';
  if (code && typeof messages['takedown.worker.' + code] === 'string') return messages['takedown.worker.' + code];
  return typeof result?.error === 'string' && result.error ? result.error : t('takedown.status.failedGeneric');
}

function setup() {
  const $ = id => document.getElementById(id);
  const form = $('report-form');
  if (!form) return;
  const files = $('report-files'), relation = $('report-relation'), reason = $('report-reason'), contact = $('report-contact');
  const privately = $('report-private'), confirmed = $('report-confirm'), status = $('report-status');
  // What went wrong with the last press of Send, apart from the challenge's own state: it stays until the next.
  const error = $('report-error');
  const send = $('report-send'), retry = $('report-retry'), done = $('report-done'), link = $('report-link');
  const address = $('report-address');
  const hint = $('report-reason-hint'), tip = $('report-submitter-tip');
  let generation = 0, widget = null, api = null, token = '', sending = false;

  const kind = () => form.querySelector('input[name="kind"]:checked')?.value || 'takedown';
  // Every relation, kept aside: the list shows only those of the chosen kind, rebuilt rather than hidden
  // (Safari on iOS shows hidden options anyway).
  const relations = [...relation.options].filter(option => option.value);
  // The editor is the quicker way only for a correction to one's own file; a takedown of it is a withdrawal.
  const showTip = () => { tip.hidden = !(kind() === 'erratum' && relation.value === 'submitter'); };
  function showKind() {
    const current = kind(), chosen = relation.value;
    for (const option of relations) option.remove();
    for (const option of relations) if (option.dataset.kinds.split(' ').includes(current)) relation.append(option);
    relation.value = [...relation.options].some(option => option.value === chosen) ? chosen : '';
    hint.textContent = current === 'erratum' ? hint.dataset.erratum : hint.dataset.takedown;
    showTip();
  }
  // Send stays pressable while the challenge runs, so a missing field is named at once; it waits only on a send.
  const update = () => { send.disabled = sending; };

  function clearWidget() {
    generation++;
    token = '';
    if (widget !== null && api) api.remove(widget);
    widget = null;
    retry.hidden = true;
    update();
  }
  async function verify() {
    clearWidget();
    const attempt = generation;
    status.textContent = t('takedown.status.loading');
    try {
      const response = await fetch(CONFIG, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const config = response.ok && await response.json();
      if (!config || typeof config.siteKey !== 'string' || !config.siteKey) throw new Error('config');
      if (attempt !== generation) return;
      api = await challengeAPI();
      if (attempt !== generation) return;
      const lost = key => () => {
        if (attempt !== generation || sending) return;
        token = '';
        status.textContent = t(key);
        retry.hidden = false;
        update();
      };
      status.textContent = t('takedown.status.verify');
      const lang = document.documentElement.lang;
      widget = api.render($('report-challenge'), {
        sitekey: config.siteKey, action: 'report_issue', 'refresh-expired': 'manual', retry: 'never',
        language: lang === 'zh-Hans' ? 'zh-cn' : (LOCALES.includes(lang) ? lang : 'auto'),
        callback(value) {
          if (attempt !== generation) return;
          token = value;
          retry.hidden = true;
          status.textContent = t('takedown.status.verified');
          update();
        },
        'expired-callback': lost('takedown.status.expired'),
        'timeout-callback': lost('takedown.status.timeout'),
        'error-callback': () => { lost('takedown.status.failed')(); return true; },
      });
    } catch {
      if (attempt !== generation) return;
      status.textContent = t('takedown.status.unavailable');
      retry.hidden = false;
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (sending) return;
    const values = {
      kind: kind(), files: files.value, relation: relation.value, reason: reason.value,
      contact: contact.value.trim(), privateContact: privately.checked, confirmed: confirmed.checked,
    };
    const problem = firstProblem(values);
    for (const field of [files, relation, reason, contact, confirmed]) field.removeAttribute('aria-invalid');
    error.textContent = '';
    if (problem) {
      error.textContent = t(problem.key);
      $(problem.field).setAttribute('aria-invalid', 'true');
      $(problem.field).focus();
      return;
    }
    if (!token) { error.textContent = t('takedown.check.challenge'); return; }
    const lang = document.documentElement.lang;
    const body = JSON.stringify({ ...values, token, ...(LOCALES.includes(lang) ? { locale: lang } : {}) });
    sending = true;
    clearWidget();
    status.textContent = t('takedown.status.sending');
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        signal: AbortSignal.timeout(30000), redirect: 'error', credentials: 'omit',
      });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error('refused'), { result });
      const found = typeof result?.url === 'string' ? ISSUE.exec(result.url) : null;
      if (!found) throw Object.assign(new Error('refused'), { words: t('takedown.status.noLink') });
      link.href = result.url;
      link.textContent = t('takedown.done.link', { number: found[1] });
      form.hidden = true;
      done.hidden = false;
      status.textContent = '';
      done.focus();
    } catch (failure) {
      status.textContent = '';
      error.textContent = failure.words || (failure.result ? refusal(failure.result) : t('takedown.status.unknown'));
    } finally {
      sending = false;
      update();
    }
    // The challenge was spent on this attempt: offer a fresh one at once; the error above stays as it is.
    if (done.hidden) await verify();
  }

  // A link from a work page: ?kind=erratum&file=cheers/…  (values only fill the fields; nothing is sent).
  const query = new URLSearchParams(location.search);
  const wanted = form.querySelector(`input[name="kind"][value="${query.get('kind') === 'erratum' ? 'erratum' : 'takedown'}"]`);
  if (wanted) wanted.checked = true;
  const file = query.get('file');
  if (file && file.length <= 300 && !/[\p{C}]/u.test(file)) files.value = file;

  for (const radio of form.querySelectorAll('input[name="kind"]')) radio.addEventListener('change', showKind);
  relation.addEventListener('change', showTip);
  form.addEventListener('submit', submit);
  retry.addEventListener('click', verify);
  $('report-copy').addEventListener('click', async () => {
    const said = $('report-done-status');
    try { await navigator.clipboard.writeText(link.href); said.textContent = t('takedown.done.copied'); }
    catch {
      // By hand: the whole address, shown and selected, not the link's words.
      address.hidden = false;
      address.value = link.href;
      address.focus();
      address.select();
      said.textContent = t('takedown.done.copyFailed');
    }
  });
  $('report-again').addEventListener('click', () => {
    form.reset();
    for (const field of form.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
    $('report-done-status').textContent = '';
    error.textContent = '';
    address.hidden = true;
    address.value = '';
    done.hidden = true;
    form.hidden = false;
    showKind();
    verify();
    files.focus();
  });
  form.hidden = false;
  showKind();
  verify();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
}
