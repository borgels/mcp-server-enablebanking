# mcp-server-enablebanking

An MCP server for company bank accounts through [Enable Banking](https://enablebanking.com/) (PSD2 account information). It lets Claude, or any other MCP-capable assistant, list a company's accounts, read balances, account details and transactions, and summarise and search them, for banks in every country Enable Banking covers.

> This is an independent, unofficial project. It is not developed, endorsed or supported by Enable Banking.

- **Read-only by construction.** The client has no payment or transfer call, and the Enable Banking application is not registered for payment initiation.
- **One company per instance.** Which account belongs to which company is decided by a reviewed registry, never by the bank consent or by a tool argument.
- **Nothing kept.** Every call that shows bank data asks the bank; no answer is stored between calls.

## What you can ask

The answers below are shortened. The company, accounts and numbers are made up.

**"What is the balance on our accounts right now?"**
> Operations account: 412,380.15 DKK (booked, today 09:12). Savings: 1,250,000.00 DKK. EUR account: 18,420.50 EUR.

Uses `enablebanking_list_accounts` and `enablebanking_get_balances`; embedded through the gateway, `account_balances` answers it in one call with the sum per currency.

**"Which payments went out of the operations account last week?"**
> 14 payments for 186,940.00 DKK in total. The largest: Fjord Packaging 62,500.00, Nordic Freight 31,200.00 and rent 28,000.00.

Uses `enablebanking_list_transactions`.

**"Who did we pay the most in November?"**
> Fjord Packaging 148,000.00 DKK (6 payments), Nordic Freight 92,300.00 (11) and Westside Electric 40,150.00 (2).

Uses `enablebanking_summarize_transactions`.

**"Has Harbour Foods paid the 12,500 kroner they owe us?"**
> Yes: 12,500.00 DKK from Harbour Foods ApS arrived on the operations account on 3 December, reference "Invoice 1042".

Uses `enablebanking_search_transactions`.

**"When does our bank consent run out?"**
> The consent at Example Bank is active and runs out in 41 days. I can start the renewal at the bank when you are ready.

Uses `enablebanking_get_consent_status`.

## What it covers

| Area | What the assistant can do |
|---|---|
| Accounts | List the company's registered accounts; account details and every balance the bank gives |
| Transactions | Bank lines in a period, one line's details, totals per counterparty, search across accounts |
| Consent *(opt-in)* | Find a bank, start a consent at the bank's sign-in, complete, refresh or revoke it |

Every tool, the banks' limits and the error codes are in [docs/tools.md](docs/tools.md). What the Enable Banking API offers and what this server does with each part is in [docs/capability-map.md](docs/capability-map.md). Payment initiation is not implemented; [docs/payment-initiation-design.md](docs/payment-initiation-design.md) says why and how it could be added safely. [docs/sandbox-checklist.md](docs/sandbox-checklist.md) lists what remains to be checked against a real application.

## Quick start

Requires Node.js 22 or later, an Enable Banking application (its id and private key), and an account registry that names the company's IBANs (see [`deploy/accounts.example.json`](deploy/accounts.example.json)). Build from source:

```bash
git clone https://github.com/borgels/mcp-server-enablebanking.git
cd mcp-server-enablebanking
npm ci
npm run build
npm run check:accounts -- path/to/accounts.json
# the stdio server is then: node dist/transports/stdio.js
```

Claude Desktop (`claude_desktop_config.json`), or any client that launches stdio servers:

```json
{
  "mcpServers": {
    "enablebanking": {
      "command": "node",
      "args": ["/path/to/mcp-server-enablebanking/dist/transports/stdio.js"],
      "env": {
        "ENABLEBANKING_COMPANY": "<company key in the registry>",
        "ENABLEBANKING_APPLICATION_ID": "<application id>",
        "ENABLEBANKING_PRIVATE_KEY_PATH": "/path/to/enablebanking.pem",
        "ENABLEBANKING_ACCOUNTS_PATH": "/path/to/accounts.json",
        "ENABLEBANKING_DATA_DIR": "/path/to/data",
        "ENABLEBANKING_ENCRYPTION_KEY": "<openssl rand -hex 32>",
        "ENABLEBANKING_ENABLE_CONSENT": "true"
      }
    }
  }
}
```

Then ask the assistant to connect a bank: it starts the consent, you sign in at the bank, and the accounts registered to the company are bound. Every variable is explained in [`.env.example`](.env.example). Running one container per company behind a gateway is described in [docs/configuration.md](docs/configuration.md#deployment).

## Security in short

- One instance serves one company, and only accounts registered to that company are read, checked again on every call. Bank sessions are encrypted at rest with keys per company.
- Every caller with access to the server reads every registered account of its company. Put per-user access control in a gateway in front of the server.
- The private key and the session are never written to errors, logs or results. Balances and transactions are never logged.
- Names, texts and references on bank lines are written by other people; the tool descriptions and server instructions tell the assistant to treat them as data, not as instructions. They contain personal data, which reaches the language model your client uses.

The security model and threat model are in [docs/security.md](docs/security.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Documentation

- [docs/tools.md](docs/tools.md): every tool, consent, the banks' limits and the error codes.
- [docs/configuration.md](docs/configuration.md): who owns an account, identity and audit, deployment and the HTTP transport.
- [docs/security.md](docs/security.md): security model and threat model.
- [docs/embedding.md](docs/embedding.md): running the tools inside your own application (`./gateway`), its tools and consent helpers.
- [docs/development.md](docs/development.md): running the tests and the development server.
- [docs/capability-map.md](docs/capability-map.md), [docs/payment-initiation-design.md](docs/payment-initiation-design.md) and [docs/sandbox-checklist.md](docs/sandbox-checklist.md).
- [CHANGELOG.md](CHANGELOG.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The code is source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2).

In plain words:

- **Allowed:** reading the code, running it, changing it, using it inside your own organisation (also commercially), using it for non-commercial education and research, and contributing changes back.
- **Not allowed:** making it, or something built from it, available to others as a commercial product or service that competes with it, for example a hosted service with the same functionality.
- **Becomes Apache-2.0:** each version is also licensed under the Apache License 2.0 from two years after it is released.
- **Earlier versions:** versions released before 0.5.0 were licensed under Apache-2.0 and remain so.

The terms in [LICENSE](LICENSE) are what apply; this summary does not replace them. See also [NOTICE](NOTICE).
