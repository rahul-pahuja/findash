import type {
  CompensationEntry,
  Dataset,
  EmploymentType,
  EsppPlan,
  ExpenseEntry,
  Goal,
  MarketAsset,
  Meta,
  OneOff,
  Preferences,
  RoleRecord,
  RsuGrant,
  Snapshot
} from "../lib/types";

export const SCHEMA_VERSION = 1;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const VALID_APPEARANCES = new Set(["light", "dark", "auto"]);
const VALID_NUMBER_FORMATS = new Set(["indian", "international"]);
const VALID_LANDING_PAGES = new Set(["dashboard", "snapshots", "analytics-overview", "plan"]);
const VALID_VEST_CADENCES = new Set(["monthly", "quarterly", "annual"]);

export const DEFAULT_PREFERENCES: Preferences = {
  profileName: "",
  appearance: "auto",
  numberFormat: "indian",
  defaultLandingPage: "dashboard",
  hideAmountsByDefault: false,
  autoHideOnBlur: false,
  reminderDayOfMonth: 1,
  notifications: {}
};

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

function finiteNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function createEmptyDataset(currency = "INR"): Dataset {
  return {
    schemaVersion: SCHEMA_VERSION,
    meta: { currency, created: "", lastUpdated: "" },
    snapshots: [],
    career: { status: "salaried", roles: [] },
    plan: {
      monthlyExpenses: [],
      emergencyFundMonths: 6,
      expectedMarketReturn: null,
      showZeroReturnScenario: true,
      goals: []
    },
    preferences: { ...DEFAULT_PREFERENCES, notifications: {} }
  };
}

function compactInvestments(raw: unknown): Record<string, MarketAsset> {
  const out: Record<string, MarketAsset> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const asset = value as Record<string, unknown>;
    const invested = finiteNumber(asset.invested);
    const current = finiteNumber(asset.current);
    if (invested === 0 && current === 0) continue;
    out[key] = { invested, current };
  }
  return out;
}

function normalizeSnapshot(raw: unknown): Snapshot {
  if (!raw || typeof raw !== "object") throw new Error("Invalid snapshot entry.");
  const snap = raw as Record<string, unknown>;
  const date = typeof snap.date === "string" ? snap.date.trim() : "";
  const cash = snap.cash && typeof snap.cash === "object" ? snap.cash as Record<string, unknown> : {};
  const fixed = snap.fixed && typeof snap.fixed === "object" ? snap.fixed as Record<string, unknown> : {};
  const oneOffs: OneOff[] = Array.isArray(snap.oneOffs)
    ? snap.oneOffs.map((item) => {
        const obj = item as Record<string, unknown>;
        return {
          id: typeof obj.id === "string" ? obj.id : "",
          type: obj.type === "inflow" ? "inflow" : "outflow",
          amount: finiteNumber(obj.amount),
          label: typeof obj.label === "string" ? obj.label : ""
        };
      })
    : [];
  const note = typeof snap.note === "string" ? snap.note : "";
  return {
    date,
    cash: { bank: finiteNumber(cash.bank), benefitCard: finiteNumber(cash.benefitCard) },
    fixed: { cashWallet: finiteNumber(fixed.cashWallet), fd: finiteNumber(fixed.fd) },
    investments: compactInvestments(snap.investments),
    ...(oneOffs.length > 0 ? { oneOffs } : {}),
    ...(note ? { note } : {})
  };
}

function normalizeCompensation(raw: unknown): CompensationEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      from: typeof item.from === "string" ? item.from : "",
      ...(item.annualBase !== undefined && finiteNumber(item.annualBase) > 0 ? { annualBase: finiteNumber(item.annualBase) } : {}),
      ...(item.annualBonus !== undefined && finiteNumber(item.annualBonus) > 0 ? { annualBonus: finiteNumber(item.annualBonus) } : {}),
      ...(item.monthlyTakeHome !== undefined && finiteNumber(item.monthlyTakeHome) > 0 ? { monthlyTakeHome: finiteNumber(item.monthlyTakeHome) } : {}),
      ...(typeof item.note === "string" && item.note ? { note: item.note } : {})
    }))
    .sort((a, b) => a.from.localeCompare(b.from));
}

function normalizeEspp(raw: unknown): EsppPlan | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const espp = raw as Record<string, unknown>;
  return {
    enabled: Boolean(espp.enabled),
    percentOfBase: finiteNumber(espp.percentOfBase),
    discountPercent: finiteNumber(espp.discountPercent),
    offeringMonths: finiteNumber(espp.offeringMonths),
    ...(typeof espp.startDate === "string" && espp.startDate ? { startDate: espp.startDate } : {})
  };
}

function normalizeRsuGrants(raw: unknown): RsuGrant[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : "",
      label: typeof item.label === "string" ? item.label : "",
      grantDate: typeof item.grantDate === "string" ? item.grantDate : "",
      totalValue: finiteNumber(item.totalValue),
      cliffMonths: finiteNumber(item.cliffMonths),
      cliffPercent: finiteNumber(item.cliffPercent),
      vestCadence: (VALID_VEST_CADENCES.has(String(item.vestCadence)) ? item.vestCadence : "annual") as RsuGrant["vestCadence"],
      totalMonths: finiteNumber(item.totalMonths)
    }));
}

function normalizeRoles(raw: unknown): RoleRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => {
      const compensation = normalizeCompensation(item.compensation);
      const espp = normalizeEspp(item.espp);
      const rsuGrants = normalizeRsuGrants(item.rsuGrants);
      return {
        id: typeof item.id === "string" ? item.id : "",
        name: typeof item.name === "string" ? item.name : "",
        kind: item.kind === "self" ? "self" : "company",
        startDate: typeof item.startDate === "string" ? item.startDate : "",
        ...(typeof item.endDate === "string" && item.endDate ? { endDate: item.endDate } : {}),
        ...(compensation.length > 0 ? { compensation } : {}),
        ...(espp ? { espp } : {}),
        ...(rsuGrants.length > 0 ? { rsuGrants } : {})
      };
    });
}

function normalizeExpenses(raw: unknown): ExpenseEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      from: typeof item.from === "string" ? item.from : "",
      amount: finiteNumber(item.amount)
    }))
    .sort((a, b) => a.from.localeCompare(b.from));
}

function normalizeGoals(raw: unknown): Goal[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : "",
      name: typeof item.name === "string" ? item.name : "",
      type: item.type === "long-term" ? "long-term" : "milestone",
      targetAmount: finiteNumber(item.targetAmount),
      ...(typeof item.targetDate === "string" && item.targetDate ? { targetDate: item.targetDate } : {}),
      createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : ""
    }));
}

/**
 * Normalizes a FinDash JSON payload into canonical schema v1.
 */
export function normalizeDataset(input: unknown): Dataset {
  if (!input || typeof input !== "object") {
    throw new Error("Invalid dataset format.");
  }
  const raw = input as Record<string, unknown>;
  const version = typeof raw.schemaVersion === "number" ? raw.schemaVersion : SCHEMA_VERSION;
  if (version !== SCHEMA_VERSION) {
    throw new Error(`Unsupported schema version ${version}. Expected v${SCHEMA_VERSION}.`);
  }
  if (!Array.isArray(raw.snapshots)) {
    throw new Error("Invalid dataset format: missing snapshots array.");
  }
  if (!raw.meta || typeof raw.meta !== "object") {
    throw new Error("Invalid dataset format: missing meta object.");
  }

  const rawMeta = raw.meta as Partial<Meta>;
  const meta: Meta = {
    currency: typeof rawMeta.currency === "string" && rawMeta.currency.trim() ? rawMeta.currency.trim() : "INR",
    created: typeof rawMeta.created === "string" ? rawMeta.created : "",
    lastUpdated: typeof rawMeta.lastUpdated === "string" ? rawMeta.lastUpdated : ""
  };

  const snapshots = raw.snapshots
    .map(normalizeSnapshot)
    .sort((a, b) => a.date.localeCompare(b.date));

  const rawCareer = raw.career && typeof raw.career === "object" ? raw.career as Record<string, unknown> : {};
  const status: EmploymentType = rawCareer.status === "self" ? "self" : "salaried";
  const roles = normalizeRoles(rawCareer.roles);

  const rawPlan = raw.plan && typeof raw.plan === "object" ? raw.plan as Record<string, unknown> : {};
  const rawPrefs = raw.preferences && typeof raw.preferences === "object" ? raw.preferences as Partial<Preferences> : {};

  const expectedMarketReturn =
    rawPlan.expectedMarketReturn === null || rawPlan.expectedMarketReturn === undefined
      ? null
      : finiteNumber(rawPlan.expectedMarketReturn);

  const reminderDay = Math.trunc(finiteNumber(rawPrefs.reminderDayOfMonth, DEFAULT_PREFERENCES.reminderDayOfMonth));
  const emergencyMonths = Math.trunc(finiteNumber(rawPlan.emergencyFundMonths, 6));

  return {
    schemaVersion: SCHEMA_VERSION,
    meta,
    snapshots,
    career: { status, roles },
    plan: {
      monthlyExpenses: normalizeExpenses(rawPlan.monthlyExpenses),
      emergencyFundMonths: emergencyMonths || 6,
      expectedMarketReturn,
      showZeroReturnScenario: typeof rawPlan.showZeroReturnScenario === "boolean" ? rawPlan.showZeroReturnScenario : true,
      ...(rawPlan.includeUpcomingEquity ? { includeUpcomingEquity: true } : {}),
      ...(rawPlan.rsuTaxPercent !== undefined ? { rsuTaxPercent: finiteNumber(rawPlan.rsuTaxPercent) } : {}),
      ...(rawPlan.esppTaxPercent !== undefined ? { esppTaxPercent: finiteNumber(rawPlan.esppTaxPercent) } : {}),
      ...(rawPlan.rsuAnnualReturn !== undefined ? { rsuAnnualReturn: finiteNumber(rawPlan.rsuAnnualReturn) } : {}),
      ...(rawPlan.esppAnnualReturn !== undefined ? { esppAnnualReturn: finiteNumber(rawPlan.esppAnnualReturn) } : {}),
      goals: normalizeGoals(rawPlan.goals)
    },
    preferences: {
      profileName: typeof rawPrefs.profileName === "string" ? rawPrefs.profileName : DEFAULT_PREFERENCES.profileName,
      appearance: VALID_APPEARANCES.has(String(rawPrefs.appearance)) ? rawPrefs.appearance! : DEFAULT_PREFERENCES.appearance,
      numberFormat: VALID_NUMBER_FORMATS.has(String(rawPrefs.numberFormat)) ? rawPrefs.numberFormat! : DEFAULT_PREFERENCES.numberFormat,
      defaultLandingPage: VALID_LANDING_PAGES.has(String(rawPrefs.defaultLandingPage)) ? rawPrefs.defaultLandingPage! : DEFAULT_PREFERENCES.defaultLandingPage,
      hideAmountsByDefault: Boolean(rawPrefs.hideAmountsByDefault),
      autoHideOnBlur: Boolean(rawPrefs.autoHideOnBlur),
      reminderDayOfMonth: reminderDay || DEFAULT_PREFERENCES.reminderDayOfMonth,
      notifications: rawPrefs.notifications && typeof rawPrefs.notifications === "object" ? { ...rawPrefs.notifications } : {}
    }
  };
}

export function validateDataset(data: Dataset): void {
  if (data.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Invalid schema version: ${data.schemaVersion}`);
  }
  if (!VALID_APPEARANCES.has(data.preferences.appearance)) {
    throw new Error("Invalid appearance setting.");
  }
  if (!VALID_NUMBER_FORMATS.has(data.preferences.numberFormat)) {
    throw new Error("Invalid number format setting.");
  }
  if (!VALID_LANDING_PAGES.has(data.preferences.defaultLandingPage)) {
    throw new Error("Invalid default landing page.");
  }
  if (data.preferences.reminderDayOfMonth < 1 || data.preferences.reminderDayOfMonth > 28) {
    throw new Error("Reminder day must be between 1 and 28.");
  }
  if (data.plan.emergencyFundMonths < 1) {
    throw new Error("Emergency fund months must be positive.");
  }
  if (data.plan.expectedMarketReturn !== null && data.plan.expectedMarketReturn <= -1) {
    throw new Error("Expected market return must be greater than -100%.");
  }
  if (data.plan.rsuTaxPercent !== undefined && (data.plan.rsuTaxPercent < 0 || data.plan.rsuTaxPercent > 100)) {
    throw new Error("RSU tax percent must be between 0 and 100.");
  }
  if (data.plan.esppTaxPercent !== undefined && (data.plan.esppTaxPercent < 0 || data.plan.esppTaxPercent > 100)) {
    throw new Error("ESPP tax percent must be between 0 and 100.");
  }
  if (data.plan.rsuAnnualReturn !== undefined && data.plan.rsuAnnualReturn <= -100) {
    throw new Error("RSU annual return must be greater than -100%.");
  }
  if (data.plan.esppAnnualReturn !== undefined && data.plan.esppAnnualReturn <= -100) {
    throw new Error("ESPP annual return must be greater than -100%.");
  }
  if (data.snapshots.length === 0) {
    throw new Error("Dataset must contain at least one snapshot.");
  }

  const seenDates = new Set<string>();
  for (const snap of data.snapshots) {
    if (!isValidDate(snap.date)) {
      throw new Error(`Invalid snapshot date: ${snap.date}`);
    }
    if (seenDates.has(snap.date)) {
      throw new Error(`Duplicate snapshot date: ${snap.date}`);
    }
    seenDates.add(snap.date);
    for (const [asset, value] of Object.entries(snap.investments ?? {})) {
      if (value.invested < 0 || value.current < 0) {
        throw new Error(`Investment values cannot be negative (${asset} on ${snap.date}).`);
      }
    }
    const seenOneOffs = new Set<string>();
    for (const oneOff of snap.oneOffs ?? []) {
      if (oneOff.type !== "inflow" && oneOff.type !== "outflow") {
        throw new Error("One-off type must be inflow or outflow.");
      }
      if (oneOff.amount <= 0 || !oneOff.label.trim()) {
        throw new Error("One-offs need a positive amount and label.");
      }
      if (!oneOff.id || seenOneOffs.has(oneOff.id)) {
        throw new Error("One-off IDs must be present and unique per snapshot.");
      }
      seenOneOffs.add(oneOff.id);
    }
  }

  const seenExpenses = new Set<string>();
  for (const exp of data.plan.monthlyExpenses) {
    if (!isValidDate(exp.from) || exp.amount < 0 || seenExpenses.has(exp.from)) {
      throw new Error(`Invalid or duplicate monthly expense date: ${exp.from}`);
    }
    seenExpenses.add(exp.from);
  }

  const seenGoals = new Set<string>();
  for (const goal of data.plan.goals) {
    if (!goal.id.trim() || seenGoals.has(goal.id) || !goal.name.trim() || goal.targetAmount <= 0 || !goal.createdAt || !goal.updatedAt) {
      throw new Error("Goals need a unique ID, name, type, and positive target.");
    }
    seenGoals.add(goal.id);
    if (goal.targetDate && !isValidDate(goal.targetDate)) {
      throw new Error(`Invalid goal target date: ${goal.targetDate}`);
    }
  }

  const seenRoles = new Set<string>();
  const seenGrants = new Set<string>();
  for (const role of data.career.roles) {
    if (!role.id.trim() || seenRoles.has(role.id) || !role.name.trim()) {
      throw new Error("Roles need unique IDs and names.");
    }
    seenRoles.add(role.id);
    if (!isValidDate(role.startDate)) {
      throw new Error(`Invalid start date for role ${role.id}`);
    }
    if (role.endDate) {
      if (!isValidDate(role.endDate)) {
        throw new Error(`Invalid end date for role ${role.id}`);
      }
      if (role.endDate < role.startDate) {
        throw new Error(`Role end date cannot precede start date (${role.name}).`);
      }
    }
    if (role.espp) {
      if (role.espp.percentOfBase < 0 || role.espp.percentOfBase > 100) {
        throw new Error("ESPP percent of base must be between 0 and 100.");
      }
      if (role.espp.discountPercent < 0 || role.espp.discountPercent >= 100) {
        throw new Error("ESPP discount percent must be between 0 and 100.");
      }
      if (role.espp.offeringMonths < 0) {
        throw new Error("ESPP offering period months cannot be negative.");
      }
      if (role.espp.startDate && !isValidDate(role.espp.startDate)) {
        throw new Error("Invalid ESPP start date.");
      }
    }
    for (const grant of role.rsuGrants ?? []) {
      if (!grant.id.trim() || seenGrants.has(grant.id) || !grant.label.trim()) {
        throw new Error("RSU grants need unique IDs and labels.");
      }
      seenGrants.add(grant.id);
      if (!isValidDate(grant.grantDate)) {
        throw new Error(`Invalid RSU grant date for ${grant.id}`);
      }
      if (grant.totalValue < 0 || grant.totalMonths <= 0) {
        throw new Error("RSU grant value cannot be negative and total months must be positive.");
      }
      if (grant.cliffMonths < 0 || grant.cliffMonths > grant.totalMonths) {
        throw new Error("RSU cliff months must be between 0 and total months.");
      }
      if (grant.cliffPercent < 0 || grant.cliffPercent > 100) {
        throw new Error("RSU cliff percent must be between 0 and 100.");
      }
      if (!VALID_VEST_CADENCES.has(grant.vestCadence)) {
        throw new Error("RSU vest cadence must be monthly, quarterly, or annual.");
      }
    }
  }
}

export function serializeDataset(data: Dataset): Dataset {
  const normalized = normalizeDataset(data);
  return {
    ...normalized,
    schemaVersion: SCHEMA_VERSION,
    snapshots: [...normalized.snapshots].sort((a, b) => a.date.localeCompare(b.date)),
    plan: {
      ...normalized.plan,
      monthlyExpenses: [...normalized.plan.monthlyExpenses].sort((a, b) => a.from.localeCompare(b.from))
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
  return JSON.stringify(stableSortValue(serializeDataset(data)));
}

/** Extracts sorted effective-dated monthly take-home income entries across all roles. */
export function getIncomeHistoryFromCareer(roles: RoleRecord[]): Array<{ from: string; monthlyAmount: number }> {
  const out: Array<{ from: string; monthlyAmount: number }> = [];
  for (const role of roles) {
    for (const comp of role.compensation ?? []) {
      if ((comp.monthlyTakeHome ?? 0) > 0) {
        out.push({ from: comp.from, monthlyAmount: comp.monthlyTakeHome! });
      }
    }
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}
