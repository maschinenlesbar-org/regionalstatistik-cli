# regionalstatistik-cli

[![CI](https://github.com/maschinenlesbar-org/regionalstatistik-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/maschinenlesbar-org/regionalstatistik-cli/actions/workflows/ci.yml)
[![Release](https://github.com/maschinenlesbar-org/regionalstatistik-cli/actions/workflows/release.yml/badge.svg)](https://github.com/maschinenlesbar-org/regionalstatistik-cli/actions/workflows/release.yml)
[![npm](https://img.shields.io/npm/v/@maschinenlesbar.org/regionalstatistik-cli)](https://www.npmjs.com/package/@maschinenlesbar.org/regionalstatistik-cli)

**Website:** [English](https://maschinenlesbar.org/regionalstatistik-cli/) · [Deutsch](https://maschinenlesbar.org/regionalstatistik-cli/de/) — command reference, guides and API docs

A TypeScript **API client and CLI** for the **Regionaldatenbank Deutschland**
GENESIS REST API (version 2020) at
[www.regionalstatistik.de](https://www.regionalstatistik.de) — Germany's
regional official-statistics database, run by the statistical offices of the
Bund and the Länder. It carries the official figures **below** the federal
level: down to Regierungsbezirk, **Kreis** (district) and **Gemeinde**
(municipality) — population, employment, elections, land use, and much more,
keyed by the official AGS/ARS regional codes.

Search the catalogue, read object metadata, and pull statistical tables, cubes
and time series from the command line or as a library. Read-only, zero runtime
HTTP dependencies (built on `node:http`/`https`), strict TypeScript, ESM.

```bash
npm install -g @maschinenlesbar.org/regionalstatistik-cli
```

The command is **`regstat`**. Requires **Node.js 22.12+**.

### Docker

From 0.9.0 every release is also a container image for linux/amd64 and linux/arm64 on the
GitHub Container Registry, made from the same tarball as the npm package. It needs no Node.js and no
install. Pass the login through the environment (the image has no credentials file):

```bash
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e REGIONALSTATISTIK_API_TOKEN ghcr.io/maschinenlesbar-org/regionalstatistik-cli:latest \
  data table 12411-01-01-4 --region-key 08221 --start-year 2015
```

The image's entrypoint is the program, so the command follows the image name directly;
`… regionalstatistik-cli:latest regstat data table …` works too.

In a container with a memory limit (`--memory`) the default `--max-response-bytes` is an eighth
of that limit (at most the usual 100 MiB), so an oversized answer is refused with a clear
error instead of the container being killed for memory. The CLI needs at least 12 processes and
threads (`--pids-limit 12`): below that it refuses with an error, and with 4 or fewer Node.js
itself hangs before the CLI can check.

`latest` is the newest release. For scripts, name a release and pin its digest, which the
[release notes](https://github.com/maschinenlesbar-org/regionalstatistik-cli/releases) give:
`…/regionalstatistik-cli:0.9.0@sha256:<digest>`. Each image carries signed build provenance;
check it with

```bash
gh attestation verify oci://ghcr.io/maschinenlesbar-org/regionalstatistik-cli:latest \
  --repo maschinenlesbar-org/regionalstatistik-cli
```

### MCP server

From 0.9.0 the Regionaldatenbank is also an [MCP](https://modelcontextprotocol.io/) server for AI
agents, `@maschinenlesbar.org/regionalstatistik-mcp` (command `regstat-mcp`, image
`ghcr.io/maschinenlesbar-org/regionalstatistik-mcp`): five read-only tools, to fetch a table's
figures for the regions asked for (AGS keys like `08221`, `08*`), narrowed by years and classifying
variables and decoded from GENESIS's German number format, turn a topic into object codes with each
table's regional depth, get a table as flat, spreadsheet-ready rows, describe an object's
dimensions and time span, and browse codes by pattern, on stdio or Streamable HTTP. The tools
handle the skills' traps: "nothing found" answered as success (the tools say whether the code
doesn't exist or the selection excluded everything), region keys that must stay text (`08221`),
value symbols that are not 0, tables too large for a direct fetch. The server takes your login from
`REGIONALSTATISTIK_API_TOKEN` (or `REGIONALSTATISTIK_USERNAME` and `REGIONALSTATISTIK_PASSWORD`;
each also as `_FILE`), from systemd's `$CREDENTIALS_DIRECTORY`, or as stored with `regstat config
set`, never from its command line; over HTTP it requires a
bearer token (`--auth-token-file`), so your account never becomes an open endpoint. Setup for
Claude Code, Claude Desktop and VS Code:
[MCP.md](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/MCP.md).

```bash
npm i -g @maschinenlesbar.org/regionalstatistik-mcp
claude mcp add regstat -- regstat-mcp
```

Every result carries the data licence (dl-de/by-2-0) and the source label to quote.

## Credentials

The Regionaldatenbank requires a **free registered account** for API use
(mandatory since May 2025) — register at
[www.regionalstatistik.de/genesis/online](https://www.regionalstatistik.de/genesis/online).
Authenticate with your **username + password**, or with a personal **API token**
if your account provides one (GENESIS "Webservice/API" section). No credential
is bundled with this tool.

The CLI looks for the login in this order, and takes it whole from the first source that gives any of it:
*command line > environment variable or its `_FILE` > `$CREDENTIALS_DIRECTORY` > credentials file > none*.

- **On the command line**: `--token-stdin`, or `--username <u>` with `--password-stdin`; the secret is
  read from stdin, one trailing line break dropped (`pass show genesis | regstat --username me
  --password-stdin logincheck`). `--token <t>` and `--password <p>` still work, but are **deprecated**: a
  secret in an argument is visible in `ps` and kept in the shell history. They log a `WARN` record of
  `regstat.config` and go away in the next minor release.
- **In the environment**: `REGIONALSTATISTIK_API_TOKEN`, or `REGIONALSTATISTIK_USERNAME` and `REGIONALSTATISTIK_PASSWORD`; each also with
  `_FILE` (`REGIONALSTATISTIK_PASSWORD_FILE`), naming a file that holds it (Docker's and Kubernetes' secrets).
  Setting a variable and its `_FILE` is a usage error (exit `2`); a blank variable counts as unset.
- **From systemd**: files named `token`, `username`, `password` in `$CREDENTIALS_DIRECTORY`
  (`LoadCredential=password:<path>`).
- **Stored once**, in a credentials file of its own:

```bash
regstat config set token            # typed at a prompt without echo, or piped in
regstat config set username         # or a username and a password
regstat config set password
regstat config get token            # masked: 0123…cdef (--reveal prints it whole)
regstat config list                 # what is stored, and where
regstat config unset token
```

`config set` never takes the value from the command line. The file is
`$XDG_CONFIG_HOME/regionalstatistik/credentials`, else `~/.config/regionalstatistik/credentials`: mode 0600 in a directory
of mode 0700, replaced atomically by one writer at a time (`credentials.lock` beside it; a second
`config set` waits up to 2 s, then fails with exit `1` and changes nothing). A link, another user's
file or one others can read is refused (exit `1`), naming the fix. `get`, `list` and the record of
`set` show a value masked: a token as `0123…cdef`, a password never (`****`), and any value below 20
characters as `****` too. `regstat config` prints to stdout only: `-o` is refused.

The file holds the login in plain text. To keep a secret in a password manager instead, store a
command that prints it:

```bash
regstat config set password --helper 'pass show genesis'
```

The command runs through `/bin/sh` each time the login is needed: the first line it prints is the
value, it has 60 seconds, and its own prompt can show on the terminal. `config get` and `config list`
show the command, not the value (`config get --reveal` runs it). Not on Windows. Nothing here asks a
password manager or keychain by itself.

A **token wins** over a username and password from the same source, except that a `--username` or a
password given on the command line beats a token from the environment: the account you name there is
the one used, and the CLI says on stderr that the token is not used. `--username` goes with a password
from the environment, but a login is never pieced together from the run and a later source: a stored
password does not complete a `REGIONALSTATISTIK_USERNAME`. Half a login is refused (exit `2`), naming the half that
was set.

Only `regstat hello` works without credentials (and `regstat logincheck`, which then answers as the
guest user `GAST`). Credentials are sent exactly as given: a blank flag, a control character, or
leading or trailing whitespace (which an HTTP header cannot carry) is refused with exit `2` (exit `1`
for a stored one); spaces inside a password are fine. A flag's value that starts with `--` is refused
too: `--username --compact` almost always means the value is missing and the next option was taken for
it.
No message repeats a credential: the CLI prints `***` in place of the token,
username and password (from any source) and of any `user:pass@` in a URL,
wherever they would appear — a usage error, an unknown command, the server's echo.
In the data on stdout a credential the server echoes is replaced only as a whole value
(`"Username": "***"`), never inside other text, so a short password such as `2023`
cannot change a year in a table; `-o` writes the answer as the server sent it.

Credentials travel in HTTP header fields, so they can hold only Latin-1
characters (up to U+00FF). A character beyond that (`€`, an emoji) is refused
with exit 2 before anything is sent. Latin-1 characters such as `ä` are sent as
single ISO-8859-1 bytes, not UTF-8; whether GENESIS accepts an umlaut password
in that encoding has not been verified.

**Base URL.** `--base-url` (default `https://www.regionalstatistik.de`) takes
`http:` too, for a local mirror or a test server. When it points at plain `http:`
on a host other than loopback (`localhost`, `127.0.0.0/8`, `::1`), every run prints
one stderr line before the first request, naming the host and what travels in
the clear — `WARN  [regstat.http] the login is sent unencrypted to mirror.example (http:, not https:)`,
"the token" in token mode, or just `requests to … are sent unencrypted` for
`hello`. It never shows a credential, and stdout and the exit code stay as they
are. Library users get the same check as `cleartextProblem(baseUrl, secrets)`.

**The log on stderr.** Data goes to stdout; each line on stderr is a **log record**: a
timestamp (UTC), a level (`ERROR`, `WARN`, `INFO`) and a topic, the program and the area
it comes from (`regstat.cli` for usage errors, `regstat.api` for
GENESIS's answers, a malformed one included, `regstat.http` for the connection, `regstat.config` for the
credentials and where they are kept (the warning about a deprecated flag too), `regstat.output` for the `-o` file and stdout — each with its
successes and its failures). An error about an answer names the request (`POST <url>: the
answer is not valid JSON`). Text in an answer is never changed silently: bytes that are not
valid in its charset and half characters (lone surrogates) are replaced with U+FFFD, so the
output stays readable for `jq`, and a `WARN` record of `regstat.api` says how many. By default it is written log4j style; `--log-format jsonl`
writes one JSON object per line instead. A record is always one line: a line
break, a control character or a bidi control in a message (a server's text, a value you
typed) is written as an escape (`\n`, `\u001b`, `\u202e`), so it can neither split a
record nor forge another one, nor steer the terminal; a message longer than 4000
characters is cut and ends in `… (N more characters)`. A credential is kept out of both:

```text
2026-10-09T14:03:12.481Z WARN  [regstat.http] the login is sent unencrypted to mirror.example (http:, not https:)
2026-10-09T14:03:12.700Z WARN  [regstat.http] HTTP 503 from www.regionalstatistik.de: retry 1 of 2 in 200 ms
2026-10-09T14:03:12.902Z ERROR [regstat.api] GENESIS status 2 (ERROR) / HTTP 404 for POST …
2026-10-09T14:03:12.902Z INFO  [regstat.api] check your credentials (the flags, the REGIONALSTATISTIK_* variables, a mounted file, or the ones stored with `regstat config`).
```

```bash
regstat --log-format jsonl logincheck 2>log.jsonl   # {"ts":"…","level":"ERROR","topic":"regstat.api","msg":"…"}
```

## Quickstart

Table codes look like `12411-01-01-4` — statistic `12411` (Fortschreibung des
Bevölkerungsstandes), table `01-01`, regionale Tiefe `4` (Kreise und
kreisfreie Städte). Regional filters are the point of this database:
`--region-var` picks the level (e.g. `KREISE`), `--region-key` the region(s) by
AGS key (`08*` = every Kreis in Baden-Württemberg, `08221` = Stadtkreis
Heidelberg).

```bash
regstat hello                                        # connectivity check (no auth)
regstat logincheck                                   # validate your credentials (exit 1 if rejected)
regstat find "bevölkerung kreise" --category tables  # search for tables
regstat catalogue tables "12411*"                    # browse tables by code
regstat metadata table 12411-01-01-4                 # describe a table
regstat data table 12411-01-01-4 --region-key 08221 --start-year 2020 --compact
regstat data tablefile 12411-01-01-4 --region-key "08*" --format ffcsv -o bevoelkerung-bw.zip
```

Every command prints the API's JSON envelope (including the `Copyright`
attribution and a `Status` object). `-o <file>` writes it (or a download) to a
file instead; `-o -` means stdout. Any other value starting with a dash is refused as the next
option, so a file whose name starts with a dash is written as `./-name`. See **[Usage.md](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/Usage.md)** for the full
command reference and **[GLOSSARY.md](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/GLOSSARY.md)** for the regional concepts
(AGS/ARS keys, regionale Tiefe, Kreis/Gemeinde levels, `Status.Code` values).

## Library use

```ts
import { RegionalstatistikClient } from "@maschinenlesbar.org/regionalstatistik-cli";

const rdb = new RegionalstatistikClient({
  username: process.env.REGIONALSTATISTIK_USERNAME,
  password: process.env.REGIONALSTATISTIK_PASSWORD,
});
const hits = await rdb.find({ term: "Bevölkerung Kreise", category: "tables" });
const table = await rdb.data.table("12411-01-01-4", { regionalkey: "08221", startyear: "2020" });
// table.Object.Content is the table as a ";"-delimited CSV string.
```

Each call accepts only the parameter keys of its endpoint: GENESIS ignores one it
does not know (a misspelt `startYear`) and would answer unfiltered, so the client
rejects it with `RegionalstatistikValidationError` before any request. Pass
`{ allowUnknownParams: true }` as the last argument to send a newer parameter anyway.

The client is usable independently of the CLI. Errors are typed
(`RegionalstatistikApiError`, `RegionalstatistikNetworkError`,
`RegionalstatistikParseError`, `RegionalstatistikUsageError`). A custom
`transport` (e.g. one built on `fetch`) gets the same guarantees as the built-in
one: `timeoutMs` and `maxResponseBytes` are enforced by the client, a `Headers`
object or `Uint8Array` body is read correctly, and whatever the transport throws
arrives as a `RegionalstatistikNetworkError`. A transport must not follow
redirects — GENESIS credentials are headers that `fetch` would carry to another
host — so pass `redirect: req.redirect` (always `"manual"`) to `fetch`, and
return `url: r.url`: a response from another origin is then refused.

## Relation to sibling tools

- **[destatis-genesis-cli](https://github.com/maschinenlesbar-org/destatis-genesis-cli)**
  wraps the *same* GENESIS API family at the Federal Statistical Office
  (genesis.destatis.de): **federal**-level statistics, usually down to
  Bundesland. This repo is its near-clone for the **regional** database —
  same envelope, same command set, different host, credentials and data depth.
- **regionalatlas-cli** covers the Regionalatlas (ArcGIS-served, *mapped*
  regional indicators). Use the Regionalatlas for ready-made indicator maps;
  use this CLI for the underlying **raw tables** with full control over years,
  regions and classifying variables.

## Notes

- **HTTP 200 ≠ success.** GENESIS reports logical outcomes in a `Status` object
  in the body; this client inspects `Status.Code` and raises
  `RegionalstatistikApiError` for real errors. Authentication failures arrive as
  a flat `{Code, Content, Type}` JSON on HTTP 401/404 — mapped too (see
  [DEVELOPING.md](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/DEVELOPING.md)).
- **The data belongs to the Statistische Ämter des Bundes und der Länder, not
  us** — governed by DL-DE-BY-2.0. See **[DATA_LICENSE.md](DATA_LICENSE.md)**.
- **Code license:** AGPL-3.0-or-later **OR** commercial — see
  [LICENSING.md](LICENSING.md). External code contributions are not accepted
  ([CONTRIBUTING.md](CONTRIBUTING.md)); bug reports and forks are welcome.

## Claude Code skills

Three [Agent Skills](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/SKILLS.md) teach Claude Code to use this CLI for real questions:
turn a regional topic into an object code (**regionalstatistik-statistics-finder**), fetch its
numbers by region and year (**regionalstatistik-data-fetch**), and export tables to CSV or
Excel (**regionalstatistik-table-download**). Install them from the maschinenlesbar.org marketplace:

```
/plugin marketplace add maschinenlesbar-org/plugins
/plugin install regionalstatistik@maschinenlesbar
```

See **[SKILLS.md](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/SKILLS.md)** for details.

## Development

```bash
npm install
npm run build      # tsc -b -> each workspace's dist/
npm test           # builds, then runs node --test on each workspace's dist/test
npm run typecheck
```

See [DEVELOPING.md](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/DEVELOPING.md) for architecture and API specifics.
[MCP.md](https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/MCP.md) covers the same use cases as the tools of the MCP server, for any MCP client.
