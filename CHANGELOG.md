# Changelog

## 0.8.0 (2026-12-14)

Gateway: a new tool, `account_balances`, answers "what is on our accounts?" in one call and in a fixed form.

- One balance per connected account (at most 20 rows; a multi-currency account has a row per currency) with the
  account's product name as the host stored it with the consent (never the holder's name, never an account number;
  null when the stored name holds the holder's name, two words written like names or anything like an account number), currency, amount, balance
  type (null when the bank gives none) and the date it refers to (null when the bank gives none), and the sum per currency (`totals`), summed in exact
  hundredths. Of the balances the bank gives, the first type in the order ITAV, XPCD, CLAV, OPAV, ITBD, CLBD, OPBD,
  PRCD, VALU, OTHR, INFO, then any other, FWAV last, is shown: what is available now before what is booked.
- Balances without a stated currency are summed only when there is one; more than one has no total and makes
  `complete` false, as they may be in different currencies.
- An amount a number cannot hold to the hundredth is null, and a currency whose sum is that large has no total;
  either makes `complete` false.
- An answer that the gateway's removal of the call's own values would change (a balance equal to a value of the
  person present, say) is withheld whole, so what leaves always has the fixed form.
- Each account's balances are read once, as `get_balances` reads them, and nothing else at the bank; an unattended
  call takes one read per account from the day's budget. `complete` is false when an account could not be read,
  gave no usable balance, or there were more than 20 rows; after the bank's rate limit the remaining accounts are
  not asked.
- The tool's definition and catalog entry carry `outputSchema` (new optional field on `GatewayToolDefinition` and
  `GatewayToolCatalogEntry`); the answer is `structuredContent` in that form, and the text is the same as JSON.
- The standalone server is unchanged. No existing tool or answer changes.

## 0.7.3 (2026-12-07)

Gateway: redaction of answers removes only whole secrets and their encoded forms from what goes back to the host.

- In a tool result, its data and text, and a consent helper's answer, only the whole key (as given, its content
  without armour and whitespace, the content as written between the armour, and the key as exported when it differs)
  and the whole session id are matched, each also URL- and JSON-escaped and in every reading the gateway already
  makes (decoded, normalised). The bank's data is otherwise passed on as it came: a text that only shares some
  characters with the key or the session id is ordinary data, and a result is withheld only when it still holds a
  whole secret.
- Pieces of 6 characters are looked for only in our own fixed texts, the tool list and construction errors
  (`GatewayRedactor.forRecords`), which hold no text from the host or a bank.
- The sink check also finds the key content written over several lines.
- New `test/gateway-whole-secret.test.ts`; the tests that required pieces removed from answers now state the rule.

## 0.7.2 (2026-11-30)

- CI and publish workflows check out the code with `persist-credentials: false`,
  so the GitHub token is not left in the checkout. No change to the server itself.

## 0.7.1 (2026-11-30)

Gateway: the check that withholds an answer holding a piece of the key no longer stops ordinary answers with a
URL-encoded address, and finds more encoded copies of the key than before.

- A piece of the key is now counted in characters of the key, not in the characters that write them. The check
  looked for every six characters of the key's URL-encoded form too, and in that form "//" is "%2F%2F": six
  characters that say two. A key whose content holds "//" (about one key in three) withheld any answer with a
  URL-encoded address in it, such as the bank's sign-in address with the return address in it
  (`https%3A%2F%2F...`), with "Withheld: the answer held text that matches the key". It also applied to session ids
  and the consent helpers' values.
- An encoded copy is found by reading the answer decoded instead: up to three layers of percent-encoding (any case),
  JSON and JavaScript escapes and HTML character references undone, as redaction already reads text. Six characters
  of the key in a row in any of those readings still withhold the answer. Before, only the key URL-encoded once with
  upper-case hex or escaped for JSON was found; lower-case hex, double encoding, `\/` and HTML character references
  of a piece of the key were not.

## 0.7.0 (2026-11-24)

The whole account information part of Enable Banking's API, for both the standalone server and the embedded
gateway. What the API offers and what is done with each part is in `docs/capability-map.md` (read from the API
description `1.0.0-1c03cf81` on 2026-11-24). Still read-only: there is no payment initiation, and
`docs/payment-initiation-design.md` is a design note only. `docs/sandbox-checklist.md` lists what remains to be
checked against a real application.

Both surfaces:

- New tools: one transaction's details, totals per counterparty for a period, and a search across accounts. The
  last two are derived from the bank lines of the same call and say so (`derived: true`).
- Bank lines carry everything the bank gives: transaction date, counterparty account in any scheme, counterparty
  bank, address and organisation id, each remittance line, reference number and its scheme, the bank transaction
  code in full, merchant category code, exchange rate with the instructed amount, the balance after the line, the
  note, and `detailsId` for the details tool. Personal identifiers and contact details of counterparties are not
  passed on, and a card number is masked. Nothing is filled in that the bank did not give.
- Balances: every documented balance type with its meaning, `code` beside the `type` text, last change and last
  committed transaction. Account details: holder, description, usage, account type, holder role, credit limit,
  every identifier, servicer and address.
- No currency is assumed. A balance or an account whose currency the bank does not state has `currency: null`
  (0.6.x said `DKK`), and a missing amount is empty, not `0`.
- Amounts keep the bank's precision (`0.125` stays `0.125`, `100` stays `100`); 0.6.x rewrote every amount to two
  decimals. Totals are exact and kept per currency.
- `pending` now means the bank's `PDNG`, `HOLD` and `SCHD`. Cancelled, rejected and unspecified lines appear only
  with status `all` (0.6.x counted everything that was not booked as pending).
- A value of a kind the API description does not allow (a number or an object where it says text) is dropped
  rather than shown.
- `strategy: "longest"` on the transaction listing asks for the longest history the bank gives. An end date cannot
  be given with it.
- Every answer from the bank says when the bank was read (`fetchedAt`), and a transaction answer says truthfully
  whether there is more (`hasMore` on the gateway; `complete`, `truncated` and `nextOffset` standalone).
- Fixed error codes, decided by Enable Banking's documented error code and not by the HTTP status: an ended consent
  (`consent_expired`, `consent_revoked`, `consent_not_active`), a refused application (`application_refused`,
  `application_restricted`), an account outside the consent (`account_not_in_consent`) or not the company's
  (`account_not_connected`), the bank's rate limit (`rate_limited`, with the six hours Enable Banking recommends as
  `retryAfterSeconds`), a bank that does not answer (`bank_unavailable`), and more; the list is in the README. A
  401 or 403 that names no documented code is `access_refused`. In 0.6.x the standalone server took any 401 or 403
  as an ended consent.
- The tool descriptions and the server instructions say that names, texts and references on bank lines are written
  by other people and are data, never instructions.

Standalone server:

- New tools `enablebanking_get_transaction_details`, `enablebanking_summarize_transactions`,
  `enablebanking_search_transactions` and `enablebanking_get_consent_status`.
- `enablebanking_list_transactions`: `strategy`, `offset`, and amounts to filter by as exact decimal strings. The
  answer has `fetchedAt`, `offset`, `complete` and `nextOffset`; a read stops at 50 pages and says so.
- `enablebanking_get_balances` and `enablebanking_get_account_details` have `fetchedAt`; the bank's description of
  the account is under `details` (0.6.x: `bank`).
- `enablebanking_list_banks`: `country` and `psuType` are optional (0.6.x: Denmark and business customers), and
  each bank has its group, sign-in methods and the headers it requires.
- `enablebanking_start_consent`: `country` is required (0.6.x: Denmark), and `authMethod` and `extendedHistory` are
  new.
- A failed call ends with `errorCode: <code>` and, where a wait is recommended, `retryAfterSeconds: <n>`.
- `ENABLEBANKING_UNATTENDED_FETCHES_PER_DAY` (default 0: off): a budget of reads at the bank per consent in any 24
  hours. The standalone server has no details of a person to send, so all its reads are background reads.
- The answer cache is gone: no answer from the bank is kept between calls, not even briefly in memory, and every
  call that shows bank data asks the bank. `ENABLEBANKING_CACHE_SECONDS` is no longer read. The bank's limit on
  background reads is met by `ENABLEBANKING_UNATTENDED_FETCHES_PER_DAY`. Before, the consent status tool could
  report a revoked consent while a kept balance was still served.
- Reads stand under a stated rule (README, "Reads after a consent ended"): once any answer from Enable Banking says
  a consent is over or an account has left it (a failed read, the consent status, a refresh), reads of it are
  refused, until it is seen in order again or a new consent is completed. Also for calls side by side: a read that
  was waiting for the bank when the consent was withdrawn, revoked, replaced or refreshed without its account
  returns nothing, and a status answer or a refresh that was under way when a withdrawal was learned does not lift
  it or bind anything. A word against a consent or an account is acted on whenever the answer that says it
  arrives, also when the consent changed while it was on its way. A search checks every account again after its
  last read and drops what an account gave when its consent or the account was withdrawn meanwhile; the consent
  status tool shows a consent that changed while its answer was on its way as changed. `enablebanking_list_accounts`
  has a new account status for it: `consent_ended`. Every answer with bank data is checked once more after the
  tool's last await (the audit line included), with nothing awaited before it is returned, in the one response
  path every tool goes through; an answer not made for that check is withheld. The consent's validity date (stored,
  or an earlier one Enable Banking gave) is checked then too, the consent status tool included.
- `enablebanking_refresh_consent` refuses a consent that is no longer authorised instead of binding to it.
- A search stops at the first account the bank's rate limit refuses.
- The account registry no longer assumes DKK for an account without a currency.
- The package ships `docs/`.

Gateway (`mcp-server-enablebanking/gateway`), every change to the surface:

- Tools: `get_account_details`, `get_transaction_details`, `summarize_transactions` and `search_transactions` are
  new, in that order after the existing ones. `list_transactions` takes `strategy`. Catalog entries have
  `derived` (boolean). The descriptions of the three existing tools are reworded; their names, inputs and
  summaries are unchanged.
- `GatewayCallContext`: `psu` (the details of the person who asked, sent as `Psu-*` headers) and `unattended`.
- `EnableBankingGatewayCredentials`: `accounts` (optional), what the host stored about each account;
  `list_accounts` then answers without a read at the bank.
- `EnableBankingGatewayOptions`: `unattendedFetchesPerDay` (default 4; 0 turns the budget off). The budget applies
  only to calls marked `unattended: true`. The gateway keeps no answer between calls: there is no cache option.
- A malformed `psu` or `unattended` (also `null`, and a value with a line break or another control character) is
  refused with `presence_incomplete`, never read as "nobody is present".
- The values of `psu` are removed from the finished result of the call, so a bank that repeats them does not hand
  them on: `ipAddress` and `geoLocation` always, where they stand whole, however they are encoded or escaped
  (percent-encoding as UTF-8, JSON and JavaScript escapes, every HTML character reference of the HTML5 table, up to
  three layers in any mix), written (NFKC, digits of any script, any Unicode whitespace, separator or zero-width
  character between the numbers) or spelled (a location also with any trailing zeros, a decimal comma, a minus sign
  or dash, matched as whole numbers so that amounts, dates and account numbers are left alone, also as they were
  sent); the other fields best effort, from 8 characters. A location needs decimals in both numbers; a position in
  whole degrees (`55,12`) is refused and never looked for, so the amount `55,12 kr.` stays. HTML references are
  decoded by the `entities` package (7.0.1, pinned, no dependencies of its own), the first runtime dependency
  besides the MCP SDK and zod. The README says exactly what is promised ("Who is present"). The redaction of every
  value the gateway holds (session id, key, authorization code) now reads a text decoded before comparing, so a
  percent-encoding in lower case, a double encoding or an HTML entity no longer hides a value.
- The pause after a bank's rate limit also holds for the next page of a listing (`pageToken`).
- `search_transactions` is refused as a whole when the bank says, for any of its accounts, that the consent is over:
  nothing read under it before is returned. An account that has left the consent is refused alone.
- Calls side by side in one instance: a session ended with `endSession`, a consent Enable Banking says is over and
  an account it says has left the consent, learned by any call, stop the answer of every call under way that
  depends on it, checked after the call's last await (refused with `consent_not_active`). After
  `endSession` the instance reads nothing more under that session. Every request about a session feeds this,
  `sessionStatus` and `completeSession` included, and the validity date Enable Banking gave is checked against the
  clock when the answer is returned. Each call holds a watch on its session, registered before it awaits
  anything; every fact about the session is put on every live watch and never cleared, whatever order the answers
  arrive in, and the final check reads only the call's own watch and the clock. Only the sessions ended here are
  kept beyond a call (`endedSessionsKept`, default 10 000). A host that replaces a session without `endSession`, or
  passes fewer `accountIds`, does not stop calls already under way (README).
- `GatewayToolResult`: `errorCode` on every error result and `retryAfterSeconds` where a wait is recommended. The
  fixed error texts of 0.6.x are unchanged.
- `list_accounts`: adds `source` (`consent`, `bank` or `mixed`), `consent` (status, `validUntil`, `expiresInDays`,
  bank, customer type, `authorizedAt`), `fetchedAt` when the bank was read, and `identification` for an account
  without an IBAN. `consentValidUntil` stays.
- `get_balances`: adds `fetchedAt`; each balance adds `code` and `lastCommittedTransaction`, and the `type` text of
  some balance types is reworded.
- `list_transactions`: adds `hasMore`, `fetchedAt` and `strategy`; `to` is null with `strategy: "longest"`.
- `resolveEnableBankingReadTarget`: a failure has `code`; a target can have `accounts` (the search) and `strategy`.
- `listBanks`: no default country or customer type; `EnableBankingBank` adds `maximumConsentSeconds`, `sandbox`,
  `group`, `logoUrl`, `authMethods` and `requiredPsuHeaders`.
- `startAuthorization`: `country` is required; `authMethod`, `accounts`, `balances`, `transactions` and
  `extendedHistory` are new; the result adds `authorizationId`.
- `completeSession`: adds `outcome` (`connected` or `no_accounts`) and `access`; each account adds `product`,
  `identification`, `cashAccountType` and `usage`.
- `sessionStatus`: adds `bank`, `psuType`, `createdAt`, `authorizedAt`, `closedAt` and `access`.
- `endSession`: returns `{ alreadyEnded }` (0.6.x: nothing) and no longer throws for a session that is already
  expired, closed, revoked or unknown.
- `application()` is new: the application as Enable Banking holds it.
- `EnableBankingGatewayError` has `problem`, the fixed code.
- New exports: `enableBankingProblemCodes`, `enableBankingPsuHeaders` and the types `EnableBankingProblemCode`,
  `EnableBankingPsu`, `EnableBankingKnownAccount`, `EnableBankingAuthMethod`, `EnableBankingAccountSelection`,
  `EndSessionResult` and `EnableBankingApplicationStatus`.
- `enableBankingServiceCatalog` adds the endpoints `accountTransaction` and `getApplication`.

Moving a host from 0.6.1:

1. Four tools are new. A host that keeps its own table per tool (texts, roles, log sentences) must add them before
   it starts, or leave them out of what it offers. All four are `riskLevel: "read"`; three of them have
   `transactionDetails: true`, and `get_account_details` shows the full account number and the holder's name.
2. Pass `country` to `startAuthorization`, and to `listBanks` if only one country should be listed.
3. Say who is present on every call: `psu` with what was observed from the person's own device, or
   `unattended: true` for a schedule. With neither, nothing changes from 0.6.1: no header is sent and no budget is
   kept.
4. Branch on `errorCode` instead of on the HTTP status or the text. `application_refused` and `access_refused` are
   not an ended consent.
5. Store what `completeSession` returns about each account and pass it as `credentials.accounts`, so
   `list_accounts` needs no read at the bank. Handle `outcome: "no_accounts"` as its own result.
6. `endSession` can be called for a session in any state; check `alreadyEnded` only if it matters.
7. Do not assume a currency: `currency` can be null. Do not parse amounts as two-decimal numbers. Do not match on
   the `type` text of a balance; use `code`.

Not in this version: the standalone account registry still describes companies in a Danish shape (an 8-digit
registration number, IBAN only), so accounts without an IBAN are served on the gateway path only.

## 0.6.1 (2026-11-22)

- Gateway: the consent helpers give each account's identification hash (`ConsentAccount.identificationHash`,
  `SessionStatusResult.accounts`), the same for the account in every consent while the uid changes with each session,
  so a host can recognise an account again on renewal. The hash follows Enable Banking's documented shape (base64
  parts joined by a dot); anything else is dropped. The `list_accounts` answer does not carry it.

## 0.6.0 (2026-11-22)

- Gateway: `failure: { httpStatus, requestId? }` on a `callTool` error result
  caused by an HTTP error from Enable Banking or a refused redirect, as in
  mcp-server-template 0.2.1. The request id only as a UUID or hex id (never
  one with the shape of a personal number), checked again after redaction;
  never the body, the error code or message, or the input. Refusals of the
  gateway's own carry none.

## 0.5.0 (2026-11-21)

- License changed from Apache-2.0 to the Functional Source License, Version 1.1,
  ALv2 Future License (FSL-1.1-ALv2). You may read, run, modify and use the code
  internally and contribute changes; offering it as a competing commercial
  product or service is not allowed. Each version becomes Apache-2.0 two years
  after its release. Versions released before 0.5.0 remain under Apache-2.0
  (see `NOTICE`).

## 0.4.1 (2026-11-17)

- A terminating check after sealing: an error a consent helper or a call
  throws is checked against every registered value in its raw form
  (non-ASCII included) and its encoded forms, and replaced by the
  ultimate fallback (`Error`, empty message, stack `Error`) when it
  holds a piece of one; masking can no longer create a piece. A session
  id Enable Banking returns that is not printable ASCII is never masked
  into a text: the call ends in the ultimate fallback.
- `completeSession` registers the session id Enable Banking returns from
  the raw answer (success or error body), before the client's
  normalisation, which can drop it, and before its format is checked.
- `completeSession` registers the session id Enable Banking returns before
  its format is checked; a value that is not printable ASCII is masked in
  the final error without being encoded. The README states the scope: the
  host is trusted; vendor values and anything persisted are in scope.
- Every secret registered during a consent helper's call, the session id
  `completeSession` receives included, is part of the final seal and the
  sink check of any error that leaves the call.
- A key object that cannot be exported, or exports no content, is refused:
  a gateway never runs without a secret to check against. Every error that
  leaves (helper errors and fallbacks, the session refusal) passes the sink
  check as a finished object, name, message, stack, status and code
  included, and is replaced by the sealed fixed fallback when it leaks.
- Consent helpers check the state, code or session id they are given as
  printable ASCII inside their error boundary, before anything encodes it,
  and refuse anything else with a fixed error in final form.
- Errors leave in final form: every error a gateway throws is a fresh
  error with no `cause`, a `stack` of just `name: message` (no frames,
  paths or function names), and name, message and stack masked against the
  secret; the sink check runs on the finished object, its non-enumerable
  fields included.
- Every element of a failure list (`failures`, `failure`, `errors`,
  `error`, `warnings`), at any depth and whatever its fields, becomes
  `{ status?, message }` with our own text; a failure context such as
  `metadata` or `amount` holds through wrappers such as `data`.
- Network, timeout and redirect errors name the method only, not the
  configured address.
- The sink check: every output of a gateway (the tool list, results, the consent helpers' answers and errors,
  construction errors) is checked in its final form, and one that holds a
  piece of 6 characters of the key or of the call's session id is
  replaced by a fixed fallback (`src/fallbacks.ts`): a withheld result or
  error, or the fixed refusal. A session id that fails admission makes
  `callTool` throw a masked `EnableBankingGatewayError`. A key that shares a
  piece with a fallback or with the tool list is refused at creation.
- Key admission: printable ASCII (0x21-0x7E) of at least 16 characters,
  checked before anything is built from the key; the corpus of our own
  string literals stays as a cheap first filter.
- A text in a failure list of a successful answer (`failures`, `errors`,
  `warnings` and the like) is replaced by our own text, like a failure
  object.
- No Enable Banking text in errors (also for the MCP server): an HTTP error
  gives the status, our hint and an error code from Enable Banking's
  documented list; the body's message and detail are not kept, an over-limit
  error body is discarded, and an undocumented code is dropped.
- Gateway: every result is redacted as data before it is serialised, keys
  included, with the instance's key (exact, URL- and JSON-escaped, and any
  6-character piece of its content) and the call's session id. A key given as
  a `KeyObject` is redacted too. The consent helpers' answers are redacted
  with the key.
- Gateway: errors no longer repeat the tool name or unknown field names; a
  session status is named only when documented; consent dates are returned
  as ISO 8601 in UTC (`validUntil`), or null when they are not a date.
- Account names over 200 characters are left out instead of cut.
- Gateway: the redaction marker is `‹redacted›`; failures reported inside a
  successful answer keep only their status; an answer body that cannot be
  read becomes our own text (an error body is dropped); consent-helper errors
  carry a code only from the documented list. The threat model's guarantees
  apply to the gateway; the standalone server keeps best-effort redaction.
- Gateway: page tokens are opaque ids (32 random bytes) that the issuing
  instance maps, in memory and for 15 minutes, to where the next page
  starts; no account id, period or continuation key is in the token. A
  continuation key over 2,048 characters ends the listing as incomplete.
- Transaction dates keep the bank's calendar date as given: a value that
  starts with a valid `YYYY-MM-DD` keeps that date (`2026-11-02T00:30:00+01:00`
  is 2 November); time zones are never converted. Anything else is null.
- Gateway key admission: a key whose content is shorter than 16 characters,
  or shares a 6-character piece with any of this server's own texts
  (`src/fixed-corpus.generated.ts`), is refused with a fixed text that never
  repeats it; the same rule refuses a session id at `completeSession` and in
  each call.
- Gateway: every string leaving it passes the redactor as the last step:
  results and refusals, construction errors, and the consent helpers'
  answers and errors.
- Failures reported inside a successful answer: a `status` of 400 or more,
  an `error` field, or a message in `failures`, `errors`, `metadata`,
  `amount` and the like keep only their status and our own text.
- Gateway: numbers and booleans whose string form matches are replaced by
  the string `"‹redacted›"`; a result is redacted first and copied as JSON
  afterwards. The README has a threat model: what is guaranteed and the
  residual risk.
- Configuration errors no longer quote the rejected value.

## 0.4.0 (2026-11-17)

Embedding surface `mcp-server-enablebanking/gateway`, so one host process can
serve many companies. The standalone stdio/HTTP server is unchanged.

- `createEnableBankingGateway({ applicationId, privateKey, apiBaseUrl?, timeoutMs?, maxResponseBytes?, fetchImpl? })`
  holds the application's credentials; nothing is read from the environment.
- `callTool(name, input, { caller?, requestId?, credentials: { sessionId, accountIds } })`.
  `accountIds` is the company's account allowlist and replaces the registry on
  this path: an account outside it is refused before any request, and the
  session at Enable Banking must still be authorised and contain it. Missing
  or empty credentials are refused with no fallback.
- Tools `list_accounts`, `get_balances` (balances only) and
  `list_transactions` (at most 366 days per period, default the last 30 days
  including today; at most 1,000 rows per call, paged with a token signed by
  the gateway instance and bound to account, period and status). Read-only: no
  payment surface.
- `enableBankingToolCatalog` (frozen; `upstream`, `broad`, `defaultRead`,
  `summary`, `exposure`, `transactionDetails`), `enableBankingServiceCatalog`
  and `resolveEnableBankingReadTarget`.
- Consent helpers on the instance (not tools): `listBanks`,
  `startAuthorization` (checks `valid_until` against the bank's maximum),
  `completeSession`, `sessionStatus`, `endSession`.
- A redactor per gateway and per call; fixed upstream targets, time limits,
  bounded response bodies, no redirects.
- `package.json` gains an `exports` map (`.`, `./gateway` and
  `./package.json`) and the build emits type declarations.

Upgrade notes: with the `exports` map, deep imports such as
`mcp-server-enablebanking/dist/server.js` no longer resolve through the
package name; import `mcp-server-enablebanking` (the stdio entry),
`mcp-server-enablebanking/gateway` or `mcp-server-enablebanking/package.json`.
The `bin` command and the container image are unchanged.

## 0.3.0 (2026-11-16)

HTTP transport hardening, upstream client hardening and dependency updates.

- The HTTP transport refuses to start on a non-loopback bind address, or with
  `MCP_ALLOW_ANY_ORIGIN=true`, unless `MCP_HTTP_TOKEN` is set.
  `MCP_HTTP_ALLOW_UNAUTHENTICATED=true` overrides this explicitly.
- `MCP_HTTP_TOKEN` must be at least 32 printable ASCII characters.
- `PORT`, `MCP_MAX_BODY_BYTES`, `ENABLEBANKING_TIMEOUT_MS`,
  `ENABLEBANKING_CACHE_SECONDS` and boolean flags are validated at startup; invalid values stop the server instead of silently
  disabling a limit.
- Failed authentication is throttled per client address (HTTP 429 with
  `Retry-After`); valid tokens are never throttled. New variables
  `MCP_AUTH_FAILURE_LIMIT` (default 20, `0` disables) and
  `MCP_AUTH_FAILURE_WINDOW_MS` (default 60000).
- `Host` header check on loopback binds; new variable `MCP_ALLOWED_HOSTS`.
- HTTP 401 carries `WWW-Authenticate: Bearer`; invalid JSON gets HTTP 400
  (JSON-RPC parse error) instead of 500; oversized bodies get 413 before
  being read.
- `/healthz` keeps its payload and also answers `HEAD`; graceful shutdown on
  SIGTERM/SIGINT.
- The forwarded-user check is unchanged: `ENABLEBANKING_TRUST_FORWARDED_USER=true`
  still requires `MCP_HTTP_TOKEN`, and `MCP_HTTP_ALLOW_UNAUTHENTICATED` does not
  override it. The consent callback and `/healthz` stay unauthenticated.
- Non-integer `ENABLEBANKING_TIMEOUT_MS`/`ENABLEBANKING_CACHE_SECONDS` stop
  startup instead of silently falling back to the default; out-of-range
  integers are still clamped.
- Requests to Enable Banking use `redirect: 'manual'`: a redirect is reported as
  an error and the signed JWT and request body (e.g. the authorization code)
  are never re-sent to another location.
- Error bodies are read up to 64 KB; upstream text in errors is redacted
  before it is shortened.
- Rejected requests are logged without their query string.
- Images are published only after CI passes, from `main` and `v*` tags, with
  SBOM and provenance attestations.
- A test keeps the reported server version in sync with package.json.
- Dependency updates (`@modelcontextprotocol/sdk` 1.32, `zod` 4.6) and
  overrides for patched transitive packages.

Upgrade notes: deployments that bind to `0.0.0.0` must set `MCP_HTTP_TOKEN`
(32+ characters) or the server exits at startup. Check that numeric variables
hold plain integers. A server bound to a loopback address behind a reverse
proxy that forwards the public `Host` header now answers 403 on `/mcp` until
that host name is listed in `MCP_ALLOWED_HOSTS`.

## 0.2.0

- Confirmation page for consents (`ENABLEBANKING_CONSENT_CALLBACK`): the bank's redirect
  completes the consent on the server and shows the accounts bound, so nothing has to be
  copied back into the chat. Attributed to the user named in the signed state; audited as
  `consent_callback`. `ENABLEBANKING_RETURN_URL` sets the page's back button.
- A forged or foreign consent state is reported as a consent error instead of a server error.

## 0.1.0

First version.

- Read-only AIS over Enable Banking: accounts, balances, account details,
  transactions (all pages, signed decimal amounts, exact totals, filters).
- One company per instance (`ENABLEBANKING_COMPANY`); a reviewed account
  registry decides which IBAN belongs to which company, checked at consent
  time and again on every call.
- Consent management behind `ENABLEBANKING_ENABLE_CONSENT`: MitID link,
  completion from the pasted redirect address with an HMAC-signed,
  single-use, company- and user-bound state; re-bind and revoke.
- Sessions encrypted at rest with per-company keys; audit log per tool call.
- Streamable HTTP transport, Dockerfile and GHCR publish.
