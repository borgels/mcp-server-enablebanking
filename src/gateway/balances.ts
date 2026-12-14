import type { BalanceResource } from '../enablebanking/api.js';
import { parseDecimal, type Decimal } from '../enablebanking/decimal.js';

/**
 * account_balances: one balance per connected account (per currency on a multi-currency account), chosen from what
 * the bank gives, and the sum per currency. Computed here from one balance read per account; nothing is kept.
 */

/** The most rows account_balances returns, and the most accounts it reads. */
export const MAX_BALANCE_ROWS = 20;

/**
 * The balance type shown for an account, most useful first: what can be used now (available), then what is booked,
 * then the rest. A type the server does not know comes after every known one but FWAV, a balance for a later date.
 */
export const BALANCE_PREFERENCE: readonly string[] = Object.freeze([
  'ITAV',
  'XPCD',
  'CLAV',
  'OPAV',
  'ITBD',
  'CLBD',
  'OPBD',
  'PRCD',
  'VALU',
  'OTHR',
  'INFO',
]);

const LAST_RESORT = 'FWAV';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const CODE_PATTERN = /^[A-Z]{4}$/;

export interface BalanceRow {
  name: string | null;
  currency: string | null;
  balance: number | null;
  balanceType: string | null;
  referenceDate: string | null;
}

export interface BalanceTotal {
  currency: string | null;
  balance: number;
  accounts: number;
}

function rank(code: string): number {
  const known = BALANCE_PREFERENCE.indexOf(code);
  if (known >= 0) return known;
  return code === LAST_RESORT ? BALANCE_PREFERENCE.length + 1 : BALANCE_PREFERENCE.length;
}

/** The amount in hundredths, rounded half away from zero. */
export function toCents(value: Decimal): bigint {
  if (value.scale <= 2) return value.units * 10n ** BigInt(2 - value.scale);
  const divisor = 10n ** BigInt(value.scale - 2);
  const negative = value.units < 0n;
  const magnitude = negative ? -value.units : value.units;
  const rounded = (magnitude + divisor / 2n) / divisor;
  return negative ? -rounded : rounded;
}

/** Hundredths as a number in the main unit, with at most two decimals. */
export function fromCents(cents: bigint): number {
  return Number(cents) / 100;
}

/** A calendar date in Denmark of an instant from the bank, or null. */
function danishDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

function currencyOf(row: BalanceResource): string | null {
  const currency = row.balance_amount?.currency;
  return typeof currency === 'string' && CURRENCY_PATTERN.test(currency.trim()) ? currency.trim() : null;
}

interface Candidate {
  code: string;
  amount: Decimal;
  currency: string | null;
  referenceDate: string | null;
}

/**
 * The rows of one account: per currency the balance of the most useful type (BALANCE_PREFERENCE), and among balances
 * of that type the one with the latest date. A balance whose amount is not a decimal is not used. An account the bank
 * gives no usable balance for has one row with nulls.
 */
export function accountRows(name: string | null, balances: readonly BalanceResource[]): BalanceRow[] {
  const best = new Map<string | null, Candidate>();
  for (const row of balances) {
    const amount = parseDecimal(row?.balance_amount?.amount);
    if (!amount) continue;
    const given = typeof row.balance_type === 'string' ? row.balance_type.trim() : '';
    const code = CODE_PATTERN.test(given) ? given : 'OTHR';
    const candidate: Candidate = {
      code,
      amount,
      currency: currencyOf(row),
      // The date the balance refers to; without one, the day (in Denmark) it last changed.
      referenceDate: validDate(row.reference_date) ?? danishDate(row.last_change_date_time),
    };
    const current = best.get(candidate.currency);
    if (
      !current ||
      rank(candidate.code) < rank(current.code) ||
      (rank(candidate.code) === rank(current.code) && (candidate.referenceDate ?? '') > (current.referenceDate ?? ''))
    ) {
      best.set(candidate.currency, candidate);
    }
  }
  if (best.size === 0) return [{ name, currency: null, balance: null, balanceType: null, referenceDate: null }];
  return [...best.values()].map(candidate => ({
    name,
    currency: candidate.currency,
    balance: fromCents(toCents(candidate.amount)),
    balanceType: candidate.code,
    referenceDate: candidate.referenceDate,
  }));
}

/** The sum per currency of the rows with a balance, summed in hundredths; most accounts first, then by currency. */
export function totalsOf(rows: readonly BalanceRow[]): BalanceTotal[] {
  const sums = new Map<string | null, { cents: bigint; accounts: number }>();
  for (const row of rows) {
    if (row.balance === null) continue;
    const entry = sums.get(row.currency) ?? { cents: 0n, accounts: 0 };
    entry.cents += BigInt(Math.round(row.balance * 100));
    entry.accounts += 1;
    sums.set(row.currency, entry);
  }
  return [...sums.entries()]
    .map(([currency, entry]) => ({ currency, balance: fromCents(entry.cents), accounts: entry.accounts }))
    .sort((a, b) => b.accounts - a.accounts || (a.currency ?? '￿').localeCompare(b.currency ?? '￿'));
}
