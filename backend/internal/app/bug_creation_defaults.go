package app

import (
	"slices"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) applyBugCreationFieldDefaults(input *store.CreateBugInput, actor domain.User, listName string, supplied workCreateFields) error {
	checkProjectOptions := !validBugFixedFields(input.Type, input.Platforms)
	if checkProjectOptions || !supplied.has("type") || !supplied.has("platforms") || !supplied.has("priority") || !supplied.has("severity") || !supplied.has("is_reproducible") {
		configs, err := app.store.ListProjectFieldConfigurations(input.ProjectID, actor)
		if err != nil {
			return err
		}
		if checkProjectOptions && !configuredBugFixedFieldsValid(configs, input.Type, input.Platforms, domain.Bug{}) {
			return errInvalidBugFixedFields
		}
		applyBugCreationOptions(input, configs, supplied)
	}
	if supplied.has("found_version_id") || input.FoundVersionID != 0 {
		return nil
	}
	versions := app.store.ListVersions(input.ProjectID)
	if len(versions) == 0 {
		return nil
	}
	// Like the web picker, honor the project's linked “版本” single-select
	// field when one exists. A selectable version needs a persisted ID.
	fields, err := app.store.ListTaskCustomFieldDefinitions(input.ProjectID, actor)
	if err != nil {
		return err
	}
	if listName == "" && input.BugListID > 0 {
		lists, err := app.store.ListBugLists(input.ProjectID, actor)
		if err != nil {
			return err
		}
		for _, list := range lists {
			if list.ID == input.BugListID {
				listName = list.Name
				break
			}
		}
	}
	input.FoundVersionID = defaultBugVersionID(versions, fields, listName)
	return nil
}

func configuredBugFixedFieldsValid(configs []domain.ProjectFieldConfiguration, kind string, platforms []string, current domain.Bug) bool {
	if kind = strings.TrimSpace(kind); kind != "" {
		if _, found := store.ResolveProjectFieldOption(configs, "bug", "type", kind, kind == current.Type); !found {
			return false
		}
	}
	for _, value := range platforms {
		platform := strings.TrimSpace(value)
		if _, found := store.ResolveProjectFieldOption(configs, "bug", "platforms", platform, slices.Contains(current.Platforms, platform)); !found {
			return false
		}
	}
	return true
}

func applyBugCreationOptions(input *store.CreateBugInput, configs []domain.ProjectFieldConfiguration, supplied workCreateFields) {
	for _, config := range configs {
		if config.Target != "bug" {
			continue
		}
		// Match stable IDs so changes to an option's display name do not
		// change its meaning. An inactive preferred option is never selected.
		switch config.FieldKey {
		case "type":
			if !supplied.has("type") && input.Type == "" {
				input.Type = bugCreationOption(config.Options, "功能")
			}
		case "priority":
			if !supplied.has("priority") && input.Priority == "" {
				input.Priority = bugCreationOption(config.Options, "P2")
			}
		case "severity":
			if !supplied.has("severity") && input.Severity == "" {
				input.Severity = bugCreationOption(config.Options, domain.BugSeverityMajor)
			}
		case "reproducible":
			if !supplied.has("is_reproducible") && !input.IsReproducible {
				input.IsReproducible = bugCreationOption(config.Options, "false") == "true"
			}
		case "platforms":
			if !supplied.has("platforms") && input.Platforms == nil {
				for _, option := range config.Options {
					if option.Active && (option.ID == "iOS" || option.ID == "Android" || option.ID == "PC") {
						input.Platforms = append(input.Platforms, option.ID)
					}
				}
			}
		}
	}
}

func bugCreationOption(options []domain.ProjectFieldOption, preferred string) string {
	var first string
	for _, option := range options {
		if !option.Active {
			continue
		}
		if option.ID == preferred {
			return preferred
		}
		if first == "" {
			first = option.ID
		}
	}
	return first
}

func defaultBugVersionID(versions []domain.ProjectVersion, fields []domain.TaskCustomFieldDefinition, listName string) int64 {
	var configured []string
	for _, field := range fields {
		if strings.TrimSpace(field.Title) == "版本" && field.FieldType == "single-select" {
			if configured == nil {
				configured = []string{}
			}
			configured = append(configured, field.Options...)
		}
	}
	normalize := func(name string) string {
		return strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(name), "版本"))
	}
	listName = normalize(listName)
	var bestID int64
	bestRank := -1
	for _, version := range versions {
		if version.ID <= 0 || version.Status == domain.ProjectStatusArchived || (configured != nil && !slices.Contains(configured, version.Name)) {
			continue
		}
		rank := 0
		if version.Status == domain.ProjectStatusActive || version.Status == "" {
			rank++
		}
		if listName != "" && strings.EqualFold(listName, normalize(version.Name)) {
			rank += 2
		}
		if rank > bestRank || (rank == bestRank && version.ID > bestID) {
			bestRank, bestID = rank, version.ID
		}
	}
	return bestID
}
