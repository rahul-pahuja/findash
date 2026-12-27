import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeDataset } from "./schema.ts";
import { computeXirr } from "./xirr.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const exampleRaw = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../../data.example.json"), "utf8")
);

test("computeXirr produces market portfolio and per-asset results for example dataset", () => {
  const dataset = normalizeDataset(exampleRaw);
  const result = computeXirr(dataset, "ALL");
  assert.equal(result.marketPortfolio.status, "ok");
  assert.ok(typeof result.marketPortfolio.value === "number");
  assert.equal(Object.keys(result.perAsset.perAsset).length, 6);
  assert.equal(result.perAsset.perAsset.mutualFunds.status, "ok");
  assert.ok(result.perAsset.perAsset.mutualFunds.value > 0);
});

test("computeXirr recovers known exact annualized rate", () => {
  const dataset = normalizeDataset({
    schemaVersion: 1,
    meta: { currency: "INR", created: "2024-01-01", lastUpdated: "2025-01-01" },
    snapshots: [
      {
        date: "2024-01-01",
        cash: { bank: 0, benefitCard: 0 },
        fixed: { cashWallet: 0, fd: 0 },
        investments: { mutualFunds: { invested: 100000, current: 100000 } }
      },
      {
        date: "2024-12-31",
        cash: { bank: 0, benefitCard: 0 },
        fixed: { cashWallet: 0, fd: 0 },
        investments: { mutualFunds: { invested: 100000, current: 112000 } }
      }
    ],
    career: { status: "salaried", roles: [] },
    plan: { monthlyExpenses: [], emergencyFundMonths: 6, expectedMarketReturn: null, showZeroReturnScenario: true, goals: [] },
    preferences: { profileName: "", appearance: "auto", numberFormat: "indian", defaultLandingPage: "dashboard", hideAmountsByDefault: false, autoHideOnBlur: false, reminderDayOfMonth: 1 }
  });
  const result = computeXirr(dataset, "ALL");
  assert.equal(result.marketPortfolio.status, "ok");
  assert.ok(Math.abs((result.marketPortfolio.value ?? 0) - 0.12) < 0.002);
});
