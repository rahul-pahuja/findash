import type { Goal } from "../lib/types";

export function projectedMonths(current: number, target: number, monthly: number, annualRate: number) {
  if (target <= current) return 0;
  if (monthly <= 0 || annualRate <= -1) return null;
  const rate = Math.pow(1 + annualRate, 1 / 12) - 1;
  let value = current;
  for (let month = 1; month <= 1200; month += 1) {
    value = value * (1 + rate) + monthly;
    if (value >= target) return month;
  }
  return null;
}

export interface EquityInflow {
  date: string;
  amount: number;
}

/**
 * Builds post-tax future equity inflows, applying optional annual return %
 * from latestDate to each vest/purchase date before tax.
 * For ESPP, only the post-tax discount gain is included (payroll deductions are
 * already reflected in regular capital pace).
 */
export function buildPostTaxEquityInflows(
  upcomingRsuEvents: EquityInflow[],
  esppNextPurchaseDate: string | null,
  esppDiscountGainPerOffering: number,
  esppOfferingMonths: number,
  rsuTaxPercent: number,
  esppTaxPercent: number,
  horizonMonths = 300,
  rsuAnnualReturnPercent = 0,
  esppAnnualReturnPercent = 0,
  asOfDate?: string
): EquityInflow[] {
  const inflows: EquityInflow[] = [];
  const rsuNetFactor = 1 - Math.min(100, Math.max(0, rsuTaxPercent)) / 100;
  const esppNetFactor = 1 - Math.min(100, Math.max(0, esppTaxPercent)) / 100;
  const rsuRate = rsuAnnualReturnPercent > -100 ? rsuAnnualReturnPercent / 100 : 0;
  const esppRate = esppAnnualReturnPercent > -100 ? esppAnnualReturnPercent / 100 : 0;
  const asOfMs = asOfDate ? Date.parse(`${asOfDate}T00:00:00Z`) : null;

  const yearsUntil = (date: string) => {
    if (asOfMs === null) return 0;
    const days = (Date.parse(`${date}T00:00:00Z`) - asOfMs) / 86_400_000;
    return days > 0 ? days / 365.25 : 0;
  };

  if (rsuNetFactor > 0) {
    for (const event of upcomingRsuEvents) {
      if (event.amount > 0) {
        const growth = rsuRate === 0 ? 1 : Math.pow(1 + rsuRate, yearsUntil(event.date));
        inflows.push({ date: event.date, amount: event.amount * growth * rsuNetFactor });
      }
    }
  }

  const netEsppGain = esppDiscountGainPerOffering * esppNetFactor;
  if (esppNextPurchaseDate && netEsppGain > 0 && esppOfferingMonths > 0) {
    const [sy, sm, sd] = esppNextPurchaseDate.split("-").map(Number);
    for (let offset = 0; offset <= horizonMonths; offset += esppOfferingMonths) {
      const total = sy * 12 + (sm - 1) + offset;
      const year = Math.floor(total / 12);
      const month = (total % 12) + 1;
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const day = Math.min(sd, maxDay);
      const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const growth = esppRate === 0 ? 1 : Math.pow(1 + esppRate, yearsUntil(date));
      inflows.push({ date, amount: netEsppGain * growth });
    }
  }

  return inflows.sort((a, b) => a.date.localeCompare(b.date));
}

export function projectedMonthsWithEquity(
  current: number,
  target: number,
  monthly: number,
  annualRate: number,
  latestDate: string,
  equityInflows: EquityInflow[]
) {
  if (target <= current) return 0;
  if ((monthly <= 0 && equityInflows.length === 0) || annualRate <= -1) return null;
  const [ly, lm] = latestDate.split("-").map(Number);
  const byMonth = new Map<number, number>();
  for (const inflow of equityInflows) {
    if (inflow.amount <= 0) continue;
    const [iy, im] = inflow.date.split("-").map(Number);
    const offset = Math.max(1, (iy - ly) * 12 + (im - lm));
    byMonth.set(offset, (byMonth.get(offset) ?? 0) + inflow.amount);
  }
  const rate = Math.pow(1 + annualRate, 1 / 12) - 1;
  let value = current;
  for (let month = 1; month <= 1200; month += 1) {
    value = value * (1 + rate) + monthly + (byMonth.get(month) ?? 0);
    if (value >= target) return month;
  }
  return null;
}

export function estimateDate(latestDate: string, months: number | null) {
  if (months === null) return null;
  const [year, month, day] = latestDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1 + months, day));
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(next);
}

export function estimateMonthYear(latestDate: string, months: number | null) {
  if (months === null) return null;
  const [year, month, day] = latestDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1 + months, day));
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }).format(next);
}

/**
 * Monthly contribution needed so that current capital, growing at the expected
 * annual return, reaches the target on the target date:
 *   required = (target − current × (1 + r)^t) / annuityFactor(r, t)
 * with r the expected annual return, t the years to the target date and
 * annuityFactor(r, t) the future value of ₹1 a month over t years.
 * Returns null when there is no target date in the future to solve for.
 */
export function requiredMonthlyAmount(current: number, target: number, annualRate: number, fromDate: string, targetDate: string): number | null {
  if (annualRate <= -1) return null;
  const days = (Date.parse(`${targetDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(days) || days <= 0) return null;
  const months = days / 30.4375;
  const monthlyRate = annualRate === 0 ? 0 : Math.pow(1 + annualRate, 1 / 12) - 1;
  const growth = Math.pow(1 + monthlyRate, months);
  const annuityFactor = monthlyRate === 0 ? months : (growth - 1) / monthlyRate;
  if (annuityFactor <= 0) return null;
  return (target - current * growth) / annuityFactor;
}

export type GoalStatusKind = "behind" | "on-track" | "ahead";
export interface GoalStatus { kind: GoalStatusKind; months: number; label: string }

/**
 * Compares the projected crossing with the target date in whole calendar
 * months. On track when the projected date lands on the target month; ahead
 * or behind by the month difference otherwise.
 */
export function goalStatus(projectedMonths: number, targetDate: string, latestDate: string): GoalStatus {
  const [targetYear, targetMonth] = targetDate.split("-").map(Number);
  const [latestYear, latestMonth] = latestDate.split("-").map(Number);
  const projectedTotal = latestYear * 12 + (latestMonth - 1) + Math.round(projectedMonths);
  const projectedYear = Math.floor(projectedTotal / 12);
  const projectedMonth = (projectedTotal % 12) + 1;
  const diff = (targetYear - projectedYear) * 12 + (targetMonth - projectedMonth);
  if (diff > 0) return { kind: "ahead", months: diff, label: `Ahead · ${diff} month${diff === 1 ? "" : "s"}` };
  if (diff < 0) return { kind: "behind", months: -diff, label: `Behind · ${-diff} month${diff === -1 ? "" : "s"}` };
  return { kind: "on-track", months: 0, label: "On track" };
}

export function pickNextGoal(goals: Goal[], netWorth: number) {
  const pending = goals.filter((goal) => goal.targetAmount > netWorth);
  const dated = pending
    .filter((goal): goal is Goal & { targetDate: string } => Boolean(goal.targetDate))
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  if (dated.length) return dated[0];
  return [...pending].sort((a, b) => a.targetAmount - b.targetAmount)[0] ?? null;
}

/**
 * Calculates the timing difference between when a goal was achieved and its
 * target date in calendar months. Returns early, late, on time, or plain Reached.
 */
export interface ProjectionPaceResult {
  amountPerMonth: number | null;
  source: "actual" | "estimated" | "none";
}

/**
 * Resolves the monthly pace used for goal projections.
 * - Uses measured capital pace whenever snapshot history provides one (even if <= 0).
 * - Falls back to estimated surplus (monthlyIncome - monthlyExpenses) only when
 *   there isn't enough snapshot history yet (pace6 === null) and surplus > 0.
 */
export function resolveProjectionPace(
  actualPacePerMonth: number | null,
  monthlyIncome: number | null,
  monthlyExpenses: number | null
): ProjectionPaceResult {
  if (actualPacePerMonth !== null) {
    return {
      amountPerMonth: actualPacePerMonth > 0 ? actualPacePerMonth : null,
      source: "actual"
    };
  }
  if (monthlyIncome !== null && monthlyExpenses !== null) {
    const surplus = monthlyIncome - monthlyExpenses;
    if (surplus > 0) {
      return { amountPerMonth: surplus, source: "estimated" };
    }
  }
  return { amountPerMonth: null, source: "none" };
}

export function reachedGoalStatus(reachedDate: string, targetDate?: string): { kind: "ahead" | "behind" | "on-track" | "muted"; months: number; label: string } {
  if (!targetDate) {
    return { kind: "ahead", months: 0, label: "Reached" };
  }
  const [targetYear, targetMonth] = targetDate.split("-").map(Number);
  const [reachedYear, reachedMonth] = reachedDate.split("-").map(Number);
  const diff = (targetYear - reachedYear) * 12 + (targetMonth - reachedMonth);
  if (diff > 0) {
    return { kind: "ahead", months: diff, label: `Reached · ${diff} month${diff === 1 ? "" : "s"} early` };
  }
  if (diff < 0) {
    const late = -diff;
    return { kind: "behind", months: late, label: `Reached · ${late} month${late === 1 ? "" : "s"} late` };
  }
  return { kind: "ahead", months: 0, label: "Reached · on time" };
}

