package store

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
)

func TestV3RoundTripPreservesDataAndOmitsZeroInvestments(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")

	data := NewSampleDataset()
	data.IncomeHistory = []EffectiveDatedAmount{
		{From: "2024-04-01", MonthlyAmount: 135000},
		{From: "2026-04-01", MonthlyAmount: 182000},
	}
	data.ExpenseHistory = []EffectiveDatedAmount{
		{From: "2025-01-01", MonthlyAmount: 45000},
	}
	data.EquityProfile = &EquityProfile{
		EmploymentType: "salaried",
		Companies: []CompanyRecord{
			{
				ID:               "co-acme",
				Name:             "Acme Corp",
				StartDate:        "2024-04-01",
				AnnualBaseSalary: 1800000,
				AnnualBonus:      250000,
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
		},
		RsuGrants: []RsuGrant{
			{
				ID:           "grant-1",
				Label:        "Joining grant",
				Company:      "Acme Corp",
				GrantDate:    "2024-04-01",
				TotalValue:   800000,
				CliffMonths:  12,
				CliffPercent: 25,
				VestCadence:  "monthly",
				TotalMonths:  48,
			},
		},
	}

	if err := SaveDataset(path, data); err != nil {
		t.Fatalf("save v3: %v", err)
	}

	v3 := ToV3(data)
	if v3.SchemaVersion != V3SchemaVersion {
		t.Fatalf("expected schemaVersion 3, got %d", v3.SchemaVersion)
	}
	for _, snap := range v3.Snapshots {
		if _, ok := snap.Investments["rsu"]; ok {
			t.Fatalf("expected zero rsu omitted from snapshot %s", snap.Date)
		}
		if _, ok := snap.Investments["espp"]; ok {
			t.Fatalf("expected zero espp omitted from snapshot %s", snap.Date)
		}
	}
	raw, err := json.Marshal(v3)
	if err != nil {
		t.Fatalf("marshal v3: %v", err)
	}
	if !strings.Contains(string(raw), `"schemaVersion":3`) || !strings.Contains(string(raw), `"snapshots":`) {
		t.Fatalf("unexpected v3 JSON shape: %s", raw)
	}

	loaded, err := LoadDataset(path)
	if err != nil {
		t.Fatalf("load v3: %v", err)
	}
	if len(loaded.Entries) != len(data.Entries) {
		t.Fatalf("expected %d entries, got %d", len(data.Entries), len(loaded.Entries))
	}
	if len(loaded.IncomeHistory) != 2 || loaded.IncomeHistory[1].MonthlyAmount != 182000 {
		t.Fatalf("incomeHistory mismatch: %+v", loaded.IncomeHistory)
	}
	if len(loaded.ExpenseHistory) != 1 || loaded.ExpenseHistory[0].MonthlyAmount != 45000 {
		t.Fatalf("expenseHistory mismatch: %+v", loaded.ExpenseHistory)
	}
	if loaded.EquityProfile == nil || len(loaded.EquityProfile.Companies) != 1 || len(loaded.EquityProfile.RsuGrants) != 1 {
		t.Fatalf("equityProfile mismatch: %+v", loaded.EquityProfile)
	}
	if loaded.EquityProfile.RsuGrants[0].Company != "Acme Corp" {
		t.Fatalf("expected grant company reconstructed from parent role, got %+v", loaded.EquityProfile.RsuGrants[0])
	}
}

func TestEquityProjectionSettingsRoundTripAndValidation(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")
	rsuTax := 31.2
	esppTax := 30.0
	rsuRet := 8.5
	esppRet := 6.0
	data := NewSampleDataset()
	data.Settings.IncludeUpcomingEquity = true
	data.Settings.RsuTaxPercent = &rsuTax
	data.Settings.EsppTaxPercent = &esppTax
	data.Settings.RsuAnnualReturn = &rsuRet
	data.Settings.EsppAnnualReturn = &esppRet

	if err := SaveDataset(path, data); err != nil {
		t.Fatalf("save: %v", err)
	}
	loaded, err := LoadDataset(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if !loaded.Settings.IncludeUpcomingEquity {
		t.Fatal("expected IncludeUpcomingEquity to remain true")
	}
	if loaded.Settings.RsuTaxPercent == nil || *loaded.Settings.RsuTaxPercent != 31.2 {
		t.Fatalf("unexpected RsuTaxPercent: %v", loaded.Settings.RsuTaxPercent)
	}
	if loaded.Settings.EsppTaxPercent == nil || *loaded.Settings.EsppTaxPercent != 30.0 {
		t.Fatalf("unexpected EsppTaxPercent: %v", loaded.Settings.EsppTaxPercent)
	}
	if loaded.Settings.RsuAnnualReturn == nil || *loaded.Settings.RsuAnnualReturn != 8.5 {
		t.Fatalf("unexpected RsuAnnualReturn: %v", loaded.Settings.RsuAnnualReturn)
	}
	if loaded.Settings.EsppAnnualReturn == nil || *loaded.Settings.EsppAnnualReturn != 6.0 {
		t.Fatalf("unexpected EsppAnnualReturn: %v", loaded.Settings.EsppAnnualReturn)
	}

	invalidTax := 105.0
	bad := NewSampleDataset()
	bad.Settings.RsuTaxPercent = &invalidTax
	if err := ValidateDataset(&bad); err == nil {
		t.Fatal("expected validation error for RsuTaxPercent > 100")
	}

	invalidRet := -100.0
	bad2 := NewSampleDataset()
	bad2.Settings.EsppAnnualReturn = &invalidRet
	if err := ValidateDataset(&bad2); err == nil {
		t.Fatal("expected validation error for EsppAnnualReturn <= -100")
	}
}
