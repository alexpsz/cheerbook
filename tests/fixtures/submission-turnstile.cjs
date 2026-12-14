'use strict';
const { siteContext, watchPageErrors, seedDraft } = require('../browser-page.cjs');
const challengeHost = 'challenges.cloudflare.com',
  scriptURL = 'https://' + challengeHost + '/turnstile/v0/api.js?render=explicit';

const script = `(() => {
  let rendered;
  window.turnstile = {
    render(container, options) {
      rendered = { container, options };
      return 'fixture-widget';
    },
    execute(container) {
      const { options } = rendered;
      if (container !== rendered.container || options.execution !== 'execute' || options.appearance !== 'interaction-only') {
        throw new Error('Expected an explicitly executed, interaction-only widget');
      }
      if (window.fixtureManualChallenge) {
        options['before-interactive-callback']();
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '完成人机验证（测试）';
        button.addEventListener('click', () => options.callback('fixture-manual-token'));
        container.append(button);
        window.fixtureCompleteChallenge = () => options.callback('fixture-manual-token');
      } else {
        queueMicrotask(() => options.callback('fixture-token'));
      }
    },
    remove() { rendered.container.replaceChildren(); },
  };
})();`;
/** Each submission starts in an isolated browser. Only the test server and simulated services are reachable. */
async function withSubmission(browser, origin, { options, draft, local, video, reply }, review) {
  const context = await siteContext(browser, origin, options, video);
  try {
    const posts = [],
      traffic = [],
      endpoint = origin + '/api/submissions';
    await context.route(scriptURL, route => route.fulfill({ contentType: 'text/javascript', body: script }));
    const receipt = { url: 'https://github.com/alexpsz/cheerbook/pull/42' };
    await context.route(endpoint, route => route.fulfill({ json: reply ? reply(posts.length, receipt) : receipt }));
    await seedDraft(context, draft, { mode: 'edit', local });
    const page = await context.newPage(),
      noErrors = watchPageErrors(page);
    page.on('request', req => {
      if (new URL(req.url()).host === challengeHost) traffic.push('challenge');
      if (req.url() === endpoint && req.method() === 'POST') {
        traffic.push('post');
        posts.push(req.postDataJSON());
      }
    });
    await page.goto(origin + '/editor/');
    await review({ page, context, posts, traffic });
    noErrors();
  } finally {
    await context.close();
  }
}
module.exports = { targetPath: 'cheers/合成组合/无声之歌/合成作者.cheer.json', withSubmission };
