# Glossary

Concepts of the Regionaldatenbank Deutschland and the vocabulary this CLI
exposes. The database runs the GENESIS software: **statistics** are made of
**cubes**, which are sliced into **tables**, described by **variables** and
their **values** — and almost everything here additionally has a **regional
dimension** reaching down to Kreis and Gemeinde level.

## Objects

| Term | GENESIS | Meaning |
|---|---|---|
| **Statistic** (Statistik) | `statistic` | A whole statistical product, keyed by a 5-digit EVAS code (e.g. `12411`, "Fortschreibung des Bevölkerungsstandes"). Contains cubes. |
| **Table** (Tabelle) | `table` | A ready-made 2-D view, keyed like `12411-01-01-4`. The main thing you fetch. |
| **Cube** (Datenquader) | `cube` | The raw multidimensional data behind tables. |
| **Time series** (Zeitreihe) | `timeseries` | A cube reduced to a single value over time. |
| **Variable** (Merkmal) | `variable` | A dimension/attribute (e.g. `KREISE` = Kreise und kreisfreie Städte, `GES` = Geschlecht). |
| **Value** (Ausprägung) | `value` | A concrete value of a variable (e.g. one specific Kreis). |
| **Result** (Ergebnistabelle) | `result` | A table produced by an async job, saved in your user area. |

## Codes & selection

- **EVAS code** — the numeric statistic key. `12` (subject area) → `12411`
  (statistic).
- **Table codes** look like `12411-01-01-4`: EVAS statistic, table number, and a
  trailing digit for the **regionale Tiefe** (regional depth) — e.g. `…-4` =
  Kreise und kreisfreie Städte, `…-5` = Gemeinden. The deeper the table, the
  bigger it is: filter Gemeinde-level tables with `--region-key` or you will hit
  the too-large error (98).
- **`selection`** — a code filter for `catalogue` browsing; supports a `*`
  wildcard, e.g. `12411*` matches all objects whose code starts `12411`.
- **`name`** — the exact object code passed to `metadata`/`data`.
- **`regionalvariable` / `regionalkey`** (CLI: `--region-var` / `--region-key`)
  — **the point of this database.** The regional level to slice by, and the
  region(s) to include, selected by their official key. `*` wildcards work:
  `--region-key "08*"` selects every Kreis in Baden-Württemberg,
  `--region-key 08221` just Stadtkreis Heidelberg. Discover the valid regional
  variables of a table with `regstat metadata table <code>`.
- **`classifyingvariable{n}` / `classifyingkey{n}`** (CLI: `--class-var{n}` /
  `--class-key{n}`) — restrict a `data` request to specific non-regional
  variable values (e.g. Geschlecht).

## Regional keys & levels

- **AGS** (Amtlicher Gemeindeschlüssel) — the official 8-digit municipality key
  `LL R KK GGG`: Land (2), Regierungsbezirk (1), Kreis (2), Gemeinde (3).
  Truncations address the higher levels: `08` = Baden-Württemberg (Land),
  `08221` = Stadtkreis Heidelberg (Kreis level).
- **ARS** (Amtlicher Regionalschlüssel) — the 12-digit variant
  `LL R KK VVVV GGG` that additionally encodes the **Gemeindeverband** (VVVV).
- **Regionale Tiefe** — the depth a table is published at: Deutschland → Land →
  Regierungsbezirk / Statistische Region → Kreise und kreisfreie Städte →
  Gemeindeverbände → Gemeinden. Typical regional variables: `DINSG`
  (Deutschland), `DLAND` (Bundesländer), `REGBEZ` (Regierungsbezirke), `KREISE`
  (Kreise und kreisfreie Städte), `GEMEIN` (Gemeinden) — confirm per table via
  `metadata`, they vary.
- **Kreis / kreisfreie Stadt** — district / district-free city, the NUTS-3
  level; **Gemeinde** — municipality (LAU level); **Gemeindeverband** —
  association of municipalities.
- **NUTS** — the EU regional classification. Roughly: NUTS-1 = Länder, NUTS-2 =
  Regierungsbezirke/Statistische Regionen, NUTS-3 = Kreise; Gemeinden are LAU.
  The database keys by AGS/ARS, not NUTS.

## The response envelope

Every non-`helloworld` response is wrapped:

| Field | Meaning |
|---|---|
| `Ident` | `{ Service, Method }` — which endpoint answered. |
| `Status` | `{ Code, Content, Type }` — the **logical** outcome (see below). |
| `Parameter` | echo of your request (credentials masked as `********`). |
| `Copyright` | the attribution string to cite — see [DATA_LICENSE.md](DATA_LICENSE.md). |
| `List` | catalogue results (a homogeneous array). |
| `Object` | data/metadata payload (opaque; for `data/table`, a CSV string in `Object.Content`). |

`helloworld/whoami` and `helloworld/logincheck` do **not** use this envelope —
and neither do **authentication failures**, which arrive as a bare
`{ Code, Content, Type }` object (see below).
`logincheck` answers HTTP 200 whether or not the credentials are right: its `Status` is a
text — an error text ("Ein Fehler ist aufgetreten …") means they were rejected, and the
CLI exits 1 with the credentials hint — and `Username` names the account (a wrong token
comes back echoed there).

## `Status.Code` values

Most logical outcomes ride on HTTP `200`; auth failures pair the same shape
with 401/404:

| Code | Type | Meaning | This CLI |
|---|---|---|---|
| `0` | Information | success | returns data |
| `22` | Warnung | success, a parameter was auto-corrected | returns data (warning visible in `Status.Content`) |
| `50` | Information | no newer data (for `--stand`) | returns data |
| `104` | Information | no object matched — a filter that excludes everything, or a code that does not exist (`metadata`/`data`) | returns an **empty** result (exit 0); a `data <kind>file` download fails instead (exit 4, no file written) |
| `90` | Fehler | requested object not found | error, **exit 4** |
| `98` | Information | result too large for a direct fetch | error with narrowing guidance, exit 1 |
| `15` | ERROR | not authorized (no/unrecognized credentials; flat body on HTTP 401) | error + credentials hint, exit 1 |
| `2` | ERROR | wrong username/password (flat body on HTTP **404** — not a missing object! — or on HTTP 200) | error + credentials hint, exit 1 |
| any | Fehler / Error | general error | error, exit 1 |
| any other | Information / Warnung | not a documented success code | error, exit 1 (never returned as data) |

The mapping is strict on purpose: a code this CLI doesn't know fails loudly
(exit 1) instead of passing as data with a warning. An HTTP 404 that carries no
GENESIS code — the HTML error page of a wrong path, for instance — counts as
"not found", exit 4.

## Value-status placeholders

In a `data/table` CSV, a cell may be a status symbol instead of a number:
`-` (nothing to report / genuine zero context), `.` (unknown/secret — common at
Gemeinde level due to statistical confidentiality), `...` (not yet available),
`/` (no figure: value not reliable enough), `x` (no meaningful statement
possible), `()` (limited informative value), `p` (provisional), `r` (revised),
`s` (estimated).

## Auth terms

- **Username / password** — the account login for the free registration at
  https://www.regionalstatistik.de/genesis/online (mandatory for API use since
  May 2025). Required together: one without the other is refused before any
  request, by the CLI and the library alike.
- **Account-only endpoints** — `find`, `catalogue`, `metadata` and `data` need
  credentials; without them GENESIS answers 401 + Code `15`, so the CLI and the
  library refuse the call before any request. `hello` (`whoami`) and `logincheck`
  work without credentials (`logincheck` then answers as the guest user `GAST`).
- **API token** — a personal token generated in the GENESIS web UI
  ("Webservice/API" section) where offered. Placed in the `username` request
  field with no password; wins over username/password when both are set.
- **Credential sources** — where the CLI and the MCP server look for the login, in this order, taking
  it whole from the first that gives any of it: the command line, the environment (a variable, or its
  `_FILE` form naming a file), `$CREDENTIALS_DIRECTORY` (systemd), the credentials file (`regstat
  config`), which may hold a **helper** instead of a value: a command that prints it.

See [DEVELOPING.md](DEVELOPING.md) for how credentials are passed on the wire
and why redirects are not followed.

## Log records

**Log record.** Every diagnostic line the CLI writes to stderr: a timestamp, a level
(`ERROR`, `WARN`, `INFO`) and a topic `regstat.<area>`, as text (log4j style) or with
`--log-format jsonl` as one JSON object per line. The areas: `cli` (usage errors,
commander's messages, unexpected errors),
`api` (GENESIS's answers: an error status, the credentials hint, and a malformed answer —
bad JSON, the wrong shape, an empty body, a number JSON cannot carry exactly, an HTML page instead of a file, a login check
that confirms nothing), `http` (the connection, the cleartext warning, and one WARN per retry before it waits), `config` (the
credentials and where they are kept, a deprecated flag included) and `output` (the `-o` file, stdout failures, an answer too deeply nested or
too large to print). A record is always one line; control characters in it are escaped.

**Replaced text.** Bytes of an answer that are not valid in its charset, and half characters
(lone surrogates), are replaced with U+FFFD and reported in one `WARN` record of
`regstat.api` with the count and the request; the run still succeeds.
