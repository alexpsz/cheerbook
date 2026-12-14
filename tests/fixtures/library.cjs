'use strict';
const { score, runTool, makeRepo } = require('../helpers.cjs');
const chart = ({ song, members, events, credits } = {}) =>
  score(
    { title: '合成曲目', artist: '合成组合', duration: 180, ...song },
    '合成作者',
    {
      members: members || [{ id: 'a', name: '成员甲', color: '#E4007F' }],
      events: events || [{ start: 20, end: 24, kind: 'mix', text: '合成！口号！', members: ['a'] }],
    },
    credits
  );
const submissionChart = overrides => ({
  ...score(
    { title: '合成星', artist: '合成团', duration: 66 },
    '时间轴作者',
    { events: [] },
    { sources: [{ kind: 'self' }] }
  ),
  ...overrides,
});
const makeLibrary = files => makeRepo(files, { inputs: ['spec/mix-library.json'] }),
  checkFiles = files => require('../../lib/library').checkLibrary(makeLibrary(files));
const scope = (input, env, root) =>
  runTool('scope.js', root ? ['--root', root] : [], {
    input,
    env: env && { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', ...env },
  });
module.exports = { scope, HOME: 'cheers/合成组合/合成曲目/', chart, submissionChart, makeLibrary, checkFiles };
