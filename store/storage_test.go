package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSaveAndLoadDataset(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")
	data := NewSampleDataset()
	data.Settings.ShowZeroReturnScenario = false

	if err := SaveDataset(path, data); err != nil {
		t.Fatalf("save dataset: %v", err)
	}

	loaded, err := LoadDataset(path)
	if err != nil {
		t.Fatalf("load dataset: %v", err)
	}

	if len(loaded.Entries) != len(data.Entries) {
		t.Fatalf("expected %d entries, got %d", len(data.Entries), len(loaded.Entries))
	}
	if loaded.Meta.Currency != "INR" {
		t.Fatalf("expected INR currency, got %s", loaded.Meta.Currency)
	}
	if loaded.Settings.ShowZeroReturnScenario {
		t.Fatal("expected the saved zero-return scenario preference to remain off")
	}
}

func TestLegacyDatasetDefaultsZeroReturnScenarioOn(t *testing.T) {
	legacyDatasets := []string{
		`{"settings":{"appearance":"auto","numberFormat":"indian"}}`,
		`{"settings":{"appearance":"auto","numberFormat":"indian","showZeroReturnScenario":false}}`,
	}
	want := []bool{true, false}
	for i, raw := range legacyDatasets {
		var data Dataset
		if err := json.Unmarshal([]byte(raw), &data); err != nil {
			t.Fatalf("unmarshal legacy dataset %d: %v", i, err)
		}
		if data.Settings.ShowZeroReturnScenario != want[i] {
			t.Fatalf("dataset %d: expected showZeroReturnScenario=%t, got %t", i, want[i], data.Settings.ShowZeroReturnScenario)
		}
	}
}

func TestEnsureFileSeedsDataset(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")

	if err := EnsureFile(path); err != nil {
		t.Fatalf("ensure file: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("expected file to exist: %v", err)
	}
}

func TestMigrateLegacyDatasetDropsSnapshotIncomeAndSIP(t *testing.T) {
	legacy := `{"entries":[{"id":"2025-01-31","date":"2025-01-31","income":{"in_hand":85000},"sip":{"mutual_funds":10000},"liquid":{"bank":1},"hard_assets":{},"market_assets":{},"expenses_note":""}],"meta":{"currency":"INR"},"preferences":{"version":1,"shortTermGoal":{"targetAmount":500000,"targetDate":"2025-12-31"},"notifications":{"dismissedGapMonth":"2025-02"}}}`
	var data Dataset
	if err := json.Unmarshal([]byte(legacy), &data); err != nil {
		t.Fatalf("unmarshal legacy dataset: %v", err)
	}
	if err := ValidateDataset(&data); err != nil {
		t.Fatalf("migrate legacy dataset: %v", err)
	}
	if data.SchemaVersion != 2 || len(data.IncomeHistory) != 0 || len(data.ExpenseHistory) != 0 || len(data.Goals) != 1 {
		t.Fatalf("unexpected migrated schema: version=%d incomes=%d expenses=%d goals=%d", data.SchemaVersion, len(data.IncomeHistory), len(data.ExpenseHistory), len(data.Goals))
	}
	if !data.Settings.ShowZeroReturnScenario {
		t.Fatal("expected legacy data to default the zero-return scenario to on")
	}
	encoded, err := json.Marshal(data)
	if err != nil {
		t.Fatalf("marshal migrated data: %v", err)
	}
	if strings.Contains(string(encoded), `"in_hand"`) || strings.Contains(string(encoded), `"sip"`) || strings.Contains(string(encoded), `"shortTermGoal"`) {
		t.Fatalf("legacy snapshot or preference fields remained in migrated JSON: %s", encoded)
	}
	if !strings.Contains(string(encoded), `"dismissedGapMonth":"2025-02"`) {
		t.Fatalf("notification state was not preserved: %s", encoded)
	}
}

func TestValidateDatasetAllowsSameMonthDifferentDays(t *testing.T) {
	data := NewSampleDataset()
	a := data.Entries[0]
	b := data.Entries[0]
	a.ID = "2025-03-10"
	a.Date = "2025-03-10"
	b.ID = "2025-03-20"
	b.Date = "2025-03-20"
	data.Entries = []Entry{a, b}

	if err := ValidateDataset(&data); err != nil {
		t.Fatalf("expected valid dataset, got: %v", err)
	}
}

func TestValidateDatasetRejectsIDDateMismatch(t *testing.T) {
	data := NewSampleDataset()
	data.Entries[0].ID = "2025-01-30"
	data.Entries[0].Date = "2025-01-31"

	if err := ValidateDataset(&data); err == nil {
		t.Fatal("expected id/date mismatch validation error")
	}
}

func TestValidateDatasetRejectsInvalidDate(t *testing.T) {
	data := NewSampleDataset()
	data.Entries[0].Date = "2025-13-99"
	data.Entries[0].ID = "2025-13-99"

	if err := ValidateDataset(&data); err == nil {
		t.Fatal("expected invalid date validation error")
	}
}

func TestEquityProfileRoundTripAndValidation(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")
	data := NewSampleDataset()
	data.Entries[0].MarketAssets["rsu"] = MarketAsset{Invested: 300000, Current: 340000}
	data.Entries[0].MarketAssets["espp"] = MarketAsset{Invested: 120000, Current: 148000}
	data.EquityProfile = &EquityProfile{
		EmploymentType: "salaried",
		Companies: []CompanyRecord{
			{
				ID:               "co-current",
				Name:             "Acme Corp",
				StartDate:        "2024-04-01",
				AnnualBaseSalary: 3600000,
				AnnualBonus:      500000,
				HasRsu:           true,
				HasEspp:          true,
				Espp: &EsppPlan{
					Enabled:              true,
					PercentOfBase:        10,
					DiscountPercent:      15,
					OfferingPeriodMonths: 6,
					StartDate:            "2024-07-01",
				},
			},
			{
				ID:               "co-past",
				Name:             "Old Co",
				StartDate:        "2021-06-01",
				EndDate:          "2024-03-31",
				AnnualBaseSalary: 2000000,
				AnnualBonus:      200000,
			},
		},
		RsuGrants: []RsuGrant{
			{
				ID:           "grant-1",
				Label:        "Joining grant",
				Company:      "Acme Corp",
				GrantDate:    "2024-04-01",
				TotalValue:   1600000,
				CliffMonths:  12,
				CliffPercent: 25,
				VestCadence:  "monthly",
				TotalMonths:  48,
			},
		},
	}

	if err := SaveDataset(path, data); err != nil {
		t.Fatalf("save dataset: %v", err)
	}
	loaded, err := LoadDataset(path)
	if err != nil {
		t.Fatalf("load dataset: %v", err)
	}
	if loaded.EquityProfile == nil || loaded.EquityProfile.EmploymentType != "salaried" {
		t.Fatalf("unexpected equity profile: %+v", loaded.EquityProfile)
	}
	if len(loaded.EquityProfile.Companies) != 2 || loaded.EquityProfile.Companies[0].AnnualBonus != 500000 {
		t.Fatalf("unexpected companies: %+v", loaded.EquityProfile.Companies)
	}
	if loaded.EquityProfile.Companies[0].Espp == nil || loaded.EquityProfile.Companies[0].Espp.DiscountPercent != 15 {
		t.Fatalf("unexpected ESPP plan: %+v", loaded.EquityProfile.Companies[0].Espp)
	}
	if loaded.EquityProfile.Companies[1].EndDate != "2024-03-31" {
		t.Fatalf("unexpected past company end date: %+v", loaded.EquityProfile.Companies[1])
	}
	if len(loaded.EquityProfile.RsuGrants) != 1 || loaded.EquityProfile.RsuGrants[0].VestCadence != "monthly" {
		t.Fatalf("unexpected RSU grants: %+v", loaded.EquityProfile.RsuGrants)
	}
	if loaded.Entries[0].MarketAssets["rsu"].Current != 340000 || loaded.Entries[0].MarketAssets["espp"].Current != 148000 {
		t.Fatalf("expected rsu/espp round-trip values, got %+v", loaded.Entries[0].MarketAssets)
	}

	cases := []struct {
		name   string
		mutate func(*EquityProfile)
	}{
		{"invalid employmentType", func(p *EquityProfile) { p.EmploymentType = "contractor" }},
		{"duplicate company id", func(p *EquityProfile) { p.Companies = append(p.Companies, p.Companies[0]) }},
		{"end date before start date", func(p *EquityProfile) { p.Companies[0].EndDate = "2023-01-01" }},
		{"negative salary", func(p *EquityProfile) { p.Companies[0].AnnualBaseSalary = -1 }},
		{"negative bonus", func(p *EquityProfile) { p.Companies[0].AnnualBonus = -1 }},
		{"percent of base > 100", func(p *EquityProfile) { p.Companies[0].Espp.PercentOfBase = 101 }},
		{"discount >= 100", func(p *EquityProfile) { p.Companies[0].Espp.DiscountPercent = 100 }},
		{"invalid espp startDate", func(p *EquityProfile) { p.Companies[0].Espp.StartDate = "2024-99-01" }},
		{"cliff > totalMonths", func(p *EquityProfile) { p.RsuGrants[0].CliffMonths = 60 }},
		{"cliffPercent > 100", func(p *EquityProfile) { p.RsuGrants[0].CliffPercent = 120 }},
		{"invalid cadence", func(p *EquityProfile) { p.RsuGrants[0].VestCadence = "weekly" }},
		{"duplicate grant id", func(p *EquityProfile) { p.RsuGrants = append(p.RsuGrants, p.RsuGrants[0]) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bad := NewSampleDataset()
			bad.EquityProfile = &EquityProfile{
				EmploymentType: "salaried",
				Companies: []CompanyRecord{{
					ID: "c1", Name: "Acme", StartDate: "2024-01-01",
					AnnualBaseSalary: 1000000, AnnualBonus: 100000, HasEspp: true,
					Espp: &EsppPlan{Enabled: true, PercentOfBase: 10, DiscountPercent: 15, OfferingPeriodMonths: 6},
				}},
				RsuGrants: []RsuGrant{{
					ID: "g1", Label: "Grant", GrantDate: "2025-01-01",
					TotalValue: 100000, CliffMonths: 12, CliffPercent: 25, VestCadence: "annual", TotalMonths: 48,
				}},
			}
			tc.mutate(bad.EquityProfile)
			if err := ValidateDataset(&bad); err == nil {
				t.Fatalf("expected validation error for %s", tc.name)
			}
		})
	}
}
