export interface CurrencyOption {
  code: string;
  symbol: string;
  name: string;
}

export const SUPPORTED_CURRENCIES: readonly CurrencyOption[] = [
  { code: "INR", symbol: "₹", name: "Indian Rupee" },
  { code: "USD", symbol: "$", name: "US Dollar" },
  { code: "EUR", symbol: "€", name: "Euro" },
  { code: "GBP", symbol: "£", name: "British Pound" },
  { code: "AED", symbol: "AED", name: "UAE Dirham" },
  { code: "SGD", symbol: "S$", name: "Singapore Dollar" },
  { code: "CAD", symbol: "CA$", name: "Canadian Dollar" },
  { code: "AUD", symbol: "A$", name: "Australian Dollar" },
  { code: "JPY", symbol: "¥", name: "Japanese Yen" },
  { code: "CHF", symbol: "CHF", name: "Swiss Franc" },
  { code: "CNY", symbol: "¥", name: "Chinese Yuan" },
  { code: "HKD", symbol: "HK$", name: "Hong Kong Dollar" },
  { code: "NZD", symbol: "NZ$", name: "New Zealand Dollar" },
  { code: "SEK", symbol: "kr", name: "Swedish Krona" },
  { code: "SAR", symbol: "SAR", name: "Saudi Riyal" },
  { code: "ZAR", symbol: "R", name: "South African Rand" }
] as const;

const CURRENCY_MAP = new Map<string, CurrencyOption>(
  SUPPORTED_CURRENCIES.map((item) => [item.code, item])
);

let numberLocale: "en-IN" | "en-US" = "en-IN";
let numberStyle: "indian" | "international" = "indian";
let activeCurrency = "INR";

export function setNumberFormatPreference(preference: "indian" | "international") {
  numberStyle = preference;
  numberLocale = preference === "indian" ? "en-IN" : "en-US";
}

export function setCurrencyPreference(currency: string) {
  const code = currency.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) {
    activeCurrency = code;
  } else {
    activeCurrency = "INR";
  }
}

export function getCurrencyPreference() {
  return activeCurrency;
}

export function getCurrencyOption(currency = activeCurrency): CurrencyOption {
  const code = (currency || "INR").trim().toUpperCase();
  return CURRENCY_MAP.get(code) ?? { code, symbol: code, name: code };
}

export function getCurrencySymbol(currency = activeCurrency): string {
  const option = CURRENCY_MAP.get((currency || "INR").trim().toUpperCase());
  if (option) return option.symbol;
  try {
    const parts = new Intl.NumberFormat(numberLocale, {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol"
    }).formatToParts(0);
    return parts.find((part) => part.type === "currency")?.value ?? currency;
  } catch {
    return currency || "₹";
  }
}

function currencyPrefix(currency = activeCurrency): string {
  const symbol = getCurrencySymbol(currency);
  return /^[A-Za-z]{2,}$/.test(symbol) ? `${symbol}\u202f` : symbol;
}

export function formatCurrency(value: number | null | undefined, masked: boolean) {
  if (value === null || value === undefined) return "N/A";
  const prefix = currencyPrefix();
  if (masked) return `${getCurrencySymbol()} ••••`;
  try {
    const formatter = new Intl.NumberFormat(numberLocale, {
      style: "currency",
      currency: activeCurrency,
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: 0
    });
    return value < 0 ? `−${formatter.format(Math.abs(value))}` : formatter.format(value);
  } catch {
    const formatted = new Intl.NumberFormat(numberLocale, { maximumFractionDigits: 0 }).format(Math.abs(value));
    return value < 0 ? `−${prefix}${formatted}` : `${prefix}${formatted}`;
  }
}

export function formatSigned(value: number | null | undefined, masked = false) {
  if (value === null || value === undefined) return "N/A";
  if (masked) return `${getCurrencySymbol()} ••••`;
  const sign = value < 0 ? "−" : value > 0 ? "+" : "";
  return `${sign}${formatCurrency(Math.abs(value), false)}`;
}

export function formatSignedPercent(value: number | null | undefined, masked: boolean, digits = 1) {
  if (value === null || value === undefined) return "N/A";
  if (masked) return "••%";
  const sign = value < 0 ? "−" : value > 0 ? "+" : "";
  return `${sign}${Math.abs(value * 100).toFixed(digits)}%`;
}

export function getCompactCurrencyParts(value: number | null | undefined, masked: boolean) {
  if (value === null || value === undefined) return "N/A";
  const symbol = getCurrencySymbol();
  if (masked) return { amount: symbol, unit: "••••" };

  const prefix = currencyPrefix();
  const absoluteValue = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  const compactFormat = new Intl.NumberFormat(numberLocale, { maximumFractionDigits: 2 });
  if (numberStyle === "international") {
    if (absoluteValue >= 1_000_000_000) return { amount: `${sign}${prefix}${compactFormat.format(absoluteValue / 1_000_000_000)}`, unit: "B" };
    if (absoluteValue >= 1_000_000) return { amount: `${sign}${prefix}${compactFormat.format(absoluteValue / 1_000_000)}`, unit: "M" };
    if (absoluteValue >= 1_000) return { amount: `${sign}${prefix}${compactFormat.format(absoluteValue / 1_000)}`, unit: "K" };
    return { amount: `${sign}${formatCurrency(absoluteValue, false)}`, unit: null };
  }
  if (absoluteValue >= 10_000_000) return { amount: `${sign}${prefix}${compactFormat.format(absoluteValue / 10_000_000)}`, unit: "Cr" };
  if (absoluteValue >= 100_000) return { amount: `${sign}${prefix}${compactFormat.format(absoluteValue / 100_000)}`, unit: "L" };
  return { amount: `${sign}${formatCurrency(absoluteValue, false)}`, unit: null };
}

export function formatCompactCurrency(value: number | null | undefined, masked: boolean) {
  const parts = getCompactCurrencyParts(value, masked);
  if (typeof parts === "string") return parts;
  return parts.unit ? `${parts.amount}\u202f${parts.unit}` : parts.amount;
}

export function formatPercent(value: number | null | undefined, masked: boolean) {
  if (value === null || value === undefined) return "N/A";
  if (masked) return "••%";
  return `${(value * 100).toFixed(1)}%`;
}

/** Monthly amount rendered in compact unit to one decimal (e.g. "₹3.7 L" or "$372.3 K"). */
export function formatLakhsPerMonth(value: number | null | undefined, masked = false) {
  if (value === null || value === undefined) return "N/A";
  if (masked) return `${getCurrencySymbol()} ••••`;
  const sign = value < 0 ? "−" : "";
  const prefix = currencyPrefix();
  const abs = Math.abs(value);
  if (numberStyle === "international") {
    if (abs >= 1_000_000_000) {
      const billions = Math.round((abs / 1_000_000_000) * 10) / 10;
      return `${sign}${prefix}${billions.toFixed(1)}\u202fB`;
    }
    if (abs >= 1_000_000) {
      const millions = Math.round((abs / 1_000_000) * 10) / 10;
      return `${sign}${prefix}${millions.toFixed(1)}\u202fM`;
    }
    if (abs >= 1_000) {
      const thousands = Math.round((abs / 1_000) * 10) / 10;
      return `${sign}${prefix}${thousands.toFixed(1)}\u202fK`;
    }
    return `${sign}${formatCurrency(abs, false)}`;
  }
  const lakhs = Math.round((abs / 100_000) * 10) / 10;
  return `${sign}${prefix}${lakhs.toFixed(1)}\u202fL`;
}

/** Next snapshot due date after the latest snapshot, from the reminder day, e.g. "1 Dec". */
export function formatNextDueLabel(latestDate: string, reminderDay: number, now = new Date()) {
  const [latestYear, latestMonth, latestDay] = latestDate.split("-").map(Number);
  const day = Math.min(Math.max(Math.round(reminderDay), 1), 31);
  for (let offset = 0; offset <= 12; offset += 1) {
    const total = latestYear * 12 + (latestMonth - 1) + offset;
    const year = Math.floor(total / 12);
    const month = (total % 12) + 1;
    const dueDay = Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate());
    if (year === latestYear && month === latestMonth && dueDay <= latestDay) continue;
    const monthLabel = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, dueDay)));
    return year === now.getFullYear() ? `${dueDay} ${monthLabel}` : `${dueDay} ${monthLabel} ${year}`;
  }
  return null;
}

export function formatDateLabel(value: string, includeYear = true) {
  const [year, month, day] = value.split("-").map(Number);
  const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  return includeYear ? `${day} ${monthName} ${year}` : `${day} ${monthName}`;
}

export function formatDateRangeLabel(start: string, end: string) {
  if (start === end) return formatDateLabel(start);
  const crossesYears = Number(start.slice(0, 4)) !== Number(end.slice(0, 4));
  return `${formatDateLabel(start, crossesYears)} – ${formatDateLabel(end, crossesYears)}`;
}

export function formatChartMonth(timestamp: number) {
  const date = new Date(timestamp);
  const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(date);
  const year = new Intl.DateTimeFormat("en-US", { year: "2-digit", timeZone: "UTC" }).format(date);
  return `${month} ’${year}`;
}

export function getNiceAxisBounds(values: number[], targetTicks = 4) {
  if (values.length === 0) return { min: 0, max: 1, step: 1 };
  const dataMin = Math.min(...values);
  const dataMax = Math.max(...values);
  const rawRange = dataMax - dataMin || Math.max(Math.abs(dataMax) * 0.2, 1);
  const rawStep = rawRange / targetTicks;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  let min = Math.floor(dataMin / step) * step;
  let max = Math.ceil(dataMax / step) * step;
  if (min === max) {
    min -= step;
    max += step;
  }
  return { min, max, step };
}

export function formatMonthLabel(id: string) {
  const [year, month] = id.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" }).format(date);
}
