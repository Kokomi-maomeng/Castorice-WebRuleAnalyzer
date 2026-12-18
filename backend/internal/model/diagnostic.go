package model

// Diagnostic separates a useful user-facing explanation from optional technical details.
type Diagnostic struct {
	Code      string   `json:"code"`
	Stage     string   `json:"stage"`
	Message   string   `json:"message"`
	Hint      string   `json:"hint,omitempty"`
	Host      string   `json:"host,omitempty"`
	Addresses []string `json:"addresses,omitempty"`
	Detail    string   `json:"detail,omitempty"`
}

type RequestSummary struct {
	Responded        int `json:"responded"`
	ConnectionFailed int `json:"connection_failed"`
	TimedOut         int `json:"timed_out,omitempty"` // Subset of failed requests, including HTTP responses with an incomplete body.
	HTTPError        int `json:"http_error"`
	Unfinished       int `json:"unfinished"`
	VisitedPages     int `json:"visited_pages"`
	FailedPages      int `json:"failed_pages"`
	BlockedPages     int `json:"blocked_pages"`
	PendingPages     int `json:"pending_pages"`
}

func (s *RequestSummary) AddPage(page PageRecord) {
	// A failed revisit changes the latest status but keeps the earlier visit.
	if page.Visits > 0 || page.Status == "visited" {
		s.VisitedPages++
	}
	switch page.Status {
	case "failed":
		s.FailedPages++
	case "blocked":
		s.BlockedPages++
	case "queued", "pending", "visiting", "interrupted":
		s.PendingPages++
	}
}

type StorageUsage struct {
	Bytes            int64 `json:"bytes"`
	ReclaimableBytes int64 `json:"reclaimable_bytes"`
}

type DNSCheck struct {
	Addresses  []string    `json:"addresses"`
	Diagnostic *Diagnostic `json:"diagnostic,omitempty"`
}

type TCPCheck struct {
	Connected  bool        `json:"connected"`
	Diagnostic *Diagnostic `json:"diagnostic,omitempty"`
}

type BrowserCheck struct {
	Version          string      `json:"version"`
	Ready            bool        `json:"ready"`
	VisibleSupported bool        `json:"visible_supported"`
	Browser          string      `json:"browser,omitempty"`
	Diagnostic       *Diagnostic `json:"diagnostic,omitempty"`
}

type NetworkDiagnosis struct {
	URL           string          `json:"url"`
	Host          string          `json:"host"`
	DNSMode       string          `json:"dns_mode"`
	DNSProvider   string          `json:"dns_provider"`
	Route         string          `json:"route"`
	System        DNSCheck        `json:"system"`
	SystemTCP     TCPCheck        `json:"system_tcp"`
	Effective     DNSCheck        `json:"effective_dns"`
	EffectiveDNS  string          `json:"effective_dns_mode"`
	SecureQueried bool            `json:"secure_queried"`
	Secure        *DNSCheck       `json:"secure,omitempty"`
	SecureNote    string          `json:"secure_note,omitempty"`
	Connected     bool            `json:"connected"`
	Connection    *Diagnostic     `json:"connection,omitempty"`
	HTTP3         *HTTP3Diagnosis `json:"http3,omitempty"`
}

type HTTP3Diagnosis struct {
	OriginHost          string      `json:"origin_host"`
	OriginPort          string      `json:"origin_port"`
	Route               string      `json:"route"`
	Advertised          *bool       `json:"advertised,omitempty"`
	AdvertisementSource string      `json:"advertisement_source,omitempty"`
	ALPN                string      `json:"alpn,omitempty"`
	HTTPStatus          int         `json:"http_status,omitempty"`
	Diagnostic          *Diagnostic `json:"diagnostic,omitempty"`
}
