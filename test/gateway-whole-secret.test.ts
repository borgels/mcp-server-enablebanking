// What goes back to the host is matched against whole secrets only (docs/security.md, "Threat model"). The bank's data is passed
// on as it came: a text that only shares some characters with the key or the session id is ordinary data, so nothing
// in it is replaced and nothing is withheld, and the answer is the same whatever the key of the instance or the
// session id of the call. The whole key and the whole session id, in each of their forms, are still removed, and our
// own fixed texts are still checked against every piece of them (GatewayRedactor.forRecords). Generated keys only.
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createEnableBankingGateway, type GatewayCallContext } from '../src/gateway.js';
import { FRAGMENT_LENGTH, GatewayRedactor } from '../src/gateway/redact.js';

const ORIGIN = 'https://eb.test';
const NOW = Date.parse('2026-11-30T10:00:00Z');
const ACCOUNT = 'c1c1c1c1-0000-4000-8000-00000000c001';
const SESSION = '55555555-eeee-4eee-8eee-555555555555';
const OTHER_SESSION = '66666666-ffff-4fff-8fff-666666666666';
const MARKER = '‹redacted›';

const contentOf = (pem: string) => pem.replace(/-----(BEGIN|END) [A-Z ]*-----/g, '').replace(/\s+/g, '');

/** A generated RSA key that a gateway admits. */
function admittedKey(): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    try {
      createEnableBankingGateway({ applicationId: 'app-0000-test', privateKey: pem, apiBaseUrl: ORIGIN, fetchImpl: fetch });
      return pem;
    } catch {
      // Refused (shares text with our own texts): try another.
    }
  }
  throw new Error('no admitted key in 50 attempts');
}

const PEM = admittedKey();
const OTHER_PEM = admittedKey();
const CONTENT = contentOf(PEM);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A gateway whose bank answers every read with the given balance name, transaction lines and account name. */
function gatewayFor(pem: string, text: { name: string; lines: string[]; extra?: Record<string, unknown> }) {
  const fetchImpl = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname.startsWith('/sessions/')) {
      return json({ status: 'AUTHORIZED', accounts: [ACCOUNT], access: { valid_until: '2027-05-01T00:00:00Z' } });
    }
    if (url.pathname.endsWith('/balances')) {
      return json({ balances: [{ balance_type: 'CLBD', name: text.name, balance_amount: { currency: 'DKK', amount: '12.00' } }] });
    }
    if (url.pathname.endsWith('/details')) return json({ uid: ACCOUNT, name: text.name, currency: 'DKK', product: 'Erhvervskonto' });
    if (url.pathname.endsWith('/transactions')) {
      return json({
        transactions: [
          {
            entry_reference: 'ref-0001',
            transaction_amount: { currency: 'DKK', amount: '100.00' },
            credit_debit_indicator: 'CRDT',
            status: 'BOOK',
            booking_date: '2026-11-20',
            remittance_information: text.lines,
            ...text.extra,
          },
        ],
        continuation_key: null,
      });
    }
    return json({}, 404);
  });
  return createEnableBankingGateway({ applicationId: 'app-0000-test', privateKey: pem, apiBaseUrl: ORIGIN, fetchImpl, now: () => NOW });
}

const ctxFor = (sessionId: string): GatewayCallContext => ({
  caller: 'person-w',
  requestId: 'r-w',
  credentials: { sessionId, accountIds: [ACCOUNT] },
});

/** The same reads through a gateway: balances, account details and transactions. */
async function reads(gateway: ReturnType<typeof gatewayFor>, sessionId = SESSION) {
  const ctx = ctxFor(sessionId);
  return [
    await gateway.callTool('get_balances', { account: ACCOUNT }, ctx),
    await gateway.callTool('get_account_details', { account: ACCOUNT }, ctx),
    await gateway.callTool('list_transactions', { account: ACCOUNT, from: '2026-11-01', to: '2026-11-30' }, ctx),
  ];
}

/** Every piece of FRAGMENT_LENGTH characters of a value. */
function pieces(value: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + FRAGMENT_LENGTH <= value.length; i += 1) out.push(value.slice(i, i + FRAGMENT_LENGTH));
  return out;
}

describe('an answer that holds a piece of the key', () => {
  it('is passed on unchanged, as data and as text', async () => {
    const lines = [CONTENT.slice(0, 6), CONTENT.slice(5, 17), CONTENT.slice(0, -1), CONTENT.slice(1), ...pieces(CONTENT.slice(200, 260))];
    const name = `Konto ${CONTENT.slice(40, 52)}`;
    const results = await reads(gatewayFor(PEM, { name, lines, extra: { [CONTENT.slice(3, 9)]: CONTENT.slice(10, 16) } }));
    for (const result of results) {
      expect(result.isError, JSON.stringify(result.content)).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain(MARKER);
    }
    const serialised = JSON.stringify(results);
    expect(serialised).toContain(name);
    for (const line of lines) expect(serialised).toContain(line);
  });

  it('is the same answer whatever the key of the instance', async () => {
    // Many short values that share five characters with the key; one of them shares six.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const values = [...alphabet].map(next => `${CONTENT.slice(60, 65)}${next}`);
    expect(values.filter(value => CONTENT.includes(value)).length).toBeGreaterThan(0);
    const text = { name: values.join(' ').slice(0, 300), lines: values };
    expect(await reads(gatewayFor(PEM, text))).toEqual(await reads(gatewayFor(OTHER_PEM, text)));
  });

  it('is the same answer in an error text whatever the key: an unknown tool and an unknown field', async () => {
    const piece = CONTENT.slice(4, 16);
    const calls = [
      (gw: ReturnType<typeof gatewayFor>) => gw.callTool(`get_balances_${piece}`, {}, ctxFor(SESSION)),
      (gw: ReturnType<typeof gatewayFor>) => gw.callTool('get_balances', { account: ACCOUNT, [piece]: 1 }, ctxFor(SESSION)),
    ];
    for (const call of calls) {
      const result = await call(gatewayFor(PEM, { name: 'Konto', lines: [] }));
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain(MARKER);
      expect(result).toEqual(await call(gatewayFor(OTHER_PEM, { name: 'Konto', lines: [] })));
    }
  });

  it('is returned as it came by a consent helper', async () => {
    const piece = CONTENT.slice(30, 50);
    const bankUrl = `https://bank.example/authorize?k=${encodeURIComponent(piece)}`;
    const answer = (pem: string) =>
      createEnableBankingGateway({
        applicationId: 'app-0000-test',
        privateKey: pem,
        apiBaseUrl: ORIGIN,
        now: () => NOW,
        fetchImpl: vi.fn<typeof fetch>(async input => {
          const url = new URL(String(input));
          if (url.pathname === '/aspsps') {
            return json({ aspsps: [{ name: 'Opdigtet Bank', country: 'DK', psu_types: ['business'], maximum_consent_validity: 15_552_000 }] });
          }
          return json({ url: bankUrl, authorization_id: 'auth-1' });
        }),
      }).startAuthorization({ bank: 'Opdigtet Bank', country: 'DK', redirectUrl: 'https://app.example/retur', state: 'state-0123456789abcdef' });
    expect((await answer(PEM)).url).toBe(bankUrl);
    expect(await answer(PEM)).toEqual(await answer(OTHER_PEM));
  });
});

describe('an answer that holds a piece of the session id', () => {
  it('is passed on unchanged, and is the same answer whatever the session id', async () => {
    const lines = [SESSION.slice(0, 8), SESSION.slice(9, 23), SESSION.slice(0, -1), SESSION.slice(1)];
    const text = { name: `Konto ${SESSION.slice(24)}`, lines };
    const own = await reads(gatewayFor(PEM, text), SESSION);
    for (const result of own) {
      expect(result.isError, JSON.stringify(result.content)).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain(MARKER);
    }
    for (const line of lines) expect(JSON.stringify(own)).toContain(line);
    expect(own).toEqual(await reads(gatewayFor(PEM, text), OTHER_SESSION));
  });

  it('still has the whole session id removed', async () => {
    const results = await reads(gatewayFor(PEM, { name: `Konto ${SESSION}`, lines: [`ref ${SESSION} slut`, encodeURIComponent(SESSION)] }));
    const serialised = JSON.stringify(results);
    expect(serialised).not.toContain(SESSION);
    expect(serialised).toContain(MARKER);
  });
});

describe('the whole key', () => {
  it('is still removed in each of its forms, from values, keys and texts', async () => {
    const inner = PEM.replace(/-----(BEGIN|END) [A-Z ]*-----/g, '').trim();
    const forms = [CONTENT, encodeURIComponent(CONTENT), JSON.stringify(CONTENT).slice(1, -1), PEM, JSON.stringify(PEM).slice(1, -1), inner];
    const results = await reads(
      gatewayFor(PEM, { name: `Konto ${CONTENT}`, lines: [`før ${CONTENT} efter`, `https://bank.example/?k=${encodeURIComponent(CONTENT)}`, JSON.stringify({ k: PEM }), inner], extra: { [CONTENT]: 1 } }),
    );
    const serialised = JSON.stringify(results);
    for (const form of forms) expect(serialised).not.toContain(form);
    for (const result of results) {
      // Removed from the data, or the whole answer withheld: never passed on.
      if (!result.isError) expect(JSON.stringify(result.structuredContent)).toContain(MARKER);
    }
  });
});

describe('GatewayRedactor', () => {
  it('matches and redacts whole values only; forRecords also takes every piece of the key', () => {
    const redactor = new GatewayRedactor();
    redactor.addKey(PEM);
    const piece = CONTENT.slice(0, 12);
    expect(redactor.matches(piece)).toBe(false);
    expect(redactor.redactValues(`a ${piece} b`)).toBe(`a ${piece} b`);
    expect(redactor.redact(`a ${piece} b`)).toBe(`a ${piece} b`);
    expect(redactor.redactDeep({ [piece]: [piece] })).toEqual({ [piece]: [piece] });
    expect(redactor.matches(`a ${CONTENT} b`)).toBe(true);
    expect(redactor.redactValues(`a ${CONTENT} b`)).toBe(`a ${MARKER} b`);

    expect(redactor.forRecords.matches(piece)).toBe(true);
    expect(redactor.forRecords.redact(`a ${piece} b`)).toBe(`a ${MARKER} b`);
    expect(redactor.forRecords.redact(`a ${CONTENT} b`)).toBe(`a ${MARKER} b`);
  });

  it('matches a watched session id whole only; forRecords also takes every piece of it', () => {
    const redactor = new GatewayRedactor();
    redactor.watch(SESSION);
    for (const part of [SESSION.slice(0, 6), SESSION.slice(0, -1), SESSION.slice(1)]) {
      expect(redactor.matches(`a ${part} b`), part).toBe(false);
      expect(redactor.forRecords.matches(`a ${part} b`), part).toBe(true);
    }
    expect(redactor.matches(`a ${SESSION} b`)).toBe(true);
    expect(redactor.matches(`a ${encodeURIComponent(encodeURIComponent(SESSION))} b`)).toBe(true);
  });
});
