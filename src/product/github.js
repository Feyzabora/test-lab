// Pull-request comments, for teams whose pre-merge results go on the pull request. Posts only after the approval,
// with a token the person gave (kept in the vault), to the pull request Jira linked to the ticket.
const { lostAnswer, unsureError } = require('./jira');
function createGithub({ token, base = process.env.TEST_LAB_GITHUB_BASE || 'https://api.github.com' }) {
  const parse = (url) => { const m = String(url ?? '').match(/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/); return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null; };
  return {
    parse,
    async comment(prUrl, markdown) {
      const pr = parse(prUrl); if (!pr) throw new Error('That is not a GitHub pull request address');
      let res;
      try { res = await fetch(`${base}/repos/${pr.owner}/${pr.repo}/issues/${pr.number}/comments`, { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'test-lab' }, body: JSON.stringify({ body: markdown }), signal: AbortSignal.timeout(20000) }); }
      catch (err) { throw unsureError('GitHub could not be reached', lostAnswer(err)); }
      if (res.status === 401 || res.status === 403) throw new Error('GitHub refused the token for that repository');
      if (!res.ok) throw unsureError(`GitHub answered ${res.status}`, [502, 504].includes(res.status));
      const j = await res.json().catch(() => ({}));
      return { url: j.html_url ?? prUrl };
    },
  };
}
module.exports = { createGithub };
