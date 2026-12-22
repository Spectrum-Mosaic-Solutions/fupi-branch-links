import { appendFile, readFile } from 'node:fs/promises';
import { actionsLog } from './commands.js';
import { run } from './run.js';

const env = process.env;
process.exitCode = await run({
  env,
  event: JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8')),
  log: actionsLog((line) => process.stdout.write(`${line}\n`)),
  writeOutput: async (text) => {
    if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, text);
  },
});
