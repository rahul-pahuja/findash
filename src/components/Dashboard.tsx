import type { ReactNode } from "react";
import type { DataResponse, RangeKey, Snapshot } from "../lib/types";
import { formatCompactCurrency, formatDateLabel, formatLakhsPerMonth, formatSigned } from "../utils/format";
import { getIncomeHistoryFromCareer } from "../utils/schema";
import { getPeakDrawdown, getRegularCapitalPace, getSnapshotTotals } from "../utils/insights";
import { estimateMonthYear, goalStatus, pickNextGoal, projectedMonths, requiredMonthlyAmount, resolveProjectionPace, type GoalStatus } from "../utils/goalProjection";
import { Charts } from "./Charts";
import { CompactCurrency } from "./CompactCurrency";
import { TableView } from "./TableView";

interface Props {
  response: DataResponse;
  masked: boolean;
  themeMode: "light" | "dark";
  onOpenHistory: () => void;
  onEdit: (entry: Snapshot) => void;
  chartRange: RangeKey;
  onChartRangeChange: (range: RangeKey) => void;
  onOpenPlan: () => void;
}

function displayDate(date: string, includeYear = true) { return formatDateLabel(date, includeYear); }

/** "Markets gave back ₹2.07 L while you added ₹1.33 L." with unbreakable amounts. */
function marketMoveClause(marketMovement: number, hardCapitalChange: number, masked: boolean): ReactNode {
  const amount = (value: number) => <strong className="nowrap-amount">{formatCompactCurrency(Math.abs(value), masked)}</strong>;
  const market = marketMovement < 0 ? <>Markets gave back {amount(marketMovement)}</>
    : marketMovement > 0 ? <>Markets added {amount(marketMovement)}</>
      : <>Markets were flat</>;
  const you = hardCapitalChange > 0 ? <>while you added {amount(hardCapitalChange)}</>
    : hardCapitalChange < 0 ? <>while you drew down {amount(hardCapitalChange)}</>
      : <>while your saving held flat</>;
  return <>{market} {you}.</>;
}

export function Dashboard({ response, masked, themeMode, onOpenHistory, onEdit, chartRange, onChartRangeChange, onOpenPlan }: Props) {
  const entries = [...response.dataset.snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const latest = entries[entries.length - 1];
  const previous = entries[entries.length - 2];
  if (!latest) return (
    <div className="dashboard-page page-enter">
      <section className="dashboard-hero-grid" aria-label="Empty dashboard">
        <div className="dashboard-hero-copy" data-tour="mobile-hero">
          <p className="section-eyebrow">Net worth</p>
          <h2 className="net-worth-hero is-empty-msg">No numbers yet.</h2>
          <p className="hero-change is-empty-sub">Bold strategy skipping the math. Tap <strong>+</strong> when you&apos;re ready to face it.</p>
        </div>
        <aside className="goal-tile is-empty" aria-label="Set a financial milestone">
          <p className="goal-tile-eyebrow">Next milestone</p>
          <h2>Choose what you&apos;re building towards.</h2>
          <p className="goal-tile-copy">Set a target in Plan to keep your next milestone in view.</p>
          <button className="goal-tile-cta" type="button" onClick={onOpenPlan}>Open Plan <span aria-hidden="true">→</span></button>
        </aside>
      </section>
      <section className="metric-strip" aria-label="Supporting wealth measures">
        <Metric label="Hard capital" value={<span className="metric-muted-dash">—</span>} hint="Balances + invested principal" />
        <Metric label="Market portfolio" value={<span className="metric-muted-dash">—</span>} hint="Current market value" />
        <Metric label="Unrealized gain" value={<span className="metric-muted-dash">—</span>} hint="Value less principal" />
        <Metric label="Cash buffer" value={<span className="metric-muted-dash">—</span>} hint="Bank + benefit cards" />
      </section>
    </div>
  );

  const totals = getSnapshotTotals(latest);
  const priorTotals = previous ? getSnapshotTotals(previous) : null;
  const change = priorTotals ? totals.netWorth - priorTotals.netWorth : null;
  const isEmptySnapshot = entries.length === 1 && totals.netWorth === 0 && totals.hardCapital === 0 && totals.marketValue === 0 && totals.liquidBuffer === 0;
  const drawdown = getPeakDrawdown(entries);
  const latestDerived = response.derived[latest.date];
  const marketPortfolio = latestDerived?.marketExposure ?? totals.marketValue;
  const nextGoal = pickNextGoal(response.dataset.plan.goals, totals.netWorth);
  const goalProgress = nextGoal ? Math.min(100, Math.max(0, totals.netWorth / nextGoal.targetAmount * 100)) : 0;
  const capitalPace = getRegularCapitalPace(entries, 6);
  const incomeHistory = getIncomeHistoryFromCareer(response.dataset.career.roles);
  const currentIncome = [...incomeHistory].sort((a, b) => a.from.localeCompare(b.from)).filter((item) => item.from <= latest.date).at(-1);
  const currentExpense = [...response.dataset.plan.monthlyExpenses].sort((a, b) => a.from.localeCompare(b.from)).filter((item) => item.from <= latest.date).at(-1);
  const resolvedPace = resolveProjectionPace(
    capitalPace?.amountPerMonth ?? null,
    currentIncome?.monthlyAmount ?? null,
    currentExpense?.amount ?? null
  );
  const projectionPace = resolvedPace.amountPerMonth;
  const isEstimatedPace = resolvedPace.source === "estimated";
  const expectedReturn = response.dataset.plan.expectedMarketReturn;

  // Milestone tile projection: pace plus expected return against the goal's target date.
  const projectedMonthsValue = nextGoal && projectionPace !== null && expectedReturn !== null
    ? projectedMonths(totals.netWorth, nextGoal.targetAmount, projectionPace, expectedReturn)
    : null;
  const projectedLabel = latest && projectedMonthsValue !== null ? estimateMonthYear(latest.date, projectedMonthsValue) : null;
  const goalStatusValue: GoalStatus | null = nextGoal?.targetDate && projectedMonthsValue !== null
    ? goalStatus(projectedMonthsValue, nextGoal.targetDate, latest.date)
    : null;
  const canProjectTile = Boolean(projectionPace !== null && expectedReturn !== null && projectedMonthsValue !== null);
  const requiredMonthly = nextGoal?.targetDate && expectedReturn !== null
    ? requiredMonthlyAmount(totals.netWorth, nextGoal.targetAmount, expectedReturn, latest.date, nextGoal.targetDate)
    : null;

  const hardCapitalChange = priorTotals ? totals.hardCapital - priorTotals.hardCapital : null;
  const marketMovement = priorTotals ? totals.unrealizedGain - priorTotals.unrealizedGain : null;

  return (
    <div className="dashboard-page page-enter">
      <section className="dashboard-hero-grid" aria-label="Latest wealth snapshot">
        <div className="dashboard-hero-copy" data-tour="mobile-hero">
          <p className="section-eyebrow">Net worth <span>·</span> {displayDate(latest.date)}</p>
          <h2 className={`net-worth-hero${isEmptySnapshot ? " is-empty-msg" : ""}`}>{isEmptySnapshot ? "No numbers yet." : <CompactCurrency value={totals.netWorth} masked={masked} />}</h2>
          <p className={`hero-change${!isEmptySnapshot && change !== null && change < 0 ? " is-negative" : ""}${isEmptySnapshot ? " is-empty-sub" : ""}`}>
            {isEmptySnapshot ? <>Bold strategy skipping the math. Tap <strong>+</strong> when you&apos;re ready to face it.</> : change === null ? "Your first recorded snapshot" : <>
              <strong>{formatSigned(change, masked)}</strong>
              <span> since {displayDate(previous!.date, false)}</span>
            </>}
          </p>
          {!isEmptySnapshot ? (drawdown && drawdown.amount < 0 ? <span className="peak-pill">{masked ? "••% below peak" : `${Math.abs(drawdown.percent * 100).toFixed(1)}% below peak`} · {displayDate(drawdown.peak.date, false)}</span> : <span className="peak-pill">At recorded peak</span>) : null}
          {change !== null && hardCapitalChange !== null && marketMovement !== null ? <p className="hero-note">{change < 0 ? "A small dip." : change > 0 ? "A step up." : "Holding steady."} {marketMoveClause(marketMovement, hardCapitalChange, masked)}</p> : null}
        </div>
        {nextGoal ? <aside className="goal-tile" aria-label={`Goal: ${nextGoal.name}`} onClick={onOpenPlan}>
          <div className="goal-tile-top">
            <p className="goal-tile-eyebrow">{nextGoal.name}</p>
            <span className={`goal-tile-pill${goalStatusValue ? ` is-${goalStatusValue.kind}` : " is-muted"}`}>{goalStatusValue ? goalStatusValue.label : "Can't project yet"}</span>
          </div>
          <p className="goal-tile-amount"><CompactCurrency value={nextGoal.targetAmount} masked={masked} /></p>
          <div className="goal-progress-track" role="progressbar" aria-label={`${nextGoal.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={masked ? undefined : Math.round(goalProgress)} aria-valuetext={masked ? "Progress hidden" : `${goalProgress.toFixed(1)}% complete`}><span style={{ width: masked ? "0%" : `${goalProgress}%` }} /></div>
          <p className="goal-tile-mobile-summary">
            {masked ? "••%" : `${goalProgress.toFixed(1)}%`} of {formatCompactCurrency(nextGoal.targetAmount, masked)}
            {canProjectTile && projectedLabel ? ` · ${projectedLabel} at ${isEstimatedPace ? "est. pace" : "your pace"}` : ""}
          </p>
          <div className="goal-progress-labels"><span>{masked ? "••% there" : `${goalProgress.toFixed(1)}% there`}</span><span>{formatCompactCurrency(Math.max(0, nextGoal.targetAmount - totals.netWorth), masked)} to go</span></div>
          {canProjectTile && projectedLabel ? <p className="goal-tile-line">{projectedLabel} at {isEstimatedPace ? "your estimated pace" : "your pace"}.{nextGoal.targetDate ? ` Your target is ${displayDate(nextGoal.targetDate)}.` : ""}</p> : null}
          {requiredMonthly !== null && requiredMonthly > 0 ? <p className="goal-tile-line">To hit it, add about <span className="nowrap-amount">{formatLakhsPerMonth(requiredMonthly, masked)}</span> a month.</p> : null}
          <button className="goal-edit-link" type="button" onClick={(e) => { e.stopPropagation(); onOpenPlan(); }}>Open Plan <span aria-hidden="true">→</span></button>
        </aside> : <aside className="goal-tile is-empty" aria-label="Set a financial milestone">
          <p className="goal-tile-eyebrow">Next milestone</p>
          <h2>Choose what you’re building towards.</h2>
          <p className="goal-tile-copy">Set a target in Plan to keep your next milestone in view.</p>
          <button className="goal-tile-cta" type="button" onClick={onOpenPlan}>Open Plan <span aria-hidden="true">→</span></button>
        </aside>}
      </section>

      <section className="metric-strip" aria-label="Supporting wealth measures">
        <Metric label="Hard capital" value={isEmptySnapshot ? <span className="metric-muted-dash">—</span> : <CompactCurrency value={totals.hardCapital} masked={masked} />} hint="Balances + invested principal" />
        <Metric label="Market portfolio" value={isEmptySnapshot ? <span className="metric-muted-dash">—</span> : <CompactCurrency value={marketPortfolio} masked={masked} />} hint="Current market value" />
        <Metric label="Unrealized gain" value={isEmptySnapshot ? <span className="metric-muted-dash">—</span> : <CompactCurrency value={totals.unrealizedGain} masked={masked} />} hint="Value less principal" tone={isEmptySnapshot ? undefined : totals.unrealizedGain < 0 ? "negative" : "positive"} />
        <Metric label="Cash buffer" value={isEmptySnapshot ? <span className="metric-muted-dash">—</span> : <CompactCurrency value={totals.liquidBuffer} masked={masked} />} hint="Bank + benefit cards" />
      </section>
      <Charts response={response} dataset={response.dataset} masked={masked} themeMode={themeMode} chartRange={chartRange} onChartRangeChange={onChartRangeChange} />

      <section className="recent-snapshots" aria-labelledby="recent-snapshots-title">
        <div className="section-heading-row">
          <div><h2 id="recent-snapshots-title">{entries.length === 1 ? "Latest snapshot" : "Latest snapshots"}</h2><p>{Math.min(entries.length, 3)} of {entries.length} {entries.length === 1 ? "record" : "records"}</p></div>
          <button className="text-action" type="button" onClick={onOpenHistory}>{entries.length === 1 ? "View snapshot" : `All ${entries.length} snapshots`} <span aria-hidden="true">→</span></button>
        </div>
        <TableView entries={entries} allEntries={entries} masked={masked} maxRows={3} onEdit={onEdit} />
      </section>
    </div>
  );
}

function Metric({ label, value, hint, tone }: { label: string; value: ReactNode; hint: string; tone?: "positive" | "negative" }) {
  return <article className="metric-strip-item"><p>{label}</p><strong className={tone ? `is-${tone}` : ""}>{value}</strong><span>{hint}</span></article>;
}
