package guard

import (
	"bytes"
	"encoding/json"
	"math"
	"strings"
	"time"
)

// quotaSnapshot is the non-secret subscription/usage view used for both the
// console inventory and pre-sampling policy gates.
type quotaSnapshot struct {
	PlanType              string
	SubscriptionExpiresAt *time.Time
	Usage5h               *float64
	Usage7d               *float64
	Reset5h               *time.Time
	Reset7d               *time.Time
}

func (a Account) quotaSnapshot() quotaSnapshot {
	return readQuotaSnapshot(a.Credentials, a.Extra)
}

func readQuotaSnapshot(credentials, extra map[string]any) quotaSnapshot {
	out := quotaSnapshot{}
	if v := mapString(credentials, "plan_type"); v != "" {
		out.PlanType = v
	} else {
		out.PlanType = mapString(extra, "plan_type")
	}
	out.PlanType = strings.ToLower(strings.TrimSpace(out.PlanType))
	if t, ok := mapTime(credentials, "subscription_expires_at"); ok {
		out.SubscriptionExpiresAt = t
	}
	if v, ok := mapNumber(extra, "codex_5h_used_percent"); ok {
		out.Usage5h = floatPtr(v)
	} else if v, ok := mapNumber(extra, "codex_primary_used_percent"); ok {
		out.Usage5h = floatPtr(v)
	}
	if v, ok := mapNumber(extra, "codex_7d_used_percent"); ok {
		out.Usage7d = floatPtr(v)
	} else if v, ok := mapNumber(extra, "codex_secondary_used_percent"); ok {
		out.Usage7d = floatPtr(v)
	}
	if t, ok := mapTime(extra, "codex_5h_reset_at"); ok {
		out.Reset5h = t
	}
	if t, ok := mapTime(extra, "codex_7d_reset_at"); ok {
		out.Reset7d = t
	}
	return out
}

func mapString(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	if v, ok := m[key].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

func mapNumber(m map[string]any, key string) (float64, bool) {
	if m == nil {
		return 0, false
	}
	v, ok := m[key]
	if !ok || v == nil {
		return 0, false
	}
	switch n := v.(type) {
	case float64:
		if math.IsNaN(n) || math.IsInf(n, 0) {
			return 0, false
		}
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case int32:
		return float64(n), true
	case json.Number:
		f, err := n.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, false
		}
		return f, true
	case string:
		var n2 json.Number = json.Number(strings.TrimSpace(n))
		f, err := n2.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, false
		}
		return f, true
	default:
		return 0, false
	}
}

func mapTime(m map[string]any, key string) (*time.Time, bool) {
	if m == nil {
		return nil, false
	}
	v, ok := m[key]
	if !ok || v == nil {
		return nil, false
	}
	switch t := v.(type) {
	case time.Time:
		if t.IsZero() {
			return nil, false
		}
		copy := t
		return &copy, true
	case *time.Time:
		if t == nil || t.IsZero() {
			return nil, false
		}
		copy := *t
		return &copy, true
	case string:
		if parsed, ok := parseTimeString(t); ok {
			return &parsed, true
		}
	case float64:
		if parsed, ok := unixTime(t); ok {
			return &parsed, true
		}
	case int64:
		if parsed, ok := unixTime(float64(t)); ok {
			return &parsed, true
		}
	case int:
		if parsed, ok := unixTime(float64(t)); ok {
			return &parsed, true
		}
	case json.Number:
		if f, err := t.Float64(); err == nil {
			if parsed, ok := unixTime(f); ok {
				return &parsed, true
			}
		}
	}
	return nil, false
}

func parseTimeString(raw string) (time.Time, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}, false
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC(), true
		}
	}
	return time.Time{}, false
}

func unixTime(value float64) (time.Time, bool) {
	if math.IsNaN(value) || math.IsInf(value, 0) || value <= 0 {
		return time.Time{}, false
	}
	// Sub2API's admin DTO uses Unix seconds. Accept millisecond values as a
	// defensive fallback for other callers without changing seconds semantics.
	if math.Abs(value) >= 1e12 {
		return time.UnixMilli(int64(value)).UTC(), true
	}
	sec, frac := math.Modf(value)
	return time.Unix(int64(sec), int64(frac*1e9)).UTC(), true
}

func parseFlexibleTimeJSON(raw []byte) (*time.Time, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return nil, nil
	}
	if raw[0] == '"' {
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return nil, err
		}
		if s == "" {
			return nil, nil
		}
		t, ok := parseTimeString(s)
		if !ok {
			return nil, &time.ParseError{Layout: time.RFC3339, Value: s, Message: "invalid RFC3339 time"}
		}
		return &t, nil
	}
	var n json.Number
	if err := json.Unmarshal(raw, &n); err != nil {
		return nil, err
	}
	f, err := n.Float64()
	if err != nil {
		return nil, err
	}
	t, ok := unixTime(f)
	if !ok {
		return nil, &time.ParseError{Value: string(raw), Message: "invalid Unix timestamp"}
	}
	return &t, nil
}

func floatPtr(v float64) *float64 { return &v }
