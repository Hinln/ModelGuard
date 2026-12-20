"use strict";
(() => {
  function validOrigin(value) {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.origin : "";
    } catch {
      return "";
    }
  }

  const hash = new URLSearchParams(location.hash.slice(1));
  const token = hash.get("bridge_token") || "";
  let parentOrigin = validOrigin(location.ancestorOrigins?.[0]) ||
    validOrigin(hash.get("parent_origin")) ||
    validOrigin(document.referrer);
  const pending = new Map();

  function newId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return "mg-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }

  function postHost(payload) {
    parent.postMessage(payload, parentOrigin || "*");
  }

  function send(type, payload = {}) {
    if (!token || parent === window) {
      return Promise.reject(new Error("请在 Sub2API 插件管理页打开此页面"));
    }
    const id = newId();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("宿主响应超时"));
      }, ["config.save", "config.test"].includes(type) ? 120000 : 20000);
      pending.set(id, { resolve, reject, timer });
      postHost({ source: "sub2api-plugin-ui", bridge_token: token, type, request_id: id, ...payload });
    });
  }

  window.addEventListener("message", event => {
    const message = event.data;
    if (event.source !== parent || !message || message.source !== "sub2api-plugin-host" || message.bridge_token !== token) return;
    if (parentOrigin && event.origin !== parentOrigin) return;
    const request = pending.get(message.request_id);
    if (!request) return;
    if (!parentOrigin) parentOrigin = validOrigin(event.origin);
    clearTimeout(request.timer);
    pending.delete(message.request_id);
    if (message.ok) {
      request.resolve(message);
    } else {
      const error = message.error;
      const fallback = message.result?.message || "宿主拒绝了请求";
      request.reject(new Error(typeof error === "string" ? error : fallback));
    }
  });

  function snapshot(result) {
    const value = result?.status_json;
    if (!value) throw new Error(result?.message || "插件未运行，请在宿主中启用插件");
    const status = typeof value === "string" ? JSON.parse(value) : value;
    if (!status || typeof status !== "object" || Array.isArray(status)) {
      throw new Error("监测状态格式异常，请重试");
    }
    return status;
  }

  window.MG = { token, send, snapshot, postHost, newId, validOrigin };
})();
