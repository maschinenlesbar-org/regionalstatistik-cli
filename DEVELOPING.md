# Developing `regionalstatistik-cli`

This repo follows the shared `*-cli` two-layer blueprint (a typed,
dependency-free client, `packages/client`, + a commander CLI, `apps/cli`, both driven
through injectable seams) and is a **near-clone of
[`destatis-genesis-cli`](https://github.com/maschinenlesbar-org/destatis-genesis-cli)** —
the Regionaldatenbank Deutschland runs the very same GENESIS webservice software
(GENESIS V5.0.4 as of 2026). This document records what is **specific** to the
regionalstatistik.de installation and every deliberate divergence from the
destatis reference. Read it alongside [GLOSSARY.md](GLOSSARY.md).

## Layout

The repository is an **npm workspace** with two folders: `apps/` holds the programs it
publishes, `packages/` the libraries they are built from.

```
package.json         # private workspace manifest: no version, never packed
apps/cli/            # @maschinenlesbar.org/regionalstatistik-cli — the published package
  package.json       # its version, bin, files (no workspace package in dependencies)
  src/index.ts       # library entry: re-exports @maschinenlesbar.org/regionalstatistik-client
  src/cli/           # the CLI (below)
  test/              # CLI tests and every conformance-*.test.ts
packages/client/     # @maschinenlesbar.org/regionalstatistik-client — private, shipped inside the CLI's tarball
  src/               # the API client (below)
  test/              # tests that only touch the client, + the transport helpers and fixtures (recorded.ts)
apps/mcp/            # @maschinenlesbar.org/regionalstatistik-mcp — the MCP server, released with the CLI
packages/log/        # the log records (text/jsonl) of the MCP server
tools/image/         # the container images of both apps (build, push, smoke, SBOM)
tools/interop/       # the built MCP server against the official MCP client (own lockfile)
tools/pack/          # prepack/postpack: ship the client (dist/node_modules) and the bundled dependencies in each tarball
tools/bump.mjs       # version bump + commit + tag of every published app (npm run bump)
tools/sbom/          # the CycloneDX SBOM tool, own lockfile (release.yml's sbom job only)
tsconfig.docs.json   # TypeDoc only: the package entry, with the client read from its sources
```

- **The client is its own package** so the MCP app shares it with the CLI. It is
  never published on its own: `apps/cli`'s `prepack` copies it into
  `apps/cli/dist/node_modules/`, where the CLI's imports find it, and the tarball ships it
  as plain files — so npm lists only commander (bundled) as a dependency, never the
  private client. `apps/cli/package.json` therefore doesn't name the client; prepack finds
  it through `apps/cli/tsconfig.json`'s project references. The library
  entry re-exports the client's `"."`, so `import { RegionalstatistikClient } from
  "@maschinenlesbar.org/regionalstatistik-cli"` is unchanged.
- **The client's exports:** `"."` is the public library surface (`src/index.ts`);
  `"./internal/*"` maps to any module (`…/regionalstatistik-client/internal/engine`) for
  what the CLI needs beyond that; `"./test/*"` reaches the client's test helpers and
  fixtures from the CLI's tests (not bundled). Only `"."` is part of the library.
- **Dependencies point one way:** the app depends on the client, the client on nothing
  in the workspace. The login rules (token or username/password, guest access) are the
  client's; the `config` command is the CLI's, and the credentials file's store is client code
  (`packages/client/src/credentials.ts`, internal), which both apps read.
- **The version lives in `apps/cli/package.json`** (and, the same, in `apps/mcp/package.json`).
  The root has none; a plain `npm version` at the root is refused. Release with
  `npm run bump -- <patch|minor|major>`, which bumps every published app together, commits (the
  bare version as the message) and tags `vX.Y.Z`.
- **TypeScript:** `tsconfig.base.json` holds the compiler options; every workspace has a
  `tsconfig.json` (`src/`) and a `tsconfig.test.json` (`test/`), and the root
  `tsconfig.json`/`tsconfig.test.json` reference them, built with `tsc -b`.

The client (`packages/client/src/`) and the CLI (`apps/cli/src/`):

```
packages/client/src/
    types.ts     # GENESIS envelope + catalogue/find list items (opaque data/metadata Objects)
    params.ts    # per-endpoint parameter interfaces (regionalvariable/regionalkey!)
    validate.ts  # input rules (…Problem functions) + assertValid
    query.ts     # dependency-free query-string builder
    http.ts      # Transport interface + default node:http/https transport
    engine.ts    # URL building, retry, Status.Code logical-error mapping, URL redaction
    errors.ts    # Regionalstatistik{Error,ApiError,NetworkError,UsageError,ValidationError,ParseError}
    client.ts    # RegionalstatistikClient — helloworld/find + catalogue/metadata/data groups
    operations.ts # the skills' use cases: fetchData / findStatistics / getFlatTable / describeObject / browseCatalogue
    zip.ts       # the files of a download's ZIP (node:zlib; bounded, no ZIP64)
    credentials.ts # CredentialStore — the credentials file behind `regstat config` (internal)
    index.ts     # the client's public surface (the library entry re-exports it)
apps/cli/src/cli/
    io.ts        # injectable I/O + env seam (CliDeps / CliIO), the logger and the clock
    log.ts       # the stderr log: records with ts, level, topic; --log-format text|jsonl
    credentials.ts # re-exports the client's CredentialStore
    limits.ts    # the container's cgroup limits (memory -> response cap, pids)
    shared.ts    # option parsers, credential resolution, option->client mapping, render
    commands/    # hello, find, catalogue, metadata, data
    program.ts   # assembles the commander program; seeds credential flags from env
    run.ts       # argv -> exit code (no process.exit; testable)
    index.ts     # #! bin shim
```

Two seams keep everything testable in-process: **`Transport`** (the only HTTP
seam; tests inject a mock) and **`CliDeps`** (client factory + I/O + `env`).
`run.ts` returns an exit code rather than calling `process.exit`.

```bash
npm install
npm run build       # compiles every workspace (tsc -b) to its dist/
npm run typecheck   # tsc -b over every workspace, as build
npm test            # pretest builds, then `node --test` over each workspace's dist/test
npm run coverage    # the same tests in one run, with a coverage report
npm start -- --help # run the CLI from the build (node apps/cli/dist/src/cli/index.js)
npm run bump -- <patch|minor|major>  # bump apps/cli, commit, tag vX.Y.Z
node --test apps/cli/dist/test/cli.test.js   # one file, after a build
```

CI (`ci.yml`) type-checks, builds and tests on Node 22/24/26, then packs each published app
(the CLI and the MCP server), checks the pack left nothing behind, installs it globally with the
registry out of reach and runs its bins; its `interop` job runs the MCP server against the
official client. `images.yml` builds, smoke-tests and scans both container images on every push
and weekly (see [Container image](#container-image)). `release.yml` (on a `v*` tag, made by `npm run bump`) has three jobs. **pack**
(read-only): verify the tag against `apps/cli/package.json`, test, `npm pack --workspace
apps/cli`, record the tarball's and the notes' sha256 as job outputs. **sbom** (read-only):
`npm ci --ignore-scripts`, then the CycloneDX tool from the isolated, lockfile-pinned
`tools/sbom/` toolchain (`npm ci --ignore-scripts --prefix tools/sbom`, run from its
`node_modules/.bin`, never `npx`), two SBOMs scoped to the `apps/cli` workspace. **release**
(the only job with `contents: write`): download both artifacts, check them against the pack
job's digests, create the GitHub Release with `gh` (tarball, SBOMs, notes). So no third-party
code runs where the tarball is built or where the write token is. Update the tool by changing
its version in `tools/sbom/package.json` and running `npm install --package-lock-only
--ignore-scripts` there; don't chain its install into an npm script.
The shared conformance test P31 (`conformance-p31-release-pipeline`) reads the workflow and the lockfile and checks it.
The release also carries both apps' tarballs, both image archives, their SBOMs, `SHA256SUMS` and
signed provenance (P32 checks the image pipeline). `publish.yml` (manual dispatch from the release
tag) publishes the release's own files, each checked first against the immutable release and the
provenance `release.yml` signed: both tarballs to npm via OIDC Trusted Publishing, both images to
ghcr.io.

## Library input validation

The library owns every rule about what a request may contain; the CLI only turns
argv strings into typed values and calls the same rules. The rules are pure,
exported `…Problem(value)` functions in `packages/client/src/validate.ts` (they return the
reason a value is invalid, or `undefined`). The client enforces them before any
request through `assertValid(name, value, problem)`, which throws
**`RegionalstatistikValidationError`** (`Invalid <name>: <reason>`); a client
method rejects its promise, a constructor throws. `RegionalstatistikValidationError`
extends `RegionalstatistikUsageError`, so `run.ts` maps it to exit 2 and logs it as
an `ERROR` record of `regstat.cli`. The CLI's commander parsers call the same `…Problem`
functions and turn a reason into commander's `InvalidArgumentError` (exit 2 too).
Parity tests (`apps/cli/test/parity.test.ts`, the `parity()` helper in `apps/cli/test/helpers.ts`)
drive one input through `run()` and through the library on one recording mock
transport and assert the same outcome.

What the library rejects:

- **Blank, invisible and half characters** (D8 of the 2026-10-21 round; `assertRequestParams`).
  Every value that goes into a request passes one rule for its kind, and the CLI's parser for
  it calls the same rule:
  - the `find` `term` is free text (`textProblem`, CLI `parseText`): not blank — `""`,
    whitespace, or only invisible characters (Cc, Cf) and combining marks — no lone surrogate,
    no control character but TAB/LF/CR, no format character but ZWJ/ZWNJ;
  - the object `name` and every other string parameter (`selection`, `area`, `type`,
    `startyear`, `stand`, `regionalvariable`, `regionalkey`, `classifyingkey1`, …) is a code
    (`tokenProblem`, CLI `parseToken`): not blank in the same sense, no lone surrogate, no
    control or format character at all (a zero-width space, a soft hyphen, a bidi control only
    ever make a code match nothing — GENESIS then answers Status 104, "nothing found"); inner
    spaces are fine;
  - `contents`, `regionalkey` and `classifyingkey1..5` are comma-separated lists (`splitList` +
    `listProblem`, CLI `parseList`): each item is a code, sent trimmed (`08221, 08222` goes out
    as `08221,08222`), and an empty item (`A,,B`, `A,`) refuses the whole list, naming the item.
  A non-string `term` or `name` from a JavaScript caller is `Expected a string.`, as for every
  other parameter (it read "Expected a non-empty value." before; 01-1 of 2026-10-21).
  GENESIS reads an empty parameter as "no filter", so a blank one would silently return
  unfiltered data. `undefined` still means "omitted". A refusal quotes the value with its
  invisible characters escaped (`quoteValue`: `"a\u200bb" contains an invisible or control
  character (U+200B).`).
- **Unknown parameter keys, lists and wrong value types** (`assertRequestParams`
  with the endpoint's key list, P10): GENESIS ignores a parameter it does not know
  and answers unfiltered, so `find`, `catalogue.*`, `metadata.*` and `data.*` accept
  only their keys (`FIND_PARAM_KEYS`, `CATALOGUE_PARAM_KEYS`, `METADATA_PARAM_KEYS`,
  `DATA_PARAM_KEYS`, `DATA_FILE_PARAM_KEYS` in `params.ts`); a misspelt `startYear`,
  `__proto__`, `constructor` or `prototype` is rejected. Each method takes a last
  `options` argument; `{ allowUnknownParams: true }` sends an unknown key whose value
  is a string, number or boolean (for a parameter GENESIS adds later). A list is never
  sent (GENESIS takes one value; it went out as repeated keys), a text parameter must
  be a string and `structureinformation`/`compress`/`transpose` a boolean. The CLI
  only sends known keys; it rejects a repeated single-value flag
  (`--start-year 2020 --start-year 2021`) as a usage error naming the flag
  (`rejectRepeatedOptions` in `run.ts`) instead of keeping the last value.
- **Values outside a GENESIS value list** (`oneOfProblem`): `language` must be one
  of `LANGUAGES` (`de`, `en`) on every request path, `logincheck(language)`
  included; `find`'s `category` one of `FIND_CATEGORIES`;
  `searchcriterion`/`sortcriterion` one of `CRITERIA` (`Code`, `Content`); and a
  `data/*file` download's `format` one of `DATA_FILE_FORMATS` — exact,
  case-sensitive. The lists are exported from `params.ts` and the types derive from
  them; the CLI builds its `.choices()` from the same exports.
- **Out-of-range counts** (`intRangeProblem`): `pagelength` must be an integer from
  1 to `MAX_PAGELENGTH` (25000, exported from `params.ts`), `timeslices` a
  non-negative integer — `0` (for `pagelength`), `-1`, `1.5`, `NaN`, `Infinity`
  and `25001` never reach the server. The CLI's `parseBoundedInt` parses the
  string and applies the same rule; `--pagelength` takes its bound from
  `MAX_PAGELENGTH`.
- **Out-of-range engine limits** (`intRangeProblem`, in the `RequestEngine`
  constructor): `timeoutMs` must be an integer from 0 to `MAX_TIMEOUT_MS`,
  `maxRetries` from 0 to `MAX_RETRIES` (10, exported from `engine.ts`), and
  `maxResponseBytes`/`retryDelayMs` non-negative safe integers. A negative or `NaN`
  timeout or size cap used to switch that guard off, and `maxRetries` had no
  bound. A `timeoutMs` above `MAX_TIMEOUT_MS` is now rejected rather than clamped
  (the default transport still clamps a direct `nodeHttpTransport` call). The
  CLI's `--timeout`/`--max-retries` parsers take their bounds from the same
  constants.
- **Header values** (`headerValueProblem`, `credentialProblem`, `headerNameProblem`):
  `userAgent` and every `defaultHeaders` value must be non-blank, free of control
  characters (CR/LF included, tab allowed) and within Latin-1; a `defaultHeaders`
  name must be an HTTP token. Only `userAgent: undefined` selects the default. A
  `token`/`username`/`password` must also have no leading or trailing whitespace
  (the server would strip it, so a different credential would be checked). A
  *blank* credential still counts as unset in the library (so
  `token: process.env.REGIONALSTATISTIK_API_TOKEN` works with an empty variable),
  and so does a blank credential env var in the CLI; only a blank credential
  *flag* is a CLI usage error, because it would silently cancel an env
  credential. Messages never echo the value. The CLI's
  `parseHeaderValue`/`parseCredential` (and the env-var check in `program.ts`)
  call the same rules; the secret flags use `parseSecret`, which throws
  `RegionalstatistikUsageError` naming the flag and the reason only (commander's
  own wording, `argument '<value>' is invalid`, would print the password).
- **Secrets in library objects** (P2): the client keeps the token, username and
  password in real `#private` fields, so `console.log(client)`, `util.inspect` and
  `JSON.stringify` never show them. Every error the engine raises is scrubbed of the
  request's credential values (raw, JSON-, URL- and form-escaped; `redactSecrets`): the
  `message`, `detail` and `body` of a `RegionalstatistikApiError` (a server may echo them —
  `logincheck` returns the token as `Username`), a transport's error text, an echoed
  `Content-Type` and the `cause` chain (`scrubThrown` copies an error only when its text
  carries one). Each value is scrubbed whole, a password with inner spaces included (no
  word of it is left). Text decoded from a JSON answer (a `detail`, `Status.Content`/`Type`) is
  scrubbed again after the decode, before it is cleaned and cut: an escape (`\u00e4`, `\"`,
  every character as `\uXXXX`) hid the credential from the scrub of the text as sent. For
  the same reason `body` (`scrubBody`) stays as sent unless it is JSON with an escape whose
  decoded text still holds a credential; then it is the decoded JSON written again
  (`JSON.stringify`), scrubbed, and `""` for one nested too deeply to write again.
- **Redaction on output** (`run.ts`, `redactionFor` and `withRedactedOutput`, P1):
  commander echoes rejected values and names unknown commands and options as typed, so
  `run()` wraps `deps.io` and builds the log first. The log replaces the secrets in
  each record's *message*, before the record is cut and escaped, and writes it to the
  raw stderr: the frame (time, level, topic) is never touched, and a secret with DEL,
  C1 or bidi characters is matched in its raw form. It replaces, on stdout and stderr,
  the userinfo of every
  URL argument (`credentialsIn`, exported, parseable or not) with `***@` — only a
  URL with a scheme counts (a bare `a:b@c` is a file name, a search text or a User-Agent
  as often as a credential), except as the `--base-url` value; the userinfo is read where
  WHATWG reads it: after any slashes and backslashes a special scheme skips (`http:///u:pw@h`,
  `https:\\u:pw@h`, `http:u:pw@h`), up to a backslash too for such a scheme; it is found anywhere in an
  argument (`urlsWithin`), not only at its start, since values are sent trimmed: a padded
  `" https://user:pw@host"`, one after a dash or inside a phrase reached a refusal that
  quotes the value and a server's status text echoing the code (T15 of 2026-10-21; each `://`
  is found with `indexOf` and its scheme by walking back, so the search stays linear in a long
  argument, and at most 64 URLs are read from one argument) — and
  the whole values of `--token`/`--username`/`--password`, of the three
  `REGIONALSTATISTIK_*` variables, of a login read from the credentials file (added
  later through `io.redact`) and of any token-shaped argument (`looksLikeToken`) with
  `***` (`redactSecrets`: whole occurrences only, values under 4 characters
  skipped), in the forms a server echoes them back in: raw, JSON-escaped (also with
  DEL, C1 and the bidi controls as stdout's JSON escapes them) and URL-encoded (`%20`, and `+` for a space
  as a form echoes it), as the library scrubs its errors (`contextOf` in `engine.ts`). That holds for stderr. On stdout a bare secret is
  replaced only as a whole JSON string value (`redactWholeJsonValues`: `"Username":
  "***"`; one linear pass without a regex, so a table of 100 MB in one string prints too),
  never inside other text — a password `2023` turned the year in `"Statistik
  2023"` into `***` (destatis-genesis 03-1 of the 2026-10-09 round, which reproduces
  here; the user's decision for both GENESIS repos). The userinfo of a URL (`***@`) is
  replaced on both. `withoutStrayValues` drops the value from commander's "too many arguments" and `--x=value` "unknown option" errors, and from "unknown command"
  unless it reads like a command name — that is where a secret typed without its
  flag lands.
- **Base URL** (`baseUrlProblem`, run by the engine constructor on the raw
  `baseUrl`, which then requests it as it parses: `new URL(baseUrl).href` without trailing
  slashes, host lower-cased, a default port dropped, so a transport that reads the URL as text
  reaches the host every check named): an unparsable URL, a scheme other
  than `http:`/`https:`, a backslash (WHATWG ends an http(s) host at one, text-based code
  reads on: `https://h.example\@other.example`), a scheme not followed by exactly `//` and
  the host (`http:host`, `http:/host`, `http:///host`, which WHATWG repairs silently into
  another URL), embedded userinfo (`https://u:p@host` would become a Basic
  `Authorization` header; GENESIS never uses Basic auth), a query or fragment
  (request paths are appended as a string, so `?`/`#` would swallow them),
  surrounding whitespace (`"https://h/ "` requested `/%20/…`), and whitespace or
  control characters inside it. This is a configuration error, so it throws
  `RegionalstatistikValidationError`, not `RegionalstatistikNetworkError`; only the
  default transport's per-hop scheme check (`http.ts`) is a network error.
  Messages never echo the URL. `parseBaseUrl` calls `baseUrlProblem` and only
  appends the flag hint for an embedded credential.
- **Wrong types** (`plainObjectProblem`, `functionProblem`, P13): a JavaScript
  caller's `find(null)`, `catalogue.tables("x")`, `data.table(name, 5)`, a non-object
  `options` or `defaultHeaders`, a non-function `transport` or `sleep`, and a
  non-string `token`/`username`/`password`/`userAgent` (`Expected a string.`) are a
  `RegionalstatistikValidationError`, never a raw `TypeError` — and never sent: spreading a
  string parameter object used to send `0=x`. Server text in an error (`detail` and
  the message) is cut at `MAX_MESSAGE_VALUE_LENGTH` (500) characters, never inside a
  surrogate pair (`cutText`), so the message stays well-formed; `body` keeps the
  full answer. Every other server value an own message quotes (a `Status.Type` in every
  answer shape, a charset, a download's Content-Type in the library's errors and in the
  CLI's `Wrote … (Content-Type: …)` record) goes through the same `cutForMessage`, so `err.message` stays
  bounded for a library caller. It is also put on one line (`sanitizeServerText`, engine.ts):
  it reads at most the first 16 384 characters (`MAX_SERVER_TEXT`), drops whole terminal
  escape sequences (CSI, OSC and the other control strings, a control string ending at the
  next introducer), then the C0 controls but whitespace, DEL, C1 and every format character
  (Cf: bidi overrides, zero-width characters, a soft hyphen), and makes every run of
  whitespace — the live wrong-credentials text's `\n` included — one space, so a server
  can't split or forge a log record. Each step is a linear regex replace, so a 16 MB hostile
  detail costs neither seconds nor the heap. Text built from many pieces of an answer
  (`wellFormedEscapes`' repairs, `scanNumbers`' quoted members) goes through a `TextBuilder`
  (errors.ts), joined in batches, so memory follows the text, not the number of pieces.
- **Half a credential pair** (`credentialPairProblem`): with no token, a
  `username` without a `password` (or the reverse) throws at construction —
  `Invalid credentials: Provide both username and password (or a token).` A lone
  username used to go out in the token's wire format, a lone password was dropped.
  The CLI's `resolveCredentials` keeps only the flag > env precedence; `action()`
  builds the client first and rewords this error with the flags and env vars.
- **No credentials for an account-only endpoint** (`credentialsRequiredProblem`):
  `find()`, `catalogue.*`, `metadata.*` and `data.*` reject before any request
  when the client has no credentials (a blank one counts as none) —
  `Invalid credentials: This endpoint needs an account (a token, or a username and
  password).` Anonymously GENESIS would answer 401 + Code 15 after the round trip.
  `whoami()` and `logincheck()` keep optional credentials: a credential-less
  `logincheck` answers as the guest user `GAST` (verified live), and the CLI's
  `logincheck` now sends it too instead of refusing it. The CLI has no presence
  guard of its own: `action()` rewords this error with the flags, env vars and
  signup URL (exit 2, message unchanged).

  A base URL (`--base-url`, and the environment variable where the CLI reads one) is read as
  a URL however its scheme is typed (`typedUrlCredentials`): missing (`alice:pw@host`) or
  mistyped (`http//alice:pw@host`, the colon left out, whose userinfo is everything between the
  first slashes and the last `@`), so commander's echo of a refused one shows no password.

Every value is sent without surrounding whitespace and in Unicode NFC (P11, D8; `canonical` in
`client.ts`): the `find` term by `normalizeText`, the object `name` and every other string
parameter by `normalizeToken` (both exported: `trim()` then NFC; inner whitespace kept), and
`contents`, `regionalkey` and `classifyingkey1..5` item by item (`A , B` goes out as `A,B`). A term or a code pasted with a trailing
space or newline matched nothing (a code answered Status 104); until the 2026-10-21 round codes,
selections, regional keys and dates went out as given. A decomposed umlaut (macOS clipboards, file names) looks the same but matches
nothing: live on the sibling destatis host (same GENESIS software, 2026-10-06), `find`
with a decomposed "Bevölkerung" answered every list `null`, the composed term 80
tables. Credentials are never normalised.

Request defaults: neither side fills in a value the caller did not give. The CLI
has no `.default()` for `--language` or `find --category`, so an omitted value is
not sent — by the CLI or the library — and GENESIS applies its own defaults
(`de`, `all`); the help text says so.

Every optional field of the exported option and parameter interfaces
(`RegionalstatistikClientOptions`, `EngineOptions`, `FindParams`, `CatalogueParams`,
`MetadataParams`, `DataTableParams`, `DataFileParams`, `ParamOptions`) is declared
`?: T | undefined`, because the runtime treats `undefined` as omitted: a consumer compiled
with `exactOptionalPropertyTypes` can write `new RegionalstatistikClient({ token:
process.env.REGIONALSTATISTIK_API_TOKEN })`. `packages/client/test/types.test.ts` compiles
such a consumer against the built declarations (it starts `tsc`, so it has 30 s), so a new
field can't slip back.

## Host-specific facts (verified live 2026-07-13)

### 1. The API path is lowercase: `/genesisws/rest/2020`

Unlike DESTATIS' `/genesisWS/rest/2020`, **the uppercase path 404s on this
host** (with an HTML error page, served with a leading UTF-8 BOM). The path
constant in `client.ts` must stay exactly `/genesisws/rest/2020`. The technical
descriptions live at `https://www.regionalstatistik.de/genesisws/rest/2020/application.wadl`
(WADL) and `https://www.regionalstatistik.de/genesisws/swagger-ui` (Swagger UI).

### 2. Auth is POST with credentials in HTTP header fields

Same regime as destatis-genesis-cli, preserved 1:1:

- every authenticated call is a **`POST`** with an
  `application/x-www-form-urlencoded; charset=UTF-8` **body** carrying the
  parameters (`buildQueryString` doubles as the form encoder) — the charset is
  required or umlauts arrive mojibaked;
- credentials travel in **header fields**: `username` (an API token *or* the
  account username) and, only in username/password mode, `password`. There is
  **no** `Authorization`/`X-API-Key` header;
- **`Content-Length` is always set** (even `0`) — GENESIS answers `411`
  otherwise;
- a **GET to an authenticated endpoint answers HTTP 405** — this host is
  POST-only for everything except `helloworld/whoami` (an unauthenticated GET;
  the live reply carries only `User-Agent`, no `User-IP`). The GENESIS software
  line is dropping SOAP/GET entirely (destatis timeline: November 2025; the
  regionalstatistik Webservice page announces the SOAP shutdown as well).

**Registration is mandatory (since May 2025) and free**:
https://www.regionalstatistik.de/genesis/online. The CLI resolves credentials
with precedence **flag > env > unset** (`--username`/`--password` seeded from
`REGIONALSTATISTIK_USERNAME`/`REGIONALSTATISTIK_PASSWORD`, `--token` from
`REGIONALSTATISTIK_API_TOKEN`, in `program.ts`; values checked by the library's
`credentialProblem`, precedence in `shared.ts:resolveCredentials`). A token wins over username/password, except
that a `--username`/`--password` *flag* beats an env-only token (commander's
value source tells flag from env), and `action()` then says so on stderr
(`noteEnvTokenSetAside`: `INFO  [regstat.cli] the token from REGIONALSTATISTIK_API_TOKEN is not
used: …`, the flag named, no value), before any pair error. Fields mix: `--username`
from a flag takes its password from `REGIONALSTATISTIK_PASSWORD` (flag wins per
field, by decision of 2026-10-06); supplying only one of username/password is
rejected by the library (see above) and reworded by the CLI with the flags (exit 2),
naming the half that was set and where (`Set: REGIONALSTATISTIK_USERNAME only.`) and,
when the credentials file holds a login, that it was set aside. Flag values are checked by their parser
(`parseCredential`, the library's `credentialProblem`); an env value is seeded unchecked and validated in
`shared.ts:action()` only when the command is about to send it, so a malformed
env var never breaks `--help`, `--version`, `hello` or a run whose flag
overrides it. `--password` has its own parser (`parsePassword`): a value that
starts with `--` is a usage error naming `REGIONALSTATISTIK_PASSWORD`, because
commander takes the next argument as the value of an option that needs one and
`--password --compact` used to send `--compact` (decision of 2026-10-06; CLI only —
argv is where the ambiguity is, the library and the env var take any password). No
credential is ever bundled.

The third source is the **credentials file**, written by the CLI only; its store lives with the
client as an internal module, so the MCP server can read it too:
`packages/client/src/credentials.ts` (`CredentialStore`, the same mechanism as openka-cli's `ka
config` and dip-bundestag-cli's `dip config`, not part of the library's public surface;
`apps/cli/src/cli/credentials.ts` re-exports it) and `regstat config set|get|unset|list`
(`apps/cli/src/cli/commands/config.ts`, names `token`, `username`, `password`). The file is
`$XDG_CONFIG_HOME/regionalstatistik/credentials` (else
`$HOME/.config/regionalstatistik/credentials`): JSON, mode 0600 in a 0700 directory,
replaced atomically (temp file + rename) by one writer at a time (`set`/`unset` hold
`credentials.lock`: exclusive create, retried for 2 s, taken over after 30 s); a link, another user's file or one others can
read is refused with a `RegionalstatistikError` (exit 1) naming the fix (`chmod 600`; for a link, the
file itself in its place or `regstat config set` again). It reaches
the CLI through `CliDeps.credentials`, which only `defaultDeps` sets, so a test that
does not ask for one never reads the user's file. `action()` reads it only for a
command that sends credentials (not `hello`) and only when **no** flag and no env var
gives any credential (`storedCredentials`): a login is never pieced together from two
places, and a problem with the file never stands in the way of a login given another
way. From the file the usual rules hold — a token wins over username/password; half a
pair is a usage error naming the missing half; each value must pass the library's
`credentialProblem` (named, never shown) — and the values are handed to
`io.redact`, so they are kept out of the output like env credentials; `config get` and
`config set` do the same with the value they read. `config set`
reads through `CliIO.readSecret` (`readSecretFrom`: raw mode without echo on a terminal,
the whole input from a pipe, at most 64 KiB either way: `MAX_SECRET_BYTES`), never from
argv (excess arguments are refused without being repeated). On a terminal it drops
escape sequences (arrow keys, bracketed-paste markers), keeps every other character
and refuses a paste with more after its first line break; only line ends are dropped, and the value must pass
`credentialValueProblem` (not blank, no control character) and `credentialProblem` —
spaces inside are allowed, since a password may hold them, and a password starting with
`--` is fine (the `parsePassword` ambiguity exists only in argv). `config get` and
`list` (and the record `set` logs) mask a value as `abcd…wxyz` only from 20 characters
(`maskCredential(value, name)`), and as `****` below that and for a password, whatever
its length. `config get --reveal` prints the value as stored, through `io.outRaw` (stdout
without the run's redaction): a credential from a flag or variable that occurs in the
stored value would otherwise hand a script a wrong value with exit 0.

Answers are decoded by the charset their `Content-Type` names (`decodeBody`,
`TextDecoder`; UTF-8 when none, a byte-order mark dropped); an unknown label is a
`RegionalstatistikParseError` (P8). GENESIS declares `charset=UTF-8`; a mirror or
proxy in ISO-8859-1 would otherwise turn every umlaut into U+FFFD.

Text in an answer is never changed silently (D2 of the 2026-10-21 round): bytes that are not
valid in the charset (a `fatal` decode fails, then a lossy one counts the U+FFFD it added) and a
lone surrogate written as a JSON escape (`\ud800` alone, rewritten as `\ufffd` before
JSON.parse by `wellFormedEscapes`, one linear pass) are replaced with U+FFFD, so the result is
well-formed text `jq` reads; it is not an error. The engine option `onWarning(message)` is told
`POST <url>: N characters of the answer were not valid text (invalid bytes or a lone surrogate)
and replaced with U+FFFD.` (a throw in it is swallowed); the CLI logs it as one `WARN` record of
`regstat.api`. The JSON paths (`find`, `catalogue`, `metadata`, `data`, `whoami`,
`logincheck`) do this; a download is passed through as bytes.

A body too large to become one string (512 MB and more, possible only with
`maxResponseBytes: 0` or `--max-response-bytes 0`) is a `RegionalstatistikParseError`, `POST
<url>: the answer is too large to read as text (N bytes; the longest string is 536870888
characters).` (ERROR record of `regstat.api`, exit 1), not a plain `Error` ("Unexpected error" in
the CLI); an error status with such a body keeps its `RegionalstatistikApiError`, without the
body. A `data/*file` download is sniffed from its first KiB and decoded whole only when it may be
a JSON status, so a download of that size is still the file.

**Redirects are NOT followed.** Following a cross-origin redirect would forward
the credential headers to another origin; a 3xx surfaces as an error hinting at
the canonical host (`https://www.regionalstatistik.de`). That has to hold for
custom transports too (P3): `fetch` follows redirects by default and strips only
`Authorization` across origins, not the custom `username`/`password` headers. So
every `HttpRequest` carries `redirect: "manual"` (a fetch transport passes it on),
and a response whose reported final URL (`HttpResponse.url`, fetch's `r.url`) is
on another origin is rejected as a `RegionalstatistikNetworkError` instead of
being returned as data. Its message names that URL — a server's `Location`, which may echo
the credentials it received in its path or query — scrubbed of them as reported, before it is
parsed (`redactSecrets` counts a secret right after a percent escape as whole, so an encoded
`user%3Apassword` loses both). `packages/client/test/redirect-credentials.test.ts` runs a pair of local
servers, one redirecting to the other, and checks that the second receives
nothing.
`engine.ts:redactUrl` additionally scrubs any `username`/`password` that a
caller managed to put in a URL (defensive — this client keeps them in headers).

### 3. HTTP 200 does not mean success — and auth errors are not enveloped

GENESIS answers HTTP 200 for most *logical* errors and carries the real outcome
in a `Status` object (`{ Code, Content, Type }`). After a successful parse,
`engine.ts:checkLogicalStatus` inspects it:

| `Status.Code` | Handling |
|---|---|
| `0`, `22` (auto-corrected), `50` (no newer data) | success — returned as-is (the envelope's `Status.Content` carries any warning) |
| `104` | **empty result** — returned as a valid empty list, NOT an error (except on a `data/*file` download, below) |
| `90` | object not found → `RegionalstatistikApiError`, `isNotFound` (exit 4) |
| `98` | too large → `RegionalstatistikApiError` with narrowing guidance (exit 1) |
| any `Type` = `Fehler`/`Error` | → `RegionalstatistikApiError` (exit 1), even without a numeric `Code` |
| any other code, whatever its `Type` (`Information`, `Warnung`) | → `RegionalstatistikApiError` (exit 1) — never data with exit 0 |

The strict mapping of unknown codes is deliberate and was confirmed on
2026-10-06: an unknown code fails loudly rather than passing as data with a
warning.

The code is read as a number, a numeric string (`"90"`) included (`statusCode`).

A `data/*file` endpoint answers with a file (a ZIP wrapper), so `postRaw` treats
any JSON or empty reply as a failure rather than a download. A body counts as JSON
when its Content-Type says so **or** it starts with `{` (after an optional BOM) —
the server labels some replies `text/plain` or `application/octet-stream`. An
empty body or JSON without a GENESIS status → `RegionalstatistikParseError`; a
GENESIS status → the mapping above, and otherwise a `RegionalstatistikApiError`
carrying that status — `104` included, which there means "no such object"
(`isNotFound`, exit 4). An HTML page (by Content-Type or a leading
`<!doctype html`/`<html`) that is not a ZIP is a `RegionalstatistikParseError`
too, unless the call asked for `format: "html"` (P9). Nothing is written.

The JSON endpoints check the documented shape after the status mapping
(`shapeProblem`, P9): `find`, `catalogue`, `metadata` and `data` must answer with
the envelope — an object whose `Status` is an object with a numeric `Code`, its
lists (`List`, `Tables`, …) arrays or `null`, its `Object` an object or `null` —
and `whoami` with an object carrying `User-Agent`. `null`, `{}`, `[]`, a bare
string or an unrelated error object is a `RegionalstatistikParseError` (exit 1),
never data. `logincheck` has its own check (below).

Every error about an answer names the request, as the network and API errors do (D9 of the
2026-10-21 round; `describeRequest`: method and absolute URL, credentials redacted):
`POST <url>: empty response body.`, `… the answer is not valid JSON (expected JSON, got
Content-Type "text/html").`, `… unsupported response charset "…".`, `… unexpected response
shape: <problem>.`, `… the number <N> cannot be represented exactly.`, `… <problem>; the login
was not confirmed.` and, for a download, `… expected a file download, got …`.

A number JSON.parse cannot carry exactly is a `RegionalstatistikParseError` too
(`POST <url>: the number <N> cannot be represented exactly.`,
`firstInexactNumber` in `engine.ts`), on every JSON path (`find`, `catalogue`, `metadata`,
`data`, `whoami`, `logincheck`): one out of a double's range (`1e400`), one past 2^53 that
prints as another number (`12345678901234567890`, `…890.0`, `9007199254740993e0`,
`9007199254740992.5`), a non-zero one too small for a double (`1e-400`), and a subnormal one
(below 2.2250738585072014e-308, where a double has fewer digits) that does not print as written
(`3e-324` would print `5e-324`). Past 2^53 and below the normal range the number as printed
(`String(value)`) is compared with the number as written, so a double a server printed in its
shortest form (`1E23`, `1.7976931348623157E308`, `5e-324`) passes. Between those edges a decimal
fraction keeps a double's usual precision. The table values themselves are strings
in the CSV `Content`, never touched; the check runs after the status mapping, so an error
answer stays the API error it is. A `data/*file` download is passed through as bytes,
unchecked. The check is one linear pass that skips strings (`scanNumbers`); it also serves the
engine option `bigIntegerKeys` (D3 of the 2026-10-21 round): a declared member's number is
delivered as its exact literal, as a string, whatever its size. This client declares none —
GENESIS has no 64-bit member, its figures are strings in the CSV — so every number keeps the
rule above; P25's `BIG_INTEGER_KEYS` is empty.

**Divergence from the destatis reference (its engine misses this):**
authentication failures arrive as a **flat, envelope-less**
`{ "Code": …, "Content": …, "Type": "ERROR" }` JSON body, paired with a
misleading HTTP status (verified live on both hosts):

| Reply | Meaning | This CLI |
|---|---|---|
| HTTP **401** + flat `Code 15` ("Sie sind nicht berechtigt …") | no/unrecognized credentials | exit 1 + credentials hint (`isAuthError`) |
| HTTP **404** + flat `Code 2` ("… prüfen … Nutzernamen bzw. das Passwort") | wrong credentials | exit **1** (NOT 4 — see below) + credentials hint (`isAuthError`) |
| HTTP **200** + flat `Code 2` or `15` (sent on 200 in July 2026) | wrong / missing credentials | the same: `checkLogicalStatus` carries `httpStatus: 200` for the flat shape, so `isAuthError` holds |

`engine.ts` therefore extracts a GENESIS status from non-2xx bodies too
(`toApiError`), *and* maps the flat shape on 2xx replies defensively
(`checkLogicalStatus`). `RegionalstatistikApiError.isNotFound` only treats an
HTTP 404 as "object not found" when the body carried **no** GENESIS code —
otherwise the 404-for-bad-credentials would masquerade as a missing object and
exit 4. destatis-genesis-cli exits 4 in that case; this repo deliberately does
not. A 404 *without* a code — the BOM-prefixed HTML page of a wrong path — stays
`isNotFound`, exit 4 (confirmed 2026-10-06; the page itself is never printed).
Key off the numeric `Code`, never the German/English `Type` text alone.

`helloworld/logincheck` is different again (P18): it answers HTTP **200** whether
or not the credentials are right, with a *string* `Status` and the `Username` the
server logged in. Live (2026-10-05), wrong credentials give `{"Status":"Ein Fehler
ist aufgetreten. (Bitte prüfen und korrigieren Sie Ihren Nutzernamen bzw.\n das
Passwort.)","Username":"<the token, or the user name sent>"}`; no credentials give
the guest answer `{"Status":"Sie wurden erfolgreich an- und abgemeldet! Bei mehr
als 10 parallelen Requests …","Username":"GAST"}`. `engine.ts:postLoginCheck`
evaluates the answer with `loginVerdict` (exported): an error text, an error
`Type` or a `Code` other than 0/22 (string, enveloped or flat `Status`), or an
unrecognised text with the token echoed as `Username`, is a
`RegionalstatistikApiError` with `loginRejected` (so `isAuthError`: exit 1 +
credentials hint); a success text (or Code 0) with a non-empty `Username`
resolves — the guest answer included, since `logincheck` needs no credentials
here; anything else confirms nothing and is a `RegionalstatistikParseError`. A
success text wins over the token echo, since whether GENESIS echoes a *valid*
token is unknown (no account to check). An error word anywhere in the text wins
over a success word, so a future notice appended to the success text that
contains one ("nicht", "Fehler") would turn a good login into exit 1 — loudly,
not silently. That word-based verdict is the documented limitation, kept by
decision of 2026-10-06 (Usage.md says so too). Shared with destatis-genesis-cli:
`apps/cli/test/conformance-p18-genesis-access-check.test.ts`.

### 4. `data/*` payloads are opaque — and regional

`data/table` (and cube/timeseries/result) return the whole table as a
`";"`-delimited **CSV string** inside `Object.Content` (German number format).
The client keeps `Object` opaque (`DataObject { Content?: string }`) — CSV
parsing is intentionally out of scope; render the envelope as JSON or download a
file. `metadata/*` `Object` shapes vary per method and are likewise `JsonObject`.

What makes this database worth wrapping is the **regional dimension**:
`regionalvariable` (CLI `--region-var`) picks the regional level (e.g. `KREISE`,
`GEMEIN`) and `regionalkey` (CLI `--region-key`) selects regions by their
official AGS/ARS key, `*` wildcard allowed (`08*` = all of Baden-Württemberg's
Kreise). Table codes themselves encode the depth in their trailing digit
(`12411-01-01-4` = Kreise, see GLOSSARY.md). Gemeinde-level tables are large —
filter with `--region-key` or the too-large error (98) is quick to hit.

### 5. The async batch-job flow is NOT implemented (v1)

Large results come back with `Status.Code 98`. The full flow (re-issue with
`job=true`, poll `catalogue/results`, download `data/resultfile`) requires
username+password and a write op to clean up (`profile/removeresult`), so it is
deliberately omitted from this read-only tool — same decision as the destatis
reference. The engine turns a `98` into a clear error telling the user to
narrow the selection (`--start-year`/`--end-year`/`--timeslices`/
`--region-key`/`--class-key`).

### 6. The transport contract is the engine's, not the transport's

`Transport` is exported, so library users plug in `fetch` or their own `node:http`
wrapper. The engine (`request()`/`callTransport()` in `engine.ts`) keeps its promises
for every transport (P5):

- **`timeoutMs`** — the call runs under an overall deadline: the request carries an
  `AbortSignal` (`HttpRequest.signal`, which the default transport honours and a fetch
  transport passes on; the engine aborts it with its timeout error as the reason) and the
  engine rejects with `RegionalstatistikNetworkError` at the deadline whether the transport
  stops or not. The default transport stops on that signal with its reason, and on a signal
  another caller aborted (the MCP server's limiter adds a tool call's deadline and
  cancellation) with "Request aborted by its caller before it finished": never a timeout that
  didn't fire.
- **`maxResponseBytes`** — checked again on the body the transport hands back
  (`sizeLimitMessage` names the option and `--max-response-bytes`). The default transport
  joins small chunks as they arrive (`COALESCE_CHUNKS`, 1024, or `COALESCE_BYTES`, 64 KiB), so
  the memory an answer holds follows its bytes, not the number of transfer-encoding chunks a
  server splits it into (a Buffer per one-byte chunk held about 210 bytes of heap).
- **Response shape** — `headers` may be a `Headers` object, a `Map` or a record with
  names in any case (`plainHeaders`), so `Retry-After` and `Content-Type` are read;
  `body` may be any `ArrayBuffer` view or `ArrayBuffer`, from any realm (`bodyBytes`).
  Anything else (`responseProblem`: no status, no headers, a string body) is a
  `RegionalstatistikNetworkError`.
- **Errors** — whatever a transport throws (fetch's `TypeError`, a string, `null`)
  becomes a `RegionalstatistikNetworkError` naming the request, with the original (scrubbed)
  as `cause`. So does every network error: a reset, a timeout (the engine's deadline
  too), the size cap, a refused connection and a DNS failure all read
  `<METHOD> <url> failed: <reason>` (userinfo redacted); one that names the request
  already passes through. A reset is not retried, from any transport: only 429/503 are.

## Conventions matched from the blueprint

- **Zero runtime HTTP dependencies** — only `commander`. Strict TS + ESM.
- **Exit codes** (`run.ts`): help/version → 0 (commander's own exit code 0);
  usage/credential error → 2, including a missing command (bare `regstat`,
  `regstat data`), which prints the help to stderr, and a refused `-o` target
  (`checkOutputTarget`, before any request: `--force` without `-o`, a directory, an
  existing path without `--force`, a file whose directory is missing or not writable); an `-o` write that fails after the answer is in, a
  file that appeared during the request included → `RegionalstatistikError`, exit 1
  (`writeOutputFile`);
  not-found → 4; other errors → 1 (including auth failures, which additionally
  print a credentials hint).
- **Retry/backoff:** transient `429`/`503` retried up to `maxRetries` (0..`MAX_RETRIES` = 10, enforced by the engine),
  each after the linear backoff (`retryDelayMs` × attempt), or the response's
  `Retry-After` (delay-seconds or an IMF-fixdate) when that is longer — never
  sooner, so `Retry-After: 0` or a past date can't make a burst (P6). A malformed
  one falls back to the backoff; one above 30 s is not retried, and the error says
  how long the server asked to wait. GENESIS rate-limits on *concurrency*
  (logincheck reports killing requests beyond ~10 parallel on this host) and does
  not reliably emit `429`/`503`, so this path is largely inert — keep it, don't
  rely on it.
  Each retry is announced: the engine option `onRetry(event: RetryEvent)` (exported type:
  `{ retry` (1-based), `maxRetries`, `delayMs`, `status`, `url` (userinfo and credential
  parameters redacted) `}`) is called once per retry right before the sleep, never when there is
  none, and a throw in it is swallowed. The CLI's `action()` sets it to log one `WARN` record of
  `regstat.http`, `HTTP 503 from <host>: retry 1 of 3 in 2 s` (`retryMessage`; host only,
  whole seconds, ms under 1 s). Tests: `packages/client/test/engine.test.ts`,
  `apps/cli/test/retry-log.test.ts`.
- **`--base-url`** accepts only `http:`/`https:` and refuses embedded userinfo,
  a query, a fragment, and whitespace or control characters (paths are appended
  as a string; the engine applies the same `baseUrlProblem` for library users).
  Pointing it at the sibling DESTATIS/Zensus installations is possible but out
  of scope; note they use the **uppercase** `/genesisWS` path, so cross-pointing
  mostly 404s — use the right sibling CLI instead. The data terms also differ
  (rely on the response `Copyright`).
- **Printed JSON is terminal-safe** (`escapeControlChars` in `shared.ts`): on stdout and
  in the `-o` file the characters `JSON.stringify` leaves raw although a terminal acts on
  them are written as `\uXXXX` escapes — DEL, the C1 range U+0080–U+009F (U+009B is the
  8-bit CSI) and the bidi controls (`isBidiControl`: U+061C, U+200E, U+200F,
  U+202A–U+202E, U+2066–U+2069; U+202E reverses the text that follows). The JSON stays
  equivalent; a raw download (`data *file`) is passed through as bytes.
- **Plain `http:` warning** (P20): `cleartextProblem(baseUrl, secrets)` in
  `engine.ts` (exported) returns one sentence when requests to the base URL travel
  unencrypted — `undefined` for `https:`, an unparseable URL and loopback
  (`localhost`, `127.0.0.0/8`, `::1`). It names `url.host` and the secret phrases it
  is given, never a value. `action()` in `shared.ts` (`warnCleartext`) logs it as a
  `WARN` record of `regstat.http` once per run, after the client is built (so a half login,
  a usage error, never warns) and before the first request, passing "the token"
  in token mode and "the login" for a username + password, nothing for `hello`.

## Deliberate divergences from destatis-genesis-cli (summary)

1. **API path** `/genesisws/rest/2020` (lowercase) — uppercase 404s here.
2. **Default base URL** `https://www.regionalstatistik.de`.
3. **Env vars / bin name**: `REGIONALSTATISTIK_*`; the bin is `regstat`.
4. **Flat auth-error mapping** (engine `toApiError` + `checkLogicalStatus`):
   401+Code 15 and 404+Code 2 surface as typed errors with the GENESIS code;
   `isNotFound` ignores a 404 that carries a GENESIS code; run.ts prints a
   credentials hint on `isAuthError` (Code 15, a flat Code 2 on any HTTP
   status, HTTP 401/403) worded by `RegionalstatistikApiError.credentialsSent`: "check
   your credentials" when a `username` header went out, "refused the request
   without credentials" when none did, and no hint for `hello` (whoami takes
   none). destatis-genesis-cli has the same mapping since 2026-09-26.
5. **BOM tolerance** — this host's HTML error pages start with a UTF-8 BOM,
   which must not defeat the "don't dump HTML to stderr" check in `toApiError`.
   A leading BOM is also dropped before every JSON parse (success bodies, error
   bodies, and the `data/*file` sniff), so a BOM-prefixed status reply is read
   like a plain one.
6. **whoami fixture/shape**: live reply has no `User-IP` (typed optional in both
   repos; the fixture here mirrors this host).
7. **Docs/examples/skills** use regional objects (`12411-01-01-4`, `KREISE`,
   AGS keys) and document AGS/ARS/regionale Tiefe in GLOSSARY.md.

## Testing

`node --test` on the compiled output; no jest/vitest. Node 22.12 or later
(`engines`); CI (`ci.yml`) type-checks, builds and tests on Node 22/24/26. Tests inject a mock
`Transport` and a mocked `CliDeps`; no real network in the suite. The client's tests are
in `packages/client/test/` (`query`, `http`, `engine`, `client`, `redirect-credentials`, `types`),
with the transport helpers and the fixtures (`helpers.ts`, `fixtures.ts`); everything that
drives the CLI, the credentials file (`config.test.ts`, temporary directories, never the
real home) included, is in `apps/cli/test/`, and `apps/cli/test/helpers.ts` re-exports the
client's helpers next to the CLI's own (`untimed`, `parity`). Beyond the cloned destatis coverage, the
regionalstatistik-specific behaviour under test: flat Code 15/Code 2 mapping on
both 200 and 401/404 replies, `isNotFound` suppression for 404+Code 2, the 405
on GET, and the BOM-prefixed HTML error page (`engine.test.ts`, `cli.test.ts`).

`apps/cli/test/log.test.ts` tests the record helpers of `apps/cli/src/cli/log.ts` on their own
(`escapeForRecord`, `formatLogRecord`); the CLI-level checks are P23's.

`apps/cli/test/conformance-p*.test.ts` are the checks shared across the maschinenlesbar.org
CLIs, copied with only their adapter block changed: P1 (credentials in CLI output),
P2 (in library objects and errors), P4/P19 (configuration validation), P5 (the
transport contract), P6 (retry policy), P7 (pipes and exit codes; runs the built
bin), P8/P9/P13 (charset, response shapes, validation errors), P18 (the GENESIS
login check, shared with destatis-genesis-cli), and, from the 2026-10-06 follow-up
round, P20 (`conformance-p20-cleartext-warning`: a remote plain-`http:` base URL
gets one `WARN` record of `regstat.http` on stderr; the base-URL-variable case is skipped — regstat
reads none — and so is the userinfo case, because `--base-url` rejects userinfo as
a usage error; the secret case runs `logincheck` with `--token`) and P21
(`conformance-p21-readme-links`: README.md ships in the npm tarball and is shown on
npmjs.com, so a relative link in it must point to a file `package.json` `files`
ships — `DATA_LICENSE.md`, `LICENSING.md`, `CONTRIBUTING.md`; any other document is
linked as `https://github.com/maschinenlesbar-org/regionalstatistik-cli/blob/main/<path>`).

From the kit rollout of 2026-10-21: P24 (`conformance-p24-input-corpus`: a corpus of tricky
values through every text filter, code and list, on the CLI and in the library — here the `find`
term, the object codes and the filter values, sent trimmed and in NFC or refused (a value of only
invisible characters or with a control, format or half character included, its refusal showing
the character escaped), and `--contents`, `--region-key` and `--class-key1` item by item; GENESIS takes its parameters in the form
body, so the adapter reads them from the bodies the CLI and the library sent, with a test token
from `REGIONALSTATISTIK_API_TOKEN` on the CLI side; no value goes into a request path, so the codes
are text inputs and the id list is empty), P25
(`conformance-p25-response-corpus`: a number JSON can't carry exactly, or an empty answer, is
a parse error, exit 1, read from a `find` envelope), P27 (`conformance-p27-big-and-odd-answers`:
a large flat answer prints with `--compact` under a small heap, an answer full of DEL characters
prints escaped or, past V8's longest string, is an ERROR record of `regstat.output`, an answer
in two million one-byte chunks is read within a 256 MB heap; it starts
the built bin with `--max-old-space-size`, 30 s) and P26
(`conformance-p26-output-integrity`: `regstat find x -o …` under `ulimit -f` leaves the old
file and no half-written or temporary file; an existing file without `--force` and a missing
directory are refused before any request; `/dev/null` and a FIFO are written in place; `--force`
through a dangling link creates the file it names; a signal leaves no claim and no temporary
file; stdout redirected to a file and cut short is exit 1; runs the built bin with a test token as a flag, so no credentials file is
read), P28 hostile error answers (the number scan and the cleaning of server text linear and
memory-bounded — a 16 MB error detail and six million lone surrogate escapes under a 128 MB heap,
the bin started, 30 s — and a credential scrubbed from decoded error text, from a value quoted from
a 2xx error envelope and from a redirect), P29 base-URL credentials (a backslash and a scheme
without `//` and the host refused, never echoing the password; requests to the parsed host;
stdout's redaction linear), P30 `-o` links (`--force` follows no other user's link in a shared
directory; EACCES isn't "exists"; a stream is checked on its descriptor; the owners injected
through `nodeFilesFor`, the adapter maps the body's `files` onto CliIO's `-o` members and writes a
`data tablefile` download, whose bytes are written as they came) and P31 the release pipeline
(three jobs, the SBOM tool locked in `tools/sbom`). The kit puts the credential of P28 and P29 in
the base URL's userinfo, which this client refuses: their adapters move it to the login it stands
for (`withLogin`, `argvWithLogin` in `apps/cli/test/helpers.ts`: `https://alice:pw@host` is the
user alice with the password pw, `https://TOKEN@host` the token; without one a made-up token,
`SOME_TOKEN`, since this client has no guest mode), so the scrub they check is the one of the
`username`/`password` headers. Three P29 cases are about the userinfo itself and are skipped with
their reason (the token is never sent as Basic; stdout replaces a bare secret only as a whole JSON
value, 03-1; there is no pattern pass over stdout). `apps/cli/test/helpers.ts`'s `parity` also takes the kit's positional form, and its
`LibOutcome.error` is an `Error`, as the shared bodies read it.

## Verified live (2026-07-13, without an account)

- `helloworld/whoami` (GET, no auth) answers `{"User-Agent": …}`.
- POST without credentials → HTTP 401 + flat `{"Code":15,"Type":"ERROR",…}`.
- POST with wrong credentials → HTTP 404 + flat `{"Code":2,"Type":"ERROR",…}`.
- GET on an authenticated endpoint → HTTP 405.
- Uppercase `/genesisWS/...` → HTTP 404 + BOM-prefixed HTML page.
- `helloworld/logincheck` without credentials answers as guest
  (`"Username":"GAST"`) and mentions the ~10-parallel-requests limit.

## Still open

- The credentialed flow (`logincheck`, `find`, `catalogue`, `metadata`,
  `data table`, `data tablefile`) has not been exercised against this host with
  a real account yet — the shapes are asserted from the shared GENESIS software
  and the destatis reference's live verification.
- Whether this installation issues API tokens in its web UI (the engine
  supports token mode regardless; username/password is the documented default).
- Full `Status.Code` catalogue for finer exit-code mapping.
- The MCP server's answers with an account: the metadata `Structure` layout (Head, Columns, Rows)
  `describeObject` reads, the `datencsv` lines `fetchData` decodes (the region key column, the
  thousands dots), the ZIP and the `ffcsv` columns of a `tablefile` download and its encoding,
  the catalogue lookup behind an empty answer, Status 98 on a big table (see below).

## MCP server (apps/mcp)

`apps/mcp` is the second published app, `@maschinenlesbar.org/regionalstatistik-mcp` (bin
`regstat-mcp`), released in lockstep with the CLI: `npm run bump` bumps every published app
under `apps/` together, one version, one tag. Its npm README is the root `MCP.md` (prepack packs
`<APP>.md` for an app that has one). It is the GENESIS server of destatis-genesis-cli on this
host's paths (lowercase `/genesisws/rest/2020`), with the regional dimension added.

**The login.** The kit's credentials hook (`apps/mcp/src/mcp/credentials.ts`) asks `api.ts`'s
`findCredentials` once, at the first tool call that needs the client, and builds the client with
what it returns. `findCredentials` takes the login from the server's environment
(`REGIONALSTATISTIK_API_TOKEN`, or `REGIONALSTATISTIK_USERNAME` and `REGIONALSTATISTIK_PASSWORD`),
else (only when the server runs from its bin, never in a test) from the credentials file through the
client's `CredentialStore`. Each source is used whole: half a pair, or a half from each place is the
call's error naming the fix, as in the CLI; a token together with a username or password is refused
too, where the CLI lets the token win (the server is configured once; one login, never a silent
pick). A value no header can carry (the library's `credentialProblem`) is an error naming where it
came from, never the value; passwords are used as given (inner spaces kept). No login is an error
naming every way to give one, and the next call looks again. Not at start: the handshake, the tool
list, the image's smoke test and the tests that start the bin need no login. One INFO record of
`regstat-mcp.config` names the source, never a value; the token, username and password are secrets
from then on, replaced with `***` in every record the server logs, every result and every error
message (`Secrets` in the kit's `credentials.ts`: a value under 16 characters only as a whole
occurrence, not inside a run of letters and digits of any script, as the client's `redactSecrets`
does; a longer one, a token, wherever it stands). The server has no option for the login (argv shows
in `ps`), and the Regionaldatenbank has no guest access to data (the client is built without a login
all the same, so `api.ts` exports no `CHECK_CLIENT_OPTIONS`: the kit's `config.ts` builds one at
start to check `--base-url` and `--user-agent`, so a value the client's constructor refuses is a
usage error, exit 2). A login it refuses (HTTP 404 with GENESIS code 2, 401 with code 15) is a tool
error that says to check the login and restart, never "not found" (`withHints` in `tools.ts`; the
client's `isAuthError` is checked first, so the CLI's exit-code rule for wrong credentials, exit 1
and not 4, holds for the server too).

**HTTP needs a bearer token.** The server calls the Regionaldatenbank with a personal account, so
`api.ts` exports `HTTP_NEEDS_AUTH_TOKEN = true`, and the kit (`apps/mcp/src/mcp/auth.ts`) refuses
`--transport http` without `--auth-token-file <path>` (exit 2). The file is read once, at start,
with the credentials file's rules (no link, owned by the server's user, mode 600, one token of at
least 32 characters a header can carry; a regular file: it is opened non-blocking, so a FIFO is
refused at once instead of blocking the start, signals included); every POST /mcp must send
`Authorization: Bearer <token>`, compared in constant time (SHA-256 digests and `timingSafeEqual`),
else 401 with `WWW-Authenticate: Bearer` and no detail. The Host and Origin checks come first;
`/healthz` needs no token. The token is never logged. stdio needs none (and refuses the option).

| Module | Role |
|---|---|
| `packages/client/src/operations.ts` | The skills' use cases as library functions, with their traps built in. `fetchData`: one data request narrowed by region key (alone, without its variable, as the skills use it), years, time slices and up to five classifying variables, `Object.Content` decoded line by line (a line break inside a quoted cell stays in the cell; `splitCsvLine`, `germanNumber`: thousands dots and a decimal comma become numbers; without dots at most four digits, so 11000 or 14612000 is a key; a leading zero, a date, a plain-dot decimal or a figure with more digits than a number holds exactly stays text; a column with a key like 08221 stays text whole, and so does the leftmost column whose numbers are all plain digits matching the region keys asked for (the Länder 10 to 16 for `1*`); value symbols kept and named in `symbols`; with `language: "en"` no figure is decoded, since GENESIS's English number format isn't verified and `162,273` would read as a thousandth), paged by line; an empty answer (Status 104, or 90) is checked against the catalogue (`whyEmpty`: metadata answers 104 for an unknown code too): no such code (naming a code the catalogue lists in other case), or the selection excluded everything, with the region key's format (a saved result is in no catalogue: both named). `findStatistics`: `find`, every list collected (null lists are "nothing of that type"), titles on one line with the regional depth they state (`regionalDepth`), counts as numbers, `complete` false when a type's list reached the limit or GENESIS changed a parameter; no hit is `empty`. Every operation keeps a status other than 0 (22, a parameter GENESIS changed) as `statusNote`. `browseCatalogue`: a catalogue by code or title pattern, `complete` false when the list reached the limit (no paging in GENESIS). `describeObject`: metadata, title, regional depth, time span and the variables found in `Structure` (Head, Columns, Rows). `getFlatTable`: a `*file` download as `ffcsv`, unpacked (`zip.ts`: the `_flat.csv` file, else the first CSV; an archive without a CSV is a `RegionalstatistikParseError`) and decoded (UTF-8, else Windows-1252, Latin-1 with € and the German quotes), columns and rows as text; a header without rows is `empty`, the selection blamed. Codes with `*`, a sixth classifying variable and a start year after the end year are refused before any request. An answer that isn't "nothing matched" (104) but lacks a key every success has (`find`'s lists, data's `Object.Content`, a table's `Structure`, a catalogue's `List`) is a `RegionalstatistikParseError` (`unexpectedShape`), never `empty`: the shapes come from GENESIS's documentation, not from a recorded answer. |
| `packages/client/src/zip.ts` | The files of a ZIP through its central directory, stored or deflated (`inflateRawSync` with `maxOutputLength`), 32 MiB per file, no ZIP64 or encryption (a `RegionalstatistikParseError`). `zipEntries` lists them without unpacking; each file is inflated only by its `read()`, so getFlatTable unpacks its CSV alone (an archive of 63 deflated 32 MiB entries held 2.3 GB before). `readZip` reads them all. |
| `src/mcp/tools.ts` | This repo's: the five tools (flat input schemas with limits; one object output schema each; descriptions under 2000 characters; `source` a path, or made from the arguments, the API base and the tool's answer), the instructions, the licence (dl-de/by-2-0 and the source label to quote), `withHints` (a refused login, but an HTTP 403 without a GENESIS status as blocked on the way; a 502/503/504 or a request timeout with "try again shortly"; status 98 with each tool's own arguments instead of the CLI's options, region key first for the data tools; an HTTP 404 without a GENESIS status, the endpoint not found rather than the object, never `empty`). |
| `src/mcp/api.ts` | This repo's: how the kit reaches the client (`RegionalstatistikClient` as `Client`, `RegionalstatistikError` as `ClientError`, `RegionalstatistikNetworkError` as `NetworkError`, `apiBase` with `/genesisws/rest/2020`), `findCredentials` (the login, above) and `HTTP_NEEDS_AUTH_TOKEN`. |
| `src/mcp/auth.ts` | The kit's bearer token: `readAuthTokenFile`, `bearerMatches`, `AUTH_TOKEN_REQUIRED` (read from `api.ts`). |
| `src/mcp/credentials.ts` | The kit's credentials hook: `findCredentials` read from `api.ts`, `Secrets`, `redactingLog`. |
| `src/mcp/server.ts`, `result.ts`, `limiter.ts`, `http.ts`, `stdio.ts`, `config.ts`, `run.ts`, `index.ts` | The kit: the McpServer factory and `callTool` (deadline, after which a tool has a moment to answer with the part it has read, cancellation, cleaned (a text over 2000 characters cut with a mark and `truncated`; a tool that passes long text on purpose allows more with `maxFieldLength`), redacted answers fitted under `--max-result-chars` (the page's entries dropped first, then long texts cut further, then other lists' entries, which `reason` names; `nextOffset` only for a page that lost entries; a list keeps its first entry, `notes` stay whole, and so do the lists or objects a tool names in `keepWhole` (a snapshot or a dictionary, of which a part would be wrong data; not the page); a tool error when that is not enough, naming the kept ones), `source` naming another origin a redirect fetched the answer from, failures as tool errors (an upstream answer over the 16 MiB read limit says that narrower options don't help, not the result cap's `SIZE_HINT`)), the upstream limiter (2 in flight, 120 a minute, a pause of at most 30 s on 429 for the origin that sent it, a request they would hold past its deadline refused at once), Streamable HTTP on node:http (POST /mcp, /healthz, Host, Origin and CORS for an allowed one, the token, limits), stdio that answers the requests it has read when stdin ends, and a line that isn't JSON-RPC with an error (-32700, -32600) and a WARN record, the options, argv -> exit code, the bin. |

**The kit.** Everything in `apps/mcp` but `tools.ts`, `api.ts`, `test/helpers.ts`,
`test/tools.test.ts` and the conformance tests' adapter blocks, plus `packages/log`,
`apps/cli/src/cli/limits.ts`, `tools/image/` (but `smoke.json`), `tools/interop/` (but
`interop.json`), `tools/bump.mjs`, `tools/pack/` and the workflows `ci.yml`, `images.yml`,
`release.yml` and `publish.yml`, is the kit of `create-cli-template` (in the api-cli workspace),
the same in every repository with an MCP server: a fix lands there first and comes here with
`npm run sync-kit -- ../regionalstatistik-cli` (run in create-cli-template; `--check` lists the drift).

Tests (`apps/mcp/test`) run in-process over the SDK's InMemoryTransport with raw JSON-RPC (the
kit's `harness.ts`, which gives every server `helpers.ts`'s `TEST_ENV`, a test token, and every
client `TEST_CLIENT_OPTIONS`; it starts every HTTP server with a test token file, since this one
requires one). The rules every server follows are the shared conformance tests
`conformance-m1-…` to `conformance-m12-…`, each with an adapter block naming this repo's calls and
mock answers; M11 covers the login (nothing looked up before the first call, one INFO record, the
token in no record, result or error even when the upstream echoes it), M12 the bearer token
(required here; the file's rules, 401 without it, read once, never logged). `tools.test.ts` holds
this server's own tools and the login's rules (a username and password, the credentials file in a
scratch `XDG_CONFIG_HOME`, mixed and half logins, a file others can read). The mock
(`mockGenesis` in `helpers.ts`) answers GENESIS's paths with the client's `test/recorded.ts`. This
host serves nothing without an account (`find` without one was answered HTTP 401 with code 15,
recorded live on 2026-11-20), so the find, catalogue, metadata, data and download answers are built
from GENESIS's documented shapes and the answers recorded on the sibling GENESIS-Online host, with
this database's codes and region keys (**a live check with an account is still open**).
`tools/interop/` checks the built server against the official client 2.5.0 (stdio and HTTP; legacy,
auto and pinned 2026-07-28) in ci.yml's `interop` job; `interop.json` gives both servers a test
token (`env`) and starts the HTTP server with a bearer token (`authToken`), checking that a request
without it is 401.

## Container image

`tools/image/` builds both apps' images (Dockerfile targets `cli` and `mcp`) from their release
tarballs (`npm pack` output), never from source: `ADD` unpacks it onto distroless Node 24 (Debian
13, `nonroot`, uid 65532), so the image holds exactly the files npm users get. The base,
BuildKit, the test registry, skopeo (local runs only), syft and grype are pinned in `pins.json`;
bump them in the deps round. A Node or Debian security fix reaches the image only through a new
base digest, so it means a patch release.

| Script | What it does |
|---|---|
| `build.mjs` | Multi-arch OCI archive (amd64, arm64), reproducible: no provenance or SBOM attestation, timestamps from `SOURCE_DATE_EPOCH` (default: the HEAD commit's time). Two builds give the same index digest; compare index digests, not files. |
| `push.mjs` | Copies the archive to a registry with skopeo (`--all --preserve-digests`) and checks the digest the registry serves. Used for the local test registry and for ghcr.io. |
| `smoke.mjs` | First checks the image as it ships: its configured user, and the process's uid and gid without `--user`, must be 65532 (the Dockerfile's own `USER 65532:65532`, which holds even on a base without that user). Then runs it read-only, without capabilities, as an arbitrary uid: `--version`, `--help`, a network error (exit 1, one ERROR record), one request to a mock upstream (`smoke.json`: the connectivity check `hello`, helloworld/whoami, which sends no login: the Regionaldatenbank serves no data without an account), and `docker stop`, which must end a waiting call with 143 in under 5 s. The MCP image's checks make no tool call, so the server looks up no login; its HTTP checks run with a bearer token (`"authToken": true`: a token file of mode 600 mounted read-only, the container run as the file's owner) and check that a request without it is 401. |
| `sbom.mjs` | One CycloneDX SBOM per platform with syft, and with `--gate true` grype over them: a fixable high or critical finding fails. Accepted findings go into `.grype.yaml` with a reason. CI only. |

Locally (colima; the scripts never read your docker config, so no credential helper is asked;
on macOS port 5000 is often taken by the AirPlay receiver, hence 5055):

```bash
export DOCKER_HOST=unix://$HOME/.colima/default/docker.sock
npm pack --workspace apps/cli --pack-destination dist-artifacts
node tools/image/build.mjs --app cli --tarball dist-artifacts/<tarball>.tgz --out dist-artifacts/cli.oci.tar
docker run -d -p 127.0.0.1:5055:5000 <registry pin from pins.json>
node tools/image/push.mjs --archive dist-artifacts/cli.oci.tar --to 127.0.0.1:5055/regionalstatistik-cli:dev
node tools/image/smoke.mjs --app cli --image 127.0.0.1:5055/regionalstatistik-cli@<index digest>
```

In CI: `images.yml` does all of it on every push and weekly, with the arm64 image smoke-tested on
an arm64 runner and the vulnerability gate. In `release.yml` the job `image` builds from the
checked tarball and records the archive's digest, `image-sbom` makes the SBOMs (no gate: the
scanner's database changes daily), `attest` signs build provenance for the tarball, the archive
and the image index, and the release attaches the archive, the image SBOMs and `SHA256SUMS`.

## Website

The project website — <https://maschinenlesbar.org/regionalstatistik-cli/> in English
and <https://maschinenlesbar.org/regionalstatistik-cli/de/> in German — is built from
`site/` with [Jekyll](https://jekyllrb.com/), [banira](https://sebs.github.io/banira/) web
components and [Fylgja](https://fylgja.dev/) CSS, and deployed by `docs.yml` together with the
TypeDoc API reference under `/api/`. Its content comes from this repository: the README intro
and quick start, the command tree of the built CLI (`site/scripts/cli-reference.mjs`),
`Usage.md`, `GLOSSARY.md` and its German version `GLOSSARY.de.md`, the skills, and the skill
examples in `EXAMPLE.md` and `EXAMPLE.de.md`. The only repo-specific files are
`site/_config.yml` (which also says where the published manifest and the built program
are: `manifest: apps/cli/package.json`, `program: apps/cli/dist/src/cli/program.js`) and
`site/_data/project.yml` (the German intro and the access requirements);
the rest of `site/` is identical in every maschinenlesbar.org CLI, so change it in all of them
together. When the README intro changes, update the German intro in `site/_data/project.yml`.

The build also writes `sitemap.xml`: every page in both languages, and `/api/`. Crawlers
find it through `robots.txt` at the root of maschinenlesbar.org, which only the
organisation website can serve; its `site/_data/sites.yml` lists every site's sitemap, so a
new CLI gets a line there.

Every page carries a description and Open Graph tags for link previews, and the home
pages schema.org JSON-LD (`SoftwareApplication`); the preview image and the icons are the
organisation website's. `site/404.html` is this site's not-found page, in both languages.

```bash
npm run build                        # the CLI, for the command reference
cd site && npm ci && bundle install  # once (Node >= 22.12, Ruby 3.4, Bundler)
npm run serve                        # http://127.0.0.1:4000/regionalstatistik-cli/
```

## The log on stderr

Every diagnostic line on stderr is a log record (`apps/cli/src/cli/log.ts`): a timestamp, a level
(`ERROR`, `WARN`, `INFO`) and a topic, `regstat.<area>`. `--log-format text` (the default)
writes it log4j style, `<ISO 8601 UTC> <LEVEL padded to 5> [<topic>] <message>`;
`--log-format jsonl` writes one JSON object per line with exactly `ts`, `level`, `topic`
and `msg`. A record is always one line: `formatLogRecord` runs `escapeForRecord` over
the message (text) or the whole JSON object (jsonl), which writes CR and LF as `\r`/`\n`,
every other C0 control but TAB, DEL and C1 as `\u00XX`, and U+2028, U+2029 and the bidi
controls as `\uXXXX`, so no text that reaches a record, by whatever path, can split it,
forge another one or steer the terminal. Before that a lone surrogate (half a
character, which jq rejects, stopping the whole stream) becomes U+FFFD (`toWellFormed`),
and a message longer than `MAX_RECORD_MESSAGE` (4000 characters, exported) is cut at a
code point and ends in `… (N more characters)`. The areas are `cli` (usage errors, commander's messages, validation errors, the
warning about a credential on the command line, the note that an env token was set aside,
unexpected errors), `api` (GENESIS's answers: its error answers and the credentials
hints, and a malformed answer, a `RegionalstatistikParseError`: bad JSON, the wrong
shape, an empty body, an unknown charset, an HTML page instead of a file, a login check
that confirms nothing), `http` (the
connection: network errors, the cleartext warning), `config` (the credentials file:
what `regstat config set|unset|list` did, and every failure to read, write or use the
file — a `CredentialsFileError`, exit 1 — whether `config` or a command that needs the
login read it; a usage error of `config`, such as a refused name or value, stays `cli`)
and
`output` (the `-o` file written, `Wrote N bytes …`; an answer that can't be printed, an
`OutputError`, exit 1: `The answer is nested too deeply to pretty-print; try --compact.` — the
hint only when `--compact` prints this very answer, probed — or `The answer is too large …`,
past V8's longest string, also once its control characters are escaped (`escapeControlChars`
measures first and builds the escaped text in 64 Ki chunks); a target refused before any request —
`--force` without `-o`, a directory, an existing path without `--force`, a file whose directory
is missing or not writable (`CliIO.parentProblem`: `Cannot write to "<path>": the directory
"<dir>" does not exist.`) — an `OutputRefusedError`, exit 2; a write that failed after the
request, a file that appeared meanwhile included, an `OutputError`, exit 1; and a stdout write
error: when stdout is a regular file, `stdoutWriter` writes every byte with `writeAll`, so a
write cut short — EFBIG under a file-size limit, ENOSPC — is an ERROR record and exit 1, never a
short file with exit 0). A stream target (a character device, a FIFO, a socket, `/dev/stdout`, `/dev/fd/N`) is
written in place, with no claim, no temporary file and no `--force` needed — checked again on the descriptor it
opens (`O_WRONLY|O_APPEND`, no `O_CREAT`): a path switched to a regular file after it was
classified (a link swapped in) takes the way of a file, so without `--force` it is refused. A file is written
atomically (`writeFileAtomic` in `io.ts`, behind `CliIO.writeFile`): without `--force` the name
is claimed with an exclusive create, the data goes to a temporary file beside the target
(`.<name>.<pid>-<hex>.tmp`, the name shortened to stay within 255 bytes) and is renamed over it,
`--force` keeps the old file's mode and writes through a symlink (`linkTarget`: a dangling one
creates the file it names) — unless, at any hop, the link's owner is neither the caller nor its
directory's owner and that directory is sticky or writable by others (`SHARED_DIRECTORY`, the rule
of Linux's fs.protected_symlinks, which never sees these links as the CLI resolves them itself):
that is EACCES, naming the link; the owners come through `LinkOwners` (`nodeFilesFor(owners)`, the
real file system is `nodeFiles`), so a test can be another user without root. `fileState` calls a
path it can't inspect (EACCES on the way) neither existing nor absent: it throws, and the target
is refused as that (exit 2) — it used to be "exists", which `--force` let through. A failure leaves neither a temporary file nor a claimed name;
nor does SIGINT, SIGTERM or SIGHUP during the write (exit 130, 143, 129). Code logs through `logOf(deps)` and never writes diagnostics
with `io.err` directly. `run()` builds the logger from argv before commander parses it
(`logFormatFromArgv`, used only for the records of a parse error: the first
`--log-format`, the value of one of the program's own value options skipped, as
commander does; a `preAction` hook then sets the format commander parsed, so
`--user-agent --log-format=jsonl` logs text), so commander's own usage errors are
records too: its `error: …` an ERROR of `cli` (a
`(Did you mean …?)` line joined to it), the help it shows after one an INFO record per
line, and a command group run without its subcommand (or the program without a
command) an ERROR "missing command: `regstat catalogue <subcommand>`" before that help,
so every failed run has an ERROR record (`writeCommanderErr`). The log is built with the
run's redaction (`withRedactedOutput`), which replaces a secret in the message only, before it is
escaped: the frame is never touched, and a secret is kept out of the log in either
format — a login read later from the credentials file too, because `io.redact` extends
that same redaction. `CliDeps.now` makes the timestamps testable. stdout carries data
only; the `config set` prompt is not a record, and the only raw line on stderr. What
happens outside `run()` is logged too, through `processLogger(argv)` (the format argv
asks for, the run's redaction of argv and the environment): a stdout write error other
than a closed pipe (`handleOutputErrors`) is an ERROR record of `regstat.output`,
`Could not write to stdout: …`, the bin shim's last-resort `Unexpected error: …` an
ERROR of `regstat.cli`, and Node's own process warnings (`NODE_TLS_REJECT_UNAUTHORIZED=0`)
WARN records of `regstat.cli`: `installWarningLog` removes Node's default `warning`
listener and logs `(node) <name>: <message>` (checked on Node 22, 24 and 26; a warning
Node emits while starting up, before any code runs, stays Node's). In `defaultDeps` a
record waits for stdout (`stderrAfterStdout`): it is held while stdout has a backlog and
written, in order, once it is gone, so with `2>&1 |` and a slow reader it never lands
inside the data. Conformance test P23
checks all of this, and its body is shared across the *-cli repos.
