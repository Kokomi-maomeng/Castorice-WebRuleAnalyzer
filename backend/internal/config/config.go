package config

import (
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/exporter"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/scanner"
)

func Validate(s model.Settings) error {
	switch s.Language {
	case "system", "zh-CN", "en":
	default:
		return &Error{"未知界面语言"}
	}
	if err := scanner.ValidateOptions(s.Scan); err != nil {
		return err
	}
	if err := ValidateTheme(s.Theme); err != nil {
		return err
	}
	switch s.ThemeColor {
	case "violet", "blue", "green", "rose", "amber", "teal", "cyan", "indigo", "coral", "slate":
	default:
		return &Error{"未知主题色彩"}
	}
	if s.LogLevel != "DEBUG" && s.LogLevel != "INFO" && s.LogLevel != "WARN" && s.LogLevel != "ERROR" {
		return &Error{"未知日志级别"}
	}
	if s.ExportFormat != "clash" && s.ExportFormat != "provider" && s.ExportFormat != "singbox" {
		return &Error{"未知导出格式"}
	}
	if s.TaskEventLimit < 0 || s.TaskEventLimit > 100000 {
		return &Error{"每个新任务的日志保留量须为 0–100000 条，0 表示全部保留"}
	}
	return exporter.ValidatePolicy(s.Policy)
}

func ValidateTheme(theme string) error {
	if theme != "light" && theme != "dark" && theme != "system" {
		return &Error{"未知主题"}
	}
	return nil
}

type Error struct{ Message string }

func (e *Error) Error() string { return e.Message }
