'use strict'; // The editor and the embedded form each ship with this client. Loading it never starts a challenge.
const endpoint = '/api/submissions',
  challengeURL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const receiptURL = /^https:\/\/github\.com\/alexpsz\/cheerbook\/pull\/[1-9]\d*$/;
async function submissionKey() {
  const response = await fetch(endpoint + '/config', { cache: 'no-store', signal: AbortSignal.timeout(12000) }),
    config = response.ok && (await response.json());
  if (!config || typeof config.siteKey !== 'string' || !config.siteKey) throw new Error('config');
  return config.siteKey;
}
async function postSubmission(body, refusal, noReceipt) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(45000),
    redirect: 'error',
    credentials: 'omit',
  });
  const result = await response.json();
  if (!response.ok) throw new Error(await refusal(result));
  if (typeof result?.url !== 'string' || !receiptURL.test(result.url)) throw new Error(noReceipt());
  return result;
}
let scriptReady;
function challengeAPI() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptReady) return scriptReady;
  scriptReady = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      scriptReady = null;
      reject(new Error('challenge'));
    };
    const timer = setTimeout(fail, 15000);
    Object.assign(script, { src: challengeURL, async: true });
    script.onload = () => {
      if (!window.turnstile) return fail();
      clearTimeout(timer);
      resolve(window.turnstile);
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return scriptReady;
}
