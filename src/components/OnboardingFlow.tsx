import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { AppearancePreference, Dataset, NumberFormatPreference, RoleRecord, Snapshot } from "../lib/types";
import {
  SUPPORTED_CURRENCIES,
  formatCompactCurrency,
  formatCurrency,
  formatDateLabel,
  getCurrencySymbol,
  setCurrencyPreference,
  setNumberFormatPreference
} from "../utils/format";
import { getSnapshotTotals } from "../utils/insights";
import { SCHEMA_VERSION, validateDataset } from "../utils/schema";
import { DataEntryModal } from "./DataEntryModal";
import { SwitchControl } from "./FormControls";
import { MobileOnboardingFlow } from "./MobileOnboardingFlow";

interface Props {
  onComplete: (dataset: Dataset, options: { startTour: boolean }) => void;
  onExploreDemo: () => void;
  onImport: () => void;
  demoLoading?: boolean;
}

type Step = 0 | 1 | 2 | 3 | 4;

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function num(value: string): number {
  const parsed = Number(value.replace(/,/g, "").trim());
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

function makeInitialSnapshot(): Snapshot {
  return {
    date: localToday(),
    cash: { bank: 0, benefitCard: 0 },
    fixed: { cashWallet: 0, fd: 0 },
    investments: {}
  };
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

function DesktopOnboardingFlow({ onComplete, onExploreDemo, onImport, demoLoading = false }: Props) {
  const [mode, setMode] = useState<"welcome" | "wizard">("welcome");
  const [step, setStep] = useState<Step>(0);
  const [error, setError] = useState<string | null>(null);
  const [previewMasked, setPreviewMasked] = useState(false);

  // Step 1: Profile & display
  const [profileName, setProfileName] = useState("");
  const [appearance, setAppearance] = useState<AppearancePreference>("auto");
  const [hideAmountsByDefault, setHideAmountsByDefault] = useState(false);
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");

  // Step 2: Currency & metric system
  const [currency, setCurrency] = useState("INR");
  const [numberFormat, setNumberFormat] = useState<NumberFormatPreference>("indian");

  // Step 3: Reuses the exact DataEntryModal!
  const [draftSnapshot, setDraftSnapshot] = useState<Snapshot>(makeInitialSnapshot);

  // Step 4: Cash flow & buffer (salaried only)
  const [monthlyIncome, setMonthlyIncome] = useState("");
  const [monthlyExpenses, setMonthlyExpenses] = useState("");
  const [emergencyFundMonths, setEmergencyFundMonths] = useState(6);
  const [expectedReturnPct, setExpectedReturnPct] = useState("");

  // Step 5: Preferences & tour
  const [reminderDay, setReminderDay] = useState(1);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderDayDraft, setReminderDayDraft] = useState(1);
  const [autoHideOnBlur, setAutoHideOnBlur] = useState(false);
  const [startTour, setStartTour] = useState(true);

  const canContinueProfile = profileName.trim().length > 0;
  const canContinueCashFlow = num(monthlyIncome) > 0 && num(monthlyExpenses) > 0;

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      const dark = appearance === "dark" || (appearance === "auto" && media.matches);
      setResolvedTheme(dark ? "dark" : "light");
      document.documentElement.classList.toggle("dark", dark);
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [appearance]);

  useEffect(() => {
    setNumberFormatPreference(numberFormat);
  }, [numberFormat]);

  useEffect(() => {
    setCurrencyPreference(currency);
  }, [currency]);

  // Keep format helpers synchronized synchronously for live previews and child modals.
  setNumberFormatPreference(numberFormat);
  setCurrencyPreference(currency);
  const currencySymbol = getCurrencySymbol(currency);

  function validateCashFlow(): boolean {
    const inc = num(monthlyIncome);
    const exp = num(monthlyExpenses);
    if (inc <= 0) {
      setError("Enter your monthly take-home income to continue.");
      return false;
    }
    if (exp <= 0) {
      setError("Enter your monthly expenses to continue.");
      return false;
    }
    if (expectedReturnPct.trim() !== "") {
      const ret = Number(expectedReturnPct);
      if (!Number.isFinite(ret) || ret <= -100) {
        setError("Expected annual return must be greater than −100%.");
        return false;
      }
    }
    setError(null);
    return true;
  }

  function finishOnboarding() {
    if (!validateCashFlow()) return;

    const income = num(monthlyIncome);
    const expenses = num(monthlyExpenses);
    const roles: RoleRecord[] = income > 0
      ? [{
          id: "role-primary",
          name: "Primary role",
          kind: "company",
          startDate: draftSnapshot.date,
          compensation: [{ from: draftSnapshot.date, monthlyTakeHome: income }]
        }]
      : [];

    const expectedMarketReturn = expectedReturnPct.trim() === "" ? null : Number(expectedReturnPct) / 100;
    const today = localToday();

    const dataset: Dataset = {
      schemaVersion: SCHEMA_VERSION,
      meta: { currency, created: today, lastUpdated: today },
      snapshots: [draftSnapshot],
      career: { status: "salaried", roles },
      plan: {
        monthlyExpenses: expenses > 0 ? [{ from: draftSnapshot.date, amount: expenses }] : [],
        emergencyFundMonths,
        expectedMarketReturn,
        showZeroReturnScenario: true,
        goals: []
      },
      preferences: {
        profileName: profileName.trim(),
        appearance,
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
      setError(err instanceof Error ? err.message : "Please review your details and try again.");
    }
  }

  const snapshotTotals = getSnapshotTotals(draftSnapshot);
  const cashSubtotal = snapshotTotals.liquidBuffer + (draftSnapshot.fixed?.fd ?? 0) + (draftSnapshot.fixed?.cashWallet ?? 0);

  return (
    <div className="ob-shell ob-welcome-shell page-enter">
      <header className="ob-topbar">
        <div className="ob-brand">
          <span className="brand-mark"><i /><i /></span>
          <span>FinDash</span>
        </div>
        <span className="ob-origin-pill">On-device only</span>
      </header>

      <main className="ob-welcome-main">
        <div className="ob-welcome-copy">
          <p className="ob-eyebrow">Local-first wealth tracker</p>
          <h1 className="ob-hero-title">Your money, one snapshot at a time.</h1>
          <ul className="mob-ob-checklist" style={{ marginBottom: 28 }}>
            <li><span aria-hidden="true">✓</span> Two minutes a month</li>
            <li><span aria-hidden="true">✓</span> See what you added and what markets did</li>
            <li><span aria-hidden="true">✓</span> Stays on this device</li>
          </ul>

          <div className="ob-welcome-cta-stack">
            <button
              type="button"
              className="ob-btn-primary"
              onClick={() => {
                setError(null);
                setStep(0);
                setMode("wizard");
              }}
            >
              Start fresh
              <span aria-hidden="true">→</span>
            </button>
            <div className="ob-welcome-cta-row">
              <button type="button" className="ob-btn-secondary" onClick={onImport}>
                Import backup
              </button>
              <button
                type="button"
                className="ob-btn-secondary"
                onClick={onExploreDemo}
                disabled={demoLoading}
              >
                {demoLoading ? "Loading…" : "Try sample data"}
              </button>
            </div>
          </div>
        </div>

        <figure className="ob-preview" aria-label="Example FinDash dashboard preview">
          <div className="ob-preview-top">
            <div>
              <span className="ob-preview-label">Net worth · Example</span>
              <strong className="ob-preview-value">
                {previewMasked ? "₹ ••••" : "₹12.4 L"}
              </strong>
              <span className="ob-preview-delta">
                {previewMasked ? "••% this month" : "+₹42,800 (+3.6%)"}
              </span>
            </div>
            <button
              type="button"
              className="ob-preview-eye"
              onClick={() => setPreviewMasked((m) => !m)}
              aria-label={previewMasked ? "Show preview amounts" : "Hide preview amounts"}
              aria-pressed={previewMasked}
              title="Try privacy mode"
            >
              {previewMasked ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m3 3 18 18M10.6 6.2A10.7 10.7 0 0 1 12 6c6.3 0 9.5 6 9.5 6a15.5 15.5 0 0 1-3.1 3.7M6.2 6.2C3.8 7.8 2.5 12 2.5 12s3.2 6 9.5 6c1.4 0 2.6-.3 3.7-.8" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z" />
                  <circle cx="12" cy="12" r="2.7" />
                </svg>
              )}
            </button>
          </div>

          <svg className="ob-preview-chart" viewBox="0 0 320 96" fill="none" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="obSparkFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0 76 C 32 72, 54 62, 82 64 C 110 66, 128 50, 158 46 C 188 42, 210 52, 238 34 C 266 16, 294 20, 320 10 L 320 96 L 0 96 Z"
              fill="url(#obSparkFill)"
            />
            <path
              d="M0 84 C 48 80, 96 74, 158 66 C 218 58, 270 50, 320 42"
              stroke="var(--ink-muted)"
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
            <path
              d="M0 76 C 32 72, 54 62, 82 64 C 110 66, 128 50, 158 46 C 188 42, 210 52, 238 34 C 266 16, 294 20, 320 10"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <circle cx="238" cy="34" r="4" fill="currentColor" stroke="var(--surface-raised)" strokeWidth="2" />
          </svg>

          <div className="ob-preview-goal">
            <div className="ob-preview-goal-row">
              <span>Emergency fund</span>
              <b>{previewMasked ? "••%" : "82%"}</b>
            </div>
            <div className="ob-preview-goal-track">
              <span style={{ width: previewMasked ? "0%" : "82%" }} />
            </div>
          </div>
        </figure>
      </main>

      <footer className="ob-welcome-footer">
        <div>
          <strong>Same-origin IndexedDB</strong>
          <span>Other sites and apps cannot access your data.</span>
        </div>
        <div>
          <strong>Portable JSON backups</strong>
          <span>Export and restore your history anytime.</span>
        </div>
        <div>
          <strong>Zero tracking</strong>
          <span>No sign-up, analytics, or external requests.</span>
        </div>
      </footer>

      {/* Step 1: Profile — native FinDash apple-card-dialog */}
      {mode === "wizard" && step === 0
        ? createPortal(
            <div
              className="modal-backdrop apple-modal-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setMode("welcome");
              }}
            >
              <section className="apple-card-dialog" role="dialog" aria-modal="true" aria-labelledby="ob-sheet-0">
                <header className="apple-sheet-header">
                  <button className="apple-sheet-cancel" type="button" onClick={() => setMode("welcome")}>
                    Cancel
                  </button>
                  <h2 id="ob-sheet-0">Profile · 1 of 5</h2>
                  <button
                    className="apple-sheet-submit"
                    type="button"
                    disabled={!canContinueProfile}
                    onClick={() => setStep(1)}
                  >
                    Next
                  </button>
                </header>

                <p className="ob-sheet-sub">Personalize your greeting, theme, and default privacy mode.</p>

                <div className="apple-list-group">
                  <label className="apple-list-row" htmlFor="ob-name">
                    <span className="apple-list-label">Name</span>
                    <input
                      id="ob-name"
                      className="apple-list-input"
                      type="text"
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      placeholder="Your name"
                      autoComplete="given-name"
                      autoFocus
                    />
                  </label>

                  <div className="apple-list-row ob-sheet-row-stack-sm">
                    <span className="apple-list-label">Appearance</span>
                    <div className="apple-segmented-control" role="group" aria-label="Appearance">
                      {(["auto", "light", "dark"] as const).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`apple-segmented-btn${appearance === opt ? " is-active" : ""}`}
                          onClick={() => setAppearance(opt)}
                        >
                          {opt === "auto" ? "System" : opt === "light" ? "Light" : "Dark"}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <SwitchControl
                  label="Hide amounts by default"
                  description="Mask all values every time FinDash opens."
                  checked={hideAmountsByDefault}
                  onChange={setHideAmountsByDefault}
                />

                <button
                  className="apple-modal-footer-save"
                  type="button"
                  disabled={!canContinueProfile}
                  onClick={() => setStep(1)}
                  style={{ marginTop: 18 }}
                >
                  Continue to currency
                </button>
              </section>
            </div>,
            document.body
          )
        : null}

      {/* Step 2: Currency & metric system — native FinDash apple-card-dialog */}
      {mode === "wizard" && step === 1
        ? createPortal(
            <div
              className="modal-backdrop apple-modal-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setStep(0);
              }}
            >
              <section className="apple-card-dialog" role="dialog" aria-modal="true" aria-labelledby="ob-sheet-currency">
                <header className="apple-sheet-header">
                  <button className="apple-sheet-cancel" type="button" onClick={() => setStep(0)}>
                    Back
                  </button>
                  <h2 id="ob-sheet-currency">Currency &amp; units · 2 of 5</h2>
                  <button className="apple-sheet-submit" type="button" onClick={() => setStep(2)}>
                    Next
                  </button>
                </header>

                <p className="ob-sheet-sub">Used across Snapshots, Goals, Dashboard, and Analytics.</p>

                <div className="apple-list-group">
                  <label className="apple-list-row" htmlFor="ob-currency">
                    <div className="apple-list-label">
                      <span>Currency</span>
                      <small className="apple-list-label-sub">Major currencies including INR</small>
                    </div>
                    <select
                      id="ob-currency"
                      className="apple-list-input"
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      style={{ cursor: "pointer" }}
                    >
                      {SUPPORTED_CURRENCIES.map((item) => (
                        <option key={item.code} value={item.code}>
                          {item.code} ({item.symbol}) · {item.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="apple-list-row ob-sheet-row-stack-sm">
                    <div className="apple-list-label">
                      <span>Metric system</span>
                      <small className="apple-list-label-sub">
                        {numberFormat === "indian"
                          ? "Lakhs & Crores (L / Cr)"
                          : "Thousands, Millions & Billions (K / M / B)"}
                      </small>
                    </div>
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
                </div>

                <div className="ob-summary-card" style={{ marginTop: 14 }}>
                  <div className="ob-summary-rows">
                    <div>
                      <span>Full amount</span>
                      <b>{formatCurrency(12_500_000, false)}</b>
                    </div>
                    <div>
                      <span>Compact view</span>
                      <b>{formatCompactCurrency(12_500_000, false)}</b>
                    </div>
                    <div>
                      <span>Smaller amount</span>
                      <b>{formatCompactCurrency(250_000, false)}</b>
                    </div>
                  </div>
                </div>

                <button className="apple-modal-footer-save" type="button" onClick={() => setStep(2)} style={{ marginTop: 18 }}>
                  Continue to snapshot
                </button>
              </section>
            </div>,
            document.body
          )
        : null}

      {/* Step 3: Reuses the exact native DataEntryModal */}
      {mode === "wizard" && step === 2
        ? createPortal(
            <DataEntryModal
              open
              entry={draftSnapshot}
              initialDate={draftSnapshot.date}
              masked={false}
              themeMode={resolvedTheme}
              entries={[]}
              title="First snapshot · 3 of 5"
              cancelLabel="Back"
              saveLabel="Next"
              confirmOnCancel={false}
              closeOnSave={false}
              requireNonZero
              onClose={() => setStep(1)}
              onSave={(saved) => {
                setDraftSnapshot(saved);
                setError(null);
                setStep(3);
              }}
            />,
            document.body
          )
        : null}

      {/* Step 4: Cash flow — native FinDash apple-card-dialog */}
      {mode === "wizard" && step === 3
        ? createPortal(
            <div
              className="modal-backdrop apple-modal-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setStep(2);
              }}
            >
              <section className="apple-card-dialog" role="dialog" aria-modal="true" aria-labelledby="ob-sheet-2">
                <header className="apple-sheet-header">
                  <button className="apple-sheet-cancel" type="button" onClick={() => setStep(2)}>
                    Back
                  </button>
                  <h2 id="ob-sheet-2">Cash flow · 4 of 5</h2>
                  <button
                    className="apple-sheet-submit"
                    type="button"
                    disabled={!canContinueCashFlow}
                    onClick={() => {
                      if (validateCashFlow()) setStep(4);
                    }}
                  >
                    Next
                  </button>
                </header>

                <p className="ob-sheet-sub">Unlocks savings rate, emergency runway, and goal timelines.</p>
                {error ? <p className="settings-inline-error" role="alert">{error}</p> : null}

                <div className="apple-list-group">
                  <label className="apple-list-row" htmlFor="ob-income">
                    <div className="apple-list-label">
                      <span>Monthly take-home</span>
                      <small className="apple-list-label-sub">Required · salary after tax</small>
                    </div>
                    <input
                      id="ob-income"
                      className="apple-list-input"
                      type="text"
                      inputMode="decimal"
                      value={monthlyIncome}
                      onChange={(e) => setMonthlyIncome(e.target.value.replace(/[^\d.,]/g, ""))}
                      placeholder={`${currencySymbol}0`}
                    />
                  </label>

                  <label className="apple-list-row" htmlFor="ob-expenses">
                    <div className="apple-list-label">
                      <span>Monthly expenses</span>
                      <small className="apple-list-label-sub">Used for emergency runway</small>
                    </div>
                    <input
                      id="ob-expenses"
                      className="apple-list-input"
                      type="text"
                      inputMode="decimal"
                      value={monthlyExpenses}
                      onChange={(e) => setMonthlyExpenses(e.target.value.replace(/[^\d.,]/g, ""))}
                      placeholder={`${currencySymbol}0`}
                    />
                  </label>

                  <div className="apple-list-row ob-sheet-row-stack-sm">
                    <div className="apple-list-label">
                      <span>Emergency target</span>
                      <small className="apple-list-label-sub">Months of expenses</small>
                    </div>
                    <div className="apple-segmented-control" role="group" aria-label="Emergency fund target">
                      {[3, 6, 9, 12].map((months) => (
                        <button
                          key={months}
                          type="button"
                          className={`apple-segmented-btn${emergencyFundMonths === months ? " is-active" : ""}`}
                          onClick={() => setEmergencyFundMonths(months)}
                        >
                          {months}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="apple-list-row" htmlFor="ob-return">
                    <div className="apple-list-label">
                      <span>Expected return %</span>
                      <small className="apple-list-label-sub">Optional · annual market return</small>
                    </div>
                    <input
                      id="ob-return"
                      className="apple-list-input"
                      type="number"
                      step="0.5"
                      min="-99"
                      inputMode="decimal"
                      value={expectedReturnPct}
                      onChange={(e) => setExpectedReturnPct(e.target.value)}
                      placeholder="e.g. 12"
                    />
                  </label>
                </div>

                <button
                  className="apple-modal-footer-save"
                  type="button"
                  disabled={!canContinueCashFlow}
                  onClick={() => {
                    if (validateCashFlow()) setStep(4);
                  }}
                >
                  Review setup
                </button>
              </section>
            </div>,
            document.body
          )
        : null}

      {/* Step 5: Review & Finish — native FinDash apple-card-dialog */}
      {mode === "wizard" && step === 4
        ? createPortal(
            <div
              className="modal-backdrop apple-modal-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setStep(3);
              }}
            >
              <section className="apple-card-dialog" role="dialog" aria-modal="true" aria-labelledby="ob-sheet-3">
                <header className="apple-sheet-header">
                  <button className="apple-sheet-cancel" type="button" onClick={() => setStep(3)}>
                    Back
                  </button>
                  <h2 id="ob-sheet-3">Finish · 5 of 5</h2>
                  <button className="apple-sheet-submit" type="button" onClick={finishOnboarding}>
                    Done
                  </button>
                </header>

                {error ? <p className="settings-inline-error" role="alert">{error}</p> : null}

                <div className="ob-summary-card">
                  <div className="ob-summary-hero">
                    <span>Starting net worth · {formatDateLabel(draftSnapshot.date, false)}</span>
                    <strong>{formatCompactCurrency(snapshotTotals.netWorth, false)}</strong>
                  </div>
                  <div className="ob-summary-rows">
                    <div>
                      <span>Cash &amp; deposits</span>
                      <b>{formatCompactCurrency(cashSubtotal, false)}</b>
                    </div>
                    <div>
                      <span>Investments</span>
                      <b>{formatCompactCurrency(snapshotTotals.marketValue, false)}</b>
                    </div>
                    <div>
                      <span>Monthly cash flow</span>
                      <b>
                        {num(monthlyIncome) > 0 ? formatCompactCurrency(num(monthlyIncome), false) : "—"}
                        {" / "}
                        {num(monthlyExpenses) > 0 ? formatCompactCurrency(num(monthlyExpenses), false) : "—"}
                      </b>
                    </div>
                    <div>
                      <span>Emergency target</span>
                      <b>{emergencyFundMonths} months</b>
                    </div>
                  </div>
                </div>

                <div className="apple-list-group">
                  <button
                    type="button"
                    className="apple-list-row settings-row-action"
                    style={{ width: "100%", textAlign: "left", background: "transparent", border: 0, cursor: "pointer" }}
                    onClick={() => {
                      setReminderDayDraft(reminderDay);
                      setReminderModalOpen(true);
                    }}
                  >
                    <div className="apple-list-label">
                      <span>Snapshot reminder</span>
                      <small className="apple-list-label-sub">Day of each month (1–28)</small>
                    </div>
                    <span className="settings-row-action" style={{ gap: 6 }}>
                      <span>{formatOrdinal(reminderDay)} of month</span>
                      <span aria-hidden="true">›</span>
                    </span>
                  </button>
                </div>

                <SwitchControl
                  label="Hide amounts when switching apps"
                  description="Auto-mask whenever this tab loses focus."
                  checked={autoHideOnBlur}
                  onChange={setAutoHideOnBlur}
                />
                <SwitchControl
                  label="Take a quick guided tour"
                  description="7 short highlights across the app."
                  checked={startTour}
                  onChange={setStartTour}
                />

                <button className="apple-modal-footer-save" type="button" onClick={finishOnboarding} style={{ marginTop: 18 }}>
                  Create dashboard
                </button>
              </section>
            </div>,
            document.body
          )
        : null}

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
                  <h2 id="ob-reminder-title">Snapshot reminder day</h2>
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
