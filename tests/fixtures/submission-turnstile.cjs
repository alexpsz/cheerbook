'use strict';

const challengeHost = 'challenges.cloudflare.com';
const scriptURL = 'https://' + challengeHost + '/turnstile/v0/api.js?render=explicit';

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

function stubTurnstile(context) {
  return context.route(scriptURL, route => route.fulfill({ contentType: 'text/javascript', body: script }));
}

module.exports = { challengeHost, stubTurnstile };
