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

/** The exact hundredths of each row's balance, so totals are summed without going through a float. */
const CENTS = new WeakMap<BalanceRow, bigint>();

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

/**
 * Whether hundredths can be given as a number without changing them: the number, written out as JSON writes it, reads
 * back as the same hundredths. Above about 35 billion a number no longer tells every hundredth apart.
 */
export function exactCents(cents: bigint): boolean {
  if (cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < -BigInt(Number.MAX_SAFE_INTEGER)) return false;
  const back = parseDecimal(String(Number(cents) / 100));
  return back !== undefined && back !== null && toCents(back) === cents;
}

/** Hundredths as a number in the main unit, with at most two decimals (exact only when exactCents). */
export function fromCents(cents: bigint): number {
  return Number(cents) / 100;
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
  /** The bank's code, or null when it gave none (ranked as OTHR). */
  code: string | null;
  /** Null when the bank gave the balance without an amount that reads as a decimal. */
  amount: Decimal | null;
  currency: string | null;
  referenceDate: string | null;
}

/** Whether candidate a is shown before b: one with an amount first, then the type (BALANCE_PREFERENCE), then the later date. */
function before(a: Candidate, b: Candidate): boolean {
  if ((a.amount === null) !== (b.amount === null)) return a.amount !== null;
  const ra = rank(a.code ?? 'OTHR');
  const rb = rank(b.code ?? 'OTHR');
  if (ra !== rb) return ra < rb;
  return (a.referenceDate ?? '') > (b.referenceDate ?? '');
}

/**
 * The rows of one account: per currency the balance of the most useful type (BALANCE_PREFERENCE), and among balances
 * of that type the one with the latest date. A balance whose amount is not a decimal comes after every one with an
 * amount, and its row keeps what the bank gave but the balance (null). An account the bank gives no balance for has
 * one row with nulls.
 */
export function accountRows(name: string | null, balances: readonly BalanceResource[]): BalanceRow[] {
  const best = new Map<string | null, Candidate>();
  for (const row of balances) {
    if (!row || typeof row !== 'object') continue;
    const amount = parseDecimal(row.balance_amount?.amount) ?? null;
    const given = typeof row.balance_type === 'string' ? row.balance_type.trim() : '';
    const code = CODE_PATTERN.test(given) ? given : null;
    const candidate: Candidate = {
      code,
      amount,
      currency: currencyOf(row),
      // The date the balance refers to, as the bank states it; null without one (never derived from another field).
      referenceDate: validDate(row.reference_date),
    };
    const current = best.get(candidate.currency);
    if (!current || before(candidate, current)) best.set(candidate.currency, candidate);
  }
  if (best.size === 0) return [{ name, currency: null, balance: null, balanceType: null, referenceDate: null }];
  return [...best.values()].map(candidate => {
    // An amount too large for a number to hold to the hundredth is given as null, never changed.
    const given = candidate.amount ? toCents(candidate.amount) : null;
    const cents = given !== null && exactCents(given) ? given : null;
    const row: BalanceRow = {
      name,
      currency: candidate.currency,
      balance: cents === null ? null : fromCents(cents),
      balanceType: candidate.code,
      referenceDate: candidate.referenceDate,
    };
    if (cents !== null) CENTS.set(row, cents);
    return row;
  });
}

/**
 * The sum per currency of the rows with a balance, summed in hundredths; most accounts first, then by currency. A
 * currency whose sum a number cannot hold to the hundredth has no total, nor have balances without a stated currency
 * when there are more than one (they may be in different currencies); the caller marks the answer incomplete.
 */
export function totalsOf(rows: readonly BalanceRow[]): BalanceTotal[] {
  const sums = new Map<string | null, { cents: bigint; accounts: number }>();
  for (const row of rows) {
    if (row.balance === null) continue;
    const entry = sums.get(row.currency) ?? { cents: 0n, accounts: 0 };
    entry.cents += CENTS.get(row) ?? BigInt(Math.round(row.balance * 100));
    entry.accounts += 1;
    sums.set(row.currency, entry);
  }
  return [...sums.entries()]
    .filter(([currency, entry]) => exactCents(entry.cents) && (currency !== null || entry.accounts === 1))
    .map(([currency, entry]) => ({ currency, balance: fromCents(entry.cents), accounts: entry.accounts }))
    .sort((a, b) => b.accounts - a.accounts || (a.currency ?? '￿').localeCompare(b.currency ?? '￿'));
}

const DIGIT_RUN = /\d{4,}/;
/** Words of a holder's name too common in company names to say anything on their own. */
const COMPANY_WORDS = new Set(['aps', 'a/s', 'ivs', 'i/s', 'k/s', 'p/s', 'smba', 'amba', 'holding', 'ltd', 'gmbh', 'asa']);
const IBAN_LIKE = /[A-Z]{2}\d{2}[A-Z0-9]{8,}/i;
/** A word written like a name: one capital letter, then only small letters. */
const NAME_LIKE = /^\p{Lu}\p{Ll}+$/u;

/**
 * The product name the host stored, as a row's name, or null when it could be more than a product: it holds an
 * account number (a run of four digits or an IBAN-like code, spaces, dots, dashes and slashes ignored), an at sign,
 * a word of three letters or more from the holder's name as the host stored it, two or more words that are written
 * like names (a capital and then small letters; "Lønkonto Jens Hansen", also "Business Account"), or is longer than
 * 64 characters. A product name is the bank's name of the product ("Erhvervskonto", "Valutakonto EUR"); a name in
 * small letters only that the host did not store as the holder cannot be recognised here.
 */
export function productName(product: string | null | undefined, holder: string | null | undefined): string | null {
  const value = typeof product === 'string' ? product.trim() : '';
  if (!value || value.length > 64 || value.includes('@')) return null;
  const compact = value.replace(/[\s.\-/]/g, '');
  if (DIGIT_RUN.test(compact) || IBAN_LIKE.test(compact)) return null;
  const words = (text: string) => text.toLowerCase().split(/[\s,.;:()"'-]+/u).filter(word => word.length >= 3);
  const own = new Set(words(value));
  const holderWords = typeof holder === 'string' ? words(holder).filter(word => !COMPANY_WORDS.has(word)) : [];
  if (holderWords.some(word => own.has(word))) return null;
  const nameLike = value.split(/[\s,.;:()"'/-]+/u).filter(word => NAME_LIKE.test(word) && !COMPANY_WORDS.has(word.toLowerCase()));
  if (nameLike.length >= 2) return null;
  return value;
}
