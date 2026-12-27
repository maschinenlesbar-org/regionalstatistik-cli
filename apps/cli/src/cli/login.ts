// The login's options (the kit, the same in every repository whose API takes a personal login). A
// user name may stand on the command line; a password or token may not: argv is visible in `ps` and
// /proc and is kept in the shell history. So each secret comes on stdin (`--password-stdin`), and
// `--password <value>` is refused, or, while a repository's users still move away from it, accepted
// with a warning (`argv` in credentials-spec.ts). What a run uses when it is given a token as well
// as a user name and password is the repository's own rule (`choose`, in shared.ts).

import { Option, type Command } from "commander";
import {
  CREDENTIALS,
  credentialProblem,
  PROGRAM,
  readAll,
  resolveCredentials,
  UsageError,
  type CredentialLookup,
  type CredentialSpec,
  type ResolvedCredentials,
} from "./credentials.js";
import { logOf, type CliDeps } from "./io.js";

/** The program's options live on its root command. */
function rootOf(command: Command): Command {
  let root = command;
  while (root.parent) root = root.parent;
  return root;
}

/** Every way to give the credential `spec` without argv, for a message. */
function insteadOf({ name, flag, env }: CredentialSpec): string {
  return `${flag}-stdin, ${env}, ${env}_FILE or \`${PROGRAM} config set ${name}\``;
}

/**
 * commander value-parser for a credential's flag. A rejection never repeats the value (commander's
 * own wording does), and a value that starts with `--` is refused: `--username --compact` is a
 * missing user name that swallowed the next option.
 */
function parseFlag(spec: CredentialSpec): (value: string) => string {
  const { name, flag, env, argv } = spec;
  return (value) => {
    if (argv === "refused") {
      throw new UsageError(
        `${flag} is not accepted: a ${name} on the command line is visible in ps and kept in the shell history. Use ${insteadOf(spec)}. ` +
          "The one given is in your shell history now; replace it there.",
      );
    }
    if (value.startsWith("--")) {
      throw new UsageError(
        `option '${flag}' is invalid: the value starts with "--", so the ${name} is probably missing and the next option was taken for it. ` +
          `A ${name} that really starts with "--" goes in ${env}.`,
      );
    }
    const reason = credentialProblem(name, value);
    if (reason !== undefined) throw new UsageError(`option '${flag}' is invalid: ${reason}`);
    return value;
  };
}

/**
 * Add the credentials' options to the program: `--username`, and for each secret `--<name>-stdin`. A
 * deprecated flag warns before any command runs, one that sends no login included.
 */
export function addLoginOptions(program: Command, deps: CliDeps): void {
  program.hook("preAction", () => warnDeprecated(deps, program));
  for (const spec of CREDENTIALS) {
    const { name, flag, env, argv } = spec;
    const elsewhere = `env ${env}, or ${env}_FILE naming a file that holds it`;
    const option = new Option(`${flag} <${name}>`, argv === "value" ? `the account's ${name} (${elsewhere})` : `deprecated (visible in ps and the shell history): use ${flag}-stdin`);
    program.addOption(option.argParser(parseFlag(spec)).hideHelp(argv === "refused"));
    if (argv !== "value") program.option(`${flag}-stdin`, `read the ${name} from stdin (${elsewhere})`);
  }
}

/**
 * `CliIO.readPiped` over a real stream: all of stdin, one trailing line break dropped and nothing
 * else trimmed; undefined on a terminal, where nothing is piped in.
 */
export async function readPipedFrom(stdin: NodeJS.ReadStream | NodeJS.ReadableStream): Promise<string | undefined> {
  if ((stdin as NodeJS.ReadStream).isTTY === true) return undefined;
  return readAll(stdin, () => new UsageError("The value on stdin is longer than 64 KiB."));
}

/** The credentials the command line gives: a flag's value, or what `--<name>-stdin` reads. */
async function givenOnCommandLine(deps: CliDeps, root: Command): Promise<NonNullable<CredentialLookup["flags"]>> {
  const options = root.opts<Record<string, unknown>>();
  const given: Record<string, { value: string; flag: string }> = {};
  for (const { name, flag } of CREDENTIALS) {
    const value = options[name];
    if (typeof value === "string") given[name] = { value, flag };
  }
  const piped = CREDENTIALS.filter(({ name }) => options[`${name}Stdin`] === true);
  if (piped.length > 1) throw new UsageError(`stdin holds one value: give ${piped.map(({ flag }) => `${flag}-stdin`).join(" or ")}, not both.`);
  for (const { name, flag } of piped) {
    if (given[name] !== undefined) throw new UsageError(`${flag} and ${flag}-stdin both give the ${name}; leave ${flag} out.`);
    const value = await deps.io.readPiped?.();
    if (value === undefined) {
      throw new UsageError(
        `${flag}-stdin reads the ${name} from stdin, and nothing is piped in: pipe it in, or store it once with \`${PROGRAM} config set ${name}\`, which prompts without echo.`,
      );
    }
    given[name] = { value, flag: `${flag}-stdin` };
  }
  return given;
}

/** One WARN per secret taken from argv, naming what to use instead; never the value. */
function warnDeprecated(deps: CliDeps, root: Command): void {
  for (const spec of CREDENTIALS) {
    if (spec.argv === "value" || root.opts<Record<string, unknown>>()[spec.name] === undefined) continue;
    logOf(deps).warn(
      "config",
      `${spec.flag} is deprecated and will be removed in the next minor release: a ${spec.name} on the command line is visible in ps and kept in the shell history. ` +
        `Use ${insteadOf(spec)}.`,
    );
  }
}

/**
 * The login of this run (`resolveCredentials`), or undefined. `choose` is the repository's rule for
 * a source that gives a token as well as a user name and password, or half a pair.
 */
export async function resolveLogin(
  deps: CliDeps,
  command: Command,
  choose: NonNullable<CredentialLookup["choose"]>,
): Promise<ResolvedCredentials | undefined> {
  return resolveCredentials({
    env: deps.env ?? {},
    flags: await givenOnCommandLine(deps, rootOf(command)),
    store: deps.credentials?.(),
    choose,
    onSecret: (value) => deps.addSecret?.(value),
    helper: { stderr: "inherit" },
  });
}
