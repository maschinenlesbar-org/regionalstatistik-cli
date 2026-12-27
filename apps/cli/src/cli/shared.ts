// Shared helpers used across CLI command groups: option parsers, credential
// resolution, the global-option -> client-option mapping, and the two
// result-rendering paths (JSON and raw download).

import { constants } from "node:buffer";
import type { Command } from "commander";
import { InvalidArgumentError } from "commander";
import { OutputError, OutputRefusedError, isDirectoryMessage, logOf, reasonOf, refuseOverwrite, type CliDeps, type FileState } from "./io.js";
import { chooseLogin, setsTokenAside } from "./credentials.js";
import { resolveLogin } from "./login.js";
import { pidsProblem, responseCapFor } from "./limits.js";
import { cleartextProblem, DEFAULT_BASE_URL, isBidiControl, type RawResponse, type RetryEvent } from "@maschinenlesbar.org/regionalstatistik-client/internal/engine";
import type { RegionalstatistikClientOptions } from "@maschinenlesbar.org/regionalstatistik-client/internal/client";
import {
  RegionalstatistikError,
  RegionalstatistikUsageError,
  RegionalstatistikValidationError,
  cutForMessage,
  quoteValue,
} from "@maschinenlesbar.org/regionalstatistik-client/internal/errors";
import {
  BASE_URL_USERINFO_PROBLEM,
  baseUrlProblem,
  CREDENTIALS_REQUIRED_PROBLEM,
  headerValueProblem,
  intRangeProblem,
  listProblem,
  nonBlankProblem,
  splitList,
  textProblem,
  tokenProblem,
  type Problem,
} from "@maschinenlesbar.org/regionalstatistik-client/internal/validate";
import type { Language } from "@maschinenlesbar.org/regionalstatistik-client/internal/params";

/** The container can't run the CLI as it is limited (limits.ts): an ERROR record of the cli area and exit 1. */
export class EnvironmentError extends RegionalstatistikError {}

/**
 * commander value-parser: a non-negative integer in plain decimal notation.
 *
 * Deliberately strict — Number() would happily coerce "0x10" (16), "1e3" (1000),
 * "0b11" (3), whitespace-padded values, and "" / "  " (both 0). We only accept an
 * unpadded run of ASCII digits so the "non-negative integer" promise holds.
 */
export function parseIntArg(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new InvalidArgumentError("Expected a non-negative integer.");
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new InvalidArgumentError("Expected a non-negative integer.");
  }
  return n;
}

/** Throw the library's reason for an invalid value as a commander usage error. */
function check<T>(value: T, problem: Problem<T>): T {
  const reason = problem(value);
  if (reason !== undefined) throw new InvalidArgumentError(reason);
  return value;
}

/** commander value-parser: a non-empty (after trimming) string, for a file path (`-o`). */
export function parseNonEmpty(value: string): string {
  return check(value, nonBlankProblem);
}

/**
 * commander value-parser for `-o, --output <file>`: not blank, and `-` is stdout. Any other
 * dash-leading value is refused as the next option: `regstat hello -o --compact` wrote a
 * file named "--compact" with exit 0, because commander hands a value option the next argument
 * whatever it looks like. commander gives the parser the same string for `-o -x` and
 * `--output=-x`, so a file whose name starts with a dash is written as `./-x`.
 */
export function parseOutputPath(value: string): string {
  parseNonEmpty(value);
  if (value !== "-" && value.startsWith("-")) {
    throw new InvalidArgumentError(
      `looks like a missing value — ${quoteValue(value)} is the next option, consumed because ` +
        "this one was left without a value. For a file whose name starts with a dash, write ./-name.",
    );
  }
  return value;
}

/**
 * commander value-parser for free text (the `find` term): the library's `textProblem` (not
 * blank or only invisible, no control or format character but ZWJ/ZWNJ, no half character), as
 * a usage error before any request. The library trims and composes what it sends
 * (`normalizeText`), so the CLI passes the value on as typed.
 */
export function parseText(value: string): string {
  return check(value, textProblem);
}

/**
 * commander value-parser for a code GENESIS compares exactly (an object code, a selection, an
 * area, a year, a date, a regional or classifying variable or key): the library's
 * `tokenProblem`, as a usage error before any request. The library trims and composes what it
 * sends (`normalizeToken`).
 */
export function parseToken(value: string): string {
  return check(value, tokenProblem);
}

/**
 * commander value-parser for a comma-separated list (`--contents A,B`): split with the library's
 * `splitList`, each item checked by `listProblem` (a blank or invisible item is refused, never
 * dropped). The value goes on as typed; the library canonicalises each item.
 */
export function parseList(value: string): string {
  check(splitList(value), listProblem);
  return value;
}

/**
 * commander value-parser for --base-url: the library's `baseUrlProblem` (an
 * absolute http/https URL without userinfo, query, fragment or whitespace).
 * Rejecting at parse time yields the conventional usage exit code (2); for an
 * embedded credential the CLI adds which flags to use instead.
 */
export function parseBaseUrl(value: string): string {
  const reason = baseUrlProblem(value);
  if (reason === BASE_URL_USERINFO_PROBLEM) {
    throw new InvalidArgumentError(`${reason} Use --token-stdin, or --username with --password-stdin.`);
  }
  if (reason !== undefined) throw new InvalidArgumentError(reason);
  return value;
}

/**
 * commander value-parser for a value that ends up in an HTTP header (the
 * User-Agent): the library's `headerValueProblem` — non-blank, no control
 * characters (CR/LF included), nothing above U+00FF. Rejected here as a usage
 * error instead of Node's opaque "Invalid character in header content".
 */
export function parseHeaderValue(value: string): string {
  return check(value, headerValueProblem);
}

/**
 * Build a commander value-parser for an integer constrained to [min, max]: the
 * string is parsed here, the range is the library's rule (`intRangeProblem`).
 */
export function parseBoundedInt(min: number, max: number): (value: string) => number {
  const problem = intRangeProblem(min, max);
  return (value: string) => check(parseIntArg(value), problem);
}

export interface GlobalOptions {
  baseUrl?: string;
  language?: Language;
  pagelength?: number;
  timeout?: number;
  userAgent?: string;
  maxRetries?: number;
  maxResponseBytes?: number;
  compact?: boolean;
  output?: string;
  force?: boolean;
}

/** The login a run sends, or nothing. */
export type Login = Pick<RegionalstatistikClientOptions, "token" | "username" | "password">;

/** How to give a login, for the messages. */
export const GIVE_CREDENTIALS_HINT =
  "Set REGIONALSTATISTIK_API_TOKEN, or REGIONALSTATISTIK_USERNAME and REGIONALSTATISTIK_PASSWORD " +
  "(or pass --token-stdin, or --username with --password-stdin), " +
  "or store them once with `regstat config set token` (or `username` and `password`).";

/** Translate resolved global CLI options and the login into client options. */
export function toClientOptions(global: GlobalOptions, login: Login): RegionalstatistikClientOptions {
  const options: RegionalstatistikClientOptions = { ...login };
  if (global.baseUrl !== undefined) options.baseUrl = global.baseUrl;
  if (global.timeout !== undefined) options.timeoutMs = global.timeout;
  if (global.userAgent !== undefined) options.userAgent = global.userAgent;
  if (global.maxRetries !== undefined) options.maxRetries = global.maxRetries;
  if (global.maxResponseBytes !== undefined) options.maxResponseBytes = global.maxResponseBytes;
  return options;
}

/**
 * Check `-o` before any request, so a refused target costs none: `--force` without `-o`, a
 * directory, an existing path (a dangling link too) without `--force`, and a file whose
 * directory is missing or not writable (`CliIO.parentProblem`) are usage errors
 * (`OutputRefusedError`, exit 2, logged under `regstat.output`). A stream (`/dev/null`, a
 * FIFO, `/dev/stdout`, `>(…)`) needs no `--force`: it is written in place, and nothing in it
 * can be lost. `-o -` is stdout. The write checks again: a file that appears during the
 * request is not overwritten either (an `OutputError` then, exit 1).
 */
export function checkOutputTarget(deps: CliDeps, global: GlobalOptions): void {
  if (global.force === true && global.output === undefined) {
    throw new OutputRefusedError("--force needs --output (it only allows overwriting the -o file).");
  }
  if (!toFile(global)) return;
  let state: FileState;
  try {
    state = deps.io.fileState(global.output);
  } catch (err) {
    // A path that can't be told (EACCES on the way) is refused as that, before any request.
    throw new OutputRefusedError(err instanceof Error ? err.message : String(err));
  }
  if (state === "directory") throw new OutputRefusedError(isDirectoryMessage(global.output));
  if (state === "stream") return;
  if (state === "exists" && global.force !== true) throw new OutputRefusedError(refuseOverwrite(global.output));
  const problem = deps.io.parentProblem?.(global.output, global.force === true);
  if (problem !== undefined) throw new OutputRefusedError(problem);
}

/**
 * Write bytes to the --output file, atomically (`CliIO.writeFile`): without --force an
 * exclusive create, so a symlink (even a dangling one) or a file that appeared during the
 * request is refused too. A failure — that refusal, a directory, ENOENT, EACCES, a full
 * disk — is an `OutputError` (a RegionalstatistikError, exit 1, logged under
 * `regstat.output`) instead of an untyped "Unexpected error: ENOENT: …": the request has
 * been made and answered by then, so a write that fails is a runtime failure, not a usage
 * error. The old file is left as it was.
 */
function writeOutputFile(deps: CliDeps, global: GlobalOptions, path: string, data: Buffer): void {
  const force = global.force === true;
  let state: FileState;
  try {
    state = deps.io.fileState(path);
  } catch (err) {
    throw new OutputError(err instanceof Error ? err.message : String(err), { cause: err });
  }
  if (state === "directory") throw new OutputError(isDirectoryMessage(path));
  try {
    deps.io.writeFile(path, data, force);
  } catch (err) {
    if (!force && (err as NodeJS.ErrnoException | undefined)?.code === "EEXIST") {
      throw new OutputError(refuseOverwrite(path), { cause: err });
    }
    throw new OutputError(`Could not write to "${cutForMessage(path)}": ${reasonOf(err)}`, { cause: err });
  }
}

/**
 * Escape the control characters JSON.stringify leaves raw. It escapes C0 (including
 * ESC) but not DEL, the C1 range U+0080–U+009F or the bidi formatting characters
 * (`isBidiControl`), and terminals act on those — U+009B is the 8-bit form of CSI,
 * U+202E reverses the text that follows. The output is server data, so escape them; the
 * result is equivalent, valid JSON (these characters only occur inside strings).
 * Checked by char code so the source stays free of control bytes.
 *
 * Each such character becomes six, so the output is measured first: one longer than V8's
 * longest string is an OutputError ("too large to print"), before anything is built. Then the
 * output is built in chunks of ESCAPE_CHUNK characters, each made flat at once, and joined
 * once: one `+=` per character made a rope of 100 M pieces on an answer of DEL characters, and
 * the process died of a heap out-of-memory crash.
 */
export function escapeControlChars(json: string): string {
  let count = 0;
  for (let i = 0; i < json.length; i++) if (escaped(json.charCodeAt(i))) count++;
  if (count === 0) return json;
  const length = json.length + 5 * count;
  if (length > MAX_TEXT_LENGTH) {
    throw new OutputError(`The answer is too large to print (${length} characters once its control characters are escaped).`);
  }
  const chunks: string[] = [];
  for (let start = 0; start < json.length; start += ESCAPE_CHUNK) {
    const end = Math.min(start + ESCAPE_CHUNK, json.length);
    const parts: string[] = [];
    let from = start;
    for (let i = start; i < end; i++) {
      const c = json.charCodeAt(i);
      if (!escaped(c)) continue;
      parts.push(json.slice(from, i), "\\u" + c.toString(16).padStart(4, "0"));
      from = i + 1;
    }
    parts.push(json.slice(from, end));
    chunks.push(parts.join(""));
  }
  return chunks.join("");
}

/**
 * JSON.stringify, pretty or compact. Printing can fail two ways, both an OutputError (exit 1,
 * an ERROR record of `regstat.output`) that names the cause, never "Unexpected error":
 * - an answer nested too deeply (hostile or broken) overflows the stack: "nested too deeply";
 * - a text longer than V8's longest string ("Invalid string length"): "too large to print".
 * "try --compact" is added only when the compact form of this very answer prints: it is probed,
 * not assumed, because whether compact output survives deep nesting depends on the Node version
 * (on Node 26 only the fast path is iterative) and on the machine's stack.
 *
 * Compact output takes V8's fast path (no gap) unless the answer holds a huge string: on Node 26
 * the fast path aborts the process ("Zone Allocation failed", exit 134, a native dump on stderr)
 * on a string of some 250 MB that JSON.parse made — a `data table` answer carries the whole
 * table as one CSV string — while the gap path (an empty gap, the same
 * text) prints it. The fast path stays the default because on Node 26 only it is iterative and
 * prints nesting the gap path refuses (~7,000 levels).
 */
function stringifyJson(value: unknown, compact: boolean): string {
  try {
    return compact ? stringifyCompact(value) : JSON.stringify(value, null, 2);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    const deep = /call stack/i.test(err.message);
    const cause = deep ? "nested too deeply" : `too large (more than ${MAX_TEXT_LENGTH} characters of JSON)`;
    const hint = !compact && compactPrints(value) ? "; try --compact" : "";
    throw new OutputError(`The answer is ${cause} to ${compact ? "print" : "pretty-print"}${hint}.`, { cause: err });
  }
}

/** Compact JSON: the fast path, or the gap path for an answer holding a huge string. */
function stringifyCompact(value: unknown): string {
  return holdsHugeString(value) ? JSON.stringify(value, null, "") : JSON.stringify(value);
}

/** Whether `--compact` prints this answer on this runtime (the hint after a failed pretty-print). */
function compactPrints(value: unknown): boolean {
  try {
    return stringifyCompact(value).length <= MAX_TEXT_LENGTH;
  } catch {
    return false;
  }
}

/** A string or key this long sends --compact through the gap path: a quarter of where Node 26's fast path aborts. */
const HUGE_STRING_LENGTH = 64 * 1024 * 1024;

/**
 * Whether `value` holds a string or key of HUGE_STRING_LENGTH or more. Iterative, so nesting
 * costs no stack, linear, and without an allocation per value: an array is walked by index, an
 * object by `for…in` (own keys only: an answer's objects have none inherited), and only nested
 * objects and arrays are kept for later. (`Object.entries` made a pair per element: on an array
 * of 48M numbers that took 7 GB and crashed.)
 */
function holdsHugeString(value: unknown): boolean {
  if (typeof value === "string") return value.length >= HUGE_STRING_LENGTH;
  const pending: object[] = [];
  if (typeof value === "object" && value !== null) pending.push(value);
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (Array.isArray(item)) {
      for (let i = 0; i < item.length; i++) {
        const element: unknown = item[i];
        if (typeof element === "string") {
          if (element.length >= HUGE_STRING_LENGTH) return true;
        } else if (typeof element === "object" && element !== null) pending.push(element);
      }
      continue;
    }
    const record = item as Record<string, unknown>;
    for (const key in record) {
      if (key.length >= HUGE_STRING_LENGTH) return true;
      const element = record[key];
      if (typeof element === "string") {
        if (element.length >= HUGE_STRING_LENGTH) return true;
      } else if (typeof element === "object" && element !== null) pending.push(element);
    }
  }
  return false;
}

/** True for a UTF-16 unit `escapeControlChars` writes as `\uXXXX`. */
function escaped(c: number): boolean {
  return (c >= 0x7f && c <= 0x9f) || isBidiControl(c);
}

/** How many input characters `escapeControlChars` turns into one piece of output at a time. */
const ESCAPE_CHUNK = 1 << 16;

/** The longest string V8 makes (2^29 - 24 characters on 64-bit): a longer JSON text can't be printed at once. */
const MAX_TEXT_LENGTH = constants.MAX_STRING_LENGTH;

/**
 * True when --output names a file. `-o -` means stdout, as in other CLIs (P12): it used
 * to create a file named "-".
 */
function toFile(global: GlobalOptions): global is GlobalOptions & { output: string } {
  return typeof global.output === "string" && global.output !== "-";
}

/**
 * Render a JSON value, pretty by default and compact with --compact. Writes to
 * the file given by --output (with a short stderr confirmation so stdout stays
 * clean for piping), or to stdout otherwise.
 */
export function renderJson(deps: CliDeps, global: GlobalOptions, value: unknown): void {
  const text = escapeControlChars(stringifyJson(value, global.compact === true));
  if (toFile(global)) {
    const data = Buffer.from(text + "\n", "utf8");
    writeOutputFile(deps, global, global.output, data);
    logOf(deps).info("output", `Wrote ${data.length} bytes to ${global.output}`);
  } else {
    deps.io.out(text);
  }
}

/**
 * Render a raw (binary/text) download. Writes to the file given by --output, or
 * to stdout otherwise. Prints a short confirmation to stderr when writing a file
 * so stdout stays clean for piping. The confirmation reports the server's
 * Content-Type so the user can tell what the bytes actually are (e.g. a ZIP).
 */
export function renderRaw(deps: CliDeps, global: GlobalOptions, response: RawResponse): void {
  // Server text: sanitised by the engine, and cut here like every quoted value.
  const typeNote = response.contentType ? ` (Content-Type: ${cutForMessage(response.contentType)})` : "";
  if (toFile(global)) {
    writeOutputFile(deps, global, global.output, response.data);
    logOf(deps).info("output", `Wrote ${response.data.length} bytes to ${global.output}${typeNote}`);
  } else {
    deps.io.outBinary(response.data);
    logOf(deps).info("output", `Wrote ${response.data.length} bytes to stdout${typeNote}`);
  }
}

/** `HTTP 503 from host: retry 1 of 3 in 2 s` (host only; whole seconds, ms under 1 s). */
export function retryMessage(event: RetryEvent): string {
  let host: string;
  try {
    host = new URL(event.url).host;
  } catch {
    host = "the server";
  }
  const why = event.status === undefined ? "connection reset" : `HTTP ${event.status}`;
  const wait = event.delayMs < 1000 ? `${event.delayMs} ms` : `${Math.round(event.delayMs / 1000)} s`;
  return `${why} from ${host}: retry ${event.retry} of ${event.maxRetries} in ${wait}`;
}

export interface ActionContext {
  client: ReturnType<CliDeps["createClient"]>;
  global: GlobalOptions;
  /** This command's own parsed options. */
  opts: Record<string, unknown>;
}

/**
 * `chooseLogin`, saying on stderr when a user name or password on the command line sets a token from
 * the environment aside: the run then logs in with a username and password or, with one of the two
 * missing, fails, and without this line the user may not realise the token was not used. Names the
 * flags and the variable, never a value. Logged before the pair is checked, so it explains that error
 * too.
 */
function chooseAndNote(deps: CliDeps): typeof chooseLogin {
  return (places, origin) => {
    if (setsTokenAside(places)) {
      const flags = [places["username"], places["password"]].flatMap((place) => (place?.kind === "flag" ? [place.where] : []));
      logOf(deps).info(
        "cli",
        `the token from ${places["token"]!.where} is not used: ${flags.join(" and ")} on the command line ` +
          "selects a username and password login (the other half may come from its environment variable).",
      );
    }
    return chooseLogin(places, origin);
  };
}

/**
 * Warn (once, to stderr) when the base URL is plain `http:` to a host other than
 * loopback (the library's `cleartextProblem`): the requests, and with them the
 * token or the login when one is sent, travel unencrypted. The line names the host
 * and what is sent — "the token", "the login" — never a value. Called after the
 * client is built and before the first request, so `--help`, `--version` and a
 * parse-time usage error never warn; stdout and the exit code are untouched.
 */
function warnCleartext(deps: CliDeps, global: GlobalOptions, login: Login): void {
  const secrets = login.token !== undefined ? ["the token"] : login.username !== undefined ? ["the login"] : [];
  const problem = cleartextProblem(global.baseUrl ?? DEFAULT_BASE_URL, secrets);
  if (problem !== undefined) logOf(deps).warn("http", problem);
}

/**
 * Run a command body, rewording the library's "this endpoint needs an account"
 * error with the flags and env vars that supply credentials, and the signup URL.
 */
async function withCredentialsHint(body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } catch (err) {
    if (err instanceof RegionalstatistikValidationError && err.message.endsWith(CREDENTIALS_REQUIRED_PROBLEM)) {
      throw new RegionalstatistikUsageError(
        `This command needs credentials. ${GIVE_CREDENTIALS_HINT} ` +
          "A free account is available at https://www.regionalstatistik.de/genesis/online.",
        { cause: err },
      );
    }
    throw err;
  }
}

/**
 * Wrap an async command action with credential resolution and client
 * construction. The callback receives a context (client + resolved global
 * options + this command's options) and the positional args. Which commands need
 * credentials is the library's rule: an account-only call rejects before any
 * request, and the error is reworded here with the flags and env vars
 * (`logincheck` without credentials answers as guest, like the library).
 *
 * Commander invokes actions as (arg1, ..., argN, options, command); we slice off
 * the trailing options object and command instance to recover the positionals.
 * Pass `{ auth: false }` for commands that take no credentials (e.g. `hello`):
 * the credential options are then ignored entirely and nothing is sent.
 */
export function action(
  deps: CliDeps,
  fn: (ctx: ActionContext, positionals: string[]) => Promise<void>,
  opts: { auth?: boolean } = {},
): (...args: unknown[]) => Promise<void> {
  return async (...args: unknown[]) => {
    const command = args[args.length - 1] as Command;
    const positionals = args.slice(0, Math.max(0, args.length - 2)) as string[];
    const global = command.optsWithGlobals() as GlobalOptions;
    // A refused -o target is a usage error before any request, so the refusal costs no
    // download (and no wait up to --timeout). writeOutputFile checks again at write
    // time with an exclusive create, which also catches a file that appears meanwhile.
    checkOutputTarget(deps, global);
    // In a container: under a pids limit Node can't work with, refuse before any request; under a
    // memory limit the 100 MiB default can't be held, so cap by the memory instead (an oversized
    // answer is then the cap's error, not an OOM kill). An explicit --max-response-bytes wins.
    const limits = deps.limits?.() ?? {};
    const problem = pidsProblem(limits);
    if (problem !== undefined) throw new EnvironmentError(problem);
    const givenCap = command.getOptionValueSourceWithGlobals("maxResponseBytes");
    const memory = givenCap === undefined || givenCap === "default" ? limits.memoryBytes : undefined;
    // A command that takes no credentials (`hello`) never sends any, so they are
    // not resolved at all: a half-configured or malformed env login must not fail
    // the very connectivity check used to debug it.
    // Otherwise one login from one place (`resolveCredentials`): a later source is not read when an
    // earlier one gives any credential, so a problem with it never stands in the way.
    const login: Login = opts.auth === false ? {} : ((await resolveLogin(deps, command, chooseAndNote(deps)))?.values ?? {});
    const clientOptions = toClientOptions(global, login);
    if (memory !== undefined) clientOptions.maxResponseBytes = responseCapFor(memory);
    clientOptions.onRetry = (event) => logOf(deps).warn("http", retryMessage(event));
    // Text of an answer replaced with U+FFFD (invalid bytes, a lone surrogate) is never silent.
    clientOptions.onWarning = (message) => logOf(deps).warn("api", message);
    const client = deps.createClient(clientOptions);
    warnCleartext(deps, global, login);
    await withCredentialsHint(() => fn({ client, global, opts: command.opts() }, positionals));
  };
}

/** Common list-request params derived from global options (language, pagelength). */
export function commonListParams(global: GlobalOptions): { language?: Language; pagelength?: number } {
  const params: { language?: Language; pagelength?: number } = {};
  if (global.language !== undefined) params.language = global.language;
  if (global.pagelength !== undefined) params.pagelength = global.pagelength;
  return params;
}
