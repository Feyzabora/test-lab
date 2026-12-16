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
  const lines = [
    `Context for ${ctx.ticket ?? '?'} from ${(ctx.sources ?? []).join(', ') || 'nothing'}.`,
    `Tools: ${toolsIdx >= 0 && args[toolsIdx + 1] === '' ? 'none' : 'some'}.`,
    `State: ${(ctx.projects ?? []).map((p) => `${p.project} ${p.state}`).join('; ') || 'no project'}.`,
    ...reports.map((r) => `- ${r}`),
    '',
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
