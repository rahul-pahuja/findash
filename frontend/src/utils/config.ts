import type { Entry, EquityProfile, RangeKey } from "../lib/types";

export const RANGE_OPTIONS: Array<{ key: RangeKey; label: string }> = [
  { key: "1M", label: "1M" },
  { key: "3M", label: "3M" },
  { key: "6M", label: "6M" },
  { key: "1Y", label: "1Y" },
  { key: "3Y", label: "3Y" },
  { key: "5Y", label: "5Y" },
  { key: "ALL", label: "All" }
];

export interface MarketAssetMeta {
  key: string;
  label: string;
  color: string;
  darkColor: string;
  profileGated?: boolean;
}

export const MARKET_ASSETS: readonly MarketAssetMeta[] = [
  { key: "mutualFunds", label: "Mutual funds", color: "#2447F5", darkColor: "#91A3FF" },
  { key: "nps", label: "NPS", color: "#B58CFF", darkColor: "#D0B6FF" },
  { key: "stockMarket", label: "Stocks", color: "#FF6A3D", darkColor: "#FF9A78" },
  { key: "crypto", label: "Crypto", color: "#E24C8B", darkColor: "#FF83B5" },
  { key: "rsu", label: "RSU", color: "#0A84FF", darkColor: "#64B5FF", profileGated: true },
  { key: "espp", label: "ESPP", color: "#14B8A6", darkColor: "#5EEAD4", profileGated: true }
] as const;

export const ASSET_KEYS = MARKET_ASSETS.map((asset) => asset.key);

/**
 * Shows RSU / ESPP only when added in Profile (any current or past company / grant)
 * or when a snapshot already contains a non-zero balance for that asset.
 */
export function getVisibleMarketAssets(
  entries: Entry[],
  equityProfile?: EquityProfile,
  draft?: Entry
): MarketAssetMeta[] {
  const companies = equityProfile?.companies ?? [];
  const hasRsuProfile = companies.some((company) => company.hasRsu) || (equityProfile?.rsuGrants?.length ?? 0) > 0;
  const hasEsppProfile = companies.some((company) => company.hasEspp || company.espp?.enabled);
  const hasNonZero = (key: string) =>
    entries.some((entry) => (entry.marketAssets?.[key]?.invested ?? 0) !== 0 || (entry.marketAssets?.[key]?.current ?? 0) !== 0) ||
    (draft ? (draft.marketAssets?.[key]?.invested ?? 0) !== 0 || (draft.marketAssets?.[key]?.current ?? 0) !== 0 : false);

  return MARKET_ASSETS.filter((meta) => {
    if (!meta.profileGated) return true;
    if (meta.key === "rsu") return hasRsuProfile || hasNonZero("rsu");
    if (meta.key === "espp") return hasEsppProfile || hasNonZero("espp");
    return true;
  });
}

export const ASSET_LABELS: Record<string, string> = {
  ...Object.fromEntries(MARKET_ASSETS.map((asset) => [asset.key, asset.label])),
  liquid: "Liquid",
  fd: "FD",
  stocksWallet: "Stocks Wallet"
};

export const ASSET_COLORS: Record<string, string> = {
  ...Object.fromEntries(MARKET_ASSETS.map((asset) => [asset.key, asset.color])),
  liquid: "#1FB5A8",
  other: "#9A968C"
};

export const DARK_ASSET_COLORS: Record<string, string> = {
  ...Object.fromEntries(MARKET_ASSETS.map((asset) => [asset.key, asset.darkColor])),
  liquid: "#69D1C1",
  other: "#AAA69C"
};

const LIQUIDITY_COLORS = {
  bank: "#1FB5A8",
  sodexo: "#CFF1EE",
  fd: "#0E7A71",
  stocksWallet: "#8ADDD5"
};

const DARK_LIQUIDITY_COLORS = {
  bank: "#69D1C1",
  sodexo: "#3B615D",
  fd: "#5BBEB0",
  stocksWallet: "#467D75"
};

export function getAssetPalette(theme: "light" | "dark") {
  return theme === "dark" ? DARK_ASSET_COLORS : ASSET_COLORS;
}

export function getLiquidityPalette(theme: "light" | "dark") {
  return theme === "dark" ? DARK_LIQUIDITY_COLORS : LIQUIDITY_COLORS;
}
