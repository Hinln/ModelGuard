"use strict";
(() => {
  const { token, send, snapshot, postHost, newId } = window.MG;
  const $ = id => document.getElementById(id);
  const POLICY_FIELDS = ["enabled", "auto_pause", "auto_recover", "concurrency", "normal_seconds", "retry_seconds", "recovery_spacing_seconds", "quarantine_seconds", "timeout_seconds", "daily_requests", "family_match"];
  const BOOL_FIELDS = new Set(["enabled", "auto_pause", "auto_recover", "family_match"]);
  const NUM_FIELDS = new Set(["concurrency", "normal_seconds", "retry_seconds", "recovery_spacing_seconds", "quarantine_seconds", "timeout_seconds", "daily_requests"]);
  const DEFAULT_CONFIG = {
    admin_url: "http://127.0.0.1:8080",
    admin_key: "",
    data_dir: "",
    enabled: false,
    auto_pause: true,
    auto_recover: true,
    concurrency: 3,
    normal_seconds: 1800,
    retry_seconds: 120,
    recovery_spacing_seconds: 0,
    quarantine_seconds: 300,
    timeout_seconds: 180,
    daily_requests: 20000,
    family_match: false,
    policy_version: 2,
    targets: [],
    group_ids: [],
    group_model: "",
    group_expected: "",
  };
  const STATUS_FALLBACK = {
    unverified: ["等待检测", "neutral"],
    pending: ["等待检测", "neutral"],
    passed: ["通过", "ok"],
    pause_recommended: ["指纹不符", "warn"],
    quarantined: ["已暂停调度", "held"],
    unavailable: ["采样失败", "warn"],
    inconclusive: ["判定不确定", "warn"],
    blocked: ["需要处理", "warn"],
    skipped: ["已跳过", "neutral"],
    unsupported: ["暂不支持", "warn"],
    recovering: ["恢复确认中", "held"],
    recovery_ready: ["等待恢复", "held"],
    archived: ["已归档", "neutral"],
    external_change: ["外部状态变更", "warn"],
    pause_uncertain: ["暂停待核对", "warn"],
    paused_observation: ["暂停观察", "held"],
  };
  const PLAN_LABELS = { free: "Free", plus: "Plus", pro: "Pro", k12: "K12" };
  const GATE_LABELS = {
    free: "免费套餐",
    rate_limited: "限流中",
    quota_exhausted: "额度已用尽",
    inactive: "账号不可用",
    expired: "已过期",
    external_pause: "宿主已暂停",
  };
  const GATE_TONE = {
    free: "skip",
    rate_limited: "skip",
    quota_exhausted: "skip",
    inactive: "warn",
    expired: "warn",
    external_pause: "skip",
  };
  const ACTION_LABELS = {
    check: "检测",
    sample_started: "开始采样",
    sample_finished: "采样结束",
    pause_intent: "暂停中",
    pause_confirmed: "暂停确认",
    pause_unconfirmed: "暂停未确认",
    external_pause: "外部暂停",
    external_resume: "外部恢复",
    pause_uncertain: "暂停待核对",
    managed_pause: "接管暂停",
    paused: "暂停调度",
    recovered: "恢复调度",
    recovery_intent: "恢复中",
    recovery_unconfirmed: "恢复未确认",
    resume_reconciled: "恢复核对",
    target_archived: "移出监测",
    target_rejoined: "重新加入",
    config_applied: "应用配置",
    checks_stopped: "停止检测",
    reconcile: "重新核对",
  };
  const state = {
    rawConfig: {},
    draft: null,
    status: null,
    accounts: [],
    accountsById: new Map(),
    lastStatusAt: 0,
    lastStatusError: "",
    busy: false,
    dirty: false,
    refreshing: false,
    timer: null,
    toastTimer: null,
    activeTab: "overview",
    oauthQuery: "",
    oauthFilter: "all",
    drawerAccountId: null,
    lastHeight: 0,
    showSampleEvents: true,
  };

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }
  function numberOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function numberOrNull(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function fmtNum(value, digits = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "—";
    return n.toFixed(digits).replace(/\.0+$/, "");
  }
  function fmtPercent(value) {
    const n = numberOrNull(value);
    return n === null ? "—" : `${fmtNum(n, 1)}%`;
  }
  function fmtTime(value, fallback = "—") {
    if (!value) return fallback;
    if (typeof value === "string" && /^0001-01-01/.test(value)) return fallback;
    const d = new Date(value);
    if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return fallback;
    const now = new Date();
    const options = { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false };
    if (d.getFullYear() !== now.getFullYear()) options.year = "numeric";
    try { return d.toLocaleString("zh-CN", options); } catch { return d.toISOString(); }
  }
  function fmtRelative(value) {
    if (!value) return "—";
    if (typeof value === "string" && /^0001-01-01/.test(value)) return "—";
    const d = new Date(value);
    const now = Date.now();
    if (!Number.isFinite(d.getTime()) || d.getFullYear() < 2000) return "—";
    const diff = d.getTime() - now;
    if (diff <= 0) return "即将";
    if (diff < 60000) return "不到 1 分钟";
    if (diff < 3600000) return `${Math.max(1, Math.round(diff / 60000))} 分钟后`;
    if (diff < 86400000) return `${Math.max(1, Math.round(diff / 3600000))} 小时后`;
    return fmtTime(value);
  }
  function fmtDuration(seconds) {
    const n = Math.max(0, numberOr(seconds, 0));
    if (n >= 3600 && n % 3600 === 0) return `${n / 3600} 小时`;
    if (n >= 60 && n % 60 === 0) return `${n / 60} 分钟`;
    return `${Math.round(n)} 秒`;
  }
  function timeInFuture(value, now = Date.now()) {
    if (!value) return false;
    const t = new Date(value).getTime();
    return Number.isFinite(t) && t > now;
  }
  function latestFuture(values, now = Date.now()) {
    let latest = 0;
    let value = null;
    for (const candidate of values) {
      const t = new Date(candidate).getTime();
      if (Number.isFinite(t) && t > now && t > latest) { latest = t; value = candidate; }
    }
    return value;
  }
  function planType(account) {
    return String(account?.plan_type || "").trim().toLowerCase();
  }
  function planLabel(account) {
    const plan = planType(account);
    if (!plan) return "未知";
    return PLAN_LABELS[plan] || plan;
  }
  function planClass(account) {
    const plan = planType(account);
    return ["free", "plus", "pro", "k12"].includes(plan) ? plan : "";
  }
  function statusInfo(status) {
    const info = state.status?.status_catalog?.[status];
    if (info) {
      const tone = info.category === "ok" ? "ok" : info.category === "held" ? "held" : info.category === "attention" ? "warn" : info.category === "archived" ? "neutral" : "neutral";
      return { label: info.label || status || "未知", tone };
    }
    const fallback = STATUS_FALLBACK[status];
    return fallback ? { label: fallback[0], tone: fallback[1] } : { label: status || "未知", tone: "neutral" };
  }
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value == null || value === false) continue;
        if (key === "class") node.className = value;
        else if (key === "text") node.textContent = String(value);
        else if (key === "dataset") Object.assign(node.dataset, value);
        else if (value === true) node.setAttribute(key, "");
        else node.setAttribute(key, String(value));
      }
    }
    append(node, children);
    return node;
  }
  function append(node, children) {
    for (const child of [].concat(children).flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      if (child && child.nodeType) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    }
  }
  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }
  function replaceChildren(node, ...children) {
    clear(node);
    append(node, children);
  }
  function badge(text, tone = "neutral", title = "") {
    return el("span", { class: `badge ${tone}`, text, title });
  }
  function statusPill(text, tone = "neutral", title = "") {
    return el("span", { class: `status-pill ${tone}`, text, title });
  }
  function planBadge(account) {
    return el("span", { class: `plan-badge ${planClass(account)}`, text: planLabel(account) });
  }
  function formatParticipants(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return "";
    return ids.map(id => accountName(id)).join("、");
  }
  function accountName(id) {
    const account = state.accountsById.get(String(id));
    return account?.name || `#${id}`;
  }

  function normalizeConfig(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const cfg = { ...DEFAULT_CONFIG, ...clone(source) };
    const version = numberOr(source.policy_version, 0);
    if (version < 2) {
      cfg.auto_pause = true;
      cfg.auto_recover = true;
      cfg.quarantine_seconds = 300;
      cfg.daily_requests = Math.max(numberOr(cfg.daily_requests, 20000), 20000);
      cfg.policy_version = 2;
    }
    cfg.policy_version = 2;
    cfg.enabled = !!cfg.enabled;
    cfg.auto_pause = cfg.auto_pause !== false;
    cfg.auto_recover = cfg.auto_recover !== false;
    cfg.family_match = !!cfg.family_match;
    cfg.admin_url = String(cfg.admin_url || DEFAULT_CONFIG.admin_url);
    cfg.admin_key = String(cfg.admin_key || "");
    cfg.data_dir = String(cfg.data_dir || "");
    for (const key of NUM_FIELDS) cfg[key] = numberOr(cfg[key], DEFAULT_CONFIG[key]);
    cfg.normal_seconds = Math.max(300, cfg.normal_seconds);
    cfg.quarantine_seconds = Math.max(300, cfg.quarantine_seconds);
    cfg.concurrency = Math.min(8, Math.max(1, cfg.concurrency));
    cfg.daily_requests = Math.min(100000, Math.max(3, cfg.daily_requests));
    cfg.targets = Array.isArray(source.targets) ? clone(source.targets) : [];
    return cfg;
  }

  function initFormFromDraft() {
    if (!state.draft) return;
    for (const key of ["admin_url", "admin_key", "data_dir"]) {
      const input = $(key);
      if (input) input.value = state.draft[key] || "";
    }
    for (const key of BOOL_FIELDS) {
      const input = $(key);
      if (input) input.checked = !!state.draft[key];
    }
    for (const key of NUM_FIELDS) {
      const input = $(key);
      if (input) input.value = String(state.draft[key] ?? "");
    }
    $("policyVersionBadge").textContent = `策略版本 ${state.draft.policy_version || 2}`;
    updateEstimator();
  }

  function syncDraftFromForm() {
    if (!state.draft) state.draft = normalizeConfig({});
    state.draft.admin_url = $("admin_url").value.trim();
    state.draft.admin_key = $("admin_key").value.trim();
    state.draft.data_dir = $("data_dir").value.trim();
    for (const key of BOOL_FIELDS) state.draft[key] = $(key).checked;
    for (const key of NUM_FIELDS) state.draft[key] = numberOr($(key).value, 0);
  }

  function markDirty() {
    state.dirty = true;
    updateDirtyUI();
    updateEstimator();
    updateHeader();
  }

  function updateDirtyUI() {
    const dirty = !!state.dirty;
    $("dirtyHint").hidden = !dirty;
    $("topSaveBtn").hidden = !dirty;
    $("topSaveBtn").disabled = state.busy;
    const save = $("saveSettingsBtn");
    const discard = $("discardBtn");
    if (save) save.disabled = state.busy || !dirty;
    if (discard) discard.disabled = state.busy || !dirty;
    const label = $("dirtyLabel");
    if (label) {
      label.textContent = dirty ? "有未保存修改" : "已保存";
      label.className = `dirty-label${dirty ? " dirty" : ""}`;
    }
  }

  function updateBusyUI() {
    $("refreshBtn").disabled = state.busy;
    $("saveConnectionBtn").disabled = state.busy;
    updateDirtyUI();
    updateHeader();
  }

  function updateHeader() {
    const s = state.status;
    const connection = s?.connection;
    let connText = "连接检测中";
    let connTone = "neutral";
    let connTitle = "";
    if (connection) {
      connText = connection.state === "ready" ? "已连接" : connection.state === "needs_credentials" ? "未连接" : connection.state === "checking" ? "连接中" : connection.state === "stale" ? "状态过期" : "连接异常";
      connTone = connection.state === "ready" ? "ok" : connection.state === "checking" ? "neutral" : connection.state === "stale" ? "warn" : connection.state === "needs_credentials" ? "warn" : "bad";
      connTitle = [connection.message, connection.next_action].filter(Boolean).join("；");
    } else if (state.lastStatusError) {
      connText = "状态异常";
      connTone = "bad";
      connTitle = state.lastStatusError;
    }
    setNodeText($("connectionBadge"), connText);
    $("connectionBadge").className = `badge ${connTone}`;
    $("connectionBadge").title = connTitle;

    let monitorText = "定时巡检未开启";
    let monitorTone = "neutral";
    if (s) {
      if (s.runtime_error) { monitorText = "运行异常"; monitorTone = "bad"; }
      else if (s.manual_busy || s.manual_queued) { monitorText = "手动检测中"; monitorTone = "info"; }
      else if (s.monitoring_state === "running") { monitorText = "定时巡检中"; monitorTone = "ok"; }
      else if (s.monitoring_state === "waiting_targets") { monitorText = "等待账号"; monitorTone = "warn"; }
      else if (s.monitoring_state === "connection_error") { monitorText = "连接异常"; monitorTone = "bad"; }
      else if (s.monitoring_state === "loading_accounts") { monitorText = "加载账号中"; monitorTone = "neutral"; }
      else if (s.monitoring_state === "runtime_error") { monitorText = "运行异常"; monitorTone = "bad"; }
      else if (s.enabled === true) { monitorText = "定时巡检中"; monitorTone = "ok"; }
      else if (s.enabled === false) { monitorText = "定时巡检未开启"; monitorTone = "neutral"; }
    }
    setNodeText($("monitorBadge"), monitorText);
    $("monitorBadge").className = `badge ${monitorTone}`;

    const manualBusy = !!(s?.manual_busy || s?.manual_queued);
    const runBtn = $("runBtn");
    runBtn.disabled = state.busy || !((state.draft?.admin_key || "").trim());
    runBtn.textContent = manualBusy ? "检测中…" : "立即检测";
    runBtn.title = !(state.draft?.admin_key || "").trim() ? "请先在策略设置中填写管理员访问密钥" : "立即检测当前监测账号";
    const stopBtn = $("stopBtn");
    stopBtn.hidden = !manualBusy;
    stopBtn.disabled = state.busy || !manualBusy;
    $("refreshBtn").disabled = state.busy;
    $("saveConnectionBtn").disabled = state.busy;
  }
  function setNodeText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function updateGlobalNotice() {
    const s = state.status;
    const messages = [];
    if (state.lastStatusError) messages.push(state.lastStatusError);
    if (s?.runtime_error) messages.push(`运行错误：${s.runtime_error}`);
    if (s?.target_sync_error) messages.push(`监测范围同步失败：${s.target_sync_error}`);
    if (s?.accounts_error) messages.push(`账号读取失败：${s.accounts_error}`);
    if (s?.connection && s.connection.state !== "ready" && s.connection.state !== "checking") {
      messages.push([s.connection.message, s.connection.next_action].filter(Boolean).join("；"));
    }
    if (!messages.length && s?.readiness?.checks) {
      const blocked = s.readiness.checks.find(check => check.state === "blocked");
      if (blocked) messages.push([`${blocked.label || "监测准备"}：${blocked.message || ""}`, blocked.next_action || ""].filter(Boolean).join("；"));
    }
    const node = $("globalNotice");
    if (!messages.length) {
      node.hidden = true;
      node.textContent = "";
      return;
    }
    node.hidden = false;
    node.className = "notice warn";
    node.textContent = messages[0];
  }

  function updateFreshness() {
    const text = state.lastStatusError
      ? `状态同步失败：${state.lastStatusError}`
      : state.lastStatusAt
        ? `更新于 ${fmtTime(new Date(state.lastStatusAt))}`
        : "等待首次同步";
    setNodeText($("overviewFreshness"), text);
    setNodeText($("activityFreshness"), text);
  }

  function applyRawConfig(raw) {
    state.rawConfig = raw && typeof raw === "object" ? raw : {};
    state.draft = normalizeConfig(state.rawConfig);
    state.dirty = false;
    initFormFromDraft();
    updateDirtyUI();
    updateHeader();
    updateEstimator();
  }

  async function reloadConfig() {
    const response = await send("config.load");
    applyRawConfig(response.config || {});
  }

  function applyStatus(status) {
    state.status = status;
    state.lastStatusAt = Date.now();
    state.lastStatusError = "";
    state.accounts = Array.isArray(status?.accounts) ? status.accounts : [];
    state.accountsById = new Map(state.accounts.map(account => [String(account.id), account]));
    renderAll();
  }

  async function refreshStatus(force = false) {
    if (state.refreshing && !force) return;
    if (document.hidden && !force) return;
    state.refreshing = true;
    try {
      const response = await send("plugin.status");
      applyStatus(snapshot(response.result));
    } catch (error) {
      state.lastStatusError = error.message || "状态同步失败";
      updateHeader();
      updateGlobalNotice();
      updateFreshness();
    } finally {
      state.refreshing = false;
    }
  }

  function recordFor(account) {
    const records = state.status?.state?.records;
    if (!records) return null;
    return records[String(account.id)] || records[account.id] || null;
  }

  function previewGate(account, record) {
    const plan = planType(account);
    if (plan === "free") return { code: "free", reason: "免费套餐（Free），跳过检测", tone: "skip", until: null };
    const now = Date.now();
    const hostUntil = latestFuture([account.rate_limit_reset_at, account.overload_until], now);
    if (hostUntil) return { code: "rate_limited", reason: `账号正在限流，预计 ${fmtTime(hostUntil)} 恢复`, tone: "skip", until: hostUntil };
    const usage5 = numberOrNull(account.codex_5h_used_percent);
    const usage7 = numberOrNull(account.codex_7d_used_percent);
    let quota = false;
    const resetCandidates = [];
    if (usage5 !== null && usage5 >= 100) {
      quota = true;
      if (timeInFuture(account.codex_5h_reset_at, now)) resetCandidates.push(account.codex_5h_reset_at);
    }
    if (usage7 !== null && usage7 >= 100) {
      quota = true;
      if (timeInFuture(account.codex_7d_reset_at, now)) resetCandidates.push(account.codex_7d_reset_at);
    }
    if (quota) {
      const until = latestFuture(resetCandidates, now);
      return { code: "quota_exhausted", reason: until ? `额度已用尽，预计 ${fmtTime(until)} 恢复` : "额度已用尽，等待重置", tone: "skip", until };
    }
    if (account.status && account.status !== "active") return { code: "inactive", reason: `账号状态为 ${account.status}，跳过检测`, tone: "warn", until: null };
    if (account.schedulable === false && !(record?.hold)) return { code: "external_pause", reason: "宿主已暂停调度（非本插件暂停），跳过采样", tone: "skip", until: null };
    return null;
  }

  function activeGate(account, record) {
    if (record?.gate?.code) {
      return {
        code: record.gate.code,
        reason: record.gate.reason || record.reason || GATE_LABELS[record.gate.code] || "已跳过",
        tone: GATE_TONE[record.gate.code] || "skip",
        until: record.gate.until || null,
      };
    }
    return previewGate(account, record);
  }

  function detectionView(account, record) {
    const gate = activeGate(account, record);
    if (record) {
      const info = statusInfo(record.status);
      let tone = info.tone;
      if (gate?.tone) tone = gate.tone;
      return {
        label: info.label,
        tone,
        reason: gate?.reason || record.reason || "",
        gate,
        hold: !!record.hold,
      };
    }
    if (gate) return { label: "将跳过", tone: gate.tone || "skip", reason: gate.reason, gate, hold: false };
    return { label: "等待检测", tone: "neutral", reason: "", gate: null, hold: false };
  }
  function isAttention(account, record) {
    if (record?.hold) return true;
    if (record && ["pause_recommended", "quarantined", "unavailable", "inconclusive", "blocked", "unsupported", "recovering", "recovery_ready", "pause_uncertain", "external_change"].includes(record.status)) return true;
    const gate = activeGate(account, record);
    return !!gate && ["rate_limited", "quota_exhausted", "inactive", "expired", "external_pause"].includes(gate.code);
  }
  function isOAuth(account) { return account?.type === "oauth"; }
  function isAPIKey(account) { return account?.type === "apikey"; }
  function effectiveTargetIds() {
    return new Set((state.status?.targets || []).map(target => Number(target.account_id)));
  }
  function apiKeyTarget(accountId) {
    return (state.draft?.targets || []).find(target => Number(target.account_id) === Number(accountId) && target.enabled);
  }
  function findAnyTarget(accountId) {
    return (state.draft?.targets || []).find(target => Number(target.account_id) === Number(accountId));
  }
  function effectiveTargetAccountIds() {
    const configured = new Set((state.draft?.targets || []).filter(t => t.enabled).map(t => Number(t.account_id)));
    return new Set(state.accounts.filter(account => isOAuth(account) || (isAPIKey(account) && configured.has(Number(account.id)))).map(account => Number(account.id)));
  }

  function summarize() {
    const all = state.accounts;
    const records = state.status?.state?.records || {};
    const oauth = all.filter(isOAuth);
    const apiKeys = all.filter(isAPIKey);
    let passed = 0, hold = 0, freeSkip = 0, limited = 0, failed = 0;
    for (const account of all) {
      const record = recordFor(account);
      const gate = activeGate(account, record);
      if (record?.status === "passed") passed++;
      if (record?.hold) hold++;
      if (gate?.code === "free") freeSkip++;
      if (gate && ["rate_limited", "quota_exhausted"].includes(gate.code)) limited++;
      if (record && ["unavailable", "inconclusive", "blocked"].includes(record.status)) failed++;
    }
    const budget = state.status?.budget || null;
    const requests = numberOr(budget?.used, numberOr(state.status?.state?.requests, 0));
    const limit = numberOr(budget?.limit, numberOr(state.draft?.daily_requests, 20000));
    const apiTargetIds = new Set((state.status?.targets || []).map(target => Number(target.account_id)));
    const apiTargets = apiKeys.filter(account => apiTargetIds.has(Number(account.id))).length;
    return { oauth: oauth.length, apiKeys: apiKeys.length, apiTargets, passed, hold, freeSkip, limited, failed, requests, limit, records };
  }

  function updateEstimator() {
    const node = $("budgetEstimate");
    if (!node) return;
    const estimate = estimateDaily();
    clear(node);
    const line1 = el("div", { class: "estimate-line" },
      el("span", null, "理论日请求量约 ", el("b", { text: `${Math.round(estimate.total)} 次` }), "（按当前账号和策略估算）"),
      el("span", null, "每日上限 ", el("b", { text: `${estimate.limit} 次` })),
    );
    const line2 = el("div", { class: "estimate-line" },
      el("span", null, `正常巡检 ${estimate.normal} 个账号：${fmtNum(estimate.normalRequests, 0)} 次/天`),
      el("span", null, `暂停复测 ${estimate.paused} 个账号：${fmtNum(estimate.pausedRequests, 0)} 次/天`),
    );
    node.appendChild(line1);
    node.appendChild(line2);
    if (estimate.total > estimate.limit) {
      node.appendChild(el("div", { class: "budget-warning" }, `按当前配置，理论需求超过每日请求上限 ${estimate.limit} 次；超出部分会因预算不足而延后。`));
    } else {
      node.appendChild(el("div", { class: "ok" }, "当前预算可覆盖该理论估算。"));
    }
  }

  function estimateDaily() {
    const cfg = state.draft || DEFAULT_CONFIG;
    const now = Date.now();
    const records = state.status?.state?.records || {};
    const configured = new Set((cfg.targets || []).filter(t => t.enabled).map(t => Number(t.account_id)));
    const targetAccounts = state.accounts.filter(account => isOAuth(account) || (isAPIKey(account) && configured.has(Number(account.id))));
    let normal = 0, paused = 0;
    for (const account of targetAccounts) {
      const record = recordFor(account);
      const gate = activeGate(account, record);
      if (gate) continue;
      if (record?.hold) paused++;
      else normal++;
    }
    const normalSeconds = Math.max(300, numberOr(cfg.normal_seconds, 1800));
    const quarantineSeconds = Math.max(300, numberOr(cfg.quarantine_seconds, 300));
    const normalRequests = normal * 3 * (86400 / normalSeconds);
    const pausedRequests = paused * 3 * (86400 / quarantineSeconds);
    return {
      normal, paused,
      normalRequests, pausedRequests,
      total: normalRequests + pausedRequests,
      limit: Math.max(3, numberOr(cfg.daily_requests, 20000)),
    };
  }

  function renderKpis() {
    const summary = summarize();
    const grid = $("kpiGrid");
    clear(grid);
    const cards = [
      { label: "OAuth 账号", value: summary.oauth, note: "全站自动纳入", tone: "info" },
      { label: "正常通过", value: summary.passed, note: "最近一轮有效通过", tone: "ok" },
      { label: "暂停待恢复", value: summary.hold, note: "连续两轮通过后恢复", tone: "warn" },
      { label: "免费跳过", value: summary.freeSkip, note: "Free 套餐不采样", tone: "skip" },
      { label: "限流 / 额度", value: summary.limited, note: "等待重置或额度释放", tone: "warn" },
      { label: "今日请求", value: `${summary.requests}/${summary.limit}`, note: `预算剩余 ${Math.max(0, summary.limit - summary.requests)}`, tone: summary.requests >= summary.limit ? "bad" : "neutral" },
    ];
    for (const card of cards) {
      grid.appendChild(el("div", { class: `kpi-card ${card.tone}` },
        el("div", { class: "kpi-label", text: card.label }),
        el("div", { class: "kpi-value", text: card.value }),
        el("div", { class: "kpi-note", text: card.note }),
      ));
    }
    const manual = state.status?.state?.manual;
    const active = state.status?.active_samples || [];
    const parts = [];
    if (summary.apiTargets > 0) parts.push(`API Key 监测 ${summary.apiTargets} 个`);
    if (manual) parts.push(`最近手动检测：${manual.status}`);
    if (active.length) parts.push(`采样中 ${active.length} 个`);
    $("overviewSub").textContent = parts.length
      ? `自动巡检全部 OpenAI OAuth 账号；${parts.join("；")}。指纹不符自动暂停，免费套餐和限流账号自动跳过。`
      : "自动巡检全部 OpenAI OAuth 账号；指纹不符自动暂停，免费套餐和限流账号自动跳过。";
  }

  function renderTaskBox(container, variant = "overview") {
    clear(container);
    const s = state.status;
    if (!s) {
      container.appendChild(el("div", { class: "empty-inline", text: "等待连接状态同步…" }));
      return;
    }
    const manual = s.state?.manual;
    const activeCount = Array.isArray(s.active_samples) ? s.active_samples.length : 0;
    let title = "当前没有进行中的手动检测";
    let line = "后台会按正常间隔巡检到期账号；暂停账号按 5 分钟节奏复测。";
    let manualStatus = null;
    if (manual) {
      manualStatus = manual.status;
      if (s.manual_busy || s.manual_queued) {
        title = manual.status === "queued" ? "手动检测排队中" : "手动检测进行中";
        line = manual.message || "正在按并发上限处理检测队列。";
      } else {
        const label = { completed: "已完成", completed_with_errors: "已完成（有错误）", interrupted: "已中断", failed: "失败" }[manual.status] || manual.status || "已结束";
        title = `最近一次手动检测：${label}`;
        line = manual.message || "—";
      }
    } else if (s.manual_busy || s.batch_busy) {
      title = s.manual_busy ? "手动检测中" : "后台巡检中";
      line = "正在处理当前检测任务。";
    } else if (s.enabled === false) {
      title = "定时巡检已关闭";
      line = "可以在策略设置中开启定时巡检，或使用“立即检测”。";
    }
    container.appendChild(el("div", { class: "task-line" },
      el("strong", { text: title }),
      badge(`${activeCount} 个采样中`, activeCount ? "info" : "neutral"),
    ));
    if (manual && manual.total > 0) {
      const pct = Math.min(100, Math.round((numberOr(manual.completed, 0) / manual.total) * 100));
      container.appendChild(el("div", { class: "progress" + (manual.status === "completed" ? " ok" : "") },
        el("span", { style: `width:${pct}%` }),
      ));
      container.appendChild(el("div", { class: "task-meta" },
        el("span", null, `完成 ${manual.completed || 0} / ${manual.total}`),
        el("span", null, `通过 ${manual.passed || 0}`),
        el("span", null, `不符 ${manual.mismatches || 0}`),
        el("span", null, `采样失败 ${manual.unavailable || 0}`),
        el("span", null, `不确定 ${manual.inconclusive || 0}`),
        el("span", null, `跳过 ${manual.skipped || 0}`),
        el("span", null, `错误 ${manual.errors || 0}`),
      ));
      if (manual.current_ids?.length) {
        container.appendChild(el("div", { class: "caption", text: `正在处理：${formatParticipants(manual.current_ids)}` }));
      }
    }
    container.appendChild(el("p", { class: "caption", text: line }));
    if (variant === "overview" && activeCount > 0) {
      container.appendChild(el("div", { class: "caption", text: "实时采样进度可在“任务与日志”页查看。" }));
    }
  }

  function renderBudgetBox() {
    const container = $("budgetBox");
    clear(container);
    const s = state.status;
    const summary = summarize();
    const estimate = estimateDaily();
    const budget = s?.budget || {};
    const used = numberOr(budget.used, summary.requests);
    const limit = numberOr(budget.limit, summary.limit);
    const remaining = Math.max(0, numberOr(budget.remaining, limit - used));
    container.appendChild(el("div", { class: "budget-grid" },
      el("div", { class: "budget-cell" }, el("span", { text: "今日已用" }), el("b", { text: used })),
      el("div", { class: "budget-cell" }, el("span", { text: "剩余预算" }), el("b", { text: remaining })),
      el("div", { class: "budget-cell" }, el("span", { text: "每日上限" }), el("b", { text: limit })),
    ));
    const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    container.appendChild(el("div", { class: `progress${pct >= 100 ? "" : " ok"}` }, el("span", { style: `width:${pct}%` })));
    const cfg = state.draft || DEFAULT_CONFIG;
    container.appendChild(el("div", { class: "budget-foot" },
      el("span", null, `重置：${fmtTime(budget.reset_at, "UTC 次日")}`),
      el("span", null, `并发：${cfg.concurrency}`),
      el("span", null, `正常：每 ${fmtDuration(cfg.normal_seconds)}`),
      el("span", null, `暂停复测：每 ${fmtDuration(cfg.quarantine_seconds)}`),
    ));
    if (estimate.total > limit) {
      container.appendChild(el("div", { class: "budget-warning", text: `按当前策略理论日请求量约 ${Math.round(estimate.total)} 次，超过上限 ${limit} 次；超出部分会被预算限制。` }));
    }
  }

  function renderAttentionBox() {
    const container = $("attentionBox");
    clear(container);
    const rows = state.accounts
      .filter(account => isAttention(account, recordFor(account)))
      .sort((a, b) => (Number(b.id) - Number(a.id)))
      .slice(0, 12);
    if (!rows.length) {
      container.appendChild(el("div", { class: "empty-inline", text: "当前没有需要关注的账号。" }));
      return;
    }
    for (const account of rows) {
      const record = recordFor(account);
      const view = detectionView(account, record);
      const row = el("div", { class: "attention-row" });
      row.appendChild(el("div", { class: "who" },
        el("strong", { text: account.name || `#${account.id}` }),
        el("span", { class: "caption", text: `#${account.id} · ${planLabel(account)}` }),
      ));
      row.appendChild(el("span", { class: `status-pill ${view.tone}`, text: view.label }));
      row.appendChild(el("div", { class: "why", text: view.reason || "等待下一轮检测" }));
      row.appendChild(el("button", { class: "btn ghost small", type: "button", dataset: { openAccount: String(account.id) }, text: "详情" }));
      container.appendChild(row);
    }
  }

  function renderRecentEvents() {
    const container = $("recentEvents");
    clear(container);
    const events = getEvents(false).slice(0, 8);
    if (!events.length) {
      container.appendChild(el("div", { class: "empty-inline", text: "暂无活动记录。" }));
      return;
    }
    for (const event of events) renderEventRow(container, event);
  }

  function getEvents(includeSamples = state.showSampleEvents) {
    const stateObject = state.status?.state || {};
    const source = Array.isArray(stateObject.events) ? stateObject.events : [];
    const audit = Array.isArray(stateObject.audit_events) ? stateObject.audit_events : source.filter(event => !String(event.action || "").startsWith("sample_"));
    const samples = Array.isArray(stateObject.activity_events) ? stateObject.activity_events : source.filter(event => String(event.action || "").startsWith("sample_"));
    const merged = [...audit, ...(includeSamples ? samples : [])];
    return merged.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }

  function renderEventRow(container, event) {
    const row = el("div", { class: "event-row" });
    row.appendChild(el("span", { class: "event-time", text: fmtTime(event.at) }));
    const main = el("div", { class: "event-main" });
    const action = ACTION_LABELS[event.action] || event.action || "事件";
    const account = event.account_id ? el("button", { class: "btn link small event-account", type: "button", dataset: { openAccount: String(event.account_id) }, text: accountName(event.account_id) }) : null;
    main.appendChild(el("div", null,
      el("strong", { text: action }),
      account ? " · " : null,
      account,
    ));
    if (event.reason) main.appendChild(el("p", { text: event.reason }));
    row.appendChild(main);
    container.appendChild(row);
  }

  function renderOverview() {
    renderKpis();
    renderTaskBox($("taskBox"), "overview");
    renderBudgetBox();
    renderAttentionBox();
    renderRecentEvents();
  }

  function oauthFiltered() {
    const query = state.oauthQuery.trim().toLowerCase();
    return state.accounts.filter(isOAuth).sort((a, b) => Number(a.id) - Number(b.id)).filter(account => {
      const record = recordFor(account);
      const gate = activeGate(account, record);
      if (query && !`${account.name || ""} ${account.id}`.toLowerCase().includes(query)) return false;
      switch (state.oauthFilter) {
        case "attention": return isAttention(account, record);
        case "passed": return record?.status === "passed";
        case "hold": return !!record?.hold;
        case "skipped": return !!gate || record?.status === "skipped";
        case "free": return gate?.code === "free" || planType(account) === "free";
        case "limited": return !!(gate && ["rate_limited", "quota_exhausted"].includes(gate.code)) || numberOrNull(account.codex_5h_used_percent) >= 100 || numberOrNull(account.codex_7d_used_percent) >= 100 || timeInFuture(account.rate_limit_reset_at);
        case "failed": return !!(record && ["unavailable", "inconclusive", "blocked"].includes(record.status));
        default: return true;
      }
    });
  }

  function quotaCell(account) {
    const cell = el("div", { class: "quota-cell" });
    const rows = [
      ["5h", numberOrNull(account.codex_5h_used_percent), account.codex_5h_reset_at],
      ["7d", numberOrNull(account.codex_7d_used_percent), account.codex_7d_reset_at],
    ];
    for (const [label, value, reset] of rows) {
      if (value === null) {
        cell.appendChild(el("div", { class: "quota-row" }, el("span", { text: label }), el("b", { text: "—" })));
        continue;
      }
      const pct = Math.max(0, Math.min(100, value));
      const tone = value >= 100 ? "bad" : value >= 80 ? "warn" : "";
      cell.appendChild(el("div", { class: "quota-row", title: reset ? `重置：${fmtTime(reset)}` : "" },
        el("span", { text: label }), el("b", { text: fmtPercent(value) })));
      cell.appendChild(el("div", { class: `usage-bar ${tone}`, title: reset ? `重置：${fmtTime(reset)}` : "" },
        el("span", { style: `width:${pct}%` })));
    }
    if (timeInFuture(account.rate_limit_reset_at)) {
      cell.appendChild(el("div", { class: "caption", text: `限流至 ${fmtTime(account.rate_limit_reset_at)}` }));
    }
    if (timeInFuture(account.overload_until)) {
      cell.appendChild(el("div", { class: "caption", text: `过载至 ${fmtTime(account.overload_until)}` }));
    }
    return cell;
  }

  function renderRecoveryCell(record) {
    const cell = el("div", { class: "recovery-cell" });
    if (!record || (!record.hold && !["recovering", "recovery_ready"].includes(record.status))) {
      cell.appendChild(el("span", { class: "muted", text: "—" }));
      return cell;
    }
    const passes = Math.max(0, Math.min(2, numberOr(record.recovery_passes, 0)));
    const dots = el("div", { class: "recovery-dots" });
    for (let i = 0; i < 2; i++) dots.appendChild(el("span", { class: `recovery-dot${i < passes ? " on" : ""}` }));
    cell.appendChild(dots);
    const label = record.status === "recovery_ready" || (record.hold && passes >= 2) ? "待自动恢复" : `${passes}/2 轮通过`;
    cell.appendChild(el("div", { class: "caption", text: label }));
    return cell;
  }

  function renderOAuth() {
    const all = state.accounts.filter(isOAuth).sort((a, b) => Number(a.id) - Number(b.id));
    const list = oauthFiltered();
    const tbody = $("oauthBody");
    clear(tbody);
    $("oauthCount").textContent = `${all.length} 个账号`;
    $("oauthTabCount").textContent = String(all.length);
    $("oauthSummary").textContent = list.length === all.length ? `全部 ${all.length} 个 OAuth 账号` : `显示 ${list.length} / ${all.length} 个账号`;
    for (const account of list) {
      const record = recordFor(account);
      const view = detectionView(account, record);
      const tr = el("tr", { dataset: { accountId: String(account.id) } });
      tr.appendChild(el("td", null,
        el("div", { class: "account-cell" },
          el("span", { class: "name", text: account.name || `#${account.id}`, title: account.name || "" }),
          el("span", { class: "sub", text: `#${account.id} · OAuth` }),
        ),
      ));
      tr.appendChild(el("td", null, planBadge(account)));
      tr.appendChild(el("td", null, quotaCell(account)));
      const schedule = record?.hold ? statusPill("插件暂停", "held") : account.schedulable ? statusPill("可调度", "ok") : statusPill("宿主暂停", "neutral");
      tr.appendChild(el("td", { title: `宿主状态：${account.status || "未知"}` }, schedule));
      const statusCell = el("div", { class: "status-cell" },
        statusPill(view.label, view.tone, view.reason || ""),
        view.reason ? el("span", { class: "status-reason", text: view.reason, title: view.reason }) : null,
      );
      tr.appendChild(el("td", null, statusCell));
      tr.appendChild(el("td", null, renderRecoveryCell(record)));
      const next = record?.next_at ? el("span", { class: "nowrap", text: fmtRelative(record.next_at), title: fmtTime(record.next_at) }) : el("span", { class: "muted", text: "—" });
      tr.appendChild(el("td", null, next));
      tr.appendChild(el("td", null, el("button", { class: "btn secondary small", type: "button", dataset: { openAccount: String(account.id) }, text: "详情" })));
      tbody.appendChild(tr);
    }
    const empty = $("oauthEmpty");
    if (!list.length) {
      empty.hidden = false;
      empty.textContent = all.length ? "没有符合当前筛选条件的 OAuth 账号。" : "当前管理密钥范围内没有 OpenAI OAuth 账号。请先在策略设置中检查连接。";
    } else {
      empty.hidden = true;
    }
  }

  function renderApiKeys(force = false) {
    const tbody = $("apiKeyBody");
    if (!force && state.dirty && tbody.contains(document.activeElement)) return;
    const accounts = state.accounts.filter(isAPIKey).sort((a, b) => Number(a.id) - Number(b.id));
    const savedTargets = effectiveTargetIds();
    const activeTargets = accounts.filter(account => savedTargets.has(Number(account.id))).length;
    $("apiTabCount").textContent = String(accounts.length);
    $("apiTargetCount").textContent = `${activeTargets} 个已添加`;
    clear(tbody);
    const bridgeReady = !!state.status?.api_bridge_ready;
    const bridgeState = state.status?.api_bridge_state || "unknown";
    const bridgeMessage = state.status?.api_bridge_message || "API Key 检测需要本机凭据桥接。";
    const bridgeNotice = $("apiBridgeNotice");
    bridgeNotice.className = `notice ${bridgeReady ? "ok" : "warn"}`;
    bridgeNotice.textContent = bridgeReady
      ? `凭据桥接已就绪：${bridgeMessage}`
      : `凭证桥接未就绪（${bridgeState}）：${bridgeMessage} 未安装前无法添加新的 API Key 检测目标。`;
    for (const account of accounts) {
      const target = apiKeyTarget(account.id);
      const anyTarget = findAnyTarget(account.id);
      const record = recordFor(account);
      const view = detectionView(account, record);
      const tr = el("tr", { dataset: { accountId: String(account.id) } });
      tr.appendChild(el("td", null,
        el("div", { class: "account-cell" },
          el("span", { class: "name", text: account.name || `#${account.id}`, title: account.name || "" }),
          el("span", { class: "sub", text: `#${account.id} · API Key` }),
        ),
      ));
      tr.appendChild(el("td", null,
        el("div", { class: "status-cell" },
          account.schedulable ? statusPill("可调度", "ok") : statusPill("宿主暂停", "neutral"),
          el("span", { class: "status-reason", text: `宿主状态：${account.status || "未知"} · ${account.supported ? "可检测" : "不支持独立检测"}` }),
        ),
      ));
      const modelInput = el("input", { class: "input-small", type: "text", spellcheck: "false", placeholder: account.suggested_model || "请求模型", value: target?.model || "", dataset: { targetField: "model", accountId: String(account.id) } });
      const expectedInput = el("input", { class: "input-small", type: "text", spellcheck: "false", placeholder: account.suggested_expected || "预期指纹", value: target?.expected || "", dataset: { targetField: "expected", accountId: String(account.id) } });
      modelInput.disabled = !target;
      expectedInput.disabled = !target;
      tr.appendChild(el("td", null, el("div", { class: "api-model-inputs" },
        target ? el("label", null, "模型", modelInput) : el("span", { class: "mono small", text: account.suggested_model || "—" }),
      )));
      tr.appendChild(el("td", null, el("div", { class: "api-model-inputs" },
        target ? el("label", null, "预期", expectedInput) : el("span", { class: "mono small", text: account.suggested_expected || "—" }),
      )));
      tr.appendChild(el("td", null,
        el("div", { class: "status-cell" },
          statusPill(view.label, view.tone, view.reason || ""),
          view.reason ? el("span", { class: "status-reason", text: view.reason }) : null,
          target ? el("span", { class: "caption", text: "已添加监测" }) : el("span", { class: "caption", text: "未添加" }),
        ),
      ));
      const action = el("td");
      if (target) {
        action.appendChild(el("button", { class: "btn secondary small", type: "button", dataset: { apiAction: "remove", accountId: String(account.id) }, text: "移除监测" }));
      } else {
        const btn = el("button", { class: "btn primary small", type: "button", dataset: { apiAction: "add", accountId: String(account.id) }, text: "添加监测" });
        btn.disabled = !bridgeReady || !account.supported;
        if (!bridgeReady) btn.title = "请先安装本机 API Key 凭据桥接";
        else if (!account.supported) btn.title = "该账号不支持独立检测";
        action.appendChild(btn);
      }
      if (anyTarget && !target) action.appendChild(el("span", { class: "caption", text: "存在已停用的旧目标，添加后会重新启用" }));
      tr.appendChild(action);
      tbody.appendChild(tr);
    }
    $("apiKeyEmpty").hidden = accounts.length > 0;
  }

  function renderActivity() {
    renderTaskBox($("activityTask"), "activity");
    const active = $("activeSamples");
    clear(active);
    const samples = Array.isArray(state.status?.active_samples) ? state.status.active_samples : [];
    if (!samples.length) {
      active.appendChild(el("div", { class: "empty-inline", text: "当前没有正在采样的账号。" }));
    } else {
      for (const sample of samples) {
        active.appendChild(el("div", { class: "event-row" },
          el("span", { class: "event-time", text: fmtTime(sample.started_at) }),
          el("div", { class: "event-main" },
            el("strong", { text: accountName(sample.account_id) }),
            el("p", { text: `第 ${sample.index || "?"}/3 份样本 · 尝试 ${sample.attempt || "?"}/3 · ${sample.phase || "采样中"} · ${sample.timeout_seconds || "?"} 秒超时` }),
          ),
        ));
      }
    }
    const events = $("activityEvents");
    clear(events);
    const list = getEvents(state.showSampleEvents);
    if (!list.length) {
      events.appendChild(el("div", { class: "empty-inline", text: "暂无活动记录。" }));
    } else {
      for (const event of list.slice(0, 200)) renderEventRow(events, event);
    }
    const history = $("historyList");
    clear(history);
    const records = state.status?.state?.records || {};
    const historical = Object.values(records).filter(record => record.status === "archived" || !state.accountsById.has(String(record.account_id))).sort((a, b) => new Date(b.checked_at || 0) - new Date(a.checked_at || 0));
    if (!historical.length) {
      history.appendChild(el("div", { class: "empty-inline", text: "暂无历史记录。" }));
    } else {
      for (const record of historical.slice(0, 100)) {
        history.appendChild(el("div", { class: "event-row" },
          el("span", { class: "event-time", text: fmtTime(record.checked_at) }),
          el("div", { class: "event-main" },
            el("strong", { text: accountName(record.account_id) }),
            el("p", { text: `${statusInfo(record.status).label} · ${record.reason || "—"}` }),
          ),
        ));
      }
    }
  }

  function renderPolicyRuntime() {
    const cfg = state.draft || DEFAULT_CONFIG;
    $("policyVersionBadge").textContent = `策略版本 ${cfg.policy_version || 2}`;
    updateEstimator();
  }

  function renderAll() {
    updateHeader();
    updateDirtyUI();
    updateGlobalNotice();
    updateFreshness();
    renderOverview();
    renderOAuth();
    renderApiKeys();
    renderActivity();
    renderPolicyRuntime();
    if (state.drawerAccountId !== null) renderDrawer();
    scheduleResize();
  }

  function detailRow(label, value, options = {}) {
    const wrapper = el("div", { class: options.wide ? "wide" : "" });
    wrapper.appendChild(el("dt", { text: label }));
    if (value && value.nodeType) wrapper.appendChild(el("dd", null, value));
    else wrapper.appendChild(el("dd", { text: value ?? "—", class: options.mono ? "mono" : "" }));
    return wrapper;
  }
  function detailSection(title, ...content) {
    return el("section", { class: "detail-section" }, el("h3", { text: title }), ...content);
  }
  function usageDetailRow(label, value, reset) {
    const percent = numberOrNull(value);
    const row = el("div", { class: "quota-cell" });
    row.appendChild(el("div", { class: "quota-row" }, el("span", { text: label }), el("b", { text: percent === null ? "—" : fmtPercent(percent) })));
    if (percent !== null) {
      const tone = percent >= 100 ? "bad" : percent >= 80 ? "warn" : "";
      row.appendChild(el("div", { class: `usage-bar ${tone}` }, el("span", { style: `width:${Math.max(0, Math.min(100, percent))}%` })));
    }
    row.appendChild(el("div", { class: "caption", text: reset ? `重置：${fmtTime(reset)}` : "重置时间未知" }));
    return row;
  }
  function candidateList(analysis) {
    const candidates = Array.isArray(analysis?.candidates) ? analysis.candidates.slice(0, 5) : [];
    if (!candidates.length) return el("div", { class: "caption", text: "暂无候选结果" });
    const box = el("div", { class: "candidates" });
    for (const candidate of candidates) {
      const probability = Math.max(0, Math.min(1, numberOr(candidate.probability, 0)));
      box.appendChild(el("div", { class: "candidate" },
        el("span", { class: "mono", text: candidate.name || candidate.model || "未知" }),
        el("span", { class: "bar" }, el("span", { style: `width:${Math.round(probability * 100)}%` })),
        el("b", { text: `${(probability * 100).toFixed(1)}%` }),
      ));
    }
    return box;
  }

  function renderDrawer() {
    const drawer = $("drawer");
    const body = $("drawerBody");
    if (state.drawerAccountId === null) { drawer.hidden = true; $("drawerBackdrop").hidden = true; return; }
    const account = state.accountsById.get(String(state.drawerAccountId));
    if (!account) {
      $("drawerTitle").textContent = `账号 #${state.drawerAccountId}`;
      replaceChildren(body, el("div", { class: "empty-inline", text: "该账号当前不在管理密钥可见列表中，可能已删除或移出可见范围。" }));
      return;
    }
    const record = recordFor(account);
    const view = detectionView(account, record);
    const gate = activeGate(account, record);
    const target = (state.status?.targets || []).find(item => Number(item.account_id) === Number(account.id));
    $("drawerTitle").textContent = account.name || `#${account.id}`;
    clear(body);

    body.appendChild(detailSection("账号概览",
      el("div", { class: "detail-grid" },
        detailRow("账号 ID", `#${account.id}`, { mono: true }),
        detailRow("账号类型", `${account.type || "未知"} · ${planLabel(account)}`),
        detailRow("宿主状态", `${account.status || "未知"} · ${account.schedulable ? "可调度" : "不可调度"}`),
        detailRow("监测状态", statusPill(view.label, view.tone)),
        detailRow("恢复进度", record?.hold ? `${Math.min(2, numberOr(record.recovery_passes, 0))}/2 轮通过` : "—"),
        detailRow("下次检测", record?.next_at ? `${fmtRelative(record.next_at)}（${fmtTime(record.next_at)}）` : "—"),
        detailRow("上次检测", record?.checked_at ? fmtTime(record.checked_at) : "—"),
        detailRow("请求模型 / 预期", target ? `${target.model || "—"} / ${target.expected || "—"}` : "—", { wide: true }),
      ),
    ));

    body.appendChild(detailSection("订阅与额度",
      el("div", { class: "detail-grid" },
        detailRow("套餐", planLabel(account)),
        detailRow("订阅到期", fmtTime(account.subscription_expires_at)),
        detailRow("5 小时额度", usageDetailRow("5 小时", account.codex_5h_used_percent, account.codex_5h_reset_at), { wide: true }),
        detailRow("7 天额度", usageDetailRow("7 天", account.codex_7d_used_percent, account.codex_7d_reset_at), { wide: true }),
        detailRow("宿主限流至", fmtTime(account.rate_limit_reset_at)),
        detailRow("上游过载至", fmtTime(account.overload_until)),
      ),
    ));

    const detectionBody = [];
    if (gate) detectionBody.push(el("div", { class: "reason-box" }, el("strong", { text: GATE_LABELS[gate.code] || gate.code }), "：", gate.reason));
    if (record?.reason) detectionBody.push(el("div", { class: "reason-box" }, record.reason));
    if (record?.analysis) {
      const analysis = record.analysis;
      detectionBody.push(el("div", { class: "detail-grid", style: "margin-top:10px" },
        detailRow("判定", analysis.decision || "—"),
        detailRow("命中模型", analysis.predicted || "—", { mono: true }),
        detailRow("预期模型", analysis.expected || record.expected || "—", { mono: true }),
        detailRow("置信度", analysis.confidence != null ? `${(numberOr(analysis.confidence, 0) * 100).toFixed(1)}%` : "—"),
        detailRow("有效样本", `${analysis.used_outputs ?? analysis.used ?? "—"} / 3`),
        detailRow("家族匹配", analysis.match_scope || "精确"),
      ));
      detectionBody.push(candidateList(analysis));
    } else {
      detectionBody.push(el("div", { class: "caption", text: "还没有完成一轮完整检测。" }));
    }
    if (record?.hold) detectionBody.push(el("div", { class: "caption", style: "margin-top:8px" }, `本插件暂停于 ${fmtTime(record.paused_at)}；停止监测不会自动解除已有暂停。`));
    body.appendChild(detailSection("检测结果", ...detectionBody));

    const events = getEvents(true).filter(event => Number(event.account_id) === Number(account.id)).slice(0, 30);
    const eventBox = el("div", { class: "event-list" });
    if (!events.length) eventBox.appendChild(el("div", { class: "empty-inline", text: "暂无该账号的活动记录。" }));
    else for (const event of events) renderEventRow(eventBox, event);
    body.appendChild(detailSection("该账号活动", eventBox));
    drawer.hidden = false;
    $("drawerBackdrop").hidden = false;
  }

  function openDrawer(accountId) {
    state.drawerAccountId = Number(accountId);
    renderDrawer();
    const drawerBody = $("drawerBody");
    if (drawerBody) drawerBody.scrollTop = 0;
    $("drawerClose")?.focus({ preventScroll: true });
    scheduleResize();
  }
  function closeDrawer() {
    state.drawerAccountId = null;
    $("drawer").hidden = true;
    $("drawerBackdrop").hidden = true;
    scheduleResize();
  }

  function setTab(tab) {
    const valid = ["overview", "oauth", "apikey", "policy", "activity"];
    if (!valid.includes(tab)) return;
    state.activeTab = tab;
    for (const button of document.querySelectorAll("#tabNav .tab")) {
      button.classList.toggle("active", button.dataset.tab === tab);
    }
    for (const panel of document.querySelectorAll(".panel")) {
      panel.classList.toggle("active", panel.id === `panel-${tab}`);
    }
    scheduleResize();
  }

  function toast(text, error = false) {
    const node = $("toast");
    node.textContent = text;
    node.className = `toast show${error ? " error" : ""}`;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { node.className = "toast"; }, 4200);
  }

  function validateSettings() {
    const dataDir = $("data_dir").value.trim();
    if (dataDir && !dataDir.startsWith("/")) {
      toast("状态目录必须是绝对路径。", true);
      $("data_dir").focus();
      return false;
    }
    for (const input of document.querySelectorAll("#policyForm input[type=number]")) {
      if (!input.checkValidity()) {
        if (input.reportValidity) input.reportValidity();
        toast("请检查数值范围：" + (input.closest("label")?.querySelector("span")?.textContent || input.id), true);
        input.focus?.({ preventScroll: false });
        return false;
      }
    }
    if ($("enabled").checked && !$("admin_key").value.trim()) {
      toast("开启定时巡检需要填写管理员访问密钥。", true);
      $("admin_key").focus();
      return false;
    }
    return true;
  }

  async function saveSettings(options = {}) {
    if (state.busy) return false;
    syncDraftFromForm();
    if (!validateSettings()) return false;
    state.busy = true;
    updateBusyUI();
    let connectionError = null;
    try {
      const currentResponse = await send("config.load");
      const current = currentResponse.config || {};
      const next = { ...current };
      for (const key of ["admin_url", "admin_key", ...POLICY_FIELDS]) next[key] = state.draft[key];
      next.admin_url = String(next.admin_url || "").trim();
      next.admin_key = String(next.admin_key || "").trim();
      next.policy_version = 2;
      next.targets = clone(state.draft.targets || []);
      next.group_ids = [];
      next.group_model = "";
      next.group_expected = "";
      if (state.draft.data_dir) next.data_dir = state.draft.data_dir;
      else delete next.data_dir;
      if (options.testConnection) {
        next.manual_request_id = "";
        next.stop_request_id = "";
      }
      const saved = await send("config.save", { config: next });
      const savedConfig = saved.config || next;
      state.rawConfig = savedConfig;
      state.draft = normalizeConfig(savedConfig);
      state.dirty = false;
      initFormFromDraft();
      updateDirtyUI();
      if (options.testConnection) {
        try {
          await testConnectionInternal();
        } catch (error) {
          connectionError = error;
        }
      }
      await refreshStatus(true);
      renderAll();
      if (connectionError) {
        toast(connectionError.message || "连接测试失败", true);
        return false;
      }
      if (!options.testConnection) toast("设置已保存");
      return true;
    } catch (error) {
      toast(error.message || "保存失败", true);
      return false;
    } finally {
      state.busy = false;
      updateBusyUI();
      updateDirtyUI();
    }
  }

  async function testConnectionInternal() {
    const response = await send("config.test");
    const result = response.result || {};
    if (!result.success) throw new Error(result.message || "管理端连接测试失败");
    $("connectionFeedback").textContent = result.message || "连接测试通过";
    if (result.status_json) {
      try { applyStatus(snapshot(result)); } catch { /* Status refresh below is authoritative. */ }
    }
    await refreshStatus(true);
    toast(result.message || "连接测试通过");
  }

  async function saveConnection() {
    if (state.busy) return;
    const ok = await saveSettings({ testConnection: true });
    if (ok) { $("connectionFeedback").textContent = "连接已保存并测试通过"; setTab("overview"); }
  }

  async function runNow() {
    if (state.busy) return;
    syncDraftFromForm();
    if (state.dirty) {
      const saved = await saveSettings();
      if (!saved) return;
    }
    state.busy = true;
    updateBusyUI();
    try {
      const currentResponse = await send("config.load");
      const current = currentResponse.config || {};
      const requestId = newId();
      const config = { ...current, manual_request_id: requestId, stop_request_id: "" };
      await send("config.save", { config });
      const response = await send("config.test");
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || "检测请求未被接收");
      let status = null;
      try { status = snapshot(result); applyStatus(status); } catch { status = null; }
      const receipt = status?.manual_request;
      const accepted = receipt?.accepted && receipt.id === requestId;
      const matching = status?.state?.manual?.id === requestId;
      if (!accepted && !matching && !(status?.manual_busy && !status?.diagnostic)) {
        throw new Error("未收到本次检测的入队回执，请刷新状态后重试");
      }
      toast(result.message || "已加入检测队列");
      await refreshStatus(true);
    } catch (error) {
      toast(error.message || "开始检测失败", true);
      await refreshStatus(true);
    } finally {
      state.busy = false;
      updateBusyUI();
    }
  }

  async function stopNow() {
    if (state.busy) return;
    state.busy = true;
    updateBusyUI();
    try {
      const currentResponse = await send("config.load");
      const current = currentResponse.config || {};
      const requestId = newId();
      const config = { ...current, manual_request_id: "", stop_request_id: requestId };
      await send("config.save", { config });
      const response = await send("config.test");
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || "停止请求未被接收");
      let status = null;
      try { status = snapshot(result); applyStatus(status); } catch { status = null; }
      const receipt = status?.stop_request;
      if (!receipt?.accepted || receipt.id !== requestId) throw new Error("未收到本次停止请求的回执，请刷新状态后重试");
      toast(result.message || "当前检测已停止");
      await refreshStatus(true);
    } catch (error) {
      toast(error.message || "停止检测失败", true);
      await refreshStatus(true);
    } finally {
      state.busy = false;
      updateBusyUI();
    }
  }

  async function discardChanges() {
    if (state.busy) return;
    try {
      await reloadConfig();
      await refreshStatus(true);
      renderAll();
      toast("已撤销尚未保存的修改");
    } catch (error) {
      toast(error.message || "撤销失败", true);
    }
  }

  async function addApiTarget(accountId) {
    const account = state.accountsById.get(String(accountId));
    if (!account) return;
    const target = findAnyTarget(accountId);
    if (target) {
      target.enabled = true;
      if (!target.model) target.model = account.suggested_model || "";
      if (!target.expected) target.expected = account.suggested_expected || "";
    } else {
      state.draft.targets.push({
        account_id: Number(account.id),
        model: account.suggested_model || "",
        expected: account.suggested_expected || "",
        enabled: true,
      });
    }
    markDirty();
    const saved = await saveSettings();
    if (saved) toast("API Key 账号已加入监测");
  }

  async function removeApiTarget(accountId) {
    state.draft.targets = (state.draft.targets || []).filter(target => Number(target.account_id) !== Number(accountId));
    markDirty();
    const saved = await saveSettings();
    if (saved) toast("API Key 账号已移出监测");
  }

  function handleApiKeyInput(event) {
    const input = event.target.closest("input[data-target-field]");
    if (!input) return;
    const accountId = Number(input.dataset.accountId);
    const field = input.dataset.targetField;
    const target = findAnyTarget(accountId);
    if (!target) return;
    target[field] = input.value;
    target.enabled = true;
    markDirty();
  }

  async function handleApiKeyClick(event) {
    const button = event.target.closest("button[data-api-action]");
    if (!button) return;
    const accountId = Number(button.dataset.accountId);
    const action = button.dataset.apiAction;
    if (action === "add") {
      if (!state.status?.api_bridge_ready) { toast("请先安装本机 API Key 凭据桥接", true); return; }
      await addApiTarget(accountId);
    } else if (action === "remove") {
      await removeApiTarget(accountId);
    }
  }

  function scheduleResize() {
    if (typeof ResizeObserver !== "undefined" && !state.resizeObserver) {
      state.resizeObserver = new ResizeObserver(resizeNow);
      state.resizeObserver.observe($("app"));
    }
    resizeNow();
  }
  function resizeNow() {
    if (!token || parent === window) return;
    const app = $("app");
    if (!app) return;
    const height = Math.ceil(app.getBoundingClientRect().height + 12);
    if (height > 0 && height !== state.lastHeight) {
      state.lastHeight = height;
      postHost({ source: "sub2api-plugin-ui", bridge_token: token, type: "ui.resize", request_id: newId(), height });
    }
  }
  function onHostReady() {
    if (token && parent !== window) {
      postHost({ source: "sub2api-plugin-ui", bridge_token: token, type: "sub2api.plugin.ready", request_id: newId() });
    }
  }

  function handlePolicyInput() {
    syncDraftFromForm();
    markDirty();
  }

  function bindEvents() {
    $("tabNav").addEventListener("click", event => {
      const button = event.target.closest("button[data-tab]");
      if (button) setTab(button.dataset.tab);
    });
    $("goOAuthBtn").addEventListener("click", () => setTab("oauth"));
    $("refreshBtn").addEventListener("click", async () => {
      if (state.busy) return;
      try {
        if (!state.dirty) await reloadConfig();
        await refreshStatus(true);
        toast("已刷新");
      } catch (error) { toast(error.message || "刷新失败", true); }
    });
    $("runBtn").addEventListener("click", runNow);
    $("stopBtn").addEventListener("click", stopNow);
    $("topSaveBtn").addEventListener("click", () => saveSettings());
    $("saveSettingsBtn").addEventListener("click", () => saveSettings());
    $("discardBtn").addEventListener("click", discardChanges);
    $("saveConnectionBtn").addEventListener("click", saveConnection);
    $("toggleAdminKey").addEventListener("click", () => {
      const input = $("admin_key");
      const visible = input.type === "password";
      input.type = visible ? "text" : "password";
      $("toggleAdminKey").textContent = visible ? "隐藏" : "显示";
      $("toggleAdminKey").setAttribute("aria-label", visible ? "隐藏管理员访问密钥" : "显示管理员访问密钥");
    });
    $("policyForm").addEventListener("input", handlePolicyInput);
    $("policyForm").addEventListener("change", handlePolicyInput);
    $("policyForm").addEventListener("submit", event => event.preventDefault());
    $("oauthSearch").addEventListener("input", event => { state.oauthQuery = event.target.value; renderOAuth(); });
    $("oauthFilter").addEventListener("change", event => { state.oauthFilter = event.target.value; renderOAuth(); });
    $("showSampleEvents").addEventListener("change", event => { state.showSampleEvents = event.target.checked; renderActivity(); });
    $("apiKeyBody").addEventListener("click", handleApiKeyClick);
    $("apiKeyBody").addEventListener("input", handleApiKeyInput);
    $("drawerClose").addEventListener("click", closeDrawer);
    $("drawerBackdrop").addEventListener("click", closeDrawer);
    document.addEventListener("keydown", event => { if (event.key === "Escape") closeDrawer(); });
    document.addEventListener("click", event => {
      const button = event.target.closest("[data-open-account]");
      if (button) openDrawer(Number(button.dataset.openAccount));
    });
    $("apiKeyEmpty").textContent = "当前管理密钥范围内没有 API Key 账号。";
  }

  function startPolling() {
    clearInterval(state.timer);
    state.timer = setInterval(async () => {
      if (state.busy || document.hidden) return;
      await refreshStatus(false);
    }, 3000);
  }

  async function init() {
    bindEvents();
    onHostReady();
    try {
      await reloadConfig();
    } catch (error) {
      state.lastStatusError = error.message || "读取配置失败";
      applyRawConfig({});
    }
    await refreshStatus(true);
    if (!(state.draft?.admin_key || "").trim()) setTab("policy");
    updateBusyUI();
    renderAll();
    startPolling();
    scheduleResize();
    window.addEventListener("resize", resizeNow);
    document.addEventListener("visibilitychange", () => { if (!document.hidden && !state.busy) refreshStatus(true); });
    window.addEventListener("beforeunload", event => { if (state.dirty) { event.preventDefault(); event.returnValue = ""; } });
  }

  init();
})();
