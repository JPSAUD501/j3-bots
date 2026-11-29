// SPDX-License-Identifier: AGPL-3.0-or-later
import { MCP_APPS_PROTOCOL_VERSION } from "@j3-bots/contracts";

/**
 * What a bot app's document runs before the bot's own markup (decision
 * 0129): `window.j3`, the app's whole interface to J3 Bots, over the MCP Apps
 * extension's messages to the frame's parent. It initializes the app
 * (`ui/initialize`), reports its height, answers teardown, takes the theme,
 * and keeps the app's records as the host sends them (`j3/data/*`).
 * `docs/architecture/clients.md`, "Bot apps", describes the interface; the
 * bot's own instructions (`packages/prompts`) teach it.
 *
 * Plain script, run as the page's first: it takes the parent and the
 * built-ins it needs before the bot's markup can replace them.
 */
export const BOT_APP_PRELUDE = `(function () {
  "use strict";
  var parent = window.parent, own = window, P = Promise, freeze = Object.freeze;
  var post = function (message) { parent.postMessage(message, "*"); };
  var next = 0, waiting = new Map();
  var request = function (method, params) {
    var id = "j3-" + (++next);
    return new P(function (resolve, reject) {
      waiting.set(id, { resolve: resolve, reject: reject });
      post({ jsonrpc: "2.0", id: id, method: method, params: params });
    });
  };
  var notify = function (method, params) { post({ jsonrpc: "2.0", method: method, params: params }); };

  var root = document.documentElement;
  var theme = "light", themeListeners = new Set();
  var applyContext = function (context) {
    if (!context || typeof context !== "object") return;
    var styles = context.styles && context.styles.variables;
    if (styles && typeof styles === "object") {
      for (var name in styles) if (typeof styles[name] === "string") root.style.setProperty(name, styles[name]);
    }
    if (context.theme === "light" || context.theme === "dark") {
      root.setAttribute("data-theme", context.theme);
      root.style.colorScheme = context.theme;
      if (context.theme !== theme) {
        theme = context.theme;
        themeListeners.forEach(function (listener) { listener(theme); });
      }
    }
  };

  var app = null, viewer = null, collections = {}, status = "offline", statusListeners = new Set();
  var records = new Map(), listeners = new Map(), sorted = new Map();
  var setStatus = function (next) {
    if (next !== "live" && next !== "offline" && next !== "read-only") return;
    if (next === "read-only" && app && app.writable) app = freeze({ id: app.id, name: app.name, version: app.version, writable: false });
    if (next === status) return;
    status = next;
    statusListeners.forEach(function (listener) { listener(status); });
  };

  var deepFreeze = function (record) {
    freeze(record.fields); freeze(record.createdBy); freeze(record.updatedBy);
    return freeze(record);
  };
  var system = { createdAt: true, updatedAt: true };
  var valueOf = function (record, field) {
    if (system[field]) return Date.parse(record[field]);
    var value = record.fields[field];
    return value === undefined ? null : value;
  };
  var compare = function (order) {
    return function (a, b) {
      if (order) {
        var x = valueOf(a, order.field), y = valueOf(b, order.field);
        if (x === null && y !== null) return 1;
        if (y === null && x !== null) return -1;
        if (x !== null && y !== null && x !== y) {
          var by = typeof x === "string" && typeof y === "string" ? x.localeCompare(y) : x < y ? -1 : x > y ? 1 : 0;
          if (by !== 0) return order.direction === "desc" ? -by : by;
        }
      }
      var made = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      return made !== 0 ? made : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    };
  };
  var listOf = function (collection) {
    var list = sorted.get(collection);
    if (list) return list;
    list = [];
    records.forEach(function (record) { if (record.collection === collection) list.push(record); });
    var spec = collections[collection];
    list.sort(compare(spec && spec.order));
    list = freeze(list);
    sorted.set(collection, list);
    return list;
  };
  var tell = function (touched, change) {
    touched.forEach(function (collection) {
      var each = listeners.get(collection);
      if (!each) return;
      var list = listOf(collection), told = change && change.collection === collection ? change.value : null;
      each.forEach(function (listener) { listener(list, told); });
    });
  };

  var J3WriteError = function (detail, reason) {
    var error = new Error(detail);
    error.name = "J3WriteError";
    error.reason = reason;
    error.detail = detail;
    return error;
  };
  var write = function (ops) {
    return request("j3/data/write", { ops: ops }).then(function (result) {
      return freeze({ records: freeze(result.records.map(deepFreeze)), removed: freeze(result.removed) });
    }, function (error) {
      var reason = error && error.data && typeof error.data.reason === "string" ? error.data.reason : null;
      var detail = error && typeof error.message === "string" ? error.message : "The write did not apply.";
      throw reason === null ? new Error(detail) : J3WriteError(detail, reason);
    });
  };
  var newId = function () {
    var bytes = new Uint8Array(16), id = "rec_";
    crypto.getRandomValues(bytes);
    for (var i = 0; i < bytes.length; i++) id += (bytes[i] % 36).toString(36);
    return id;
  };
  var first = function (result) { return result.records[0]; };
  var withRev = function (op, options) {
    if (options && typeof options.ifRev === "number") op.ifRev = options.ifRev;
    return op;
  };

  var handles = new Map();
  var collection = function (name) {
    var known = handles.get(name);
    if (known) return known;
    var handle = freeze({
      name: name,
      records: function () { return listOf(name); },
      get: function (id) {
        var record = records.get(id);
        return record && record.collection === name ? record : null;
      },
      subscribe: function (listener) {
        var each = listeners.get(name) || new Set();
        listeners.set(name, each);
        var entry = function (list, change) { listener(list, change); };
        each.add(entry);
        if (app !== null) listener(listOf(name), null);
        return function () { each.delete(entry); };
      },
      create: function (fields) {
        return write([{ op: "create", collection: name, id: newId(), fields: fields || {} }]).then(first);
      },
      update: function (id, fields, options) {
        return write([withRev({ op: "patch", id: id, fields: fields || {} }, options)]).then(first);
      },
      increment: function (id, field, by) {
        return write([{ op: "increment", id: id, field: field, by: by === undefined ? 1 : by }]).then(first);
      },
      remove: function (id, options) {
        return write([withRev({ op: "remove", id: id }, options)]).then(function () {});
      }
    });
    handles.set(name, handle);
    return handle;
  };

  var changed = function (params) {
    var touched = new Set(), placed = new Map();
    (params.remove || []).forEach(function (id) {
      var was = records.get(id);
      if (!was) return;
      touched.add(was.collection);
      placed.set(id, was.collection);
      records.delete(id);
    });
    (params.upsert || []).forEach(function (record) {
      var was = records.get(record.id);
      if (was) touched.add(was.collection);
      touched.add(record.collection);
      placed.set(record.id, record.collection);
      records.set(record.id, deepFreeze(record));
    });
    touched.forEach(function (name) { sorted.delete(name); });
    var change = params.change, which = null;
    if (change && typeof change === "object" && placed.has(change.id)) {
      which = {
        collection: placed.get(change.id),
        value: freeze({
          kind: change.kind, id: change.id, by: change.by ? freeze(change.by) : null,
          local: change.local === true, fields: freeze(change.fields || {})
        })
      };
    }
    tell(touched, which);
  };

  var ready, settle;
  ready = new P(function (resolve) { settle = resolve; });

  own.addEventListener("message", function (event) {
    if (event.source !== parent) return;
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === undefined && message.id !== undefined) {
      var wait = waiting.get(message.id);
      if (!wait) return;
      waiting.delete(message.id);
      if (message.error) wait.reject(message.error); else wait.resolve(message.result);
      return;
    }
    if (typeof message.method !== "string") return;
    if (message.id !== undefined) {
      if (message.method === "ui/resource-teardown" || message.method === "ping") post({ jsonrpc: "2.0", id: message.id, result: {} });
      else post({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
      return;
    }
    var params = message.params || {};
    if (message.method === "ui/notifications/host-context-changed") applyContext(params);
    else if (message.method === "j3/data/changed") changed(params);
    else if (message.method === "j3/data/status") setStatus(params.status);
  });

  var reportSize = function () {
    var last = -1, queued = false;
    var measure = function () {
      queued = false;
      var height = Math.ceil(root.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      notify("ui/notifications/size-changed", { height: height });
    };
    var schedule = function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(measure);
    };
    if (typeof ResizeObserver === "function") {
      var observer = new ResizeObserver(schedule);
      observer.observe(root);
      if (document.body) observer.observe(document.body);
      else document.addEventListener("DOMContentLoaded", function () { if (document.body) observer.observe(document.body); });
    }
    own.addEventListener("load", schedule);
    schedule();
  };

  request("ui/initialize", {
    protocolVersion: ${JSON.stringify(MCP_APPS_PROTOCOL_VERSION)},
    appInfo: { name: "j3-bots-app", version: "1" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen", "pip"] }
  }).then(function (result) {
    applyContext(result && result.hostContext);
    notify("ui/notifications/initialized", {});
    reportSize();
    return request("j3/data/subscribe", {});
  }).then(function (state) {
    app = freeze(state.app);
    viewer = freeze(state.viewer);
    collections = state.collections || {};
    (state.records || []).forEach(function (record) { records.set(record.id, deepFreeze(record)); });
    setStatus(state.status);
    settle();
    var names = new Set();
    listeners.forEach(function (each, name) { names.add(name); });
    tell(names, null);
  });

  var j3 = freeze({
    ready: ready,
    get app() { return app; },
    get viewer() { return viewer; },
    get theme() { return theme; },
    get status() { return status; },
    onTheme: function (listener) { themeListeners.add(listener); return function () { themeListeners.delete(listener); }; },
    onStatus: function (listener) { statusListeners.add(listener); return function () { statusListeners.delete(listener); }; },
    collection: collection,
    write: write,
    ask: function (text) {
      return request("ui/message", { role: "user", content: [{ type: "text", text: String(text) }] }).then(function () { return true; }, function () { return false; });
    },
    openLink: function (url) {
      return request("ui/open-link", { url: String(url) }).then(function () { return true; }, function () { return false; });
    }
  });
  Object.defineProperty(own, "j3", { value: j3, writable: false, configurable: false, enumerable: true });
})();`;
