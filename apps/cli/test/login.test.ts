// The login on the command line (src/cli/login.ts): a user name as a flag, a secret on stdin, and no
// secret on argv. Shared across the repos with a personal login; only the adapter differs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { CliDeps } from "../src/cli/io.js";
import { CREDENTIALS, PROGRAM } from "../src/cli/credentials.js";
import { readPipedFrom } from "../src/cli/login.js";
import { defaultDeps } from "../src/cli/program.js";
import { run } from "../src/cli/run.js";
import { makeMockTransport } from "@maschinenlesbar.org/regionalstatistik-client/test/helpers";
import type { HttpRequest, HttpResponse } from "@maschinenlesbar.org/regionalstatistik-client/internal/http";

// ---- adapter (per repo) -------------------------------------------------------------
import { jsonResponse } from "./helpers.js";
import * as fx from "@maschinenlesbar.org/regionalstatistik-client/test/fixtures";
import { RegionalstatistikClient as Client } from "@maschinenlesbar.org/regionalstatistik-client/internal/client";
/** A command that makes one request and sends the credentials. */
const COMMAND = ["logincheck"];
/** Its answer. */
const answer = (): HttpResponse => jsonResponse(fx.loginOk);
/** True when `request` carries this username and password. */
const sendsPair = (request: HttpRequest, username: string, password: string): boolean =>
  request.headers?.["username"] === username && request.headers?.["password"] === password;
/** True when `request` carries this token: GENESIS takes it in the username header, alone. */
const sendsToken = (request: HttpRequest, token: string): boolean =>
  request.headers?.["username"] === token && request.headers?.["password"] === undefined;
// --------------------------------------------------------------------------------------

const PASSWORD = "l0gin pass.0123456789";
const TOKEN = "l0gin-token.0123456789abcdef";
const envOf = (name: string): string => CREDENTIALS.find((spec) => spec.name === name)!.env;
const DEPRECATED = CREDENTIALS.filter((spec) => spec.argv === "deprecated");
const REFUSED = CREDENTIALS.filter((spec) => spec.argv === "refused");

/** Run `argv`; `stdin` is what is piped in, undefined for a terminal. */
async function cli(argv: string[], options: { stdin?: string; env?: Record<string, string> } = {}) {
  const lines: string[] = [];
  const mock = makeMockTransport(answer);
  let reads = 0;
  const deps: CliDeps = {
    io: {
      ...defaultDeps.io,
      out: (line) => lines.push(line),
      err: (line) => lines.push(line),
      readPiped: async () => {
        reads++;
        return options.stdin === undefined ? undefined : readPipedFrom(Readable.from([Buffer.from(options.stdin)]));
      },
      readSecret: () => assert.fail("the prompt was read"),
    },
    env: options.env ?? {},
    createClient: (opts) => new Client({ ...opts, transport: mock.transport }),
  };
  const code = await run(argv, deps);
  const text = lines.join("\n");
  for (const secret of [PASSWORD, TOKEN]) assert.ok(!text.includes(secret), text);
  return { code, text, reads, requests: mock.calls };
}

test("--password-stdin and --token-stdin send what is piped in, one line break dropped and nothing else", async () => {
  for (const end of ["", "\n", "\r\n"]) {
    const pair = await cli(["--username", "alice", "--password-stdin", ...COMMAND], { stdin: PASSWORD + end });
    assert.equal(pair.code, 0, pair.text);
    assert.ok(sendsPair(pair.requests[0]!, "alice", PASSWORD));
    assert.doesNotMatch(pair.text, /WARN/);
  }
  const token = await cli([...COMMAND, "--token-stdin"], { stdin: `${TOKEN}\n` });
  assert.equal(token.code, 0, token.text);
  assert.ok(sendsToken(token.requests[0]!, TOKEN));
});

test("--username goes with a password from the environment, and stdin wins over the environment", async () => {
  const env = { [envOf("username")]: "bob", [envOf("password")]: PASSWORD };
  assert.ok(sendsPair((await cli(["--username", "alice", ...COMMAND], { env })).requests[0]!, "alice", PASSWORD));
  assert.ok(sendsPair((await cli(["--password-stdin", ...COMMAND], { env, stdin: "another one" })).requests[0]!, "bob", "another one"));
});

test("stdin is read for one secret only, and only when something is piped in", async () => {
  const both = await cli(["--token-stdin", "--password-stdin", ...COMMAND], { stdin: TOKEN });
  assert.deepEqual([both.code, both.reads, both.requests.length], [2, 0, 0], both.text);
  assert.match(both.text, /stdin holds one value/);
  const terminal = await cli(["--username", "alice", "--password-stdin", ...COMMAND]);
  assert.deepEqual([terminal.code, terminal.requests.length], [2, 0]);
  assert.match(terminal.text, /nothing is piped in.*config set password/);
  assert.equal((await cli(COMMAND, { stdin: TOKEN, env: { [envOf("token")]: TOKEN } })).reads, 0, "not asked for, not read");
  assert.equal(await readPipedFrom(Object.assign(Readable.from([Buffer.from(TOKEN)]), { isTTY: true })), undefined);
});

test("a piped value that cannot be sent is a usage error naming its option", async () => {
  for (const stdin of ["", "\n", `${PASSWORD}\nmore`, "x".repeat(70_000)]) {
    const result = await cli(["--username", "alice", "--password-stdin", ...COMMAND], { stdin });
    assert.deepEqual([result.code, result.requests.length], [2, 0], result.text);
    assert.match(result.text, /--password-stdin cannot be used|longer than 64 KiB/);
  }
});

test("config set reads stdin itself: a --<name>-stdin next to it is refused", async () => {
  const result = await cli(["--password-stdin", "config", "set", "password"], { stdin: PASSWORD });
  assert.deepEqual([result.code, result.reads], [2, 0], result.text);
  assert.match(result.text, /reads the value from stdin already; leave --password-stdin out/);
});

test("a value that is missing, so that the next option is taken for it, is refused without repeating it", async () => {
  const result = await cli([...COMMAND, "--username", "--compact"]);
  assert.deepEqual([result.code, result.requests.length], [2, 0]);
  assert.match(result.text, /option '--username' is invalid: the value starts with "--"/);
});

test("a secret on argv is refused with what to use instead, and never repeated", { skip: REFUSED.length === 0 }, async () => {
  for (const { name, flag, env } of REFUSED) {
    for (const argv of [[flag, PASSWORD, ...COMMAND], [`${flag}=${PASSWORD}`, ...COMMAND], [...COMMAND, flag, PASSWORD]]) {
      const result = await cli(argv);
      assert.deepEqual([result.code, result.requests.length], [2, 0], result.text);
      assert.ok(result.text.includes(`Use ${flag}-stdin, ${env}, ${env}_FILE or \`${PROGRAM} config set ${name}\``), result.text);
    }
    assert.ok(!(await cli(["--help"])).text.includes(`${flag} <`));
  }
});

test("a deprecated secret on argv still works, with one WARN that names what to use instead", { skip: DEPRECATED.length === 0 }, async () => {
  for (const [name, argv, sent] of [
    ["token", ["--token", TOKEN], (r: HttpRequest) => sendsToken(r, TOKEN)],
    ["password", ["--username", "alice", "--password", PASSWORD], (r: HttpRequest) => sendsPair(r, "alice", PASSWORD)],
  ] as const) {
    if (!DEPRECATED.some((spec) => spec.name === name)) continue;
    const result = await cli([...argv, ...COMMAND]);
    assert.equal(result.code, 0, result.text);
    assert.ok(sent(result.requests[0]!));
    assert.equal(result.text.match(/WARN/g)?.length, 1, result.text);
    assert.ok(result.text.includes(`WARN  [${PROGRAM}.config] --${name} is deprecated`) && result.text.includes(`--${name}-stdin`), result.text);
    const twice = await cli([...argv, `--${name}-stdin`, ...COMMAND], { stdin: TOKEN });
    assert.deepEqual([twice.code, twice.requests.length], [2, 0], twice.text);
  }
});
