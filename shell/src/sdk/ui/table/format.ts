// German numbers, amounts and days, written for the table and read back the way people type or paste them
// (Postel: „1.234,50 €“, „1234.5“, „5 %“, „15.1.“, „morgen“).

// a sign only for what is below zero as shown: a sum of -0 or -0.004 reads „0,00 €“, never „-0,00 €“
const NUMBER = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2, signDisplay: "negative" });
const MONEY = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "negative" });
const PERCENT = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

export function formatNumber(value: number, decimals?: number): string {
  if (decimals === undefined) return NUMBER.format(value);
  return new Intl.NumberFormat("de-DE", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}

export const formatMoney = (value: number) => `${MONEY.format(value)} €`;

// a fraction as percent: 0.05 → „5 %“
export const formatPercent = (fraction: number) => `${PERCENT.format(fraction * 100)} %`;

export function formatDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : iso;
}

// „1.234,50 €“, „1234.5“, „1,234.50“ (an English sheet), „- 12“ → a number; anything else → null
export function parseNumber(text: string): number | null {
  let clean = text.replace(/[\s\u00a0€%]/g, "").replace(/^\+/, "").replace(/^−/, "-");
  if (!clean || !/^-?[\d.,]+$/.test(clean)) return null;
  const comma = clean.lastIndexOf(",");
  const dot = clean.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    // the later one is the decimal mark
    clean = comma > dot ? clean.replace(/\./g, "").replace(",", ".") : clean.replace(/,/g, "");
  } else if (comma >= 0) {
    clean = /^-?\d{1,3}(,\d{3}){2,}$/.test(clean) ? clean.replace(/,/g, "") : clean.replace(/,/g, ".");
  } else if (dot >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(clean)) {
    clean = clean.replace(/\./g, "");
  }
  const value = Number(clean);
  return Number.isFinite(value) ? value : null;
}

// „5 %“ → 0.05; „5“ → 0.05; „0,05“ → 0.05 (a fraction as Excel copies it without the sign)
export function parsePercent(text: string): number | null {
  const value = parseNumber(text);
  if (value === null) return null;
  if (text.includes("%") || Math.abs(value) > 1) return value / 100;
  return value;
}

const pad = (value: number) => String(value).padStart(2, "0");
export const isoOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function today(): string {
  return isoOf(new Date());
}

export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return isoOf(new Date(year ?? 2000, (month ?? 1) - 1, (day ?? 1) + days));
}

const WORDS: Record<string, number> = { heute: 0, morgen: 1, übermorgen: 2, gestern: -1 };

// „15.1.“, „15.01.27“, „15.1.2027“, „2027-01-15“, „heute“, „morgen“ → an ISO day; anything else → null
export function parseDate(text: string, now = today()): string | null {
  const clean = text.trim().toLowerCase();
  if (!clean) return null;
  if (clean in WORDS) return addDays(now, WORDS[clean] ?? 0);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(clean);
  if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const german = /^(\d{1,2})\.(\d{1,2})\.?(\d{2}|\d{4})?$/.exec(clean);
  if (german) {
    const year = german[3] ? (german[3].length === 2 ? 2000 + Number(german[3]) : Number(german[3])) : Number(now.slice(0, 4));
    return valid(year, Number(german[2]), Number(german[1]));
  }
  // what an English sheet copies: 1/15/2027
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean);
  if (us) return valid(Number(us[3]), Number(us[1]), Number(us[2]));
  return null;
}

function valid(year: number, month: number, day: number): string | null {
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return isoOf(date);
}
