import test from "node:test";
import assert from "node:assert/strict";
import { canonicalDatasetKey, fromV3, isV3Dataset, toV3 } from "./v3Codec.ts";

const DEFAULT_SETTINGS = {
  profileName: "",
  appearance: "auto",
  numberFormat: "indian",
  defaultLandingPage: "dashboard",
  hideAmountsByDefault: false,
  autoHideOnBlur: false,
  reminderDayOfMonth: 1,
  expectedMarketReturn: null,
  showZeroReturnScenario: true,
  emergencyFundTargetMonths: 6
};

test("toV3 and fromV3 round-trip losslessly and omit zero investments", () => {
  const v2 = {
    schemaVersion: 2,
    entries: [{
      id: "2025-03-31",
      date: "2025-03-31",
      liquid: { bank: 50000, sodexo: 3000 },
      hardAssets: { stocksWallet: 10000, fd: 100000 },
      marketAssets: {
        mutualFunds: { invested: 200000, current: 230000 },
        rsu: { invested: 0, current: 0 },
        espp: { invested: 0, current: 0 }
      },
      oneOffs: [],
      expensesNote: "March note"
    }],
    meta: { currency: "INR", created: "2025-01-01", lastUpdated: "2025-03-31" },
    incomeHistory: [{ from: "2025-01-01", monthlyAmount: 150000 }],
    expenseHistory: [{ from: "2025-01-01", monthlyAmount: 40000 }],
    goals: [{ id: "g1", name: "Emergency", type: "milestone", targetAmount: 300000, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" }],
    settings: { ...DEFAULT_SETTINGS, profileName: "Alex", expectedMarketReturn: 0.12 },
    equityProfile: {
      employmentType: "salaried",
      companies: [{
        id: "c1",
        name: "Acme Corp",
        startDate: "2024-04-01",
        annualBaseSalary: 1800000,
        annualBonus: 250000,
        hasRsu: true,
        hasEspp: true,
        espp: { enabled: true, percentOfBase: 10, discountPercent: 15, offeringPeriodMonths: 6, startDate: "2024-07-01" }
      }],
      rsuGrants: [{
        id: "gr1",
        label: "Joining grant",
        company: "Acme Corp",
        grantDate: "2024-04-01",
        totalValue: 800000,
        cliffMonths: 12,
        cliffPercent: 25,
        vestCadence: "monthly",
        totalMonths: 48
      }]
    },
    preferences: { version: 2, notifications: { dismissedGapMonth: "2025-02" } }
  };

  const v3 = toV3(v2);
  assert.equal(isV3Dataset(v3), true);
  assert.equal(v3.schemaVersion, 3);
  assert.equal("rsu" in v3.snapshots[0].investments, false);
  assert.equal("espp" in v3.snapshots[0].investments, false);
  assert.equal(v3.career.roles[0].rsuGrants?.length, 1);
  assert.equal(v3.career.roles[0].compensation?.length, 2);
  assert.equal(v3.plan.expectedMarketReturn, 0.12);
  assert.equal(v3.preferences.profileName, "Alex");

  const roundTripped = fromV3(v3, DEFAULT_SETTINGS);
  assert.equal(roundTripped.entries[0].expensesNote, "March note");
  assert.equal(roundTripped.incomeHistory[0].monthlyAmount, 150000);
  assert.equal(roundTripped.expenseHistory[0].monthlyAmount, 40000);
  assert.equal(roundTripped.settings.expectedMarketReturn, 0.12);
  assert.equal(roundTripped.settings.profileName, "Alex");
  assert.equal(roundTripped.equityProfile?.rsuGrants?.[0].company, "Acme Corp");
  assert.equal(roundTripped.preferences?.notifications?.dismissedGapMonth, "2025-02");
});

test("canonicalDatasetKey ignores key order, undefined, and zero rsu/espp", () => {
  const base = {
    schemaVersion: 2,
    entries: [{
      id: "2025-03-31",
      date: "2025-03-31",
      liquid: { bank: 50000, sodexo: 3000 },
      hardAssets: { stocksWallet: 10000, fd: 100000 },
      marketAssets: {
        stockMarket: { current: 120000, invested: 100000 },
        mutualFunds: { invested: 200000, current: 230000 },
        rsu: { invested: 0, current: 0 }
      },
      oneOffs: [],
      expensesNote: ""
    }],
    meta: { currency: "INR", created: "2025-01-01", lastUpdated: "2025-03-31" },
    incomeHistory: [],
    expenseHistory: [],
    goals: [],
    settings: { ...DEFAULT_SETTINGS, rsuTaxPercent: undefined },
    preferences: { version: 2, notifications: {} }
  };

  const reordered = {
    ...base,
    entries: [{
      ...base.entries[0],
      marketAssets: {
        mutualFunds: { current: 230000, invested: 200000 },
        stockMarket: { invested: 100000, current: 120000 }
      }
    }],
    settings: { ...DEFAULT_SETTINGS }
  };

  assert.equal(canonicalDatasetKey(base), canonicalDatasetKey(reordered));

  const changed = {
    ...reordered,
    settings: { ...DEFAULT_SETTINGS, rsuTaxPercent: 30 }
  };
  assert.notEqual(canonicalDatasetKey(base), canonicalDatasetKey(changed));
});
