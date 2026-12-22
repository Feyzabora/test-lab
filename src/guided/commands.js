// The only commands the guided setup can run, each a fixed list of words under a name. The list the person approves, the
// record on disk and the window name a command; its words come from here, at the moment it is started, and never from a
// repository, a ticket, the coordinator or the record. Started without a shell. No sudo, no sign-in, no permission mode.
'use strict';
const freeze = (o) => { for (const v of Object.values(o)) Object.freeze(v); return Object.freeze(Object.assign(Object.create(null), o)); };
const BROWSERS = ['chromium', 'firefox', 'webkit'];
const COMMANDS = freeze({
  // the repository's own dependencies, exactly as its lockfile has them
  'npm-ci': ['npm', 'ci'],
  'yarn-install': ['yarn', 'install', '--frozen-lockfile'],
  'yarn-immutable': ['yarn', 'install', '--immutable'],
  'pnpm-install': ['pnpm', 'install', '--frozen-lockfile'],
  // Playwright's browsers, by the Playwright the repository installed (npx could fetch another one)
  ...Object.fromEntries(BROWSERS.map((b) => [`browser-${b}`, ['playwright', 'install', b]])),
  // the Achilles plugin of Claude Code
  'marketplace-add': ['claude', 'plugin', 'marketplace', 'add', 'civitas-cerebrum/achilles'],
  'marketplace-update': ['claude', 'plugin', 'marketplace', 'update', 'achilles'],
  'plugin-install': ['claude', 'plugin', 'install', 'achilles@achilles', '--scope', 'user'],
  'plugin-enable': ['claude', 'plugin', 'enable', 'achilles@achilles'],
  'plugin-update': ['claude', 'plugin', 'update', 'achilles@achilles'],
  // the hook that hands a running Claude Code session the messages Test Lab sends it
  'hook-install': ['lets-code', 'claude-hook', 'install'],
  // the trial: the test runner starts and lists its tests; it runs none
  'list-playwright': ['playwright', 'test', '--list'],
  'list-jest': ['jest', '--listTests'],
  'list-vitest': ['vitest', 'list'],
  'list-cypress': ['cypress', 'verify'],
});
const LOCAL = ['playwright', 'jest', 'vitest', 'cypress']; // run from the repository's node_modules/.bin
const UDID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,80}$/;

function argvOf(id, { udid } = {}) {
  if (id === 'phone-answers') { if (typeof udid !== 'string' || !UDID.test(udid)) throw new Error('That is not the name of a phone'); return ['adb', '-s', udid, 'shell', 'getprop', 'ro.build.version.release']; }
  if (typeof id !== 'string' || !Object.keys(COMMANDS).includes(id)) throw new Error(`${String(id).slice(0, 60)} is not one of the commands the setup may run`);
  return [...COMMANDS[id]];
}
const shownOf = (id, o) => { const [tool, ...rest] = argvOf(id, o); return [LOCAL.includes(tool) ? `node_modules/.bin/${tool}` : tool, ...rest].join(' '); };

// A command somebody wrote down, as one of the list's names, or null. Only the exact words count: anything added to them
// (another command after it, an option, a pipe) makes it a different command.
function named(text) {
  const words = String(text ?? '').trim().replace(/^\$\s+/, '').split(/\s+/); if (['npx', 'pnpx'].includes(words[0])) words.shift();
  const said = words.join(' ').replace(/^(\.\/)?node_modules\/\.bin\//, '');
  return Object.keys(COMMANDS).find((id) => COMMANDS[id].join(' ') === said) ?? null;
}
// Whether these exact words are one of the commands above: asked once more where a program is started.
const known = (argv) => Array.isArray(argv) && argv.length > 0 && argv.every((x) => typeof x === 'string') && (Object.values(COMMANDS).some((c) => c.length === argv.length && c.every((x, i) => x === argv[i])) || (argv[0] === 'adb' && UDID.test(argv[2] ?? '') && JSON.stringify(argvOf('phone-answers', { udid: argv[2] })) === JSON.stringify(argv)));
module.exports = { known, COMMANDS, BROWSERS, LOCAL, UDID, argvOf, shownOf, named };
