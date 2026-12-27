package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"financial-dashboard/store"
)

type options struct {
	file              string
	dryRun            bool
	backup            bool
	employmentType    string
	seedEquityProfile bool
}

type report struct {
	fromVersion         int
	toVersion           int
	snapshots           int
	zeroInvestmentsDrop int
	equityProfileSeeded bool
	changed             bool
	backupPath          string
}

func main() {
	opts := options{}
	flag.StringVar(&opts.file, "file", "", "Path to the FinDash data JSON file to migrate to Schema v3")
	flag.BoolVar(&opts.dryRun, "dry-run", false, "Validate and report changes without modifying the file")
	flag.BoolVar(&opts.backup, "backup", true, "Write a <file>.bak copy before replacing the file")
	flag.StringVar(&opts.employmentType, "employment-type", "salaried", "Default career status when missing (salaried or self)")
	flag.BoolVar(&opts.seedEquityProfile, "seed-equity-profile", false, "Seed example company, ESPP plan, and RSU grant when career roles are empty (for demo files like data.example.json)")
	flag.Parse()

	if opts.file == "" {
		fmt.Fprintln(os.Stderr, "error: -file is required")
		flag.Usage()
		os.Exit(2)
	}

	res, err := runMigration(opts)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}

	mode := "Migrated"
	if opts.dryRun {
		mode = "Dry run"
	} else if !res.changed {
		mode = "No changes needed"
	}
	fmt.Printf("%s: %s (v%d -> v%d)\n", mode, opts.file, res.fromVersion, res.toVersion)
	fmt.Printf("  snapshots: %d\n", res.snapshots)
	fmt.Printf("  zero investment rows omitted: %d\n", res.zeroInvestmentsDrop)
	fmt.Printf("  sample career profile seeded: %t\n", res.equityProfileSeeded)
	if res.backupPath != "" {
		fmt.Printf("  backup written: %s\n", res.backupPath)
	}
}

func runMigration(opts options) (report, error) {
	if opts.employmentType != "salaried" && opts.employmentType != "self" {
		return report{}, errors.New("employment-type must be 'salaried' or 'self'")
	}

	raw, err := os.ReadFile(opts.file)
	if err != nil {
		return report{}, fmt.Errorf("read %s: %w", opts.file, err)
	}

	var versionProbe struct {
		SchemaVersion int `json:"schemaVersion"`
	}
	_ = json.Unmarshal(raw, &versionProbe)
	fromVersion := versionProbe.SchemaVersion
	if fromVersion == 0 {
		fromVersion = 1
	}

	data, err := store.DecodeDatasetJSON(raw)
	if err != nil {
		return report{}, fmt.Errorf("decode %s: %w", opts.file, err)
	}

	// Preserve existing metadata timestamps — this is a structural migration, not a user edit.
	origCreated := data.Meta.Created
	origLastUpdated := data.Meta.LastUpdated

	var res report
	res.fromVersion = fromVersion
	res.toVersion = store.V3SchemaVersion
	res.snapshots = len(data.Entries)

	for _, entry := range data.Entries {
		for _, value := range entry.MarketAssets {
			if value.Invested == 0 && value.Current == 0 {
				res.zeroInvestmentsDrop++
			}
		}
	}

	if data.EquityProfile == nil {
		if opts.seedEquityProfile {
			data.EquityProfile = sampleEquityProfile(opts.employmentType)
			res.equityProfileSeeded = true
		} else {
			data.EquityProfile = &store.EquityProfile{EmploymentType: opts.employmentType}
		}
	} else if data.EquityProfile.EmploymentType == "" {
		data.EquityProfile.EmploymentType = opts.employmentType
	}

	if err := store.ValidateDataset(&data); err != nil {
		return report{}, fmt.Errorf("validate migrated dataset: %w", err)
	}
	data.Meta.Created = origCreated
	data.Meta.LastUpdated = origLastUpdated

	v3 := store.ToV3(data)
	out, err := json.MarshalIndent(v3, "", "  ")
	if err != nil {
		return report{}, fmt.Errorf("marshal v3 dataset: %w", err)
	}
	out = append(out, '\n')

	res.changed = !bytes.Equal(raw, out)
	if opts.dryRun || !res.changed {
		return res, nil
	}

	if opts.backup {
		backupPath := opts.file + ".bak"
		if err := os.WriteFile(backupPath, raw, 0o600); err != nil {
			return report{}, fmt.Errorf("write backup %s: %w", backupPath, err)
		}
		res.backupPath = backupPath
	}

	if err := atomicWrite(opts.file, out); err != nil {
		return report{}, err
	}
	return res, nil
}

func atomicWrite(path string, content []byte) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, "migrate-*.json")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpName) }

	if _, err := tmp.Write(content); err != nil {
		_ = tmp.Close()
		cleanup()
		return fmt.Errorf("write temp file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return fmt.Errorf("close temp file: %w", err)
	}
	if err := os.Rename(tmpName, path); err != nil {
		cleanup()
		return fmt.Errorf("replace %s: %w", path, err)
	}
	return nil
}

func sampleEquityProfile(employmentType string) *store.EquityProfile {
	return &store.EquityProfile{
		EmploymentType: employmentType,
		Companies: []store.CompanyRecord{
			{
				ID:               "company-current-example",
				Name:             "Acme Corp",
				StartDate:        "2024-04-01",
				AnnualBaseSalary: 1800000,
				AnnualBonus:      250000,
				HasRsu:           true,
				HasEspp:          true,
				Espp: &store.EsppPlan{
					Enabled:              true,
					PercentOfBase:        10,
					DiscountPercent:      15,
					OfferingPeriodMonths: 6,
					StartDate:            "2024-07-01",
				},
			},
			{
				ID:               "company-past-example",
				Name:             "Previous Tech",
				StartDate:        "2021-06-01",
				EndDate:          "2024-03-31",
				AnnualBaseSalary: 1200000,
				AnnualBonus:      100000,
			},
		},
		RsuGrants: []store.RsuGrant{
			{
				ID:           "grant-joining-example",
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
}
