// What credentials.ts (the kit) needs to know about this API: its credentials, their variables and
// flags, and the names messages use. Per repository.

import type { CredentialLookup, CredentialSpec } from "./credentials.js";
import { RegionalstatistikUsageError } from "./errors.js";
import { credentialProblem as problem } from "./validate.js";

export { RegionalstatistikError as ClientError, RegionalstatistikUsageError as UsageError } from "./errors.js";

/** The CLI's command, as messages name it (`regstat config set …`), in the MCP server too. */
export const PROGRAM = "regstat";

/** The directory of the credentials file, below $XDG_CONFIG_HOME or ~/.config. */
export const CONFIG_DIR_NAME = "regionalstatistik";

/** What the credentials are, in the middle of a sentence. */
export const SUBJECT = "the Regionaldatenbank login";

/** An example of piping a value into `config set`, for its help. */
export const PIPE_EXAMPLE = "regstat config set token < token.txt";

/** A login's values are sent exactly as given: a password's spaces belong to it. */
export const CREDENTIALS: readonly CredentialSpec[] = [
  { name: "token", env: "REGIONALSTATISTIK_API_TOKEN", flag: "--token", argv: "deprecated", kind: "login", problem },
  { name: "username", env: "REGIONALSTATISTIK_USERNAME", flag: "--username", argv: "value", kind: "login", problem },
  { name: "password", env: "REGIONALSTATISTIK_PASSWORD", flag: "--password", argv: "deprecated", kind: "login", problem },
];

/** Whether a user name or password on the command line sets a token from elsewhere aside. */
export function setsTokenAside({ token, username, password }: Parameters<NonNullable<CredentialLookup["choose"]>>[0]): boolean {
  return token !== undefined && token.kind !== "flag" && (username?.kind === "flag" || password?.kind === "flag");
}

/**
 * Which login a source gives. A token wins over a user name and password, except that one of those
 * on the command line beats a token that only came from the environment: the account named there is
 * the one the user means. Without a token, half a pair is an error.
 */
export const chooseLogin: NonNullable<CredentialLookup["choose"]> = (places, origin) => {
  const { token, username, password } = places;
  if (token !== undefined && !setsTokenAside(places)) return ["token"];
  if (username !== undefined && password !== undefined) return ["username", "password"];
  const [has, missing] = username === undefined ? ["password", "username"] : ["username", "password"];
  const where = places[has as "username" | "password"]!.where;
  throw new RegionalstatistikUsageError(
    `A login is a username and a password, or a token. Set: ${origin === "file" ? `the stored ${has}` : where} only; the ${missing} is missing. ` +
      (origin === "file"
        ? `\`regstat config set ${missing}\` stores it.`
        : "The credentials file is not read while a flag, a variable or a mounted file gives a credential."),
  );
};
