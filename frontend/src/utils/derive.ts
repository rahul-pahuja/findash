import type { DataResponse, Dataset, DerivedMetric, RangeKey, SyncMetadata, SummaryMetric } from "../lib/types";
import { ASSET_KEYS } from "./config";
import { getSnapshotTotals, selectPeriod } from "./insights";

export function buildLocalDataResponse(dataset: Dataset, range: RangeKey, sync: SyncMetadata | null): DataResponse {
  const entries = [...dataset.entries].sort((a, b) => a.date.localeCompare(b.date));
  const period = selectPeriod(entries, { kind: "preset", range });
  const derived: Record<string, DerivedMetric> = {};
  let previousNetWorth: number | null = null;

  for (const entry of entries) {
    const totals = getSnapshotTotals(entry);
    const allocationByAsset: Record<string, number> = {};
    for (const asset of ASSET_KEYS) {
      allocationByAsset[asset] = totals.netWorth > 0 ? (entry.marketAssets?.[asset]?.current ?? 0) / totals.netWorth : 0;
    }
    allocationByAsset.liquid = totals.netWorth > 0 ? totals.liquidBuffer / totals.netWorth : 0;
    allocationByAsset.fd = totals.netWorth > 0 ? (entry.hardAssets?.fd ?? 0) / totals.netWorth : 0;
    allocationByAsset.stocksWallet = totals.netWorth > 0 ? (entry.hardAssets?.stocksWallet ?? 0) / totals.netWorth : 0;
    derived[entry.id] = {
      hardCapital: totals.hardCapital,
      currentNetWorth: totals.netWorth,
      unrealizedGain: totals.unrealizedGain,
      liquidBuffer: totals.liquidBuffer,
      marketExposure: totals.marketValue,
      employerEquityExposure: totals.employerEquityExposure,
      netWorthAddition: previousNetWorth === null ? null : totals.netWorth - previousNetWorth,
      allocationByAsset,
      monthLabel: entry.date
    };
    previousNetWorth = totals.netWorth;
  }

  const latest = period.latest;
  const metric = latest ? derived[latest.id] : null;
  const summary: SummaryMetric = {
    rangeKey: range,
    entryCount: period.entries.length,
    latestMonth: latest?.id ?? "",
    latestNetWorth: metric?.currentNetWorth ?? 0,
    latestHardCapital: metric?.hardCapital ?? 0,
    latestLiquidBuffer: metric?.liquidBuffer ?? 0,
    latestEmployerEquityExposure: metric?.employerEquityExposure ?? 0,
    allocationByAsset: metric?.allocationByAsset ?? {},
    totalUnrealized: metric?.unrealizedGain ?? 0
  };
  return {
    dataset: { ...dataset, entries },
    derived,
    visibleEntryIds: period.entries.map((entry) => entry.id),
    summary,
    range: { key: range, label: range === "ALL" ? "All time" : `Last ${range}` },
    sync: sync ?? { fileExists: false, fileUpdated: "", fileCurrency: dataset.meta.currency }
  };
}
