// Markdown the agent wrote -> the document Jira is sent (ADF): headings, bullets, tables, bold, inline code, paragraphs;
// anything else stays text. And that document as HTML, for the draft card: what is drawn there is what goes out, so
// nothing looks formatted that Jira will show as plain text. Loaded by the window (a plain script) and by the pipeline
// (CommonJS).
(function (root) {
  function inline(text) {
    const out = [];
    const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
    let last = 0; let m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
      out.push(m[1] != null ? { type: 'text', text: m[1], marks: [{ type: 'strong' }] } : { type: 'text', text: m[2], marks: [{ type: 'code' }] });
      last = re.lastIndex;
    }
    if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
    return out.length ? out : [{ type: 'text', text: ' ' }];
  }
  // a table: a row between pipes with a line of dashes under it, and the rows that follow
  const cells = (line) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const isRow = (line) => /^\s*\|.*\|\s*$/.test(line ?? ''); const isRule = (line) => isRow(line) && cells(line).every((c) => /^:?-+:?$/.test(c));
  function tableAt(lines, i) {
    if (!isRow(lines[i]) || !isRule(lines[i + 1]) || cells(lines[i]).length !== cells(lines[i + 1]).length) return null;
    let end = i + 2; while (isRow(lines[end])) end += 1;
    const wide = Math.max(...lines.slice(i, end).map((l) => cells(l).length)); // every row as wide as the widest: Jira refuses ragged ones
    const row = (line, type) => { const c = cells(line); return { type: 'tableRow', content: Array.from({ length: wide }, (_, k) => ({ type, attrs: {}, content: [{ type: 'paragraph', content: inline(c[k] ?? '') }] })) }; };
    return { end, node: { type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' }, content: [row(lines[i], 'tableHeader'), ...lines.slice(i + 2, end).map((l) => row(l, 'tableCell'))] } };
  }
  function markdownToAdf(md) {
    const content = [];
    let list = null;
    for (const block of String(md ?? '').replace(/\r/g, '').split(/\n{2,}/)) {
      const lines = block.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const t = lines[i].trimEnd();
        if (!t.trim()) continue;
        const table = tableAt(lines, i);
        if (table) { list = null; content.push(table.node); i = table.end - 1; continue; }
        const bullet = t.match(/^\s*[-*]\s+(.*)$/);
        const head = t.match(/^(#{1,6})\s+(.*)$/);
        if (bullet) {
          if (!list) { list = { type: 'bulletList', content: [] }; content.push(list); }
          list.content.push({ type: 'listItem', content: [{ type: 'paragraph', content: inline(bullet[1]) }] });
          continue;
        }
        list = null;
        if (head) content.push({ type: 'heading', attrs: { level: Math.min(6, head[1].length) }, content: inline(head[2]) });
        else content.push({ type: 'paragraph', content: inline(t) });
      }
      list = null;
    }
    return { type: 'doc', version: 1, content: content.length ? content : [{ type: 'paragraph', content: [{ type: 'text', text: ' ' }] }] };
  }
  const safe = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TAG = { paragraph: 'p', bulletList: 'ul', listItem: 'li', tableRow: 'tr', tableHeader: 'th', tableCell: 'td' }; const MARK = { strong: 'strong', code: 'code' };
  function adfToHtml(n) {
    if (n.type === 'text') return (n.marks ?? []).reduce((h, m) => (MARK[m.type] ? `<${MARK[m.type]}>${h}</${MARK[m.type]}>` : h), safe(n.text));
    const kids = (n.content ?? []).map(adfToHtml).join('');
    if (n.type === 'table') return `<table><tbody>${kids}</tbody></table>`;
    const tag = n.type === 'heading' ? `h${Math.min(6, Math.max(1, Number(n.attrs?.level) || 2))}` : TAG[n.type];
    return tag ? `<${tag}>${kids}</${tag}>` : kids;
  }
  const api = { markdownToAdf, adfToHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
