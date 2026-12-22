import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { input, outputLine } from './commands.js';
import { FUPI_API, fupi } from './fupi.js';
import { github } from './github.js';

/**
 * One run of the action. Returns the exit code: 0 even when something went
 * wrong, unless fail-on-error is set, because a problem with a short link must
 * not stop somebody's build.
 */
export async function run({ env, event, log, writeOutput, fetch = globalThis.fetch, sleep = delay, fupiApi = FUPI_API }) {
  const strict = input(env, 'fail-on-error') === 'true';
  try {
    const problem = await act({ env, event, log, writeOutput, fetch, sleep, fupiApi });
    if (!problem) return 0;
    log[strict ? 'error' : 'warning'](problem);
  } catch (e) {
    log[strict ? 'error' : 'warning'](explain(e));
  }
  return strict ? 1 : 0;
}

function explain(e) {
  if (e.code === 'unauthorized') return 'Fupi did not accept the API key. Check the api-key input and its secret.';
  if (e.code === 'link_locked') return "This pull request's link is locked in Fupi, so it was left alone. Unlock it there to let it follow the pull request.";
  if (e.code === 'key_taken') return 'Another link already uses that ending, so it was left alone. Change the key input.';
  return e.message;
}

/** Resolves to nothing when all is well, or to a sentence saying what is wrong. */
async function act({ env, event, log, writeOutput, fetch, sleep, fupiApi }) {
  const apiKey = input(env, 'api-key');
  if (apiKey) log.mask(apiKey);
  const repo = env.GITHUB_REPOSITORY;
  const cfg = {
    url: input(env, 'url'),
    production: input(env, 'production-url'),
    environment: input(env, 'environment'),
    domain: input(env, 'domain'),
    key: input(env, 'key'),
    comment: input(env, 'comment') !== 'false',
  };
  const fork = (pr) => pr.head?.repo?.full_name !== repo;
  const eventPr = event.pull_request;

  // GitHub gives no secrets to these runs, so there is nothing to do and nothing is wrong.
  if (eventPr && fork(eventPr)) return void log.notice('Pull requests from forks get no link, because GitHub does not share the API key with them.');
  if (!apiKey) {
    if (env.GITHUB_ACTOR === 'dependabot[bot]') return void log.notice("Dependabot's pull requests get no link unless the API key is also saved as a Dependabot secret.");
    return 'The api-key input is empty. Save a Fupi API key as a repository secret and pass it in.';
  }
  if (!webAddress(cfg.production)) return 'The production-url input must be a full address, such as https://www.example.com.';
  if (cfg.key && !cfg.key.includes('{number}')) return 'The key input must contain {number}, or every pull request would want the same link.';

  const links = fupi({ apiKey, fetch, sleep, base: fupiApi });
  const gh = github({ token: input(env, 'github-token'), repo, fetch, sleep, api: env.GITHUB_API_URL, graphql: env.GITHUB_GRAPHQL_URL });

  /** How a link is found again. The environment is in it so two apps in one repository get a link each. */
  const noteFor = (number) => `${repo}#${number}${cfg.environment ? ` ${cfg.environment}` : ''}`;
  const marker = (number) => `<!-- fupi-branch-links ${createHash('sha256').update(noteFor(number)).digest('hex').slice(0, 16)} -->`;

  async function say(number, text, options) {
    if (!cfg.comment) return;
    try {
      await gh.comment(number, marker(number), text, options);
    } catch (e) {
      // The link itself worked, so this is never more than a warning.
      log.warning(`The comment could not be saved: ${e.message.replace(/\.$/, '')}. The job needs the permission pull-requests: write.`);
    }
  }

  const output = (link) => writeOutput(outputLine('short-url', link.short_url) + outputLine('qr-url', qrUrl(link)) + outputLine('link-id', link.id));

  /** Put the pull request's link on a preview, making the link if there is none. */
  async function preview(number, sha, url) {
    const note = noteFor(number);
    let link = await links.find(note);
    if (link?.status === 'blocked') return "This pull request's link was blocked by Fupi, so it was left alone.";
    try {
      if (!link) link = await links.create({ note, url, domain: cfg.domain, repo: repo.split('/')[1], number, key: cfg.key });
      // Compared as addresses: Fupi saves https://a.example as https://a.example/.
      else if (!sameAddress(link.url, url) || link.status !== 'active') link = await links.update(link.id, { url, status: 'active' });
    } catch (e) {
      if (e.code !== 'limit_reached') throw e;
      await say(number, `No short link for this pull request: ${e.message}`);
      return e.message;
    }
    // It may have closed while this ran, and that run may have found no link yet.
    const now = await gh.pull(number);
    if (now.state === 'closed') return settle(now);
    await output(link);
    await say(number, previewText(link, sha));
    log.notice(`${link.short_url} opens the latest preview.`);
  }

  /** The pull request closed: to production if it merged, off if it did not. */
  async function settle(pr) {
    const link = await links.find(noteFor(pr.number));
    if (!link) return void log.notice('This pull request has no link, so there is nothing to change.');
    if (link.status === 'blocked') return "This pull request's link was blocked by Fupi, so it was left alone.";
    const done = await links.update(link.id, pr.merged ? { url: cfg.production, status: 'active' } : { status: 'disabled' });
    await output(done);
    await say(pr.number, pr.merged ? mergedText(done, cfg.production) : closedText(done), { onlyEdit: true });
    log.notice(pr.merged ? `${done.short_url} now goes to ${cfg.production}.` : `${done.short_url} is turned off.`);
  }

  /** Reopened: back on at the last preview. The next preview moves it as usual. */
  async function reopen(pr) {
    const link = await links.find(noteFor(pr.number));
    if (!link) return void log.notice('This pull request has no link yet. It gets one with its next preview.');
    if (link.status === 'blocked') return "This pull request's link was blocked by Fupi, so it was left alone.";
    const done = await links.update(link.id, { status: 'active' });
    await output(done);
    await say(pr.number, previewText(done));
    log.notice(`${done.short_url} is back on.`);
  }

  if (env.GITHUB_EVENT_NAME === 'pull_request') {
    if (event.action === 'closed') return settle(eventPr);
    if (!cfg.url) {
      if (event.action === 'reopened') return reopen(eventPr);
      return void log.notice('Nothing to do: previews come from the deployment_status event, or from the url input.');
    }
    if (!webAddress(cfg.url)) return 'The url input must be a full address.';
    if (sameAddress(cfg.url, cfg.production)) return 'The url input is the production address, so the link was left alone.';
    const now = await gh.pull(eventPr.number);
    if (now.state === 'closed') return void log.notice('The pull request has closed, so its link was left alone.');
    if (now.head.sha !== eventPr.head.sha) return void log.notice('There is a newer commit, so its preview will move the link.');
    return preview(eventPr.number, now.head.sha, cfg.url);
  }

  if (env.GITHUB_EVENT_NAME === 'deployment_status') {
    const { deployment, deployment_status: status } = event;
    if (status.state !== 'success') return;
    if (cfg.environment && deployment.environment !== cfg.environment) return;
    // This event also comes for production, whose address must never be put on a pull request's link.
    if (deployment.production_environment === true || /^prod(uction)?\b/i.test(deployment.environment ?? '')) return void log.notice('This is a production deployment, so no link was changed.');
    const url = cfg.url || status.environment_url;
    if (!webAddress(url)) return 'The deployment did not say where its preview is. Pass the address in the url input.';
    if (sameAddress(url, cfg.production)) return void log.notice('This deployment is at the production address, so no link was changed.');

    const open = (await gh.pullsFor(deployment.sha)).filter((pr) => pr.state === 'open');
    const ours = open.filter((pr) => !fork(pr));
    // Two quick pushes can finish out of order. Only the newest commit's preview counts.
    const current = ours.filter((pr) => pr.head.sha === deployment.sha);
    if (!current.length) {
      return void log.notice(
        ours.length ? 'There is a newer commit, so its preview will move the link.' : open.length ? 'Pull requests from forks get no link.' : 'No open pull request has this commit, so no link was changed.',
      );
    }
    let problem;
    for (const pr of current) problem = (await preview(pr.number, deployment.sha, url)) ?? problem;
    return problem;
  }

  return `This action works on deployment_status and pull_request events, not ${env.GITHUB_EVENT_NAME}.`;
}

function webAddress(s) {
  try {
    return ['http:', 'https:'].includes(new URL(s).protocol);
  } catch {
    return false;
  }
}
const sameAddress = (a, b) => new URL(a).href === new URL(b).href;

const qrUrl = (link) => `${link.short_url}.png`;
const qrImage = (link) => `<img src="${qrUrl(link)}?size=320" width="160" height="160" alt="QR code for ${link.short_url}">`;

const previewText = (link, sha) =>
  `**Preview:** ${link.short_url}\n\n${qrImage(link)}\n\n${sha ? `Now on commit ${sha.slice(0, 7)}. ` : ''}The link and QR code always open the latest preview, so they stay the same as you push.`;
const mergedText = (link, production) => `**Merged:** ${link.short_url} now goes to ${production}\n\n${qrImage(link)}`;
const closedText = (link) => `**Closed without merging:** ${link.short_url} is turned off. Reopening the pull request turns it back on.`;
