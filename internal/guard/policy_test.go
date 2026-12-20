package guard

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/cyeinfpro/ModelGuard/internal/metadata"
)

func TestDefaultDataDirFollowsHostWorkingDirectoryAndOverride(t *testing.T) {
	t.Setenv("MODEL_GUARD_DATA_DIR", "")
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if got, want := DefaultConfig().DataDir, filepath.Join(wd, "data", "sub2api-account-guard"); got != want {
		t.Fatalf("derived data dir = %q, want %q", got, want)
	}
	override := t.TempDir()
	t.Setenv("MODEL_GUARD_DATA_DIR", override)
	if got := DefaultConfig().DataDir; got != override {
		t.Fatalf("override data dir = %q, want %q", got, override)
	}
	t.Setenv("MODEL_GUARD_DATA_DIR", "relative")
	if got, want := DefaultConfig().DataDir, filepath.Join(wd, "data", "sub2api-account-guard"); got != want {
		t.Fatalf("relative override accepted: %q", got)
	}
}

func TestAccountExpiresAtAcceptsUnixSecondsAndRFC3339(t *testing.T) {
	now := time.Date(2027, 1, 16, 11, 27, 55, 0, time.UTC)
	for _, raw := range []string{
		`{"id":117,"expires_at":1800098875}`,
		`{"id":117,"expires_at":"2027-01-16T11:27:55Z"}`,
	} {
		var a Account
		if err := json.Unmarshal([]byte(raw), &a); err != nil {
			t.Fatalf("%s: %v", raw, err)
		}
		if a.ID != 117 || a.ExpiresAt == nil || !a.ExpiresAt.Equal(now) {
			t.Fatalf("%s: got %+v", raw, a.ExpiresAt)
		}
	}
	var a Account
	if err := json.Unmarshal([]byte(`{"id":117,"expires_at":null}`), &a); err != nil || a.ExpiresAt != nil {
		t.Fatalf("null expiry: %+v %v", a.ExpiresAt, err)
	}
}

func TestTargetsForScopeAutoOAuthAndManualAPIKeyOverrides(t *testing.T) {
	c := DefaultConfig()
	c.Targets = []Target{
		{AccountID: 1, Model: "custom-model", Expected: "gpt-6.1-terra", Enabled: false},
		{AccountID: 2, Model: "api-model", Expected: "gpt-6-astra", Enabled: true},
		{AccountID: 4, Model: "disabled-api", Expected: "gpt-6-astra", Enabled: false},
	}
	accounts := []AccountOption{
		{ID: 1, Type: "oauth", Status: "active", Supported: true},
		{ID: 2, Type: "apikey", Status: "active", Supported: true},
		{ID: 3, Type: "oauth", Status: "active", Supported: true},
		{ID: 4, Type: "apikey", Status: "active", Supported: true},
		{ID: 5, Type: "oauth", Status: "active", Supported: false},
	}
	targets, err := TargetsForScope(c, accounts)
	if err != nil {
		t.Fatal(err)
	}
	if len(targets) != 3 {
		t.Fatalf("expected OAuth 1/3 and enabled API Key 2, got %+v", targets)
	}
	if targets[0].AccountID != 1 || targets[0].Model != "custom-model" || !targets[0].Enabled {
		t.Fatalf("OAuth override or automatic membership wrong: %+v", targets[0])
	}
	if targets[1].AccountID != 2 || targets[1].Model != "api-model" || !targets[1].Enabled {
		t.Fatalf("API Key target wrong: %+v", targets[1])
	}
	if targets[2].AccountID != 3 || targets[2].Model != metadata.Defaults.OAuthModel || targets[2].Expected != metadata.Defaults.OAuthExpected {
		t.Fatalf("OAuth default target wrong: %+v", targets[2])
	}
}

func TestPolicyGateSkipsFreeLimitsAndExternalPause(t *testing.T) {
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	c := DefaultConfig()
	c.AutoPause = true
	c.QuarantineSeconds = 300

	free := Account{Type: "oauth", Status: "active", Schedulable: true, Credentials: map[string]any{"plan_type": "free"}}
	if gate := evaluatePolicyGate(free, false, now, c); gate.Gate == nil || gate.Gate.Code != "free" {
		t.Fatalf("free plan was not skipped: %+v", gate)
	}

	future := now.Add(2 * time.Hour)
	limited := Account{Type: "oauth", Status: "active", Schedulable: true, RateLimitResetAt: &future, Credentials: map[string]any{"plan_type": "plus"}}
	if gate := evaluatePolicyGate(limited, false, now, c); gate.Gate == nil || gate.Gate.Code != "rate_limited" || gate.Gate.Until == nil {
		t.Fatalf("host rate limit was not skipped: %+v", gate)
	}

	quota := Account{Type: "oauth", Status: "active", Schedulable: true, Credentials: map[string]any{"plan_type": "plus"}, Extra: map[string]any{
		"codex_7d_used_percent": 100.0,
		"codex_7d_reset_at":     future.Format(time.RFC3339),
	}}
	if gate := evaluatePolicyGate(quota, false, now, c); gate.Gate == nil || gate.Gate.Code != "quota_exhausted" || gate.Gate.Until == nil {
		t.Fatalf("exhausted quota was not skipped: %+v", gate)
	}

	healthy := Account{Type: "oauth", Status: "active", Schedulable: true, Credentials: map[string]any{"plan_type": "plus"}, Extra: map[string]any{"codex_7d_used_percent": 20.0}}
	if gate := evaluatePolicyGate(healthy, false, now, c); gate.Gate != nil {
		t.Fatalf("healthy account gated: %+v", gate)
	}
	external := healthy
	external.Schedulable = false
	if gate := evaluatePolicyGate(external, false, now, c); gate.Gate == nil || gate.Gate.Code != "external_pause" {
		t.Fatalf("external pause was not skipped: %+v", gate)
	}
	if gate := evaluatePolicyGate(external, true, now, c); gate.Gate != nil {
		t.Fatalf("plugin-owned pause must still be sampled: %+v", gate)
	}
}

func TestFreeAccountIsSkippedWithoutProbe(t *testing.T) {
	e, a, _, calls := fixture(t)
	a.account.Credentials = map[string]any{"plan_type": "free"}
	tick(t, e)
	r := e.Store.State.Records[1]
	if *calls != 0 || a.pauses != 0 || r.Status != StatusSkipped || r.Gate == nil || r.Gate.Code != "free" {
		t.Fatalf("free account was sampled or not annotated: calls=%d pauses=%d record=%+v", *calls, a.pauses, r)
	}
}

func TestQuotaExhaustedAccountIsSkippedWithoutProbe(t *testing.T) {
	e, a, _, calls := fixture(t)
	reset := time.Now().UTC().Add(time.Hour).Format(time.RFC3339)
	a.account.Extra = map[string]any{"codex_7d_used_percent": 100, "codex_7d_reset_at": reset}
	tick(t, e)
	r := e.Store.State.Records[1]
	if *calls != 0 || a.pauses != 0 || r.Status != StatusSkipped || r.Gate == nil || r.Gate.Code != "quota_exhausted" {
		t.Fatalf("quota-exhausted account was sampled or not annotated: calls=%d record=%+v", *calls, r)
	}
}

func TestPluginPausedAccountRetestsEveryQuarantineIntervalAndRecoversAfterTwoRounds(t *testing.T) {
	e, a, v, _ := fixture(t)
	tick(t, e)
	paused := e.Store.State.Records[1]
	if !paused.Hold || paused.Status != StatusQuarantined {
		t.Fatal("mismatch did not pause")
	}
	if got := paused.NextAt.Sub(paused.CheckedAt); got != time.Duration(e.Config.QuarantineSeconds)*time.Second {
		t.Fatalf("pause retest cadence = %v, want %v", got, time.Duration(e.Config.QuarantineSeconds)*time.Second)
	}
	*v = "match"
	tick(t, e)
	if paused.RecoveryPasses != 1 || paused.Status != StatusRecovering {
		t.Fatalf("first recovery round not counted: %+v", paused)
	}
	if got := paused.NextAt.Sub(paused.CheckedAt); got != time.Duration(e.Config.QuarantineSeconds)*time.Second {
		t.Fatalf("recovery retest cadence = %v, want %v", got, time.Duration(e.Config.QuarantineSeconds)*time.Second)
	}
	tick(t, e)
	if a.resumes != 1 || paused.Hold || paused.Status != StatusPassed {
		t.Fatalf("second consecutive pass did not recover: %+v resumes=%d", paused, a.resumes)
	}
}
