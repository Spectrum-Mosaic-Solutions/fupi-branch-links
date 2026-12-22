import { randomInt } from 'node:crypto';
import { ApiError, send } from './http.js';

/** The only place the API key is sent. */
export const FUPI_API = 'https://app.fupi.to/v1';
export const TAG = 'github';

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const MAX_KEY = 64;
const MAX_PAGES = 5;

const randomPart = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

/** Text as a Fupi ending allows it: lowercase letters, digits and single hyphens inside. */
export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * The ending for a new link. The random letters are there on purpose: without
 * them anyone could guess the next pull request's link and find an unreleased
 * preview. A key somebody chose is used exactly.
 */
export function ending({ repo, number, key }) {
  if (key) return key.replaceAll('{number}', String(number)).toLowerCase();
  const tail = `pr-${number}-${randomPart()}`;
  const head = slug(repo).slice(0, MAX_KEY - tail.length - 1).replace(/-+$/, '');
  return head ? `${head}-${tail}` : tail;
}

export function fupi({ apiKey, fetch, sleep, base = FUPI_API }) {
  async function call(method, path, body, headers = {}) {
    const r = await send(fetch, sleep, 'Fupi', `${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': 'fupi-branch-links',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.ok) return r.body;
    throw new ApiError(r.body?.error?.message ?? `Fupi answered with an error (${r.status}).`, { status: r.status, code: r.body?.error?.code ?? '' });
  }

  /**
   * The link this action made for a pull request, or null. Both the exact note
   * and the tag must match, so a link somebody made by hand is never touched.
   * Nothing from GitHub's side (such as a comment) decides which link it is:
   * anyone can write a comment on a public repository.
   */
  async function find(note) {
    let cursor = null;
    let found = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = new URLSearchParams({ q: note, tag: TAG, limit: '100', ...(cursor ? { cursor } : {}) });
      const r = await call('GET', `/links?${q}`);
      // Newest first, so the last match is the one made first.
      for (const l of r.data) if (l.note === note && l.tags?.some((t) => t.toLowerCase() === TAG)) found = l;
      cursor = r.next_cursor;
      if (!cursor) break;
    }
    return found;
  }

  const update = (id, change) => call('PATCH', `/links/${encodeURIComponent(id)}`, change);

  /**
   * Makes the link. Two previews can finish at once, and both runs then get
   * here. The Idempotency-Key is the same for both and their bodies differ, so
   * Fupi lets one through and refuses the other, which finds the first's link.
   */
  async function create({ note, url, domain, repo, number, key }) {
    const make = (idem) => call('POST', '/links', { url, note, tags: [TAG], key: ending({ repo, number, key }), ...(domain ? { domain } : {}) }, { 'Idempotency-Key': idem });
    const idem = `branch-links:${note}`.slice(0, 200);
    for (let attempt = 1; ; attempt++) {
      try {
        // After a refusal with no link to show for it, the earlier link was
        // deleted within the day Fupi remembers the key. Use a new one.
        return await make(attempt === 1 ? idem : `${idem}:${randomPart()}${randomPart()}`);
      } catch (e) {
        if (attempt === 4) throw e;
        if (e.code === 'idempotency_conflict') {
          for (let i = 0; i < 3; i++) {
            await sleep(2000);
            const link = await find(note);
            if (link) return update(link.id, { url, status: 'active' });
          }
        } else if (!(e.code === 'key_taken' && !key)) throw e;
      }
    }
  }

  return { find, create, update };
}
