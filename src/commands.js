/**
 * GitHub's workflow commands, by hand so the action has no dependencies.
 *
 * Everything printed is escaped the way GitHub's own toolkit does it. Text from
 * a pull request or an API could otherwise start a line with "::" and be run
 * as a command.
 */
export const escapeData = (s) => String(s).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

export function actionsLog(print) {
  const say = (command) => (message) => print(`::${command} title=Fupi branch links::${escapeData(message)}`);
  return {
    notice: say('notice'),
    warning: say('warning'),
    error: say('error'),
    mask: (value) => print(`::add-mask::${escapeData(value)}`),
  };
}

/** One line for the GITHUB_OUTPUT file. Our values never hold a line break; drop any, so none can add an output. */
export const outputLine = (name, value) => `${name}=${String(value ?? '').replace(/[\r\n]/g, '')}\n`;

/** An input, as GitHub passes it: INPUT_ and the name in capitals, hyphens kept. */
export const input = (env, name) => (env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
