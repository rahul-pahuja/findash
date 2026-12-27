import test from "node:test";
import assert from "node:assert/strict";
import { addMonthsClamped, computeEsppProjection, generateGrantSchedule, getCurrentRole, summarizeRsuForCareer } from "./equitySchedule.ts";
import { getVisibleMarketAssets } from "./config.ts";

test("addMonthsClamped clamps month-end dates safely", () => {
  assert.equal(addMonthsClamped("2025-01-31", 1), "2025-02-28");
  assert.equal(addMonthsClamped("2024-01-31", 1), "2024-02-29");
  assert.equal(addMonthsClamped("2025-04-01", 12), "2026-04-01");
});

test("1-year cliff followed by monthly vesting partitions past and future", () => {
  const grant = {
    id: "g-monthly",
    label: "Joining grant",
    grantDate: "2024-04-01",
    totalValue: 1600000,
    cliffMonths: 12,
    cliffPercent: 25,
    vestCadence: "monthly",
    totalMonths: 48
  };
  const summary = summarizeRsuForCareer([{ id: "r1", name: "Acme Corp", kind: "company", startDate: "2024-04-01", rsuGrants: [grant] }], "2025-06-15");
  assert.equal(summary.events.length, 37);
  assert.equal(summary.pastEvents.length, 3);
  assert.equal(summary.upcomingEvents.length, 34);
  assert.equal(summary.events[0].isCliff, true);
  assert.equal(summary.events[0].amount, 400000);
  const expectedVested = 400000 + (1200000 / 36) * 2;
  assert.ok(Math.abs(summary.vestedToDate - expectedVested) < 1e-6);
  assert.ok(Math.abs(summary.vestedToDate + summary.unvestedTotal - 1600000) < 1e-6);
  assert.equal(summary.nextVest?.date, "2025-07-01");
  assert.ok(Math.abs(summary.next12Months - (1200000 / 36) * 12) < 1e-6);
});

test("1-year cliff followed by quarterly and annual vesting", () => {
  const quarterly = generateGrantSchedule({
    id: "g-q",
    label: "Quarterly",
    grantDate: "2024-01-01",
    totalValue: 1000000,
    cliffMonths: 12,
    cliffPercent: 25,
    vestCadence: "quarterly",
    totalMonths: 48
  }, "2025-01-01");
  assert.equal(quarterly.length, 13);
  assert.equal(quarterly[0].amount, 250000);
  assert.equal(quarterly[1].date, "2025-04-01");

  const annual = generateGrantSchedule({
    id: "g-a",
    label: "Annual",
    grantDate: "2024-01-01",
    totalValue: 1000000,
    cliffMonths: 12,
    cliffPercent: 25,
    vestCadence: "annual",
    totalMonths: 48
  }, "2025-01-01");
  assert.equal(annual.length, 4);
  assert.equal(annual[1].date, "2026-01-01");
  assert.equal(annual[1].amount, 250000);
  assert.equal(annual[3].date, "2028-01-01");
});

test("past role endDate stops RSU vesting and ESPP projections", () => {
  const roles = [
    {
      id: "c-old",
      name: "Old Co",
      kind: "company",
      startDate: "2022-01-01",
      endDate: "2024-06-30",
      compensation: [{ from: "2022-01-01", annualBase: 2400000 }],
      espp: { enabled: true, percentOfBase: 10, discountPercent: 15, offeringMonths: 6, startDate: "2022-01-01" },
      rsuGrants: [{
        id: "g-old",
        label: "Old grant",
        grantDate: "2022-01-01",
        totalValue: 1000000,
        cliffMonths: 12,
        cliffPercent: 25,
        vestCadence: "annual",
        totalMonths: 48
      }]
    },
    {
      id: "c-now",
      name: "New Co",
      kind: "company",
      startDate: "2024-07-01",
      compensation: [{ from: "2024-07-01", annualBase: 3600000, annualBonus: 500000 }]
    }
  ];
  assert.equal(getCurrentRole({ status: "salaried", roles })?.id, "c-now");

  const summary = summarizeRsuForCareer(roles, "2026-01-01");
  assert.equal(summary.events.length, 2);
  assert.equal(summary.events[1].date, "2024-01-01");

  const espp = computeEsppProjection(roles[0], "2026-01-01");
  assert.ok(espp);
  assert.equal(espp.completedPeriods, 4);
  assert.equal(espp.nextPurchaseDate, null);
});

test("computeEsppProjection uses d/(100-d) pre-tax discount gain", () => {
  const projection = computeEsppProjection({
    id: "c1",
    name: "Acme Corp",
    kind: "company",
    startDate: "2024-07-01",
    compensation: [{ from: "2024-07-01", annualBase: 3600000 }],
    espp: {
      enabled: true,
      percentOfBase: 10,
      discountPercent: 15,
      offeringMonths: 6,
      startDate: "2024-07-01"
    }
  }, "2025-08-01");
  assert.ok(projection);
  assert.equal(projection.annualContribution, 360000);
  assert.equal(projection.monthlyContribution, 30000);
  assert.equal(projection.perOfferingContribution, 180000);
  assert.ok(Math.abs(projection.discountGainPerOffering - (180000 * 15 / 85)) < 1e-6);
  assert.equal(projection.completedPeriods, 2);
  assert.equal(projection.contributedToDate, 360000);
  assert.equal(projection.nextPurchaseDate, "2026-01-01");
});

test("getVisibleMarketAssets gates RSU and ESPP on career roles or non-zero snapshot data", () => {
  const emptySnapshots = [{ date: "2025-01-31", cash: { bank: 0, benefitCard: 0 }, fixed: { cashWallet: 0, fd: 0 }, investments: {} }];
  assert.deepEqual(
    getVisibleMarketAssets(emptySnapshots, { status: "self", roles: [] }).map((a) => a.key),
    ["mutualFunds", "nps", "stockMarket", "crypto"]
  );
  assert.deepEqual(
    getVisibleMarketAssets(emptySnapshots, {
      status: "salaried",
      roles: [{
        id: "c1",
        name: "Co",
        kind: "company",
        startDate: "2024-01-01",
        rsuGrants: [{ id: "g1", label: "Init", grantDate: "2024-01-01", totalValue: 100000, cliffMonths: 12, cliffPercent: 25, vestCadence: "annual", totalMonths: 48 }]
      }]
    }).map((a) => a.key),
    ["mutualFunds", "nps", "stockMarket", "crypto", "rsu"]
  );
  const withEsppBalance = [{ ...emptySnapshots[0], investments: { espp: { invested: 1000, current: 1200 } } }];
  assert.deepEqual(
    getVisibleMarketAssets(withEsppBalance, { status: "self", roles: [] }).map((a) => a.key),
    ["mutualFunds", "nps", "stockMarket", "crypto", "espp"]
  );
});
