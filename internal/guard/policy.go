package guard

import (
	"fmt"
	"strings"
	"time"
)

type gateDecision struct {
	Gate   *GateInfo
	NextAt time.Time
}

func gateTime(t time.Time) string {
	return t.UTC().Format("2006-01-02 15:04 UTC")
}

func laterTime(current, candidate time.Time) time.Time {
	if candidate.After(current) {
		return candidate
	}
	return current
}

// evaluatePolicyGate is the pre-sampling policy. It makes no upstream request
// and changes no host scheduling state. It distinguishes free subscriptions,
// host rate limits and exhausted Codex quota windows so the console can explain
// why an account is skipped.
func evaluatePolicyGate(a Account, hold bool, now time.Time, c Config) gateDecision {
	retryAt := now.Add(time.Duration(c.RetrySeconds) * time.Second)
	quota := a.quotaSnapshot()

	if strings.EqualFold(strings.TrimSpace(quota.PlanType), "free") {
		return gateDecision{
			Gate:   &GateInfo{Code: "free", Reason: "免费套餐（Free），跳过检测"},
			NextAt: now.Add(time.Duration(c.NormalSeconds) * time.Second),
		}
	}

	parts := []string{}
	hostLimited := false
	var until time.Time
	if a.RateLimitResetAt != nil && a.RateLimitResetAt.After(now) {
		hostLimited = true
		until = laterTime(until, *a.RateLimitResetAt)
		parts = append(parts, "宿主限流中，预计 "+gateTime(*a.RateLimitResetAt)+" 恢复")
	}
	if a.OverloadUntil != nil && a.OverloadUntil.After(now) {
		hostLimited = true
		until = laterTime(until, *a.OverloadUntil)
		parts = append(parts, "上游过载中，预计 "+gateTime(*a.OverloadUntil)+" 恢复")
	}
	quotaFull := false
	if quota.Usage5h != nil && *quota.Usage5h >= 100 {
		quotaFull = true
		if quota.Reset5h != nil && quota.Reset5h.After(now) {
			until = laterTime(until, *quota.Reset5h)
			parts = append(parts, fmt.Sprintf("5 小时额度已用尽（%.1f%%），预计 %s 恢复", *quota.Usage5h, gateTime(*quota.Reset5h)))
		} else {
			parts = append(parts, fmt.Sprintf("5 小时额度已用尽（%.1f%%），等待重置", *quota.Usage5h))
		}
	}
	if quota.Usage7d != nil && *quota.Usage7d >= 100 {
		quotaFull = true
		if quota.Reset7d != nil && quota.Reset7d.After(now) {
			until = laterTime(until, *quota.Reset7d)
			parts = append(parts, fmt.Sprintf("7 天额度已用尽（%.1f%%），预计 %s 恢复", *quota.Usage7d, gateTime(*quota.Reset7d)))
		} else {
			parts = append(parts, fmt.Sprintf("7 天额度已用尽（%.1f%%），等待重置", *quota.Usage7d))
		}
	}
	if len(parts) > 0 {
		code := "rate_limited"
		if quotaFull && !hostLimited {
			code = "quota_exhausted"
		}
		next := retryAt
		var untilPtr *time.Time
		if !until.IsZero() {
			copy := until
			untilPtr = &copy
			next = until.Add(time.Second)
			if next.Before(now) {
				next = retryAt
			}
		}
		return gateDecision{Gate: &GateInfo{Code: code, Reason: strings.Join(parts, "；"), Until: untilPtr}, NextAt: next}
	}

	if a.Status != "active" {
		return gateDecision{
			Gate:   &GateInfo{Code: "inactive", Reason: "账号状态为 " + a.Status + "，跳过检测"},
			NextAt: retryAt,
		}
	}
	if a.ExpiresAt != nil && !now.Before(*a.ExpiresAt) {
		return gateDecision{
			Gate:   &GateInfo{Code: "expired", Reason: "账号已过期，跳过检测"},
			NextAt: retryAt,
		}
	}
	if !a.Schedulable && !hold {
		return gateDecision{
			Gate:   &GateInfo{Code: "external_pause", Reason: "账号当前不可调度（非本插件暂停），跳过采样"},
			NextAt: retryAt,
		}
	}
	return gateDecision{}
}

func applyPolicyGate(r *Record, decision gateDecision, now time.Time) bool {
	if decision.Gate == nil {
		return false
	}
	r.Gate = decision.Gate
	r.Status = StatusSkipped
	r.Reason = decision.Gate.Reason
	r.CheckedAt = now
	if decision.NextAt.After(now) {
		r.NextAt = decision.NextAt
	} else {
		r.NextAt = now.Add(time.Minute)
	}
	// A skip interrupts recovery confirmation; the plugin-owned pause itself is
	// retained and is never resumed from stale passes.
	r.RecoveryPasses = 0
	r.RecoveryAt = time.Time{}
	return true
}
