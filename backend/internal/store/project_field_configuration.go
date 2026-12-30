package store

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"reflect"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

var ErrVersionConflict = errors.New("version conflict")

type ProjectFieldVersionConflict struct {
	Current domain.ProjectFieldConfiguration
}

func (ProjectFieldVersionConflict) Error() string {
	return ErrVersionConflict.Error()
}

func (ProjectFieldVersionConflict) Unwrap() error {
	return ErrVersionConflict
}

type UpdateProjectFieldConfigurationInput struct {
	workflowUpdate  bool
	ExpectedVersion int64                       `json:"expected_version"`
	Options         []domain.ProjectFieldOption `json:"options"`
}

type ProjectFieldConfigurationStore interface {
	ListProjectFieldConfigurations(projectID int64, actor domain.User) ([]domain.ProjectFieldConfiguration, error)
	UpdateProjectFieldConfiguration(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User) (domain.ProjectFieldConfiguration, error)
}

var projectFieldConfigurationDefaults = []domain.ProjectFieldConfiguration{
	newDefaultProjectFieldConfiguration("task", "status", "single-select", []domain.ProjectFieldOption{
		defaultProjectFieldOption("new", "新建", "gray", "todo"),
		defaultProjectFieldOption("in_progress", "处理中", "blue", "in_progress"),
		defaultProjectFieldOption("fixed", "已解决", "green", "in_progress"),
		defaultProjectFieldOption("verified", "已验收", "teal", "in_progress"),
		defaultProjectFieldOption("done", "已完成", "green", "done"),
		defaultProjectFieldOption("reopened", "重新激活", "purple", "in_progress"),
		defaultProjectFieldOption("rejected", "已驳回", "red", "in_progress"),
		defaultProjectFieldOption("deferred", "延期中", "yellow", "in_progress"),
	}),
	newDefaultProjectFieldConfiguration("task", "priority", "single-select", []domain.ProjectFieldOption{
		defaultProjectFieldOption("P0", "紧急", "red", ""),
		defaultProjectFieldOption("P1", "高", "orange", ""),
		defaultProjectFieldOption("P2", "中", "yellow", ""),
		defaultProjectFieldOption("P3", "低", "green", ""),
		defaultProjectFieldOption("P4", "最低", "green", ""),
	}),
	newDefaultProjectFieldConfiguration("bug", "type", "single-select", []domain.ProjectFieldOption{
		defaultProjectFieldOption("功能", "功能", "blue", ""),
		defaultProjectFieldOption("界面", "界面", "purple", ""),
		defaultProjectFieldOption("性能", "性能", "orange", ""),
		defaultProjectFieldOption("安全", "安全", "red", ""),
		defaultProjectFieldOption("兼容", "兼容", "teal", ""),
		defaultProjectFieldOption("协议", "协议", "indigo", ""),
		defaultProjectFieldOption("弱网", "弱网", "yellow", ""),
		defaultProjectFieldOption("接口", "接口", "indigo", ""),
		defaultProjectFieldOption("SDK", "SDK", "gray", ""),
	}),
	newDefaultProjectFieldConfiguration("bug", "severity", "single-select", []domain.ProjectFieldOption{
		defaultProjectFieldOption(domain.BugSeverityBlocker, "致命", "red", ""),
		defaultProjectFieldOption("critical", "严重", "red", ""),
		defaultProjectFieldOption("major", "一般", "orange", ""),
		defaultProjectFieldOption("minor", "轻微", "yellow", ""),
		defaultProjectFieldOption("suggestion", "建议", "blue", ""),
	}),
	newDefaultProjectFieldConfiguration("bug", "reproducible", "boolean", []domain.ProjectFieldOption{
		defaultProjectFieldOption("true", "是", "red", ""),
		defaultProjectFieldOption("false", "否", "green", ""),
	}),
	newDefaultProjectFieldConfiguration("bug", "priority", "single-select", []domain.ProjectFieldOption{
		defaultProjectFieldOption("P0", "紧急", "red", ""),
		defaultProjectFieldOption("P1", "高", "orange", ""),
		defaultProjectFieldOption("P2", "中", "yellow", ""),
		defaultProjectFieldOption("P3", "低", "green", ""),
	}),
	newDefaultProjectFieldConfiguration("bug", "platforms", "multi-select", []domain.ProjectFieldOption{
		defaultProjectFieldOption("iOS", "iOS", "indigo", ""),
		defaultProjectFieldOption("Android", "Android", "indigo", ""),
		defaultProjectFieldOption("PC", "PC", "indigo", ""),
	}),
	newDefaultProjectFieldConfiguration("bug", "status", "single-select", []domain.ProjectFieldOption{
		defaultProjectFieldOption("new", "新建", "gray", "todo"),
		defaultProjectFieldOption("assigned", "已指派", "blue", "in_progress"),
		defaultProjectFieldOption("in_progress", "进行中", "blue", "in_progress"),
		defaultProjectFieldOption("fixed", "已修复", "green", "in_progress"),
		defaultProjectFieldOption("ready_for_test", "待验证", "teal", "in_progress"),
		defaultProjectFieldOption("verified", "已验证", "green", "done"),
		defaultProjectFieldOption("closed", "已关闭", "gray", "done"),
		defaultProjectFieldOption("reopened", "重新激活", "purple", "in_progress"),
		defaultProjectFieldOption("rejected", "已驳回", "red", "in_progress"),
		defaultProjectFieldOption("deferred", "已延期", "orange", "in_progress"),
	}),
}

var projectFieldColors = map[string]struct{}{
	"red": {}, "orange": {}, "yellow": {}, "green": {}, "teal": {},
	"blue": {}, "indigo": {}, "purple": {}, "pink": {}, "gray": {},
	"lime": {}, "white": {},
}

var projectFieldStatusSemantics = map[string]struct{}{
	"todo": {}, "in_progress": {}, "done": {},
}

// Compare normalized options: omitted transitions have already inherited the
// saved rule, so ordinary status label/color edits do not require this right.
func changesWorkflowTransitions(current domain.ProjectFieldConfiguration, options []domain.ProjectFieldOption) bool {
	if current.FieldKey != "status" {
		return false
	}
	previous := map[string]*[]string{}
	for _, option := range current.Options {
		previous[option.ID] = option.AllowedTransitions
	}
	for _, option := range options {
		if !reflect.DeepEqual(previous[option.ID], option.AllowedTransitions) {
			return true
		}
	}
	return false
}

func ProjectFieldConfigurationKey(target, fieldKey string) string {
	return target + "/" + fieldKey
}

func DefaultProjectFieldConfigurations(projectID int64) []domain.ProjectFieldConfiguration {
	configurations := make([]domain.ProjectFieldConfiguration, len(projectFieldConfigurationDefaults))
	for index, configuration := range projectFieldConfigurationDefaults {
		configurations[index] = cloneProjectFieldConfiguration(configuration)
		configurations[index].ProjectID = projectID
	}
	return configurations
}

// ResolveProjectFieldOption resolves an option by its stable ID. Labels and
// colours are presentation metadata and deliberately play no part in storage
// validation.
func ResolveProjectFieldOption(configurations []domain.ProjectFieldConfiguration, target, fieldKey, optionID string, allowInactive bool) (domain.ProjectFieldOption, bool) {
	for _, configuration := range configurations {
		if configuration.Target != target || configuration.FieldKey != fieldKey {
			continue
		}
		for _, option := range configuration.Options {
			if option.ID == optionID && (option.Active || allowInactive) {
				return option, true
			}
		}
		return domain.ProjectFieldOption{}, false
	}
	return domain.ProjectFieldOption{}, false
}

func ValidateProjectFieldValue(configurations []domain.ProjectFieldConfiguration, target, fieldKey, optionID string) error {
	if _, ok := ResolveProjectFieldOption(configurations, target, fieldKey, optionID, false); !ok {
		return ErrInvalidState
	}
	return nil
}

func ProjectFieldStatusSemantic(configurations []domain.ProjectFieldConfiguration, target, status string) string {
	option, ok := ResolveProjectFieldOption(configurations, target, "status", status, true)
	if !ok {
		return ""
	}
	return option.Semantic
}

func validateConfiguredFieldValueChange(configurations []domain.ProjectFieldConfiguration, target, fieldKey, current, candidate string) error {
	if current == candidate {
		if _, ok := ResolveProjectFieldOption(configurations, target, fieldKey, candidate, true); ok {
			return nil
		}
		return ErrInvalidState
	}
	return ValidateProjectFieldValue(configurations, target, fieldKey, candidate)
}

func validateConfiguredWorkflow(configurations []domain.ProjectFieldConfiguration, target, current, candidate string) error {
	if _, ok := ResolveProjectFieldOption(configurations, target, "status", candidate, current == candidate); !ok {
		return ErrInvalidState
	}
	if current == candidate {
		return nil
	}
	from, ok := ResolveProjectFieldOption(configurations, target, "status", current, true)
	if !ok {
		return ErrInvalidState
	}
	if from.AllowedTransitions == nil {
		return nil
	}
	for _, next := range *from.AllowedTransitions {
		if next == candidate {
			return nil
		}
	}
	return ErrStateTransition
}
func validateConfiguredTaskStatusChange(configurations []domain.ProjectFieldConfiguration, current, candidate string) error {
	return validateConfiguredWorkflow(configurations, "task", current, candidate)
}
func validateConfiguredBugStatusChange(configurations []domain.ProjectFieldConfiguration, current, candidate string) error {
	return validateConfiguredWorkflow(configurations, "bug", current, candidate)
}

func NormalizeProjectFieldConfigurationUpdate(target, fieldKey string, input UpdateProjectFieldConfigurationInput) (UpdateProjectFieldConfigurationInput, error) {
	canonical, ok := defaultProjectFieldConfiguration(target, fieldKey)
	if !ok {
		return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
	}
	return NormalizeProjectFieldConfigurationUpdateAgainst(canonical, input)
}

func NormalizeProjectFieldConfigurationUpdateAgainst(current domain.ProjectFieldConfiguration, input UpdateProjectFieldConfigurationInput) (UpdateProjectFieldConfigurationInput, error) {
	defaults, ok := defaultProjectFieldConfiguration(current.Target, current.FieldKey)
	if !ok || current.FieldType != defaults.FieldType || len(current.Options) < 1 || len(current.Options) > 100 {
		return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
	}

	protected := make(map[string]domain.ProjectFieldOption, len(defaults.Options))
	for _, option := range defaults.Options {
		protected[option.ID] = option
	}
	allowed := make(map[string]domain.ProjectFieldOption, len(current.Options))
	reserved := make(map[string]struct{}, len(current.Options)+len(input.Options))
	for _, option := range current.Options {
		if option.ID == "" {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
		if _, exists := allowed[option.ID]; exists {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
		builtIn, isBuiltIn := protected[option.ID]
		if isBuiltIn {
			if !option.BuiltIn || (current.FieldKey == "status" && option.Semantic != builtIn.Semantic) {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
		} else if option.BuiltIn || (current.Target == "bug" && current.FieldKey == "reproducible") {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
		if current.FieldKey == "status" {
			if _, valid := projectFieldStatusSemantics[option.Semantic]; !valid {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
		}
		allowed[option.ID] = option
		reserved[option.ID] = struct{}{}
	}
	for id := range protected {
		if _, exists := allowed[id]; !exists {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
	}

	return normalizeProjectFieldConfigurationUpdate(current.Target, current.FieldKey, input, allowed, protected, reserved)
}

func normalizeProjectFieldConfigurationUpdate(target, fieldKey string, input UpdateProjectFieldConfigurationInput, allowed map[string]domain.ProjectFieldOption, protected map[string]domain.ProjectFieldOption, reserved map[string]struct{}) (UpdateProjectFieldConfigurationInput, error) {
	if len(input.Options) < 1 || len(input.Options) > 100 {
		return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
	}
	seenIDs := make(map[string]struct{}, len(input.Options))
	seenLabels := make([]string, 0, len(input.Options))
	options := make([]domain.ProjectFieldOption, len(input.Options))
	active := false
	activeSemantics := make(map[string]bool, len(projectFieldStatusSemantics))

	for index, source := range input.Options {
		option := source
		newOption := option.ID == ""
		option.Label = strings.TrimSpace(option.Label)
		if option.Label == "" || utf8.RuneCountInString(option.Label) > 128 {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
		for _, label := range seenLabels {
			if strings.EqualFold(label, option.Label) {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
		}
		seenLabels = append(seenLabels, option.Label)
		if _, ok := projectFieldColors[option.Color]; !ok {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}

		if option.ID == "" {
			if target == "bug" && fieldKey == "reproducible" {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
			var err error
			option.ID, err = newProjectFieldOptionID(reserved)
			if err != nil {
				return UpdateProjectFieldConfigurationInput{}, err
			}
			reserved[option.ID] = struct{}{}
			option.BuiltIn = false
		} else {
			canonical, exists := allowed[option.ID]
			if !exists {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
			if option.AllowedTransitions == nil {
				option.AllowedTransitions = canonical.AllowedTransitions
			}
			builtIn, isBuiltIn := protected[option.ID]
			option.BuiltIn = isBuiltIn
			if fieldKey == "status" && isBuiltIn && option.Semantic != builtIn.Semantic {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
			if fieldKey == "status" && !isBuiltIn {
				if option.Semantic == "" {
					option.Semantic = canonical.Semantic
				} else if option.Semantic != canonical.Semantic {
					return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
				}
			}
		}
		if _, exists := seenIDs[option.ID]; exists {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
		seenIDs[option.ID] = struct{}{}

		if fieldKey == "status" {
			if newOption {
				if option.Semantic == "" {
					option.Semantic = "in_progress"
				}
				if option.Semantic != "in_progress" {
					return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
				}
			}
			if _, ok := projectFieldStatusSemantics[option.Semantic]; !ok {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
			if option.Active {
				activeSemantics[option.Semantic] = true
			}
		} else {
			option.Semantic = ""
		}
		option.Position = index
		active = active || option.Active
		options[index] = option
	}

	if !active || len(seenIDs) < len(protected) {
		return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
	}
	for id := range protected {
		if _, exists := seenIDs[id]; !exists {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
	}
	if fieldKey == "status" {
		for semantic := range projectFieldStatusSemantics {
			if !activeSemantics[semantic] {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
		}
	}

	for _, option := range options {
		if option.AllowedTransitions == nil {
			continue
		}
		if fieldKey != "status" {
			return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
		}
		for _, id := range *option.AllowedTransitions {
			if _, ok := seenIDs[id]; !ok {
				return UpdateProjectFieldConfigurationInput{}, ErrInvalidState
			}
		}
	}
	return UpdateProjectFieldConfigurationInput{ExpectedVersion: input.ExpectedVersion, Options: options}, nil
}

func newDefaultProjectFieldConfiguration(target, fieldKey, fieldType string, options []domain.ProjectFieldOption) domain.ProjectFieldConfiguration {
	for index := range options {
		options[index].Position = index
	}
	return domain.ProjectFieldConfiguration{Target: target, FieldKey: fieldKey, FieldType: fieldType, Version: 1, Options: options}
}

func defaultProjectFieldOption(id, label, color, semantic string) domain.ProjectFieldOption {
	return domain.ProjectFieldOption{ID: id, Label: label, Color: color, Active: true, Semantic: semantic, BuiltIn: true}
}

func defaultProjectFieldConfiguration(target, fieldKey string) (domain.ProjectFieldConfiguration, bool) {
	key := ProjectFieldConfigurationKey(target, fieldKey)
	for _, configuration := range projectFieldConfigurationDefaults {
		if ProjectFieldConfigurationKey(configuration.Target, configuration.FieldKey) == key {
			return configuration, true
		}
	}
	return domain.ProjectFieldConfiguration{}, false
}

func cloneProjectFieldConfiguration(configuration domain.ProjectFieldConfiguration) domain.ProjectFieldConfiguration {
	clone := configuration
	clone.Options = append([]domain.ProjectFieldOption(nil), configuration.Options...)
	for index, option := range clone.Options {
		if option.AllowedTransitions != nil {
			values := append([]string{}, (*option.AllowedTransitions)...)
			clone.Options[index].AllowedTransitions = &values
		}
	}
	return clone
}

// Saved option lists replace the defaults. Apply the rename only to a private
// copy or a freshly decoded row, and never shadow another option's label.
func upgradeBugSeverityLabel(config *domain.ProjectFieldConfiguration) {
	if config.Target != "bug" || config.FieldKey != "severity" {
		return
	}
	legacy := -1
	for i, option := range config.Options {
		if option.Label == "致命" {
			return
		}
		if option.BuiltIn && option.ID == domain.BugSeverityBlocker && option.Label == "阻塞" {
			legacy = i
		}
	}
	if legacy >= 0 {
		config.Options[legacy].Label = "致命"
	}
}

func newProjectFieldOptionID(existing map[string]struct{}) (string, error) {
	for {
		bytes := make([]byte, 16)
		if _, err := rand.Read(bytes); err != nil {
			return "", err
		}
		id := "custom-" + hex.EncodeToString(bytes)
		if _, exists := existing[id]; !exists {
			return id, nil
		}
	}
}
