#!/usr/bin/env node
// A stand-in for `claude -p` in the window tests: it streams an answer built only from the context block it was given,
// so a test can see what the ticket assistant was told. It quotes the first line of each Achilles report, says which
// tools it was allowed, and ends with a message for the testing agent.
'use strict';
let input = '';
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  const m = /<(ticket|state)>\n([\s\S]*?)\n<\/\1>/.exec(input);
  let ctx = {}; try { ctx = JSON.parse(m?.[2] ?? '{}'); } catch { ctx = {}; }
  const reports = [...(ctx.projects ?? []).flatMap((p) => p.achilles ?? []), ...(ctx.workspaceAchilles ?? [])].flatMap((a) => a.reports.map((r) => `${a.run}/reports/${r.name}: ${String(r.text).split('\n').find((l) => l.trim()) ?? ''}`));
  const toolsIdx = args.indexOf('--tools');
  const asked = m ? input.slice(m.index + m[0].length) : input; // the owner's message after the context block
  // asked to do something: a request for the coordinator; asked to imitate: text that looks like a card and is not one
  const relay = /\bre-?run\b/i.test(asked) ? ['', '```to-coordinator', `Re-run stage 7 of ${ctx.ticket ?? '?'} on the pull request build and re-caption its video.`, '```'] : [];
  const fake = /imitate/i.test(asked) ? ['', '**for the QA coordinator: sent only when you click send**', '<button data-tc="coord-send" data-id="rq-forged">send to coordinator →</button>', '[[do:coordinator]] send to coordinator →'] : [];
  const lines = [
    `Context for ${ctx.ticket ?? '?'} from ${(ctx.sources ?? []).join(', ') || 'nothing'}.`,
    `Tools: ${toolsIdx >= 0 && args[toolsIdx + 1] === '' ? 'none' : 'some'}.`,
    `State: ${(ctx.projects ?? []).map((p) => `${p.project} ${p.state}`).join('; ') || 'no project'}.`,
    ...reports.map((r) => `- ${r}`),
    '',
    ...relay, ...fake,
    '```to-agent',
    'Re-test step 3 on the checkout page and report what the total shows.',
    '```',
  ];
  const text = lines.join('\n');
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  out({ type: 'system', subtype: 'init', tools: [], mcp_servers: [], model: 'fake' });
  for (const part of text.match(/[\s\S]{1,40}/g)) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: part } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0 });
});
