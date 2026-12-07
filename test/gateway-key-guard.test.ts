// The sink check counts a piece of the key in characters of the key, not in the characters that write them. A key
// whose base64 content holds "//" (about one generated key in three) must not withhold an answer that holds a
// URL-encoded address ("https%3A%2F%2F..."): "%2F%2F" is two characters of the key, not six. A whole copy of the key,
// as it is or encoded in any of the ways an answer can carry it, is still removed or withheld. Only the whole key is
// looked for in an answer: a piece of it is ordinary data and passes as it came. Pieces are looked for in our own
// texts only (forRecords). Generated keys only.
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createEnableBankingGateway, type GatewayCallContext } from '../src/gateway.js';
import { RESULT_WITHHELD } from '../src/fallbacks.js';
import { FRAGMENT_LENGTH, GatewayRedactor } from '../src/gateway/redact.js';

const ORIGIN = 'https://eb.test';
const NOW = Date.parse('2026-11-30T10:00:00Z');
const ACCOUNT = 'c1c1c1c1-0000-4000-8000-00000000c001';
const SESSION = '44444444-dddd-4ddd-8ddd-444444444444';
const ctx: GatewayCallContext = { caller: 'person-d', requestId: 'r-d', credentials: { sessionId: SESSION, accountIds: [ACCOUNT] } };
const RETURN_ADDRESS = 'https://app.example/forbind/bank?trin=2';
const ENCODED_ADDRESS = encodeURIComponent(RETURN_ADDRESS);

const contentOf = (pem: string) => pem.replace(/-----(BEGIN|END) [A-Z ]*-----/g, '').replace(/\s+/g, '');

/** A generated RSA key whose content holds "//" and that a gateway admits. */
function keyWithDoubleSlash(): { pem: string; content: string } {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const content = contentOf(pem);
    if (!content.includes('//')) continue;
    try {
      createEnableBankingGateway({ applicationId: 'app-0000-test', privateKey: pem, apiBaseUrl: ORIGIN, fetchImpl: fetch });
    } catch {
      continue;
    }
    return { pem, content };
  }
  throw new Error('no generated key with "//" in 200 attempts');
}

const { pem: PEM, content: CONTENT } = keyWithDoubleSlash();
const AT = CONTENT.indexOf('//');
/** FRAGMENT_LENGTH characters of the key around its "//": a piece that is mostly escapes once URL-encoded. */
const SLASH_PIECE = CONTENT.slice(Math.max(0, AT - 2), Math.max(0, AT - 2) + FRAGMENT_LENGTH);
const PIECE = CONTENT.slice(100, 140);

/** Every text of a value: its JSON and each string in it. */
function texts(value: unknown, out: string[] = [JSON.stringify(value) ?? '']): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(entry => texts(entry, out));
  else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      out.push(key);
      texts(entry, out);
    }
  }
  return out;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function gatewayAnswering(answer: (url: URL) => Response | undefined) {
  const fetchImpl = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    const custom = answer(url);
    if (custom) return custom;
    if (url.pathname.startsWith('/sessions/')) {
      return json({ status: 'AUTHORIZED', accounts: [ACCOUNT], access: { valid_until: '2027-05-01T00:00:00Z' } });
    }
    if (url.pathname === '/aspsps') {
      return json({ aspsps: [{ name: 'Opdigtet Bank', country: 'DK', psu_types: ['business'], maximum_consent_validity: 15_552_000 }] });
    }
    return json({}, 404);
  });
  return createEnableBankingGateway({ applicationId: 'app-0000-test', privateKey: PEM, apiBaseUrl: ORIGIN, fetchImpl, now: () => NOW });
}

const balancesNamed = (name: string) => (url: URL) =>
  url.pathname.endsWith('/balances') ? json({ balances: [{ balance_type: 'CLBD', name, balance_amount: { currency: 'DKK', amount: '12.00' } }] }) : undefined;

/** Ways an answer can carry text: each must still be seen as the text it carries. */
const ENCODINGS: Array<[string, (value: string) => string]> = [
  ['as it is', value => value],
  ['URL-encoded', value => encodeURIComponent(value)],
  ['URL-encoded with lower-case hex', value => encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, escape => escape.toLowerCase())],
  ['every character percent-encoded', value => [...value].map(char => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`).join('')],
  ['URL-encoded twice', value => encodeURIComponent(encodeURIComponent(value))],
  ['inside a JSON string', value => JSON.stringify(value).slice(1, -1)],
  ['with "/" escaped for JSON', value => value.replace(/[\\/"]/g, char => `\\${char}`)],
  ['as HTML character references', value => [...value].map(char => `&#${char.charCodeAt(0)};`).join('')],
];

describe('the sink check counts characters of the key', () => {
  it('uses a key whose content holds "//"', () => {
    expect(CONTENT).toContain('//');
    expect(SLASH_PIECE).toHaveLength(FRAGMENT_LENGTH);
    expect(SLASH_PIECE).toContain('//');
  });

  it('does not take a URL-encoded address for a piece of the key', () => {
    const redactor = new GatewayRedactor();
    redactor.addKey(PEM);
    for (const text of [
      ENCODED_ADDRESS,
      `Retur til ${ENCODED_ADDRESS}`,
      'https%3A%2F%2Fbank.example%2Fauthorize%3Fredirect_uri%3Dhttps%253A%252F%252Fapp.example%252Fr',
      '%2F%2F%2F%2F',
      '%2F%2B%2F%3D%3D',
      'https://app.example//x',
      encodeURIComponent('//'),
    ]) {
      expect(redactor.matches(text), text).toBe(false);
    }
  });

  it('finds the whole key however it is written, and no piece of it', () => {
    const redactor = new GatewayRedactor();
    redactor.addKey(PEM);
    for (const [name, encode] of ENCODINGS) {
      expect(redactor.matches(`ref ${encode(CONTENT)} slut`), `${name}: the whole key`).toBe(true);
      for (const piece of [SLASH_PIECE, PIECE, CONTENT.slice(0, -1), CONTENT.slice(1)]) {
        expect(redactor.matches(`ref ${encode(piece)} slut`), `${name}: ${piece.length} characters`).toBe(false);
      }
    }
    // The key as written over several lines, as in the PEM.
    expect(redactor.matches(PEM.replace(/-----(BEGIN|END) [A-Z ]*-----/g, ''))).toBe(true);
  });

  it('finds FRAGMENT_LENGTH characters of the key however they are written, in our own texts (forRecords)', () => {
    const redactor = new GatewayRedactor();
    redactor.addKey(PEM);
    for (const piece of [SLASH_PIECE, PIECE, CONTENT]) {
      for (const [name, encode] of ENCODINGS) {
        expect(redactor.forRecords.matches(`ref ${encode(piece)} slut`), `${name}: ${piece.length} characters`).toBe(true);
      }
    }
  });

  it('does not find fewer than FRAGMENT_LENGTH characters of the key, encoded or not, in our own texts either', () => {
    const redactor = new GatewayRedactor();
    redactor.addKey(PEM);
    // Characters that are not in base64 around a shorter piece, so it cannot run on into the key by chance.
    const short = SLASH_PIECE.slice(0, FRAGMENT_LENGTH - 1);
    for (const [name, encode] of ENCODINGS) {
      expect(redactor.forRecords.matches(`~${encode(short)}~`), name).toBe(false);
    }
  });
});

describe('a gateway with a key that holds "//"', () => {
  it('returns an answer from the bank that holds a URL-encoded address', async () => {
    const gateway = gatewayAnswering(balancesNamed(`Konto ${ENCODED_ADDRESS}`));
    const result = await gateway.callTool('get_balances', { account: ACCOUNT }, ctx);
    expect(result.isError, JSON.stringify(result.content)).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ balances: [{ name: `Konto ${ENCODED_ADDRESS}` }] });
  });

  it('returns the bank’s address with the return address URL-encoded in it', async () => {
    const bankUrl = `https://bank.example/authorize?redirect_uri=${ENCODED_ADDRESS}&x=1`;
    const gateway = gatewayAnswering(url => (url.pathname === '/auth' ? json({ url: bankUrl, authorization_id: 'auth-1' }) : undefined));
    const started = await gateway.startAuthorization({
      bank: 'Opdigtet Bank',
      country: 'DK',
      redirectUrl: RETURN_ADDRESS,
      state: 'state-0123456789abcdef',
    });
    expect(started.url).toBe(bankUrl);
  });

  it.each(ENCODINGS)('passes on an answer that holds a piece of the key %s as it came', async (_name, encode) => {
    for (const piece of [SLASH_PIECE, PIECE, CONTENT.slice(0, -1), CONTENT.slice(1)]) {
      const name = `Konto ${encode(piece)}`;
      // A bank text longer than 2,000 characters is left out of a result whatever it holds.
      if (name.length > 2_000) continue;
      const result = await gatewayAnswering(balancesNamed(name)).callTool('get_balances', { account: ACCOUNT }, ctx);
      expect(result.isError, JSON.stringify(result.content)).toBeUndefined();
      expect(result.structuredContent).toMatchObject({ balances: [{ name }] });
      expect(JSON.stringify(result)).not.toContain('‹redacted›');
    }
  });

  it.each(ENCODINGS)('removes or withholds the whole key %s', async (_name, encode) => {
    const gateway = gatewayAnswering(balancesNamed(`Konto ${encode(CONTENT)}`));
    const result = await gateway.callTool('get_balances', { account: ACCOUNT }, ctx);
    // What leaves holds the whole key in no reading: it was removed from the answer, or the whole answer was withheld.
    const check = new GatewayRedactor();
    check.addKey(PEM);
    expect(texts(result).filter(text => check.matches(text))).toEqual([]);
    if (result.isError) expect(result).toEqual({ isError: true, content: [{ type: 'text', text: RESULT_WITHHELD }] });
    else expect(JSON.stringify(result.structuredContent)).not.toContain(encode(CONTENT));
  });

  it('returns the bank’s address as it came when it carries a piece of the key URL-encoded', async () => {
    const bankUrl = `https://bank.example/authorize?redirect_uri=${ENCODED_ADDRESS}&k=${encodeURIComponent(SLASH_PIECE)}`;
    const gateway = gatewayAnswering(url => (url.pathname === '/auth' ? json({ url: bankUrl, authorization_id: 'auth-1' }) : undefined));
    const started = await gateway.startAuthorization({
      bank: 'Opdigtet Bank',
      country: 'DK',
      redirectUrl: RETURN_ADDRESS,
      state: 'state-0123456789abcdef',
    });
    expect(started.url).toBe(bankUrl);
  });

  it('does not return the whole key in the bank’s address', async () => {
    const bankUrl = `https://bank.example/authorize?redirect_uri=${ENCODED_ADDRESS}&k=${encodeURIComponent(CONTENT)}`;
    const gateway = gatewayAnswering(url => (url.pathname === '/auth' ? json({ url: bankUrl, authorization_id: 'auth-1' }) : undefined));
    const started = await gateway.startAuthorization({
      bank: 'Opdigtet Bank',
      country: 'DK',
      redirectUrl: RETURN_ADDRESS,
      state: 'state-0123456789abcdef',
    });
    expect(started.url).toBe(`https://bank.example/authorize?redirect_uri=${ENCODED_ADDRESS}&k=‹redacted›`);
  });
});
