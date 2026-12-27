import type { Career, RoleRecord, RsuGrant, RsuVestCadence } from "../lib/types";

export interface VestEvent {
  date: string;
  amount: number;
  grantId: string;
  grantLabel: string;
  roleName: string;
  isCliff: boolean;
  isPast: boolean;
}

export interface RsuScheduleSummary {
  vestedToDate: number;
  unvestedTotal: number;
  next12Months: number;
  nextVest: VestEvent | null;
  events: VestEvent[];
  pastEvents: VestEvent[];
  upcomingEvents: VestEvent[];
}

export interface EsppProjection {
  enabled: boolean;
  roleName: string;
  monthlyContribution: number;
  annualContribution: number;
  perOfferingContribution: number;
  discountGainPerOffering: number;
  annualDiscountGain: number;
  completedPeriods: number;
  contributedToDate: number;
  nextPurchaseDate: string | null;
}

const CADENCE_MONTHS: Record<RsuVestCadence, number> = {
  monthly: 1,
  quarterly: 3,
  annual: 12
};

export function addMonthsClamped(date: string, monthsToAdd: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const total = year * 12 + (month - 1) + monthsToAdd;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

export function getLatestComp(role: RoleRecord): { annualBase: number; annualBonus: number; monthlyTakeHome: number } {
  const sorted = [...(role.compensation ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  let annualBase = 0;
  let annualBonus = 0;
  let monthlyTakeHome = 0;
  for (const item of sorted) {
    if ((item.annualBase ?? 0) > 0) annualBase = item.annualBase!;
    if ((item.annualBonus ?? 0) > 0) annualBonus = item.annualBonus!;
    if ((item.monthlyTakeHome ?? 0) > 0) monthlyTakeHome = item.monthlyTakeHome!;
  }
  return { annualBase, annualBonus, monthlyTakeHome };
}

export function getCurrentRole(career: Career | undefined): RoleRecord | null {
  const current = (career?.roles ?? [])
    .filter((role) => role.kind === "company" && !role.endDate)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  return current[0] ?? null;
}

export function sortRolesNewestFirst(roles: RoleRecord[] | undefined): RoleRecord[] {
  return [...(roles ?? [])].sort((a, b) => {
    const aCurrent = !a.endDate ? 1 : 0;
    const bCurrent = !b.endDate ? 1 : 0;
    if (aCurrent !== bCurrent) return bCurrent - aCurrent;
    return (b.endDate ?? b.startDate).localeCompare(a.endDate ?? a.startDate) || b.startDate.localeCompare(a.startDate);
  });
}

export function generateGrantSchedule(
  grant: RsuGrant,
  asOfDate: string,
  roleName = "",
  roleEndDate?: string
): VestEvent[] {
  if (!grant.grantDate || grant.totalValue <= 0 || grant.totalMonths <= 0) return [];
  const events: VestEvent[] = [];

  const cliffMonths = Math.max(0, Math.min(grant.cliffMonths, grant.totalMonths));
  const cliffPercent = Math.max(0, Math.min(grant.cliffPercent, 100));
  const hasCliff = cliffMonths > 0 && cliffPercent > 0;
  const cliffAmount = hasCliff ? grant.totalValue * (cliffPercent / 100) : 0;

  if (hasCliff) {
    const date = addMonthsClamped(grant.grantDate, cliffMonths);
    if (!roleEndDate || date <= roleEndDate) {
      events.push({
        date,
        amount: cliffAmount,
        grantId: grant.id,
        grantLabel: grant.label,
        roleName,
        isCliff: true,
        isPast: date <= asOfDate
      });
    }
  }

  const remainingAmount = Math.max(0, grant.totalValue - cliffAmount);
  const remainingMonths = grant.totalMonths - cliffMonths;
  const step = CADENCE_MONTHS[grant.vestCadence] ?? 12;
  const count = remainingMonths > 0 ? Math.floor(remainingMonths / step) : 0;

  if (remainingAmount > 0 && count > 0) {
    const perVest = remainingAmount / count;
    for (let i = 1; i <= count; i += 1) {
      const date = addMonthsClamped(grant.grantDate, cliffMonths + step * i);
      if (roleEndDate && date > roleEndDate) break;
      events.push({
        date,
        amount: perVest,
        grantId: grant.id,
        grantLabel: grant.label,
        roleName,
        isCliff: false,
        isPast: date <= asOfDate
      });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date) || a.grantLabel.localeCompare(b.grantLabel));
}

export function summarizeRsuForCareer(
  roles: RoleRecord[] | undefined,
  asOfDate: string
): RsuScheduleSummary {
  const events = (roles ?? [])
    .flatMap((role) =>
      (role.rsuGrants ?? []).flatMap((grant) =>
        generateGrantSchedule(grant, asOfDate, role.name, role.endDate)
      )
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.grantLabel.localeCompare(b.grantLabel));

  const pastEvents = events.filter((event) => event.isPast);
  const upcomingEvents = events.filter((event) => !event.isPast);
  const horizon = addMonthsClamped(asOfDate, 12);

  return {
    vestedToDate: pastEvents.reduce((sum, event) => sum + event.amount, 0),
    unvestedTotal: upcomingEvents.reduce((sum, event) => sum + event.amount, 0),
    next12Months: upcomingEvents
      .filter((event) => event.date <= horizon)
      .reduce((sum, event) => sum + event.amount, 0),
    nextVest: upcomingEvents[0] ?? null,
    events,
    pastEvents,
    upcomingEvents
  };
}

export function computeEsppProjection(role: RoleRecord | null | undefined, asOfDate: string): EsppProjection | null {
  const espp = role?.espp;
  if (!role || !espp || !espp.enabled) return null;

  const base = getLatestComp(role).annualBase;
  const percent = Math.max(0, Math.min(espp.percentOfBase, 100));
  const discount = Math.max(0, Math.min(espp.discountPercent, 99.99));
  const periodMonths = espp.offeringMonths > 0 ? espp.offeringMonths : 6;

  const annualContribution = base * (percent / 100);
  const monthlyContribution = annualContribution / 12;
  const perOfferingContribution = monthlyContribution * periodMonths;
  // Paying (100 - d) for 100 of stock yields a pre-tax gain of d / (100 - d) on cash paid.
  const discountFactor = discount > 0 ? discount / (100 - discount) : 0;
  const discountGainPerOffering = perOfferingContribution * discountFactor;
  const annualDiscountGain = annualContribution * discountFactor;

  const cutoff = role.endDate && role.endDate < asOfDate ? role.endDate : asOfDate;
  let completedPeriods = 0;
  let nextPurchaseDate: string | null = null;
  if (espp.startDate && /^\d{4}-\d{2}-\d{2}$/.test(espp.startDate)) {
    for (let index = 1; index <= 240; index += 1) {
      const purchaseDate = addMonthsClamped(espp.startDate, index * periodMonths);
      if (purchaseDate <= cutoff) {
        completedPeriods += 1;
      } else {
        if (!role.endDate) nextPurchaseDate = purchaseDate;
        break;
      }
    }
  }

  return {
    enabled: true,
    roleName: role.name,
    monthlyContribution,
    annualContribution,
    perOfferingContribution,
    discountGainPerOffering,
    annualDiscountGain,
    completedPeriods,
    contributedToDate: completedPeriods * perOfferingContribution,
    nextPurchaseDate
  };
}
