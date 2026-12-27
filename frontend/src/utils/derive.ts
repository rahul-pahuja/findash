import type { DataResponse, Dataset, DerivedMetric, RangeKey, SyncMetadata, SummaryMetric } from "../lib/types";
import { ASSET_KEYS } from "./config";
import { getSnapshotTotals, selectPeriod } from "./insights";

export function buildLocalDataResponse(dataset: Dataset, range: RangeKey, sync: SyncMetadata | null): DataResponse {
  const snapshots = [...dataset.snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const period = selectPeriod(snapshots, { kind: "preset", range });
  const derived: Record<string, DerivedMetric> = {};
  let previousNetWorth: number | null = null;

  for (const snap of snapshots) {
    const totals = getSnapshotTotals(snap);
    const allocationByAsset: Record<string, number> = {};
    for (const asset of ASSET_KEYS) {
      allocationByAsset[asset] = totals.netWorth > 0 ? (snap.investments?.[asset]?.current ?? 0) / totals.netWorth : 0;
    }
    allocationByAsset.liquid = totals.netWorth > 0 ? totals.liquidBuffer / totals.netWorth : 0;
    allocationByAsset.fd = totals.netWorth > 0 ? (snap.fixed?.fd ?? 0) / totals.netWorth : 0;
    allocationByAsset.cashWallet = totals.netWorth > 0 ? (snap.fixed?.cashWallet ?? 0) / totals.netWorth : 0;
    derived[snap.date] = {
      hardCapital: totals.hardCapital,
      currentNetWorth: totals.netWorth,
      unrealizedGain: totals.unrealizedGain,
      liquidBuffer: totals.liquidBuffer,
      marketExposure: totals.marketValue,
      employerEquityExposure: totals.employerEquityExposure,
      netWorthAddition: previousNetWorth === null ? null : totals.netWorth - previousNetWorth,
      allocationByAsset,
      monthLabel: snap.date
    };
    previousNetWorth = totals.netWorth;
  }

  const latest = period.latest;
  const metric = latest ? derived[latest.date] : null;
  const summary: SummaryMetric = {
    rangeKey: range,
    entryCount: period.entries.length,
    latestMonth: latest?.date ?? "",
    latestNetWorth: metric?.currentNetWorth ?? 0,
    latestHardCapital: metric?.hardCapital ?? 0,
    latestLiquidBuffer: metric?.liquidBuffer ?? 0,
    latestEmployerEquityExposure: metric?.employerEquityExposure ?? 0,
    allocationByAsset: metric?.allocationByAsset ?? {},
    totalUnrealized: metric?.unrealizedGain ?? 0
  };
  return {
    dataset: { ...dataset, snapshots },
    derived,
    visibleEntryIds: period.entries.map((entry) => entry.date),
    summary,
    range: { key: range, label: range === "ALL" ? "All time" : `Last ${range}` },
    sync: sync ?? { fileExists: false, fileUpdated: "", fileCurrency: dataset.meta.currency }
  };
}
