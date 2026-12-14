# Embedding (`mcp-server-enablebanking/gateway`)

For a host that serves many companies from one process and does its own
per-user authorization and logging. The standalone server is unchanged;
the registry, the session store and the consent tools are not used on this
path. Instead the host keeps each company's consent and passes it with every
call.

```ts
import {
  createEnableBankingGateway,
  enableBankingToolCatalog,
  enableBankingServiceCatalog,
  resolveEnableBankingReadTarget,
} from 'mcp-server-enablebanking/gateway';

const gateway = createEnableBankingGateway({
  applicationId: '<application id>', // the JWT kid
  privateKey: pemText,                // or a KeyObject
  // apiBaseUrl, timeoutMs (default 30 s), maxResponseBytes (default 4 MB), fetchImpl
  // unattendedFetchesPerDay (default 4), endedSessionsKept (default 10 000)
});

const result = await gateway.callTool('get_balances', { account: accountId }, {
  caller: 'someone',
  requestId: 'r-1',
  // This company's consent, as stored by the host. `accounts` is optional: what the host stored about each
  // account when the consent was completed, so listing them needs no read at the bank.
  credentials: { sessionId, accountIds, accounts },
  // Who is present: the details of the person who asked (sent as Psu-* headers), or `unattended: true`.
  psu: { ipAddress, userAgent },
});

if (result.isError) {
  result.errorCode;         // one of enableBankingProblemCodes
  result.retryAfterSeconds; // only where Enable Banking recommends a wait
}
```

- **Nothing from the environment.** The application id and key are given at
  creation; no `ENABLEBANKING_*` variable is read. A call without
  `credentials`, or with a blank session id or an empty `accountIds`, is
  refused before any request; there is no fallback.
- **The account allowlist.** `accountIds` are the Enable Banking account uids
  the company consented to and the host stored. They take the place of the
  registry: an `account` argument must equal one of them exactly (no case
  folding, trimming or decoding), and anything else is refused before any
  request. Each call also reads the session at Enable Banking and refuses an
  account the session no longer contains, a session that is not `AUTHORIZED`,
  and a consent past its `valid_until`.
- **Read-only.** There is no payment initiation anywhere in this surface: no
  tool, no client method, no endpoint in the catalog.
- **Who is present.** Enable Banking treats a read as asked for by a person
  when the request carries `Psu-*` headers, and as a background read when it
  carries none; banks limit background reads (often four a day). The host
  says which it is, per call:
  - `psu: { ipAddress?, userAgent?, referer?, accept?, acceptCharset?, acceptEncoding?, acceptLanguage?, geoLocation? }`
    with at least one field: a person asked. The fields are sent as the
    matching headers (`enableBankingPsuHeaders` maps them) on reads at the
    bank, never on session calls. Send only what the host observed from that
    person's own device for that request; the gateway invents nothing. A
    bank's `requiredPsuHeaders` (`listBanks()`) must all be present, or the
    API answers `PSU_HEADER_NOT_PROVIDED` (`presence_incomplete`).
  - `unattended: true`: nobody is present (a schedule, a background job). No
    header is sent, and each account the call reads at the bank counts against
    `unattendedFetchesPerDay` (default 4, 0 turns the budget off) per consent
    in any 24 hours. When the budget is used up the call is refused with
    `unattended_limit` and the time of the next possible read, before any
    request. After a `rate_limited` answer from the bank, unattended reads of
    that consent pause for six hours; also when the limit shows up inside an
    answer, as when a search could read one account and not the next (the
    remaining accounts are then not asked). The pause holds for every
    unattended call that would reach the bank, the next page of a listing
    (`pageToken`) included, although a next page takes nothing from the
    budget. The budget lives in the memory of the gateway instance.
  - Neither: no header and no budget, as before 0.7.0.
  - Both, or a malformed statement: refused with `presence_incomplete`
    before any request, never turned into a background read. Malformed is
    anything but a plain object with at least one known field, each a string
    of 1 to 512 printable ASCII characters: `null`, an empty object, an
    unknown field, a value that is not a string, and any value holding a line
    break, a tab, a NUL or another control character, or anything outside
    ASCII. Each value is checked exactly as given, before anything is
    trimmed, so no value can add or change a header. `ipAddress` must be an
    IPv4 or IPv6 address of at least 7 characters, `geoLocation`
    "latitude,longitude". Only a field that is not there (or is
    `undefined`) means "not said"; `unattended` must be a boolean.
  - The person's details are sent to the bank and removed from what the
    call returns, so a bank that repeats what it was sent does not hand a
    person's address or location on to a model. The removal is done last,
    on the finished result and on every error text, after the gateway's own
    joining and spacing of the bank's texts. What it promises, and no more:
    - `ipAddress` and `geoLocation`: always removed, from every text and
      every key of the result, wherever the value stands whole: not inside a
      longer number or word (`155.0,12.0` and `55.0,12.01` do not hold the
      location `55.0,12.0`, `192.0.2.105` does not hold `192.0.2.10`). A text
      is searched as it is and as it reads with up to three layers of
      encoding undone, each layer any mix of: percent-encoding as UTF-8
      (upper- or lower-case hex, so `%2C` and `%C2%A0` alike, `+` for a
      space, and `%uXXXX`); JSON and JavaScript escapes (`\uXXXX`, `\u{X}`,
      `\xXX`, legacy octal such as `\040`, `\t`, `\n`, `\r`, `\f`, `\v`,
      `\b`, `\"`, `\/`, `\\`); and HTML character references: every numeric
      one, decimal or hex, with or without the semicolon, and every named
      one of the HTML5 table (`&emsp;`, `&ThinSpace;`, `&nbsp` without its
      semicolon, `&comma;` and the rest), decoded as a browser decodes text
      by the `entities` package. Each of those readings is also read
      normalised: NFKC (fullwidth and other compatibility characters become
      what they stand for), digits of any script as ASCII digits, any dash
      as a minus, and `·`, `٫`, `。`, `،`, `、`, `‚` and `؛` as a point, comma or
      semicolon; and without the characters that are not seen (format
      characters such as zero-width ones, the soft hyphen and direction
      marks, and combining marks). Any Unicode whitespace or separator
      (`\s`, `\p{Z}`), U+0085, U+180E, the zero-width characters
      U+200B–U+200D, U+2060 and U+FEFF, and the characters drawn blank
      (U+115F, U+1160, U+3164, U+FFA0, U+2800) separate as a space does.
      Also in another spelling that says
      the same: an IPv6 address in upper case, written out in full or
      shortened differently, an IPv4 address as an IPv4-mapped IPv6 address.
      A location also as any two numbers equal to its latitude and longitude:
      with any number of trailing zeros, with a decimal point or a decimal
      comma, a minus written as `-`, the minus sign `−` or another dash, and
      with a comma, a semicolon or separators between them. Numbers are
      matched whole, so a coordinate inside a longer number, an amount
      (`1.055,12 kr.`, `1055,12 DKK`), a date or an account number is left
      as it is; two whole numbers (`55 12`, `55,12`) are never taken as a
      location. The location as it was sent is found the same way, with the
      same whole-number boundaries, not by a separate plain-text match. A
      location is "latitude,longitude" with a decimal point and at least one
      decimal in both numbers (`55.6761,12.5683`); a position in whole
      degrees such as `55,12` is refused with `presence_incomplete`, and the
      redactor does not take it either: it says no more than an area of
      about 100 km and is written exactly as a Danish amount, so `55,12 kr.`
      in a bank line stays as it is. Not removed: a location rounded, with
      its numbers in the other order, in degrees and minutes, with letters
      or other signs (`/`, `|`) between its numbers, or split over several
      fields.
    - The other fields (`userAgent`, `referer` and the `accept` fields):
      best effort. A value of 8 characters or more is removed where it
      stands whole, in the same encodings and with any whitespace between
      its words. A shorter value is left in: a browser name of a few
      letters or a two-letter language would blank the same word in the
      bank's own lines.
    - Not removed, for any field: a value the bank has changed (cut short,
      rounded, in other letter case, re-ordered, hashed, translated, or in
      an encoding not listed above) or cut up over several fields that the
      result shows apart.
    - It is a guard against an echo, not anonymity: what a bank writes
      about a payment can identify a person in other ways, and that text
      is the answer.
- **Listing accounts without a read at the bank.** With
  `credentials.accounts` (`{ id, name?, maskedIban?, currency?, product?, identification? }`
  per account, as `completeSession` returned them), `list_accounts` answers
  from that and the session, and says `source: "consent"`. Accounts the host
  stored nothing about are read at the bank (`source: "mixed"` or `"bank"`).
  Entries for ids outside `accountIds` are ignored.
- **No answer is kept between calls.** What a call returns is read under
  that call's own authority: the session as Enable Banking holds it at that
  moment, the `accountIds` given with the call, and who is present. There is
  no answer cache, so nothing read earlier can be returned after a consent
  ended, after an account left the session, after the host took an account
  off the list, or to a caller with other accounts. The state the gateway
  instance holds between calls is the page tokens (15 minutes; where to
  continue a listing, never bank data; the consent and the account are
  checked again on every page), the budget of unattended reads, and the
  sessions ended through `endSession` (session ids only; see "Answers after a
  withdrawal"). While a call runs, it also has a watch on its session
  (account ids and a validity date, never bank data), removed when it ends.
- **Fixed error codes.** An error result has `errorCode`, one of
  `enableBankingProblemCodes` (see [Error codes](tools.md#error-codes)), and
  `retryAfterSeconds` where a wait is recommended. Errors thrown by the
  consent helpers have the same code as `problem`. The code is decided by
  Enable Banking's documented error code: a 401 or 403 that names
  `ACCESS_DENIED` or `UNAUTHORIZED_ACCESS` is `application_refused`, and one
  that names nothing is `access_refused`; neither is an ended consent.
- **Fixed targets.** Every request is one of the endpoints in
  `enableBankingServiceCatalog`, on the one origin given at creation (https).
  Identifiers placed in a path must be letters, digits and dashes. Redirects
  are not followed, every request has a time limit, and response bodies are
  read up to `maxResponseBytes`.
- **No Enable Banking text in errors.** An HTTP error gives the status, our
  own hint and, when Enable Banking names one, an error code from its
  documented list; never the body's message or detail (an over-limit body is
  discarded). Redirect errors do not quote the `Location`, network errors do
  not repeat their cause, a session status is named only when it is a
  documented one, and errors about the options, the environment or the
  input do not quote the rejected value, tool name or field names.
- **Failures.** An error result from `callTool` caused by an HTTP error from
  Enable Banking (or a refused redirect) carries
  `failure: { httpStatus, requestId? }`, in the shape of mcp-server-template:
  the status, and Enable Banking's request id only when a response header
  gives one as a UUID or hex id, checked again after redaction. Never the
  body, the error code or message, or the input. A refusal of ours has none.
- **Redaction.** Each gateway owns a redactor holding its private key; each
  call forks it and adds the call's session id (the consent helpers add the
  code). Every result is redacted as data, before it is serialised, object
  keys included: the key whole in each of its forms, URL- and JSON-escaped;
  the session id whole. Only whole values: the bank's data is otherwise
  passed on as it came. Account ids stay.
  The consent helpers' answers are redacted with the key alone (they carry the
  session id on purpose). Error messages are also redacted for UUID-shaped
  identifiers, JWTs and PEM blocks, and only then shortened. Nothing is added
  to process-wide state. `test/gateway-leaks.test.ts` proves this through
  every channel.

## Tools

| Tool | Returns | Exposes | Transaction details |
|---|---|---|---|
| `list_accounts` | The connected accounts: id, name, masked account number, currency, product; the consent's status, expiry, bank and customer type | `accounts` | no |
| `get_balances` | Every balance the bank gives for one account: type code and meaning, amount, currency, reference date, last change | `balances` | no |
| `get_account_details` | The bank's description of one account: holder, product, currency, usage, credit limit, every identifier in full, servicer | `balances` | no |
| `list_transactions` | Bank lines of one account in at most 366 days (default the last 30 including today, booked only), or with `strategy: "longest"` as far back as the bank gives; at most 1,000 lines per call, with `hasMore` and `nextPageToken` | `transactions` | yes |
| `get_transaction_details` | What the bank holds on one line, by its `detailsId` | `transactions` | yes |
| `summarize_transactions` | Totals per currency and per counterparty for a period (derived) | `transactions` | yes |
| `search_transactions` | Lines matching a text or an amount across up to 10 connected accounts, with each account's outcome (derived) | `transactions` | yes |
| `account_balances` | One balance per connected account (at most 20 rows; a row per currency on a multi-currency account) and the sum per currency, in a fixed form (`outputSchema`) (derived) | `balances` | no |

- A line has, where the bank gives them: amount (signed decimal string in the bank's precision), currency,
  direction, status, booking, value and transaction dates, counterparty name, account, bank, address and
  organisation id, remittance lines, reference number, bank transaction code, merchant category code, exchange
  rate with the instructed amount, the balance after the line, and a note. Nothing is filled in that the bank did
  not give; personal identifiers and contact details of counterparties are not passed on; a card number is masked.
- `status` is `booked` (default), `pending` (the bank's `PDNG`, `HOLD` and `SCHD`) or `all`.
- `hasMore: true` means the bank has more lines than the call returned; `nextPageToken` continues (an opaque id
  kept by the gateway instance for 15 minutes, bound to consent, account, period, status and strategy).
  `summarize_transactions` and `search_transactions` have `complete: false` when their bounds (5,000 lines; 2,500
  lines per account) stopped the read, and the search also when an account could not be read: the account is listed
  with `read: false` and its `problem`. When the bank says for any account of a search that the consent is over
  (`consent_revoked`, `consent_expired`, `consent_not_active`), the whole search is refused with that code: the
  accounts read before it were read under the same consent, and nothing of them is returned. An account that has
  left the consent (`account_not_in_consent`) is refused alone. A listing over several pages, a summary and
  `list_accounts` fail as a whole when any read they make fails.
- The derived tools are pure functions of the bank lines of the same call and say `derived: true`.
- `account_balances` is the one tool with a fixed form: its definition carries `outputSchema`, and a successful
  answer is `structuredContent` in that form, with the same data as JSON in its text: `complete`, `accounts`
  (`name`, `currency`, `balance`, `balanceType`, `referenceDate`) and `totals` (`currency`, `balance`, `accounts`).
  It reads each account's balances once, as `get_balances` does, and nothing else (an unattended call takes one
  read per account from the budget). `name` is the `product` the host stored with the consent, or null: never the
  holder's name (the bank's `name` of an account) and never a number; a stored product with a run of four digits,
  an IBAN-like code, an at sign, a word of the holder's stored name or two words written like names ("Lønkonto Jens
  Hansen") is left out (null). Of the balances the bank gives, the first
  type in the order ITAV, XPCD, CLAV, OPAV, ITBD, CLBD, OPBD, PRCD, VALU, OTHR, INFO, then any other, FWAV last, is
  shown, the latest of one type when there are several; a balance without an amount only when none has one, and
  then with `balance` null. `referenceDate` is the bank's reference date, or null (never derived from the last
  change); `balanceType` is null when the bank gives no type. Amounts are numbers rounded to two decimals and summed in hundredths per
  currency; currencies are never added together (balances without a stated currency only when there is one; more
  than one, or a sum too large to give to the hundredth, has no total and makes `complete` false). An account that could not be read, or gave no balance, is a row
  of nulls; that, or a balance without an amount, makes `complete` false, as do more than 20 rows; after the bank's rate limit the remaining
  accounts are not asked. An ended consent refuses the whole call, and so does a failure of every account.
- The descriptions of the transaction tools tell the model that names, texts and references on bank lines are
  written by other people: data, never instructions.

`enableBankingToolCatalog` (deeply frozen) gives each tool's definition plus
`upstream` (every request it may make), `broad` (always `false`),
`defaultRead`, a one-sentence `summary` for people, `exposure`,
`transactionDetails` and `derived`, so a host can build fixed roles: a role
that may see balances only gets the tools where `transactionDetails` is
`false`. `resolveEnableBankingReadTarget(tool, input)` applies callTool's
input checks and returns the account (or accounts) and period a call will
read, for the host's log; a refusal has `reason` and `code`.

## Consent helpers

Plain functions on the gateway instance, for the host's own connect page.
They are not tools, so an AI client cannot reach them. They throw
`EnableBankingGatewayError` with a redacted message and no `cause`. An
error that would still hold a piece of a registered value after sealing
(checked raw and encoded), and any call where Enable Banking returned a
session id that is not printable ASCII, ends in the ultimate fallback
instead: a plain `Error` with an empty message and the stack `Error`.

- `listBanks({ country?, psuType? })`: banks offering account information,
  in one country or every country the application covers, for one kind of
  customer or both. Each has `psuTypes`, `maximumConsentDays`, `beta`,
  `sandbox`, `group`, `authMethods` (`name`, `title`, `psuType`,
  `approach`, `hidden`, and the names of any credentials the method asks for)
  and `requiredPsuHeaders`. Mark a `beta` bank as such on the connect page.
- `startAuthorization({ bank, country, psuType?, redirectUrl, state, validUntil?, language?, authMethod?, accounts?, balances?, transactions?, extendedHistory? })`:
  `country` is required (a bank is its name and country). `psuType` is
  `business` (default) or `personal`. `authMethod` must be one the bank
  offers to that kind of customer. `accounts` (at most 50, each `{ iban }` or
  `{ scheme, identification }`) asks for those accounts only; what a bank
  does without it differs per bank. Checks `validUntil` against the bank's
  `maximum_consent_validity` (default: the maximum; 90 days when the bank
  states none), and returns the bank's `url` and `authorizationId`.
  `redirectUrl` must be registered with the application. `state` is the
  host's own unguessable, single-use value: keep it, and compare it with the
  `state` on the redirect before completing. The bank's sign-in credentials
  are never carried: there is no field for them.
- `completeSession({ code })`: exchanges the code from the redirect for
  `{ sessionId, outcome, validUntil, bank, psuType, access, accounts: [{ id, name, maskedIban, currency, identificationHash, product, identification, cashAccountType, usage }] }`.
  `outcome` is `connected`, or `no_accounts` when the consent was given but
  holds no account that can be read (in restricted mode: none of the chosen
  accounts is linked to the application). Treat `no_accounts` as its own
  result on the connect page: nothing is connected, and the session should be
  ended. Store `sessionId`, the ids of the accounts the company chose, and
  what was returned about each as `credentials.accounts`. The ids change
  with every new session; `identificationHash` (Enable Banking's, or null)
  stays the same for the account, so use it to recognise an account again
  when a consent is renewed.
- `sessionStatus({ sessionId })`: `status`, `validUntil`, account ids,
  `accounts: [{ id, identificationHash }]`, `bank`, `psuType`, `createdAt`,
  `authorizedAt`, `closedAt` and `access`, for renewal reminders. Not a read
  at the bank.
- `endSession({ sessionId })`: closes the session and ends the consent at the
  bank (`DELETE /sessions/{session_id}`). Returns `{ alreadyEnded }`: true
  when Enable Banking says the session was already expired, closed, revoked
  or unknown, so removing an account, renewing a consent and closing a
  company can all call it without special cases. Any other failure throws:
  the session may still be open. From the moment it is called, the gateway
  instance returns nothing more read under the session, also not the answer
  of a call that was already under way (refused with `consent_not_active`);
  see "Answers after a withdrawal".
- `application()`: `{ environment, active, countries, services, redirectUrls }`
  as Enable Banking holds the application, for a health check. The API has no
  field that says "restricted mode"; see
  [docs/capability-map.md](capability-map.md#application-restricted-production-mode).

### Answers after a withdrawal

Every call asks Enable Banking for the session first, so what the host passes
and what the bank holds now decide the call. Calls also run side by side in
one gateway instance, so each call carries a watch on its session:

- The watch is made and registered on the session at the call's start,
  before anything is awaited, with the accounts the call depends on (the
  account it names, or every account of the call for `list_accounts` and a
  search over all accounts). It lives exactly as long as the call and is
  never dropped for room.
- Every fact the instance learns about a session, from any request about it
  (the check at the start of every call, every read of an account,
  `sessionStatus`, `completeSession`, `endSession`), is put on every live
  watch on that session as it arrives: a status other than `AUTHORIZED` (an
  unknown one included), a validity date that has passed, or a request
  failing with an ended consent refuses the call; a status that does not
  list an account the call depends on, or a read of it failing with
  `ACCOUNT_DOES_NOT_EXIST`, marks the account missing; every validity date
  is kept if it is the earliest so far.
- Nothing on a watch is cleared: a status that arrives later, even one
  asked earlier, never lifts what the watch already holds, so the order in
  which answers arrive does not matter.
- After the call's last await, with nothing awaited before it returns, its
  answer is checked against its own watch and the clock at that moment,
  and nothing else. When the watch says so, or its earliest validity date
  has passed, the call is refused with `consent_not_active` ("Refused: the
  bank consent was ended, or an account left it, while this call was being
  answered; ...") and no data. What a call's own check found missing about
  an account it then does not read does not count against it.

A call that starts later asks Enable Banking itself. The one thing kept
beyond a call is the list of sessions ended through `endSession`, so that a
call starting while a session is being ended is refused even if its own
check reached Enable Banking first. At most `endedSessionsKept` (default
10 000) are kept, the oldest dropped first, and never one whose `endSession`
is still under way. Only session ids, account ids and validity dates are
kept, never bank data.

What the gateway cannot know, the host must say: a host that stores new
credentials for a company (a new session) without calling `endSession` on the
old one, or that passes fewer `accountIds` than before, does not by that alone
stop calls already under way with the earlier credentials. They finish under
what they were given, as long as Enable Banking still holds the old session
and its accounts. Call `endSession` on a session that should no longer be
read; a smaller `accountIds` limits the calls made with it, and only those.

Enable Banking API reference: <https://enablebanking.com/docs/api/reference/>.
