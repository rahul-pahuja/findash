package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"financial-dashboard/store"
)

const legacyV2JSON = `{
  "schemaVersion": 2,
  "entries": [
    {
      "id": "2025-03-31",
      "date": "2025-03-31",
      "liquid": { "bank": 50000, "sodexo": 3000 },
      "hardAssets": { "stocksWallet": 10000, "fd": 100000 },
      "marketAssets": {
        "crypto": { "invested": 10000, "current": 12000 },
        "espp": { "invested": 0, "current": 0 },
        "mutualFunds": { "invested": 200000, "current": 230000 },
        "nps": { "invested": 50000, "current": 55000 },
        "rsu": { "invested": 0, "current": 0 },
        "stockMarket": { "invested": 40000, "current": 45000 }
      },
      "oneOffs": [],
      "expensesNote": "Keep me"
    }
  ],
  "meta": { "currency": "INR", "created": "2025-01-01", "lastUpdated": "2025-03-31" },
  "incomeHistory": [{ "from": "2025-01-01", "monthlyAmount": 150000 }],
  "expenseHistory": [{ "from": "2025-01-01", "monthlyAmount": 40000 }],
  "goals": [],
  "settings": {
    "profileName": "Test",
    "appearance": "auto",
    "numberFormat": "indian",
    "defaultLandingPage": "dashboard",
    "hideAmountsByDefault": false,
    "autoHideOnBlur": false,
    "reminderDayOfMonth": 1,
    "expectedMarketReturn": 0.12,
    "showZeroReturnScenario": true,
    "emergencyFundTargetMonths": 6
  },
  "preferences": { "version": 2, "notifications": { "dismissedGapMonth": "2025-02" } }
}
`

func TestMigrationV2ToV3DryRunAndIdempotency(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")
	if err := os.WriteFile(path, []byte(legacyV2JSON), 0o600); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	dry, err := runMigration(options{file: path, dryRun: true, backup: true, employmentType: "salaried"})
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if !dry.changed || dry.fromVersion != 2 || dry.toVersion != 3 || dry.zeroInvestmentsDrop != 2 {
		t.Fatalf("unexpected dry run report: %+v", dry)
	}
	if _, err := os.Stat(path + ".bak"); !os.IsNotExist(err) {
		t.Fatalf("dry run should not create backup")
	}

	first, err := runMigration(options{file: path, backup: true, employmentType: "self"})
	if err != nil {
		t.Fatalf("first run: %v", err)
	}
	if !first.changed || first.backupPath != path+".bak" || first.equityProfileSeeded {
		t.Fatalf("unexpected first run report: %+v", first)
	}

	rawAfter, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read migrated: %v", err)
	}
	content := string(rawAfter)
	if !strings.Contains(content, `"schemaVersion": 3`) || !strings.Contains(content, `"snapshots":`) {
		t.Fatalf("expected v3 schema output, got: %s", content)
	}
	if strings.Contains(content, `"espp":`) || strings.Contains(content, `"rsu":`) {
		t.Fatalf("expected zero rsu/espp omitted in v3 output, got: %s", content)
	}

	loaded, err := store.LoadDataset(path)
	if err != nil {
		t.Fatalf("load migrated v3: %v", err)
	}
	if loaded.Meta.LastUpdated != "2025-03-31" || loaded.Meta.Created != "2025-01-01" {
		t.Fatalf("meta timestamps should be preserved, got %+v", loaded.Meta)
	}
	if loaded.Entries[0].ExpensesNote != "Keep me" {
		t.Fatalf("snapshot note altered: %q", loaded.Entries[0].ExpensesNote)
	}
	if len(loaded.IncomeHistory) != 1 || loaded.IncomeHistory[0].MonthlyAmount != 150000 {
		t.Fatalf("incomeHistory lost during v2->v3: %+v", loaded.IncomeHistory)
	}
	if len(loaded.ExpenseHistory) != 1 || loaded.ExpenseHistory[0].MonthlyAmount != 40000 {
		t.Fatalf("expenseHistory lost during v2->v3: %+v", loaded.ExpenseHistory)
	}

	// Second run on v3 must be a byte-for-byte no-op.
	second, err := runMigration(options{file: path, backup: false, employmentType: "salaried"})
	if err != nil {
		t.Fatalf("second run: %v", err)
	}
	if second.changed || second.fromVersion != 3 || second.toVersion != 3 {
		t.Fatalf("expected idempotent second run, got %+v", second)
	}
}

func TestMigrationSeedEquityProfileV3(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.example.json")
	if err := os.WriteFile(path, []byte(legacyV2JSON), 0o600); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	res, err := runMigration(options{
		file:              path,
		backup:            false,
		employmentType:    "salaried",
		seedEquityProfile: true,
	})
	if err != nil {
		t.Fatalf("seed migration: %v", err)
	}
	if !res.equityProfileSeeded || !res.changed {
		t.Fatalf("unexpected seed report: %+v", res)
	}
	loaded, err := store.LoadDataset(path)
	if err != nil {
		t.Fatalf("load seeded v3: %v", err)
	}
	if len(loaded.EquityProfile.Companies) != 2 || len(loaded.EquityProfile.RsuGrants) != 1 {
		t.Fatalf("expected seeded companies and grant, got %+v", loaded.EquityProfile)
	}
}
