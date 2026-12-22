// Why a command failed, in plain words, from what it printed.
'use strict';
const KNOWN = [
  [/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|getaddrinfo|Could not resolve host|network (request|timeout)/i, 'It could not reach the network or the registry. Check the connection (and the VPN, if you use one).'],
  [/\bE40[13]\b|ENEEDAUTH|\b401\b|\b403\b|unauthori[sz]ed|authentication|could not read Username/i, 'The place it downloads from wants you to sign in. Do that yourself in a terminal.'],
  [/ENOSPC|no space left/i, 'The disk is full.'],
  [/can only install.*in sync|frozen.lockfile|lockfile (would|needs)|outdated lockfile|not up to date/i, 'The lockfile does not match package.json. That is for the project to fix.'],
  [/EBADENGINE|Unsupported engine|requires node|engine "node" is incompatible/i, 'The project needs another version of Node.js.'],
  [/\bEACCES\b|\bEPERM\b|permission denied|sudo:/i, 'It was not allowed to write where it needed to. Test Lab never uses sudo.'],
];
const clip = (s, n = 220) => (s.length > n ? `${s.slice(0, n)}…` : s);
const telling = (lines) => lines.findLast((l) => /error|cannot|failed|not found|denied/i.test(l) && !/complete log|debug-\d/i.test(l)) ?? lines.findLast((l) => l.trim()) ?? '';
function reasonOf({ code, lines = [], timedOut = false, missing = null }) {
  if (missing) return `${missing} was not found on this computer.`; if (timedOut) return 'It took too long, so Test Lab ended it.';
  const all = lines.join('\n'); const known = KNOWN.find(([re]) => re.test(all)); if (known) return known[1];
  const said = telling(lines).trim(); return `It stopped with code ${code ?? '?'}${said ? `: ${clip(said)}` : ' and said nothing.'}`;
}
module.exports = { reasonOf };
