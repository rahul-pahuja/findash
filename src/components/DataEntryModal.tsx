import { useEffect, useRef, useState } from "react";
import type { Career, Snapshot } from "../lib/types";
import { ASSET_KEYS, getAssetPalette, getVisibleMarketAssets } from "../utils/config";
import { formatCompactCurrency, formatCurrency, formatDateLabel, formatSigned, formatSignedPercent, getCurrencySymbol } from "../utils/format";
import { getSnapshotTotals } from "../utils/insights";
import { ChevronDownIcon, FormInput, SegmentedControl } from "./FormControls";
import { DatePickerModal } from "./DatePickerModal";
import { AlertModal } from "./AlertModal";

interface Props {
  open: boolean;
  entry: Snapshot | null;
  initialDate?: string;
  masked: boolean;
  themeMode?: "light" | "dark";
  career?: Career;
  entries: Snapshot[];
  onClose: () => void;
  onSave: (entry: Snapshot) => void;
  onDelete?: (date: string) => void;
  title?: string;
  saveLabel?: string;
  cancelLabel?: string;
  confirmOnCancel?: boolean;
  closeOnSave?: boolean;
  requireNonZero?: boolean;
}

function localToday() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const emptyEntry = (): Snapshot => ({
  date: localToday(),
  cash: { bank: 0, benefitCard: 0 },
  fixed: { cashWallet: 0, fd: 0 },
  investments: Object.fromEntries(ASSET_KEYS.map((key) => [key, { invested: 0, current: 0 }])),
  oneOffs: [],
  note: ""
});

function draftFromLatest(entries: Snapshot[], initialDate?: string): Snapshot {
  const targetDate = initialDate ?? localToday();
  const eligible = entries.filter((item) => item.date <= targetDate).sort((a, b) => a.date.localeCompare(b.date));
  const latest = eligible[eligible.length - 1];
  if (!latest) return { ...emptyEntry(), date: targetDate };
  const cloned = JSON.parse(JSON.stringify(latest)) as Snapshot;
  const investments: Snapshot["investments"] = {};
  for (const key of ASSET_KEYS) {
    investments[key] = {
      invested: cloned.investments?.[key]?.invested ?? 0,
      current: cloned.investments?.[key]?.current ?? 0
    };
  }
  return {
    ...cloned,
    date: targetDate,
    investments,
    oneOffs: [],
    note: ""
  };
}

function dateLabel(date: string) {
  return formatDateLabel(date);
}

export function DataEntryModal({
  open,
  entry,
  initialDate,
  masked,
  themeMode = "light",
  career,
  entries,
  onClose,
  onSave,
  onDelete,
  title,
  saveLabel,
  cancelLabel = "Cancel",
  confirmOnCancel = true,
  closeOnSave = true,
  requireNonZero = false
}: Props) {
  const [draft, setDraft] = useState<Snapshot>(emptyEntry());
  const [noteOpen, setNoteOpen] = useState(false);
  const [editingAmounts, setEditingAmounts] = useState<Record<string, string>>({});
  const [oneOffLabel, setOneOffLabel] = useState("");
  const [oneOffAmount, setOneOffAmount] = useState("");
  const [oneOffType, setOneOffType] = useState<"inflow" | "outflow">("inflow");
  const [oneOffOpen, setOneOffOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const contentRef = useRef<HTMLElement>(null);
  const dateBtnRef = useRef<HTMLButtonElement>(null);
  const initialDraftRef = useRef<string>("");
  const dirtyRef = useRef(false);
  const cancelRef = useRef<() => void>(() => {});
  const assetPalette = getAssetPalette(themeMode);

  useEffect(() => {
    const nextDraft = entry ? JSON.parse(JSON.stringify(entry)) as Snapshot : draftFromLatest(entries, initialDate);
    if (!nextDraft.investments) nextDraft.investments = {};
    for (const key of ASSET_KEYS) {
      if (!nextDraft.investments[key]) nextDraft.investments[key] = { invested: 0, current: 0 };
    }
    setDraft(nextDraft);
    initialDraftRef.current = JSON.stringify(nextDraft);
    dirtyRef.current = false;
    setNoteOpen(Boolean(entry?.note));
    setEditingAmounts({});
    setOneOffLabel(""); setOneOffAmount(""); setOneOffType("inflow");
    setOneOffOpen(false);
  }, [entry, initialDate, open, entries]);

  useEffect(() => {
    if (!open) return;
    const dialog = contentRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(focusableSelector) ?? []);
    focusable()[0]?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  dirtyRef.current = Boolean(initialDraftRef.current) && JSON.stringify(draft) !== initialDraftRef.current;

  if (!open) return null;

  const update = (path: string, value: string) => {
    const parsedValue = value === "" || value === "." || value === "-" ? null : Number(value.replace(/,/g, ""));
    const numberValue = parsedValue !== null && !Number.isFinite(parsedValue) ? null : parsedValue;
    setDraft((current) => {
      const next = JSON.parse(JSON.stringify(current)) as Snapshot;
      const chunks = path.split(".");
      let target = next as unknown as Record<string, unknown>;
      while (chunks.length > 1) {
        const key = chunks.shift()!;
        if (!target[key] || typeof target[key] !== "object") target[key] = {};
        target = target[key] as Record<string, unknown>;
      }
      target[chunks[0]] = numberValue;
      return next;
    });
  };

  const handleBase = (field: "date" | "note", value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const amountInput = (label: string, id: string, value: number | null, path: string, className = "") => (
      <input
        id={id}
        className={["modal-value-input", className, value === 0 ? "is-zero" : ""].filter(Boolean).join(" ")}
        type="text"
        aria-label={label}
        inputMode="decimal"
        value={editingAmounts[id] ?? (value === null ? "" : masked ? `${getCurrencySymbol()} ••••` : formatCurrency(value, false))}
        onFocus={() => setEditingAmounts((current) => ({ ...current, [id]: value === null ? "" : String(value) }))}
        onChange={(event) => {
          setEditingAmounts((current) => ({ ...current, [id]: event.target.value.replace(/[^\d.,-]/g, "") }));
          update(path, event.target.value.replace(/[^\d.,-]/g, "").replace(/,/g, ""));
        }}
        onBlur={() => setEditingAmounts((current) => {
          const next = { ...current };
          delete next[id];
          return next;
        })}
      />
  );

  const balanceFields = [
    { label: "Bank balance", id: "snapshot-bank", value: draft.cash?.bank ?? 0, path: "cash.bank", secondary: false },
    { label: "Fixed deposit", id: "snapshot-fd", value: draft.fixed?.fd ?? 0, path: "fixed.fd", secondary: false },
    { label: "Meal / benefit card", id: "snapshot-benefit-card", value: draft.cash?.benefitCard ?? 0, path: "cash.benefitCard", secondary: true },
    { label: "Cash / brokerage wallet", id: "snapshot-wallet", value: draft.fixed?.cashWallet ?? 0, path: "fixed.cashWallet", secondary: true }
  ];
  const hasSecondaryBalances = (draft.cash?.benefitCard ?? 0) !== 0 || (draft.fixed?.cashWallet ?? 0) !== 0;

  const totals = getSnapshotTotals(draft);
  const netWorth = totals.netWorth;
  const previousEntry = entries
    .filter((candidate) => candidate.date !== entry?.date && candidate.date < draft.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const previousTotals = previousEntry ? getSnapshotTotals(previousEntry) : null;
  const snapshotChange = previousTotals ? netWorth - previousTotals.netWorth : null;
  const capitalChange = previousTotals ? totals.hardCapital - previousTotals.hardCapital : null;
  const unrealizedChange = snapshotChange !== null && capitalChange !== null ? snapshotChange - capitalChange : null;
  const daysSinceLast = previousEntry ? Math.round((Date.parse(`${draft.date}T00:00:00Z`) - Date.parse(`${previousEntry.date}T00:00:00Z`)) / (1000 * 60 * 60 * 24)) : 0;
  const formattedDate = draft.date ? dateLabel(draft.date) : "Select date";
  const isToday = draft.date === localToday();
  const hasCarryForward = entries.some((item) => item.date <= localToday());
  const visibleMarketAssets = getVisibleMarketAssets(entries, career, draft);
  const balanceSubtotal = balanceFields.reduce((total, field) => total + field.value, 0);
  const marketSubtotal = totals.marketValue;
  const saveDisabled = requireNonZero && netWorth <= 0;
  const saveDraft = () => {
    if (saveDisabled) return;
    onSave(draft);
    if (closeOnSave) onClose();
  };
  const addOneOff = () => {
    const amount = Number(oneOffAmount.replace(/,/g, ""));
    if (!oneOffLabel.trim() || !Number.isFinite(amount) || amount <= 0) return;
    setDraft((current) => ({ ...current, oneOffs: [...(current.oneOffs ?? []), { id: crypto.randomUUID(), type: oneOffType, amount, label: oneOffLabel.trim() }] }));
    setOneOffLabel(""); setOneOffAmount("");
  };
  const cancelDraft = () => {
    if (confirmOnCancel && dirtyRef.current && !window.confirm("Discard your unsaved snapshot changes?")) return;
    onClose();
  };
  cancelRef.current = cancelDraft;
  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      saveDraft();
      return;
    }
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement) || event.target.type === "date") return;
    event.preventDefault();
    const fields = Array.from(contentRef.current?.querySelectorAll<HTMLInputElement>('input:not([type="date"]):not([disabled])') ?? []);
    const index = fields.indexOf(event.target);
    fields[index + 1]?.focus();
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (contentRef.current && !contentRef.current.contains(event.target as Node)) cancelDraft(); }}>
      <section ref={contentRef} className="snapshot-dialog snapshot-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="snapshot-dialog-title" tabIndex={-1} onKeyDown={handleDialogKeyDown}>
        <header className="snapshot-sheet-header">
          <button type="button" className="snapshot-sheet-action" onClick={cancelDraft}>{cancelLabel}</button>
          <h2 id="snapshot-dialog-title">{title ?? (entry ? "Edit snapshot" : "New snapshot")}</h2>
          <button type="button" className="snapshot-sheet-action snapshot-sheet-save" onClick={saveDraft} disabled={saveDisabled}>{saveLabel ?? "Save"}</button>
        </header>

        <div className="snapshot-dialog-body snapshot-editor-body">
          <section className="snapshot-net-worth" aria-label="Live snapshot summary">
            <span className="snapshot-net-worth-label">Net worth · live</span>
            <strong>{formatCurrency(netWorth, masked)}</strong>
            {snapshotChange === null ? (
              <span className="snapshot-period-change snapshot-period-change--neutral">No earlier snapshot</span>
            ) : (
              <span className={`snapshot-period-change${snapshotChange < 0 ? " is-negative" : ""}`}>
                {formatSigned(snapshotChange, masked)} since {previousEntry ? dateLabel(previousEntry.date) : "previous snapshot"}
              </span>
            )}
            {capitalChange !== null && unrealizedChange !== null ? (
              <span className="snapshot-movement-summary">
                {capitalChange >= 0 ? `You added ${formatCompactCurrency(capitalChange, masked)}` : `You drew ${formatCompactCurrency(Math.abs(capitalChange), masked)}`} · markets {formatSigned(unrealizedChange, masked)}
              </span>
            ) : null}
          </section>

          <div className="snapshot-date-panel">
            <div className="snapshot-date-control-wrap">
              <button
                ref={dateBtnRef}
                type="button"
                className="snapshot-date-control"
                onClick={() => setDatePickerOpen(true)}
                aria-label={`Change snapshot date, currently ${formattedDate}`}
              >
                <span>{!entry && isToday ? `Today, ${formattedDate}` : formattedDate}</span>
                <ChevronDownIcon className="snapshot-date-chevron" size={14} />
              </button>
            </div>
          </div>

          {!entry && daysSinceLast >= 28 ? (
            <aside className="snapshot-overdue-banner">
              {daysSinceLast} days since your last snapshot. October slipped by. Welcome back.
            </aside>
          ) : null}

          <section className="snapshot-editor-section" aria-labelledby="snapshot-balances-heading">
            <div className="snapshot-editor-section-heading">
              <h3 id="snapshot-balances-heading">Cash, deposits and wallet</h3>
              <strong>{formatCurrency(balanceSubtotal, masked)}</strong>
            </div>
            <div className="snapshot-balance-list snapshot-form-surface">
              {balanceFields
                .filter((field) => !field.secondary || hasSecondaryBalances || editingAmounts[field.id] !== undefined)
                .map((field) => (
                  <label className="snapshot-balance-row" htmlFor={field.id} key={field.id}>
                    <span>{field.label}</span>
                    {amountInput(field.label, field.id, field.value, field.path)}
                  </label>
                ))}
            </div>
            {!hasSecondaryBalances && (
              <details className="snapshot-secondary-balances">
                <summary>+ Add benefit card or cash wallet</summary>
                <div className="snapshot-balance-list snapshot-form-surface">
                  {balanceFields.filter((field) => field.secondary).map((field) => (
                    <label className="snapshot-balance-row" htmlFor={field.id} key={field.id}>
                      <span>{field.label}</span>
                      {amountInput(field.label, field.id, field.value, field.path)}
                    </label>
                  ))}
                </div>
              </details>
            )}
          </section>

          <section className="snapshot-editor-section snapshot-investments-section" aria-labelledby="market-assets-heading">
            <div className="snapshot-editor-section-heading">
              <h3 id="market-assets-heading">Market investments</h3>
              <strong>{formatCurrency(marketSubtotal, masked)}</strong>
            </div>
            <div className="snapshot-investment-list snapshot-form-surface">
              {visibleMarketAssets.map((meta) => {
                const asset = meta.key;
                const invested = draft.investments?.[asset]?.invested ?? 0;
                const current = draft.investments?.[asset]?.current ?? 0;
                const gain = current - invested;
                const hasValues = invested !== 0 || current !== 0;
                const percent = invested > 0 ? ` (${formatSignedPercent(gain / invested, false)})` : "";
                return (
                  <article className="snapshot-investment-row" key={asset}>
                    <div className="snapshot-investment-main">
                      <h4><i className="snapshot-asset-dot" style={{ backgroundColor: assetPalette[asset] }} />{meta.label}</h4>
                      {amountInput(`${meta.label} current value`, `snapshot-${asset}-current`, current, `investments.${asset}.current`, "snapshot-current-value")}
                    </div>
                    <div className="snapshot-investment-meta">
                      <label className="snapshot-invested-editable" htmlFor={`snapshot-${asset}-invested`}>
                        <span>Invested</span>
                        {amountInput(`${meta.label} invested`, `snapshot-${asset}-invested`, invested, `investments.${asset}.invested`)}
                      </label>
                      <p className={`snapshot-investment-performance${gain < 0 ? " is-negative" : ""}${hasValues ? "" : " is-neutral"}`}>
                        {hasValues ? masked ? `${getCurrencySymbol()} ••••` : <>{formatSigned(gain, false)}{percent}</> : "—"}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="snapshot-editor-section one-off-section" aria-labelledby="one-off-heading">
            <div className="snapshot-editor-section-heading"><div><h3 id="one-off-heading">One-off cash events</h3><p>Bonuses, trips, big purchases. Recurring income and spending live in Plan.</p></div></div>
            {draft.oneOffs?.length ? <div className="one-off-list">{draft.oneOffs.map((item) => <div key={item.id}><span className={`one-off-type is-${item.type}`}>{item.type === "inflow" ? "In" : "Out"}</span><strong>{item.label}</strong><span>{masked ? `${getCurrencySymbol()} ••••` : formatCurrency(item.amount, false)}</span><button type="button" aria-label={`Remove ${item.label}`} onClick={() => setDraft((current) => ({ ...current, oneOffs: (current.oneOffs ?? []).filter((event) => event.id !== item.id) }))}>×</button></div>)}</div> : null}
            <button type="button" className="one-off-toggle" aria-expanded={oneOffOpen} onClick={() => setOneOffOpen((open) => !open)}><span>{oneOffOpen ? "− Add one-off in/out" : "+ Add one-off in/out"}</span><i aria-hidden="true">{oneOffOpen ? "⌃" : "›"}</i></button>
            {oneOffOpen ? <div className="one-off-add-row">
              <SegmentedControl ariaLabel="Cash event direction" value={oneOffType} onChange={setOneOffType} className="one-off-direction" options={[{ value: "inflow", label: "Inflow" }, { value: "outflow", label: "Outflow" }]} />
              <FormInput aria-label="Cash event label" className="modal-text-input" value={oneOffLabel} onChange={(event) => setOneOffLabel(event.target.value)} placeholder="Bonus, travel, medical…" />
              <FormInput aria-label="Cash event amount" className="modal-value-input" type="number" min="1" inputMode="decimal" value={oneOffAmount} onChange={(event) => setOneOffAmount(event.target.value)} placeholder={`Amount in ${getCurrencySymbol()}`} />
              <button type="button" className="primary-action" onClick={addOneOff}>Add event</button>
            </div> : null}
          </section>

          <section className="snapshot-note-section" aria-labelledby="snapshot-notes-heading">
            <button
              type="button"
              className="snapshot-note-toggle"
              aria-expanded={noteOpen}
              aria-controls="snapshot-note-content"
              onClick={() => setNoteOpen((value) => !value)}
            >
              <span aria-hidden="true">{noteOpen ? "−" : "+"}</span>
              <span id="snapshot-notes-heading">{draft.note ? "Note" : "Add a note"}</span>
              <span className="snapshot-note-hint">
                {draft.note ? draft.note : "Shows as a marker on your charts"}
              </span>
            </button>
            {noteOpen && (
              <div id="snapshot-note-content" className="snapshot-note-content field entry-field">
                <label htmlFor="snapshot-note" className="sr-only">Snapshot note</label>
                <textarea id="snapshot-note" value={draft.note ?? ""} onChange={(event) => handleBase("note", event.target.value)} rows={2} placeholder="Add context for a major expense or portfolio change" />
                <span className="snapshot-note-helper">Shows as a marker on your charts.</span>
              </div>
            )}
          </section>

          {entry && onDelete ? (
            <button
              type="button"
              className="snapshot-delete-trigger"
              onClick={() => setDeleteConfirmOpen(true)}
            >
              <span>Delete snapshot</span>
              <span aria-hidden="true">›</span>
            </button>
          ) : null}

          <p className="snapshot-carry-forward">
            {entry ? "Update the values recorded for this date." : hasCarryForward ? "Values are carried over from your last snapshot. Change only what moved." : "Enter your balances and investment values for this date."}
          </p>
        </div>
      </section>

      {/* Date Picker Modal */}
      <DatePickerModal
        open={datePickerOpen}
        value={draft.date}
        anchorEl={dateBtnRef.current}
        onSelect={(selectedDate) => {
          handleBase("date", selectedDate);
          setDatePickerOpen(false);
        }}
        onClose={() => setDatePickerOpen(false)}
      />

      {/* Delete Snapshot Confirmation Alert (Page 15) */}
      <AlertModal
        open={deleteConfirmOpen}
        title={`Delete the ${formatDateLabel(draft.date)} snapshot?`}
        description={`${formatCurrency(netWorth, masked)}${draft.note ? ` and its note “${draft.note}”` : ""} will be removed, and charts will recalculate.`}
        actionLabel="Delete snapshot"
        cancelLabel="Cancel"
        variant="danger"
        onCancel={() => setDeleteConfirmOpen(false)}
        onAction={() => {
          setDeleteConfirmOpen(false);
          if (entry && onDelete) {
            onDelete(entry.date);
          }
          onClose();
        }}
      />
    </div>
  );
}
