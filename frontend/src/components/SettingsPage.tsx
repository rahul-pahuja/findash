import { useState } from "react";
import { createPortal } from "react-dom";
import type { CompanyRecord, Dataset, EmploymentType, EquityProfile, LandingPageKey, RsuGrant, RsuVestCadence } from "../lib/types";
import { computeEsppProjection, getCurrentCompany, sortCompaniesNewestFirst } from "../utils/equitySchedule";
import { formatCompactCurrency, formatCurrency, formatDateLabel } from "../utils/format";
import { DatePickerModal } from "./DatePickerModal";
import { SegmentedControl, SettingsRow, SwitchControl } from "./FormControls";

interface Props {
  dataset: Dataset;
  onChange: (dataset: Dataset) => void;
  onSave: () => void;
  onReload: () => void;
  onImport: () => void;
  onExport: () => void;
  statusText: string;
  isDirty: boolean;
  fileUpdated?: string;
  privateMode: boolean;
  onTogglePrivate: () => void;
}

type SettingsModal =
  | "profileName"
  | "companies"
  | "defaultPage"
  | "appearance"
  | "numberFormat"
  | "reminderDay"
  | null;

type DatePickerTarget =
  | { kind: "companyStart" | "companyEnd" | "esppStart" }
  | { kind: "grantDate"; index: number }
  | null;

type GrantDraft = {
  id: string;
  label: string;
  grantDate: string;
  totalValue: string;
  cliffMonths: string;
  cliffPercent: string;
  vestCadence: RsuVestCadence;
  totalMonths: string;
};

type CompanyDraft = {
  id: string | null;
  originalName: string;
  name: string;
  isCurrent: boolean;
  startDate: string;
  endDate: string;
  annualBaseSalary: string;
  annualBonus: string;
  hasRsu: boolean;
  grants: GrantDraft[];
  hasEspp: boolean;
  esppPercentOfBase: string;
  esppDiscountPercent: string;
  esppOfferingPeriodMonths: number;
  esppStartDate: string;
};

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyGrantDraft(): GrantDraft {
  return {
    id: makeId("grant"),
    label: "",
    grantDate: "",
    totalValue: "",
    cliffMonths: "12",
    cliffPercent: "25",
    vestCadence: "monthly",
    totalMonths: "48"
  };
}

function emptyCompanyDraft(isCurrent: boolean): CompanyDraft {
  return {
    id: null,
    originalName: "",
    name: "",
    isCurrent,
    startDate: "",
    endDate: "",
    annualBaseSalary: "",
    annualBonus: "",
    hasRsu: false,
    grants: [],
    hasEspp: false,
    esppPercentOfBase: "10",
    esppDiscountPercent: "15",
    esppOfferingPeriodMonths: 6,
    esppStartDate: ""
  };
}

function grantMatchesCompany(grant: RsuGrant, companyName: string): boolean {
  const target = companyName.trim().toLowerCase();
  if (!target) return false;
  return (grant.company ?? "").trim().toLowerCase() === target;
}

const LANDING_PAGES: Array<{ value: LandingPageKey; label: string; desc: string }> = [
  { value: "dashboard", label: "Dashboard", desc: "Overview of wealth, metrics and recent activity." },
  { value: "snapshots", label: "Snapshots", desc: "Complete timeline of all recorded wealth entries." },
  { value: "analytics-overview", label: "Analytics overview", desc: "Portfolio trajectory and liquidity breakdown." },
  { value: "plan", label: "Plan", desc: "Goal targets, timelines, and pace projections." }
];

function computeNextReminderDate(reminderDay: number): string {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentDay = now.getDate();

  let targetYear = currentYear;
  let targetMonth = currentMonth;
  if (currentDay >= reminderDay) {
    targetMonth += 1;
    if (targetMonth > 11) {
      targetMonth = 0;
      targetYear += 1;
    }
  }

  const d = new Date(Date.UTC(targetYear, targetMonth, reminderDay));
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
}

export function SettingsPage({
  dataset,
  onChange,
  onSave,
  onReload,
  onImport,
  onExport,
  statusText,
  isDirty,
  fileUpdated,
  privateMode,
  onTogglePrivate
}: Props) {
  const settings = dataset.settings;
  const [activeModal, setActiveModal] = useState<SettingsModal>(null);

  const [nameDraft, setNameDraft] = useState(settings.profileName);
  const [reminderDayDraft, setReminderDayDraft] = useState(settings.reminderDayOfMonth);
  const [companyDraft, setCompanyDraft] = useState<CompanyDraft | null>(null);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [datePickerTarget, setDatePickerTarget] = useState<DatePickerTarget>(null);
  const [datePickerAnchor, setDatePickerAnchor] = useState<HTMLElement | null>(null);
  const [editingMoney, setEditingMoney] = useState<Record<string, string>>({});

  function moneyInputProps(
    fieldId: string,
    rawValue: string,
    onChangeValue: (cleaned: string) => void
  ) {
    const parsed = Number(rawValue.replace(/,/g, ""));
    const hasValue = rawValue.trim() !== "" && Number.isFinite(parsed) && parsed > 0;
    const displayValue =
      editingMoney[fieldId] ??
      (hasValue ? (privateMode ? "₹ ••••" : formatCurrency(parsed, false)) : "");
    return {
      id: fieldId,
      className: "apple-list-input",
      type: "text" as const,
      inputMode: "decimal" as const,
      readOnly: privateMode,
      placeholder: "₹0",
      value: displayValue,
      onFocus: () => {
        if (privateMode) return;
        setEditingMoney((curr) => ({
          ...curr,
          [fieldId]: hasValue ? String(Math.round(parsed)) : ""
        }));
      },
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        const cleaned = e.target.value.replace(/[^\d.,]/g, "");
        setEditingMoney((curr) => ({ ...curr, [fieldId]: cleaned }));
        onChangeValue(cleaned.replace(/,/g, ""));
      },
      onBlur: () => {
        setEditingMoney((curr) => {
          const next = { ...curr };
          delete next[fieldId];
          return next;
        });
      }
    };
  }

  const equityProfile = dataset.equityProfile;
  const employmentType: EmploymentType = equityProfile?.employmentType ?? "salaried";
  const allCompanies = sortCompaniesNewestFirst(equityProfile?.companies);
  const currentCompanies = allCompanies.filter((company) => !company.endDate);
  const pastCompanies = allCompanies.filter((company) => Boolean(company.endDate));
  const currentCompany = getCurrentCompany(equityProfile);
  const todayIso = new Date().toISOString().slice(0, 10);

  function setSetting<K extends keyof typeof settings>(key: K, value: (typeof settings)[K]) {
    onChange({ ...dataset, settings: { ...settings, [key]: value } });
  }

  function updateEquityProfile(next: EquityProfile) {
    onChange({ ...dataset, equityProfile: next });
  }

  function openDatePicker(target: Exclude<DatePickerTarget, null>, el: HTMLElement) {
    setDatePickerAnchor(el);
    setDatePickerTarget(target);
  }

  function openProfileNameModal() {
    setNameDraft(settings.profileName);
    setActiveModal("profileName");
  }

  function saveProfileName() {
    setSetting("profileName", nameDraft);
    setActiveModal(null);
  }

  function openReminderDayModal() {
    setReminderDayDraft(settings.reminderDayOfMonth);
    setActiveModal("reminderDay");
  }

  function saveReminderDay() {
    setSetting("reminderDayOfMonth", reminderDayDraft);
    setActiveModal(null);
  }

  function startAddCompany(isCurrent: boolean) {
    setCompanyError(null);
    setCompanyDraft(emptyCompanyDraft(isCurrent));
  }

  function startEditCompany(company: CompanyRecord) {
    setCompanyError(null);
    const linkedGrants = (equityProfile?.rsuGrants ?? [])
      .filter((grant) => grantMatchesCompany(grant, company.name))
      .map((grant) => ({
        id: grant.id,
        label: grant.label,
        grantDate: grant.grantDate,
        totalValue: String(grant.totalValue),
        cliffMonths: String(grant.cliffMonths),
        cliffPercent: String(grant.cliffPercent),
        vestCadence: grant.vestCadence,
        totalMonths: String(grant.totalMonths)
      }));
    setCompanyDraft({
      id: company.id,
      originalName: company.name,
      name: company.name,
      isCurrent: !company.endDate,
      startDate: company.startDate,
      endDate: company.endDate ?? "",
      annualBaseSalary: company.annualBaseSalary ? String(company.annualBaseSalary) : "",
      annualBonus: company.annualBonus ? String(company.annualBonus) : "",
      hasRsu: Boolean(company.hasRsu || linkedGrants.length > 0),
      grants: linkedGrants,
      hasEspp: Boolean(company.hasEspp || company.espp?.enabled),
      esppPercentOfBase: String(company.espp?.percentOfBase ?? 10),
      esppDiscountPercent: String(company.espp?.discountPercent ?? 15),
      esppOfferingPeriodMonths: company.espp?.offeringPeriodMonths ?? 6,
      esppStartDate: company.espp?.startDate ?? ""
    });
  }

  function toggleRsuChip() {
    setCompanyError(null);
    setCompanyDraft((current) => {
      if (!current) return current;
      const nextHasRsu = !current.hasRsu;
      return {
        ...current,
        hasRsu: nextHasRsu,
        grants: nextHasRsu && current.grants.length === 0 ? [emptyGrantDraft()] : current.grants
      };
    });
  }

  function updateGrantField<K extends keyof GrantDraft>(index: number, field: K, value: GrantDraft[K]) {
    setCompanyError(null);
    setCompanyDraft((current) => {
      if (!current) return current;
      const grants = current.grants.map((grant, i) => (i === index ? { ...grant, [field]: value } : grant));
      return { ...current, grants };
    });
  }

  function addInlineGrant() {
    setCompanyError(null);
    setCompanyDraft((current) => (current ? { ...current, grants: [...current.grants, emptyGrantDraft()] } : current));
  }

  function removeInlineGrant(index: number) {
    setCompanyError(null);
    setCompanyDraft((current) => {
      if (!current) return current;
      return { ...current, grants: current.grants.filter((_, i) => i !== index) };
    });
  }

  function saveCompany() {
    if (!companyDraft) return;
    const name = companyDraft.name.trim();
    if (!name) {
      setCompanyError("Enter a company name.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(companyDraft.startDate)) {
      setCompanyError("Pick a start date.");
      return;
    }
    const effectiveEndDate = companyDraft.isCurrent ? "" : companyDraft.endDate;
    if (!companyDraft.isCurrent) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveEndDate)) {
        setCompanyError("Pick an end date for a previous role.");
        return;
      }
      if (effectiveEndDate < companyDraft.startDate) {
        setCompanyError("End date must be on or after the start date.");
        return;
      }
    }

    const base = Number(companyDraft.annualBaseSalary.replace(/,/g, "") || "0");
    const bonus = Number(companyDraft.annualBonus.replace(/,/g, "") || "0");
    if (!Number.isFinite(base) || base < 0 || !Number.isFinite(bonus) || bonus < 0) {
      setCompanyError("Base salary and bonus must be valid non-negative numbers.");
      return;
    }

    const pct = Number(companyDraft.esppPercentOfBase || "0");
    const disc = Number(companyDraft.esppDiscountPercent || "0");
    if (companyDraft.hasEspp) {
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        setCompanyError("ESPP % of base must be between 0 and 100.");
        return;
      }
      if (!Number.isFinite(disc) || disc < 0 || disc >= 100) {
        setCompanyError("ESPP discount must be between 0 and 99%.");
        return;
      }
    }

    const validatedGrants: RsuGrant[] = [];
    if (companyDraft.hasRsu) {
      for (let i = 0; i < companyDraft.grants.length; i += 1) {
        const g = companyDraft.grants[i];
        const label = g.label.trim();
        const hasAnyInput = Boolean(label || g.grantDate || g.totalValue);
        // Allow leaving a freshly added empty grant blank without blocking save.
        if (!hasAnyInput) continue;
        if (!label) {
          setCompanyError(`Enter a label for RSU grant #${i + 1}.`);
          return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(g.grantDate)) {
          setCompanyError(`Pick a grant date for "${label}".`);
          return;
        }
        const totalValue = Number(g.totalValue.replace(/,/g, ""));
        const totalMonths = Math.round(Number(g.totalMonths));
        const cliffMonths = Math.round(Number(g.cliffMonths || "0"));
        const cliffPercent = Number(g.cliffPercent || "0");
        if (!Number.isFinite(totalValue) || totalValue < 0) {
          setCompanyError(`Enter a valid INR value for "${label}".`);
          return;
        }
        if (!Number.isFinite(totalMonths) || totalMonths <= 0) {
          setCompanyError(`Total term must be at least 1 month for "${label}".`);
          return;
        }
        if (!Number.isFinite(cliffMonths) || cliffMonths < 0 || cliffMonths > totalMonths) {
          setCompanyError(`Cliff months must be between 0 and total months for "${label}".`);
          return;
        }
        if (!Number.isFinite(cliffPercent) || cliffPercent < 0 || cliffPercent > 100) {
          setCompanyError(`Cliff % must be between 0 and 100 for "${label}".`);
          return;
        }
        validatedGrants.push({
          id: g.id,
          label,
          company: name,
          grantDate: g.grantDate,
          totalValue,
          cliffMonths,
          cliffPercent,
          vestCadence: g.vestCadence,
          totalMonths
        });
      }
    }

    const record: CompanyRecord = {
      id: companyDraft.id ?? makeId("company"),
      name,
      startDate: companyDraft.startDate,
      ...(effectiveEndDate ? { endDate: effectiveEndDate } : {}),
      ...(base > 0 ? { annualBaseSalary: base } : {}),
      ...(bonus > 0 ? { annualBonus: bonus } : {}),
      ...(companyDraft.hasRsu ? { hasRsu: true } : {}),
      ...(companyDraft.hasEspp ? { hasEspp: true } : {}),
      ...(companyDraft.hasEspp
        ? {
            espp: {
              enabled: true,
              percentOfBase: pct,
              discountPercent: disc,
              offeringPeriodMonths: Math.max(1, companyDraft.esppOfferingPeriodMonths || 6),
              ...(companyDraft.esppStartDate && /^\d{4}-\d{2}-\d{2}$/.test(companyDraft.esppStartDate)
                ? { startDate: companyDraft.esppStartDate }
                : {})
            }
          }
        : {})
    };

    const existingCompanies = equityProfile?.companies ?? [];
    const nextCompanies = companyDraft.id
      ? existingCompanies.map((item) => (item.id === companyDraft.id ? record : item))
      : [...existingCompanies, record];

    const draftGrantIds = new Set(companyDraft.grants.map((g) => g.id));
    const existingGrants = equityProfile?.rsuGrants ?? [];
    const otherGrants = existingGrants.filter((grant) => {
      if (draftGrantIds.has(grant.id)) return false;
      if (companyDraft.originalName && grantMatchesCompany(grant, companyDraft.originalName)) return false;
      if (grantMatchesCompany(grant, name)) return false;
      return true;
    });
    const nextGrants = companyDraft.hasRsu ? [...otherGrants, ...validatedGrants] : otherGrants;

    updateEquityProfile({
      ...(equityProfile ?? {}),
      companies: nextCompanies,
      rsuGrants: nextGrants
    });
    setCompanyError(null);
    setCompanyDraft(null);
  }

  function removeCompany(company: CompanyDraft) {
    if (!company.id) return;
    const existingCompanies = equityProfile?.companies ?? [];
    const existingGrants = equityProfile?.rsuGrants ?? [];
    updateEquityProfile({
      ...(equityProfile ?? {}),
      companies: existingCompanies.filter((item) => item.id !== company.id),
      rsuGrants: existingGrants.filter(
        (grant) => !grantMatchesCompany(grant, company.originalName || company.name)
      )
    });
    setCompanyError(null);
    setCompanyDraft(null);
  }

  const savedText = fileUpdated
    ? new Date(fileUpdated).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "Not saved yet";

  const appearanceLabel =
    settings.appearance === "auto" ? "System" : settings.appearance === "dark" ? "Dark" : "Light";

  const numberFormatLabel =
    settings.numberFormat === "indian" ? "Indian (₹1,00,000)" : "International (₹100,000)";

  const landingPageLabel =
    LANDING_PAGES.find((p) => p.value === settings.defaultLandingPage)?.label ?? "Dashboard";

  const companiesSummary = currentCompany
    ? `${currentCompany.name}${pastCompanies.length ? ` · ${pastCompanies.length} past` : ""}`
    : pastCompanies.length
    ? `${pastCompanies.length} past`
    : "Manage";

  const draftCashTotal = companyDraft
    ? (Number(companyDraft.annualBaseSalary.replace(/,/g, "") || "0") || 0) +
      (Number(companyDraft.annualBonus.replace(/,/g, "") || "0") || 0)
    : 0;

  const draftCompanyPreview = companyDraft && companyDraft.hasEspp
    ? computeEsppProjection(
        {
          id: "preview",
          name: companyDraft.name || "Company",
          startDate: companyDraft.startDate || todayIso,
          ...(!companyDraft.isCurrent && companyDraft.endDate ? { endDate: companyDraft.endDate } : {}),
          annualBaseSalary: Number(companyDraft.annualBaseSalary.replace(/,/g, "") || "0"),
          espp: {
            enabled: true,
            percentOfBase: Number(companyDraft.esppPercentOfBase || "0"),
            discountPercent: Number(companyDraft.esppDiscountPercent || "0"),
            offeringPeriodMonths: companyDraft.esppOfferingPeriodMonths || 6,
            startDate: companyDraft.esppStartDate || undefined
          }
        },
        todayIso
      )
    : null;

  const datePickerValue = !datePickerTarget
    ? ""
    : datePickerTarget.kind === "companyStart"
    ? companyDraft?.startDate ?? ""
    : datePickerTarget.kind === "companyEnd"
    ? companyDraft?.endDate ?? ""
    : datePickerTarget.kind === "esppStart"
    ? companyDraft?.esppStartDate ?? ""
    : datePickerTarget.kind === "grantDate"
    ? companyDraft?.grants[datePickerTarget.index]?.grantDate ?? ""
    : "";

  function renderCompanyRow(company: CompanyRecord) {
    const cashComp = (company.annualBaseSalary ?? 0) + (company.annualBonus ?? 0);
    const grantCount = (equityProfile?.rsuGrants ?? []).filter((grant) =>
      grantMatchesCompany(grant, company.name)
    ).length;
    return (
      <button
        key={company.id}
        type="button"
        className="apple-list-row rsu-grant-list-btn"
        onClick={() => startEditCompany(company)}
      >
        <div>
          <span className="apple-list-label">{company.name}</span>
          <small className="apple-list-label-sub">
            {formatDateLabel(company.startDate)} – {company.endDate ? formatDateLabel(company.endDate) : "Present"}
          </small>
          {(company.hasRsu || grantCount > 0 || company.hasEspp || company.espp?.enabled || !company.endDate) ? (
            <span className="settings-equity-tags">
              {!company.endDate ? <span className="settings-equity-tag is-current">Current</span> : null}
              {(company.hasRsu || grantCount > 0) ? (
                <span className="settings-equity-tag">
                  RSU{grantCount > 0 ? ` · ${grantCount}` : ""}
                </span>
              ) : null}
              {(company.hasEspp || company.espp?.enabled) ? <span className="settings-equity-tag">ESPP</span> : null}
            </span>
          ) : null}
        </div>
        <div className="rsu-grant-list-meta">
          <strong>{cashComp > 0 ? formatCompactCurrency(cashComp, privateMode) : "—"}</strong>
          <small>cash / yr</small>
        </div>
      </button>
    );
  }

  return (
    <div className="page-content settings-page page-enter">
      <section className="settings-section" aria-labelledby="settings-profile-heading">
        <div className="settings-section-heading">
          <h2 id="settings-profile-heading">Profile</h2>
        </div>
        <SettingsRow label="Name" description="Used in the greeting.">
          <button className="settings-row-action" type="button" onClick={openProfileNameModal}>
            <span>{settings.profileName ? settings.profileName : "Optional"}</span>
            <span aria-hidden="true">›</span>
          </button>
        </SettingsRow>
        <SettingsRow label="Default page">
          <button className="settings-row-action" type="button" onClick={() => setActiveModal("defaultPage")}>
            <span>{landingPageLabel}</span>
            <span aria-hidden="true">›</span>
          </button>
        </SettingsRow>
      </section>

      <section className="settings-section" aria-labelledby="settings-career-heading">
        <div className="settings-section-heading">
          <h2 id="settings-career-heading">Career &amp; equity</h2>
          <p>RSU and ESPP appear in snapshots and analytics only when added here or already recorded.</p>
        </div>
        <SettingsRow label="Employment type">
          <SegmentedControl<EmploymentType>
            ariaLabel="Employment type"
            value={employmentType}
            onChange={(value) => updateEquityProfile({ ...(equityProfile ?? {}), employmentType: value })}
            options={[
              { value: "salaried", label: "Salaried" },
              { value: "self", label: "Self-employed" }
            ]}
          />
        </SettingsRow>
        <SettingsRow
          label="Companies"
          description={
            employmentType === "self"
              ? "Optional previous employers with base, bonus, RSU grants, and ESPP."
              : "Current and previous roles with base, bonus, RSU grants, and ESPP."
          }
        >
          <button
            className="settings-row-action"
            type="button"
            onClick={() => {
              setCompanyDraft(null);
              setCompanyError(null);
              setActiveModal("companies");
            }}
          >
            <span>{companiesSummary}</span>
            <span aria-hidden="true">›</span>
          </button>
        </SettingsRow>
      </section>

      <section className="settings-section" aria-labelledby="settings-display-heading">
        <div className="settings-section-heading">
          <h2 id="settings-display-heading">Display</h2>
        </div>
        <SettingsRow label="Appearance">
          <button className="settings-row-action" type="button" onClick={() => setActiveModal("appearance")}>
            <span>{appearanceLabel}</span>
            <span aria-hidden="true">›</span>
          </button>
        </SettingsRow>
        <SettingsRow label="Number format">
          <button className="settings-row-action" type="button" onClick={() => setActiveModal("numberFormat")}>
            <span>{numberFormatLabel}</span>
            <span aria-hidden="true">›</span>
          </button>
        </SettingsRow>
      </section>

      <section className="settings-section" aria-labelledby="settings-privacy-heading">
        <div className="settings-section-heading">
          <h2 id="settings-privacy-heading">Privacy</h2>
        </div>
        <SwitchControl
          label="Hide amounts by default"
          description="Mask values when the app opens."
          checked={settings.hideAmountsByDefault}
          onChange={(checked) => setSetting("hideAmountsByDefault", checked)}
        />
        <SwitchControl
          label="Hide amounts when the app loses focus"
          description="Mask values when you switch windows."
          checked={settings.autoHideOnBlur}
          onChange={(checked) => setSetting("autoHideOnBlur", checked)}
        />
        <SettingsRow label="Hide amounts now" description="Temporarily mask values on this screen.">
          <button className="settings-row-action" type="button" onClick={onTogglePrivate}>
            {privateMode ? "On" : "Off"}
            <span aria-hidden="true">›</span>
          </button>
        </SettingsRow>
      </section>

      <section className="settings-section" aria-labelledby="settings-reminders-heading">
        <div className="settings-section-heading">
          <h2 id="settings-reminders-heading">Reminders</h2>
        </div>
        <SettingsRow label="Snapshot reminder day" description="Drives the “No snapshot yet” prompt.">
          <button className="settings-row-action" type="button" onClick={openReminderDayModal}>
            <span>{settings.reminderDayOfMonth}th of each month</span>
            <span aria-hidden="true">›</span>
          </button>
        </SettingsRow>
      </section>

      <section className="settings-section settings-data-section" aria-labelledby="settings-data-heading">
        <div className="settings-section-heading">
          <h2 id="settings-data-heading">Data</h2>
          <p>Your data is stored locally on this device.</p>
        </div>
        <SettingsRow
          label="Last saved"
          description={
            isDirty
              ? "Unsaved changes are on this device."
              : statusText === "Offline"
              ? "The file service is offline; your browser copy is available."
              : undefined
          }
        >
          <span className="settings-readonly-value">{savedText}</span>
        </SettingsRow>
        <p className="settings-data-hint">Use data controls to save, reload, import, or export your financial history.</p>
        <div className="settings-data-actions">
          <button className="primary-action" type="button" onClick={onSave}>
            Save changes
          </button>
          <button className="quiet-button" type="button" onClick={onReload}>
            Reload saved data
          </button>
          <button className="quiet-button" type="button" onClick={onImport}>
            Import data
          </button>
          <button className="quiet-button" type="button" onClick={onExport}>
            Export data
          </button>
        </div>
      </section>

      {activeModal
        ? createPortal(
            <div
              className="modal-backdrop apple-modal-backdrop"
              onMouseDown={(e) => {
                if (datePickerTarget) return;
                if (e.target === e.currentTarget) setActiveModal(null);
              }}
            >
              <section className="apple-card-dialog settings-modal-dialog" role="dialog" aria-modal="true">
                {activeModal === "profileName" && (
                  <>
                    <header className="apple-sheet-header">
                      <button className="settings-modal-close-btn" type="button" onClick={() => setActiveModal(null)}>
                        Close
                      </button>
                      <h2>Profile name</h2>
                      <div />
                    </header>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveProfileName();
                      }}
                    >
                      <div className="apple-list-group">
                        <label className="apple-list-row">
                          <div>
                            <span className="apple-list-label">Name</span>
                            <small className="apple-list-label-sub">Used in the greeting.</small>
                          </div>
                          <input
                            className="apple-list-input"
                            value={nameDraft}
                            onChange={(e) => setNameDraft(e.target.value)}
                            placeholder="Optional"
                            autoFocus
                          />
                        </label>
                      </div>
                      <button className="apple-modal-footer-save" type="submit">
                        Save
                      </button>
                    </form>
                  </>
                )}

                {activeModal === "companies" && (
                  <>
                    <header className="apple-sheet-header">
                      <button
                        className="settings-modal-close-btn"
                        type="button"
                        onClick={() => {
                          if (companyDraft) {
                            setCompanyDraft(null);
                            setCompanyError(null);
                          } else {
                            setActiveModal(null);
                          }
                        }}
                      >
                        {companyDraft ? "Back" : "Close"}
                      </button>
                      <h2>
                        {companyDraft
                          ? companyDraft.id
                            ? "Edit company"
                            : companyDraft.isCurrent
                            ? "Current company"
                            : "Previous company"
                          : "Companies"}
                      </h2>
                      <div />
                    </header>

                    {!companyDraft ? (
                      <div className="rsu-grants-modal-body">
                        <div className="company-group-block">
                          <div className="company-group-header">
                            <span>Current</span>
                            {currentCompanies.length > 0 ? (
                              <button type="button" className="company-group-add" onClick={() => startAddCompany(true)}>
                                + Add
                              </button>
                            ) : null}
                          </div>
                          {currentCompanies.length > 0 ? (
                            <div className="apple-list-group">{currentCompanies.map(renderCompanyRow)}</div>
                          ) : (
                            <button type="button" className="company-empty-btn" onClick={() => startAddCompany(true)}>
                              <span>Add current company</span>
                              <span aria-hidden="true">+</span>
                            </button>
                          )}
                        </div>

                        <div className="company-group-block">
                          <div className="company-group-header">
                            <span>Previous</span>
                            {pastCompanies.length > 0 ? (
                              <button type="button" className="company-group-add" onClick={() => startAddCompany(false)}>
                                + Add previous
                              </button>
                            ) : null}
                          </div>
                          {pastCompanies.length > 0 ? (
                            <div className="apple-list-group">{pastCompanies.map(renderCompanyRow)}</div>
                          ) : (
                            <button type="button" className="company-empty-btn" onClick={() => startAddCompany(false)}>
                              <span>Add previous company</span>
                              <span aria-hidden="true">+</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <form
                        noValidate
                        onSubmit={(e) => {
                          e.preventDefault();
                          saveCompany();
                        }}
                      >
                        {companyError ? <p className="settings-inline-error" role="alert">{companyError}</p> : null}

                        <div className="apple-list-group">
                          <label className="apple-list-row">
                            <span className="apple-list-label">Company</span>
                            <input
                              className="apple-list-input"
                              placeholder="e.g. Acme Corp"
                              value={companyDraft.name}
                              onChange={(e) => {
                                setCompanyError(null);
                                setCompanyDraft((c) => (c ? { ...c, name: e.target.value } : c));
                              }}
                              autoFocus
                            />
                          </label>
                          <div className="apple-list-row">
                            <span className="apple-list-label">Start date</span>
                            <button
                              type="button"
                              className={`apple-list-date-trigger ${!companyDraft.startDate ? "is-empty" : ""}`}
                              onClick={(e) => openDatePicker({ kind: "companyStart" }, e.currentTarget)}
                            >
                              {companyDraft.startDate ? formatDateLabel(companyDraft.startDate) : "Select date"}
                              <span className="chevron" aria-hidden="true">›</span>
                            </button>
                          </div>
                          {!companyDraft.isCurrent ? (
                            <div className="apple-list-row">
                              <span className="apple-list-label">End date</span>
                              <button
                                type="button"
                                className={`apple-list-date-trigger ${!companyDraft.endDate ? "is-empty" : ""}`}
                                onClick={(e) => openDatePicker({ kind: "companyEnd" }, e.currentTarget)}
                              >
                                {companyDraft.endDate ? formatDateLabel(companyDraft.endDate) : "Select date"}
                                <span className="chevron" aria-hidden="true">›</span>
                              </button>
                            </div>
                          ) : null}
                          <label className="apple-list-row">
                            <div>
                              <span className="apple-list-label">Annual base</span>
                              <small className="apple-list-label-sub">Gross INR</small>
                            </div>
                            <input
                              {...moneyInputProps("company-annual-base", companyDraft.annualBaseSalary, (cleaned) => {
                                setCompanyError(null);
                                setCompanyDraft((c) => (c ? { ...c, annualBaseSalary: cleaned } : c));
                              })}
                            />
                          </label>
                          <label className="apple-list-row">
                            <div>
                              <span className="apple-list-label">Annual bonus</span>
                              <small className="apple-list-label-sub">
                                {draftCashTotal > 0 ? `= ${formatCompactCurrency(draftCashTotal, privateMode)} cash / yr` : "Target / cash INR"}
                              </small>
                            </div>
                            <input
                              {...moneyInputProps("company-annual-bonus", companyDraft.annualBonus, (cleaned) => {
                                setCompanyError(null);
                                setCompanyDraft((c) => (c ? { ...c, annualBonus: cleaned } : c));
                              })}
                            />
                          </label>
                        </div>

                        <p className="equity-section-label">Equity included</p>
                        <div className="equity-chip-group" role="group" aria-label="Equity included in this role">
                          <button
                            type="button"
                            className={`equity-chip ${companyDraft.hasRsu ? "is-selected" : ""}`}
                            aria-pressed={companyDraft.hasRsu}
                            onClick={toggleRsuChip}
                          >
                            {companyDraft.hasRsu ? "✓ " : "+ "}RSU
                          </button>
                          <button
                            type="button"
                            className={`equity-chip ${companyDraft.hasEspp ? "is-selected" : ""}`}
                            aria-pressed={companyDraft.hasEspp}
                            onClick={() => {
                              setCompanyError(null);
                              setCompanyDraft((c) => (c ? { ...c, hasEspp: !c.hasEspp } : c));
                            }}
                          >
                            {companyDraft.hasEspp ? "✓ " : "+ "}ESPP
                          </button>
                        </div>

                        {companyDraft.hasRsu ? (
                          <div className="inline-rsu-section">
                            <div className="company-group-header">
                              <span>RSU grants</span>
                              <button type="button" className="company-group-add" onClick={addInlineGrant}>
                                + Add grant
                              </button>
                            </div>
                            {companyDraft.grants.map((grant, index) => (
                              <div className="inline-grant-block" key={grant.id}>
                                {companyDraft.grants.length > 1 ? (
                                  <div className="inline-grant-header">
                                    <span>Grant {index + 1}</span>
                                    <button
                                      type="button"
                                      className="inline-grant-remove"
                                      onClick={() => removeInlineGrant(index)}
                                    >
                                      Remove
                                    </button>
                                  </div>
                                ) : null}
                                <div className="apple-list-group">
                                  <label className="apple-list-row">
                                    <span className="apple-list-label">Label</span>
                                    <input
                                      className="apple-list-input"
                                      placeholder="Joining grant"
                                      value={grant.label}
                                      onChange={(e) => updateGrantField(index, "label", e.target.value)}
                                    />
                                  </label>
                                  <div className="apple-list-row">
                                    <span className="apple-list-label">Grant date</span>
                                    <button
                                      type="button"
                                      className={`apple-list-date-trigger ${!grant.grantDate ? "is-empty" : ""}`}
                                      onClick={(e) => openDatePicker({ kind: "grantDate", index }, e.currentTarget)}
                                    >
                                      {grant.grantDate ? formatDateLabel(grant.grantDate) : "Select date"}
                                      <span className="chevron" aria-hidden="true">›</span>
                                    </button>
                                  </div>
                                  <label className="apple-list-row">
                                    <div>
                                      <span className="apple-list-label">Total value</span>
                                      <small className="apple-list-label-sub">
                                        {Number(grant.totalValue.replace(/,/g, "")) > 0
                                          ? `= ${formatCompactCurrency(Number(grant.totalValue.replace(/,/g, "")), privateMode)}`
                                          : "INR estimate"}
                                      </small>
                                    </div>
                                    <input
                                      {...moneyInputProps(`grant-total-${grant.id}`, grant.totalValue, (cleaned) => {
                                        updateGrantField(index, "totalValue", cleaned);
                                      })}
                                    />
                                  </label>
                                  <label className="apple-list-row">
                                    <span className="apple-list-label">Cliff (months)</span>
                                    <input
                                      className="apple-list-input"
                                      type="number"
                                      min="0"
                                      value={grant.cliffMonths}
                                      onChange={(e) => updateGrantField(index, "cliffMonths", e.target.value)}
                                    />
                                  </label>
                                  <label className="apple-list-row">
                                    <span className="apple-list-label">Cliff %</span>
                                    <input
                                      className="apple-list-input"
                                      type="number"
                                      min="0"
                                      max="100"
                                      step="0.5"
                                      value={grant.cliffPercent}
                                      onChange={(e) => updateGrantField(index, "cliffPercent", e.target.value)}
                                    />
                                  </label>
                                  <div className="apple-list-row">
                                    <span className="apple-list-label">After cliff</span>
                                    <div className="apple-segmented-control" role="group" aria-label="Post-cliff vest cadence">
                                      {(["monthly", "quarterly", "annual"] as const).map((cadence) => (
                                        <button
                                          key={cadence}
                                          type="button"
                                          className={`apple-segmented-btn ${grant.vestCadence === cadence ? "is-active" : ""}`}
                                          onClick={() => updateGrantField(index, "vestCadence", cadence)}
                                        >
                                          {cadence === "monthly" ? "Monthly" : cadence === "quarterly" ? "Quarterly" : "Annual"}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <label className="apple-list-row">
                                    <span className="apple-list-label">Total (months)</span>
                                    <input
                                      className="apple-list-input"
                                      type="number"
                                      min="1"
                                      value={grant.totalMonths}
                                      onChange={(e) => updateGrantField(index, "totalMonths", e.target.value)}
                                    />
                                  </label>
                                </div>
                              </div>
                            ))}
                            <p className="money-modal-hint equity-preview-hint">
                              Unvested grants stay out of net worth.
                            </p>
                          </div>
                        ) : null}

                        {companyDraft.hasEspp ? (
                          <>
                            <p className="equity-section-label">ESPP plan</p>
                            <div className="apple-list-group">
                              <label className="apple-list-row">
                                <span className="apple-list-label">% of base</span>
                                <input
                                  className="apple-list-input"
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.5"
                                  inputMode="decimal"
                                  value={companyDraft.esppPercentOfBase}
                                  onChange={(e) => setCompanyDraft((c) => (c ? { ...c, esppPercentOfBase: e.target.value } : c))}
                                />
                              </label>
                              <label className="apple-list-row">
                                <span className="apple-list-label">Discount %</span>
                                <input
                                  className="apple-list-input"
                                  type="number"
                                  min="0"
                                  max="99"
                                  step="0.5"
                                  inputMode="decimal"
                                  value={companyDraft.esppDiscountPercent}
                                  onChange={(e) => setCompanyDraft((c) => (c ? { ...c, esppDiscountPercent: e.target.value } : c))}
                                />
                              </label>
                              <div className="apple-list-row">
                                <span className="apple-list-label">Offering</span>
                                <div className="apple-segmented-control" role="group" aria-label="Offering period months">
                                  {[3, 6, 12].map((months) => (
                                    <button
                                      key={months}
                                      type="button"
                                      className={`apple-segmented-btn ${companyDraft.esppOfferingPeriodMonths === months ? "is-active" : ""}`}
                                      onClick={() => setCompanyDraft((c) => (c ? { ...c, esppOfferingPeriodMonths: months } : c))}
                                    >
                                      {months}m
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="apple-list-row">
                                <span className="apple-list-label">Plan start</span>
                                <button
                                  type="button"
                                  className={`apple-list-date-trigger ${!companyDraft.esppStartDate ? "is-empty" : ""}`}
                                  onClick={(e) => openDatePicker({ kind: "esppStart" }, e.currentTarget)}
                                >
                                  {companyDraft.esppStartDate ? formatDateLabel(companyDraft.esppStartDate) : "Optional"}
                                  <span className="chevron" aria-hidden="true">›</span>
                                </button>
                              </div>
                            </div>
                            {draftCompanyPreview && Number(companyDraft.annualBaseSalary.replace(/,/g, "") || "0") > 0 ? (
                              <p className="money-modal-hint equity-preview-hint">
                                {formatCompactCurrency(draftCompanyPreview.monthlyContribution, privateMode)}/mo ·{" "}
                                {formatCompactCurrency(draftCompanyPreview.perOfferingContribution, privateMode)}/offering ·{" "}
                                ~{formatCompactCurrency(draftCompanyPreview.discountGainPerOffering, privateMode)} est. gain
                              </p>
                            ) : null}
                          </>
                        ) : null}

                        <button className="apple-modal-footer-save" type="submit">
                          {companyDraft.id ? "Save company" : "Add company"}
                        </button>
                        {companyDraft.id ? (
                          <div className="company-edit-footer-actions">
                            {companyDraft.isCurrent ? (
                              <button
                                type="button"
                                className="company-group-add"
                                onClick={() => setCompanyDraft((c) => (c ? { ...c, isCurrent: false } : c))}
                              >
                                Left this company? Set end date
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="goal-remove-link-btn"
                              onClick={() => removeCompany(companyDraft)}
                            >
                              Remove company
                            </button>
                          </div>
                        ) : null}
                      </form>
                    )}
                  </>
                )}

                {activeModal === "defaultPage" && (
                  <>
                    <header className="apple-sheet-header">
                      <button className="settings-modal-close-btn" type="button" onClick={() => setActiveModal(null)}>
                        Close
                      </button>
                      <h2>Default page</h2>
                      <div />
                    </header>
                    <div className="apple-radio-list">
                      {LANDING_PAGES.map((page) => {
                        const isSelected = settings.defaultLandingPage === page.value;
                        return (
                          <button
                            key={page.value}
                            type="button"
                            className={`apple-radio-item ${isSelected ? "is-selected" : ""}`}
                            onClick={() => {
                              setSetting("defaultLandingPage", page.value);
                              setActiveModal(null);
                            }}
                          >
                            <div className="apple-radio-copy">
                              <span className="apple-radio-title">{page.label}</span>
                              <span className="apple-radio-desc">{page.desc}</span>
                            </div>
                            <span className="apple-radio-circle">
                              {isSelected && <span className="apple-radio-dot" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                {activeModal === "appearance" && (
                  <>
                    <header className="apple-sheet-header">
                      <button className="settings-modal-close-btn" type="button" onClick={() => setActiveModal(null)}>
                        Close
                      </button>
                      <h2>Appearance</h2>
                      <div />
                    </header>
                    <div className="apple-radio-list">
                      {[
                        { value: "auto", title: "System", desc: "Follows your device" },
                        { value: "light", title: "Light", desc: "Always light" },
                        { value: "dark", title: "Dark", desc: "Always dark" }
                      ].map((item) => {
                        const isSelected = settings.appearance === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            className={`apple-radio-item ${isSelected ? "is-selected" : ""}`}
                            onClick={() => {
                              setSetting("appearance", item.value as typeof settings.appearance);
                              setActiveModal(null);
                            }}
                          >
                            <div className="apple-radio-copy">
                              <span className="apple-radio-title">{item.title}</span>
                              <span className="apple-radio-desc">{item.desc}</span>
                            </div>
                            <span className="apple-radio-circle">
                              {isSelected && <span className="apple-radio-dot" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                {activeModal === "numberFormat" && (
                  <>
                    <header className="apple-sheet-header">
                      <button className="settings-modal-close-btn" type="button" onClick={() => setActiveModal(null)}>
                        Close
                      </button>
                      <h2>Number format</h2>
                      <div />
                    </header>
                    <div className="apple-radio-list">
                      {[
                        { value: "indian", title: "Indian", desc: "₹1,14,39,069 · ₹1.14 Cr" },
                        { value: "international", title: "International", desc: "₹11,439,069 · ₹11.4 M" }
                      ].map((item) => {
                        const isSelected = settings.numberFormat === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            className={`apple-radio-item ${isSelected ? "is-selected" : ""}`}
                            onClick={() => {
                              setSetting("numberFormat", item.value as typeof settings.numberFormat);
                              setActiveModal(null);
                            }}
                          >
                            <div className="apple-radio-copy">
                              <span className="apple-radio-title">{item.title}</span>
                              <span className="apple-radio-desc">{item.desc}</span>
                            </div>
                            <span className="apple-radio-circle">
                              {isSelected && <span className="apple-radio-dot" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                {activeModal === "reminderDay" && (
                  <>
                    <header className="apple-sheet-header">
                      <button className="settings-modal-close-btn" type="button" onClick={() => setActiveModal(null)}>
                        Close
                      </button>
                      <h2>Snapshot reminder day</h2>
                      <div />
                    </header>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveReminderDay();
                      }}
                    >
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
                              {d === 1 ? "1st" : d === 2 ? "2nd" : d === 3 ? "3rd" : `${d}th`}
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="money-modal-hint" style={{ textAlign: "center", marginBottom: "16px" }}>
                        Next reminder: {computeNextReminderDate(reminderDayDraft)}. Days 29–31 are not offered.
                      </p>
                      <button className="apple-modal-footer-save" type="submit">
                        Save
                      </button>
                    </form>
                  </>
                )}
              </section>
            </div>,
            document.body
          )
        : null}

      <DatePickerModal
        open={datePickerTarget !== null}
        value={datePickerValue}
        anchorEl={datePickerAnchor}
        onSelect={(selectedDate) => {
          setCompanyError(null);
          if (!datePickerTarget) return;
          if (datePickerTarget.kind === "companyStart") {
            setCompanyDraft((c) => (c ? { ...c, startDate: selectedDate } : c));
          } else if (datePickerTarget.kind === "companyEnd") {
            setCompanyDraft((c) => (c ? { ...c, endDate: selectedDate } : c));
          } else if (datePickerTarget.kind === "esppStart") {
            setCompanyDraft((c) => (c ? { ...c, esppStartDate: selectedDate } : c));
          } else if (datePickerTarget.kind === "grantDate") {
            updateGrantField(datePickerTarget.index, "grantDate", selectedDate);
          }
          setDatePickerTarget(null);
        }}
        onClose={() => setDatePickerTarget(null)}
      />
    </div>
  );
}
