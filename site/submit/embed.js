// The page Liveglow embeds to submit a chart without leaving the app (/submit/). It shows only the
// challenge: the form is the app's own. The app hands over the chart and the public fields through
// one message handler that answers (window.webkit.messageHandlers.cheerbookSubmission), so nothing
// is evaluated in this page from outside, and the page posts to its own origin exactly as the
// editor's form does (site/editor/submission.js). The service checks the chart again in full.
//
// To the host:   { type: 'state', state, message }   state: loading | challenge | verified | unavailable | sending
//                { type: 'payload' }                  answered once, when the person confirms in the app, with
//                                                     { chart, nickname, contact, rightsConfirmed: true }
//                { type: 'result', url }              the pull request that was opened
//                { type: 'failure', message }         nothing was opened, or it cannot be told
// A challenge token is spent by one attempt. To try again the host reloads this page.
//
// The shared locale bootstrap honors the host's ?lang= before this script initializes.
const pageLocale = () => globalThis.CB_MESSAGES?.locale || 'en',
  word = (key, fallback) => globalThis.CB_MESSAGES?.messages[key] || fallback;
const challengeLanguage = () => (pageLocale() === 'zh-Hans' ? 'zh-cn' : pageLocale()); // Turnstile uses a distinct code for Simplified Chinese.
const loadLib = () => import('/editor/lib.js').then(module => module.default); // Optional editor modules explain refusals only.
/** What to tell the host about a refusal `result` (the service's JSON), or null when it says nothing usable. */ async function refusal(
  result
) {
  const error = result && typeof result.error === 'string' && result.error.trim() ? result.error : null;
  const locale = pageLocale(),
    words = globalThis.CB_MESSAGES,
    catalog = words && words.locale === locale && words.messages ? words.messages : null;
  if (!result || (result.code !== 'issue' && !catalog)) return error; // Chinese without a catalog prefers an issue to the service wording.
  try {
    return (await loadLib()).messages.workerMessage(result, locale, catalog) || error;
  } catch {
    return error;
  }
}
async function embed(bridge, container) {
  // A message the host does not answer must never stop the page.
  const tell = message => {
    try {
      Promise.resolve(bridge.postMessage(message)).catch(() => {});
    } catch {
      /* the host is gone */
    }
  };
  const state = (name, message) => tell({ type: 'state', state: name, message });
  let token = '',
    api,
    siteKey;
  state('loading', word('messages.submit.loading', '正在加载人机验证…'));
  try {
    siteKey = await submissionKey();
    api = await challengeAPI();
  } catch {
    state('unavailable', word('messages.submit.unavailable', '免账号投稿暂时不可用。可以重试，或先存储文件。'));
    return;
  }
  const lost = text => {
    token = '';
    state('unavailable', text);
  };
  state('challenge', word('messages.submit.challenge', '请完成人机验证。'));
  let widget;
  try {
    widget = api.render(container, {
      sitekey: siteKey,
      action: 'submit_chart',
      'refresh-expired': 'manual',
      retry: 'never',
      language: challengeLanguage(),
      callback(value) {
        token = value;
        state('verified', word('messages.submit.verified', '已完成人机验证。'));
      },
      'expired-callback': () => lost(word('messages.submit.expired', '验证已过期，请重新验证。')),
      'timeout-callback': () => lost(word('messages.submit.timedOut', '验证已超时，请重新验证。')),
      'error-callback': () => {
        lost(word('messages.submit.challengeFailed', '人机验证失败，请重新验证。'));
        return true;
      },
    });
  } catch {
    state('unavailable', word('messages.submit.challengeFailed', '人机验证没有显示出来，请重新验证。'));
    return;
  }
  let payload;
  try {
    payload = await bridge.postMessage({ type: 'payload' });
  } catch {
    return;
  } // The panel was closed.
  const valid =
    payload &&
    typeof payload === 'object' &&
    typeof payload.chart === 'string' &&
    payload.chart &&
    typeof payload.nickname === 'string' &&
    payload.nickname.trim() &&
    payload.rightsConfirmed === true &&
    (payload.contact === undefined || typeof payload.contact === 'string');
  if (!valid) {
    tell({ type: 'failure', message: word('messages.submit.failed', '投稿内容不完整，请重新填写后再试。') });
    return;
  }
  if (!token) {
    tell({ type: 'failure', message: word('messages.submit.expired', '验证已过期，请重新验证后再投稿。') });
    return;
  }
  const body = JSON.stringify({
    chart: payload.chart,
    nickname: payload.nickname.trim(),
    contact: (payload.contact || '').trim(),
    token,
    rightsConfirmed: true,
    locale: pageLocale(),
  });
  token = '';
  try {
    api.remove(widget);
  } catch {
    /* The spent check is gone either way. */
  }
  state('sending', word('messages.submit.sending', '正在创建投稿记录…'));
  try {
    const result = await postSubmission(
      body,
      async reply => (await refusal(reply)) || word('messages.submit.failed', '投稿失败，请稍后重试。'),
      () => word('messages.submit.noReceipt', '未收到可核对的投稿记录链接，请稍后重试。')
    );
    tell({ type: 'result', url: result.url });
  } catch (error) {
    // Only an explicit service refusal is conclusive. Network, timeout and unreadable responses leave the outcome unknown.
    const unknown = !error || error.name !== 'Error';
    tell({
      type: 'failure',
      message: unknown
        ? word('messages.submit.unknown', '暂时无法确认投稿结果，作品仍在本机。请重新验证后重试。')
        : error.message,
    });
  }
}
function startBridge() {
  const bridge = window.webkit?.messageHandlers?.cheerbookSubmission,
    native = bridge && typeof bridge.postMessage === 'function';
  document.getElementById('standalone').hidden = !!native;
  if (native) embed(bridge, document.getElementById('challenge'));
}
if (globalThis.CBLocale) globalThis.CBLocale.ready.then(startBridge);
else startBridge();
