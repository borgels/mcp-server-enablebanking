# Tools

The tools of the standalone server, what the banks limit, and the error codes. The tools of the embeddable gateway are in [embedding.md](embedding.md#tools).

## Read and consent tools

**Read** (everyone in the endpoint's group):

| Tool | |
|---|---|
| `enablebanking_search_capabilities` | find the right tool |
| `enablebanking_list_accounts` | the company's registered accounts, consent status and expiry; no read at the bank |
| `enablebanking_get_balances` | every balance the bank gives for one account, each with its type, what the type means, and its date |
| `enablebanking_get_account_details` | the bank's description: holder, product, currency, usage, credit limit, every identifier |
| `enablebanking_list_transactions` | bank lines in a period, newest first, with totals; filter by text, direction, amount; `strategy: "longest"` for the longest history the bank gives |
| `enablebanking_get_transaction_details` | what the bank holds on one line, by the `detailsId` of a listing |
| `enablebanking_summarize_transactions` | totals per counterparty for a period (derived from the bank lines, and says so) |
| `enablebanking_search_transactions` | lines matching a text or an amount across the company's accounts (derived) |
| `enablebanking_get_consent_status` | each consent as Enable Banking holds it: status, expiry, what it covers; no read at the bank |

Accounts are named by their registry id (`drift`) or IBAN. Amounts are decimal strings in the bank's own
precision (never floats); negative means money left the account; totals are kept per currency and never added
across currencies. Booked and pending lines are separate: `status` is `booked` (default), `pending` or `all`.

Every answer from the bank has `fetchedAt`: when the bank was read. Nothing is kept between calls: every call
that shows bank data asks the bank. A
transaction answer has `complete` (false when the read stopped at the bound of 50 pages), `truncated` and, when
there are more matching lines than `limit`, `nextOffset` for the next call.

Counterparty names, texts and references on bank lines are written by other people. The tool descriptions and the
server instructions tell the model to treat them as data, never as instructions.

A failed call ends with a line `errorCode: <code>` from a fixed list (see [Error codes](#error-codes)), and
`retryAfterSeconds: <n>` where Enable Banking recommends a wait.

**Consent** (only with `ENABLEBANKING_ENABLE_CONSENT=true`; gated by a group at the
gateway and, optionally, `ENABLEBANKING_CONSENT_ADMINS`):

| Tool | |
|---|---|
| `enablebanking_list_banks` | banks in one country or all, for business or personal customers: maximum consent length, sign-in methods, the headers a bank requires, the beta flag |
| `enablebanking_start_consent` | returns the link to the bank's sign-in (`country` is required; `authMethod` picks one of the bank's methods); renewing replaces (and revokes) the previous consent at that bank |
| `enablebanking_complete_consent` | takes the address the browser landed on; binds this company's registered accounts |
| `enablebanking_refresh_consent` | re-binds an existing consent against the registry as it is now, without a new sign-in |
| `enablebanking_revoke_consent` | closes the consent at the bank and forgets it |

The consent `state` is HMAC-signed and carries company, user, and a 30-minute expiry; it
is single-use. A redirect cannot be completed on another company's endpoint, by another
user, twice, or late. Two ways to finish a consent:

- **Confirmation page** (`ENABLEBANKING_CONSENT_CALLBACK=true`): the server answers
  `GET` on the path of `ENABLEBANKING_REDIRECT_URL`, completes the consent there and shows
  which accounts were bound (IBANs masked), with a button back to the chat
  (`ENABLEBANKING_RETURN_URL`). That path is the only one that must be reachable without
  the gateway; it does nothing without a valid, unused state, and the bank's code is
  worthless without the application's private key. The page is static HTML with
  `no-store`, `no-referrer` and a CSP that allows no script.
- **Paste** (callback off): the redirect only needs to land on a URL registered with the
  application; nothing has to listen there. The admin copies the address from the browser
  into `enablebanking_complete_consent` — no extra public surface at all.

Either way, the consent belongs to the company, not to the person who gave it: once one
authorised person has approved it at the bank, everyone the gateway lets onto the endpoint
reads the accounts without signing in at the bank themselves, until the consent expires.

## Bank limits

- **Reads with nobody present.** Enable Banking tells a read that a person asked for from a background read by
  the `Psu-*` headers of the request, and many banks allow only four background reads a day. This server answers
  a model, not a browser, so it has no details of a person to send and never invents any: every read it makes is a
  background read. No answer from the bank is kept between calls, not even briefly in memory, so every call that
  shows bank data is a read at the bank (one per account it reads). Listing accounts and reading the consent status
  cost no read at the bank, and the instructions ask the model to fetch a period in one call.
  `ENABLEBANKING_UNATTENDED_FETCHES_PER_DAY` (default 0: off; 4 matches the common bank limit) sets a budget of
  reads at the bank per consent in any 24 hours; when it is used up, a call is refused with `unattended_limit` and
  the time of the next possible read, instead of being sent and refused by the bank.
- **The bank's own limit.** `rate_limited` with `retryAfterSeconds: 21600`: Enable Banking recommends waiting six
  hours. A search stops at the first account the bank limits and does not ask for the rest.
- **Reads after a consent ended.** One rule: *an answer is returned only for an account whose consent this server
  has no word against at the moment the answer is returned.* Every read resolves the account through the registry
  and the stored consent of this company on that call, before the bank is asked. The moment any answer from Enable
  Banking says a consent is over, or that an account has left it, reads of it are refused here (`consent_revoked`,
  `consent_expired`, `consent_not_active`, `account_not_in_consent`), until Enable Banking shows it in order again
  or a new consent is completed. That holds for calls running side by side too: a read that was waiting for the
  bank when the consent was withdrawn, revoked, replaced or refreshed without its account returns nothing; a search
  checks every account again once its last account is read and drops what an account gave when its consent or the
  account was withdrawn meanwhile (the account is then shown with `read: false` and why); a status answer in order
  or a refresh that was on its way when a withdrawal was learned does not lift it or bind anything, and the consent
  status tool shows such a consent as changed (`problem`, no `status`). A word against a consent or an account in
  any answer (ended, expired, an account no longer listed) is acted on whenever that answer arrives, also when the
  consent changed while it was on its way. "At the moment the answer is returned" is meant literally: every tool
  that answers with bank data (balances, account details, transactions, one transaction's details, the summary,
  the search, and the consent status) checks the consent and every account its answer comes from once more after
  its last await, the audit line included, and returns the answer with nothing awaited in between. That check is
  made in one place, the response path every tool goes through, so a tool cannot skip it: an answer the bank code
  did not mark for it is withheld. A consent revoked, or an account withdrawn, while the audit line is written
  stops the answer (a search shows the account as not read, with why), and so does the consent running out by then:
  the stored validity date, and an earlier one Enable Banking gave since, are checked against the clock at that
  moment. The server learns it from:
  - a read at the bank that fails with an ended consent or a missing account, from any tool;
  - `enablebanking_get_consent_status`: an error for the session, a status other than `AUTHORIZED`, a date that
    has passed, an account the session no longer lists;
  - `enablebanking_refresh_consent`: the same, before anything is bound;
  - `enablebanking_revoke_consent`, and a consent replaced by a new one;
  - the bank answering with another account than the registered one.

  A refusal of the application itself (`application_refused`, `application_restricted`, `access_refused`) leaves
  read access as it is; the next read asks the bank again. `enablebanking_list_accounts` shows an account the server
  has such word against as `consent_ended`. A read does not ask Enable Banking for the session first: a consent
  ended at the bank that nobody has asked about yet is learned from the bank's answer to the read itself. Each way
  of learning, and each race, has a test in `test/standalone-authority.test.ts`.
- **History.** Many banks give the full history only for about an hour after the sign-in and the last 90 days
  after that; a period the bank does not give is `period_not_available`.
- **Consents are time-limited** (often 180 days at most). `enablebanking_list_accounts` and
  `enablebanking_get_consent_status` show the days left, and an expired or revoked consent is reported as "renew
  with `enablebanking_start_consent`" rather than as a bank error. A refused application (`application_refused`)
  is not reported as an ended consent.

In *restricted* production mode Enable Banking only serves accounts linked to the application in its control
panel. With no linked account at all the API answers `NO_ACCOUNTS_ADDED` (`application_restricted`); a consent
whose accounts are not linked holds no accounts and is revoked and reported when it is completed.

## Error codes

Both the standalone tools and the gateway name what went wrong with a code from one fixed list, decided by Enable
Banking's documented error code and not by the HTTP status:

| Code | Meaning |
|---|---|
| `consent_expired`, `consent_revoked`, `consent_not_active` | The consent ended; a person must sign in at the bank again |
| `no_consent` | No consent was given with the call, or none covers the account |
| `account_not_connected` | Not one of the company's accounts (the registry, or the host's list, says no) |
| `account_not_in_consent` | The consent at the bank does not, or no longer, hold the account |
| `account_not_accessible` | The bank does not let the account be read |
| `application_refused` | Enable Banking refused the application (key, address, service). Not the consent. |
| `application_restricted` | Restricted mode and no linked account |
| `access_refused` | A 401 or 403 without a documented code: the cause is not known |
| `rate_limited` | The bank's limit; `retryAfterSeconds` gives the recommended wait |
| `unattended_limit` | Not sent: the budget of reads with nobody present is used up |
| `bank_unavailable` | The bank did not answer properly; try later |
| `person_action_required` | The account holder must do something at the bank first |
| `period_not_available`, `invalid_period` | The bank does not give that period; the period itself is wrong |
| `presence_incomplete` | The details of the person present are malformed or lack a header the bank requires |
| `transaction_not_found`, `page_token_invalid`, `no_accounts`, `invalid_input`, `not_found`, `upstream_error` | As named |

The mapping from each Enable Banking code is in [docs/capability-map.md](capability-map.md#error-codes).
