import test from "node:test";
import assert from "node:assert/strict";
import { canonicalDatasetKey, createEmptyDataset, normalizeDataset, validateDataset } from "./schema.ts";

test("normalizes canonical schemaVersion 1 cleanly and strips zero investments", () => {
  const input = {
    schemaVersion: 1,
    meta: { currency: "INR", created: "2025-01-01", lastUpdated: "2025-01-31" },
    snapshots: [
      {
        date: "2025-01-31",
        cash: { bank: 10000, benefitCard: 2500 },
        fixed: { cashWallet: 5000, fd: 50000 },
        investments: {
          mutualFunds: { invested: 100000, current: 110000 },
          rsu: { invested: 0, current: 0 }
        }
      }
    ],
    career: {
      status: "salaried",
      roles: [
        {
          id: "role-1",
          name: "Acme",
          kind: "company",
          startDate: "2024-01-01",
          compensation: [{ from: "2024-01-01", annualBase: 2400000, monthlyTakeHome: 150000 }]
        }
      ]
    },
    plan: {
      monthlyExpenses: [{ from: "2025-01-01", amount: 40000 }],
      emergencyFundMonths: 6,
      expectedMarketReturn: 0.12,
      showZeroReturnScenario: true,
      goals: []
    },
    preferences: {
      profileName: "Alex",
      appearance: "dark",
      numberFormat: "indian",
      defaultLandingPage: "dashboard",
      hideAmountsByDefault: false,
      autoHideOnBlur: true,
      reminderDayOfMonth: 5
    }
  };

  const normalized = normalizeDataset(input);
  assert.equal(normalized.schemaVersion, 1);
  assert.equal(normalized.snapshots[0].cash.benefitCard, 2500);
  assert.equal(normalized.snapshots[0].fixed.cashWallet, 5000);
  assert.equal(normalized.snapshots[0].investments.rsu, undefined);
  assert.deepEqual(normalized.snapshots[0].investments.mutualFunds, { invested: 100000, current: 110000 });
  validateDataset(normalized);
  assert.equal(canonicalDatasetKey(normalized), canonicalDatasetKey(input));
});

test("rejects non-v1 schema versions and invalid snapshots", () => {
  assert.throws(() => normalizeDataset({ schemaVersion: 3, meta: { currency: "INR", created: "", lastUpdated: "" }, snapshots: [] }), /Unsupported schema version 3/);
  assert.throws(() => normalizeDataset({ schemaVersion: 9, meta: { currency: "INR", created: "", lastUpdated: "" }, snapshots: [] }), /Unsupported schema version 9/);
  const empty = createEmptyDataset();
  assert.throws(() => validateDataset(empty), /at least one snapshot/);

  const badDate = normalizeDataset({
    ...empty,
    snapshots: [{ date: "2025-02-30", cash: { bank: 0, benefitCard: 0 }, fixed: { cashWallet: 0, fd: 0 }, investments: {} }]
  });
  assert.throws(() => validateDataset(badDate), /Invalid snapshot date/);
});
