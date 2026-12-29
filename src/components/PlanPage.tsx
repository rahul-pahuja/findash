import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Dataset, ExpenseEntry, Goal, RoleRecord } from "../lib/types";
import { formatCompactCurrency, formatCurrency, formatDateLabel, formatLakhsPerMonth, formatSigned, formatSignedPercent, getCurrencySymbol } from "../utils/format";
import { computeEsppProjection, getCurrentRole, getLatestComp, sortRolesNewestFirst, summarizeRsuForCareer } from "../utils/equitySchedule";
import { getRegularCapitalPace, getSnapshotTotals } from "../utils/insights";
import { getIncomeHistoryFromCareer } from "../utils/schema";
import { buildPostTaxEquityInflows, estimateMonthYear, goalStatus, projectedMonths, projectedMonthsWithEquity, reachedGoalStatus, requiredMonthlyAmount, resolveProjectionPace, type GoalStatus } from "../utils/goalProjection";
import { CompactCurrency } from "./CompactCurrency";
import { ChevronDownIcon, SegmentedControl, SwitchControl } from "./FormControls";
import { GoalTimeline, type GoalProjectionView } from "./GoalTimeline";
import { DatePickerModal } from "./DatePickerModal";
import { AlertModal } from "./AlertModal";

interface Props {
  dataset: Dataset;
  masked: boolean;
  overallReturn: number | null;
  overallReturnLoading: boolean;
  onChange: (dataset: Dataset) => void;
  onOpenSnapshots: () => void;
  onOpenSettings?: () => void;
}

type PlanModal = "incomeHistory" | "expenseHistory" | "marketReturn" | "emergencyFund" | "equityProjection";
type GoalSheet = { mode: "add" } | { mode: "edit"; id: string } | null;

export function PlanPage({ dataset, masked, overallReturn, overallReturnLoading, onChange, onOpenSnapshots, onOpenSettings }: Props) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [goalType, setGoalType] = useState<Goal["type"]>("milestone");
  const [goalSheet, setGoalSheet] = useState<GoalSheet>(null);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [removedGoal, setRemovedGoal] = useState<{ goal: Goal; index: number } | null>(null);
  const [hoveredGoalId, setHoveredGoalId] = useState<string | null>(null);
  const [showReached, setShowReached] = useState(true);
  const [incomeDate, setIncomeDate] = useState(() => monthStart());
  const [incomeAmount, setIncomeAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(() => monthStart());
  const [expenseAmount, setExpenseAmount] = useState("");
  const [marketReturnDraft, setMarketReturnDraft] = useState("");
  const [returnMode, setReturnMode] = useState<"observed" | "custom">("observed");
  const [showZeroReturnScenarioDraft, setShowZeroReturnScenarioDraft] = useState(true);
  const [emergencyFundTargetDraft, setEmergencyFundTargetDraft] = useState("");
  const [includeEquityDraft, setIncludeEquityDraft] = useState(false);
  const [rsuTaxDraft, setRsuTaxDraft] = useState("30");
  const [esppTaxDraft, setEsppTaxDraft] = useState("30");
  const [rsuReturnDraft, setRsuReturnDraft] = useState("0");
  const [esppReturnDraft, setEsppReturnDraft] = useState("0");
  const [activeModal, setActiveModal] = useState<PlanModal | null>(null);
  const [datePickerTarget, setDatePickerTarget] = useState<"goal" | "income" | "expense" | null>(null);
  const [datePickerAnchor, setDatePickerAnchor] = useState<HTMLElement | null>(null);

  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const sheetDialogRef = useRef<HTMLElement>(null);
  const sheetCloseRef = useRef<HTMLButtonElement>(null);

  const hideSavedAmounts = masked;
  const entries = [...dataset.snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const latest = entries.at(-1);
  const totals = latest ? getSnapshotTotals(latest) : null;
  const pace6 = getRegularCapitalPace(entries, 6);
  const asOfDate = latest?.date ?? todayDate();
  const companies = useMemo(
    () =>
      sortRolesNewestFirst(
        dataset.career.roles.filter((role) => {
          if (role.kind !== "company") return false;
          // Exclude auto-created onboarding placeholder that only stores monthly take-home.
          if (role.id === "role-primary") {
            const comp = getLatestComp(role);
            const hasDetails = comp.annualBase > 0 || comp.annualBonus > 0 || (role.rsuGrants?.length ?? 0) > 0 || Boolean(role.espp?.enabled);
            if (!hasDetails) return false;
          }
          return true;
        })
      ),
    [dataset.career.roles]
  );
  const currentCompany = useMemo(
    () => getCurrentRole(dataset.career),
    [dataset.career]
  );
  const currentComp = useMemo(
    () => currentCompany ? getLatestComp(currentCompany) : { annualBase: 0, annualBonus: 0, monthlyTakeHome: 0 },
    [currentCompany]
  );
  const rsuSummary = useMemo(
    () => summarizeRsuForCareer(dataset.career.roles, asOfDate),
    [dataset.career.roles, asOfDate]
  );
  const esppProjection = useMemo(
    () => computeEsppProjection(currentCompany, asOfDate),
    [currentCompany, asOfDate]
  );
  const incomeHistory = useMemo<ExpenseEntry[]>(
    () => getIncomeHistoryFromCareer(dataset.career.roles).map((item) => ({ from: item.from, amount: item.monthlyAmount })),
    [dataset.career.roles]
  );
  const expenseHistory = dataset.plan.monthlyExpenses;
  const hasEquityPlan = companies.length > 0 || rsuSummary.events.length > 0 || esppProjection !== null;
  const currentCashComp = currentComp.annualBase + currentComp.annualBonus;
  const latestRsuHeld = latest?.investments?.rsu?.current ?? 0;
  const currentIncome = [...incomeHistory].sort((a, b) => a.from.localeCompare(b.from)).filter((item) => item.from <= asOfDate).at(-1);
  const currentExpense = [...expenseHistory].sort((a, b) => a.from.localeCompare(b.from)).filter((item) => item.from <= asOfDate).at(-1);
  const monthlyIncome = currentIncome?.amount ?? null;
  const monthlyExpenses = currentExpense?.amount ?? null;
  const savingsRate = monthlyIncome && pace6 ? pace6.amountPerMonth / monthlyIncome : null;
  const runway = monthlyExpenses && totals ? totals.liquidBuffer / monthlyExpenses : null;

  const expectedReturn = dataset.plan.expectedMarketReturn;
  const showZeroScenario = dataset.plan.showZeroReturnScenario && expectedReturn !== null && expectedReturn !== 0;
  const includeUpcomingEquity = Boolean(dataset.plan.includeUpcomingEquity);
  const rsuTaxPercent = dataset.plan.rsuTaxPercent ?? 30;
  const esppTaxPercent = dataset.plan.esppTaxPercent ?? 30;
  const rsuAnnualReturn = dataset.plan.rsuAnnualReturn ?? 0;
  const esppAnnualReturn = dataset.plan.esppAnnualReturn ?? 0;
  const hasFutureEquity = rsuSummary.upcomingEvents.length > 0 || Boolean(esppProjection?.nextPurchaseDate && esppProjection.discountGainPerOffering > 0);
  const equityInflows = useMemo(() => {
    if (!hasFutureEquity) return [];
    return buildPostTaxEquityInflows(
      rsuSummary.upcomingEvents.map((event) => ({ date: event.date, amount: event.amount })),
      esppProjection?.nextPurchaseDate ?? null,
      esppProjection?.discountGainPerOffering ?? 0,
      currentCompany?.espp?.offeringMonths ?? 6,
      rsuTaxPercent,
      esppTaxPercent,
      300,
      rsuAnnualReturn,
      esppAnnualReturn,
      asOfDate
    );
  }, [hasFutureEquity, rsuSummary.upcomingEvents, esppProjection?.nextPurchaseDate, esppProjection?.discountGainPerOffering, currentCompany?.espp?.offeringMonths, rsuTaxPercent, esppTaxPercent, rsuAnnualReturn, esppAnnualReturn, asOfDate]);
  const resolvedPace = resolveProjectionPace(pace6?.amountPerMonth ?? null, monthlyIncome, monthlyExpenses);
  const projectionPace = resolvedPace.amountPerMonth;
  const isEstimatedPace = resolvedPace.source === "estimated";
  const hasPace = projectionPace !== null;
  const goals = useMemo(() => dataset.plan.goals ?? [], [dataset.plan.goals]);

  const goalViews = useMemo<Array<GoalProjectionView & { status: GoalStatus | null; required: number | null; withEquity: { months: number; label: string; monthsSaved: number | null } | null }>>(() => {
    if (!latest || !totals) return [];
    const crossing = (goal: Goal, annualRate: number) => {
      if (projectionPace === null) return null;
      const months = projectedMonths(totals.netWorth, goal.targetAmount, projectionPace, annualRate);
      if (months === null) return null;
      return { months, label: estimateMonthYear(latest.date, months) ?? "" };
    };
    return goals.map((goal) => {
      const rate = expectedReturn ?? 0;
      const expected = crossing(goal, rate);
      const zero = expectedReturn !== null && showZeroScenario ? crossing(goal, 0) : null;
      const primaryCrossing = expected ?? zero;
      const status = !hasPace || !primaryCrossing || !goal.targetDate ? null : goalStatus(primaryCrossing.months, goal.targetDate, latest.date);
      const required = goal.targetDate ? requiredMonthlyAmount(totals.netWorth, goal.targetAmount, rate, latest.date, goal.targetDate) : null;
      let withEquity: { months: number; label: string; monthsSaved: number | null } | null = null;
      if (includeUpcomingEquity && equityInflows.length > 0 && projectionPace !== null) {
        const eqMonths = projectedMonthsWithEquity(totals.netWorth, goal.targetAmount, projectionPace, rate, latest.date, equityInflows);
        if (eqMonths !== null) {
          withEquity = {
            months: eqMonths,
            label: estimateMonthYear(latest.date, eqMonths) ?? "",
            monthsSaved: expected ? expected.months - eqMonths : null
          };
        }
      }
      return { goal, expected, zero, status, required, withEquity };
    });
  }, [goals, latest, totals, projectionPace, expectedReturn, showZeroScenario, hasPace, includeUpcomingEquity, equityInflows]);

  const activeViews = useMemo(() => {
    const currentNetWorth = totals?.netWorth ?? 0;
    return goalViews.filter((v) => v.goal.targetAmount > currentNetWorth);
  }, [goalViews, totals?.netWorth]);

  const reachedViews = useMemo(() => {
    const currentNetWorth = totals?.netWorth ?? 0;
    return goalViews.filter((v) => v.goal.targetAmount <= currentNetWorth);
  }, [goalViews, totals?.netWorth]);

  const drawnIds = useMemo(() => {
    const pending = [...activeViews];
    const sortFn = (a: typeof goalViews[0], b: typeof goalViews[0]) => {
      if (a.goal.targetDate && b.goal.targetDate) return a.goal.targetDate.localeCompare(b.goal.targetDate);
      if (a.goal.targetDate) return -1;
      if (b.goal.targetDate) return 1;
      return a.goal.targetAmount - b.goal.targetAmount;
    };
    pending.sort(sortFn);
    return pending.slice(0, 4).map((view) => view.goal.id);
  }, [activeViews]);

  const reachedDates = useMemo(() => {
    const dates: Record<string, string> = {};
    for (const { goal } of reachedViews) {
      let date = latest?.date ?? todayDate();
      for (const entry of entries) {
        if (getSnapshotTotals(entry).netWorth >= goal.targetAmount) {
          date = entry.date;
          break;
        }
      }
      dates[goal.id] = date;
    }
    return dates;
  }, [reachedViews, entries, latest?.date]);

  const goalsSubtitle = useMemo(() => {
    if (!latest || !totals || goals.length === 0) {
      return "Where your current pace takes you, goal by goal.";
    }
    if (reachedViews.length > 0) {
      return `${activeViews.length} active · ${reachedViews.length} reached`;
    }
    return "Where your current pace takes you, goal by goal.";
  }, [latest, totals, goals.length, activeViews.length, reachedViews.length]);

  useEffect(() => {
    if (!goalSheet) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetCloseRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { closeSheet(); return; }
      if (event.key !== "Tab") return;
      const focusable = Array.from(sheetDialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [goalSheet]);

  useEffect(() => {
    if (!activeModal) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { setActiveModal(null); return; }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [activeModal]);

  function openAddSheet() {
    setName(""); setAmount(""); setTargetDate(""); setGoalType("milestone");
    setRemoveConfirmOpen(false);
    setGoalSheet({ mode: "add" });
  }

  function openEditSheet(goal: Goal) {
    setName(goal.name); setAmount(String(goal.targetAmount)); setTargetDate(goal.targetDate ?? ""); setGoalType(goal.type);
    setRemoveConfirmOpen(false);
    setGoalSheet({ mode: "edit", id: goal.id });
  }

  function closeSheet() { setGoalSheet(null); setRemoveConfirmOpen(false); setName(""); setAmount(""); setTargetDate(""); setGoalType("milestone"); }

  function submitSheet(event?: FormEvent) {
    if (event) event.preventDefault();
    const targetAmount = Number(amount.replace(/,/g, ""));
    if (!name.trim() || !Number.isFinite(targetAmount) || targetAmount <= 0) return;
    const now = new Date().toISOString();
    if (goalSheet?.mode === "edit") {
      const current = goals.find((goal) => goal.id === goalSheet.id);
      if (!current) return;
      const updated: Goal = { ...current, name: name.trim(), type: goalType, targetAmount, ...(targetDate ? { targetDate } : { targetDate: undefined }), updatedAt: now };
      onChange({ ...dataset, plan: { ...dataset.plan, goals: goals.map((goal) => goal.id === current.id ? updated : goal) } });
    } else {
      const goal: Goal = { id: crypto.randomUUID(), name: name.trim(), type: goalType, targetAmount, ...(targetDate ? { targetDate } : {}), createdAt: now, updatedAt: now };
      onChange({ ...dataset, plan: { ...dataset.plan, goals: [...goals, goal] } });
    }
    closeSheet();
  }

  function removeGoal() {
    if (goalSheet?.mode !== "edit") return;
    const index = goals.findIndex((goal) => goal.id === goalSheet.id);
    if (index < 0) return;
    setRemovedGoal({ goal: goals[index], index });
    onChange({ ...dataset, plan: { ...dataset.plan, goals: goals.filter((goal) => goal.id !== goalSheet.id) } });
    setRemoveConfirmOpen(false);
    closeSheet();
  }

  function undoRemove() {
    if (!removedGoal) return;
    const next = [...goals];
    next.splice(Math.min(removedGoal.index, next.length), 0, removedGoal.goal);
    onChange({ ...dataset, plan: { ...dataset.plan, goals: next } });
    setRemovedGoal(null);
  }

  useEffect(() => {
    if (!removedGoal) return;
    const timer = setTimeout(() => setRemovedGoal(null), 8000);
    return () => clearTimeout(timer);
  }, [removedGoal]);

  function updateIncomeHistory(nextIncome: ExpenseEntry[]) {
    const roles: RoleRecord[] = dataset.career.roles.map((role) => {
      const filteredComp = (role.compensation ?? [])
        .map(({ monthlyTakeHome: _drop, ...rest }) => rest)
        .filter((item) => (item.annualBase ?? 0) > 0 || (item.annualBonus ?? 0) > 0 || Boolean(item.note));
      return { ...role, ...(filteredComp.length > 0 ? { compensation: filteredComp } : { compensation: undefined }) };
    });
    const unmatched: Array<{ from: string; monthlyTakeHome: number }> = [];
    for (const item of [...nextIncome].sort((a, b) => a.from.localeCompare(b.from))) {
      if (item.amount <= 0) continue;
      let best = -1;
      let bestStart = "";
      roles.forEach((role, idx) => {
        if (!role.startDate || item.from < role.startDate) return;
        if (role.endDate && item.from > role.endDate) return;
        if (best < 0 || role.startDate > bestStart) {
          best = idx;
          bestStart = role.startDate;
        }
      });
      if (best >= 0) {
        const list = [...(roles[best].compensation ?? [])];
        const existing = list.find((c) => c.from === item.from);
        if (existing) existing.monthlyTakeHome = item.amount;
        else list.push({ from: item.from, monthlyTakeHome: item.amount });
        roles[best] = { ...roles[best], compensation: list.sort((a, b) => a.from.localeCompare(b.from)) };
      } else {
        unmatched.push({ from: item.from, monthlyTakeHome: item.amount });
      }
    }
    const cleanedRoles = roles.filter(
      (role) => role.id !== "role-income-history" || (role.compensation?.length ?? 0) > 0
    );
    if (unmatched.length > 0) {
      cleanedRoles.push({
        id: "role-income-history",
        name: "Other income",
        kind: "self",
        startDate: unmatched[0].from,
        compensation: unmatched
      });
    }
    onChange({ ...dataset, career: { ...dataset.career, roles: cleanedRoles } });
  }

  function addHistory(kind: "incomeHistory" | "expenseHistory") {
    const date = kind === "incomeHistory" ? incomeDate : expenseDate;
    const parsedAmt = Number((kind === "incomeHistory" ? incomeAmount : expenseAmount).replace(/,/g, ""));
    if (!date || !Number.isFinite(parsedAmt) || parsedAmt < 0) return;
    if (kind === "incomeHistory") {
      updateIncomeHistory([...incomeHistory.filter((item) => item.from !== date), { from: date, amount: parsedAmt }]);
      setIncomeAmount("");
    } else {
      const next = [...expenseHistory.filter((item) => item.from !== date), { from: date, amount: parsedAmt }].sort((a, b) => a.from.localeCompare(b.from));
      onChange({ ...dataset, plan: { ...dataset.plan, monthlyExpenses: next } });
      setExpenseAmount("");
    }
  }

  function editHistory(kind: "incomeHistory" | "expenseHistory", from: string, editAmt: number) {
    if (kind === "incomeHistory") {
      updateIncomeHistory(incomeHistory.map((item) => item.from === from ? { ...item, amount: editAmt } : item));
    } else {
      onChange({ ...dataset, plan: { ...dataset.plan, monthlyExpenses: expenseHistory.map((item) => item.from === from ? { ...item, amount: editAmt } : item) } });
    }
  }

  function deleteHistory(kind: "incomeHistory" | "expenseHistory", from: string) {
    if (kind === "incomeHistory") {
      updateIncomeHistory(incomeHistory.filter((item) => item.from !== from));
    } else {
      onChange({ ...dataset, plan: { ...dataset.plan, monthlyExpenses: expenseHistory.filter((item) => item.from !== from) } });
    }
  }

  function useOverallReturn() {
    if (overallReturn === null) return;
    setReturnMode("observed");
    setMarketReturnDraft((overallReturn * 100).toFixed(1));
  }

  function openMarketReturnModal() {
    const savedReturn = dataset.plan.expectedMarketReturn;
    const observedSelected = savedReturn === null && overallReturn !== null;
    setReturnMode(observedSelected ? "observed" : "custom");
    setMarketReturnDraft((observedSelected ? overallReturn : savedReturn) === null ? "" : (((observedSelected ? overallReturn : savedReturn) ?? 0) * 100).toFixed(1));
    setShowZeroReturnScenarioDraft(dataset.plan.showZeroReturnScenario);
    setActiveModal("marketReturn");
  }

  function saveMarketReturn(event: FormEvent) {
    event.preventDefault();
    const trimmed = marketReturnDraft.trim();
    const value = returnMode === "observed" ? overallReturn : trimmed === "" ? null : Number(trimmed) / 100;
    if (value !== null && !Number.isFinite(value)) return;
    onChange({ ...dataset, plan: { ...dataset.plan, expectedMarketReturn: value, showZeroReturnScenario: showZeroReturnScenarioDraft } });
    setActiveModal(null);
  }

  function openEmergencyFundModal() {
    setEmergencyFundTargetDraft(String(dataset.plan.emergencyFundMonths));
    setActiveModal("emergencyFund");
  }

  function saveEmergencyFundTarget(event: FormEvent) {
    event.preventDefault();
    const value = Number(emergencyFundTargetDraft);
    if (!Number.isInteger(value) || value < 1 || value > 60) return;
    onChange({ ...dataset, plan: { ...dataset.plan, emergencyFundMonths: value } });
    setActiveModal(null);
  }

  function openEquityProjectionModal() {
    setIncludeEquityDraft(includeUpcomingEquity);
    setRsuTaxDraft(String(rsuTaxPercent));
    setEsppTaxDraft(String(esppTaxPercent));
    setRsuReturnDraft(String(rsuAnnualReturn));
    setEsppReturnDraft(String(esppAnnualReturn));
    setActiveModal("equityProjection");
  }

  function saveEquityProjection(event: FormEvent) {
    event.preventDefault();
    const rsuTax = Number(rsuTaxDraft);
    const esppTax = Number(esppTaxDraft);
    const rsuRet = Number(rsuReturnDraft || "0");
    const esppRet = Number(esppReturnDraft || "0");
    if (!Number.isFinite(rsuTax) || rsuTax < 0 || rsuTax > 100) return;
    if (!Number.isFinite(esppTax) || esppTax < 0 || esppTax > 100) return;
    if (!Number.isFinite(rsuRet) || rsuRet <= -100) return;
    if (!Number.isFinite(esppRet) || esppRet <= -100) return;
    onChange({
      ...dataset,
      plan: {
        ...dataset.plan,
        includeUpcomingEquity: includeEquityDraft,
        rsuTaxPercent: rsuTax,
        esppTaxPercent: esppTax,
        rsuAnnualReturn: rsuRet,
        esppAnnualReturn: esppRet
      }
    });
    setActiveModal(null);
  }

  function setIncludeUpcomingEquity(enabled: boolean) {
    if (enabled === includeUpcomingEquity) return;
    onChange({
      ...dataset,
      plan: { ...dataset.plan, includeUpcomingEquity: enabled }
    });
  }

  const parsedGoalAmount = Number(amount.replace(/,/g, ""));
  const canSaveGoal = Boolean(name.trim() && Number.isFinite(parsedGoalAmount) && parsedGoalAmount > 0);

  return <div className="page-content plan-page page-enter">
    {!latest ? <div className="empty-panel"><h3>Add a snapshot to start planning</h3><p>Your current wealth and progress will appear here.</p></div> : null}
    <section className="plan-goals-section ruled-panel" aria-labelledby="goals-heading">
      <div className="section-heading">
        <div>
          <h2 id="goals-heading">Goals</h2>
          <p>{goalsSubtitle}</p>
        </div>
        <div className="goals-heading-actions">
          <button className="mobile-goal-add-btn" type="button" onClick={openAddSheet}>+ Add</button>
          {latest && hasPace && hasFutureEquity ? (
            <SegmentedControl
              className="goal-equity-toggle"
              ariaLabel="Goal projection scenario"
              value={includeUpcomingEquity ? "equity" : "baseline"}
              onChange={(next) => setIncludeUpcomingEquity(next === "equity")}
              options={[
                { value: "baseline", label: "Baseline" },
                { value: "equity", label: "+ Equity" }
              ]}
            />
          ) : null}
        </div>
      </div>

      {!latest || !totals ? null : <>
        {!hasPace ? <div className="goal-projection-notice" role="status">
          <strong>No projection yet.</strong> Projections need at least two snapshots and a positive capital pace.{pace6 ? <> Yours is <strong className="nowrap-amount">{formatSigned(pace6.amountPerMonth, masked)}</strong> a month.</> : null}{" "}
          <button className="goal-notice-link" type="button" onClick={() => document.getElementById("your-pace-section")?.scrollIntoView({ behavior: "smooth", block: "start" })}>See your pace ↓</button>
        </div> : null}

        {hasPace ? <div className="goal-legend">
          <span className="goal-legend-item"><i className="goal-legend-dot" aria-hidden="true" />You are here</span>
          {expectedReturn !== null ? (
            <>
              <span className="goal-legend-item"><i className="goal-legend-line is-accent" aria-hidden="true" />At {(expectedReturn * 100).toFixed(1)}% a year</span>
              {showZeroScenario ? <span className="goal-legend-item"><i className="goal-legend-line is-zero" aria-hidden="true" />No market growth</span> : null}
            </>
          ) : (
            <span className="goal-legend-item"><i className="goal-legend-line is-accent" aria-hidden="true" />At your current pace</span>
          )}
          {activeViews.some((v) => v.goal.targetDate && drawnIds.includes(v.goal.id)) ? (
            <span className="goal-legend-item"><i className="goal-legend-diamond" aria-hidden="true" />Your target date</span>
          ) : null}
          <span className="goal-legend-item"><i className="goal-legend-ring" aria-hidden="true" />Projected date</span>
          {includeUpcomingEquity && hasFutureEquity ? (
            <span className="goal-legend-item"><i className="goal-legend-line is-equity" aria-hidden="true" />With post-tax equity</span>
          ) : null}
        </div> : null}

        {goals.length ? <GoalTimeline projections={goalViews} drawnIds={drawnIds} current={totals.netWorth} latestDate={latest.date} pace={hasPace ? projectionPace : null} expectedReturn={expectedReturn} showZeroScenario={showZeroScenario} includeUpcomingEquity={includeUpcomingEquity} equityInflows={equityInflows} masked={masked} canProject={hasPace} hoveredId={hoveredGoalId} onHoverGoal={setHoveredGoalId} /> : null}

        {hasPace ? (
          isEstimatedPace ? (
            <p className="goal-projection-footnote">
              Estimated from take-home minus expenses ({formatCompactCurrency(projectionPace!, masked)} a month){expectedReturn !== null ? ` plus ${(expectedReturn * 100).toFixed(1)}% expected return` : ""}. Actual pace unlocks once you have 2 snapshots 30+ days apart.{reachedViews.length > 0 ? " Reached goals are listed below, not plotted." : ""}
            </p>
          ) : expectedReturn === null ? (
            <p className="goal-projection-footnote">
              Showing your current pace only.{" "}
              <button type="button" className="goal-notice-link" onClick={openMarketReturnModal}>
                Set an expected market return
              </button>{" "}
              to compare a second scenario.{reachedViews.length > 0 ? " Reached goals are listed below, not plotted." : ""}
            </p>
          ) : (
            <p className="goal-projection-footnote">
              Projections use your trailing 6 and 12-month capital pace ({formatCompactCurrency(pace6!.amountPerMonth, masked)} a month) plus your expected return.{showZeroScenario ? " Open a goal for the 0% scenario and edit it." : ""}{reachedViews.length > 0 ? " Reached goals are listed below, not plotted." : ""}
            </p>
          )
        ) : null}

        {goals.length ? <div className="goal-table-wrap"><table className="goal-table">
          <thead><tr><th scope="col">GOAL</th><th scope="col" className="is-num">TARGET</th><th scope="col">PROGRESS</th><th scope="col">PROJECTED</th><th scope="col">STATUS</th><th scope="col"><span className="visually-hidden">Open goal</span></th></tr></thead>
          <tbody>
            {activeViews.map((view) => {
              const { goal } = view;
              const progress = Math.min(100, Math.max(0, totals.netWorth / goal.targetAmount * 100));
              const remaining = Math.max(0, goal.targetAmount - totals.netWorth);
              const projectedCrossing = view.expected ?? view.zero;
              const chip = !goal.targetDate
                ? { kind: "muted", label: "No date set" }
                : !hasPace || !projectedCrossing || !view.status
                ? { kind: "muted", label: "Can't project yet" }
                : { kind: view.status.kind, label: view.status.label };
              return <tr key={goal.id} className={hoveredGoalId === goal.id ? "is-hovered" : ""} onClick={() => openEditSheet(goal)} onMouseEnter={() => setHoveredGoalId(goal.id)} onMouseLeave={() => setHoveredGoalId(null)} onFocus={() => setHoveredGoalId(goal.id)} onBlur={() => setHoveredGoalId(null)}>
                <td>
                  <button type="button" className="goal-row-open" onClick={() => openEditSheet(goal)} aria-haspopup="dialog">
                    <strong>{goal.name}</strong>
                    <small>{goal.type === "long-term" ? "Long-term" : "Short-term"}{goal.targetDate ? ` · target ${formatDateLabel(goal.targetDate)}` : " · no date set"}</small>
                  </button>
                </td>
                <td className="is-num"><CompactCurrency value={goal.targetAmount} masked={masked} /></td>
                <td>
                  <div className="goal-progress-track is-table" role="progressbar" aria-label={`${goal.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={masked ? undefined : Math.round(progress)}><span style={{ width: `${masked ? 0 : progress}%` }} /></div>
                  <small>{masked ? "••" : `${progress.toFixed(1)}%`} · {formatCompactCurrency(remaining, masked)} to go</small>
                </td>
                <td>
                  {hasPace && projectedCrossing ? (
                    <>
                      <strong>{projectedCrossing.label}</strong>
                      <small>{expectedReturn !== null ? `at ${(expectedReturn * 100).toFixed(1)}% a year` : "at your current pace"}</small>
                      {includeUpcomingEquity && view.withEquity ? (
                        <small className="goal-equity-comparison">
                          w/ equity: {view.withEquity.label}
                          {view.withEquity.monthsSaved && view.withEquity.monthsSaved > 0 ? ` (${view.withEquity.monthsSaved}m sooner)` : ""}
                        </small>
                      ) : null}
                    </>
                  ) : (
                    <><strong>—</strong><small>needs a positive pace</small></>
                  )}
                </td>
                <td>
                  <span className={`goal-status-chip is-${chip.kind}`}>{chip.label}</span>
                  {!goal.targetDate ? (
                    <button
                      type="button"
                      className="goal-status-action-link"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditSheet(goal);
                      }}
                    >
                      Add a date to see what you need a month
                    </button>
                  ) : view.required !== null ? (
                    <small>{view.required > 0 ? <>needs ≈ <span className="nowrap-amount">{view.required >= 100_000 ? formatLakhsPerMonth(view.required, masked) : formatCompactCurrency(view.required, masked)}</span> a month</> : "on pace already"}</small>
                  ) : null}
                </td>
                <td className="is-chevron" aria-hidden="true">›</td>
              </tr>;
            })}

            {reachedViews.length > 0 ? (
              <tr className="goal-reached-divider-row">
                <td colSpan={6}>
                  <div className="goal-reached-heading">
                    <span className="goal-reached-label">REACHED · {reachedViews.length}</span>
                    <button
                      type="button"
                      className={`goal-reached-toggle-btn ${showReached ? "is-expanded" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowReached((prev) => !prev);
                      }}
                      aria-expanded={showReached}
                    >
                      <span>{showReached ? "Hide" : "View"}</span>
                      <i aria-hidden="true" />
                    </button>
                  </div>
                </td>
              </tr>
            ) : null}

            {showReached && reachedViews.map((view) => {
              const { goal } = view;
              const reachedDate = reachedDates[goal.id] ?? latest.date;
              const reachedChip = reachedGoalStatus(reachedDate, goal.targetDate);
              return <tr key={goal.id} className={`goal-reached-row ${hoveredGoalId === goal.id ? "is-hovered" : ""}`} onClick={() => openEditSheet(goal)} onMouseEnter={() => setHoveredGoalId(goal.id)} onMouseLeave={() => setHoveredGoalId(null)} onFocus={() => setHoveredGoalId(goal.id)} onBlur={() => setHoveredGoalId(null)}>
                <td>
                  <button type="button" className="goal-row-open" onClick={() => openEditSheet(goal)} aria-haspopup="dialog">
                    <strong>
                      <span className="goal-reached-check" aria-hidden="true">✓</span>{" "}
                      {goal.name}
                    </strong>
                    <small>{goal.type === "long-term" ? "Long-term" : "Short-term"}{goal.targetDate ? ` · target ${formatDateLabel(goal.targetDate)}` : " · no date set"}</small>
                  </button>
                </td>
                <td className="is-num"><CompactCurrency value={goal.targetAmount} masked={masked} /></td>
                <td>
                  <div className="goal-progress-track is-table is-reached" role="progressbar" aria-label={`${goal.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={100}><span style={{ width: "100%" }} /></div>
                  <small>{masked ? "••" : "100%"} · reached</small>
                </td>
                <td>
                  <strong>{estimateMonthYear(reachedDate, 0)}</strong>
                  <small>date reached</small>
                </td>
                <td>
                  <span className={`goal-status-chip is-${reachedChip.kind}`}>{reachedChip.label}</span>
                </td>
                <td className="is-chevron" aria-hidden="true">›</td>
              </tr>;
            })}
          </tbody>
        </table></div> : null}

        {goals.length ? <button className="goal-add-own-row" type="button" onClick={openAddSheet}>+ Add your own goal <span aria-hidden="true">›</span></button> : null}
      </>}
      {!goals.length ? <article className="goal-empty-feature"><div><p className="goal-feature-eyebrow">Start planning</p><h3>Choose a goal to track</h3></div><div><p>Add a target to see your progress and a projected date based on your saved snapshots.</p><button className="goal-feature-primary" type="button" onClick={openAddSheet}>Set a target</button></div></article> : null}
    </section>

    <section className="ruled-panel plan-metrics" id="your-pace-section" aria-labelledby="plan-metrics-title"><div className="section-heading"><div><h2 id="plan-metrics-title">Your pace</h2><p>Unlock as your income and expenses cover enough history.</p></div></div>
      <div className="plan-metric-grid">
        <article><span>Savings rate</span><strong className={savingsRate !== null && savingsRate < 0 ? "is-negative" : ""}>{savingsRate === null ? "—" : formatSignedPercent(savingsRate, masked)}</strong><p>{savingsRate === null ? "Add monthly salary above and at least two snapshots." : savingsRate < 0 ? "You drew down more than you added." : `Based on recorded capital change and ${formatCompactCurrency(monthlyIncome, masked)} monthly income.`}</p></article>
        <article><span>Emergency runway</span><strong>{runway === null ? "—" : masked ? "•• months" : `${runway.toFixed(1)} months`}</strong><p>{runway === null ? "Add monthly expenses above to calculate runway." : `Cash buffer divided by ${formatCompactCurrency(monthlyExpenses, masked)} monthly expenses.`}</p></article>
        <article><span>Capital pace · 6 months</span><strong className={pace6 && pace6.amountPerMonth < 0 ? "is-negative" : ""}>{pace6 ? <CompactCurrency value={pace6.amountPerMonth} masked={masked} /> : "—"}</strong><p>{pace6 ? `Recorded change, adjusted for ${formatCompactCurrency(pace6.oneOffAdjustment, masked)} in one-off events.` : "Add more snapshot history to establish a pace."}</p></article>
      </div>
      {pace6 && monthlyIncome !== null && pace6.amountPerMonth > monthlyIncome ? <aside className="pace-callout" role="status"><strong>Capital pace is above your income.</strong> {formatCompactCurrency(pace6.amountPerMonth, masked)} a month vs {formatCompactCurrency(monthlyIncome, masked)} take-home. Untagged one-offs or other income may be inflating it. <button className="goal-notice-link" type="button" onClick={onOpenSnapshots}>Review one-offs →</button></aside> : null}
    </section>

    {hasEquityPlan ? (
      <section className="ruled-panel plan-equity-section" aria-labelledby="equity-outlook-heading">
        <div className="section-heading plan-equity-heading">
          <div>
            <h2 id="equity-outlook-heading">Career &amp; equity</h2>
            <p>Current and past roles, ESPP plans, and RSU schedules. Unvested equity is excluded from net worth.</p>
          </div>
          {onOpenSettings ? (
            <button type="button" className="goal-notice-link plan-equity-edit-link" onClick={onOpenSettings}>
              Edit
            </button>
          ) : null}
        </div>

        {/* Mobile PDF layout (Page 4, Screen 2): 3 clean white rounded cards */}
        <div className="mobile-equity-layout">
          {rsuSummary.events.length > 0 ? (() => {
            const previewVests = rsuSummary.upcomingEvents.slice(0, 3);
            const maxVestAmt = Math.max(...previewVests.map((v) => v.amount), 1);
            const nextDate = rsuSummary.nextVest?.date;
            let monthsUntil: number | null = null;
            if (nextDate) {
              const ms = Date.parse(`${nextDate}T00:00:00Z`) - Date.parse(`${asOfDate}T00:00:00Z`);
              monthsUntil = Math.max(0, Math.round(ms / (30.4375 * 86_400_000)));
            }
            const nextLabel = nextDate
              ? `Next vest ${formatDateLabel(nextDate)}${monthsUntil !== null ? `, in ${monthsUntil} ${monthsUntil === 1 ? "month" : "months"}` : ""}`
              : "All scheduled grants vested.";
            return (
              <div className="mob-eq-card">
                <span className="mob-eq-eyebrow">Unvested RSU</span>
                <strong className="mob-eq-hero"><CompactCurrency value={rsuSummary.unvestedTotal} masked={masked} /></strong>
                <p className="mob-eq-sub">{nextLabel}</p>
                {previewVests.length > 0 ? (
                  <div className="mob-eq-bars" aria-label="Upcoming RSU vests">
                    {previewVests.map((vest, idx) => {
                      const heightPct = Math.max(48, Math.round((vest.amount / maxVestAmt) * 100));
                      const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }).format(
                        new Date(`${vest.date}T00:00:00Z`)
                      );
                      return (
                        <div className="mob-eq-bar-col" key={`${vest.grantId}-${vest.date}-${idx}`}>
                          <span className="mob-eq-bar-val">{formatCompactCurrency(vest.amount, masked)}</span>
                          <span
                            className={`mob-eq-bar is-tier-${Math.min(idx, 2)}`}
                            style={{ height: `${Math.round(heightPct * 0.44)}px` }}
                          />
                          <small className="mob-eq-bar-date">{monthLabel}</small>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                <p className="mob-eq-footnote">Not counted in net worth until vested.</p>
              </div>
            );
          })() : null}

          {(currentCashComp > 0 || esppProjection) ? (
            <div className="mob-eq-card mob-eq-list">
              {currentCashComp > 0 ? (
                <div className="mob-eq-row">
                  <div>
                    <strong>Annual cash comp</strong>
                    <small>
                      {formatCompactCurrency(currentComp.annualBase, masked)} base
                      {currentComp.annualBonus > 0 ? ` + ${formatCompactCurrency(currentComp.annualBonus, masked)} bonus` : ""}
                    </small>
                  </div>
                  <b>{formatCompactCurrency(currentCashComp, masked)}</b>
                </div>
              ) : null}
              {esppProjection ? (
                <div className="mob-eq-row">
                  <div>
                    <strong>ESPP a year</strong>
                    <small>
                      {currentCompany?.espp?.percentOfBase ?? 0}% of base
                      {esppProjection.annualDiscountGain > 0 ? ` · est. gain ≈ ${formatCompactCurrency(esppProjection.annualDiscountGain, masked)}` : ""}
                    </small>
                  </div>
                  <b>{formatCompactCurrency(esppProjection.annualContribution, masked)}</b>
                </div>
              ) : null}
            </div>
          ) : null}

          {companies.length > 0 ? (
            <div className="mob-eq-employers">
              <span className="mob-eq-section-label">Employers</span>
              <div className="mob-eq-card mob-eq-list">
                {companies.map((company) => {
                  const isCurrent = !company.endDate;
                  return (
                    <button
                      key={company.id}
                      type="button"
                      className="mob-eq-row mob-eq-row-btn"
                      onClick={onOpenSettings}
                    >
                      <div>
                        <strong>{company.name}</strong>
                        <small>
                          {formatDateLabel(company.startDate)} – {company.endDate ? formatDateLabel(company.endDate) : "Present"}
                        </small>
                      </div>
                      <span className="mob-eq-row-right">
                        {isCurrent ? <span className="mob-eq-current-pill">Current</span> : null}
                        <span className="mob-eq-chevron" aria-hidden="true">›</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>

        <div className="desktop-equity-layout">
        {(currentCashComp > 0 || rsuSummary.events.length > 0 || esppProjection) ? (
          <div className="plan-metric-grid plan-equity-grid">
            {currentCashComp > 0 ? (
              <article>
                <span>Annual cash comp</span>
                <strong><CompactCurrency value={currentCashComp} masked={masked} /></strong>
                <p>
                  {formatCompactCurrency(currentComp.annualBase, masked)} base
                  {currentComp.annualBonus > 0 ? ` + ${formatCompactCurrency(currentComp.annualBonus, masked)} bonus` : ""}.
                </p>
              </article>
            ) : null}
            {rsuSummary.events.length > 0 ? (
              <>
                <article>
                  <span>Unvested RSU</span>
                  <strong><CompactCurrency value={rsuSummary.unvestedTotal} masked={masked} /></strong>
                  <p>
                    {rsuSummary.nextVest
                      ? `Next ${formatDateLabel(rsuSummary.nextVest.date)} · ${formatCompactCurrency(rsuSummary.nextVest.amount, masked)}`
                      : "All scheduled grants vested."}
                  </p>
                </article>
                <article>
                  <span>Next 12 months</span>
                  <strong><CompactCurrency value={rsuSummary.next12Months} masked={masked} /></strong>
                  <p>Scheduled vests ahead.</p>
                </article>
              </>
            ) : null}
            {esppProjection ? (
              <article>
                <span>ESPP / year</span>
                <strong><CompactCurrency value={esppProjection.annualContribution} masked={masked} /></strong>
                <p>
                  {currentCompany?.espp?.percentOfBase ?? 0}% of base
                  {esppProjection.annualDiscountGain > 0 ? ` · ~${formatCompactCurrency(esppProjection.annualDiscountGain, masked)} est. gain` : ""}.
                </p>
              </article>
            ) : null}
          </div>
        ) : null}

        {companies.length > 0 ? (
          <div className="plan-employers-block" aria-label="Employers">
            <p className="plan-sub-eyebrow">Employers</p>
            <div className="plan-employers-list">
              {companies.map((company) => {
                const comp = getLatestComp(company);
                const cashComp = comp.annualBase + comp.annualBonus;
                const isCurrent = !company.endDate;
                const companyGrants = company.rsuGrants ?? [];
                const hasRsu = companyGrants.length > 0;
                const hasEspp = Boolean(company.espp?.enabled);
                const metaParts: string[] = [];
                if (hasEspp && company.espp) {
                  metaParts.push(
                    `ESPP ${company.espp.percentOfBase}% of base · ${company.espp.discountPercent}% discount · ${company.espp.offeringMonths}m offering`
                  );
                }
                if (companyGrants.length > 0) {
                  const totalGranted = companyGrants.reduce((sum, g) => sum + g.totalValue, 0);
                  metaParts.push(
                    `${companyGrants.length} RSU grant${companyGrants.length === 1 ? "" : "s"} · ${formatCompactCurrency(totalGranted, masked)}`
                  );
                }
                return (
                  <article key={company.id} className={`plan-employer-row${isCurrent ? "" : " is-past"}`}>
                    <div className="plan-employer-main">
                      <div className="plan-employer-title">
                        <strong>{company.name}</strong>
                        <span className="settings-equity-tags plan-employer-tags">
                          {isCurrent ? <span className="settings-equity-tag is-current">Current</span> : null}
                          {hasRsu ? <span className="settings-equity-tag">RSU</span> : null}
                          {hasEspp ? <span className="settings-equity-tag">ESPP</span> : null}
                        </span>
                      </div>
                      <small className="plan-employer-tenure">
                        {formatDateLabel(company.startDate)} – {company.endDate ? formatDateLabel(company.endDate) : "Present"}
                      </small>
                      {metaParts.length > 0 ? (
                        <small className="plan-employer-details">{metaParts.join(" · ")}</small>
                      ) : null}
                    </div>
                    <div className="plan-employer-comp">
                      <strong>{cashComp > 0 ? formatCompactCurrency(cashComp, masked) : "—"}</strong>
                      {cashComp > 0 ? (
                        <small>
                          {formatCompactCurrency(comp.annualBase, masked)} base
                          {comp.annualBonus > 0 ? ` + ${formatCompactCurrency(comp.annualBonus, masked)} bonus` : ""}
                        </small>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        ) : null}

        {(rsuSummary.vestedToDate > 0 || latestRsuHeld > 0 || (esppProjection && esppProjection.completedPeriods > 0)) ? (
          <div className="plan-equity-footnotes">
            {(rsuSummary.vestedToDate > 0 || latestRsuHeld > 0) ? (
              <p className="plan-equity-comparison">
                RSU vested on schedule: <strong>{formatCompactCurrency(rsuSummary.vestedToDate, masked)}</strong> · Held in latest snapshot: <strong>{formatCompactCurrency(latestRsuHeld, masked)}</strong>
              </p>
            ) : null}
            {esppProjection && esppProjection.completedPeriods > 0 ? (
              <p className="plan-equity-comparison">
                ESPP completed: <strong>{esppProjection.completedPeriods}</strong> offering{esppProjection.completedPeriods === 1 ? "" : "s"} ({formatCompactCurrency(esppProjection.contributedToDate, masked)})
                {esppProjection.nextPurchaseDate ? <> · Next purchase <strong>{formatDateLabel(esppProjection.nextPurchaseDate)}</strong></> : null}
              </p>
            ) : null}
          </div>
        ) : null}

        {rsuSummary.events.length > 0 ? (
          <details className="trend-data-details plan-vest-details">
            <summary><span>Vest timeline · {rsuSummary.upcomingEvents.length} upcoming · {rsuSummary.pastEvents.length} past</span><i aria-hidden="true" /></summary>
            <div className="plan-vest-list">
              {[...rsuSummary.upcomingEvents, ...[...rsuSummary.pastEvents].reverse()].map((event) => (
                <div key={`${event.grantId}-${event.date}-${event.isCliff ? "c" : "v"}`} className={`plan-vest-row${event.isPast ? " is-past-vest" : ""}`}>
                  <div className="plan-vest-left">
                    <strong>{formatDateLabel(event.date)}</strong>
                    <small>{event.grantLabel}{event.roleName ? ` · ${event.roleName}` : ""}</small>
                  </div>
                  <span className={`goal-status-chip ${event.isPast ? "is-muted" : event.isCliff ? "is-on-track" : "is-ahead"}`}>
                    {event.isPast ? "Vested" : event.isCliff ? "Cliff" : "Scheduled"}
                  </span>
                  <strong className="plan-vest-amount">{formatCompactCurrency(event.amount, masked)}</strong>
                </div>
              ))}
            </div>
          </details>
        ) : null}
        </div>
      </section>
    ) : null}

    <section className="ruled-panel settings-section plan-assumptions-section" aria-labelledby="assumptions-heading">
      <div className="section-heading"><div><h2 id="assumptions-heading">Assumptions</h2><p>Salary, expenses, and planning settings. Recorded snapshots never change.</p></div></div>

      <div className="assumption-disclosure money-assumption-row">
        <button className="money-assumption-trigger" type="button" aria-haspopup="dialog" onClick={() => setActiveModal("incomeHistory")}>
          <span><strong>Monthly income</strong><small>Take-home pay and other regular income, starting on the date shown.</small></span>
          <b>{monthlyIncome === null ? "Not set" : <CompactCurrency value={monthlyIncome} masked={hideSavedAmounts} />}</b>
        </button>
      </div>

      <div className="assumption-disclosure money-assumption-row">
        <button className="money-assumption-trigger" type="button" aria-haspopup="dialog" onClick={() => setActiveModal("expenseHistory")}>
          <span><strong>Monthly expenses</strong><small>Regular spending used to calculate emergency runway.</small></span>
          <b>{monthlyExpenses === null ? "Not set" : <CompactCurrency value={monthlyExpenses} masked={hideSavedAmounts} />}</b>
        </button>
      </div>

      <div className="assumption-disclosure money-assumption-row">
        <button className="money-assumption-trigger" type="button" aria-haspopup="dialog" onClick={openMarketReturnModal}>
          <span><strong>Expected market return</strong><small>Used to project goal timelines.</small></span>
          <b>{dataset.plan.expectedMarketReturn === null ? "Not set" : hideSavedAmounts ? "••% a year" : `${(dataset.plan.expectedMarketReturn * 100).toFixed(1)}% a year`}</b>
        </button>
      </div>

      <div className="assumption-disclosure money-assumption-row">
        <button className="money-assumption-trigger" type="button" aria-haspopup="dialog" onClick={openEmergencyFundModal}>
          <span><strong>Emergency fund target</strong><small>Used to assess your cash buffer.</small></span>
          <b>{dataset.plan.emergencyFundMonths} months</b>
        </button>
      </div>

      {hasEquityPlan ? (
        <div className="assumption-disclosure money-assumption-row">
          <button className="money-assumption-trigger" type="button" aria-haspopup="dialog" onClick={openEquityProjectionModal}>
            <span><strong>Upcoming equity projection</strong><small>Post-tax comparison toggle, tax %, and return % for RSU &amp; ESPP.</small></span>
            <b>{includeUpcomingEquity ? `On · ${rsuAnnualReturn}% / ${esppAnnualReturn}% return` : "Off"}</b>
          </button>
        </div>
      ) : null}
    </section>

    {/* Apple-style Goal Sheet (Add & Edit Goal, Page 11) */}
    {goalSheet ? createPortal(<div className="modal-backdrop apple-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeSheet(); }}>
      <section ref={sheetDialogRef} className="apple-card-dialog" role="dialog" aria-modal="true" aria-labelledby="goal-sheet-title" tabIndex={-1}>
        <header className="apple-sheet-header">
          <button ref={sheetCloseRef} className="apple-sheet-cancel" type="button" onClick={closeSheet}>Cancel</button>
          <h2 id="goal-sheet-title">{goalSheet.mode === "edit" ? (name || "Goal") : "Add a goal"}</h2>
          <button className="apple-sheet-submit" type="button" onClick={() => submitSheet()} disabled={!canSaveGoal}>
            {goalSheet.mode === "edit" ? "Save goal" : "Add goal"}
          </button>
        </header>

        <form onSubmit={(e) => { e.preventDefault(); submitSheet(); }}>
          <div className="apple-list-group">
            <label className="apple-list-row">
              <span className="apple-list-label">Name</span>
              <input
                className="apple-list-input"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Home down payment"
              />
            </label>

            <label className="apple-list-row">
              <div className="apple-list-label">
                <span>Target amount</span>
                {parsedGoalAmount > 0 ? (
                  <small className="apple-list-label-sub">= {formatCompactCurrency(parsedGoalAmount, false)}</small>
                ) : null}
              </div>
              <input
                className="apple-list-input"
                required
                inputMode="decimal"
                type="number"
                min="1"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder={`${getCurrencySymbol()}0`}
              />
            </label>

            <div className="apple-list-row">
              <span className="apple-list-label">Target date</span>
              <button
                type="button"
                className={`apple-list-date-trigger ${!targetDate ? "is-empty" : ""}`}
                onClick={(e) => {
                  setDatePickerAnchor(e.currentTarget);
                  setDatePickerTarget("goal");
                }}
              >
                {targetDate ? formatDateLabel(targetDate) : "No date"} <span className="chevron">›</span>
              </button>
            </div>

            <div className="apple-list-row">
              <span className="apple-list-label">Type</span>
              <div className="apple-segmented-control" role="group" aria-label="Goal type">
                <button
                  type="button"
                  className={`apple-segmented-btn ${goalType === "milestone" ? "is-active" : ""}`}
                  onClick={() => setGoalType("milestone")}
                >
                  Short-term
                </button>
                <button
                  type="button"
                  className={`apple-segmented-btn ${goalType === "long-term" ? "is-active" : ""}`}
                  onClick={() => setGoalType("long-term")}
                >
                  Long-term
                </button>
              </div>
            </div>
          </div>

          {goalSheet.mode === "add" && (
            <div>
              <p className="goal-suggestions-header">SUGGESTIONS</p>
              <div className="goal-suggestions-pills">
                <button type="button" className="goal-suggestion-pill" onClick={() => setAmount("12500000")}>
                  {formatCompactCurrency(12_500_000, false)} · next milestone
                </button>
                <button type="button" className="goal-suggestion-pill" onClick={() => setAmount("50000000")}>
                  {formatCompactCurrency(50_000_000, false)}
                </button>
                <button type="button" className="goal-suggestion-pill" onClick={() => setAmount("100000000")}>
                  {formatCompactCurrency(100_000_000, false)}
                </button>
              </div>
              <p className="goal-suggestion-hint">Add a name and amount to see your projection.</p>
            </div>
          )}

          {goalSheet.mode === "edit" && (() => {
            const view = goalViews.find((item) => item.goal.id === goalSheet.id);
            return (
              <div>
                <div className="goal-projection-card">
                  <div className="goal-projection-row">
                    <dt>At {expectedReturn !== null ? `${(expectedReturn * 100).toFixed(1)}%` : "0%"} a year</dt>
                    <dd>{view?.expected ? `${view.expected.label}${view.status ? ` · ${view.status.label}` : ""}` : hasPace ? "—" : "needs a positive pace"}</dd>
                  </div>
                  {showZeroScenario && (
                    <div className="goal-projection-row">
                      <dt>No market growth</dt>
                      <dd>{view?.zero ? view.zero.label : hasPace ? "—" : "needs a positive pace"}</dd>
                    </div>
                  )}
                  {includeUpcomingEquity && view?.withEquity && (
                    <div className="goal-projection-row">
                      <dt>With post-tax equity</dt>
                      <dd>
                        {view.withEquity.label}
                        {view.withEquity.monthsSaved && view.withEquity.monthsSaved > 0 ? ` · ${view.withEquity.monthsSaved}m sooner` : ""}
                      </dd>
                    </div>
                  )}
                  {view?.required !== null && view?.required !== undefined && (
                    <div className="goal-projection-row">
                      <dt>To hit your date</dt>
                      <dd>{view.required > 0 ? `needs ≈ ${view.required >= 100_000 ? formatLakhsPerMonth(view.required, masked) : formatCompactCurrency(view.required, masked)} a month` : "on pace already"}</dd>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="goal-remove-link-btn"
                  onClick={() => setRemoveConfirmOpen(true)}
                >
                  Remove goal
                </button>
              </div>
            );
          })()}
        </form>
      </section>
    </div>, document.body) : null}

    {/* Remove Goal Confirmation Alert (Page 15) */}
    <AlertModal
      open={removeConfirmOpen}
      title="Remove this goal?"
      description={`${name || "This goal"} (${parsedGoalAmount > 0 ? formatCompactCurrency(parsedGoalAmount, masked) : `${getCurrencySymbol()}0`}) will be removed. You can undo for 8 seconds.`}
      actionLabel="Remove goal"
      cancelLabel="Cancel"
      variant="danger"
      onCancel={() => setRemoveConfirmOpen(false)}
      onAction={removeGoal}
    />

    {removedGoal ? <div className="goal-toast" role="status"><span>Removed {removedGoal.goal.name}.</span><button type="button" onClick={undoRemove}>Undo</button></div> : null}

    {/* Assumptions & History Modals (Pages 8 & 12) */}
    {activeModal ? createPortal(<div className="modal-backdrop apple-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setActiveModal(null); }}>
      {activeModal === "incomeHistory" ? (
        <MoneyHistoryDialog
          dialogRef={dialogRef}
          closeButtonRef={closeButtonRef}
          kind="incomeHistory"
          title="Monthly income"
          description="Take-home pay and other regular income."
          values={incomeHistory}
          asOfDate={asOfDate}
          currentAmount={monthlyIncome}
          date={incomeDate}
          amount={incomeAmount}
          hidden={hideSavedAmounts}
          onOpenDatePicker={(el) => {
            setDatePickerAnchor(el);
            setDatePickerTarget("income");
          }}
          onAmountChange={setIncomeAmount}
          onAdd={() => addHistory("incomeHistory")}
          onEdit={editHistory}
          onDelete={deleteHistory}
          onClose={() => setActiveModal(null)}
        />
      ) : activeModal === "expenseHistory" ? (
        <MoneyHistoryDialog
          dialogRef={dialogRef}
          closeButtonRef={closeButtonRef}
          kind="expenseHistory"
          title="Monthly expenses"
          description="Regular spending used to calculate your emergency runway."
          values={expenseHistory}
          asOfDate={asOfDate}
          currentAmount={monthlyExpenses}
          date={expenseDate}
          amount={expenseAmount}
          hidden={hideSavedAmounts}
          onOpenDatePicker={(el) => {
            setDatePickerAnchor(el);
            setDatePickerTarget("expense");
          }}
          onAmountChange={setExpenseAmount}
          onAdd={() => addHistory("expenseHistory")}
          onEdit={editHistory}
          onDelete={deleteHistory}
          onClose={() => setActiveModal(null)}
        />
      ) : activeModal === "marketReturn" ? (
        <SettingsDialogShell dialogRef={dialogRef} closeButtonRef={closeButtonRef} id="market-return-dialog" title="Expected market return" onClose={() => setActiveModal(null)}>
          <form className="expected-return-form" onSubmit={saveMarketReturn}>
            <div className="segmented-control expected-return-mode" role="group" aria-label="Market return source">
              <button type="button" className={returnMode === "observed" ? "is-selected" : ""} aria-pressed={returnMode === "observed"} onClick={useOverallReturn} disabled={overallReturnLoading || overallReturn === null}>Observed</button>
              <button type="button" className={returnMode === "custom" ? "is-selected" : ""} aria-pressed={returnMode === "custom"} onClick={() => setReturnMode("custom")}>Custom</button>
            </div>
            <label className="expected-return-field" htmlFor="expected-return-value">
              <span className="expected-return-label">Expected annual return</span>
              <span className="expected-return-value">
                <input id="expected-return-value" className="expected-return-input modal-value-input" aria-label="Expected annual return in percent" type={hideSavedAmounts ? "text" : "number"} inputMode="decimal" step="0.1" disabled={hideSavedAmounts || returnMode === "observed"} value={hideSavedAmounts ? "••••" : marketReturnDraft} onChange={(event) => setMarketReturnDraft(event.target.value)} />
                <span aria-hidden="true">%</span>
              </span>
            </label>
            <p className="expected-return-observed">{overallReturnLoading ? "Calculating observed return…" : overallReturn === null ? "Observed return is unavailable." : `Observed return is ${hideSavedAmounts ? "••%" : `${(overallReturn * 100).toFixed(2)}%`} a year.`}</p>
            <SwitchControl className="expected-return-scenario" label="Also show a 0% scenario" description="Compare against no market growth." checked={showZeroReturnScenarioDraft} onChange={setShowZeroReturnScenarioDraft} />
            <button className="apple-modal-footer-save" type="submit" disabled={returnMode === "observed" ? overallReturn === null : marketReturnDraft.trim() !== "" && !Number.isFinite(Number(marketReturnDraft))}>Save</button>
          </form>
        </SettingsDialogShell>
      ) : activeModal === "equityProjection" ? (
        <SettingsDialogShell dialogRef={dialogRef} closeButtonRef={closeButtonRef} id="equity-projection-dialog" title="Upcoming equity projection" onClose={() => setActiveModal(null)}>
          <form className="expected-return-form" onSubmit={saveEquityProjection}>
            <SwitchControl
              className="expected-return-scenario"
              label="Compare with post-tax upcoming equity"
              description="Adds a second projected date alongside your baseline. Never changes net worth."
              checked={includeEquityDraft}
              onChange={setIncludeEquityDraft}
            />
            <div className="apple-list-group">
              <label className="apple-list-row">
                <div>
                  <span className="apple-list-label">RSU vest tax %</span>
                  <small className="apple-list-label-sub">Withheld at vest</small>
                </div>
                <input
                  className="apple-list-input"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  inputMode="decimal"
                  value={rsuTaxDraft}
                  onChange={(e) => setRsuTaxDraft(e.target.value)}
                />
              </label>
              <label className="apple-list-row">
                <div>
                  <span className="apple-list-label">ESPP discount tax %</span>
                  <small className="apple-list-label-sub">Tax on discount gain only</small>
                </div>
                <input
                  className="apple-list-input"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  inputMode="decimal"
                  value={esppTaxDraft}
                  onChange={(e) => setEsppTaxDraft(e.target.value)}
                />
              </label>
              <label className="apple-list-row">
                <div>
                  <span className="apple-list-label">RSU annual return %</span>
                  <small className="apple-list-label-sub">Growth before vest (0% = flat)</small>
                </div>
                <input
                  className="apple-list-input"
                  type="number"
                  min="-99"
                  step="0.5"
                  inputMode="decimal"
                  value={rsuReturnDraft}
                  onChange={(e) => setRsuReturnDraft(e.target.value)}
                />
              </label>
              <label className="apple-list-row">
                <div>
                  <span className="apple-list-label">ESPP annual return %</span>
                  <small className="apple-list-label-sub">Growth on discount gain (0% = flat)</small>
                </div>
                <input
                  className="apple-list-input"
                  type="number"
                  min="-99"
                  step="0.5"
                  inputMode="decimal"
                  value={esppReturnDraft}
                  onChange={(e) => setEsppReturnDraft(e.target.value)}
                />
              </label>
            </div>
            <p className="money-modal-hint">
              Applies annual return from your latest snapshot to each vest/purchase date before tax. For ESPP, only the post-tax discount gain is added (payroll deductions are already in your capital pace).
            </p>
            <button
              className="apple-modal-footer-save"
              type="submit"
              disabled={
                !Number.isFinite(Number(rsuTaxDraft)) || Number(rsuTaxDraft) < 0 || Number(rsuTaxDraft) > 100 ||
                !Number.isFinite(Number(esppTaxDraft)) || Number(esppTaxDraft) < 0 || Number(esppTaxDraft) > 100 ||
                !Number.isFinite(Number(rsuReturnDraft || "0")) || Number(rsuReturnDraft || "0") <= -100 ||
                !Number.isFinite(Number(esppReturnDraft || "0")) || Number(esppReturnDraft || "0") <= -100
              }
            >
              Save
            </button>
          </form>
        </SettingsDialogShell>
      ) : (
        <SettingsDialogShell dialogRef={dialogRef} closeButtonRef={closeButtonRef} id="emergency-fund-dialog" title="Emergency fund target" onClose={() => setActiveModal(null)}>
          <form onSubmit={saveEmergencyFundTarget}>
            <div className="reminder-stepper-box">
              <div className="reminder-day-display">
                <input
                  type="number"
                  min="1"
                  max="60"
                  className="reminder-big-num"
                  style={{
                    border: "none",
                    background: "transparent",
                    textAlign: "center",
                    width: "120px",
                    outline: "none",
                    fontVariantNumeric: "tabular-nums"
                  }}
                  value={emergencyFundTargetDraft}
                  onChange={(e) => setEmergencyFundTargetDraft(e.target.value)}
                  aria-label="Target months of expenses"
                />
                <span className="reminder-sublabel">
                  {Number(emergencyFundTargetDraft) === 1 ? "month of expenses" : "months of expenses"}
                </span>
              </div>

              <div className="apple-preset-pills" style={{ marginTop: "20px", marginBottom: "8px" }}>
                {[3, 6, 9, 12].map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`apple-preset-pill ${Number(emergencyFundTargetDraft) === p ? "is-active" : ""}`}
                    onClick={() => setEmergencyFundTargetDraft(String(p))}
                  >
                    {p} months
                  </button>
                ))}
              </div>
            </div>

            <p className="money-modal-hint" style={{ textAlign: "center", marginBottom: "16px" }}>
              Your cash buffer is {totals ? formatCompactCurrency(totals.liquidBuffer, masked) : `${getCurrencySymbol()}0`}. Add monthly expenses to see how many months it covers.
            </p>

            <button
              className="apple-modal-footer-save"
              type="submit"
              disabled={!Number.isInteger(Number(emergencyFundTargetDraft)) || Number(emergencyFundTargetDraft) < 1 || Number(emergencyFundTargetDraft) > 60}
            >
              Save
            </button>
          </form>
        </SettingsDialogShell>
      )}
    </div>, document.body) : null}

    {/* Calendar Date Picker Modal (Page 14) */}
    <DatePickerModal
      open={datePickerTarget !== null}
      value={datePickerTarget === "goal" ? targetDate : datePickerTarget === "income" ? incomeDate : expenseDate}
      anchorEl={datePickerAnchor}
      onSelect={(selectedDate) => {
        if (datePickerTarget === "goal") setTargetDate(selectedDate);
        else if (datePickerTarget === "income") setIncomeDate(selectedDate);
        else if (datePickerTarget === "expense") setExpenseDate(selectedDate);
        setDatePickerTarget(null);
      }}
      onClose={() => setDatePickerTarget(null)}
    />
  </div>;
}

function monthStart() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`; }
function todayDate() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; }

type HistoryKind = "incomeHistory" | "expenseHistory";
type HistoryEditorProps = {
  dialogRef: RefObject<HTMLElement>;
  closeButtonRef: RefObject<HTMLButtonElement>;
  kind: HistoryKind;
  title: string;
  description: string;
  values: ExpenseEntry[];
  asOfDate: string;
  currentAmount: number | null;
  date: string;
  amount: string;
  hidden: boolean;
  onOpenDatePicker: (el: HTMLElement) => void;
  onAmountChange: (amount: string) => void;
  onAdd: () => void;
  onEdit: (kind: HistoryKind, from: string, amount: number) => void;
  onDelete: (kind: HistoryKind, from: string) => void;
  onClose: () => void;
};

function MoneyHistoryDialog({
  dialogRef,
  closeButtonRef,
  kind,
  title,
  description,
  values,
  asOfDate,
  currentAmount,
  date,
  amount,
  hidden,
  onOpenDatePicker,
  onAmountChange,
  onAdd,
  onEdit,
  onDelete,
  onClose
}: HistoryEditorProps) {
  const label = kind === "incomeHistory" ? "salary" : "expense";
  const current = [...values].sort((a, b) => a.from.localeCompare(b.from)).filter((item) => item.from <= asOfDate).at(-1);
  const parsedAmount = Number(amount.replace(/,/g, ""));
  const canAdd = Boolean(date && amount.trim() && Number.isFinite(parsedAmount) && parsedAmount >= 0);

  return <section ref={dialogRef} className="money-history-dialog" role="dialog" aria-modal="true" aria-labelledby={`${kind}-heading`} tabIndex={-1}>
    <header className="money-history-card-header"><button ref={closeButtonRef} className="money-history-close" type="button" onClick={onClose}>Close</button><h2 id={`${kind}-heading`}>{title}</h2></header>
    <div className="money-current-block">
      <p className="money-card-eyebrow">Current</p>
      <strong aria-live="polite">{currentAmount === null ? "—" : <CompactCurrency value={currentAmount} masked={hidden} />}</strong>
      <p>{current ? `a month · from ${formatDateLabel(current.from)}` : currentAmount === null ? (kind === "incomeHistory" ? "Not set." : "Not set. Add an amount to unlock Emergency runway.") : description}</p>
    </div>

    <div className="money-history-block">
      <h3>History</h3>
      {values.length ? <div className="money-history-list">{[...values].sort((a, b) => a.from.localeCompare(b.from)).map((item) => <div className="money-history-row" key={item.from}>
        <time dateTime={item.from}>{formatDateLabel(item.from)}</time>
        <HistoryAmount kind={kind} from={item.from} amount={item.amount} hidden={hidden} onEdit={onEdit} />
        <button type="button" className="money-history-remove" aria-label={`Remove ${label} period effective ${formatDateLabel(item.from)}`} onClick={() => onDelete(kind, item.from)}>×</button>
      </div>)}</div> : <p className="money-history-empty">No entries yet.</p>}
    </div>

    <form className="money-change-block" onSubmit={(event) => { event.preventDefault(); if (canAdd) onAdd(); }}>
      <h3>Add a change</h3>
      <div className="money-entry-row">
        <span>From</span>
        <button type="button" className="apple-list-date-trigger" onClick={(e) => onOpenDatePicker(e.currentTarget)}>
          {date ? formatDateLabel(date) : "Choose date"} <ChevronDownIcon className="chevron" size={13} />
        </button>
      </div>
      <label className="money-entry-row" htmlFor={`${kind}-amount`}><span>Monthly amount</span><span className="money-amount-input"><b>{getCurrencySymbol()}</b><input className="modal-value-input" id={`${kind}-amount`} type="number" inputMode="decimal" min="0" step="1" value={amount} onChange={(event) => onAmountChange(event.target.value)} placeholder="Enter amount" /></span></label>
      <button className="apple-modal-footer-save" type="submit" disabled={!canAdd}>Add</button>
      <p>New entries apply from their start date, so earlier months keep their old value.</p>
    </form>
  </section>;
}

function SettingsDialogShell({ dialogRef, closeButtonRef, id, title, onClose, children }: { dialogRef: RefObject<HTMLElement>; closeButtonRef: RefObject<HTMLButtonElement>; id: string; title: string; onClose: () => void; children: ReactNode }) {
  return <section ref={dialogRef} className="money-history-dialog money-settings-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-heading`} tabIndex={-1}>
    <header className="money-history-card-header"><button ref={closeButtonRef} className="money-history-close" type="button" onClick={onClose}>Close</button><h2 id={`${id}-heading`}>{title}</h2></header>
    {children}
  </section>;
}

function HistoryAmount({ kind, from, amount, hidden, onEdit }: { kind: HistoryKind; from: string; amount: number; hidden: boolean; onEdit: (kind: HistoryKind, from: string, amount: number) => void }) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(String(amount));
  const label = kind === "incomeHistory" ? "salary" : "expense";
  const symbol = getCurrencySymbol();
  return <label className="money-history-amount"><span>{symbol}</span><input className="modal-value-input" aria-label={`${label} amount from ${from}`} type="text" inputMode="decimal" readOnly={hidden} value={hidden ? "••••" : isEditing ? draft : formatCurrency(amount, false).replace(/[^\d.,−-]/g, "")} onFocus={() => { if (!hidden) { setDraft(String(amount)); setIsEditing(true); } }} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={() => {
    if (!isEditing || hidden) return;
    const value = Number(draft.replace(/[^\d.-]/g, ""));
    if (Number.isFinite(value) && value >= 0) onEdit(kind, from, value);
    else setDraft(String(amount));
    setIsEditing(false);
  }} /></label>;
}
