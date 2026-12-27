package main

import (
	"os"
	"path/filepath"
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
        "mutualFunds": { "invested": 200000, "current": 230000 },
        "nps": { "invested": 50000, "current": 55000 },
        "stockMarket": { "invested": 40000, "current": 45000 }
      },
      "oneOffs": [],
      "expensesNote": "Keep me"
    }
  ],
  "meta": { "currency": "INR", "created": "2025-01-01", "lastUpdated": "2025-03-31" },
  "incomeHistory": [],
  "expenseHistory": [],
  "goals": [],
  "settings": {
    "profileName": "Test",
    "appearance": "auto",
    "numberFormat": "indian",
    "defaultLandingPage": "dashboard",
    "hideAmountsByDefault": false,
    "autoHideOnBlur": false,
    "reminderDayOfMonth": 1,
    "expectedMarketReturn": null,
    "showZeroReturnScenario": true,
    "emergencyFundTargetMonths": 6
  },
  "preferences": { "version": 2, "notifications": {} }
}
`

func TestMigrationDryRunAndIdempotency(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")
	if err := os.WriteFile(path, []byte(legacyV2JSON), 0o600); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	// Dry run must not modify file or create backup.
	dry, err := runMigration(options{file: path, dryRun: true, backup: true, employmentType: "salaried"})
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if !dry.changed || dry.entriesUpdated != 1 || !dry.employmentTypeSet || dry.equityProfileSeeded {
		t.Fatalf("unexpected dry run report: %+v", dry)
	}
	if _, err := os.Stat(path + ".bak"); !os.IsNotExist(err) {
		t.Fatalf("dry run should not create backup")
	}

	// Real run without seed-equity-profile adds rsu/espp + employmentType only (no fake companies).
	first, err := runMigration(options{file: path, backup: true, employmentType: "self"})
	if err != nil {
		t.Fatalf("first run: %v", err)
	}
	if !first.changed || first.backupPath != path+".bak" || first.equityProfileSeeded {
		t.Fatalf("unexpected first run report: %+v", first)
	}

	loaded, err := store.LoadDataset(path)
	if err != nil {
		t.Fatalf("load migrated: %v", err)
	}
	if loaded.Meta.LastUpdated != "2025-03-31" || loaded.Meta.Created != "2025-01-01" {
		t.Fatalf("meta timestamps should be preserved, got %+v", loaded.Meta)
	}
	if loaded.EquityProfile == nil || loaded.EquityProfile.EmploymentType != "self" || len(loaded.EquityProfile.Companies) != 0 {
		t.Fatalf("unexpected equityProfile: %+v", loaded.EquityProfile)
	}
	for _, key := range []string{"rsu", "espp"} {
		if _, ok := loaded.Entries[0].MarketAssets[key]; !ok {
			t.Fatalf("missing %s key after migration", key)
		}
	}
	if loaded.Entries[0].ExpensesNote != "Keep me" {
		t.Fatalf("snapshot note altered: %q", loaded.Entries[0].ExpensesNote)
	}

	// Second run must be a no-op.
	second, err := runMigration(options{file: path, backup: false, employmentType: "salaried"})
	if err != nil {
		t.Fatalf("second run: %v", err)
	}
	if second.changed || second.entriesUpdated != 0 || second.employmentTypeSet {
		t.Fatalf("expected idempotent second run, got %+v", second)
	}
}

func TestMigrationSeedEquityProfile(t *testing.T) {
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
		t.Fatalf("load seeded: %v", err)
	}
	if len(loaded.EquityProfile.Companies) != 2 || len(loaded.EquityProfile.RsuGrants) != 1 {
		t.Fatalf("expected seeded companies and grant, got %+v", loaded.EquityProfile)
	}
}
