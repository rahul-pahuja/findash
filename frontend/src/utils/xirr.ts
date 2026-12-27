import type { Dataset, RangeKey, Snapshot, XirrAsset, XirrLens, XirrResponse } from "../lib/types";

const DEFAULT_ASSET_KEYS = ["mutualFunds", "nps", "stockMarket", "crypto", "rsu", "espp"] as const;
const RANGE_MONTHS: Partial<Record<RangeKey, number>> = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12, "3Y": 36, "5Y": 60 };

export interface CashFlow {
  date: string;
  ms: number;
  amount: number;
}

const MS_PER_YEAR = 365 * 86_400_000;
const PROBE_RATES = [
  0, -0.1, 0.1, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -0.9, 0.9, -0.99, 1,
  -0.999, 2, -0.9999, 5, -0.999999, 10, -0.999999999, 100, 1000, 1e6
];

function toMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function solveXirr(flows: CashFlow[]): { value: number | null; status: string; message: string } {
  if (flows.length < 2) {
    return { value: null, status: "invalid", message: "Need at least one inflow and one outflow" };
  }
  const ordered = [...flows].sort((a, b) => a.ms - b.ms);
  const hasPositive = ordered.some((flow) => flow.amount > 0);
  const hasNegative = ordered.some((flow) => flow.amount < 0);
  if (!hasPositive || !hasNegative) {
    return { value: null, status: "invalid", message: "Cash flows must include both positive and negative values" };
  }

  const startMs = ordered[0].ms;
  const years = ordered.map((flow) => (flow.ms - startMs) / MS_PER_YEAR);

  // Scale each NPV evaluation by its largest discount exponent so rates near -100%
  // remain finite while preserving the sign needed for bisection.
  const npv = (rate: number): number => {
    if (rate <= -1) return Number.NaN;
    const logBase = Math.log1p(rate);
    let maxExponent = Number.NEGATIVE_INFINITY;
    const exponents = new Array<number>(years.length);
    for (let i = 0; i < years.length; i += 1) {
      const exp = -years[i] * logBase;
      exponents[i] = exp;
      if (exp > maxExponent) maxExponent = exp;
    }
    let value = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      value += ordered[i].amount * Math.exp(exponents[i] - maxExponent);
    }
    return value;
  };

  let previousRate = PROBE_RATES[0];
  let previousValue = npv(previousRate);
  if (Math.abs(previousValue) < 1e-12) {
    return { value: 0, status: "ok", message: "Converged" };
  }

  for (let idx = 1; idx < PROBE_RATES.length; idx += 1) {
    const rate = PROBE_RATES[idx];
    const value = npv(rate);
    if (!Number.isFinite(value)) {
      previousRate = rate;
      previousValue = value;
      continue;
    }
    if (value === 0) {
      return { value: rate, status: "ok", message: "Converged" };
    }
    if (Number.isFinite(previousValue) && (value < 0) !== (previousValue < 0)) {
      let low = previousRate;
      let high = rate;
      let lowValue = previousValue;
      if (low > high) {
        low = rate;
        high = previousRate;
        lowValue = value;
      }
      for (let i = 0; i < 160; i += 1) {
        const mid = low + (high - low) / 2;
        const midValue = npv(mid);
        if (midValue === 0) {
          low = mid;
          high = mid;
          break;
        }
        if ((midValue < 0) === (lowValue < 0)) {
          low = mid;
          lowValue = midValue;
        } else {
          high = mid;
        }
        if (Math.abs(high - low) <= 1e-10 * Math.max(1, Math.abs(mid))) {
          break;
        }
      }
      return { value: low + (high - low) / 2, status: "ok", message: "Converged" };
    }
    previousRate = rate;
    previousValue = value;
  }

  return { value: null, status: "invalid", message: "XIRR root could not be bracketed" };
}

function rangeCutoff(latestDate: string, rangeKey: RangeKey): string | null {
  const months = RANGE_MONTHS[rangeKey];
  if (!months) return null;
  const [year, month, day] = latestDate.split("-").map(Number);
  const targetMonth = new Date(Date.UTC(year, month - 1 - months, 1));
  const targetYear = targetMonth.getUTCFullYear();
  const targetMonthIndex = targetMonth.getUTCMonth();
  const lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

function filterSnapshots(snapshots: Snapshot[], rangeKey: RangeKey, startDate?: string, endDate?: string): Snapshot[] {
  const ordered = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  if (!startDate && !endDate) {
    const latest = ordered[ordered.length - 1];
    if (!latest) return [];
    const cutoff = rangeCutoff(latest.date, rangeKey);
    if (!cutoff) return ordered;
    const visible = ordered.filter((snap) => snap.date >= cutoff);
    const anchor = [...ordered].reverse().find((snap) => snap.date <= cutoff) ?? visible[0] ?? ordered[0];
    return anchor && !visible.some((snap) => snap.date === anchor.date) ? [anchor, ...visible] : visible;
  }
  return ordered.filter((snap) => {
    if (startDate && snap.date < startDate) return false;
    if (endDate && snap.date > endDate) return false;
    return true;
  });
}

function computeMarketPortfolio(snapshots: Snapshot[], rangeKey: RangeKey, startDate: string, endDate: string, assetKeys: readonly string[]): XirrLens {
  const flows: CashFlow[] = [];
  for (let i = 0; i < snapshots.length; i += 1) {
    const snap = snapshots[i];
    const prev = i > 0 ? snapshots[i - 1] : null;
    let delta = 0;
    for (const asset of assetKeys) {
      const invested = snap.investments?.[asset]?.invested ?? 0;
      delta += prev ? invested - (prev.investments?.[asset]?.invested ?? 0) : invested;
    }
    if (delta !== 0) {
      flows.push({ date: snap.date, ms: toMs(snap.date), amount: -delta });
    }
  }
  if (snapshots.length > 0) {
    const latest = snapshots[snapshots.length - 1];
    let current = 0;
    for (const asset of assetKeys) {
      current += latest.investments?.[asset]?.current ?? 0;
    }
    flows.push({ date: latest.date, ms: toMs(latest.date), amount: current });
  }
  const solved = solveXirr(flows);
  return {
    value: solved.value,
    status: solved.status,
    message: solved.message,
    rangeKey,
    startDate,
    endDate
  };
}

function computePerAsset(
  snapshots: Snapshot[],
  rangeKey: RangeKey,
  startDate: string,
  endDate: string,
  assetKeys: readonly string[]
): XirrLens & { perAsset: Record<string, XirrAsset> } {
  const perAsset: Record<string, XirrAsset> = {};
  for (const asset of assetKeys) {
    const flows: CashFlow[] = [];
    for (let i = 0; i < snapshots.length; i += 1) {
      const snap = snapshots[i];
      const value = snap.investments?.[asset]?.invested ?? 0;
      const invested = i > 0 ? value - (snapshots[i - 1].investments?.[asset]?.invested ?? 0) : value;
      if (invested !== 0) {
        flows.push({ date: snap.date, ms: toMs(snap.date), amount: -invested });
      }
    }
    let investedTotal = 0;
    let currentTotal = 0;
    if (snapshots.length > 0) {
      const last = snapshots[snapshots.length - 1].investments?.[asset];
      investedTotal = last?.invested ?? 0;
      currentTotal = last?.current ?? 0;
      flows.push({ date: snapshots[snapshots.length - 1].date, ms: toMs(snapshots[snapshots.length - 1].date), amount: currentTotal });
    }
    const solved = solveXirr(flows);
    perAsset[asset] = {
      value: solved.value,
      status: solved.status,
      message: solved.message,
      invested: investedTotal,
      current: currentTotal
    };
  }
  return {
    value: null,
    status: "ok",
    message: "Per-asset XIRR computed",
    perAsset,
    rangeKey,
    startDate,
    endDate
  };
}

export function computeXirr(
  dataset: Dataset,
  rangeKey: RangeKey = "ALL",
  startDate?: string,
  endDate?: string,
  assetKeys: readonly string[] = DEFAULT_ASSET_KEYS
): XirrResponse {
  const snapshots = filterSnapshots(dataset.snapshots, rangeKey, startDate, endDate);
  const start = snapshots[0]?.date ?? "";
  const end = snapshots[snapshots.length - 1]?.date ?? "";
  return {
    marketPortfolio: computeMarketPortfolio(snapshots, rangeKey, start, end, assetKeys),
    perAsset: computePerAsset(snapshots, rangeKey, start, end, assetKeys)
  };
}
