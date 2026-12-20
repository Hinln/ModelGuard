import test from "node:test";
import assert from "node:assert/strict";
import { setup, sleep, waitFor } from "./ui-fixture.mjs";

const cleanup = dom => dom.window.close();
const row = (w, id, body = "oauthBody") => w.document.querySelector(`#${body} tr[data-account-id="${id}"]`);
const buttonText = (scope, text) => Array.from(scope.querySelectorAll("button")).find(button => button.textContent.trim() === text);

test("automatically lists every OAuth account and annotates free, paused and API Key state", async () => {
  const { dom, w } = await setup();
  try {
    assert.equal(w.document.querySelectorAll("#oauthBody tr").length, 3);
    assert.equal(w.document.getElementById("oauthCount").textContent, "3 个账号");
    assert.equal(w.document.getElementById("apiTabCount").textContent, "1");

    const alpha = row(w, 1);
    assert.match(alpha.textContent, /Alpha OAuth/);
    assert.match(alpha.textContent, /Plus/);
    assert.match(alpha.textContent, /可调度/);
    assert.match(alpha.textContent, /通过/);

    const free = row(w, 2);
    assert.match(free.textContent, /Free/);
    assert.match(free.textContent, /已跳过/);
    assert.match(free.textContent, /免费套餐（Free）/);

    const paused = row(w, 3);
    assert.match(paused.textContent, /插件暂停/);
    assert.match(paused.textContent, /已暂停调度/);
    assert.match(paused.textContent, /1\/2 轮通过/);
    assert.equal(row(w, 10), null, "API Key accounts stay out of the OAuth table");

    buttonText(alpha, "详情").click();
    await waitFor(() => !w.document.getElementById("drawer").hidden, 500);
    assert.match(w.document.getElementById("drawerBody").textContent, /gpt-6\.1-terra/);
    assert.match(w.document.getElementById("drawerBody").textContent, /92\.0%/);
  } finally {
    cleanup(dom);
  }
});

test("legacy configurations migrate to the requested 5-minute policy when saved", async () => {
  const { dom, w, config, calls } = await setup({
    config: { policy_version: 0, auto_pause: false, auto_recover: false, quarantine_seconds: 21600, daily_requests: 2000 },
  });
  try {
    assert.equal(w.document.getElementById("auto_pause").checked, true);
    assert.equal(w.document.getElementById("auto_recover").checked, true);
    assert.equal(w.document.getElementById("quarantine_seconds").value, "300");
    assert.equal(Number(w.document.getElementById("daily_requests").value) >= 20000, true);

    // Mark the normalized policy dirty without changing its values.
    w.document.getElementById("normal_seconds").dispatchEvent(new w.Event("input", { bubbles: true }));
    w.document.getElementById("saveSettingsBtn").click();
    await waitFor(() => calls.some(call => call.type === "config.save"), 1500);
    await sleep(30);
    assert.equal(config.policy_version, 2);
    assert.equal(config.auto_pause, true);
    assert.equal(config.auto_recover, true);
    assert.equal(config.quarantine_seconds, 300);
    assert.equal(config.daily_requests >= 20000, true);
    assert.equal(Array.isArray(config.group_ids), true);
    assert.equal(config.group_ids.length, 0);
  } finally {
    cleanup(dom);
  }
});

test("API Key accounts are added and removed only through the console", async () => {
  const { dom, w, config, calls } = await setup();
  try {
    const apiRow = row(w, 10, "apiKeyBody");
    assert.ok(apiRow);
    assert.match(apiRow.textContent, /未添加/);
    const add = buttonText(apiRow, "添加监测");
    assert.ok(add);
    assert.equal(add.disabled, false);
    add.click();
    await waitFor(() => (config.targets || []).some(target => Number(target.account_id) === 10), 1500);
    await sleep(30);

    const target = config.targets.find(item => Number(item.account_id) === 10);
    assert.equal(target.enabled, true);
    assert.equal(target.model, "gpt-6.1-sol");
    assert.equal(target.expected, "gpt-6-astra");
    assert.equal(config.policy_version, 2);
    assert.ok(calls.some(call => call.type === "config.save"));

    await waitFor(() => buttonText(row(w, 10, "apiKeyBody"), "移除监测"), 1000);
    buttonText(row(w, 10, "apiKeyBody"), "移除监测").click();
    await waitFor(() => !(config.targets || []).some(target => Number(target.account_id) === 10), 1500);
    await sleep(30);
    assert.match(row(w, 10, "apiKeyBody").textContent, /未添加/);
  } finally {
    cleanup(dom);
  }
});

test("API Key targets are blocked from the console while the credential bridge is missing", async () => {
  const { dom, w } = await setup({
    state: { api_bridge_ready: false, api_bridge_state: "missing", api_bridge_message: "尚未安装本机 API 桥接" },
  });
  try {
    const add = buttonText(row(w, 10, "apiKeyBody"), "添加监测");
    assert.ok(add);
    assert.equal(add.disabled, true);
    assert.match(w.document.getElementById("apiBridgeNotice").textContent, /未就绪/);
  } finally {
    cleanup(dom);
  }
});

test("external pauses render as skipped and are not adopted as plugin-owned pauses", async () => {
  const { dom, w, state } = await setup();
  try {
    state.accounts.push({
      id: 4, name: "Delta External", type: "oauth", status: "active", schedulable: false, supported: true,
      plan_type: "plus", suggested_model: "gpt-6.1-terra", suggested_expected: "gpt-6.1-terra",
    });
    w.document.getElementById("refreshBtn").click();
    await waitFor(() => row(w, 4), 1500);
    await sleep(20);
    const external = row(w, 4);
    assert.match(external.textContent, /宿主暂停/);
    assert.match(external.textContent, /将跳过/);
    assert.match(external.textContent, /非本插件暂停/);
    assert.equal(external.querySelector(".status-pill.held"), null);
  } finally {
    cleanup(dom);
  }
});

test("run-now saves a manual request and acknowledges the queue receipt", async () => {
  const { dom, w, config, calls, state } = await setup();
  try {
    w.document.getElementById("runBtn").click();
    await waitFor(() => config.manual_request_id, 1500);
    await waitFor(() => calls.some(call => call.type === "config.test"), 1500);
    await waitFor(() => state.manual_request?.accepted === true, 1500);
    await sleep(30);
    assert.equal(config.stop_request_id, "");
    assert.equal(state.manual_request.id, config.manual_request_id);
    assert.match(w.document.getElementById("runBtn").textContent, /检测中/);
  } finally {
    cleanup(dom);
  }
});

test("fresh configurations do not force an unwritable data directory", async () => {
  const { dom, w, calls } = await setup({ config: { data_dir: "" } });
  try {
    assert.equal(w.document.getElementById("data_dir").value, "");
    w.document.getElementById("normal_seconds").dispatchEvent(new w.Event("input", { bubbles: true }));
    w.document.getElementById("saveSettingsBtn").click();
    await waitFor(() => calls.some(call => call.type === "config.save"), 1500);
    await sleep(30);
    const saved = calls.find(call => call.type === "config.save");
    assert.ok(saved);
    assert.equal(Object.prototype.hasOwnProperty.call(saved.config, "data_dir"), false);
  } finally {
    cleanup(dom);
  }
});

test("the state directory remains explicit and editable when changing hosts", async () => {
  const { dom, w, calls } = await setup();
  try {
    const input = w.document.getElementById("data_dir");
    assert.equal(input.value, "/app/data/sub2api-account-guard");
    input.value = "/opt/sub2api/data/sub2api-account-guard";
    input.dispatchEvent(new w.Event("input", { bubbles: true }));
    w.document.getElementById("saveSettingsBtn").click();
    await waitFor(() => calls.some(call => call.type === "config.save"), 1500);
    await sleep(30);
    const saved = calls.find(call => call.type === "config.save");
    assert.equal(saved.config.data_dir, "/opt/sub2api/data/sub2api-account-guard");
  } finally {
    cleanup(dom);
  }
});

test("untrusted account names render as text and the console never displays the admin key", async () => {
  const { dom, w } = await setup({
    state: {
      accounts: [{
        id: 1, name: "<img src=x onerror=alert(1)>", type: "oauth", status: "active", schedulable: true,
        supported: true, plan_type: "plus", suggested_model: "gpt-6.1-terra", suggested_expected: "gpt-6.1-terra",
      }],
      targets: [{ account_id: 1, model: "gpt-6.1-terra", expected: "gpt-6.1-terra", enabled: true }],
      state: { version: 1, records: {}, events: [], audit_events: [], activity_events: [] },
    },
  });
  try {
    assert.equal(w.document.querySelectorAll("#oauthBody img").length, 0);
    assert.match(w.document.getElementById("oauthBody").textContent, /<img src=x onerror=alert\(1\)>/);
    assert.equal(w.document.body.textContent.includes("test-secret-key"), false);
  } finally {
    cleanup(dom);
  }
});
