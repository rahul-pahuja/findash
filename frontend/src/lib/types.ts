export type RangeKey = "1M" | "3M" | "6M" | "1Y" | "3Y" | "5Y" | "ALL";

export type LandingPageKey = "dashboard" | "snapshots" | "analytics-overview" | "plan";
export type AppearancePreference = "light" | "dark" | "auto";
export type NumberFormatPreference = "indian" | "international";
export type RsuVestCadence = "monthly" | "quarterly" | "annual";
export type EmploymentType = "salaried" | "self";

export type NullableNumber = number | null;

export interface Meta {
  currency: string;
  created: string;
  lastUpdated: string;
}

export interface MarketAsset {
  invested: number;
  current: number;
}

export interface OneOff {
  id: string;
  type: "inflow" | "outflow";
  amount: number;
  label: string;
}

export interface Snapshot {
  date: string;
  cash: { bank: number; benefitCard: number };
  fixed: { cashWallet: number; fd: number };
  investments: Record<string, MarketAsset>;
  oneOffs?: OneOff[];
  note?: string;
}

export interface CompensationEntry {
  from: string;
  annualBase?: number;
  annualBonus?: number;
  monthlyTakeHome?: number;
  note?: string;
}

export interface EsppPlan {
  enabled: boolean;
  percentOfBase: number;
  discountPercent: number;
  offeringMonths: number;
  startDate?: string;
}

export interface RsuGrant {
  id: string;
  label: string;
  grantDate: string;
  totalValue: number;
  cliffMonths: number;
  cliffPercent: number;
  vestCadence: RsuVestCadence;
  totalMonths: number;
}

export interface RoleRecord {
  id: string;
  name: string;
  kind: "company" | "self";
  startDate: string;
  endDate?: string;
  compensation?: CompensationEntry[];
  espp?: EsppPlan;
  rsuGrants?: RsuGrant[];
}

export interface Career {
  status: EmploymentType;
  roles: RoleRecord[];
}

export interface ExpenseEntry {
  from: string;
  amount: number;
}

export interface Goal {
  id: string;
  name: string;
  type: "milestone" | "long-term";
  targetAmount: number;
  targetDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Plan {
  monthlyExpenses: ExpenseEntry[];
  emergencyFundMonths: number;
  expectedMarketReturn: number | null;
  showZeroReturnScenario: boolean;
  includeUpcomingEquity?: boolean;
  rsuTaxPercent?: number;
  esppTaxPercent?: number;
  rsuAnnualReturn?: number;
  esppAnnualReturn?: number;
  goals: Goal[];
}

export interface TourState {
  version: number;
  status: "pending" | "in_progress" | "completed" | "skipped";
  lastStepIndex: number;
  completedAt?: string;
  skippedAt?: string;
  snoozedUntil?: string;
}

export interface BackupMeta {
  lastExportedAt?: string;
  dismissedReminderAt?: string;
}

export interface NotificationPreferences {
  dismissedGoalPromptAt?: string;
  snoozedGoalPromptUntil?: string;
  dismissedGapMonth?: string;
}

export interface Preferences {
  profileName: string;
  appearance: AppearancePreference;
  numberFormat: NumberFormatPreference;
  defaultLandingPage: LandingPageKey;
  hideAmountsByDefault: boolean;
  autoHideOnBlur: boolean;
  reminderDayOfMonth: number;
  notifications?: NotificationPreferences;
}

export interface Dataset {
  schemaVersion: number;
  meta: Meta;
  snapshots: Snapshot[];
  career: Career;
  plan: Plan;
  preferences: Preferences;
}

export interface DerivedMetric {
  hardCapital: number;
  currentNetWorth: number;
  unrealizedGain: number;
  liquidBuffer: number;
  marketExposure: number;
  employerEquityExposure: number;
  netWorthAddition: number | null;
  allocationByAsset: Record<string, number>;
  monthLabel: string;
}

export interface SummaryMetric {
  rangeKey: RangeKey;
  entryCount: number;
  latestMonth: string;
  latestNetWorth: number;
  latestHardCapital: number;
  latestLiquidBuffer: number;
  latestEmployerEquityExposure: number;
  allocationByAsset: Record<string, number>;
  totalUnrealized: number;
}

export interface SyncMetadata {
  fileExists: boolean;
  fileUpdated: string;
  fileCurrency: string;
}

export interface DataResponse {
  dataset: Dataset;
  derived: Record<string, DerivedMetric>;
  visibleEntryIds: string[];
  summary: SummaryMetric;
  range: { key: RangeKey; label: string };
  sync: SyncMetadata;
}

export interface XirrLens {
  value: number | null;
  status: string;
  message: string;
  rangeKey: RangeKey;
  startDate: string;
  endDate: string;
}

export interface XirrAsset {
  value: number | null;
  status: string;
  message: string;
  invested: number;
  current: number;
}

export interface XirrResponse {
  marketPortfolio: XirrLens;
  perAsset: XirrLens & { perAsset: Record<string, XirrAsset> };
}

export interface ApiError {
  error: string;
}
