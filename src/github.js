import { ApiError, send } from './http.js';

const MAX_COMMENT_PAGES = 30;

export function github({ token, repo, fetch, sleep, api = 'https://api.github.com', graphql = 'https://api.github.com/graphql' }) {
  async function call(method, url, body) {
    // A comment is only written after looking for ours, but a write that timed
    // out may still have landed, so writes that create are not retried.
    const once = method === 'POST' && url !== graphql;
    const r = await send(once ? oneTry(fetch) : fetch, sleep, 'GitHub', url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'fupi-branch-links',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.ok) return r.body;
    throw new ApiError(`GitHub answered: ${r.body?.message ?? r.status}`, { status: r.status });
  }
  const root = `${api}/repos/${repo}`;

  /** Who this token writes as. Only a comment by this login is ever edited. */
  async function me() {
    try {
      const r = await call('POST', graphql, { query: '{ viewer { login } }' });
      if (r?.data?.viewer?.login) return r.data.viewer.login;
    } catch {
      // Fall through: the usual token's name is known.
    }
    return 'github-actions[bot]';
  }

  return {
    pull: (number) => call('GET', `${root}/pulls/${number}`),
    pullsFor: (sha) => call('GET', `${root}/commits/${encodeURIComponent(sha)}/pulls?per_page=100`),

    /** Edits our comment, or adds it. The marker finds it; the author check keeps a copy of the marker by someone else out. */
    async comment(number, marker, text, { onlyEdit = false } = {}) {
      const login = await me();
      const body = `${marker}\n${text}`;
      for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
        const list = await call('GET', `${root}/issues/${number}/comments?per_page=100&page=${page}`);
        const mine = list.find((c) => c.user?.login === login && c.body?.startsWith(marker));
        if (mine) {
          if (mine.body !== body) await call('PATCH', `${root}/issues/comments/${mine.id}`, { body });
          return;
        }
        if (list.length < 100) break;
      }
      if (!onlyEdit) await call('POST', `${root}/issues/${number}/comments`, { body });
    },
  };
}

/** Makes send() give up on the first failure, by turning it into an answer it does not retry. */
const oneTry = (fetch) => async (url, init) => {
  const res = await fetch(url, init).catch(() => null);
  if (res && res.status !== 429 && res.status < 500) return res;
  return new Response(JSON.stringify({ message: 'the comment could not be saved' }), { status: 424 });
};
