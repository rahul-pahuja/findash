import type {
  CompanyRecord,
  Dataset,
  EffectiveDatedAmount,
  Entry,
  EquityProfile,
  Goal,
  MarketAsset,
  Meta,
  OneOff,
  RsuGrant,
  RsuVestCadence,
  UserSettings
} from "../lib/types";

export const V3_SCHEMA_VERSION = 3;

export interface CompensationEntryV3 {
  from: string;
  annualBase?: number;
  annualBonus?: number;
  monthlyTakeHome?: number;
  note?: string;
}

export interface EsppPlanV3 {
  enabled: boolean;
  percentOfBase: number;
  discountPercent: number;
  offeringMonths: number;
  startDate?: string;
}

export interface RsuGrantV3 {
  id: string;
  label: string;
  grantDate: string;
  totalValue: number;
  cliffMonths: number;
  cliffPercent: number;
  vestCadence: RsuVestCadence;
  totalMonths: number;
}

export interface RoleV3 {
  id: string;
  name: string;
  kind: "company" | "self";
  startDate: string;
  endDate?: string;
  compensation?: CompensationEntryV3[];
  espp?: EsppPlanV3;
  rsuGrants?: RsuGrantV3[];
}

export interface SnapshotV3 {
  date: string;
  cash: { bank: number; sodexo: number };
  fixed: { stocksWallet: number; fd: number };
  investments: Record<string, MarketAsset>;
  oneOffs?: OneOff[];
  note?: string;
}

export interface DatasetV3 {
  schemaVersion: number;
  meta: Meta;
  snapshots: SnapshotV3[];
  career: {
    status: "salaried" | "self";
    roles: RoleV3[];
  };
  plan: {
    monthlyExpenses: Array<{ from: string; amount: number }>;
    emergencyFundMonths: number;
    expectedMarketReturn: number | null;
    showZeroReturnScenario: boolean;
    includeUpcomingEquity?: boolean;
    rsuTaxPercent?: number;
    esppTaxPercent?: number;
    rsuAnnualReturn?: number;
    esppAnnualReturn?: number;
    goals: Goal[];
  };
  preferences: {
    profileName: string;
    appearance: UserSettings["appearance"];
    numberFormat: UserSettings["numberFormat"];
    defaultLandingPage: UserSettings["defaultLandingPage"];
    hideAmountsByDefault: boolean;
    autoHideOnBlur: boolean;
    reminderDayOfMonth: number;
    notifications?: NonNullable<Dataset["preferences"]>["notifications"];
  };
}

export function isV3Dataset(input: unknown): input is DatasetV3 {
  if (!input || typeof input !== "object") return false;
  const raw = input as Record<string, unknown>;
  return (typeof raw.schemaVersion === "number" && raw.schemaVersion >= V3_SCHEMA_VERSION) || Array.isArray(raw.snapshots);
}

export function fromV3(v3: DatasetV3, defaultSettings: UserSettings): Dataset {
  const entries: Entry[] = (v3.snapshots ?? []).map((snap) => ({
    id: snap.date,
    date: snap.date,
    liquid: { bank: snap.cash?.bank ?? 0, sodexo: snap.cash?.sodexo ?? 0 },
    hardAssets: { stocksWallet: snap.fixed?.stocksWallet ?? 0, fd: snap.fixed?.fd ?? 0 },
    marketAssets: { ...(snap.investments ?? {}) },
    oneOffs: Array.isArray(snap.oneOffs) ? snap.oneOffs : [],
    expensesNote: snap.note ?? ""
  }));

  const status = v3.career?.status === "self" ? "self" : "salaried";
  const companies: CompanyRecord[] = [];
  const rsuGrants: RsuGrant[] = [];
  const incomeHistory: EffectiveDatedAmount[] = [];

  for (const role of v3.career?.roles ?? []) {
    const sortedComp = [...(role.compensation ?? [])].sort((a, b) => a.from.localeCompare(b.from));
    let latestBase = 0;
    let latestBonus = 0;
    for (const c of sortedComp) {
      if ((c.annualBase ?? 0) > 0) latestBase = c.annualBase!;
      if ((c.annualBonus ?? 0) > 0) latestBonus = c.annualBonus!;
      if ((c.monthlyTakeHome ?? 0) > 0) {
        incomeHistory.push({ from: c.from, monthlyAmount: c.monthlyTakeHome! });
      }
    }

    if (role.kind !== "self") {
      companies.push({
        id: role.id,
        name: role.name,
        startDate: role.startDate,
        ...(role.endDate ? { endDate: role.endDate } : {}),
        ...(latestBase > 0 ? { annualBaseSalary: latestBase } : {}),
        ...(latestBonus > 0 ? { annualBonus: latestBonus } : {}),
        ...((role.rsuGrants?.length ?? 0) > 0 ? { hasRsu: true } : {}),
        ...(role.espp ? { hasEspp: true } : {}),
        ...(role.espp
          ? {
              espp: {
                enabled: role.espp.enabled,
                percentOfBase: role.espp.percentOfBase,
                discountPercent: role.espp.discountPercent,
                offeringPeriodMonths: role.espp.offeringMonths,
                ...(role.espp.startDate ? { startDate: role.espp.startDate } : {})
              }
            }
          : {})
      });
    }

    for (const grant of role.rsuGrants ?? []) {
      rsuGrants.push({
        id: grant.id,
        label: grant.label,
        company: role.name,
        grantDate: grant.grantDate,
        totalValue: grant.totalValue,
        cliffMonths: grant.cliffMonths,
        cliffPercent: grant.cliffPercent,
        vestCadence: grant.vestCadence,
        totalMonths: grant.totalMonths
      });
    }
  }

  incomeHistory.sort((a, b) => a.from.localeCompare(b.from));
  const expenseHistory: EffectiveDatedAmount[] = (v3.plan?.monthlyExpenses ?? [])
    .map((exp) => ({ from: exp.from, monthlyAmount: exp.amount }))
    .sort((a, b) => a.from.localeCompare(b.from));

  const equityProfile: EquityProfile | undefined =
    status === "self" || companies.length > 0 || rsuGrants.length > 0
      ? {
          employmentType: status,
          ...(companies.length > 0 ? { companies } : {}),
          ...(rsuGrants.length > 0 ? { rsuGrants } : {})
        }
      : undefined;

  const prefs = v3.preferences;
  const plan = v3.plan;
  return {
    schemaVersion: 2,
    entries,
    meta: v3.meta,
    incomeHistory,
    expenseHistory,
    goals: Array.isArray(plan?.goals) ? plan.goals : [],
    settings: {
      profileName: prefs?.profileName ?? defaultSettings.profileName,
      appearance: prefs?.appearance ?? defaultSettings.appearance,
      numberFormat: prefs?.numberFormat ?? defaultSettings.numberFormat,
      defaultLandingPage: prefs?.defaultLandingPage ?? defaultSettings.defaultLandingPage,
      hideAmountsByDefault: prefs?.hideAmountsByDefault ?? defaultSettings.hideAmountsByDefault,
      autoHideOnBlur: prefs?.autoHideOnBlur ?? defaultSettings.autoHideOnBlur,
      reminderDayOfMonth: prefs?.reminderDayOfMonth ?? defaultSettings.reminderDayOfMonth,
      expectedMarketReturn: plan?.expectedMarketReturn ?? null,
      showZeroReturnScenario: plan?.showZeroReturnScenario ?? defaultSettings.showZeroReturnScenario,
      emergencyFundTargetMonths: plan?.emergencyFundMonths ?? defaultSettings.emergencyFundTargetMonths,
      ...(plan?.includeUpcomingEquity ? { includeUpcomingEquity: true } : {}),
      ...(plan?.rsuTaxPercent !== undefined ? { rsuTaxPercent: plan.rsuTaxPercent } : {}),
      ...(plan?.esppTaxPercent !== undefined ? { esppTaxPercent: plan.esppTaxPercent } : {}),
      ...(plan?.rsuAnnualReturn !== undefined ? { rsuAnnualReturn: plan.rsuAnnualReturn } : {}),
      ...(plan?.esppAnnualReturn !== undefined ? { esppAnnualReturn: plan.esppAnnualReturn } : {})
    },
    ...(equityProfile ? { equityProfile } : {}),
    preferences: { version: 2, notifications: prefs?.notifications ?? {} }
  };
}

export function toV3(data: Dataset): DatasetV3 {
  const snapshots: SnapshotV3[] = [...data.entries]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((entry) => {
      const investments: Record<string, MarketAsset> = {};
      for (const [key, value] of Object.entries(entry.marketAssets ?? {})) {
        if ((value?.invested ?? 0) === 0 && (value?.current ?? 0) === 0) continue;
        investments[key] = { invested: value.invested, current: value.current };
      }
      return {
        date: entry.date,
        cash: { bank: entry.liquid?.bank ?? 0, sodexo: entry.liquid?.sodexo ?? 0 },
        fixed: { stocksWallet: entry.hardAssets?.stocksWallet ?? 0, fd: entry.hardAssets?.fd ?? 0 },
        investments,
        ...(entry.oneOffs?.length ? { oneOffs: entry.oneOffs } : {}),
        ...(entry.expensesNote ? { note: entry.expensesNote } : {})
      };
    });

  const status = data.equityProfile?.employmentType === "self" ? "self" : "salaried";
  const roles: RoleV3[] = [];
  const roleByLowerName = new Map<string, number>();

  for (const co of data.equityProfile?.companies ?? []) {
    const role: RoleV3 = {
      id: co.id,
      name: co.name,
      kind: "company",
      startDate: co.startDate,
      ...(co.endDate ? { endDate: co.endDate } : {})
    };
    if ((co.annualBaseSalary ?? 0) > 0 || (co.annualBonus ?? 0) > 0) {
      role.compensation = [{
        from: co.startDate,
        ...(co.annualBaseSalary ? { annualBase: co.annualBaseSalary } : {}),
        ...(co.annualBonus ? { annualBonus: co.annualBonus } : {})
      }];
    }
    if (co.espp && (co.hasEspp || co.espp.enabled)) {
      role.espp = {
        enabled: co.espp.enabled,
        percentOfBase: co.espp.percentOfBase,
        discountPercent: co.espp.discountPercent,
        offeringMonths: co.espp.offeringPeriodMonths,
        ...(co.espp.startDate ? { startDate: co.espp.startDate } : {})
      };
    }
    roleByLowerName.set(co.name.trim().toLowerCase(), roles.length);
    roles.push(role);
  }

  const orphanGrants: RsuGrantV3[] = [];
  const findCurrentIdx = () => {
    let best = -1;
    let bestStart = "";
    roles.forEach((role, idx) => {
      if (role.kind !== "company" || role.endDate) return;
      if (best < 0 || role.startDate > bestStart) {
        best = idx;
        bestStart = role.startDate;
      }
    });
    return best;
  };

  for (const g of data.equityProfile?.rsuGrants ?? []) {
    const gv3: RsuGrantV3 = {
      id: g.id,
      label: g.label,
      grantDate: g.grantDate,
      totalValue: g.totalValue,
      cliffMonths: g.cliffMonths,
      cliffPercent: g.cliffPercent,
      vestCadence: g.vestCadence,
      totalMonths: g.totalMonths
    };
    const matchIdx = roleByLowerName.get((g.company ?? "").trim().toLowerCase());
    if (matchIdx !== undefined) {
      roles[matchIdx].rsuGrants = [...(roles[matchIdx].rsuGrants ?? []), gv3];
      continue;
    }
    const curIdx = findCurrentIdx();
    if (curIdx >= 0) {
      roles[curIdx].rsuGrants = [...(roles[curIdx].rsuGrants ?? []), gv3];
      continue;
    }
    orphanGrants.push(gv3);
  }
  if (orphanGrants.length > 0) {
    const earliest = orphanGrants.map((g) => g.grantDate).sort()[0];
    roles.push({
      id: "role-rsu-grants",
      name: "Equity grants",
      kind: "company",
      startDate: earliest,
      rsuGrants: orphanGrants
    });
  }

  const unmatchedIncome: CompensationEntryV3[] = [];
  for (const inc of data.incomeHistory ?? []) {
    let best = -1;
    let bestStart = "";
    roles.forEach((role, idx) => {
      if (!role.startDate || inc.from < role.startDate) return;
      if (role.endDate && inc.from > role.endDate) return;
      if (best < 0 || role.startDate > bestStart) {
        best = idx;
        bestStart = role.startDate;
      }
    });
    if (best >= 0) {
      const list = [...(roles[best].compensation ?? [])];
      const existing = list.find((item) => item.from === inc.from);
      if (existing) existing.monthlyTakeHome = inc.monthlyAmount;
      else list.push({ from: inc.from, monthlyTakeHome: inc.monthlyAmount });
      roles[best].compensation = list.sort((a, b) => a.from.localeCompare(b.from));
    } else {
      unmatchedIncome.push({ from: inc.from, monthlyTakeHome: inc.monthlyAmount });
    }
  }
  if (unmatchedIncome.length > 0) {
    unmatchedIncome.sort((a, b) => a.from.localeCompare(b.from));
    roles.push({
      id: "role-income-history",
      name: status === "self" ? "Self-employment" : "Other income",
      kind: "self",
      startDate: unmatchedIncome[0].from,
      compensation: unmatchedIncome
    });
  }

  return {
    schemaVersion: V3_SCHEMA_VERSION,
    meta: data.meta,
    snapshots,
    career: { status, roles },
    plan: {
      monthlyExpenses: [...(data.expenseHistory ?? [])]
        .sort((a, b) => a.from.localeCompare(b.from))
        .map((exp) => ({ from: exp.from, amount: exp.monthlyAmount })),
      emergencyFundMonths: data.settings.emergencyFundTargetMonths,
      expectedMarketReturn: data.settings.expectedMarketReturn,
      showZeroReturnScenario: data.settings.showZeroReturnScenario,
      ...(data.settings.includeUpcomingEquity ? { includeUpcomingEquity: true } : {}),
      ...(data.settings.rsuTaxPercent !== undefined ? { rsuTaxPercent: data.settings.rsuTaxPercent } : {}),
      ...(data.settings.esppTaxPercent !== undefined ? { esppTaxPercent: data.settings.esppTaxPercent } : {}),
      ...(data.settings.rsuAnnualReturn !== undefined ? { rsuAnnualReturn: data.settings.rsuAnnualReturn } : {}),
      ...(data.settings.esppAnnualReturn !== undefined ? { esppAnnualReturn: data.settings.esppAnnualReturn } : {}),
      goals: data.goals ?? []
    },
    preferences: {
      profileName: data.settings.profileName,
      appearance: data.settings.appearance,
      numberFormat: data.settings.numberFormat,
      defaultLandingPage: data.settings.defaultLandingPage,
      hideAmountsByDefault: data.settings.hideAmountsByDefault,
      autoHideOnBlur: data.settings.autoHideOnBlur,
      reminderDayOfMonth: data.settings.reminderDayOfMonth,
      notifications: data.preferences?.notifications ?? {}
    }
  };
}

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSortValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry === undefined) continue;
      out[key] = stableSortValue(entry);
    }
    return out;
  }
  return value;
}

export function canonicalDatasetKey(data: Dataset): string {
  return JSON.stringify(stableSortValue(toV3(data)));
}
