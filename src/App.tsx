import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppHeader, type NotificationItem } from "./components/AppHeader";
import { MobileDataSheet } from "./components/MobileDataSheet";
import { Dashboard } from "./components/Dashboard";
import { DataEntryModal } from "./components/DataEntryModal";
import { OnboardingFlow } from "./components/OnboardingFlow";
import { Sidebar } from "./components/Sidebar";
import { StatusBanner } from "./components/StatusBanner";
import { TableView, type SnapshotSortBy, type SortDirection } from "./components/TableView";
import { TourOverlay } from "./components/TourOverlay";
import { AlertModal } from "./components/AlertModal";
import {
  DEFAULT_TOUR_STATE,
  TOUR_VERSION,
  clearAllData,
  clearWorkspaceOnly,
  loadAppState,
  loadWorkspace,
  saveAppState,
  saveSafetyBackup,
  saveWorkspace,
  subscribeSync
} from "./db/findashDb";
import type { BackupMeta, DataResponse, Dataset, RangeKey, Snapshot, TourState, XirrResponse } from "./lib/types";
import { buildLocalDataResponse } from "./utils/derive";
import { formatDateLabel, formatDateRangeLabel, formatNextDueLabel, getCurrencySymbol, setCurrencyPreference, setNumberFormatPreference } from "./utils/format";
import { canonicalDatasetKey, createEmptyDataset, normalizeDataset, serializeDataset, validateDataset } from "./utils/schema";
import { computeXirr } from "./utils/xirr";
import { getBigMoves, getMostRecentMissingMonth, selectPeriod } from "./utils/insights";
import { analyticsPeriodLabel, parseAnalyticsPeriod, resolveRoute, serializeAnalyticsPeriod, type AnalyticsPeriod, type AppPage } from "./utils/router";

const AnalyticsDashboard = lazy(() => import("./components/AnalyticsDashboard").then((module) => ({ default: module.AnalyticsDashboard })));
const PlanPage = lazy(() => import("./components/PlanPage").then((module) => ({ default: module.PlanPage })));
const SettingsPage = lazy(() => import("./components/SettingsPage").then((module) => ({ default: module.SettingsPage })));

const EMPTY_DATASET = createEmptyDataset("INR");
const BACKUP_REMINDER_DAYS = 30;
const DAY_MS = 86_400_000;
type Banner = { kind: "info" | "error" | "success"; message: string };
type HistoryFilter = "all" | "notes" | "big-moves";

function safeNormalizeDataset(dataset: unknown): Dataset {
  try {
    return normalizeDataset(dataset);
  } catch {
    return EMPTY_DATASET;
  }
}

function titleFor(page: AppPage, profileName = ""): [string, string] {
  if (page === "dashboard") return [profileName ? `${timeGreeting()}, ${profileName}` : "Dashboard", ""];
  if (page === "snapshots") return ["Snapshots", "Your wealth records, newest first"];
  if (page === "analytics-overview") return ["Analytics", "Overview · period comparison"];
  if (page === "analytics-investments") return ["Analytics", "Investments · portfolio performance"];
  if (page === "plan") return ["Plan", "Goals and personal finance assumptions"];
  if (page === "settings") return ["Settings", "Profile, privacy and data"];
  return ["Page not found", "This FinDash route does not exist"];
}

function timeGreeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function pathForLanding(page: Dataset["preferences"]["defaultLandingPage"]) {
  return page === "dashboard" ? "/" : page === "snapshots" ? "/snapshots" : page === "plan" ? "/plan" : "/analytics/overview";
}

function monthName(key: string) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
}

export default function App() {
  const [booted, setBooted] = useState(false);
  const [hasWorkspace, setHasWorkspace] = useState(false);
  const [isDemo, setIsDemo] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [dataset, setDataset] = useState<Dataset>(EMPTY_DATASET);
  const [themeMode, setThemeMode] = useState<"light" | "dark">("light");
  const [isPrivateMode, setIsPrivateMode] = useState(false);
  const [tourState, setTourState] = useState<TourState>(DEFAULT_TOUR_STATE);
  const [backupMeta, setBackupMeta] = useState<BackupMeta>({});
  const [period, setPeriod] = useState<AnalyticsPeriod>(() => parseAnalyticsPeriod(window.location.search));
  const [routePath, setRoutePath] = useState(() => window.location.pathname || "/");
  const route = resolveRoute(routePath);
  const [response, setResponse] = useState<DataResponse | null>(null);
  const [statusText, setStatusText] = useState("Saved");
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string>("");
  const [isDirty, setIsDirty] = useState(false);
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);
  const [clearDemoConfirmOpen, setClearDemoConfirmOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [entryInitialDate, setEntryInitialDate] = useState<string | undefined>();
  const [activeEntry, setActiveEntry] = useState<Snapshot | null>(null);
  const [xirrLoading, setXirrLoading] = useState(false);
  const [xirrData, setXirrData] = useState<XirrResponse | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [snapshotSort, setSnapshotSort] = useState<SnapshotSortBy>("date");
  const [snapshotSortDirection, setSnapshotSortDirection] = useState<SortDirection>("desc");
  const [dashboardRange, setDashboardRange] = useState<RangeKey>("1Y");
  const [importPreview, setImportPreview] = useState<{ dataset: Dataset; fileName: string } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [dataSheetOpen, setDataSheetOpen] = useState(false);
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);

  const xirrRequestRef = useRef(0);
  const saveTimerRef = useRef<number | undefined>();
  const scrollPositions = useRef<Record<string, number>>({});
  const datasetRef = useRef(dataset);
  const isDemoRef = useRef(isDemo);
  const hasWorkspaceRef = useRef(hasWorkspace);
  const appliedLandingRef = useRef(false);
  datasetRef.current = dataset;
  isDemoRef.current = isDemo;
  hasWorkspaceRef.current = hasWorkspace;

  const navigate = useCallback((path: string, replace = false) => {
    const isAnalytics = path.startsWith("/analytics");
    const next = isAnalytics ? `${path}?${serializeAnalyticsPeriod(period)}` : path;
    if (replace) window.history.replaceState({}, "", next);
    else window.history.pushState({}, "", next);
    setRoutePath(path);
  }, [period]);

  const persistTour = useCallback((next: TourState) => {
    setTourState(next);
    void saveAppState("tour", next);
  }, []);

  const startTour = useCallback(() => {
    const next: TourState = { version: TOUR_VERSION, status: "in_progress", lastStepIndex: 0 };
    persistTour(next);
  }, [persistTour]);

  const completeTour = useCallback(() => {
    persistTour({ version: TOUR_VERSION, status: "completed", lastStepIndex: 0, completedAt: new Date().toISOString() });
    navigate("/");
    setBanner({ kind: "success", message: "Tour complete. You can replay it anytime in Settings." });
  }, [navigate, persistTour]);

  const skipTour = useCallback(() => {
    persistTour({ version: TOUR_VERSION, status: "skipped", lastStepIndex: tourState.lastStepIndex, skippedAt: new Date().toISOString() });
  }, [persistTour, tourState.lastStepIndex]);

  const updateTourStep = useCallback((index: number) => {
    persistTour({ version: TOUR_VERSION, status: "in_progress", lastStepIndex: index });
  }, [persistTour]);

  // Boot: load IndexedDB workspace & app state.
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const [workspace, storedTheme, storedPrivacy, storedPeriod, storedTour, storedBackup] = await Promise.all([
          loadWorkspace(),
          loadAppState("theme"),
          loadAppState("privacy"),
          loadAppState("analyticsPeriod"),
          loadAppState("tour"),
          loadAppState("backupMeta")
        ]);
        if (cancelled) return;

        if (storedTheme) setThemeMode(storedTheme);
        if (typeof storedPrivacy === "boolean") setIsPrivateMode(storedPrivacy);
        if (storedPeriod) setPeriod(parseAnalyticsPeriod(window.location.search, storedPeriod));
        if (storedTour) setTourState(storedTour);
        if (storedBackup) setBackupMeta(storedBackup);

        if (workspace) {
          setDataset(workspace.dataset);
          setIsDemo(workspace.isDemo);
          setHasWorkspace(true);
          setSavedKey(canonicalDatasetKey(workspace.dataset));
          setLastSavedAt(workspace.updatedAt);
          setIsDirty(false);
          setStatusText("Saved");
          setResponse(buildLocalDataResponse(workspace.dataset, "ALL", {
            fileExists: true,
            fileUpdated: workspace.updatedAt,
            fileCurrency: workspace.dataset.meta.currency
          }));
          if (!storedPrivacy && workspace.dataset.preferences.hideAmountsByDefault) {
            setIsPrivateMode(true);
          }
        }
      } catch {
        if (!cancelled) {
          setBanner({ kind: "error", message: "Browser storage is unavailable. Changes won't persist after closing this tab." });
        }
      } finally {
        if (!cancelled) setBooted(true);
      }
    }
    void boot();
    return () => { cancelled = true; };
  }, []);

  // Same-origin cross-tab sync via BroadcastChannel.
  useEffect(() => {
    return subscribeSync((msg) => {
      if (msg.type === "workspace-cleared") {
        setHasWorkspace(false);
        setIsDemo(false);
        setDataset(EMPTY_DATASET);
        setResponse(null);
        setSavedKey(null);
        setIsDirty(false);
        setBanner({ kind: "info", message: "Data was cleared in another tab." });
      } else if (msg.type === "workspace-updated") {
        void loadWorkspace().then((ws) => {
          if (!ws) return;
          setDataset(ws.dataset);
          setIsDemo(ws.isDemo);
          setHasWorkspace(true);
          setSavedKey(canonicalDatasetKey(ws.dataset));
          setLastSavedAt(ws.updatedAt);
          setIsDirty(false);
          setStatusText("Saved");
          setResponse(buildLocalDataResponse(ws.dataset, "ALL", {
            fileExists: true,
            fileUpdated: ws.updatedAt,
            fileCurrency: ws.dataset.meta.currency
          }));
        });
      } else if (msg.type === "app-state-updated" && msg.key) {
        void loadAppState(msg.key).then((val) => {
          if (val === null) return;
          if (msg.key === "theme") setThemeMode(val as "light" | "dark");
          if (msg.key === "privacy") setIsPrivateMode(val as boolean);
          if (msg.key === "tour") setTourState(val as TourState);
          if (msg.key === "backupMeta") setBackupMeta(val as BackupMeta);
        });
      }
    });
  }, []);

  // Keep local derived response updated immediately on edits.
  useEffect(() => {
    if (!hasWorkspace) return;
    setResponse(buildLocalDataResponse(dataset, "ALL", {
      fileExists: true,
      fileUpdated: lastSavedAt,
      fileCurrency: dataset.meta.currency
    }));
  }, [dataset, hasWorkspace, lastSavedAt]);

  // Debounced auto-save to IndexedDB whenever dataset changes after boot.
  useEffect(() => {
    if (!booted || !hasWorkspace || savedKey === null) return;
    const currentKey = canonicalDatasetKey(dataset);
    if (currentKey === savedKey) {
      setIsDirty(false);
      setStatusText("Saved");
      return;
    }
    setIsDirty(true);
    setStatusText("Saving…");
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void saveWorkspace(dataset, { isDemo: isDemoRef.current })
        .then((ws) => {
          setSavedKey(canonicalDatasetKey(ws.dataset));
          setLastSavedAt(ws.updatedAt);
          setIsDirty(false);
          setStatusText("Saved");
        })
        .catch(() => {
          setStatusText("Save failed");
          setBanner({ kind: "error", message: "Could not save changes to IndexedDB." });
        });
    }, 300);
    return () => window.clearTimeout(saveTimerRef.current);
  }, [booted, hasWorkspace, dataset, savedKey]);

  useEffect(() => {
    const onPopState = () => {
      const path = window.location.pathname || "/";
      setRoutePath(path);
      setPeriod(parseAnalyticsPeriod(window.location.search, period));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [period]);

  useEffect(() => {
    if (!route.redirect) return;
    navigate(route.redirect, true);
  }, [route.redirect, navigate]);

  useEffect(() => {
    if (!booted) return;
    void saveAppState("analyticsPeriod", period, true);
    if (routePath.startsWith("/analytics")) {
      window.history.replaceState({}, "", `${routePath}?${serializeAnalyticsPeriod(period)}`);
    }
  }, [booted, period, routePath]);

  useEffect(() => {
    const saveScroll = () => { scrollPositions.current[routePath] = window.scrollY; };
    window.addEventListener("scroll", saveScroll, { passive: true });
    requestAnimationFrame(() => window.scrollTo(0, scrollPositions.current[routePath] ?? 0));
    return () => window.removeEventListener("scroll", saveScroll);
  }, [routePath]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncTheme = () => {
      const configured = dataset.preferences.appearance;
      const next = configured === "auto" ? (media.matches ? "dark" : "light") : configured;
      setThemeMode(next);
      if (booted) void saveAppState("theme", next, true);
    };
    syncTheme();
    media.addEventListener("change", syncTheme);
    return () => media.removeEventListener("change", syncTheme);
  }, [booted, dataset.preferences.appearance]);

  useEffect(() => {
    if (!dataset.preferences.autoHideOnBlur) return;
    const onBlur = () => {
      setIsPrivateMode(true);
      void saveAppState("privacy", true, true);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [dataset.preferences.autoHideOnBlur]);

  useEffect(() => { document.documentElement.classList.toggle("dark", themeMode === "dark"); }, [themeMode]);
  useEffect(() => { setNumberFormatPreference(dataset.preferences.numberFormat); }, [dataset.preferences.numberFormat]);
  useEffect(() => { setCurrencyPreference(dataset.meta.currency); }, [dataset.meta.currency]);
  // Ensure synchronous formatting for the current render pass when currency or number format changes.
  setNumberFormatPreference(dataset.preferences.numberFormat);
  setCurrencyPreference(dataset.meta.currency);
  useEffect(() => { document.title = isPrivateMode ? "FinDash · Values hidden" : "FinDash"; }, [isPrivateMode]);
  useEffect(() => { if (!banner) return; const timer = setTimeout(() => setBanner(null), 3200); return () => clearTimeout(timer); }, [banner]);

  useEffect(() => {
    if (!booted || !hasWorkspace || appliedLandingRef.current) return;
    appliedLandingRef.current = true;
    if (routePath === "/" && dataset.snapshots.length) {
      const defaultPath = pathForLanding(dataset.preferences.defaultLandingPage);
      if (defaultPath !== "/") navigate(defaultPath, true);
    }
  }, [booted, hasWorkspace, routePath, dataset.snapshots.length, dataset.preferences.defaultLandingPage, navigate]);

  const togglePrivateMode = useCallback(() => {
    setIsPrivateMode((curr) => {
      const next = !curr;
      void saveAppState("privacy", next);
      return next;
    });
  }, []);

  async function applyWorkspace(nextDataset: Dataset, options: { isDemo: boolean; startTour?: boolean; message?: string }) {
    const normalized = serializeDataset(nextDataset);
    const ws = await saveWorkspace(normalized, { isDemo: options.isDemo });
    setDataset(ws.dataset);
    setIsDemo(ws.isDemo);
    setHasWorkspace(true);
    setSavedKey(canonicalDatasetKey(ws.dataset));
    setLastSavedAt(ws.updatedAt);
    setIsDirty(false);
    setStatusText("Saved");
    setResponse(buildLocalDataResponse(ws.dataset, "ALL", {
      fileExists: true,
      fileUpdated: ws.updatedAt,
      fileCurrency: ws.dataset.meta.currency
    }));
    navigate("/", true);
    if (options.startTour) {
      persistTour({ version: TOUR_VERSION, status: "in_progress", lastStepIndex: 0 });
    }
    if (options.message) setBanner({ kind: "success", message: options.message });
  }

  async function handleExploreDemo() {
    setDemoLoading(true);
    try {
      const module = await import("../data.example.json");
      const demo = normalizeDataset(module.default ?? module);
      await applyWorkspace(demo, {
        isDemo: true,
        startTour: true,
        message: "Loaded sample data. Clear it anytime from the header."
      });
    } catch {
      setBanner({ kind: "error", message: "Could not load sample data." });
    } finally {
      setDemoLoading(false);
    }
  }

  async function handleOnboardingComplete(newDataset: Dataset, options: { startTour: boolean }) {
    try {
      validateDataset(newDataset);
      await applyWorkspace(newDataset, {
        isDemo: false,
        startTour: options.startTour,
        message: "Your dashboard is ready and saved locally."
      });
      if (!options.startTour) {
        persistTour({ version: TOUR_VERSION, status: "skipped", lastStepIndex: 0, skippedAt: new Date().toISOString() });
      }
    } catch (err) {
      setBanner({ kind: "error", message: err instanceof Error ? err.message : "Failed to save initial setup." });
    }
  }

  async function handleSaveNow() {
    try {
      window.clearTimeout(saveTimerRef.current);
      const payload = serializeDataset(datasetRef.current);
      validateDataset(payload);
      const ws = await saveWorkspace(payload, { isDemo: isDemoRef.current });
      setDataset(ws.dataset);
      setSavedKey(canonicalDatasetKey(ws.dataset));
      setLastSavedAt(ws.updatedAt);
      setIsDirty(false);
      setStatusText("Saved");
      setBanner({ kind: "success", message: "All changes saved to IndexedDB." });
    } catch (error) {
      setBanner({ kind: "error", message: error instanceof Error ? error.message : "Failed to save dataset." });
    }
  }

  async function handleLoad() {
    if (isDirty) { setReloadConfirmOpen(true); return; }
    await reloadFromSaved();
  }

  async function reloadFromSaved() {
    const ws = await loadWorkspace();
    if (!ws) return;
    setDataset(ws.dataset);
    setIsDemo(ws.isDemo);
    setSavedKey(canonicalDatasetKey(ws.dataset));
    setLastSavedAt(ws.updatedAt);
    setIsDirty(false);
    setStatusText("Saved");
    setBanner({ kind: "info", message: "Reloaded latest saved local copy." });
  }

  const handleSystemFileLoad = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const input = event.target;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const imported = normalizeDataset(JSON.parse(e.target?.result as string));
        validateDataset(imported);
        setImportPreview({ dataset: imported, fileName: file.name });
      } catch (error) {
        setBanner({ kind: "error", message: error instanceof Error ? error.message : "Choose a valid FinDash JSON export." });
      } finally {
        input.value = "";
      }
    };
    reader.readAsText(file);
  };

  async function confirmImport() {
    if (!importPreview) return;
    if (hasWorkspaceRef.current && datasetRef.current.snapshots.length > 0) {
      await saveSafetyBackup(datasetRef.current, "before-import");
    }
    await applyWorkspace(importPreview.dataset, {
      isDemo: false,
      message: "Imported JSON and saved locally. Previous copy backed up."
    });
    if (tourState.status === "pending") {
      persistTour({ version: TOUR_VERSION, status: "skipped", lastStepIndex: 0, skippedAt: new Date().toISOString() });
    }
    setImportPreview(null);
  }

  function exportDataset() {
    const payload = serializeDataset(datasetRef.current);
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "findash-data.json";
    anchor.click();
    URL.revokeObjectURL(url);
    const nextMeta: BackupMeta = { ...backupMeta, lastExportedAt: new Date().toISOString() };
    setBackupMeta(nextMeta);
    void saveAppState("backupMeta", nextMeta);
    setBanner({ kind: "success", message: "Exported findash-data.json backup." });
  }

  async function handleClearDemo() {
    await saveSafetyBackup(datasetRef.current, "cleared-demo");
    await clearWorkspaceOnly();
    setHasWorkspace(false);
    setIsDemo(false);
    setDataset(EMPTY_DATASET);
    setResponse(null);
    setSavedKey(null);
    setIsDirty(false);
    navigate("/", true);
  }

  async function handleClearAllData() {
    window.clearTimeout(saveTimerRef.current);
    await clearAllData();
    setHasWorkspace(false);
    setIsDemo(false);
    setDataset(EMPTY_DATASET);
    setResponse(null);
    setSavedKey(null);
    setLastSavedAt("");
    setIsDirty(false);
    setTourState(DEFAULT_TOUR_STATE);
    setBackupMeta({});
    setBanner({ kind: "info", message: "All local FinDash data has been erased from this browser." });
    navigate("/", true);
  }

  const handleAnalyze = useCallback(() => {
    const isPlan = routePath === "/plan";
    const isAnalytics = routePath === "/analytics/investments" || routePath === "/analytics/overview";
    if ((!isAnalytics && !isPlan) || !dataset.snapshots.length) {
      if (isPlan) { setXirrData(null); setXirrLoading(false); }
      return;
    }
    const id = ++xirrRequestRef.current;
    const selected = selectPeriod(dataset.snapshots, isPlan ? "ALL" : period);
    if (!selected.anchor || !selected.latest || selected.anchor.date === selected.latest.date) {
      setXirrData(null);
      setXirrLoading(false);
      return;
    }
    setXirrLoading(true);
    try {
      const result = computeXirr(dataset, "ALL", selected.anchor.date, selected.latest.date);
      if (id === xirrRequestRef.current) setXirrData(result);
    } catch {
      if (id === xirrRequestRef.current) {
        setBanner({ kind: "error", message: isPlan ? "Could not calculate the current overall return." : "Could not calculate returns for this period." });
      }
    } finally {
      if (id === xirrRequestRef.current) setXirrLoading(false);
    }
  }, [routePath, period, dataset]);

  useEffect(() => { handleAnalyze(); }, [handleAnalyze]);

  function updateDataset(update: (current: Dataset) => Dataset) {
    setDataset((current) => update(safeNormalizeDataset(current)));
  }

  function selectSnapshotSort(next: SnapshotSortBy) {
    if (snapshotSort === next) setSnapshotSortDirection((current) => current === "desc" ? "asc" : "desc");
    else { setSnapshotSort(next); setSnapshotSortDirection("desc"); }
  }

  function openNewSnapshot(date?: string) { setActiveEntry(null); setEntryInitialDate(date); setModalOpen(true); }
  function editSnapshot(entry: Snapshot) { setActiveEntry(entry); setEntryInitialDate(undefined); setModalOpen(true); }

  const entries = dataset.snapshots;
  const orderedPlanEntries = useMemo(() => [...dataset.snapshots].sort((a, b) => a.date.localeCompare(b.date)), [dataset.snapshots]);
  const allTimeReturnMatches = xirrData?.marketPortfolio.startDate === orderedPlanEntries[0]?.date && xirrData?.marketPortfolio.endDate === orderedPlanEntries.at(-1)?.date;
  const currentOverallReturn = allTimeReturnMatches && !xirrLoading ? xirrData?.marketPortfolio.value ?? null : null;
  const missingMonth = useMemo(() => getMostRecentMissingMonth(entries), [entries]);
  const notificationPrefs = dataset.preferences.notifications;
  const targetPromptSnoozed = notificationPrefs?.snoozedGoalPromptUntil && Date.parse(notificationPrefs.snoozedGoalPromptUntil) > Date.now();
  const tourSnoozed = tourState.snoozedUntil && Date.parse(tourState.snoozedUntil) > Date.now();

  const notifications = useMemo<NotificationItem[]>(() => {
    const items: NotificationItem[] = [];
    if (tourState.status === "skipped" && !tourSnoozed && tourState.version <= TOUR_VERSION) {
      items.push({
        id: "tour-invite",
        title: "Take a quick tour of FinDash",
        message: "See how snapshots, XIRR analytics, privacy mode, and local backups work.",
        actionLabel: "Start tour",
        onAction: startTour,
        onDismiss: () => persistTour({ ...tourState, status: "completed", completedAt: new Date().toISOString() }),
        onSnooze: () => persistTour({ ...tourState, snoozedUntil: new Date(Date.now() + 7 * DAY_MS).toISOString() })
      });
    }
    if (!isDemo && entries.length >= 2) {
      const lastExportMs = backupMeta.lastExportedAt ? Date.parse(backupMeta.lastExportedAt) : 0;
      const lastDismissMs = backupMeta.dismissedReminderAt ? Date.parse(backupMeta.dismissedReminderAt) : 0;
      const needsBackup = Date.now() - Math.max(lastExportMs, lastDismissMs) > BACKUP_REMINDER_DAYS * DAY_MS;
      if (needsBackup) {
        items.push({
          id: "backup-reminder",
          title: "Back up your financial history",
          message: lastExportMs ? "It's been over 30 days since your last JSON export." : "Your data lives only in this browser. Export a JSON backup for safety.",
          actionLabel: "Export JSON",
          onAction: exportDataset,
          onDismiss: () => {
            const next: BackupMeta = { ...backupMeta, dismissedReminderAt: new Date().toISOString() };
            setBackupMeta(next);
            void saveAppState("backupMeta", next);
          }
        });
      }
    }
    if (!dataset.plan.goals.length && !notificationPrefs?.dismissedGoalPromptAt && !targetPromptSnoozed) items.push({
      id: "goal-setup", title: "Set a short-term target", message: "Add an amount and optional date in Plan to track progress.", actionLabel: "Set a target", onAction: () => navigate("/plan"),
      onDismiss: () => updateDataset((current) => ({ ...current, preferences: { ...current.preferences, notifications: { ...current.preferences.notifications, dismissedGoalPromptAt: new Date().toISOString() } } })),
      onSnooze: () => updateDataset((current) => ({ ...current, preferences: { ...current.preferences, notifications: { ...current.preferences.notifications, snoozedGoalPromptUntil: new Date(Date.now() + 7 * DAY_MS).toISOString() } } }))
    });
    if (missingMonth && notificationPrefs?.dismissedGapMonth !== missingMonth.key) items.push({
      id: `gap-${missingMonth.key}`, title: `No ${monthName(missingMonth.key)} snapshot recorded`, message: "Add a record for this month to fill in the timeline.", actionLabel: `Add ${monthName(missingMonth.key).split(" ")[0]}`,
      onAction: () => openNewSnapshot(missingMonth.suggestedDate),
      onDismiss: () => updateDataset((current) => ({ ...current, preferences: { ...current.preferences, notifications: { ...current.preferences.notifications, dismissedGapMonth: missingMonth.key } } }))
    });
    const today = new Date();
    const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    const latestDate = [...entries].sort((a, b) => b.date.localeCompare(a.date))[0]?.date ?? "";
    const latestMonth = latestDate.slice(0, 7);
    const afterReminderDay = today.getDate() >= dataset.preferences.reminderDayOfMonth;
    if (entries.length > 0 && latestMonth !== currentMonth && afterReminderDay && (!missingMonth || notificationPrefs?.dismissedGapMonth === missingMonth.key) && notificationPrefs?.dismissedGapMonth !== currentMonth) items.push({
      id: `monthly-snapshot-${currentMonth}`, title: `Add a ${new Intl.DateTimeFormat("en-IN", { month: "long" }).format(today)} snapshot`, message: `Your preferred reminder day is the ${dataset.preferences.reminderDayOfMonth}. Add this month's balances when ready.`, actionLabel: "Add snapshot", onAction: () => openNewSnapshot(`${currentMonth}-${String(today.getDate()).padStart(2, "0")}`),
      onDismiss: () => updateDataset((current) => ({ ...current, preferences: { ...current.preferences, notifications: { ...current.preferences.notifications, dismissedGapMonth: currentMonth } } }))
    });
    return items;
  }, [tourState, tourSnoozed, isDemo, backupMeta, dataset.plan.goals.length, dataset.preferences.reminderDayOfMonth, entries, notificationPrefs, targetPromptSnoozed, missingMonth, navigate, startTour, persistTour]);

  const unresolvedGap = missingMonth && notificationPrefs?.dismissedGapMonth !== missingMonth.key;
  const filteredSnapshots = useMemo(() => {
    if (historyFilter === "notes") return entries.filter((entry) => Boolean((entry.note ?? "").trim()));
    if (historyFilter === "big-moves") return getBigMoves(entries, 5).map((item) => item.entry);
    return entries;
  }, [entries, historyFilter]);
  const [title, defaultSubtitle] = titleFor(route.page, dataset.preferences.profileName.trim());
  const orderedEntries = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const latestEntryDate = orderedEntries.at(-1)?.date ?? null;
  const pageSubtitle = route.page.startsWith("analytics") ? `${route.page === "analytics-overview" ? "Overview" : "Investments"} · ${analyticsPeriodLabel(period)}`
    : route.page === "dashboard" && latestEntryDate ? `Last snapshot ${formatDateLabel(latestEntryDate, false)} · next due ${formatNextDueLabel(latestEntryDate, dataset.preferences.reminderDayOfMonth) ?? ""}`
      : route.page === "snapshots" && orderedEntries.length ? `${orderedEntries.length} records · ${formatDateRangeLabel(orderedEntries[0].date, orderedEntries.at(-1)!.date)}`
        : defaultSubtitle;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (hasWorkspaceRef.current) void handleSaveNow();
        return;
      }
      if (reloadConfirmOpen && event.key === "Escape") { setReloadConfirmOpen(false); return; }
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable);
      if (typing || modalOpen || importPreview || reloadConfirmOpen || helpOpen || tourState.status === "in_progress") return;
      if (event.key === "?") { event.preventDefault(); setHelpOpen(true); return; }
      if (event.key.toLowerCase() === "g") {
        const onNext = (next: KeyboardEvent) => {
          window.removeEventListener("keydown", onNext);
          const nextTarget = next.target;
          const nextIsTyping = nextTarget instanceof HTMLElement && (nextTarget.matches("input, textarea, select") || nextTarget.isContentEditable);
          if (nextIsTyping) return;
          if (next.key.toLowerCase() === "d") navigate("/");
          else if (next.key.toLowerCase() === "s") navigate("/snapshots");
          else if (next.key.toLowerCase() === "a") navigate("/analytics/overview");
          else if (next.key.toLowerCase() === "p") navigate("/plan");
        };
        window.addEventListener("keydown", onNext, { once: true });
        window.setTimeout(() => window.removeEventListener("keydown", onNext), 900);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, modalOpen, importPreview, reloadConfirmOpen, helpOpen, tourState.status]);

  const fileInput = <input id="system-file-input" type="file" accept=".json,application/json" className="visually-hidden" onChange={handleSystemFileLoad} />;
  const importModal = (
    <AlertModal
      open={importPreview !== null}
      title={hasWorkspace ? "Replace current data?" : "Import this FinDash backup?"}
      description={
        hasWorkspace
          ? "A safety backup of your current browser data will be saved before replacing it."
          : "This loads your financial history directly into this browser's IndexedDB."
      }
      metadata={
        importPreview
          ? [
              { label: "Snapshots", value: importPreview.dataset.snapshots.length },
              {
                label: "Date range",
                value: importPreview.dataset.snapshots.length
                  ? formatDateRangeLabel(
                      [...importPreview.dataset.snapshots].sort((a, b) => a.date.localeCompare(b.date))[0].date,
                      [...importPreview.dataset.snapshots].sort((a, b) => a.date.localeCompare(b.date)).at(-1)!.date
                    )
                  : "No snapshots"
              },
              { label: "Goals", value: importPreview.dataset.plan.goals?.length ?? 0 }
            ]
          : []
      }
      actionLabel="Import and replace"
      cancelLabel="Cancel"
      variant="primary"
      onCancel={() => setImportPreview(null)}
      onAction={() => void confirmImport()}
    />
  );

  if (!booted) {
    return <div className="findash-booting"><span className="brand-mark"><i /><i /></span><p>Loading FinDash…</p></div>;
  }

  if (!hasWorkspace) {
    return (
      <>
        {fileInput}
        <OnboardingFlow
          onComplete={(ds, opts) => void handleOnboardingComplete(ds, opts)}
          onExploreDemo={() => void handleExploreDemo()}
          onImport={() => document.getElementById("system-file-input")?.click()}
          demoLoading={demoLoading}
        />
        <MobileDataSheet
      open={dataSheetOpen}
      onClose={() => setDataSheetOpen(false)}
      statusText={statusText}
      isDirty={isDirty}
      savedAt={lastSavedAt}
      onSave={() => void handleSaveNow()}
      onReload={() => void handleLoad()}
      onImport={() => document.getElementById("system-file-input")?.click()}
      onExport={exportDataset}
      onClearAll={() => setWipeConfirmOpen(true)}
    />

    <AlertModal
      open={wipeConfirmOpen}
      title="Delete all FinDash data from this browser?"
      description="This permanently erases your workspace, safety backups, and preferences from IndexedDB on this device. Export a JSON backup first if you want to keep a copy."
      actionLabel="Delete everything"
      cancelLabel="Cancel"
      variant="danger"
      onCancel={() => setWipeConfirmOpen(false)}
      onAction={() => {
        setWipeConfirmOpen(false);
        void handleClearAllData();
      }}
    />

    {banner ? <StatusBanner kind={banner.kind} message={banner.message} onDismiss={() => setBanner(null)} /> : null}
        {importModal}
      </>
    );
  }

  return <div className="findash-app">
    {fileInput}
    <Sidebar
      page={route.page}
      navigate={navigate}
      onAdd={() => openNewSnapshot()}
      privateMode={isPrivateMode}
      onTogglePrivate={togglePrivateMode}
      themeMode={themeMode}
      onToggleTheme={() => updateDataset((current) => ({ ...current, preferences: { ...current.preferences, appearance: themeMode === "dark" ? "light" : "dark" } }))}
      statusText={statusText}
      isDirty={isDirty}
      savedAt={lastSavedAt}
      onSave={() => void handleSaveNow()}
      onReload={() => void handleLoad()}
      onImport={() => document.getElementById("system-file-input")?.click()}
      onExport={exportDataset}
    />
    <div className="app-main-column">
      <AppHeader
        title={title}
        subtitle={pageSubtitle}
        onAddSnapshot={() => openNewSnapshot()}
        notifications={notifications}
        period={route.page.startsWith("analytics") ? period : undefined}
        onPeriodChange={(next) => setPeriod(next)}
        isDemo={isDemo}
        onClearDemo={() => setClearDemoConfirmOpen(true)}
        onOpenDataSheet={() => setDataSheetOpen(true)}
        onOpenSettings={() => navigate("/settings")}
        isDirty={isDirty}
        themeMode={themeMode}
        onToggleTheme={() => updateDataset((current) => ({ ...current, preferences: { ...current.preferences, appearance: themeMode === "dark" ? "light" : "dark" } }))}
      />
      <main className="page-main">
        {!response ? <div className="page-empty-state"><h2>Preparing your dashboard</h2><p>Loading your latest snapshot.</p></div> : null}
        {route.page === "dashboard" && response ? <Dashboard response={response} masked={isPrivateMode} themeMode={themeMode} onOpenHistory={() => navigate("/snapshots")} onOpenPlan={() => navigate("/plan")} onEdit={editSnapshot} chartRange={dashboardRange} onChartRangeChange={setDashboardRange} /> : null}
        {route.page === "snapshots" ? <div className="history-page page-enter">
          {unresolvedGap ? <aside className="gap-callout"><span><strong>No {monthName(missingMonth!.key)} snapshot recorded.</strong> Add one if you want to fill in this month.</span><button type="button" onClick={() => openNewSnapshot(missingMonth!.suggestedDate)}>Add {monthName(missingMonth!.key).split(" ")[0]}</button></aside> : null}
          <div className="snapshot-controls-row">
            <div className="snapshot-filters" role="tablist" aria-label="Filter snapshots">{(["all", "notes", "big-moves"] as const).map((filter) => <button key={filter} className={historyFilter === filter ? "is-selected" : ""} type="button" role="tab" aria-selected={historyFilter === filter} onClick={() => setHistoryFilter(filter)}>{filter === "all" ? "All" : filter === "notes" ? "With notes" : "Big moves"}</button>)}</div>
            <div className="snapshot-sort-control" role="group" aria-label="Sort snapshots">
              <span>Sort by</span>
              {([ ["date", "Date"], ["change", `${getCurrencySymbol(dataset.meta.currency)} change`], ["percent", "% change"] ] as Array<[SnapshotSortBy, string]>).map(([key, label]) => <button key={key} type="button" className={snapshotSort === key ? "is-selected" : ""} aria-pressed={snapshotSort === key} aria-label={`Sort by ${label}${snapshotSort === key ? `, ${snapshotSortDirection === "desc" ? "descending" : "ascending"}` : ""}`} onClick={() => selectSnapshotSort(key)}>{label}{snapshotSort === key ? <span aria-hidden="true">{snapshotSortDirection === "desc" ? " ↓" : " ↑"}</span> : null}</button>)}
            </div>
          </div>
          <div className="history-table-toolbar"><div><h2>{historyFilter === "big-moves" ? "Top 5 moves" : historyFilter === "notes" ? "Snapshots with notes" : "All snapshots"}</h2><p>{historyFilter === "big-moves" ? "Ranked by absolute percentage change from the previous snapshot." : "Change and return use the immediately prior saved snapshot."}</p></div><span>{filteredSnapshots.length} records</span></div>
          <TableView entries={filteredSnapshots} allEntries={entries} masked={isPrivateMode} sortBy={snapshotSort} sortDirection={snapshotSortDirection} onEdit={editSnapshot} />
        </div> : null}
        {route.page.startsWith("analytics") ? <Suspense fallback={<div className="page-loading">Loading analytics…</div>}><AnalyticsDashboard response={response} returns={xirrData} returnsLoading={xirrLoading} masked={isPrivateMode} themeMode={themeMode} period={period} onPeriodChange={setPeriod} section={route.page === "analytics-overview" ? "overview" : "investments"} onSectionChange={(section) => navigate(`/analytics/${section}`)} /></Suspense> : null}
        {route.page === "plan" ? <Suspense fallback={<div className="page-loading">Loading plan…</div>}><PlanPage dataset={dataset} masked={isPrivateMode} overallReturn={currentOverallReturn} overallReturnLoading={routePath === "/plan" && xirrLoading} onChange={(next) => updateDataset(() => next)} onOpenSnapshots={() => navigate("/snapshots")} onOpenSettings={() => navigate("/settings")} /></Suspense> : null}
        {route.page === "settings" ? <Suspense fallback={<div className="page-loading">Loading settings…</div>}><SettingsPage dataset={dataset} onChange={(next) => updateDataset(() => next)} onSave={() => void handleSaveNow()} onReload={() => void handleLoad()} onImport={() => document.getElementById("system-file-input")?.click()} onExport={exportDataset} onReplayTour={startTour} onClearAll={() => void handleClearAllData()} statusText={statusText} isDirty={isDirty} fileUpdated={lastSavedAt} lastExportedAt={backupMeta.lastExportedAt} privateMode={isPrivateMode} onTogglePrivate={togglePrivateMode} /></Suspense> : null}
        {route.page === "not-found" ? <div className="page-empty-state"><h2>We couldn&apos;t find that page.</h2><button className="primary-action" type="button" onClick={() => navigate("/")}>Go to dashboard</button></div> : null}
      </main>
    </div>

    <MobileDataSheet
      open={dataSheetOpen}
      onClose={() => setDataSheetOpen(false)}
      statusText={statusText}
      isDirty={isDirty}
      savedAt={lastSavedAt}
      onSave={() => void handleSaveNow()}
      onReload={() => void handleLoad()}
      onImport={() => document.getElementById("system-file-input")?.click()}
      onExport={exportDataset}
      onClearAll={() => setWipeConfirmOpen(true)}
    />

    <AlertModal
      open={wipeConfirmOpen}
      title="Delete all FinDash data from this browser?"
      description="This permanently erases your workspace, safety backups, and preferences from IndexedDB on this device. Export a JSON backup first if you want to keep a copy."
      actionLabel="Delete everything"
      cancelLabel="Cancel"
      variant="danger"
      onCancel={() => setWipeConfirmOpen(false)}
      onAction={() => {
        setWipeConfirmOpen(false);
        void handleClearAllData();
      }}
    />

    {banner ? <StatusBanner kind={banner.kind} message={banner.message} onDismiss={() => setBanner(null)} /> : null}

    <AlertModal
      open={reloadConfirmOpen}
      title="Replace unsaved changes?"
      description="Reloading discards unsaved edits and restores the last copy saved in IndexedDB."
      actionLabel="Reload and discard"
      cancelLabel="Cancel"
      variant="danger"
      onCancel={() => setReloadConfirmOpen(false)}
      onAction={() => {
        setReloadConfirmOpen(false);
        void reloadFromSaved();
      }}
    />

    <AlertModal
      open={clearDemoConfirmOpen}
      title="Clear sample data and start fresh?"
      description="This clears the demo dataset and takes you back to the welcome screen where you can set up your own data or import a JSON backup."
      actionLabel="Clear demo data"
      cancelLabel="Keep exploring"
      variant="primary"
      onCancel={() => setClearDemoConfirmOpen(false)}
      onAction={() => {
        setClearDemoConfirmOpen(false);
        void handleClearDemo();
      }}
    />

    <DataEntryModal
      open={modalOpen}
      entry={activeEntry}
      initialDate={entryInitialDate}
      masked={isPrivateMode}
      themeMode={themeMode}
      career={dataset.career}
      entries={dataset.snapshots}
      onClose={() => setModalOpen(false)}
      onDelete={(date) => {
        updateDataset((current) => ({
          ...current,
          snapshots: current.snapshots.filter((item) => item.date !== date),
          meta: { ...current.meta, lastUpdated: new Date().toISOString().slice(0, 10) }
        }));
        setBanner({ kind: "info", message: "Snapshot removed." });
        setModalOpen(false);
      }}
      onSave={(entry) => {
        if (activeEntry && dataset.snapshots.some((item) => item.date !== activeEntry.date && item.date === entry.date)) {
          setBanner({ kind: "error", message: `A snapshot already exists for ${entry.date}. Choose another date.` });
          return;
        }
        updateDataset((current) => {
          const nextEntries = [...current.snapshots];
          const matchDate = activeEntry?.date ?? entry.date;
          const index = nextEntries.findIndex((item) => item.date === matchDate);
          if (index >= 0) nextEntries[index] = entry; else nextEntries.push(entry);
          nextEntries.sort((a, b) => a.date.localeCompare(b.date));
          return { ...current, snapshots: nextEntries, meta: { ...current.meta, currency: current.meta.currency || "INR", lastUpdated: new Date().toISOString().slice(0, 10) } };
        });
        setBanner({ kind: "success", message: `Saved snapshot for ${entry.date}.` });
        setModalOpen(false);
      }}
    />

    {importModal}

    <TourOverlay
      open={tourState.status === "in_progress"}
      stepIndex={tourState.lastStepIndex}
      onStepChange={updateTourStep}
      onComplete={completeTour}
      onSkip={skipTour}
      onNavigate={navigate}
    />

    {helpOpen ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}><section className="shortcut-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcut-title"><button className="dialog-close" type="button" onClick={() => setHelpOpen(false)} aria-label="Close">×</button><p className="section-eyebrow">Keyboard shortcuts</p><h2 id="shortcut-title">Move around FinDash</h2><dl><div><dt>Go to Dashboard</dt><dd>g, then d</dd></div><div><dt>Go to Snapshots</dt><dd>g, then s</dd></div><div><dt>Go to Analytics</dt><dd>g, then a</dd></div><div><dt>Go to Plan</dt><dd>g, then p</dd></div><div><dt>Save now</dt><dd>⌘S / Ctrl S</dd></div><div><dt>Show shortcuts</dt><dd>?</dd></div></dl><div className="shortcut-footer"><button type="button" className="quiet-button" onClick={() => { setHelpOpen(false); startTour(); }}>Replay guided tour</button></div></section></div> : null}
  </div>;
}
