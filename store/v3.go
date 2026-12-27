package store

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

const V3SchemaVersion = 3

type DatasetV3 struct {
	SchemaVersion int           `json:"schemaVersion"`
	Meta          Meta          `json:"meta"`
	Snapshots     []SnapshotV3  `json:"snapshots"`
	Career        CareerV3      `json:"career"`
	Plan          PlanV3        `json:"plan"`
	Preferences   PreferencesV3 `json:"preferences"`
}

type SnapshotV3 struct {
	Date        string                 `json:"date"`
	Cash        LiquidAssets           `json:"cash"`
	Fixed       HardAssets             `json:"fixed"`
	Investments map[string]MarketAsset `json:"investments"`
	OneOffs     []OneOff               `json:"oneOffs,omitempty"`
	Note        string                 `json:"note,omitempty"`
}

type CareerV3 struct {
	Status string   `json:"status"` // "salaried" | "self"
	Roles  []RoleV3 `json:"roles"`
}

type RoleV3 struct {
	ID           string              `json:"id"`
	Name         string              `json:"name"`
	Kind         string              `json:"kind"` // "company" | "self"
	StartDate    string              `json:"startDate"`
	EndDate      string              `json:"endDate,omitempty"`
	Compensation []CompensationEntry `json:"compensation,omitempty"`
	Espp         *EsppPlanV3         `json:"espp,omitempty"`
	RsuGrants    []RsuGrantV3        `json:"rsuGrants,omitempty"`
}

type CompensationEntry struct {
	From            string  `json:"from"`
	AnnualBase      float64 `json:"annualBase,omitempty"`
	AnnualBonus     float64 `json:"annualBonus,omitempty"`
	MonthlyTakeHome float64 `json:"monthlyTakeHome,omitempty"`
	Note            string  `json:"note,omitempty"`
}

type EsppPlanV3 struct {
	Enabled         bool    `json:"enabled"`
	PercentOfBase   float64 `json:"percentOfBase"`
	DiscountPercent float64 `json:"discountPercent"`
	OfferingMonths  int     `json:"offeringMonths"`
	StartDate       string  `json:"startDate,omitempty"`
}

type RsuGrantV3 struct {
	ID           string  `json:"id"`
	Label        string  `json:"label"`
	GrantDate    string  `json:"grantDate"`
	TotalValue   float64 `json:"totalValue"`
	CliffMonths  int     `json:"cliffMonths"`
	CliffPercent float64 `json:"cliffPercent"`
	VestCadence  string  `json:"vestCadence"`
	TotalMonths  int     `json:"totalMonths"`
}

type PlanV3 struct {
	MonthlyExpenses        []ExpenseEntryV3 `json:"monthlyExpenses"`
	EmergencyFundMonths    int              `json:"emergencyFundMonths"`
	ExpectedMarketReturn   *float64         `json:"expectedMarketReturn"`
	ShowZeroReturnScenario bool             `json:"showZeroReturnScenario"`
	IncludeUpcomingEquity  bool             `json:"includeUpcomingEquity,omitempty"`
	RsuTaxPercent          *float64         `json:"rsuTaxPercent,omitempty"`
	EsppTaxPercent         *float64         `json:"esppTaxPercent,omitempty"`
	RsuAnnualReturn        *float64         `json:"rsuAnnualReturn,omitempty"`
	EsppAnnualReturn       *float64         `json:"esppAnnualReturn,omitempty"`
	Goals                  []Goal           `json:"goals"`
}

type ExpenseEntryV3 struct {
	From   string  `json:"from"`
	Amount float64 `json:"amount"`
}

type PreferencesV3 struct {
	ProfileName          string          `json:"profileName"`
	Appearance           string          `json:"appearance"`
	NumberFormat         string          `json:"numberFormat"`
	DefaultLandingPage   string          `json:"defaultLandingPage"`
	HideAmountsByDefault bool            `json:"hideAmountsByDefault"`
	AutoHideOnBlur       bool            `json:"autoHideOnBlur"`
	ReminderDayOfMonth   int             `json:"reminderDayOfMonth"`
	Notifications        json.RawMessage `json:"notifications,omitempty"`
}

// IsV3JSON returns true when raw JSON uses the Schema v3 shape.
func IsV3JSON(raw []byte) bool {
	var probe struct {
		SchemaVersion int             `json:"schemaVersion"`
		Snapshots     json.RawMessage `json:"snapshots"`
	}
	if err := json.Unmarshal(raw, &probe); err != nil {
		return false
	}
	return probe.SchemaVersion >= V3SchemaVersion || len(probe.Snapshots) > 0
}

// DecodeDatasetJSON decodes either Schema v3 or legacy v1/v2 JSON into the
// internal runtime Dataset, migrating and validating it.
func DecodeDatasetJSON(raw []byte) (Dataset, error) {
	if IsV3JSON(raw) {
		var v3 DatasetV3
		// Default ShowZeroReturnScenario to true if omitted in hand-edited JSON.
		v3.Plan.ShowZeroReturnScenario = true
		if err := json.Unmarshal(raw, &v3); err != nil {
			return Dataset{}, err
		}
		if v3.SchemaVersion > V3SchemaVersion {
			return Dataset{}, fmt.Errorf("%w: schema version %d is newer than this app supports", ErrInvalidDataset, v3.SchemaVersion)
		}
		data := FromV3(v3)
		if err := ValidateDataset(&data); err != nil {
			return Dataset{}, err
		}
		sortEntries(data.Entries)
		return data, nil
	}

	var data Dataset
	if err := json.Unmarshal(raw, &data); err != nil {
		return Dataset{}, err
	}
	if err := MigrateDataset(&data); err != nil {
		return Dataset{}, err
	}
	if err := ValidateDataset(&data); err != nil {
		return Dataset{}, err
	}
	sortEntries(data.Entries)
	return data, nil
}

// ToV3 converts the internal runtime Dataset to clean, sparse Schema v3.
func ToV3(data Dataset) DatasetV3 {
	snapshots := make([]SnapshotV3, 0, len(data.Entries))
	for _, entry := range data.Entries {
		inv := map[string]MarketAsset{}
		for key, value := range entry.MarketAssets {
			if value.Invested == 0 && value.Current == 0 {
				continue
			}
			inv[key] = value
		}
		var oneOffs []OneOff
		if len(entry.OneOffs) > 0 {
			oneOffs = append([]OneOff(nil), entry.OneOffs...)
		}
		snapshots = append(snapshots, SnapshotV3{
			Date:        entry.Date,
			Cash:        entry.Liquid,
			Fixed:       entry.HardAssets,
			Investments: inv,
			OneOffs:     oneOffs,
			Note:        entry.ExpensesNote,
		})
	}
	sort.Slice(snapshots, func(i, j int) bool { return snapshots[i].Date < snapshots[j].Date })

	status := "salaried"
	var companies []CompanyRecord
	var grants []RsuGrant
	if data.EquityProfile != nil {
		if data.EquityProfile.EmploymentType == "self" {
			status = "self"
		}
		companies = data.EquityProfile.Companies
		grants = data.EquityProfile.RsuGrants
	}

	roles := make([]RoleV3, 0, len(companies))
	roleByLowerName := map[string]int{}
	for _, co := range companies {
		role := RoleV3{
			ID:        co.ID,
			Name:      co.Name,
			Kind:      "company",
			StartDate: co.StartDate,
			EndDate:   co.EndDate,
		}
		if co.AnnualBaseSalary > 0 || co.AnnualBonus > 0 {
			role.Compensation = append(role.Compensation, CompensationEntry{
				From:        co.StartDate,
				AnnualBase:  co.AnnualBaseSalary,
				AnnualBonus: co.AnnualBonus,
			})
		}
		if co.Espp != nil && (co.HasEspp || co.Espp.Enabled) {
			role.Espp = &EsppPlanV3{
				Enabled:         co.Espp.Enabled,
				PercentOfBase:   co.Espp.PercentOfBase,
				DiscountPercent: co.Espp.DiscountPercent,
				OfferingMonths:  co.Espp.OfferingPeriodMonths,
				StartDate:       co.Espp.StartDate,
			}
		}
		roleByLowerName[strings.ToLower(strings.TrimSpace(co.Name))] = len(roles)
		roles = append(roles, role)
	}

	// Attach RSU grants directly inside their matching role so no string join remains in v3.
	var orphanGrants []RsuGrantV3
	for _, g := range grants {
		gv3 := RsuGrantV3{
			ID:           g.ID,
			Label:        g.Label,
			GrantDate:    g.GrantDate,
			TotalValue:   g.TotalValue,
			CliffMonths:  g.CliffMonths,
			CliffPercent: g.CliffPercent,
			VestCadence:  g.VestCadence,
			TotalMonths:  g.TotalMonths,
		}
		if idx, ok := roleByLowerName[strings.ToLower(strings.TrimSpace(g.Company))]; ok {
			roles[idx].RsuGrants = append(roles[idx].RsuGrants, gv3)
			continue
		}
		if curIdx := findCurrentCompanyRole(roles); curIdx >= 0 {
			roles[curIdx].RsuGrants = append(roles[curIdx].RsuGrants, gv3)
			continue
		}
		orphanGrants = append(orphanGrants, gv3)
	}
	if len(orphanGrants) > 0 {
		earliest := orphanGrants[0].GrantDate
		for _, g := range orphanGrants[1:] {
			if g.GrantDate < earliest {
				earliest = g.GrantDate
			}
		}
		roles = append(roles, RoleV3{
			ID:        "role-rsu-grants",
			Name:      "Equity grants",
			Kind:      "company",
			StartDate: earliest,
			RsuGrants: orphanGrants,
		})
	}

	// Attach effective-dated monthly take-home income into the covering role's compensation[].
	var unmatchedIncome []CompensationEntry
	for _, inc := range data.IncomeHistory {
		if idx := findCoveringRole(roles, inc.From); idx >= 0 {
			appendOrMergeComp(&roles[idx].Compensation, inc.From, inc.MonthlyAmount)
		} else {
			unmatchedIncome = append(unmatchedIncome, CompensationEntry{
				From:            inc.From,
				MonthlyTakeHome: inc.MonthlyAmount,
			})
		}
	}
	if len(unmatchedIncome) > 0 {
		sort.Slice(unmatchedIncome, func(i, j int) bool { return unmatchedIncome[i].From < unmatchedIncome[j].From })
		roleName := "Other income"
		if status == "self" {
			roleName = "Self-employment"
		}
		roles = append(roles, RoleV3{
			ID:           "role-income-history",
			Name:         roleName,
			Kind:         "self",
			StartDate:    unmatchedIncome[0].From,
			Compensation: unmatchedIncome,
		})
	}

	for i := range roles {
		sort.Slice(roles[i].Compensation, func(a, b int) bool {
			return roles[i].Compensation[a].From < roles[i].Compensation[b].From
		})
	}

	expenses := make([]ExpenseEntryV3, 0, len(data.ExpenseHistory))
	for _, exp := range data.ExpenseHistory {
		expenses = append(expenses, ExpenseEntryV3{From: exp.From, Amount: exp.MonthlyAmount})
	}
	sort.Slice(expenses, func(i, j int) bool { return expenses[i].From < expenses[j].From })

	goals := data.Goals
	if goals == nil {
		goals = []Goal{}
	}

	notifications := extractNotifications(data.Preferences)

	return DatasetV3{
		SchemaVersion: V3SchemaVersion,
		Meta:          data.Meta,
		Snapshots:     snapshots,
		Career: CareerV3{
			Status: status,
			Roles:  roles,
		},
		Plan: PlanV3{
			MonthlyExpenses:        expenses,
			EmergencyFundMonths:    data.Settings.EmergencyFundTargetMonths,
			ExpectedMarketReturn:   data.Settings.ExpectedMarketReturn,
			ShowZeroReturnScenario: data.Settings.ShowZeroReturnScenario,
			IncludeUpcomingEquity:  data.Settings.IncludeUpcomingEquity,
			RsuTaxPercent:          data.Settings.RsuTaxPercent,
			EsppTaxPercent:         data.Settings.EsppTaxPercent,
			RsuAnnualReturn:        data.Settings.RsuAnnualReturn,
			EsppAnnualReturn:       data.Settings.EsppAnnualReturn,
			Goals:                  goals,
		},
		Preferences: PreferencesV3{
			ProfileName:          data.Settings.ProfileName,
			Appearance:           data.Settings.Appearance,
			NumberFormat:         data.Settings.NumberFormat,
			DefaultLandingPage:   data.Settings.DefaultLandingPage,
			HideAmountsByDefault: data.Settings.HideAmountsByDefault,
			AutoHideOnBlur:       data.Settings.AutoHideOnBlur,
			ReminderDayOfMonth:   data.Settings.ReminderDayOfMonth,
			Notifications:        notifications,
		},
	}
}

// FromV3 converts Schema v3 back into the internal runtime Dataset used by calc and existing components.
func FromV3(v3 DatasetV3) Dataset {
	entries := make([]Entry, 0, len(v3.Snapshots))
	for _, snap := range v3.Snapshots {
		ma := map[string]MarketAsset{}
		for key, val := range snap.Investments {
			ma[key] = val
		}
		oneOffs := snap.OneOffs
		if oneOffs == nil {
			oneOffs = []OneOff{}
		}
		entries = append(entries, Entry{
			ID:           snap.Date,
			Date:         snap.Date,
			Liquid:       snap.Cash,
			HardAssets:   snap.Fixed,
			MarketAssets: ma,
			OneOffs:      oneOffs,
			ExpensesNote: snap.Note,
		})
	}

	status := v3.Career.Status
	if status == "" {
		status = "salaried"
	}
	var companies []CompanyRecord
	var grants []RsuGrant
	var incomeHistory []EffectiveDatedAmount

	for _, role := range v3.Career.Roles {
		var latestBase, latestBonus float64
		sortedComp := append([]CompensationEntry(nil), role.Compensation...)
		sort.Slice(sortedComp, func(i, j int) bool { return sortedComp[i].From < sortedComp[j].From })
		for _, c := range sortedComp {
			if c.AnnualBase > 0 {
				latestBase = c.AnnualBase
			}
			if c.AnnualBonus > 0 {
				latestBonus = c.AnnualBonus
			}
			if c.MonthlyTakeHome > 0 {
				incomeHistory = append(incomeHistory, EffectiveDatedAmount{
					From:          c.From,
					MonthlyAmount: c.MonthlyTakeHome,
				})
			}
		}

		if role.Kind != "self" {
			co := CompanyRecord{
				ID:               role.ID,
				Name:             role.Name,
				StartDate:        role.StartDate,
				EndDate:          role.EndDate,
				AnnualBaseSalary: latestBase,
				AnnualBonus:      latestBonus,
				HasRsu:           len(role.RsuGrants) > 0,
				HasEspp:          role.Espp != nil,
			}
			if role.Espp != nil {
				co.Espp = &EsppPlan{
					Enabled:              role.Espp.Enabled,
					PercentOfBase:        role.Espp.PercentOfBase,
					DiscountPercent:      role.Espp.DiscountPercent,
					OfferingPeriodMonths: role.Espp.OfferingMonths,
					StartDate:            role.Espp.StartDate,
				}
			}
			companies = append(companies, co)
		}

		for _, g := range role.RsuGrants {
			grants = append(grants, RsuGrant{
				ID:           g.ID,
				Label:        g.Label,
				Company:      role.Name,
				GrantDate:    g.GrantDate,
				TotalValue:   g.TotalValue,
				CliffMonths:  g.CliffMonths,
				CliffPercent: g.CliffPercent,
				VestCadence:  g.VestCadence,
				TotalMonths:  g.TotalMonths,
			})
		}
	}

	expenses := make([]EffectiveDatedAmount, 0, len(v3.Plan.MonthlyExpenses))
	for _, exp := range v3.Plan.MonthlyExpenses {
		expenses = append(expenses, EffectiveDatedAmount{From: exp.From, MonthlyAmount: exp.Amount})
	}
	if incomeHistory == nil {
		incomeHistory = []EffectiveDatedAmount{}
	}
	goals := v3.Plan.Goals
	if goals == nil {
		goals = []Goal{}
	}

	prefObj := map[string]any{"version": 2}
	if len(v3.Preferences.Notifications) > 0 && string(v3.Preferences.Notifications) != "null" {
		prefObj["notifications"] = v3.Preferences.Notifications
	} else {
		prefObj["notifications"] = map[string]any{}
	}
	rawPrefs, _ := json.Marshal(prefObj)

	var equityProfile *EquityProfile
	if status == "self" || len(companies) > 0 || len(grants) > 0 {
		equityProfile = &EquityProfile{
			EmploymentType: status,
			Companies:      companies,
			RsuGrants:      grants,
		}
	}

	settings := UserSettings{
		ProfileName:               v3.Preferences.ProfileName,
		Appearance:                v3.Preferences.Appearance,
		NumberFormat:              v3.Preferences.NumberFormat,
		DefaultLandingPage:        v3.Preferences.DefaultLandingPage,
		HideAmountsByDefault:      v3.Preferences.HideAmountsByDefault,
		AutoHideOnBlur:            v3.Preferences.AutoHideOnBlur,
		ReminderDayOfMonth:        v3.Preferences.ReminderDayOfMonth,
		ExpectedMarketReturn:      v3.Plan.ExpectedMarketReturn,
		ShowZeroReturnScenario:    v3.Plan.ShowZeroReturnScenario,
		EmergencyFundTargetMonths: v3.Plan.EmergencyFundMonths,
		IncludeUpcomingEquity:     v3.Plan.IncludeUpcomingEquity,
		RsuTaxPercent:             v3.Plan.RsuTaxPercent,
		EsppTaxPercent:            v3.Plan.EsppTaxPercent,
		RsuAnnualReturn:           v3.Plan.RsuAnnualReturn,
		EsppAnnualReturn:          v3.Plan.EsppAnnualReturn,
	}
	if settings.Appearance == "" {
		settings.Appearance = "auto"
	}
	if settings.NumberFormat == "" {
		settings.NumberFormat = "indian"
	}
	if settings.DefaultLandingPage == "" {
		settings.DefaultLandingPage = "dashboard"
	}
	if settings.ReminderDayOfMonth == 0 {
		settings.ReminderDayOfMonth = 1
	}
	if settings.EmergencyFundTargetMonths == 0 {
		settings.EmergencyFundTargetMonths = 6
	}

	return Dataset{
		SchemaVersion:  CurrentSchemaVersion,
		Entries:        entries,
		Meta:           v3.Meta,
		IncomeHistory:  incomeHistory,
		ExpenseHistory: expenses,
		Goals:          goals,
		Settings:       settings,
		EquityProfile:  equityProfile,
		Preferences:    rawPrefs,
	}
}

func findCurrentCompanyRole(roles []RoleV3) int {
	bestIdx := -1
	bestStart := ""
	for i, role := range roles {
		if role.Kind != "company" || role.EndDate != "" {
			continue
		}
		if bestIdx < 0 || role.StartDate > bestStart {
			bestIdx = i
			bestStart = role.StartDate
		}
	}
	return bestIdx
}

func findCoveringRole(roles []RoleV3, date string) int {
	bestIdx := -1
	bestStart := ""
	for i, role := range roles {
		if role.StartDate == "" || date < role.StartDate {
			continue
		}
		if role.EndDate != "" && date > role.EndDate {
			continue
		}
		if bestIdx < 0 || role.StartDate > bestStart {
			bestIdx = i
			bestStart = role.StartDate
		}
	}
	return bestIdx
}

func appendOrMergeComp(list *[]CompensationEntry, from string, monthlyTakeHome float64) {
	for i := range *list {
		if (*list)[i].From == from {
			(*list)[i].MonthlyTakeHome = monthlyTakeHome
			return
		}
	}
	*list = append(*list, CompensationEntry{
		From:            from,
		MonthlyTakeHome: monthlyTakeHome,
	})
}

func extractNotifications(rawPrefs json.RawMessage) json.RawMessage {
	if len(rawPrefs) == 0 || string(rawPrefs) == "null" {
		return json.RawMessage(`{}`)
	}
	var wrapper struct {
		Notifications json.RawMessage `json:"notifications"`
	}
	if err := json.Unmarshal(rawPrefs, &wrapper); err != nil || len(wrapper.Notifications) == 0 || string(wrapper.Notifications) == "null" {
		return json.RawMessage(`{}`)
	}
	return wrapper.Notifications
}
