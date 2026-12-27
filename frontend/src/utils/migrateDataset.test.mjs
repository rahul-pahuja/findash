import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("./") && !/\.[a-z]+$/i.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  }
});

const { migrateDataset } = await import("./migrateDataset.ts");

test("migrates legacy snapshot fields and the optional target into schema v2", () => {
  const migrated = migrateDataset({
    entries: [{ id: "2025-01-31", date: "2025-01-31", income: { in_hand: 85000 }, sip: { mutual_funds: 10000 }, liquid: { bank: 1, sodexo: 0 }, hardAssets: { stocksWallet: 0, fd: 0 }, marketAssets: {}, expensesNote: "" }],
    meta: { currency: "INR", created: "", lastUpdated: "" },
    preferences: { version: 1, shortTermGoal: { targetAmount: 500000, targetDate: "2025-12-31" }, notifications: { dismissedGapMonth: "2025-02" } }
  });
  assert.equal(migrated.schemaVersion, 2);
  assert.equal("income" in migrated.entries[0], false);
  assert.equal("sip" in migrated.entries[0], false);
  assert.deepEqual(migrated.entries[0].oneOffs, []);
  assert.equal(migrated.goals[0].targetAmount, 500000);
  assert.equal(migrated.preferences?.notifications?.dismissedGapMonth, "2025-02");
  assert.equal(migrated.settings.appearance, "auto");
});

test("preserves equityProfile through migrateDataset", () => {
  const equityProfile = {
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
      id: "g1",
      label: "Joining grant",
      company: "Acme Corp",
      grantDate: "2024-04-01",
      totalValue: 800000,
      cliffMonths: 12,
      cliffPercent: 25,
      vestCadence: "monthly",
      totalMonths: 48
    }]
  };
  const migrated = migrateDataset({
    schemaVersion: 2,
    entries: [],
    meta: { currency: "INR", created: "2025-01-01", lastUpdated: "2025-01-01" },
    equityProfile
  });
  assert.deepEqual(migrated.equityProfile, equityProfile);
});
