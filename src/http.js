/** A request with a time limit and a few retries. Both APIs go through here. */

const TRIES = 4;
const TIMEOUT_MS = 30_000;
// Longer than Fupi's one-minute limits need, short enough not to hold up a job.
const MAX_WAIT_S = 65;

export class ApiError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Resolves to { status, body }. Retries when the service is busy or cannot be
 * reached, so only pass requests that are safe to send twice.
 */
export async function send(fetch, sleep, service, url, init) {
  for (let attempt = 1; ; attempt++) {
    const last = attempt === TRIES;
    let res;
    let text;
    try {
      // Redirects are refused: neither API uses them, and the key must reach nobody else.
      res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      text = await res.text();
    } catch {
      if (last) throw new ApiError(`${service} could not be reached.`);
      await sleep(2 ** attempt * 1000);
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && !last) {
      const asked = Number(res.headers.get('retry-after'));
      await sleep((asked > 0 ? Math.min(asked, MAX_WAIT_S) : 2 ** attempt) * 1000);
      continue;
    }
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      if (res.ok) throw new ApiError(`${service} sent an answer that could not be read.`, { status: res.status });
    }
    return { status: res.status, ok: res.ok, body };
  }
}
