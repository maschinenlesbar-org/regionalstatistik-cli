# Usage

`regstat <command> [options]`. Every command hits the Regionaldatenbank's
GENESIS 2020 REST API and prints its JSON envelope (`Ident` / `Status` /
`Parameter` / `Copyright` plus `List` or `Object`). Object codes are EVAS-style
with a regional-depth suffix (e.g. table `12411-01-01-4`, statistic `12411`) —
find them with `find` / `catalogue`.

## Credentials & global options

Set the login once (see the [README](README.md)), in the environment or in the credentials file; a
token or password never belongs on the command line, where `ps` and the shell history show it.
Nothing the CLI prints repeats a credential: the token, username and password
(from any source) and any `user:pass@` in a URL show as `***` — in usage errors, in
an unknown command or surplus argument, and in a server answer that echoes them — in
the data on stdout only as a whole value (`"Username": "***"`), never inside other text.

```bash
export REGIONALSTATISTIK_USERNAME="…"
export REGIONALSTATISTIK_PASSWORD="…"    # or REGIONALSTATISTIK_API_TOKEN
export REGIONALSTATISTIK_API_TOKEN_FILE=/run/secrets/token   # or a file that holds it (each variable has a _FILE form)

# Or stored once in a credentials file (typed without echo, or piped in)
regstat config set username
regstat config set password              # or: regstat config set token

# Or piped in for one run
pass show genesis | regstat --username me --password-stdin logincheck
```

Precedence: *command line > environment variable or its `_FILE` > `$CREDENTIALS_DIRECTORY` > credentials file > none*
(details in the [README](README.md)). `regstat config` keeps the login in
`$XDG_CONFIG_HOME/regionalstatistik/credentials` (else `~/.config/regionalstatistik/credentials`), mode 0600, written
atomically. `config set token|username|password` reads the value from a prompt without echo or from
stdin (at most 64 KiB), never from the command line: an extra argument, or a value given with
`--token`, `--username` or `--password`, is a usage error (exit 2, nothing stored, the value not
repeated). `config set <name> --helper '<command>'` stores a command that prints the value instead.
`config get <name>` shows it masked (`abcd…wxyz`; `****` for a password and for any value below 20
characters; `--reveal` prints it whole), `config list` what is stored, and `config unset <name>`
removes it. `regstat config` prints to stdout only and refuses `-o` (exit 2).
A token wins over a username and password from the same source, and half a login is a usage error (exit
2), wherever it comes from. The credentials file is read only by commands that send credentials (not
`hello`), and a file that others can read is refused then (exit 1), naming `chmod 600`.

Global options (valid on any command). Each option takes one value: giving one
twice (`--start-year 2020 --start-year 2021`, `--username a --username b`) is a usage
error (exit 2), not "the last one wins".

| Flag | Meaning |
|---|---|
| `--username <u>` · `--password-stdin` | account login; the password is read from stdin (or `REGIONALSTATISTIK_USERNAME` / `REGIONALSTATISTIK_PASSWORD`, their `_FILE` forms, `regstat config set`). A flag beats its variable per field, so `--username` can take its password from the environment. A value starting with `--` is a usage error (exit 2) — usually a missing one that took the next option |
| `--token-stdin` | read the API token from stdin (or `REGIONALSTATISTIK_API_TOKEN`, `REGIONALSTATISTIK_API_TOKEN_FILE`, `regstat config set token`); wins over username/password, but a username or password on the command line beats a token from the environment — the CLI then says on stderr that the token is not used |
| `--token <t>` · `--password <p>` | **deprecated**, removed in the next minor release: the secret is visible in `ps` and kept in the shell history. Still work, with a `WARN` record of `regstat.config` |
| `--base-url <url>` | API base (default `https://www.regionalstatistik.de`); `http(s)` only, written `https://` and the host (not `http:host` or `http:///host`), a path prefix is fine, but no query, fragment, userinfo, backslash, whitespace or control characters. Requests go to the URL as it parses (host lower-cased, a default port dropped). A plain `http:` URL to a host other than loopback logs one warning on stderr (see below) |
| `--language <de\|en>` | response language (not sent unless given; the server default is `de`; English labels are partial) |
| `--pagelength <n>` | max list results, `1..25000` (server default 100) |
| `--timeout <ms>` · `--max-retries <n>` · `--max-response-bytes <n>` | transport tuning |
| `--user-agent <ua>` | User-Agent header |
| `--compact` | single-line JSON. An answer nested too deeply to pretty-print is an error (exit 1) that suggests `--compact` only when `--compact` prints it |
| `--log-format <format>` | how errors, warnings and notes are written to stderr: `text` (default; log4j style, `2026-10-09T14:03:12.481Z WARN  [regstat.http] …`) or `jsonl` (one JSON object per line: `ts`, `level`, `topic`, `msg`). stdout is not affected |
| `-o, --output <file>` | write output (JSON, or a download) to a file instead of stdout; `-o -` means stdout. Any other value starting with a dash is a usage error (exit 2) before any request — it is the next option, taken because `-o` was left without a value; write a file whose name starts with a dash as `./-name`. The target is checked before any request: a directory, an existing path without `--force`, and a file whose directory is missing or not writable are a usage error (exit 2). The new file replaces the old one only once it is complete, so a write that fails part-way (a full disk) or is interrupted (Ctrl-C, `SIGTERM`, `SIGHUP`: exit 130, 143, 129) leaves the old file as it was and no half-written or temporary one (exit 1). A device, a FIFO or the shell's own descriptor (`/dev/null`, `/dev/stdout`, `>(gzip > x.gz)`) is written in place, without `--force` |
| `--force` | overwrite the `--output` file if it already exists (otherwise the run is refused before any request is sent — also when a symlink, even a dangling one, sits at that path); keeps the old file's mode and writes through a symlink to the file it points at, which is created if the link dangles (the link stays). A link another user made in a directory others can write to (sticky or writable by others, such as `/tmp`) is not followed, at any hop: a usage error (exit 2) before the request, or an output error (exit 1) when it appears during it. A path that can't be inspected (EACCES on the way) is a usage error saying so. Without `-o` it is a usage error |

**Plain `http:`.** With a `--base-url` on plain `http:` to a host other than
loopback (`localhost`, `127.0.0.0/8`, `::1`), each run logs one `WARN` record of
`regstat.http` on stderr before its first request, naming the host and what is sent unencrypted:

```text
2026-10-09T14:03:12.481Z WARN  [regstat.http] the login is sent unencrypted to mirror.example:8080 (http:, not https:)
2026-10-09T14:03:12.481Z WARN  [regstat.http] the token is sent unencrypted to mirror.example:8080 (http:, not https:)
2026-10-09T14:03:12.481Z WARN  [regstat.http] requests to mirror.example:8080 are sent unencrypted (http:, not https:)
```

"the login" is a username + password, "the token" token mode, and the last form
is a run that sends no credentials (`hello`, a guest `logincheck`). The line never
contains a credential; stdout and the exit code are unchanged, and `--help`,
`--version` and a usage error (one found before the first request) print none.

## hello / logincheck

```bash
regstat hello           # helloworld/whoami — needs NO credentials (ignores any set)
regstat logincheck      # helloworld/logincheck — validates your credentials
                        # (without any it answers as the guest user, "Username": "GAST")
```

`logincheck` exits **0** only when GENESIS confirms the login. GENESIS answers it
with HTTP 200 either way; wrong credentials come back as an error text in `Status`
(and a wrong token echoed as `Username`), which the CLI reports as `GENESIS login
rejected (HTTP 200) …` plus the credentials hint, exit **1**. An answer that confirms
nothing (no `Status`, no `Username`) exits 1 without the hint.

Known limitation: the server's `Status` text is read by its words. A failure word
("Fehler", "nicht", …) anywhere in it wins over a success word, and a text with
neither counts as "not confirmed". A future server notice with such a word added
to the success text would make a good login exit 1 — loudly, never a silent
pass.

## find — full-text search

```bash
regstat find <term> [--category all|tables|statistics|cubes|variables|time-series]
```

Without `--category` no category is sent and GENESIS searches every object type
(`all`). `--pagelength` bounds the result count. Returns parallel arrays
(`Tables`/`Statistics`/`Cubes`/`Timeseries`/`Variables`), each `null` when not
searched. The term goes out without surrounding whitespace and in composed Unicode
(NFC), as GENESIS matches it; a blank one (also one of only invisible characters), or one
holding a control or invisible character (a zero-width space, a soft hyphen; ZWJ in an emoji is
fine), is a usage error (exit 2) before any request.

```bash
regstat find "bevölkerung kreise" --category tables --pagelength 20
regstat find "arbeitslosenquote" --category tables
```

## catalogue — browse objects by code

```bash
regstat catalogue <sub> [selection] [--area <a>] [--search-criterion Code|Content]
                                    [--sort-criterion Code|Content] [--type <t>]
```

`<sub>` ∈ `tables` · `statistics` · `cubes` · `timeseries` · `variables` ·
`values` · `terms` · `jobs` · `modified` · `results` · `qualitysigns`.
`[selection]` filters by code and accepts a `*` wildcard (e.g. `12411*`).
Alias: `cat`.

```bash
regstat catalogue statistics "12*"
regstat catalogue tables "12411*" --sort-criterion Content
```

## metadata — describe an object

```bash
regstat metadata <kind> <name> [--area <a>]
```

`<kind>` ∈ `table` · `statistic` · `cube` · `timeseries` · `variable` · `value`.
Alias: `meta`. Use this to learn a table's **regional variables** (e.g.
`KREISE`) and classifying variables before fetching data.

```bash
regstat metadata table 12411-01-01-4
regstat metadata variable KREISE
```

## data — fetch statistical data

```bash
regstat data <kind> <name> [selection filters]
```

`<kind>` ∈ `table` · `cube` · `timeseries` · `result`. The result carries the
table as a `";"`-delimited CSV string in `Object.Content` (German number
format — comma decimals; `.` `-` `x` `/` `…` are value-status placeholders).

Selection filters (narrow large tables — see the too-large note below). The
**regional filters are the point of this database**. The object code and every filter value go
out without surrounding whitespace and in composed Unicode (NFC); a blank value, or one holding
an invisible or control character (a zero-width space, a soft hyphen), is a usage error (exit 2)
before any request:

| Flag | GENESIS param |
|---|---|
| `--region-var <code>` · `--region-key <key>` | `regionalvariable` / `regionalkey` — the regional level (e.g. `KREISE`, `GEMEIN`) and the region(s) by AGS/ARS key, comma-separated (each key trimmed, an empty one a usage error); `*` wildcard ok (`08*` = all Kreise in Baden-Württemberg) |
| `--start-year <YYYY>` · `--end-year <YYYY>` | `startyear` / `endyear` |
| `--timeslices <n>` | `timeslices` (from the latest period back) |
| `--class-var1..5 <code>` · `--class-key1..5 <key>` | `classifyingvariable{n}` / `classifyingkey{n}` (keys comma-separated, like `--contents`) |
| `--contents <labels>` | `contents` (comma-separated; each label is trimmed, an empty one is a usage error) |
| `--stand <DD.MM.YYYY>` | `stand` (only newer data) |
| `--structure` · `--transpose` · `--compress` | `structureinformation` / `transpose` / `compress` |

```bash
# Population of Stadtkreis Heidelberg since 2015
regstat data table 12411-01-01-4 --region-key 08221 --start-year 2015

# All Kreise of Baden-Württemberg, latest year only
regstat data table 12411-01-01-4 --region-key "08*" --timeslices 1
```

### File downloads

```bash
regstat data <kind>file <name> -o <file> [--format datencsv|csv|ffcsv|xlsx|html|genml] [filters]
```

`<kind>file` ∈ `tablefile` · `cubefile` · `timeseriesfile` · `resultfile`. The
server returns a **ZIP** wrapper; the bytes are written as-is to `-o <file>` (or
stdout). `ffcsv` is a tidy/flat CSV with English headers; `datencsv` is the
default.

A JSON or empty reply is never written as a download: it is a GENESIS status the
server sent instead of the file. The CLI recognises it by its content (a body
starting with `{`), whatever the Content-Type says, then writes nothing and exits
non-zero — **4** for `Status.Code 104` (no object with that code) or `90`, **1**
for anything else (credentials, `98` too large, an empty body). An HTML page (a
maintenance or proxy page) is refused the same way, exit **1** — unless it is a
ZIP, or you asked for `--format html`.

`-o` refuses an existing file (without `--force`) or a directory before the request is
sent — a usage error, exit **2**, logged as `ERROR [regstat.output] Refusing to overwrite …`
(or `… is a directory …`). A write that fails after the answer is in (a directory that
doesn't exist, no permission, a full disk, a file that appeared during the request) logs
`ERROR [regstat.output] Could not write to "<file>": …` (or `Refusing to overwrite …`) and
exits **1**: the request was made, so it is a runtime failure, not a usage error. The old
file is left as it was, and no half-written file is left behind.

```bash
regstat data tablefile 12411-01-01-4 --region-key "08*" --format ffcsv -o bevoelkerung-bw.zip
```

## Exit codes

| Code | Meaning |
|---|---|
| `0` | success (`--help`, `help` and `--version` included); also an **empty result** — see note |
| `1` | API/logical error (including auth failures — Code 15/2, also on HTTP 200 — and any `Status.Code` other than 0, 22, 50, 104 or 90), network or parse error, and an `-o` file that can't be written once the answer is in (a missing directory, no permission, a full disk, a file that appeared during the request) |
| `2` | usage error (missing/partial credentials, bad flags/arguments, unknown command, a refused `-o` target — an existing file without `--force`, a directory, `--force` without `-o` —, and no command at all: bare `regstat` or `regstat data` prints the help to stderr and exits 2) |
| `4` | object not found — logical `Status.Code 90`, or an HTTP 404 without a GENESIS code (see note; the HTML error page of a wrong path included), and a `data <kind>file` download for a code that does not exist (`Status.Code 104`) |

A reader that stops early (`regstat catalogue tables '12411*' | head`) ends the run
quietly with exit `0`; a failed run keeps its own code even when its stderr reader
is gone (`2>&1 | true`).

> **A missing object code usually does not exit 4.** Looking up a code that does
> not exist on `metadata`/`data` typically returns `Status.Code 104` — a valid
> **empty** result, so the CLI exits **0**, the same as an empty `catalogue`
> search or a filter that excludes every row: a 104 alone can't tell a wrong code
> from an over-narrow filter, so check the code with `catalogue tables "<code>"`
> first. (A `data <kind>file` download is the exception:
> there `104` means there is nothing to download, so it exits **4** and writes no
> file.) To detect "no such object" in a script, inspect
> `Status.Code` in the payload, not the exit code.

> **A 404 is not always "not found" on this host.** Wrong credentials come back
> as HTTP 404 with a flat `{"Code":2,…}` body; the CLI recognizes the GENESIS
> code and exits **1** with the server's explanation and a
> `INFO  [regstat.api] check your credentials` record, not 4. (`regstat hello` sends no
> credentials, so a 401/403 there gets no such hint.) `logincheck` gets the same
> text on an HTTP 200 instead; it exits **1** with the hint too
> (`GENESIS login rejected (HTTP 200) …`).

## Gotchas

- **Wrong path case = HTML 404.** The REST base is lowercase
  `/genesisws/rest/2020` on this host; the destatis-style `/genesisWS/...`
  returns an HTML error page with HTTP 404, which exits **4** like any 404
  without a GENESIS code (the CLI doesn't print the page). Relevant only if you
  tinker with `--base-url`.
- **Too-large tables.** A table too big to return synchronously fails with
  `Status.Code 98`; this read-only CLI does not run the async batch-job flow.
  Narrow the request — on this database usually with `--region-key` (Gemeinde
  tables are huge) plus `--start-year`/`--end-year`/`--timeslices`.
- **Pagination.** GENESIS paginates by `--pagelength` only (no offset/cursor);
  narrow with `selection`/`term` rather than paging.
- **Concurrency limit.** `logincheck` reports that requests are killed beyond
  roughly 10 parallel ones on this host. Keep requests serial. Only `429`/`503`
  are auto-retried (`--max-retries`, each after a linear backoff of 200 ms ×
  attempt, or the server's `Retry-After` when that is longer, up to 30 s — a
  longer one is not retried, and the error names the requested wait; each retry logs one
  WARN record of `regstat.http` before it waits, `HTTP 503 from host: retry 1 of 3 in 2 s`), not `500`,
  resets or timeouts.
- **`"boolean"`/count fields are strings.** List items encode e.g. `Values` /
  `Cubes` counts and flags as JSON strings (`"9"`, `"true"`).
- **Confidentiality dots.** At fine regional depth many cells are `.`
  (suppressed for statistical confidentiality) — that is data, not an error.
- **Attribution.** Cite the `Copyright` field from each response — see
  [DATA_LICENSE.md](DATA_LICENSE.md).
