package model

import "time"

type ScanOptions struct {
	DNSMode           string `json:"dns_mode"`
	DNSProvider       string `json:"dns_provider,omitempty"`
	UpstreamProxy     string `json:"upstream_proxy,omitempty"`
	Mode              string `json:"mode"`
	MaxSeconds        int    `json:"max_seconds"`
	MaxDepth          int    `json:"max_depth"`
	MaxPages          int    `json:"max_pages"`
	NavigationSeconds int    `json:"navigation_seconds"`
	QuietMillis       int    `json:"quiet_millis"`
	IntervalMillis    int    `json:"interval_millis"`
	ObserveSeconds    int    `json:"observe_seconds"`
	Visible           bool   `json:"visible"`
	BrowserPath       string `json:"browser_path"`
}

func DefaultOptions() ScanOptions {
	return ScanOptions{DNSMode: "auto", Mode: "quick", MaxSeconds: 180, MaxDepth: 2, MaxPages: 20, NavigationSeconds: 30, QuietMillis: 1500, IntervalMillis: 500, ObserveSeconds: 10}
}

type Settings struct {
	RulePanelCollapsed bool        `json:"rule_panel_collapsed"`
	Language           string      `json:"language"`
	TaskEventLimit     int         `json:"task_event_limit"`
	Scan               ScanOptions `json:"scan"`
	Theme              string      `json:"theme"`
	ThemeColor         string      `json:"theme_color"`
	LogLevel           string      `json:"log_level"`
	ExportFormat       string      `json:"export_format"`
	Policy             string      `json:"policy"`
}

func DefaultSettings() Settings {
	return Settings{Scan: DefaultOptions(), Language: "system", Theme: "light", ThemeColor: "violet", LogLevel: "INFO", ExportFormat: "clash", Policy: "PROXY", TaskEventLimit: 2000}
}

type PageRecord struct {
	Favicon         int         `json:"favicon,omitempty"`
	FirstVisitedAt  time.Time   `json:"first_visited_at,omitzero"`
	FirstVisitRoute bool        `json:"first_visit_route,omitempty"`
	ObservationEnd  string      `json:"observation_end,omitempty"`
	ObservationMS   int64       `json:"observation_ms,omitempty"`
	URL             string      `json:"url"`
	Visits          int         `json:"visits"`
	Depth           int         `json:"depth"`
	Status          string      `json:"status"`
	Reason          string      `json:"reason,omitempty"`
	Diagnostic      *Diagnostic `json:"diagnostic,omitempty"`
}

type ScanTask struct {
	// One-based indices into a deduplicated list of small PNG thumbnails.
	Favicons        []string        `json:"favicons,omitempty"`
	CurrentFavicon  int             `json:"current_favicon,omitempty"`
	EventRetention  *int            `json:"event_retention,omitempty"`
	Diagnostic      *Diagnostic     `json:"diagnostic,omitempty"`
	Summary         *RequestSummary `json:"summary,omitempty"`
	PageTitle       string          `json:"page_title,omitempty"`
	MainStatus      int             `json:"main_status,omitempty"`
	TestMode        bool            `json:"test_mode"`
	ID              string          `json:"id"`
	TargetURL       string          `json:"target_url"`
	TargetScheme    string          `json:"target_scheme,omitempty"`
	TargetPort      string          `json:"target_port,omitempty"`
	TargetRedacted  bool            `json:"target_redacted,omitempty"`
	Status          string          `json:"status"`
	RecordingPaused bool            `json:"recording_paused,omitempty"`
	Options         ScanOptions     `json:"options"`
	StartedAt       time.Time       `json:"started_at"`
	EndedAt         *time.Time      `json:"ended_at,omitempty"`
	EndReason       string          `json:"end_reason,omitempty"`
	Error           string          `json:"error,omitempty"`
	Browser         string          `json:"browser,omitempty"`
	CurrentPage     string          `json:"current_page,omitempty"`
	RequestCount    int             `json:"request_count"`
	DomainCount     int             `json:"domain_count"`
	IPCount         int             `json:"ip_count"`
	Pages           []PageRecord    `json:"pages"`
}

func (s ScanTask) Active() bool {
	return s.Status == "starting" || s.Status == "running" || s.Status == "stopping"
}

type NetworkRequest struct {
	ID           string    `json:"id"`
	CDPID        string    `json:"cdp_id"`
	TaskID       string    `json:"task_id"`
	Time         time.Time `json:"time"`
	Method       string    `json:"method"`
	URL          string    `json:"url"`
	Hostname     string    `json:"hostname"`
	HostKind     string    `json:"host_kind"`
	Scheme       string    `json:"scheme"`
	Protocol     string    `json:"protocol,omitempty"`
	ResourceType string    `json:"resource_type"`
	StatusCode   int       `json:"status_code,omitempty"`
	RemoteIP     string    `json:"remote_ip,omitempty"`
	SourcePage   string    `json:"source_page,omitempty"`
	Initiator    string    `json:"initiator,omitempty"`
	DurationMS   *float64  `json:"duration_ms,omitempty"`
	State        string    `json:"state"`
	Failure      string    `json:"failure,omitempty"`
	FirstDomain  bool      `json:"first_domain"`
}

type DomainRecord struct {
	Hostname      string    `json:"hostname"`
	Kind          string    `json:"kind"`
	Registrable   string    `json:"registrable,omitempty"`
	FirstSeen     time.Time `json:"first_seen"`
	RequestCount  int       `json:"request_count"`
	ResourceTypes []string  `json:"resource_types"`
	RequestIDs    []string  `json:"request_ids"`
	Source        string    `json:"source"`
}

type Event struct {
	ID      int64     `json:"id"`
	TaskID  string    `json:"task_id"`
	Time    time.Time `json:"time"`
	Kind    string    `json:"kind"`
	Level   string    `json:"level"`
	Message string    `json:"message"`
}

type RuleType string

const (
	Domain  RuleType = "DOMAIN"
	Suffix  RuleType = "DOMAIN-SUFFIX"
	Keyword RuleType = "DOMAIN-KEYWORD"
)

type RuleOrigin struct {
	Source   string `json:"source"`
	Category string `json:"source_category"`
	Version  string `json:"source_version"`
	File     string `json:"file,omitempty"`
	License  string `json:"license,omitempty"`
}

type RuleEntry struct {
	Type       RuleType     `json:"rule_type"`
	Value      string       `json:"rule_value"`
	Origins    []RuleOrigin `json:"origins"`
	Attributes []string     `json:"attributes,omitempty"`
}

func (r RuleEntry) Key() string { return string(r.Type) + "," + r.Value }

type RuleCategory struct {
	LicenseURL  string      `json:"-"` // From the same source snapshot, never from an export request.
	Raw         string      `json:"raw,omitempty"`
	Format      string      `json:"format,omitempty"`
	ContentHash string      `json:"content_hash,omitempty"`
	ID          string      `json:"id"`
	Name        string      `json:"name"`
	Source      string      `json:"source"`
	Version     string      `json:"version"`
	Path        string      `json:"path"`
	Loaded      bool        `json:"loaded"`
	Broad       bool        `json:"broad"`
	RuleCount   int         `json:"rule_count"`
	Warnings    []string    `json:"warnings"`
	Rules       []RuleEntry `json:"rules,omitempty"`
}

type RuleSource struct {
	CheckedAt       *time.Time `json:"checked_at,omitempty"`
	RemoteUpdatedAt *time.Time `json:"remote_updated_at,omitempty"`
	RemoteVersion   string     `json:"remote_version,omitempty"`
	LicenseText     string     `json:"license_text,omitempty"`
	LicenseURL      string     `json:"license_url,omitempty"`
	ID              string     `json:"id"`
	Name            string     `json:"name"`
	Repository      string     `json:"repository"`
	License         string     `json:"license"`
	ArchivedOn      string     `json:"archived_on,omitempty"`
	Version         string     `json:"version"`
	UpdatedAt       *time.Time `json:"updated_at,omitempty"`
	Status          string     `json:"status"`
	Error           string     `json:"error,omitempty"`
	CategoryCount   int        `json:"category_count"`
	LoadedCount     int        `json:"loaded_count"`
}

type ExportJob struct {
	Language         string            `json:"language,omitempty"`
	CategoryVersions map[string]string `json:"category_versions,omitempty"`
	TaskID           string            `json:"task_id"`
	Mode             string            `json:"mode"`
	CategoryIDs      []string          `json:"category_ids"`
	Format           string            `json:"format"`
	Policy           string            `json:"policy"`
	Filename         string            `json:"filename"`
	ListOnly         bool              `json:"list_only"`
	RootDomainsOnly  bool              `json:"root_domains_only,omitempty"`
	UseSuffix        bool              `json:"use_suffix"`
	Domains          []string          `json:"domains"`
	Excluded         []string          `json:"excluded"`
}

const MaxExportBytes = 16 << 20

type PreviewEntry struct {
	RuleEntry
	Label        string `json:"label"`
	CoveredBy    string `json:"covered_by,omitempty"`
	OutputDomain string `json:"output_domain,omitempty"`
	Risk         string `json:"risk,omitempty"`
	Selected     bool   `json:"selected"`
}

type ExportResult struct {
	Attribution        string         `json:"attribution"`
	Content            string         `json:"content"`
	Filename           string         `json:"filename"`
	MIME               string         `json:"mime"`
	Entries            []PreviewEntry `json:"entries"`
	ObservedDomains    int            `json:"observed_domains"`
	AddedRules         int            `json:"added_rules"`
	DuplicateOrCovered int            `json:"duplicate_or_covered"`
	FinalRules         int            `json:"final_rules"`
	Warnings           []string       `json:"warnings"`
}
