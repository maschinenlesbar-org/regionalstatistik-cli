// How the MCP server reaches this repository's client. The server's generic files (server.ts,
// limiter.ts, config.ts, run.ts, result.ts, credentials.ts, auth.ts: the kit, the same in every
// repository) import the client only through this file, under the names below; the names on the
// right are this client's. Per repository, like tools.ts: a client whose names or functions differ
// adapts here.
//
// The Regionaldatenbank (GENESIS) needs a personal account since May 2025: a token, or a username
// and password; it serves nothing to a guest. No login is bundled and
// none is taken from argv: `findCredentials` (the kit's hook, credentials.ts) takes it, at the first
// tool call, from REGIONALSTATISTIK_API_TOKEN or REGIONALSTATISTIK_USERNAME + REGIONALSTATISTIK_PASSWORD
// (or the files their _FILE forms name), else from $CREDENTIALS_DIRECTORY, else from the credentials file `regstat config set` writes. One login, never pieced together from two places;
// a token next to a username and password is refused rather than picked (the CLI lets the token win).
// Because the server calls GENESIS with that account, it serves HTTP only with a bearer token
// (`HTTP_NEEDS_AUTH_TOKEN`, auth.ts): a personal account must not become an open endpoint.

import { CredentialStore, resolveCredentials } from "@maschinenlesbar.org/regionalstatistik-client/internal/credentials";
import { chooseLogin } from "@maschinenlesbar.org/regionalstatistik-client/internal/credentials-spec";
import { DEFAULT_BASE_URL, RegionalstatistikValidationError } from "@maschinenlesbar.org/regionalstatistik-client";
import type { CredentialContext, FoundCredentials } from "./credentials.js";

export {
  RegionalstatistikClient as Client,
  RegionalstatistikError as ClientError,
  RegionalstatistikNetworkError as NetworkError,
  baseUrlProblem,
  DEFAULT_BASE_URL,
  MAX_TIMEOUT_MS,
  nodeHttpTransport,
  type HttpRequest,
  type HttpResponse,
  type Transport,
} from "@maschinenlesbar.org/regionalstatistik-client";
export { sizeLimitMessage } from "@maschinenlesbar.org/regionalstatistik-client/internal/http";
export { cutText, toWellFormed } from "@maschinenlesbar.org/regionalstatistik-client/internal/errors";

/** The REST API's path under the host: every endpoint is below it (lowercase `genesisws`: the uppercase path 404s on this host). */
export const API_PATH = "/genesisws/rest/2020";

/** The API's base URL as a result's `source` starts with it (`--base-url`, else the default, and the API's path). */
export function apiBase(baseUrl: string | undefined): string {
  return `${(baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "")}${API_PATH}`;
}

/** The server calls GENESIS with a personal account: HTTP only with a bearer token (auth.ts). */
export const HTTP_NEEDS_AUTH_TOKEN = true;

/** How to give the server a login, for the messages. */
const HOW =
  "Set REGIONALSTATISTIK_API_TOKEN, or REGIONALSTATISTIK_USERNAME and REGIONALSTATISTIK_PASSWORD (or each with _FILE, naming a file that holds it), in the server's environment " +
  "(the MCP client's config for this server), or store the login once with `regstat config set token` (or `username` and `password`). " +
  "A free account: https://www.regionalstatistik.de/genesis/online. The server takes no login on its command line; restart it after changing the login.";

/** The CLI's rule, but a token next to a username or password is refused rather than picked: nobody sees which one a server took. */
const chooseOneLogin: typeof chooseLogin = (places, origin) => {
  const { token, username, password } = places;
  const half = username ?? password;
  if (token !== undefined && half !== undefined) {
    throw new RegionalstatistikValidationError(
      origin === "file"
        ? "The credentials file holds a token and a username/password: one login only. Remove the one you don't use: `regstat config unset token` (or `username` and `password`)."
        : `A token (${token.where}) and a username/password (${half.where}) are both set: one login only. Unset the one you don't use.`,
    );
  }
  return chooseLogin(places, origin);
};

/**
 * The GENESIS login, as the CLI finds it: the REGIONALSTATISTIK_* variables of the server's
 * environment (what an MCP client's config sets) or the files their _FILE forms name, else
 * $CREDENTIALS_DIRECTORY (systemd), else the credentials file (`regstat config`; only when the server
 * runs from its bin). A source is used whole: a token, or a username and password, never both and
 * never half a pair, and never one field from each place. A value that cannot be used is an error
 * naming where it came from, never the value. Passwords are used exactly as given (not trimmed).
 * Every value is a secret of the server from here on.
 */
export async function findCredentials(context: CredentialContext): Promise<FoundCredentials> {
  const secrets: string[] = [];
  const found = await resolveCredentials({
    env: context.env,
    store: context.credentialsFile ? CredentialStore.fromEnv(context.env) : undefined,
    choose: chooseOneLogin,
    onSecret: (value) => secrets.push(value),
    // The server's stderr is its log, and nobody could answer a prompt there.
    helper: { stderr: "ignore" },
  });
  if (found === undefined) throw new RegionalstatistikValidationError(`No GENESIS login. ${HOW}`);
  const wheres = [...new Set(Object.values(found.places).map(({ where }) => where))];
  return { clientOptions: found.values, secrets, source: `the GENESIS ${Object.keys(found.values).join(" and ")} from ${wheres.join(" and ")}` };
}
