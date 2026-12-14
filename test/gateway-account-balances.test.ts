// account_balances: one balance per connected account in a fixed form (outputSchema), the sum per currency, one balance
// read per account and nothing more, and complete: false when an account could not be read. Made-up data only.
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { describe, expect, it, vi } from 'vitest';
import { createEnableBankingGateway, enableBankingGatewayTools, enableBankingToolCatalog, type GatewayCallContext, type GatewayToolResult } from '../src/gateway.js';
import { accountRows, fromCents, productName, toCents, totalsOf } from '../src/gateway/balances.js';
import { parseDecimal } from '../src/enablebanking/decimal.js';
import { dkIban, KEY } from './helpers.js';

const PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const ORIGIN = 'https://eb.test';
const NOW = Date.parse('2026-12-14T09:00:00Z');
const SESSION = '66666666-ffff-4fff-8fff-666666666666';
const A = 'f1f1f1f1-0000-4000-8000-00000000f001';
const B = 'f2f2f2f2-0000-4000-8000-00000000f002';
const C = 'f3f3f3f3-0000-4000-8000-00000000f003';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const balance = (type: string, amount: string, currency = 'DKK', extra: Record<string, unknown> = {}) => ({
  balance_type: type,
  balance_amount: { amount, currency },
  ...extra,
});

function api(balances: Record<string, unknown[] | Response>, sessionAccounts: string[] = Object.keys(balances)) {
  const paths: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    paths.push(url.pathname);
    if (/^\/sessions\/[^/]+$/.test(url.pathname)) {
      return json({ status: 'AUTHORIZED', accounts: sessionAccounts, access: { valid_until: '2027-03-01T00:00:00Z' } });
    }
    const match = /^\/accounts\/([^/]+)\/balances$/.exec(url.pathname);
    if (match) {
      const given = balances[match[1]!];
      if (given instanceof Response) return given.clone();
      return json({ balances: given ?? [] });
    }
    if (/\/details$/.test(url.pathname)) {
      return json({ name: 'Opdigtet Person', product: 'Should not be read', account_id: { iban: dkIban('54700001234567') } });
    }
    return json({ error: 'NOT_FOUND', message: 'unknown path' }, 404);
  });
  return { fetchImpl, paths };
}

function gateway(fetchImpl: typeof fetch) {
  return createEnableBankingGateway({ applicationId: 'app-0000-test', privateKey: PEM, apiBaseUrl: ORIGIN, fetchImpl, now: () => NOW });
}

function context(ids: string[], known: Array<{ id: string; name?: string; product?: string; maskedIban?: string }> = []): GatewayCallContext {
  return { caller: 'someone', requestId: 'r-1', credentials: { sessionId: SESSION, accountIds: ids, accounts: known } as never };
}

interface Answer {
  complete: boolean;
  accounts: Array<{ name: string | null; currency: string | null; balance: number | null; balanceType: string | null; referenceDate: string | null }>;
  totals: Array<{ currency: string | null; balance: number; accounts: number }>;
}

const schema = enableBankingGatewayTools.find(tool => tool.name === 'account_balances')!.outputSchema!;
function fits(data: unknown) {
  return new AjvJsonSchemaValidator().getValidator(schema as never)(data);
}

function answer(result: GatewayToolResult): Answer {
  expect(result.isError, result.content[0]?.text).toBeUndefined();
  const fit = fits(result.structuredContent);
  expect(fit.valid, fit.errorMessage).toBe(true);
  // The text is the JSON of the same data.
  expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  return result.structuredContent as unknown as Answer;
}

const KNOWN = [
  { id: A, name: 'Opdigtet Holder ApS', product: 'Erhvervskonto', maskedIban: 'DK12 •••• 4567' },
  { id: B, name: 'Opdigtet Holder ApS', product: 'Opsparing' },
];

describe('account_balances', () => {
  it('is a read-only tool with a fixed form and no input', () => {
    const entry = enableBankingToolCatalog.find(tool => tool.name === 'account_balances')!;
    expect(entry).toMatchObject({ riskLevel: 'read', exposure: 'balances', transactionDetails: false, derived: true });
    expect(entry.inputSchema).toEqual({ type: 'object', properties: {}, additionalProperties: false });
    expect(entry.outputSchema).toEqual(schema);
    expect(entry.upstream.map(op => op.method)).toEqual(['GET', 'GET']);
    expect(entry.description).toMatch(/ITAV, XPCD, CLAV, OPAV, ITBD, CLBD/);
  });

  it('shows the most useful balance of each account and sums per currency in whole hundredths', async () => {
    const { fetchImpl, paths } = api({
      [A]: [
        balance('CLBD', '1000.10', 'DKK', { reference_date: '2026-12-13' }),
        balance('ITAV', '1200.20', 'DKK', { reference_date: '2026-12-14' }),
      ],
      [B]: [balance('CLBD', '0.10', 'DKK', { reference_date: '2026-12-13' }), balance('OPBD', '5.00')],
    });
    const result = answer(await gateway(fetchImpl).callTool('account_balances', {}, context([A, B], KNOWN)));
    expect(result).toEqual({
      complete: true,
      accounts: [
        { name: 'Erhvervskonto', currency: 'DKK', balance: 1200.2, balanceType: 'ITAV', referenceDate: '2026-12-14' },
        { name: 'Opsparing', currency: 'DKK', balance: 0.1, balanceType: 'CLBD', referenceDate: '2026-12-13' },
      ],
      totals: [{ currency: 'DKK', balance: 1200.3, accounts: 2 }],
    });
    // One session check and one balance read per account; no account details.
    expect(paths.filter(path => path.startsWith('/accounts/'))).toEqual([`/accounts/${A}/balances`, `/accounts/${B}/balances`]);
    expect(paths.some(path => path.endsWith('/details'))).toBe(false);
  });

  it('never shows the holder name, an account number or anything the host did not store as the product', async () => {
    const { fetchImpl } = api({ [A]: [balance('ITAV', '1.00')], [C]: [balance('ITAV', '2.00')] });
    const result = await gateway(fetchImpl).callTool('account_balances', {}, context([A, C], KNOWN));
    const data = answer(result);
    expect(data.accounts.map(row => row.name)).toEqual(['Erhvervskonto', null]);
    const all = JSON.stringify(result);
    expect(all).not.toMatch(/Opdigtet|4567|DK12|Should not be read/);
  });

  it('keeps currencies apart and gives a multi-currency account a row per currency', async () => {
    const { fetchImpl } = api({
      [A]: [balance('ITAV', '100.00', 'EUR'), balance('CLBD', '90.00', 'EUR'), balance('ITAV', '50.00', 'SEK')],
      [B]: [balance('CLAV', '-25.505', 'EUR')],
    });
    const data = answer(await gateway(fetchImpl).callTool('account_balances', {}, context([A, B], KNOWN)));
    expect(data.accounts).toEqual([
      { name: 'Erhvervskonto', currency: 'EUR', balance: 100, balanceType: 'ITAV', referenceDate: null },
      { name: 'Erhvervskonto', currency: 'SEK', balance: 50, balanceType: 'ITAV', referenceDate: null },
      { name: 'Opsparing', currency: 'EUR', balance: -25.51, balanceType: 'CLAV', referenceDate: null },
    ]);
    expect(data.totals).toEqual([
      { currency: 'EUR', balance: 74.49, accounts: 2 },
      { currency: 'SEK', balance: 50, accounts: 1 },
    ]);
    expect(data.complete).toBe(true);
  });

  it('is incomplete with a row of nulls when an account cannot be read, and reads the rest', async () => {
    const { fetchImpl } = api({
      [A]: [balance('ITBD', '10.00')],
      [B]: json({ error: 'ASPSP_ERROR', message: 'bank is down' }, 500),
      [C]: [],
    });
    const data = answer(await gateway(fetchImpl).callTool('account_balances', {}, context([A, B, C], KNOWN)));
    expect(data.complete).toBe(false);
    expect(data.accounts).toEqual([
      { name: 'Erhvervskonto', currency: 'DKK', balance: 10, balanceType: 'ITBD', referenceDate: null },
      { name: 'Opsparing', currency: null, balance: null, balanceType: null, referenceDate: null },
      { name: null, currency: null, balance: null, balanceType: null, referenceDate: null },
    ]);
    expect(data.totals).toEqual([{ currency: 'DKK', balance: 10, accounts: 1 }]);
  });

  it('stops asking after the bank’s rate limit and fails when nothing could be read', async () => {
    const limited = json({ error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'limit' }, 429);
    const { fetchImpl, paths } = api({ [A]: limited, [B]: [balance('ITAV', '1.00')] });
    const result = await gateway(fetchImpl).callTool('account_balances', {}, context([A, B], KNOWN));
    expect(result.isError).toBe(true);
    expect(paths.filter(path => path.endsWith('/balances'))).toEqual([`/accounts/${A}/balances`]);

    const second = api({ [A]: [balance('ITAV', '1.00')], [B]: limited, [C]: [balance('ITAV', '2.00')] });
    const data = answer(await gateway(second.fetchImpl).callTool('account_balances', {}, context([A, B, C], KNOWN)));
    expect(data.complete).toBe(false);
    expect(data.accounts.map(row => row.balance)).toEqual([1, null, null]);
    expect(second.paths.filter(path => path.endsWith('/balances'))).toHaveLength(2);
  });

  it('gives an empty, complete answer for a consent that no longer lists any account', async () => {
    const { fetchImpl } = api({}, []);
    const data = answer(await gateway(fetchImpl).callTool('account_balances', {}, context([A])));
    expect(data).toEqual({ complete: true, accounts: [], totals: [] });
  });

  it('reads at most 20 accounts and says when there were more', async () => {
    const ids = Array.from({ length: 22 }, (_, index) => `a0a0a0a0-0000-4000-8000-${String(index).padStart(12, '0')}`);
    const { fetchImpl, paths } = api(Object.fromEntries(ids.map(id => [id, [balance('ITAV', '1.00')]])));
    const data = answer(await gateway(fetchImpl).callTool('account_balances', {}, context(ids)));
    expect(data.accounts).toHaveLength(20);
    expect(data.complete).toBe(false);
    expect(data.totals).toEqual([{ currency: 'DKK', balance: 20, accounts: 20 }]);
    expect(paths.filter(path => path.endsWith('/balances'))).toHaveLength(20);
  });

  it('takes one unattended read per account from the day’s budget', async () => {
    const { fetchImpl, paths } = api({ [A]: [balance('ITAV', '1.00')], [B]: [balance('ITAV', '2.00')] });
    const gw = gateway(fetchImpl);
    const unattended = { ...context([A, B], KNOWN), unattended: true } as GatewayCallContext;
    expect((await gw.callTool('account_balances', {}, unattended)).isError).toBeUndefined();
    expect((await gw.callTool('account_balances', {}, unattended)).isError).toBeUndefined();
    const third = await gw.callTool('account_balances', {}, unattended);
    expect(third.errorCode).toBe('unattended_limit');
    expect(paths.filter(path => path.endsWith('/balances'))).toHaveLength(4);
  });

  it('withholds an answer that redaction would take out of its form, and passes one it leaves alone', async () => {
    const { fetchImpl } = api({ [A]: [balance('ITAV', '12345678.00')] });
    const present = { ...context([A], KNOWN), psu: { ipAddress: '192.0.2.10', userAgent: '12345678' } } as GatewayCallContext;
    const withheld = await gateway(fetchImpl).callTool('account_balances', {}, present);
    expect(withheld.isError).toBe(true);
    expect(withheld.structuredContent).toBeUndefined();
    expect(JSON.stringify(withheld)).not.toContain('12345678');
    const other = api({ [A]: [balance('ITAV', '12345.00')] });
    expect(answer(await gateway(other.fetchImpl).callTool('account_balances', {}, present)).accounts[0]!.balance).toBe(12345);
  });

  it('is incomplete when a sum is too large to give exactly', async () => {
    const { fetchImpl } = api({ [A]: [balance('ITAV', '35190000000001.34')], [B]: [balance('ITAV', '35190000000001.34')] });
    const data = answer(await gateway(fetchImpl).callTool('account_balances', {}, context([A, B], KNOWN)));
    expect(data.complete).toBe(false);
    expect(data.totals).toEqual([]);
  });

  it('is incomplete with no total for more than one balance without a stated currency', async () => {
    const plain = (amount: string) => [{ balance_type: 'ITAV', balance_amount: { amount } }];
    const { fetchImpl } = api({ [A]: plain('100.00'), [B]: plain('200.00') });
    const data = answer(await gateway(fetchImpl).callTool('account_balances', {}, context([A, B], KNOWN)));
    expect(data.complete).toBe(false);
    expect(data.totals).toEqual([]);
    expect(data.accounts.map(row => row.balance)).toEqual([100, 200]);
  });

  it('refuses input', async () => {
    const { fetchImpl } = api({ [A]: [] });
    expect((await gateway(fetchImpl).callTool('account_balances', { account: A }, context([A]))).errorCode).toBe('invalid_input');
  });
});

describe('balance choice and sums', () => {
  it('prefers available before booked, the latest of one type, and FWAV last', () => {
    expect(accountRows(null, [balance('FWAV', '9.00'), balance('XYZW', '8.00')])[0]!.balanceType).toBe('XYZW');
    expect(accountRows(null, [balance('FWAV', '9.00')])[0]!.balanceType).toBe('FWAV');
    expect(accountRows(null, [balance('CLBD', '1.00'), balance('CLAV', '2.00'), balance('PRCD', '3.00')])[0]).toMatchObject({ balanceType: 'CLAV', balance: 2 });
    expect(
      accountRows(null, [balance('CLBD', '1.00', 'DKK', { reference_date: '2026-12-12' }), balance('CLBD', '2.00', 'DKK', { reference_date: '2026-12-13' })])[0],
    ).toMatchObject({ balance: 2, referenceDate: '2026-12-13' });
  });

  it('gives no reference date without one from the bank, and prefers a balance with an amount', () => {
    const [row] = accountRows('Konto', [balance('ITAV', 'n/a'), balance('ITBD', '3.00', 'DKK', { last_change_date_time: '2026-12-13T23:30:00Z' })]);
    expect(row).toEqual({ name: 'Konto', currency: 'DKK', balance: 3, balanceType: 'ITBD', referenceDate: null });
  });

  it('keeps what the bank gave when no balance has an amount, with the balance null', () => {
    const rows = accountRows('Konto', [balance('ITAV', 'n/a', 'DKK', { reference_date: '2026-12-13' })]);
    expect(rows).toEqual([{ name: 'Konto', currency: 'DKK', balance: null, balanceType: 'ITAV', referenceDate: '2026-12-13' }]);
    expect(totalsOf(rows)).toEqual([]);
  });

  it('gives an amount a number cannot hold to the hundredth as null, and no total for a sum that large', () => {
    expect(accountRows('Konto', [balance('ITAV', '70368744177664.01')])).toEqual([
      { name: 'Konto', currency: 'DKK', balance: null, balanceType: 'ITAV', referenceDate: null },
    ]);
    const big = accountRows('Konto', [balance('ITAV', '35190000000001.34')]);
    expect(big[0]!.balance).toBe(35190000000001.34);
    expect(totalsOf([...big, ...accountRows('Opsparing', [balance('ITAV', '35190000000001.34')])])).toEqual([]);
  });

  it('gives a balance without a stated currency the currency null, and sums it on its own', () => {
    const rows = [...accountRows(null, [{ balance_type: 'ITAV', balance_amount: { amount: '4.00' } }]), ...accountRows(null, [balance('ITAV', '1.00')])];
    expect(rows[0]!.currency).toBeNull();
    expect(totalsOf(rows)).toEqual([
      { currency: 'DKK', balance: 1, accounts: 1 },
      { currency: null, balance: 4, accounts: 1 },
    ]);
    const unknown = [...rows, ...accountRows(null, [{ balance_type: 'ITAV', balance_amount: { amount: '2.00' } }])];
    expect(totalsOf(unknown)).toEqual([{ currency: 'DKK', balance: 1, accounts: 1 }]);
  });

  it('rounds to hundredths half away from zero and sums without float drift', () => {
    expect(toCents(parseDecimal('0.105')!)).toBe(11n);
    expect(toCents(parseDecimal('-0.105')!)).toBe(-11n);
    expect(toCents(parseDecimal('12')!)).toBe(1200n);
    expect(fromCents(123456n)).toBe(1234.56);
    const rows = Array.from({ length: 10 }, () => accountRows(null, [balance('ITAV', '0.10')])[0]!);
    expect(totalsOf(rows)).toEqual([{ currency: 'DKK', balance: 1, accounts: 10 }]);
  });

  it('gives a balance without a type the type null, ranked as OTHR', () => {
    const rows = accountRows(null, [{ balance_amount: { amount: '5.00', currency: 'DKK' } } as never, balance('FWAV', '9.00')]);
    expect(rows).toEqual([{ name: null, currency: 'DKK', balance: 5, balanceType: null, referenceDate: null }]);
    expect(accountRows(null, [{ balance_type: 'x', balance_amount: { amount: '1.00', currency: 'DKK' } } as never])[0]!.balanceType).toBeNull();
  });

  it('sums large amounts in exact hundredths', () => {
    const rows = [
      ...accountRows(null, [balance('ITAV', '35184372088832.02')]),
      ...accountRows(null, [balance('ITAV', '0.01')]),
    ];
    expect(totalsOf(rows)).toEqual([{ currency: 'DKK', balance: Number(3518437208883203n) / 100, accounts: 2 }]);
  });
});

describe('product name', () => {
  it('keeps a plain product name', () => {
    expect(productName(' Erhvervskonto ', 'Opdigtet Holder ApS')).toBe('Erhvervskonto');
    expect(productName('Konto 2', null)).toBe('Konto 2');
    expect(productName('Erhvervskonto ApS', 'Opdigtet ApS')).toBe('Erhvervskonto ApS');
    expect(productName('Valutakonto EUR', null)).toBe('Valutakonto EUR');
  });

  it('leaves out a name that holds an account number, the holder, a mail or is too long', () => {
    expect(productName('Drift 5470 0001 2345', null)).toBeNull();
    expect(productName(dkIban('54700001234567'), null)).toBeNull();
    expect(productName('Lønkonto Opdigtet Holder ApS', 'Opdigtet Holder ApS')).toBeNull();
    expect(productName('Lønkonto Opdigtet', 'Opdigtet Peter Holder')).toBeNull();
    expect(productName('Konto 1234/5678', null)).toBeNull();
    expect(productName('Lønkonto Jens Hansen', null)).toBeNull();
    expect(productName('Lønkonto Jens Hansen', 'Jens Peter Hansen')).toBeNull();
    expect(productName('Opdigtet Person', null)).toBeNull();
    expect(productName('konto@example.test', null)).toBeNull();
    expect(productName('x'.repeat(65), null)).toBeNull();
    expect(productName('', null)).toBeNull();
    expect(productName(null, null)).toBeNull();
  });
});
