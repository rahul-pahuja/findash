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
import { SCHEMA_VERSION, validateDataset } from "../utils/schema";
import { DatePickerModal } from "./DatePickerModal";
import { SwitchControl } from "./FormControls";

interface Props {
  onComplete: (dataset: Dataset, options: { startTour: boolean }) => void;
  onImport: () => void;
  onExploreDemo?: () => void;
  demoLoading?: boolean;
}

type MobileStep = "welcome" | "name" | "currency" | "snapshot" | "pace" | "goal" | "ready";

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
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" }).format(new Date(y, m - 1, 1));
}

function parseAmount(raw: string): number {
  const parsed = Number(raw.replace(/[^\d.]/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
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

export function MobileOnboardingFlow({ onComplete, onImport }: Props) {
  const [step, setStep] = useState<MobileStep>("welcome");
  const [error, setError] = useState<string | null>(null);
  const [goalDatePickerOpen, setGoalDatePickerOpen] = useState(false);
  const goalDateBtnRef = useRef<HTMLButtonElement>(null);

  // Step 2: Name
  const [profileName, setProfileName] = useState("");

  // Step 3: Currency & metric system
  const [currency, setCurrency] = useState("INR");
  const [numberFormat, setNumberFormat] = useState<NumberFormatPreference>("indian");

  // Step 3: First snapshot (current + optional invested for investments)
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

  // Step 5: First goal
  const [selectedPreset, setSelectedPreset] = useState<string>("emergency");
  const [goalName, setGoalName] = useState("Emergency fund");
  const [goalAmount, setGoalAmount] = useState("300000");
  const [goalDate, setGoalDate] = useState(() => addMonthsIso(12));
  const [goalSkipped, setGoalSkipped] = useState(false);

  // Step 6: Ready
  const [reminderDay, setReminderDay] = useState(1);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderDayDraft, setReminderDayDraft] = useState(1);
  const [autoHideOnBlur, setAutoHideOnBlur] = useState(false);

  const liveNetWorth = useMemo(
    () =>
      parseAmount(bank) +
      parseAmount(mfCurrent) +
      parseAmount(npsCurrent) +
      parseAmount(stocksCurrent) +
      parseAmount(cryptoCurrent) +
      parseAmount(fd) +
      parseAmount(cashWallet),
    [bank, mfCurrent, npsCurrent, stocksCurrent, cryptoCurrent, fd, cashWallet]
  );

  useEffect(() => {
    setError(null);
  }, [step]);

  useEffect(() => {
    setCurrencyPreference(currency);
  }, [currency]);

  useEffect(() => {
    setNumberFormatPreference(numberFormat);
  }, [numberFormat]);

  setCurrencyPreference(currency);
  setNumberFormatPreference(numberFormat);
  const currencySymbol = getCurrencySymbol(currency);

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

  const canContinueName = profileName.trim().length > 0;
  const canContinueSnapshot = liveNetWorth > 0;
  const canContinuePace = parseAmount(monthlyIncome) > 0 && parseAmount(monthlyExpenses) > 0;
  const canCreateGoal = (selectedPreset !== "custom" || goalName.trim().length > 0) && parseAmount(goalAmount) > 0 && Boolean(goalDate);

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
      cash: { bank: parseAmount(bank), benefitCard: 0 },
      fixed: { fd: parseAmount(fd), cashWallet: parseAmount(cashWallet) },
      investments
    };

    const snapshots: Snapshot[] = [snapshot];

    const income = parseAmount(monthlyIncome);
    const expenses = parseAmount(monthlyExpenses);
    const roles: RoleRecord[] = income > 0
      ? [{
          id: "role-primary",
          name: "Primary role",
          kind: "company",
          startDate: today,
          compensation: [{ from: today, monthlyTakeHome: income }]
        }]
      : [];

    const nowIso = new Date().toISOString();
    const parsedGoalAmt = parseAmount(goalAmount);
    const presetObj = GOAL_PRESETS.find((p) => p.id === selectedPreset);
    const goals: Goal[] = !goalSkipped && parsedGoalAmt > 0
      ? [{
          id: typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function"
            ? globalThis.crypto.randomUUID()
            : `goal-${Date.now()}`,
          name: (goalName.trim() || presetObj?.label || "First goal"),
          type: presetObj?.type ?? "milestone",
          targetAmount: parsedGoalAmt,
          ...(goalDate ? { targetDate: goalDate } : {}),
          createdAt: nowIso,
          updatedAt: nowIso
        }]
      : [];

    const dataset: Dataset = {
      schemaVersion: SCHEMA_VERSION,
      meta: { currency, created: today, lastUpdated: today },
      snapshots,
      career: { status: "salaried", roles },
      plan: {
        monthlyExpenses: expenses > 0 ? [{ from: today, amount: expenses }] : [],
        emergencyFundMonths: 6,
        expectedMarketReturn: null,
        showZeroReturnScenario: true,
        goals
      },
      preferences: {
        profileName: profileName.trim(),
        appearance: "auto",
        numberFormat,
        defaultLandingPage: "dashboard",
        hideAmountsByDefault: false,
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

  const progressIndex =
    step === "name" ? 1
    : step === "currency" ? 2
    : step === "snapshot" ? 3
    : step === "pace" ? 4
    : step === "goal" ? 5
    : step === "ready" ? 6
    : 0;

  return (
    <div className="mob-ob-shell page-enter">
      {step !== "welcome" ? (
        <div className="mob-ob-progress" aria-label={`Step ${progressIndex} of 6`}>
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <span key={i} className={`mob-ob-progress-seg${i <= progressIndex ? " is-filled" : ""}`} />
          ))}
        </div>
      ) : null}

      {step === "welcome" ? (
        <div className="mob-ob-screen mob-ob-welcome">
          <div className="mob-ob-welcome-body">
            <span className="mob-ob-logo" aria-hidden="true">
              <i />
              <i />
            </span>
            <h1 className="mob-ob-title is-welcome">Your money, one snapshot at a time.</h1>
            <ul className="mob-ob-checklist">
              <li><span aria-hidden="true">✓</span> Two minutes a month</li>
              <li><span aria-hidden="true">✓</span> See what you added and what markets did</li>
              <li><span aria-hidden="true">✓</span> Stays on this device</li>
            </ul>
          </div>
          <div className="mob-ob-footer">
            <button type="button" className="mob-ob-btn-primary" onClick={() => setStep("name")}>
              Start fresh
            </button>
            <button type="button" className="mob-ob-btn-muted" onClick={onImport}>
              Import backup
            </button>
          </div>
        </div>
      ) : null}

      {step === "name" ? (
        <div className="mob-ob-screen">
          <div className="mob-ob-body">
            <h1 className="mob-ob-title">What should we call you?</h1>
            <p className="mob-ob-sub">Only used for your greeting.</p>
            <input
              type="text"
              className="mob-ob-text-input"
              placeholder="Your name"
              autoComplete="given-name"
              autoFocus
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
            />
          </div>
          <div className="mob-ob-footer">
            <button
              type="button"
              className={canContinueName ? "mob-ob-btn-primary" : "mob-ob-btn-muted"}
              disabled={!canContinueName}
              onClick={() => setStep("currency")}
            >
              Continue
            </button>
          </div>
        </div>
      ) : null}

      {step === "currency" ? (
        <div className="mob-ob-screen">
          <div className="mob-ob-body">
            <h1 className="mob-ob-title">Pick your currency and units.</h1>
            <p className="mob-ob-sub">Shown across Snapshots, Goals, and your dashboard.</p>

            <div className="mob-ob-group">
              <label className="mob-ob-group-row" htmlFor="mob-ob-currency">
                <span>Currency</span>
                <select
                  id="mob-ob-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  style={{ border: 0, background: "transparent", color: "inherit", font: "inherit", fontWeight: 600, textAlign: "right" }}
                >
                  {SUPPORTED_CURRENCIES.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.code} ({item.symbol}) · {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="mob-ob-group-row">
                <span>Metric system</span>
                <div className="apple-segmented-control" role="group" aria-label="Metric system">
                  <button
                    type="button"
                    className={`apple-segmented-btn${numberFormat === "indian" ? " is-active" : ""}`}
                    onClick={() => setNumberFormat("indian")}
                  >
                    Lakh / Cr
                  </button>
                  <button
                    type="button"
                    className={`apple-segmented-btn${numberFormat === "international" ? " is-active" : ""}`}
                    onClick={() => setNumberFormat("international")}
                  >
                    K / M / B
                  </button>
                </div>
              </div>
              <div className="mob-ob-group-row">
                <span>Preview</span>
                <strong>{formatCurrency(12_500_000, false)} · {formatCompactCurrency(12_500_000, false)}</strong>
              </div>
            </div>
          </div>
          <div className="mob-ob-footer">
            <button type="button" className="mob-ob-btn-primary" onClick={() => setStep("snapshot")}>
              Continue
            </button>
          </div>
        </div>
      ) : null}

      {step === "snapshot" ? (
        <div className="mob-ob-screen">
          <div className="mob-ob-body">
            <h1 className="mob-ob-title">Add what you have today.</h1>
            <p className="mob-ob-sub">Rough numbers are fine. You can edit them any time.</p>

            <div className="mob-ob-networth">
              <span className="mob-ob-eyebrow">Net worth</span>
              <strong>{liveNetWorth === 0 ? `${currencySymbol}0` : formatCompactCurrency(liveNetWorth, false)}</strong>
            </div>

            <div className="mob-ob-rows-stack">
              <AmountRow label="Bank balance" value={bank} onChange={setBank} />
              <InvestmentRow label="Mutual funds" current={mfCurrent} invested={mfInvested} showInvested={showInvested} onCurrentChange={setMfCurrent} onInvestedChange={setMfInvested} />
              <InvestmentRow label="NPS" current={npsCurrent} invested={npsInvested} showInvested={showInvested} onCurrentChange={setNpsCurrent} onInvestedChange={setNpsInvested} />
              <InvestmentRow label="Stocks" current={stocksCurrent} invested={stocksInvested} showInvested={showInvested} onCurrentChange={setStocksCurrent} onInvestedChange={setStocksInvested} />
              <InvestmentRow label="Crypto" current={cryptoCurrent} invested={cryptoInvested} showInvested={showInvested} onCurrentChange={setCryptoCurrent} onInvestedChange={setCryptoInvested} />
              {showOther ? (
                <>
                  <AmountRow label="Fixed deposit" value={fd} onChange={setFd} />
                  <AmountRow label="Cash wallet" value={cashWallet} onChange={setCashWallet} />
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
          <div className="mob-ob-footer">
            <button
              type="button"
              className={canContinueSnapshot ? "mob-ob-btn-primary" : "mob-ob-btn-muted"}
              disabled={!canContinueSnapshot}
              onClick={() => setStep("pace")}
            >
              Continue
            </button>
          </div>
        </div>
      ) : null}

      {step === "pace" ? (
        <div className="mob-ob-screen">
          <div className="mob-ob-body">
            <h1 className="mob-ob-title">Unlock your pace.</h1>
            <p className="mob-ob-sub">Gives you savings rate and emergency runway.</p>

            <div className="mob-ob-group">
              <label className="mob-ob-group-row">
                <span>Monthly take-home</span>
                <MoneyInput value={monthlyIncome} onChange={setMonthlyIncome} placeholder={`${currencySymbol} Amount`} ariaLabel="Monthly take-home" />
              </label>
              <label className="mob-ob-group-row">
                <span>Monthly expenses</span>
                <MoneyInput value={monthlyExpenses} onChange={setMonthlyExpenses} placeholder={`${currencySymbol} Amount`} ariaLabel="Monthly expenses" />
              </label>
            </div>
          </div>
          <div className="mob-ob-footer">
            <button
              type="button"
              className={canContinuePace ? "mob-ob-btn-primary" : "mob-ob-btn-muted"}
              disabled={!canContinuePace}
              onClick={() => setStep("goal")}
            >
              Continue
            </button>
          </div>
        </div>
      ) : null}

      {step === "goal" ? (
        <div className="mob-ob-screen">
          <div className="mob-ob-body">
            <h1 className="mob-ob-title">What are you building towards?</h1>
            <p className="mob-ob-sub">Optional. Pick one or add goals later.</p>

            <div className="mob-ob-chips" role="group" aria-label="Goal presets">
              {GOAL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`mob-ob-chip${selectedPreset === preset.id ? " is-selected" : ""}`}
                  onClick={() => selectPreset(preset.id)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="mob-ob-group">
              {selectedPreset === "custom" ? (
                <label className="mob-ob-group-row">
                  <span>Goal name</span>
                  <input
                    type="text"
                    placeholder="e.g. Europe trip"
                    value={goalName}
                    onChange={(e) => setGoalName(e.target.value)}
                  />
                </label>
              ) : null}
              <label className="mob-ob-group-row">
                <span>Target amount</span>
                <MoneyInput value={goalAmount} onChange={setGoalAmount} placeholder={formatCurrency(300_000, false)} ariaLabel="Target amount" />
              </label>
              <button
                ref={goalDateBtnRef}
                type="button"
                className="mob-ob-group-row mob-ob-date-row mob-ob-row-btn"
                onClick={() => setGoalDatePickerOpen(true)}
              >
                <span>Target date</span>
                <span className="mob-ob-date-value">
                  {formatMonthYear(goalDate)} <span aria-hidden="true">›</span>
                </span>
              </button>
            </div>
          </div>
          <div className="mob-ob-footer">
            <button
              type="button"
              className={canCreateGoal ? "mob-ob-btn-primary" : "mob-ob-btn-muted"}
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
              className="mob-ob-btn-skip"
              onClick={() => {
                setGoalSkipped(true);
                setStep("ready");
              }}
            >
              Skip
            </button>
          </div>
          <DatePickerModal
            open={goalDatePickerOpen}
            value={goalDate}
            anchorEl={goalDateBtnRef.current}
            onSelect={(selected) => {
              setGoalDate(selected);
              setGoalDatePickerOpen(false);
            }}
            onClose={() => setGoalDatePickerOpen(false)}
          />
        </div>
      ) : null}

      {step === "ready" ? (
        <div className="mob-ob-screen">
          <div className="mob-ob-body">
            <h1 className="mob-ob-title">You&apos;re set.</h1>
            <p className="mob-ob-sub">Your first snapshot is saved.</p>

            {error ? <p className="settings-inline-error" role="alert">{error}</p> : null}

            <div className="mob-ob-group">
              <div className="mob-ob-group-row">
                <span>First snapshot</span>
                <strong>Today</strong>
              </div>
              <div className="mob-ob-group-row">
                <span>Goal</span>
                <strong>{goalSkipped ? "None yet" : (goalName.trim() || "Emergency fund")}</strong>
              </div>
              <button
                type="button"
                className="mob-ob-group-row mob-ob-date-row mob-ob-row-btn"
                onClick={() => {
                  setReminderDayDraft(reminderDay);
                  setReminderModalOpen(true);
                }}
              >
                <span>Snapshot reminder</span>
                <strong>{formatOrdinal(reminderDay)} of month ›</strong>
              </button>
            </div>

            <div className="mob-ob-group mob-ob-switch-group">
              <SwitchControl
                label="Hide amounts when app loses focus"
                checked={autoHideOnBlur}
                onChange={setAutoHideOnBlur}
              />
            </div>
          </div>
          <div className="mob-ob-footer">
            <button type="button" className="mob-ob-btn-primary" onClick={() => finish(true)}>
              Take the 30-second tour
            </button>
            <button type="button" className="mob-ob-btn-skip" onClick={() => finish(false)}>
              Explore on my own
            </button>
          </div>
          {reminderModalOpen
            ? createPortal(
                <div
                  className="modal-backdrop apple-modal-backdrop"
                  onMouseDown={(e) => {
                    if (e.target === e.currentTarget) setReminderModalOpen(false);
                  }}
                >
                  <section className="apple-card-dialog settings-modal-dialog" role="dialog" aria-modal="true">
                    <header className="apple-sheet-header">
                      <button className="settings-modal-close-btn" type="button" onClick={() => setReminderModalOpen(false)}>
                        Close
                      </button>
                      <h2>Snapshot reminder</h2>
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
      ) : null}
    </div>
  );
}

function MoneyInput({
  value,
  onChange,
  placeholder,
  ariaLabel
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
  ariaLabel?: string;
}) {
  const [focused, setFocused] = useState(false);
  const parsed = parseAmount(value);
  const hasValue = value.trim() !== "" && parsed > 0;
  const display = focused ? value : hasValue ? formatCurrency(parsed, false) : "";

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={display}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
    />
  );
}

function AmountRow({ label, value, onChange }: { label: string; value: string; onChange: (val: string) => void }) {
  return (
    <label className="mob-ob-amount-row">
      <span>{label}</span>
      <MoneyInput value={value} onChange={onChange} placeholder={`${getCurrencySymbol()}0`} ariaLabel={label} />
    </label>
  );
}

function InvestmentRow({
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
    <div className="mob-ob-invest-row">
      <div className="mob-ob-invest-main">
        <span>{label}</span>
        <MoneyInput value={current} onChange={onCurrentChange} placeholder={`${getCurrencySymbol()}0`} ariaLabel={`${label} current value`} />
      </div>
      {showInvested ? (
        <label className="mob-ob-invest-sub">
          <span>Invested</span>
          <MoneyInput value={invested} onChange={onInvestedChange} placeholder={investedPlaceholder} ariaLabel={`${label} invested amount`} />
        </label>
      ) : null}
    </div>
  );
}
