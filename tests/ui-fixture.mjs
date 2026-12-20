import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

const html = await readFile(new URL("../ui/index.html", import.meta.url), "utf8");
const scriptNames = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g), match => match[1]);
const scripts = await Promise.all(scriptNames.map(name => readFile(new URL(`../ui/${name}`, import.meta.url), "utf8")));
const js = scripts.join("\n");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, timeout = 1500) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (predicate()) return true;
    await sleep(5);
  }
  throw new Error("UI fixture timed out waiting for expected state");
}

function baseConfig() {
  return {
    admin_url: "http://127.0.0.1:8080",
    admin_key: "test-secret-key",
    data_dir: "/app/data/sub2api-account-guard",
    enabled: true,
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
}

function baseStatus() {
  const now = Date.now();
  const hourly = new Date(now + 2 * 3600 * 1000).toISOString();
  const weekly = new Date(now + 3 * 24 * 3600 * 1000).toISOString();
  return {
    status_version: 4,
    observed_at: new Date(now).toISOString(),
    connection: { state: "ready", code: "connection_ready", message: "管理端已连接，已读取 4 个 OpenAI 授权账号", next_action: "确认监测策略并开启定时巡检", account_count: 4 },
    readiness: { state: "ready", next_action: "确认监测策略并开启定时巡检", checks: [] },
    runtime_error: "",
    target_sync_error: "",
    accounts_error: "",
    enabled: true,
    auto_pause: true,
    auto_recover: true,
    policy_version: 2,
    normal_seconds: 1800,
    retry_seconds: 120,
    quarantine_seconds: 300,
    timeout_seconds: 180,
    daily_requests: 20000,
    concurrency: 3,
    family_match: false,
    recovery_spacing_seconds: 0,
    host_identity_available: true,
    api_bridge_ready: true,
    api_bridge_state: "installed",
    api_bridge_message: "API Key 检测通道已就绪",
    target_count: 3,
    targets: [
      { account_id: 1, model: "gpt-6.1-terra", expected: "gpt-6.1-terra", enabled: true },
      { account_id: 2, model: "gpt-6.1-terra", expected: "gpt-6.1-terra", enabled: true },
      { account_id: 3, model: "gpt-6.1-terra", expected: "gpt-6.1-terra", enabled: true },
    ],
    configured_targets: [],
    group_ids: [],
    group_sync_pending_ids: [],
    group_sync_error: "",
    scope_mode: "all_oauth",
    accounts: [
      {
        id: 1, name: "Alpha OAuth", type: "oauth", status: "active", schedulable: true, supported: true,
        suggested_model: "gpt-6.1-terra", suggested_expected: "gpt-6.1-terra", plan_type: "plus",
        codex_5h_used_percent: 12.5, codex_7d_used_percent: 48,
        codex_5h_reset_at: hourly, codex_7d_reset_at: weekly,
      },
      {
        id: 2, name: "Beta Free", type: "oauth", status: "active", schedulable: true, supported: true,
        suggested_model: "gpt-6.1-terra", suggested_expected: "gpt-6.1-terra", plan_type: "free",
      },
      {
        id: 3, name: "Gamma Paused", type: "oauth", status: "active", schedulable: false, supported: true,
        suggested_model: "gpt-6.1-terra", suggested_expected: "gpt-6.1-terra", plan_type: "plus",
        codex_5h_used_percent: 10, codex_7d_used_percent: 30,
      },
      {
        id: 10, name: "API Account", type: "apikey", status: "active", schedulable: true, supported: true,
        suggested_model: "gpt-6.1-sol", suggested_expected: "gpt-6-astra",
      },
    ],
    models: [],
    status_catalog: {},
    monitoring_state: "running",
    manual_busy: false,
    manual_queued: false,
    batch_busy: false,
    manual_pending: false,
    stop_pending: false,
    budget: { used: 120, limit: 20000, reserved: 0, remaining: 19880, reset_at: new Date(now + 24 * 3600 * 1000).toISOString() },
    active_samples: [],
    batch: null,
    state: {
      version: 1,
      admin_url: "http://127.0.0.1:8080",
      requests: 120,
      records: {
        "1": {
          account_id: 1, status: "passed", reason: "当前最相似模型与预期类别一致", hold: false, recovery_passes: 0,
          checked_at: new Date(now - 10 * 60 * 1000).toISOString(), next_at: new Date(now + 20 * 60 * 1000).toISOString(),
          analysis: {
            decision: "match", predicted: "gpt-6.1-terra", expected: "gpt-6.1-terra", confidence: 0.92, used_outputs: 3,
            candidates: [
              { model: "gpt-6.1-terra", name: "gpt-6.1-terra", probability: 0.92 },
              { model: "gpt-5.6-terra", name: "gpt-5.6-terra", probability: 0.05 },
            ],
          },
        },
        "2": {
          account_id: 2, status: "skipped", reason: "免费套餐（Free），跳过检测",
          gate: { code: "free", reason: "免费套餐（Free），跳过检测" }, hold: false, recovery_passes: 0,
          next_at: new Date(now + 30 * 60 * 1000).toISOString(),
        },
        "3": {
          account_id: 3, status: "quarantined", reason: "当前最相似模型与预期类别不一致", hold: true, recovery_passes: 1,
          checked_at: new Date(now - 5 * 60 * 1000).toISOString(), next_at: new Date(now + 4 * 60 * 1000).toISOString(),
          paused_at: new Date(now - 35 * 60 * 1000).toISOString(),
          analysis: { decision: "mismatch", predicted: "gpt-5.6-luna", expected: "gpt-6.1-terra", used_outputs: 3 },
        },
      },
      events: [],
      audit_events: [],
      activity_events: [],
    },
  };
}

async function setup(options = {}) {
  const dom = new JSDOM(html, {
    url: options.url || "https://sub2api.invalid/api/v1/plugin-ui/test/index.html#bridge_token=token",
    ...(options.referrer ? { referrer: options.referrer } : {}),
    runScripts: "outside-only",
  });
  const w = dom.window;
  const calls = [];
  const origins = [];
  const state = { ...baseStatus(), ...(options.state || {}) };
  const config = { ...baseConfig(), ...(options.config || {}) };
  const host = {
    postMessage(message, origin) {
      calls.push(message);
      origins.push({ type: message.type, origin });
      if (!["config.load", "config.save", "config.test", "plugin.status"].includes(message.type)) return;
      const response = { source: "sub2api-plugin-host", bridge_token: "token", request_id: message.request_id, ok: true };
      if (message.type === "config.load") {
        response.config = JSON.parse(JSON.stringify(config));
      } else if (message.type === "config.save") {
        Object.assign(config, message.config);
        response.config = JSON.parse(JSON.stringify(config));
      } else if (message.type === "config.test") {
        if (config.manual_request_id) {
          state.manual_busy = true;
          state.manual_queued = false;
          state.manual_request = { id: config.manual_request_id, accepted: true, state: "queued" };
          if (state.state) state.state.manual = { id: config.manual_request_id, status: "queued", total: (state.targets || []).length, completed: 0 };
          response.result = { success: true, message: "已加入检测队列", status_json: JSON.stringify(state) };
        } else if (config.stop_request_id) {
          state.manual_busy = false;
          state.manual_queued = false;
          state.stop_request = { id: config.stop_request_id, accepted: true, state: "stopped" };
          response.result = { success: true, message: "本轮检测已停止", status_json: JSON.stringify(state) };
        } else {
          response.result = { success: true, message: "管理端已连接", status_json: JSON.stringify({ ...state, diagnostic: { kind: "connection" } }) };
        }
      } else {
        response.result = { status_json: JSON.stringify(state) };
      }
      const deliver = () => w.dispatchEvent(new w.MessageEvent("message", {
        source: host,
        data: response,
        origin: options.hostOrigin ?? "",
      }));
      if (options.respond?.({ m: message, response, config, state, w, deliver }) !== false) queueMicrotask(deliver);
    },
  };
  Object.defineProperty(w, "parent", { value: host });
  w.eval(js);
  await waitFor(() => calls.some(call => call.type === "plugin.status"), 2000);
  await waitFor(() => w.document.querySelector("#oauthBody tr"), 2000);
  await sleep(10);
  return { dom, w, calls, origins, host, state, config };
}

export { setup, sleep, waitFor, html, js, scriptNames };
