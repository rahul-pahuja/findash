import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dataset, Goal, NumberFormatPreference, RoleRecord, Snapshot } from "../lib/types";
import {
  SUPPORTED_CURRENCIES,
  formatCompactCurrency,
  formatCurrency,
  getCurrencySymbol,
  setCurrencyPreference,
  setNumberFormatPreference
} from "../utils/format";
import { requiredMonthlyAmount } from "../utils/goalProjection";
import { SCHEMA_VERSION, validateDataset } from "../utils/schema";
import { CompactCurrency } from "./CompactCurrency";
import { DatePickerModal } from "./DatePickerModal";
import { SwitchControl } from "./FormControls";
import { MobileOnboardingFlow } from "./MobileOnboardingFlow";

interface Props {
  onComplete: (dataset: Dataset, options: { startTour: boolean }) => void;
  onExploreDemo: () => void;
  onImport: () => void;
  demoLoading?: boolean;
}

type DesktopStep = "welcome" | "name" | "currency" | "snapshot" | "pace" | "goal" | "ready";

const WIZARD_STEPS: DesktopStep[] = ["name", "currency", "snapshot", "pace", "goal", "ready"];

const GOAL_PRESETS = [
  { id: "emergency", label: "Emergency fund", amount: 300_000, monthsAhead: 12, type: "milestone" as const },
  { id: "home", label: "Home down payment", amount: 2_000_000, monthsAhead: 36, type: "long-term" as const },
  { id: "milestone", label: "Next milestone", amount: 1_000_000, monthsAhead: 24, type: "milestone" as const },
  { id: "retirement", label: "Retirement", amount: 50_000_000, monthsAhead: 180, type: "long-term" as const },
  { id: "custom", label: "Custom", amount: 500_000, monthsAhead: 18, type: "milestone" as const }
];

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function addMonthsIso(months: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth() + months, 1));
  return d.toISOString().slice(0, 10);
}

function formatMonthYear(iso: string): string {
  if (!iso) return "Pick date";
  const [y, m] = iso.split("-").map(Number);
  if (!y || !m) return "Pick date";
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" }).format(new Date(y, m - 1, 1));
}

function formatOrdinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function parseAmount(raw: string): number {
  const parsed = Number(raw.replace(/[^\d.]/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function DesktopMoneyInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  autoFocus
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
  ariaLabel?: string;
  autoFocus?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const parsed = parseAmount(value);
  const hasValue = value.trim() !== "" && parsed > 0;
  const display = focused ? value : hasValue ? formatCurrency(parsed, false) : "";

  return (
    <input
      type="text"
      inputMode="decimal"
      className="dob-row-input is-numeric"
      aria-label={ariaLabel}
      placeholder={placeholder}
      autoFocus={autoFocus}
      value={display}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
    />
  );
}

function DesktopAmountRow({
  label,
  value,
  onChange,
  autoFocus
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <label className="dob-row">
      <span className="dob-row-label">{label}</span>
      <DesktopMoneyInput
        value={value}
        onChange={onChange}
        placeholder={`${getCurrencySymbol()}0`}
        ariaLabel={label}
        autoFocus={autoFocus}
      />
    </label>
  );
}

function DesktopInvestmentRow({
  label,
  current,
  invested,
  showInvested,
  onCurrentChange,
  onInvestedChange
}: {
  label: string;
  current: string;
  invested: string;
  showInvested: boolean;
  onCurrentChange: (val: string) => void;
  onInvestedChange: (val: string) => void;
}) {
  const currentNum = parseAmount(current);
  const investedPlaceholder = currentNum > 0 ? formatCurrency(currentNum, false) : `${getCurrencySymbol()}0`;
  return (
    <div className="dob-invest-row">
      <label className="dob-invest-main">
        <span className="dob-row-label">{label}</span>
        <DesktopMoneyInput
          value={current}
          onChange={onCurrentChange}
          placeholder={`${getCurrencySymbol()}0`}
          ariaLabel={`${label} current value`}
        />
      </label>
      {showInvested ? (
        <label className="dob-invest-sub">
          <span>Invested</span>
          <DesktopMoneyInput
            value={invested}
            onChange={onInvestedChange}
            placeholder={investedPlaceholder}
            ariaLabel={`${label} invested amount`}
          />
        </label>
      ) : null}
    </div>
  );
}

export function OnboardingFlow({ onComplete, onExploreDemo, onImport, demoLoading = false }: Props) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 760px)").matches : false
  );

  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  if (isMobile) {
    return (
      <MobileOnboardingFlow
        onComplete={onComplete}
        onImport={onImport}
        onExploreDemo={onExploreDemo}
        demoLoading={demoLoading}
      />
    );
  }

  return (
    <DesktopOnboardingFlow
      onComplete={onComplete}
      onExploreDemo={onExploreDemo}
      onImport={onImport}
      demoLoading={demoLoading}
    />
  );
}

function DesktopOnboardingFlow({ onComplete, onImport }: Props) {
  const [step, setStep] = useState<DesktopStep>("welcome");
  const [error, setError] = useState<string | null>(null);

  // Step 1: Name
  const [profileName, setProfileName] = useState("");

  // Step 2: Currency & metric system
  const [currency, setCurrency] = useState("USD");
  const [numberFormat, setNumberFormat] = useState<NumberFormatPreference>("international");

  // Step 3: First snapshot (matches mobile fields + optional FD/wallet & invested)
  const [bank, setBank] = useState("");
  const [mfCurrent, setMfCurrent] = useState("");
  const [mfInvested, setMfInvested] = useState("");
  const [npsCurrent, setNpsCurrent] = useState("");
  const [npsInvested, setNpsInvested] = useState("");
  const [stocksCurrent, setStocksCurrent] = useState("");
  const [stocksInvested, setStocksInvested] = useState("");
  const [cryptoCurrent, setCryptoCurrent] = useState("");
  const [cryptoInvested, setCryptoInvested] = useState("");
  const [showOther, setShowOther] = useState(false);
  const [showInvested, setShowInvested] = useState(false);
  const [fd, setFd] = useState("");
  const [cashWallet, setCashWallet] = useState("");

  // Step 4: Income & spending
  const [monthlyIncome, setMonthlyIncome] = useState("");
  const [monthlyExpenses, setMonthlyExpenses] = useState("");

  // Step 5: First goal (matches mobile presets & defaults)
  const [selectedPreset, setSelectedPreset] = useState<string>("emergency");
  const [goalName, setGoalName] = useState("Emergency fund");
  const [goalAmount, setGoalAmount] = useState("300000");
  const [goalDate, setGoalDate] = useState(() => addMonthsIso(12));
  const [goalSkipped, setGoalSkipped] = useState(false);
  const [goalDatePickerOpen, setGoalDatePickerOpen] = useState(false);
  const goalDateBtnRef = useRef<HTMLButtonElement>(null);

  // Step 6: Ready
  const [hideAmountsByDefault, setHideAmountsByDefault] = useState(false);
  const [reminderDay, setReminderDay] = useState(1);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderDayDraft, setReminderDayDraft] = useState(1);
  const [autoHideOnBlur, setAutoHideOnBlur] = useState(false);

  useEffect(() => {
    setError(null);
  }, [step]);

  useEffect(() => {
    setCurrencyPreference(currency);
  }, [currency]);

  useEffect(() => {
    setNumberFormatPreference(numberFormat);
  }, [numberFormat]);

  // Keep format helpers synchronized synchronously for live previews.
  setCurrencyPreference(currency);
  setNumberFormatPreference(numberFormat);
  const currencySymbol = getCurrencySymbol(currency);

  const bankVal = parseAmount(bank);
  const mfVal = parseAmount(mfCurrent);
  const npsVal = parseAmount(npsCurrent);
  const stocksVal = parseAmount(stocksCurrent);
  const cryptoVal = parseAmount(cryptoCurrent);
  const fdVal = parseAmount(fd);
  const cashWalletVal = parseAmount(cashWallet);

  const liquidTotal = bankVal + fdVal + cashWalletVal;
  const liveNetWorth = useMemo(
    () => liquidTotal + mfVal + npsVal + stocksVal + cryptoVal,
    [liquidTotal, mfVal, npsVal, stocksVal, cryptoVal]
  );

  const allocationItems = useMemo(() => {
    if (liveNetWorth <= 0) return [];
    return [
      { key: "mutualFunds", label: "Mutual funds", color: "var(--asset-mf)", value: mfVal },
      { key: "nps", label: "NPS", color: "var(--asset-nps)", value: npsVal },
      { key: "stockMarket", label: "Stocks", color: "var(--asset-stocks)", value: stocksVal },
      { key: "crypto", label: "Crypto", color: "var(--asset-crypto)", value: cryptoVal },
      { key: "cash", label: "Cash", color: "var(--asset-liquid)", value: liquidTotal }
    ]
      .filter((item) => item.value > 0)
      .map((item) => ({
        ...item,
        pct: Math.round((item.value / liveNetWorth) * 100)
      }))
      .sort((a, b) => b.value - a.value);
  }, [liveNetWorth, mfVal, npsVal, stocksVal, cryptoVal, liquidTotal]);

  const incomeVal = parseAmount(monthlyIncome);
  const expensesVal = parseAmount(monthlyExpenses);
  const runwayMonths = expensesVal > 0 ? liquidTotal / expensesVal : null;

  const targetVal = parseAmount(goalAmount);
  const goalProgressPct = targetVal > 0 ? Math.min(100, Math.round((liveNetWorth / targetVal) * 100)) : 0;
  const goalRemaining = Math.max(0, targetVal - liveNetWorth);
  const todayIso = localToday();
  const requiredMonthly =
    !goalSkipped && targetVal > 0 && goalDate
      ? requiredMonthlyAmount(liveNetWorth, targetVal, 0, todayIso, goalDate)
      : null;

  const displayName = profileName.trim();
  const hasSnapshotData = liveNetWorth > 0;
  const progressStepIndex = WIZARD_STEPS.indexOf(step);

  const canContinueName = displayName.length > 0;
  const canContinueSnapshot = liveNetWorth > 0;
  const canContinuePace = incomeVal > 0 && expensesVal > 0;
  const canCreateGoal =
    (selectedPreset !== "custom" || goalName.trim().length > 0) &&
    targetVal > 0 &&
    Boolean(goalDate);

  function selectPreset(presetId: string) {
    const preset = GOAL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPreset(preset.id);
    setGoalName(preset.id === "custom" ? "" : preset.label);
    setGoalAmount(String(preset.amount));
    setGoalDate(addMonthsIso(preset.monthsAhead));
    setGoalSkipped(false);
  }

  function buildHolding(currentRaw: string, investedRaw: string) {
    const current = parseAmount(currentRaw);
    const invested = investedRaw.trim() === "" ? current : parseAmount(investedRaw);
    if (current <= 0 && invested <= 0) return null;
    return { invested, current };
  }

  function finish(startTour: boolean) {
    const today = localToday();
    const investments: Snapshot["investments"] = {};
    const mf = buildHolding(mfCurrent, mfInvested);
    const nps = buildHolding(npsCurrent, npsInvested);
    const stk = buildHolding(stocksCurrent, stocksInvested);
    const cry = buildHolding(cryptoCurrent, cryptoInvested);

    if (mf) investments.mutualFunds = mf;
    if (nps) investments.nps = nps;
    if (stk) investments.stockMarket = stk;
    if (cry) investments.crypto = cry;

    const snapshot: Snapshot = {
      date: today,
      cash: { bank: bankVal, benefitCard: 0 },
      fixed: { fd: fdVal, cashWallet: cashWalletVal },
      investments
    };

    const roles: RoleRecord[] = incomeVal > 0
      ? [{
          id: "role-primary",
          name: "Primary role",
          kind: "company",
          startDate: today,
          compensation: [{ from: today, monthlyTakeHome: incomeVal }]
        }]
      : [];

    const nowIso = new Date().toISOString();
    const presetObj = GOAL_PRESETS.find((p) => p.id === selectedPreset);
    const goals: Goal[] = !goalSkipped && targetVal > 0
      ? [{
          id: typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function"
            ? globalThis.crypto.randomUUID()
            : `goal-${Date.now()}`,
          name: goalName.trim() || presetObj?.label || "First goal",
          type: presetObj?.type ?? "milestone",
          targetAmount: targetVal,
          ...(goalDate ? { targetDate: goalDate } : {}),
          createdAt: nowIso,
          updatedAt: nowIso
        }]
      : [];

    const dataset: Dataset = {
      schemaVersion: SCHEMA_VERSION,
      meta: { currency, created: today, lastUpdated: today },
      snapshots: [snapshot],
      career: { status: "salaried", roles },
      plan: {
        monthlyExpenses: expensesVal > 0 ? [{ from: today, amount: expensesVal }] : [],
        emergencyFundMonths: 6,
        expectedMarketReturn: null,
        showZeroReturnScenario: true,
        goals
      },
      preferences: {
        profileName: displayName,
        appearance: "auto",
        numberFormat,
        defaultLandingPage: "dashboard",
        hideAmountsByDefault,
        autoHideOnBlur,
        reminderDayOfMonth: Math.min(28, Math.max(1, reminderDay)),
        notifications: {}
      }
    };

    try {
      validateDataset(dataset);
      onComplete(dataset, { startTour });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your setup. Please check your entries.");
    }
  }

  const goalStatusLabel = useMemo(() => {
    if (goalProgressPct >= 100) return "Reached";
    if (requiredMonthly !== null && incomeVal > 0 && expensesVal >= 0) {
      const monthlySurplus = incomeVal - expensesVal;
      if (monthlySurplus >= requiredMonthly) return "On track";
      if (monthlySurplus > 0) return "Tight pace";
    }
    if (requiredMonthly !== null && requiredMonthly > 0) return "On track";
    return "Draft";
  }, [goalProgressPct, requiredMonthly, incomeVal, expensesVal]);

  return (
    <div className="dob-shell page-enter">
      {/* LEFT PANE */}
      <section className="dob-left">
        <div className="dob-left-top">
          <div className="dob-brand">
            <span className="brand-mark" aria-hidden="true"><i /><i /></span>
          </div>

          {step !== "welcome" ? (
            <div className="dob-progress" aria-label={`Step ${progressStepIndex + 1} of ${WIZARD_STEPS.length}`}>
              {WIZARD_STEPS.map((s, idx) => (
                <span
                  key={s}
                  className={`dob-progress-seg${idx <= progressStepIndex ? " is-filled" : ""}`}
                />
              ))}
            </div>
          ) : null}
        </div>

        <div className="dob-left-body">
          {error ? <p className="dob-error" role="alert">{error}</p> : null}

          {step === "welcome" ? (
            <div className="dob-step dob-step-welcome">
              <h1 className="dob-title dob-title-hero">Your money, one snapshot at a time.</h1>
              <ul className="mob-ob-checklist dob-checklist-mobile">
                <li><span aria-hidden="true">✓</span> Two minutes a month</li>
                <li><span aria-hidden="true">✓</span> See what you added and what markets did</li>
                <li><span aria-hidden="true">✓</span> Stays on this device</li>
              </ul>
            </div>
          ) : null}

          {step === "name" ? (
            <div className="dob-step">
              <h1 className="dob-title">What should we call you?</h1>
              <p className="dob-subtitle">Only used for your greeting.</p>

              <div className="dob-group">
                <label className="dob-group-row" htmlFor="dob-name-input">
                  <span>Your name</span>
                  <input
                    id="dob-name-input"
                    type="text"
                    className="dob-row-input"
                    placeholder="Your name"
                    autoComplete="given-name"
                    autoFocus
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && canContinueName) setStep("currency");
                    }}
                  />
                </label>
              </div>
            </div>
          ) : null}

          {step === "currency" ? (
            <div className="dob-step">
              <h1 className="dob-title">Pick your currency and units.</h1>
              <p className="dob-subtitle">Shown across Snapshots, Goals, and your dashboard.</p>

              <div className="dob-group">
                <label className="dob-group-row" htmlFor="dob-currency">
                  <span>Currency</span>
                  <select
                    id="dob-currency"
                    className="dob-select"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {SUPPORTED_CURRENCIES.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.code} ({item.symbol}) · {item.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="dob-group-row">
                  <span>Metric system</span>
                  <div className="snapshot-filters dob-inline-filters" role="group" aria-label="Metric system">
                    <button
                      type="button"
                      className={numberFormat === "indian" ? "is-selected" : undefined}
                      onClick={() => setNumberFormat("indian")}
                    >
                      Lakh / Cr
                    </button>
                    <button
                      type="button"
                      className={numberFormat === "international" ? "is-selected" : undefined}
                      onClick={() => setNumberFormat("international")}
                    >
                      K / M / B
                    </button>
                  </div>
                </div>

                <div className="dob-group-row">
                  <span>Preview</span>
                  <strong>{formatCurrency(12_500_000, false)} · {formatCompactCurrency(12_500_000, false)}</strong>
                </div>
              </div>
            </div>
          ) : null}

          {step === "snapshot" ? (
            <div className="dob-step">
              <h1 className="dob-title">Add what you have today.</h1>
              <p className="dob-subtitle">Rough numbers are fine. You can edit them any time.</p>

              <div className="dob-field-list">
                <DesktopAmountRow label="Bank balance" value={bank} onChange={setBank} autoFocus />
                <DesktopInvestmentRow label="Mutual funds" current={mfCurrent} invested={mfInvested} showInvested={showInvested} onCurrentChange={setMfCurrent} onInvestedChange={setMfInvested} />
                <DesktopInvestmentRow label="NPS" current={npsCurrent} invested={npsInvested} showInvested={showInvested} onCurrentChange={setNpsCurrent} onInvestedChange={setNpsInvested} />
                <DesktopInvestmentRow label="Stocks" current={stocksCurrent} invested={stocksInvested} showInvested={showInvested} onCurrentChange={setStocksCurrent} onInvestedChange={setStocksInvested} />
                <DesktopInvestmentRow label="Crypto" current={cryptoCurrent} invested={cryptoInvested} showInvested={showInvested} onCurrentChange={setCryptoCurrent} onInvestedChange={setCryptoInvested} />
                {showOther ? (
                  <>
                    <DesktopAmountRow label="Fixed deposit" value={fd} onChange={setFd} />
                    <DesktopAmountRow label="Cash wallet" value={cashWallet} onChange={setCashWallet} />
                  </>
                ) : null}
              </div>

              <div className="mob-ob-inline-links">
                {!showOther ? (
                  <button type="button" className="mob-ob-inline-link" onClick={() => setShowOther(true)}>
                    + Fixed deposit or other
                  </button>
                ) : null}
                <button type="button" className="mob-ob-inline-link" onClick={() => setShowInvested((v) => !v)}>
                  {showInvested ? "Hide invested amounts" : "+ Add invested amounts"}
                </button>
              </div>
            </div>
          ) : null}

          {step === "pace" ? (
            <div className="dob-step">
              <h1 className="dob-title">Unlock your pace.</h1>
              <p className="dob-subtitle">Gives you savings rate and emergency runway.</p>

              <div className="dob-group">
                <label className="dob-group-row">
                  <span>Monthly take-home</span>
                  <DesktopMoneyInput
                    value={monthlyIncome}
                    onChange={setMonthlyIncome}
                    placeholder={`${currencySymbol} Amount`}
                    ariaLabel="Monthly take-home"
                    autoFocus
                  />
                </label>
                <label className="dob-group-row">
                  <span>Monthly expenses</span>
                  <DesktopMoneyInput
                    value={monthlyExpenses}
                    onChange={setMonthlyExpenses}
                    placeholder={`${currencySymbol} Amount`}
                    ariaLabel="Monthly expenses"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {step === "goal" ? (
            <div className="dob-step">
              <h1 className="dob-title">What are you building towards?</h1>
              <p className="dob-subtitle">Optional. Pick one or add goals later.</p>

              <div className="dob-preset-pills" role="group" aria-label="Goal presets">
                {GOAL_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`dob-preset-pill${selectedPreset === preset.id ? " is-active" : ""}`}
                    onClick={() => selectPreset(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="dob-group">
                {selectedPreset === "custom" ? (
                  <label className="dob-group-row">
                    <span>Goal name</span>
                    <input
                      type="text"
                      className="dob-row-input"
                      placeholder="e.g. Europe trip"
                      value={goalName}
                      onChange={(e) => {
                        setGoalName(e.target.value);
                        setGoalSkipped(false);
                      }}
                    />
                  </label>
                ) : null}

                <label className="dob-group-row">
                  <span>Target amount</span>
                  <DesktopMoneyInput
                    value={goalAmount}
                    onChange={(val) => {
                      setGoalAmount(val);
                      setGoalSkipped(false);
                    }}
                    placeholder={formatCurrency(300_000, false)}
                    ariaLabel="Target amount"
                  />
                </label>

                <button
                  ref={goalDateBtnRef}
                  type="button"
                  className="dob-group-row dob-row-button"
                  onClick={() => setGoalDatePickerOpen(true)}
                >
                  <span>Target date</span>
                  <span className="dob-row-value">
                    {formatMonthYear(goalDate)} <span aria-hidden="true">›</span>
                  </span>
                </button>
              </div>
            </div>
          ) : null}

          {step === "ready" ? (
            <div className="dob-step">
              <h1 className="dob-title">You&apos;re set.</h1>
              <p className="dob-subtitle">Your first snapshot is saved.</p>

              <div className="dob-group">
                <div className="dob-group-row">
                  <span>First snapshot</span>
                  <strong>Today</strong>
                </div>
                <div className="dob-group-row">
                  <span>Goal</span>
                  <strong>{goalSkipped ? "None yet" : (goalName.trim() || "Emergency fund")}</strong>
                </div>
                <button
                  type="button"
                  className="dob-group-row dob-row-button"
                  onClick={() => {
                    setReminderDayDraft(reminderDay);
                    setReminderModalOpen(true);
                  }}
                >
                  <span>Snapshot reminder</span>
                  <strong>{formatOrdinal(reminderDay)} of month ›</strong>
                </button>
              </div>

              <div className="dob-group dob-switch-group">
                <SwitchControl
                  label="Hide amounts by default"
                  checked={hideAmountsByDefault}
                  onChange={setHideAmountsByDefault}
                />
                <SwitchControl
                  label="Hide amounts when app loses focus"
                  checked={autoHideOnBlur}
                  onChange={setAutoHideOnBlur}
                />
              </div>
            </div>
          ) : null}
        </div>

        {/* Bottom action bar */}
        <footer className="dob-left-footer">
          {step === "welcome" ? (
            <>
              <button type="button" className="dob-btn-primary" onClick={() => setStep("name")}>
                Start fresh
              </button>
              <button type="button" className="dob-btn-muted" onClick={onImport}>
                Import backup
              </button>
            </>
          ) : null}

          {step === "name" ? (
            <button
              type="button"
              className={canContinueName ? "dob-btn-primary" : "dob-btn-muted"}
              disabled={!canContinueName}
              onClick={() => setStep("currency")}
            >
              Continue
            </button>
          ) : null}

          {step === "currency" ? (
            <button type="button" className="dob-btn-primary" onClick={() => setStep("snapshot")}>
              Continue
            </button>
          ) : null}

          {step === "snapshot" ? (
            <button
              type="button"
              className={canContinueSnapshot ? "dob-btn-primary" : "dob-btn-muted"}
              disabled={!canContinueSnapshot}
              onClick={() => setStep("pace")}
            >
              Continue
            </button>
          ) : null}

          {step === "pace" ? (
            <button
              type="button"
              className={canContinuePace ? "dob-btn-primary" : "dob-btn-muted"}
              disabled={!canContinuePace}
              onClick={() => setStep("goal")}
            >
              Continue
            </button>
          ) : null}

          {step === "goal" ? (
            <>
              <button
                type="button"
                className={canCreateGoal ? "dob-btn-primary" : "dob-btn-muted"}
                disabled={!canCreateGoal}
                onClick={() => {
                  setGoalSkipped(false);
                  setStep("ready");
                }}
              >
                Create goal
              </button>
              <button
                type="button"
                className="dob-btn-link"
                onClick={() => {
                  setGoalSkipped(true);
                  setStep("ready");
                }}
              >
                Skip
              </button>
            </>
          ) : null}

          {step === "ready" ? (
            <>
              <button
                type="button"
                className="dob-btn-primary"
                onClick={() => finish(true)}
              >
                Take the 30-second tour
              </button>
              <button
                type="button"
                className="dob-btn-muted"
                onClick={() => finish(false)}
              >
                Explore on my own
              </button>
            </>
          ) : null}
        </footer>
      </section>

      {/* RIGHT PANE — Live Preview */}
      <aside className="dob-right" aria-label="Live preview">
        <div className="dob-preview-stage">
          {step === "welcome" ? (
            <div className="dob-card">
              <span className="dob-card-label">Net worth</span>
              <strong className="dob-card-hero dob-welcome-headline">
                One clear timeline
              </strong>
              <p className="dob-card-caption">
                Track cash, investments, and goals in your own currency and units.
              </p>
              <svg className="dob-sparkline" viewBox="0 0 360 112" fill="none" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <linearGradient id="dobSparkFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--action)" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="var(--action)" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <path
                  d="M0 98 L 62 84 L 124 72 L 190 54 L 246 34 L 298 14 L 360 22 L 360 112 L 0 112 Z"
                  fill="url(#dobSparkFill)"
                />
                <path
                  d="M0 98 L 62 84 L 124 72 L 190 54 L 246 34 L 298 14 L 360 22"
                  stroke="var(--action)"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
              <div className="dob-welcome-footer-row">
                <div className="snapshot-filters dob-inline-filters" role="group" aria-label="Number format">
                  <button
                    type="button"
                    className={numberFormat === "indian" ? "is-selected" : undefined}
                    onClick={() => setNumberFormat("indian")}
                  >
                    Lakh / Cr
                  </button>
                  <button
                    type="button"
                    className={numberFormat === "international" ? "is-selected" : undefined}
                    onClick={() => setNumberFormat("international")}
                  >
                    K / M / B
                  </button>
                </div>
                <span className="dob-welcome-note">Any currency · On-device only</span>
              </div>
            </div>
          ) : null}

          {step === "name" ? (
            <div className="dob-preview-stack">
              <p className="dob-preview-greeting">
                {getGreeting()}{displayName ? `, ${displayName}` : ""}
              </p>
              <div className="dob-card">
                <span className="dob-card-label">Net worth</span>
                <strong className="dob-card-hero dob-card-hero-muted">{currencySymbol}—</strong>
                <p className="dob-card-caption">Your first snapshot fills this in.</p>
              </div>
            </div>
          ) : null}

          {step === "currency" ? (
            <div className="dob-card">
              <span className="dob-card-label">Formatting preview</span>
              <CompactCurrency value={12_500_000} masked={false} className="dob-card-hero" />
              <div className="allocation-data-list dob-preview-list">
                <div className="allocation-data-row dob-preview-row">
                  <span>Full amount</span>
                  <b>{formatCurrency(12_500_000, false)}</b>
                </div>
                <div className="allocation-data-row dob-preview-row">
                  <span>Compact view</span>
                  <b>{formatCompactCurrency(12_500_000, false)}</b>
                </div>
                <div className="allocation-data-row dob-preview-row">
                  <span>Smaller amount</span>
                  <b>{formatCompactCurrency(250_000, false)}</b>
                </div>
              </div>
            </div>
          ) : null}

          {step === "snapshot" ? (
            <div className="dob-card">
              <span className="dob-card-label">Net worth</span>
              <CompactCurrency value={hasSnapshotData ? liveNetWorth : 0} masked={false} className="dob-card-hero" />

              {hasSnapshotData ? (
                <>
                  <div className="allocation-stacked-bar">
                    {allocationItems.map((item) => (
                      <span
                        key={item.key}
                        style={{ flexGrow: Math.max(item.pct, 1), background: item.color }}
                      />
                    ))}
                  </div>
                  <div className="allocation-data-list">
                    {allocationItems.map((item) => (
                      <div key={item.key} className="allocation-data-row dob-alloc-data-row">
                        <span className="allocation-name">
                          <i style={{ background: item.color }} />
                          <span>{item.label}</span>
                        </span>
                        <strong>{formatCompactCurrency(item.value, false)}</strong>
                        <b>{item.pct}%</b>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="dob-card-caption">Enter your balances to see your allocation live.</p>
              )}
            </div>
          ) : null}

          {step === "pace" ? (
            <div className="dob-preview-stack">
              <div className="dob-card">
                <span className="dob-card-label">Emergency runway</span>
                <strong className="dob-card-hero">
                  {runwayMonths !== null ? runwayMonths.toFixed(1) : "—"}
                  {runwayMonths !== null ? <span className="dob-card-unit">months</span> : null}
                </strong>
                <p className="dob-card-caption">
                  {runwayMonths !== null
                    ? `${formatCompactCurrency(liquidTotal, false)} cash ÷ ${formatCurrency(expensesVal, false)} a month`
                    : "Enter monthly expenses to calculate your runway."}
                </p>
              </div>

              <div className="dob-card dob-card-compact">
                <span className="dob-card-label">Savings rate</span>
                <p className="dob-card-caption">Appears after your second snapshot.</p>
              </div>
            </div>
          ) : null}

          {step === "goal" ? (
            <div className="goal-tile dob-goal-tile">
              <div className="dob-goal-card-top">
                <span className="goal-tile-name">
                  {goalName.trim() || "Your goal"}
                </span>
                <span className="dob-goal-badge">{goalStatusLabel}</span>
              </div>

              <div className="goal-tile-amount">
                <CompactCurrency value={targetVal > 0 ? targetVal : 0} masked={false} />
              </div>

              <div className="goal-progress-track">
                <span style={{ width: `${goalProgressPct}%` }} />
              </div>

              <div className="goal-progress-labels">
                <strong>{goalProgressPct}% there</strong>
                <span>{formatCompactCurrency(goalRemaining, false)} to go</span>
              </div>

              <p className="goal-tile-copy">
                {requiredMonthly !== null && requiredMonthly > 0
                  ? `Needs about ${formatCompactCurrency(Math.ceil(requiredMonthly), false)} a month by ${formatMonthYear(goalDate)}, with no market growth.`
                  : goalProgressPct >= 100
                    ? "Your current net worth already covers this goal."
                    : "Set a target amount and date to see your monthly pace."}
              </p>
            </div>
          ) : null}

          {step === "ready" ? (
            <div className="dob-preview-stack">
              <p className="dob-preview-greeting">
                {getGreeting()}{displayName ? `, ${displayName}` : ""}
              </p>

              <div className="dob-card">
                <span className="dob-card-label">Net worth</span>
                <CompactCurrency value={hasSnapshotData ? liveNetWorth : 0} masked={false} className="dob-card-hero" />

                {hasSnapshotData ? (
                  <>
                    <div className="allocation-stacked-bar">
                      {allocationItems.map((item) => (
                        <span
                          key={item.key}
                          style={{ flexGrow: Math.max(item.pct, 1), background: item.color }}
                        />
                      ))}
                    </div>
                    <div className="allocation-data-list">
                      {allocationItems.map((item) => (
                        <div key={item.key} className="allocation-data-row dob-alloc-data-row">
                          <span className="allocation-name">
                            <i style={{ background: item.color }} />
                            <span>{item.label}</span>
                          </span>
                          <strong>{formatCompactCurrency(item.value, false)}</strong>
                          <b>{item.pct}%</b>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="dob-card-caption">Add your first balances whenever you are ready.</p>
                )}
              </div>

              {!goalSkipped && targetVal > 0 ? (
                <div className="dob-goal-strip">
                  <span>{goalName.trim() || "First goal"}</span>
                  <b>{goalProgressPct}%</b>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <span className="dob-watermark">
          PREVIEW · {hasSnapshotData || displayName ? "LIVE" : "SAMPLE"}
        </span>
      </aside>

      {/* Date picker modal for Goal target date */}
      <DatePickerModal
        open={goalDatePickerOpen}
        value={goalDate}
        anchorEl={goalDateBtnRef.current}
        onClose={() => setGoalDatePickerOpen(false)}
        onSelect={(nextDate) => {
          setGoalDate(nextDate);
          setGoalSkipped(false);
          setGoalDatePickerOpen(false);
        }}
      />

      {/* Reminder day stepper modal */}
      {reminderModalOpen
        ? createPortal(
            <div
              className="modal-backdrop apple-modal-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setReminderModalOpen(false);
              }}
            >
              <section className="apple-card-dialog settings-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="ob-reminder-title">
                <header className="apple-sheet-header">
                  <button className="settings-modal-close-btn" type="button" onClick={() => setReminderModalOpen(false)}>
                    Close
                  </button>
                  <h2 id="ob-reminder-title">Snapshot reminder</h2>
                  <div />
                </header>
                <div className="reminder-stepper-box">
                  <div className="reminder-stepper-row">
                    <button
                      type="button"
                      className="apple-stepper-btn"
                      onClick={() => setReminderDayDraft((d) => Math.max(1, d - 1))}
                      aria-label="Decrease day"
                    >
                      −
                    </button>
                    <div className="reminder-day-display">
                      <span className="reminder-big-num">{reminderDayDraft}</span>
                      <span className="reminder-sublabel">Day of each month</span>
                    </div>
                    <button
                      type="button"
                      className="apple-stepper-btn"
                      onClick={() => setReminderDayDraft((d) => Math.min(28, d + 1))}
                      aria-label="Increase day"
                    >
                      +
                    </button>
                  </div>
                  <div className="apple-preset-pills" style={{ marginTop: "18px", marginBottom: "6px" }}>
                    {[1, 10, 15, 25, 28].map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`apple-preset-pill ${reminderDayDraft === d ? "is-active" : ""}`}
                        onClick={() => setReminderDayDraft(d)}
                      >
                        {formatOrdinal(d)}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="money-modal-hint" style={{ textAlign: "center", marginBottom: "16px" }}>
                  Days 29–31 are not offered.
                </p>
                <button
                  className="apple-modal-footer-save"
                  type="button"
                  onClick={() => {
                    setReminderDay(reminderDayDraft);
                    setReminderModalOpen(false);
                  }}
                >
                  Save
                </button>
              </section>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
