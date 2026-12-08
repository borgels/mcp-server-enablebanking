# Security

What the server guarantees about the application's private key and a company's session, and where the responsibility of the host begins. Report vulnerabilities as described in [SECURITY.md](../SECURITY.md).

## Security model

- All callers share one Enable Banking application identity and the consents
  stored for this instance's company. With `ENABLEBANKING_TRUST_FORWARDED_USER=true`
  the forwarded `X-MCP-User` names the caller for the audit log and the consent
  tools; the server does not authenticate users itself.
- `MCP_HTTP_TOKEN` is a single shared secret that authenticates callers of
  the HTTP endpoint; it does not identify individual users. Per-user
  authentication and authorization belong in an identity-aware gateway or
  proxy in front of this server.
- Access to a tool is access to every registered account of the instance's
  company; there is no per-user account filter inside the server.
- The HTTP server does not terminate TLS. Run it on loopback or a private
  network, behind a TLS-terminating proxy when traffic leaves the host.

## Threat model

What the embedded gateway guarantees about the application's private key
and a company's session, and what it does not. It is the yardstick for
every change that touches errors or results.

**Scope.** Guarantees (a), (b) and (c) apply to the embeddable gateway
(`mcp-server-enablebanking/gateway`), the surface a multi-tenant host uses.
The standalone MCP server and its consent page, configured from the
environment for one company, keep best-effort redaction of errors; they are
not held to these guarantees.

**Guaranteed:**

- **(a) The private key never reaches anything persisted or shared:** error
  texts, results, logs or files. It never leaves the instance except as a
  JWT signature to Enable Banking's fixed origin; errors are our own texts,
  and every result is redacted with the key before it leaves the instance.
- **(b) No vendor-controlled free text in errors.** An error carries our own
  fixed text, the HTTP status and an error code from Enable Banking's
  documented list; never a response body, a message or detail, a redirect's
  `Location`, an undocumented session status, or the cause of a network
  failure. Errors never quote a configuration value, the tool name or field
  names.
- **(c) Results go only to the company whose session it is.** The session id
  and the allowed accounts come with each call; nothing about a company is
  kept in process-wide state; an account outside the call's list is refused
  before any request.

**Not guaranteed (residual risk):** Enable Banking or a bank deliberately
echoing a company's session id or the key back in data. Results are redacted
on a best-effort basis: the key whole (as given, its content without armour
and whitespace, and the content as written between the armour), each also
URL- and JSON-escaped, and the session id whole, in strings, object keys and
the string form of numbers and booleans, replaced by `"‹redacted›"` before
anything is serialised. Only whole values are matched in what goes back to
the host: the bank's data is passed on as it came, and a text that only
shares some characters with the key or the session id is ordinary data.
Anything otherwise transformed (cut short, split into pieces, reversed,
hashed) is not recognised. Account ids stay: they are the data the host
needs. The MCP server (one company per instance) applies this to errors.

**What leaves a gateway does not hold the key.** This is checked at the
sink, not inferred from our texts: every output is checked in its final
form, and one that fails the check is replaced by a fixed fallback. A tool
result as a whole (outer fields such as `isError` included) and a consent
helper's answer or error must not hold the whole key content or the whole
session id, wherever it stands: in the output as it is, or with up to three
layers of percent-encoding, JSON and JavaScript escapes and HTML character
references undone (the key content also with line breaks and other
separators taken out). Our own fixed texts, the tool list and construction
errors must not hold 6 characters in a row of the key or the session id
(`GatewayRedactor.forRecords`); pieces are looked for only there, never in
what carries the bank's data or the host's input. The characters are counted
as characters of the key, not as the characters that write them, so a
URL-encoded address (`%2F%2F` is two characters) is not taken for a piece of
a key that holds `//`. A result becomes a fixed
"withheld" error, an audit record or line becomes a fixed one, and a
construction error becomes the fixed refusal. Every error a gateway throws is a fresh error in final form: no `cause`, a `stack` of only `name: message` (no frames, paths or function names), and name, message and stack masked against the secret. The fallbacks are a small,
closed set (`src/fallbacks.ts`), and a key that shares a piece with any of
them, or with the tool list, is refused when the gateway is created.

**Scope.** The host is the embedding router. It is trusted and already holds the key and every credential it passes in. Out of scope: host-supplied code that misbehaves (hooks, a `toJSON` on a hook's result), and echoing back to the host a value the host itself passed in (for example a session id given in a call's credentials). In scope: values the vendor returns, and anything persisted.

**Key admission.** Every key is a secret the vendor issues. A gateway
accepts only printable ASCII (0x21-0x7E) of at least 16 characters, checked
before anything is built from the key. As a cheap first filter it also
refuses a key that shares a piece of 6 characters with a string literal in
`src/` (`src/fixed-corpus.generated.ts`, kept up to date by a test). The
refusal is a fixed text that never repeats the key.

**The session id** is held to the same rule. Each call's session id must be
printable ASCII of at least 16 characters and share no piece with our texts
or a fallback, or the call is refused, as a thrown
`EnableBankingGatewayError` whose text and name are masked. It is not
refused as a result, because the fixed fields of a result (`isError`) could
hold a piece of it. The whole session id is then part of the sink check for
that call: a result that still holds it is withheld. A result whose data
only shares some characters with it is passed on as it came.
`completeSession` refuses a session id that shares a piece with our texts
too.

**Page tokens** are opaque: 32 random bytes that the issuing gateway
instance maps, in memory and for 15 minutes, to where the next page starts.
The token holds no account id, period or Enable Banking continuation key.
