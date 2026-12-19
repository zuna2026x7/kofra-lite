import { ApiError, OS, api, appTile, compact, date, emptyState, esc, icon, lineChart, osLabel, storeOrigin, timeAgo, toast, url } from "/assets/ui.js";

// Sessions are the headline series, so they carry the brand colour; users is context, so it's
// neutral and dashed; errors use the danger colour because that's what they are.
const COLORS = { sessions: "var(--kofra-color-primary)", users: "var(--kofra-color-muted)", errors: "var(--c-danger)" };

/** Colour only when it needs attention: under 99% is a warning, under 95% is a problem. */
const crashTone = (v) => (v == null || v >= 0.99 ? "" : v >= 0.95 ? "warn" : "bad");

// One time switch for the whole page: usage, errors and installs all follow it.
const RANGES = [["24h", "24 hours", "last 24 hours"], ["7d", "7 days", "last 7 days"], ["30d", "30 days", "last 30 days"], ["90d", "90 days", "last 90 days"], ["1y", "1 year", "last 12 months"]];

export async function render(view, ctx, [slug]) {
  const app = await api(`/api/v1/apps/${slug}`);
  if (!app.canManage) throw new ApiError(404, {});
  ctx.setTitle(`Insights · ${app.name}`);
  ctx.setCrumbs([["My apps", "/my-apps"], [app.name, `/apps/${slug}`], ["Insights"]], { showPublish: false });
  let range = "30d";
  let issueStatus = "open";
  let { key } = await api(`/api/v1/apps/${slug}/telemetry/key`);
  let alerts = await api(`/api/v1/apps/${slug}/telemetry/alerts`);

  view.innerHTML = `
    <div class="page-head">
      <div class="manage-head">${appTile(app, "lg")}<div><h1>${esc(app.name)} insights</h1><p>Live usage, errors and crashes reported by the app itself.</p></div></div>
      <div class="head-actions">
        <span class="live-pill" id="live" hidden><i></i>Live</span>
        <div class="segmented seg-inline" role="radiogroup" aria-label="Time range">
          ${RANGES.map(([v, l]) => `<label><input type="radio" name="range" value="${v}" ${v === range ? "checked" : ""}>${l}</label>`).join("")}
        </div>
      </div>
    </div>
    <div id="body"></div>
    <section class="card panel" id="installs" style="margin-top:var(--s-6)"></section>
    <section class="card panel" id="setup" style="margin-top:var(--s-6)"></section>`;
  const $ = (id) => view.querySelector(`#${id}`);

  /* ---------- setup: key and SDK snippets ---------- */
  function renderSetup() {
    const server = storeOrigin;
    const k = key ?? "kti_…";
    $("setup").innerHTML = `
      <div class="panel-head"><h2>${key ? "Connect your app" : "Turn on telemetry"}</h2>
        <p>Add the SDK to ${esc(app.name)} with this app's ingest key. The key can only send data, so it's safe to ship inside the app.</p></div>
      ${key ? `<div class="key-row"><code id="key">${esc(key)}</code>
          <button class="btn btn-secondary btn-sm" type="button" data-copy-key>${icon("copy")}<span>Copy</span></button>
          <button class="btn btn-ghost btn-sm" type="button" data-rotate>${icon("refresh-cw")}<span>Replace key</span></button></div>
        <label class="switch-row"><input type="checkbox" id="alerts" ${alerts.email ? "checked" : ""}><span><b>Email me when something new goes wrong</b><span class="help">${alerts.mailConfigured ? "A new crash or error, or one you resolved coming back. At most one email every ten minutes." : "Email isn't set up for this store yet, so nothing is sent. An admin can add it under Settings."}</span></span></label>
        <div class="tabs" role="tablist">${["JavaScript", "Python", ".NET", "C++", "HTTP"].map((t, i) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${i === 0}">${t}</button>`).join("")}</div>
        <pre class="code" data-panel="JavaScript"><code>// Browser, Node.js or Electron. Copy kofra-telemetry.js from ${server}/assets/sdk/kofra-telemetry.js
import { init, track, captureException } from "./kofra-telemetry.js";

init({ server: "${server}", key: "${k}", version: "1.4.0" });   // reports crashes automatically
track("export.completed", { rows: 1200 });                      // your own events
try { risky(); } catch (err) { captureException(err); }</code></pre>
        <pre class="code" data-panel="Python" hidden><code># pip install requests is not needed; copy kofra_telemetry.py from ${server}/assets/sdk/kofra_telemetry.py
import kofra_telemetry as kofra

kofra.init(server="${server}", key="${k}", version="1.4.0")   # reports uncaught exceptions
kofra.track("export.completed", rows=1200)
try:
    risky()
except Exception as e:
    kofra.capture_exception(e)</code></pre>
        <pre class="code" data-panel=".NET" hidden><code>// .NET 6+. Add kofra-telemetry.cs from ${server}/assets/sdk/kofra-telemetry.cs to your project
Kofra.Telemetry.Init("${server}", "${k}", "1.4.0");           // reports unhandled exceptions
Kofra.Telemetry.Track("export.completed", new { rows = 1200 });
try { Risky(); } catch (Exception ex) { Kofra.Telemetry.CaptureException(ex); }</code></pre>
        <pre class="code" data-panel="C++" hidden><code>// C++17 with libcurl. Copy kofra_telemetry.hpp from ${server}/assets/sdk/kofra_telemetry.hpp
#include "kofra_telemetry.hpp"

kofra::init("${server}", "${k}", "1.4.0");                    // reports std::terminate as a crash
kofra::track("export.completed", {{"rows", 1200}, {"format", "csv"}});
try { risky(); } catch (const std::exception&amp; e) { kofra::capture_exception(e); }</code></pre>
        <pre class="code" data-panel="HTTP" hidden><code>curl -X POST ${server}/ingest/v1/events \\
  -H "content-type: application/json" -H "x-kofra-key: ${k}" \\
  -d '{"events":[{"type":"session","deviceId":"…","sessionId":"…","version":"1.4.0","os":"windows"},
                 {"type":"crash","name":"NullReferenceException","message":"…","stack":"…"}]}'</code></pre>
        <p class="help">Each event can carry <code>type</code> (session, event, error, crash), <code>name</code>, <code>message</code>, <code>stack</code>, <code>version</code>, <code>os</code>, <code>arch</code>, <code>deviceId</code>, <code>sessionId</code> and <code>props</code>. Examples for Go and firmware are in the <a class="text-link" href="https://vineetjk.github.io/kofra/telemetry/http" target="_blank" rel="noopener">telemetry docs</a>.</p>`
      : `<button class="btn btn-primary" type="button" data-rotate>${icon("key-round")}<span>Create an ingest key</span></button>`}`;
  }
  $("setup").addEventListener("change", async (e) => {
    if (e.target.id !== "alerts") return;
    try { alerts = { ...alerts, ...(await api(`/api/v1/apps/${slug}/telemetry/alerts`, { method: "PUT", body: { email: e.target.checked } })) }; toast(alerts.email ? "You'll get alert emails" : "Alert emails off"); }
    catch (err) { e.target.checked = !e.target.checked; toast(err.message, "error"); }
  });
  $("setup").addEventListener("click", async (e) => {
    const tab = e.target.closest("[data-tab]");
    if (tab) {
      $("setup").querySelectorAll("[data-tab]").forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      $("setup").querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== tab.dataset.tab));
    }
    if (e.target.closest("[data-copy-key]")) navigator.clipboard.writeText(key).then(() => toast("Key copied"));
    if (e.target.closest("[data-rotate]")) {
      if (key && !confirm("Replace the key? Versions of the app using the current key stop reporting.")) return;
      key = (await api(`/api/v1/apps/${slug}/telemetry/key`, { method: "POST" })).key;
      renderSetup();
      load();
      toast("Ingest key ready");
    }
  });

  /* ---------- installs: counted by the store, whether or not the app sends telemetry ---------- */
  async function loadInstalls() {
    const asked = range;
    const s = await api(`/api/v1/apps/${slug}/installs?range=${asked}`);
    if (asked !== range) return; // a newer choice won
    const label = RANGES.find(([v]) => v === s.range)[2];
    const per = s.step;
    const when = (d) => per === "hour" ? new Date(`${d}:00`).toLocaleTimeString("en", { hour: "numeric" }) : `${per === "week" ? "Week of " : ""}${date(d)}`;
    const max = Math.max(1, ...s.series.map((d) => d.n));
    const vTotal = s.versions.reduce((n, v) => n + v.installs, 0) || 1;
    const oTotal = s.platforms.reduce((n, o) => n + o.installs, 0) || 1;
    $("installs").innerHTML = `
      <div class="panel-head panel-head-row installs-head"><div><h2>Installs</h2><p>Every download from the store, ${esc(label)}. Counted whether or not the app sends telemetry.</p></div>
        <div class="head-actions">
          <a class="btn btn-secondary btn-sm" href="${url(`/api/v1/apps/${slug}/installs.csv?range=${s.range}`)}" download>${icon("download")}<span>Export CSV</span></a>
        </div></div>
      <div class="kpis kpis-3">
        <div class="kpi"><span>Installs</span><b class="num">${compact(s.totals.installs)}</b><small>${esc(label)}</small></div>
        <div class="kpi"><span>People</span><b class="num">${compact(s.totals.people)}</b><small>signed in when they installed</small></div>
        <div class="kpi"><span>All time</span><b class="num">${compact(s.totals.allTime)}</b><small>installs</small></div>
      </div>
      <div class="bars tall" role="img" aria-label="${s.totals.installs} installs, ${esc(label)}">${s.series.map((d) => `<span style="--h:${Math.round((d.n / max) * 100)}%" title="${esc(when(d.day))}: ${d.n}"></span>`).join("")}</div>
      <div class="bars-axis"><span>${esc(s.series[0] ? when(s.series[0].day).replace("Week of ", "") : "")}</span><span>${per === "hour" ? "Now" : per === "week" ? "This week" : "Today"}</span></div>
      <div class="installs-split">
        <div><h3>By version</h3>${s.versions.length ? `<div class="table-wrap"><table class="compact">
          <thead><tr><th>Version</th><th class="right">Installs</th><th class="right">People</th><th>Share</th></tr></thead>
          <tbody>${s.versions.map((v) => `<tr><td><span class="ver">${esc(v.version)}</span>${v.state === "published" ? "" : ` <span class="badge">${esc(v.state.replace("_", " "))}</span>`}</td>
            <td class="right num">${compact(v.installs)}</td><td class="right num text-muted">${compact(v.people)}</td>
            <td><div class="meter"><span style="width:${(v.installs / vTotal) * 100}%"></span></div></td></tr>`).join("")}</tbody></table></div>`
          : `<p class="text-muted">No installs ${esc(label)}.</p>`}</div>
        <div><h3>By platform</h3><ul class="meter-list">${s.platforms.length ? s.platforms.map((o) => `<li>${icon((OS[o.os] ?? OS.any).icon, "icon-sm")}<span>${esc(osLabel(o.os))}</span>
          <div class="meter"><span style="width:${(o.installs / oTotal) * 100}%"></span></div><span class="num text-muted">${Math.round((o.installs / oTotal) * 100)}%</span></li>`).join("") : `<li class="text-muted">No installs ${esc(label)}</li>`}</ul></div>
      </div>`;
  }
  loadInstalls();

  /* ---------- dashboard ---------- */
  async function load() {
    const s = await api(`/api/v1/apps/${slug}/telemetry/summary?range=${range}`);
    const t = s.totals;
    const labels = s.series.map((p) => (range === "24h" ? new Date(p.t).toLocaleTimeString("en", { hour: "numeric" }) : new Date(p.t).toLocaleDateString("en", { month: "short", day: "numeric" })));
    const crashFree = s.crashFreeSessions == null ? "–" : `${(s.crashFreeSessions * 100).toFixed(s.crashFreeSessions > 0.99 ? 2 : 1)}%`;
    const empty = !t.sessions && !t.events && !t.errors && !t.crashes;
    $("body").innerHTML = `
      <div class="kpis kpis-5">
        <div class="card kpi"><span><i class="pulse"></i>Active now</span><b class="num" id="active-now">${t.activeNow}</b><small>devices, last 5 minutes</small></div>
        <div class="card kpi"><span>Users</span><b class="num">${compact(t.users)}</b><small>distinct devices</small></div>
        <div class="card kpi"><span>Sessions</span><b class="num">${compact(t.sessions)}</b><small>${compact(t.events)} events</small></div>
        <div class="card kpi"><span>Crash-free sessions</span><b class="num ${crashTone(s.crashFreeSessions)}">${crashFree}</b><small>${compact(t.crashes)} crashes</small></div>
        <div class="card kpi"><span>Errors</span><b class="num">${compact(t.errors)}</b><small>handled errors reported</small></div>
      </div>
      ${empty ? `<div class="card">${emptyState("chart-column", key ? "Waiting for data" : "No data yet", key ? "Once a version of the app with the SDK runs, sessions and crashes appear here within seconds." : "Create an ingest key below and add the SDK to your app.")}</div>` : `
      <div class="insights-grid">
        <section class="card panel span-2"><div class="panel-head"><h2>Activity</h2></div>
          ${lineChart([
            { label: "Sessions", values: s.series.map((p) => p.sessions), color: COLORS.sessions },
            { label: "Users", values: s.series.map((p) => p.users), color: COLORS.users, dashed: true },
            { label: "Errors and crashes", values: s.series.map((p) => p.errors), color: COLORS.errors },
          ], labels)}
        </section>
        <section class="card panel span-2" id="health"><div class="panel-head"><h2>Release health</h2><p>How each version is doing, newest first</p></div><div id="health-body"></div></section>
        <section class="card panel"><div class="panel-head"><h2>Platforms</h2></div>
          <ul class="meter-list">${s.byOs.map((o) => { const tot = s.byOs.reduce((n, x) => n + x.users, 0) || 1; return `<li>${icon((OS[o.os] ?? OS.any).icon, "icon-sm")}<span>${esc(osLabel(o.os) === "All platforms" ? o.os : osLabel(o.os))}</span><div class="meter"><span style="width:${(o.users / tot) * 100}%"></span></div><span class="num text-muted">${o.users}</span></li>`; }).join("")}</ul>
        </section>
        <section class="card panel"><div class="panel-head"><h2>Top events</h2></div>
          ${s.topEvents.length ? `<table class="compact"><thead><tr><th>Event</th><th class="right">Count</th><th class="right">Users</th></tr></thead>
          <tbody>${s.topEvents.map((e) => `<tr><td class="mono">${esc(e.name ?? "–")}</td><td class="right num">${compact(e.count)}</td><td class="right num">${compact(e.users)}</td></tr>`).join("")}</tbody></table>` : `<p class="text-muted">Call <code>track("name")</code> to count what people do.</p>`}
        </section>
        <section class="card panel"><div class="panel-head"><h2>Live</h2><p>Events as they arrive</p></div><p class="feed-empty" id="feed-empty">Waiting for events…</p><ul class="feed" id="feed"></ul></section>
      </div>`}
      <section class="section issues-section">
        <div class="section-head"><h2>Issues</h2>
          <div class="segmented seg-inline" role="radiogroup" aria-label="Issue status">
            ${[["open", "Open"], ["resolved", "Resolved"], ["ignored", "Ignored"]].map(([v, l]) => `<label><input type="radio" name="istatus" value="${v}" ${v === issueStatus ? "checked" : ""}>${l}</label>`).join("")}
          </div></div>
        <div class="card" id="issues"></div>
      </section>`;
    loadIssues();
    if (!empty) { loadHealth(); startLive(); }
  }

  async function loadHealth() {
    const { items } = await api(`/api/v1/apps/${slug}/telemetry/releases?range=${range === "24h" ? "24h" : range}`);
    const pct = (v) => (v == null ? "–" : `${(v * 100).toFixed(v > 0.99 ? 2 : 1)}%`);
    $("health-body").innerHTML = items.length
      ? `<table class="compact"><thead><tr><th>Version</th><th>Adoption</th><th class="right">Sessions</th><th class="right">Crash-free sessions</th><th class="right">Crash-free users</th><th class="right">New issues</th><th>First seen</th></tr></thead>
        <tbody>${items.map((v) => `<tr><td class="ver">${esc(v.version)}</td>
          <td><div class="meter meter-inline"><span style="width:${Math.round(v.adoption * 100)}%"></span></div> <span class="num text-muted">${Math.round(v.adoption * 100)}% · ${compact(v.users)}</span></td>
          <td class="right num">${compact(v.sessions)}</td>
          <td class="right num ${crashTone(v.crashFreeSessions)}">${pct(v.crashFreeSessions)}</td>
          <td class="right num ${crashTone(v.crashFreeUsers)}">${pct(v.crashFreeUsers)}</td>
          <td class="right num ${v.newIssues ? "warn" : ""}">${v.newIssues}</td>
          <td class="text-muted">${esc(timeAgo(v.firstSeen))}</td></tr>`).join("")}</tbody></table>
        <p class="help">Crash-free numbers need the app to send a session when it starts, which <code>init</code> does.</p>`
      : `<p class="text-muted">No versions reported in this period.</p>`;
  }

  async function loadIssues() {
    const { items } = await api(`/api/v1/apps/${slug}/issues?status=${issueStatus}`);
    $("issues").innerHTML = items.length
      ? `<ul class="issues">${items.map((i) => `<li data-issue="${i.id}">
          <button class="issue-row" type="button" aria-expanded="false">
            <span class="badge badge-dot ${i.kind === "crash" ? "badge-danger" : "badge-warning"}">${i.kind === "crash" ? "Crash" : "Error"}</span>
            <span class="issue-title"><b>${esc(i.title)}</b><span class="mono">${esc(i.culprit ?? "")}</span></span>
            <span class="issue-meta"><span class="num">${compact(i.count)} ${i.count === 1 ? "event" : "events"} · ${compact(i.users)} ${i.users === 1 ? "user" : "users"}</span><span class="text-muted">${esc(timeAgo(i.lastSeen))}${i.lastVersion ? ` · ${esc(i.lastVersion)}` : ""}</span></span>
          </button><div class="issue-detail" hidden></div></li>`).join("")}</ul>`
      : emptyState("circle-check", issueStatus === "open" ? "No open issues" : `No ${issueStatus} issues`, issueStatus === "open" ? "Crashes and errors your app reports show up here, grouped by cause." : "");
  }

  $("body").addEventListener("change", (e) => {
    if (e.target.name === "istatus") { issueStatus = e.target.value; loadIssues(); }
  });
  view.querySelector(".head-actions").addEventListener("change", (e) => {
    if (e.target.name === "range") { range = e.target.value; load(); loadInstalls(); }
  });
  $("body").addEventListener("click", async (e) => {
    const row = e.target.closest(".issue-row");
    if (row) {
      const li = row.closest("[data-issue]");
      const detail = li.querySelector(".issue-detail");
      const open = row.getAttribute("aria-expanded") !== "true";
      row.setAttribute("aria-expanded", String(open));
      detail.hidden = !open;
      if (open && !detail.dataset.loaded) {
        const d = await api(`/api/v1/apps/${slug}/issues/${li.dataset.issue}`);
        detail.dataset.loaded = "1";
        detail.innerHTML = `
          <div class="issue-facts"><span>First seen ${esc(date(d.firstSeen))} in ${esc(d.firstVersion ?? "?")}</span><span>Last seen ${esc(timeAgo(d.lastSeen))} in ${esc(d.lastVersion ?? "?")}</span>
            <span>By version: ${d.byVersion.map((v) => `${esc(v.version)} (${v.count})`).join(", ")}</span></div>
          ${d.stack ? `<pre class="code stack">${esc(d.stack)}</pre>` : ""}
          <table class="compact"><thead><tr><th>When</th><th>Version</th><th>Platform</th><th>Message</th></tr></thead><tbody>
            ${d.recent.map((r) => `<tr><td class="text-muted">${esc(timeAgo(r.at))}</td><td class="ver">${esc(r.version ?? "")}</td><td>${esc([r.os, r.arch].filter(Boolean).join(" · "))}</td><td class="msg">${esc(r.message ?? "")}</td></tr>`).join("")}</tbody></table>
          <div class="form-actions">${["open", "resolved", "ignored"].filter((s) => s !== d.status).map((s) => `<button class="btn ${s === "resolved" ? "btn-primary" : "btn-secondary"} btn-sm" type="button" data-status="${s}">${{ open: "Reopen", resolved: "Mark resolved", ignored: "Ignore" }[s]}</button>`).join("")}</div>`;
      }
    }
    const st = e.target.closest("[data-status]");
    if (st) {
      const id = st.closest("[data-issue]").dataset.issue;
      await api(`/api/v1/apps/${slug}/issues/${id}`, { method: "PATCH", body: { status: st.dataset.status } });
      toast(st.dataset.status === "resolved" ? "Marked resolved. It reopens if it happens again." : "Updated");
      loadIssues();
    }
  });

  /* ---------- live stream ---------- */
  let source;
  function startLive() {
    if (source) return;
    source = new EventSource(`/api/v1/apps/${slug}/telemetry/live`);
    source.onopen = () => { $("live").hidden = false; };
    source.onerror = () => { $("live").hidden = true; };
    source.onmessage = (m) => {
      if (!view.isConnected) return source.close();
      const ev = JSON.parse(m.data);
      const feed = view.querySelector("#feed");
      if (!feed) return;
      view.querySelector("#feed-empty")?.remove();
      const li = document.createElement("li");
      li.className = `feed-${ev.type}`;
      const what = ev.type === "event" ? `<code>${esc(ev.name ?? "event")}</code>` : ev.type === "session" ? "Session started"
        : `${ev.type === "crash" ? "Crash" : "Error"}: ${esc(ev.message ?? ev.name ?? "")}`;
      li.innerHTML = `<span class="feed-dot"></span><span class="feed-what">${what}</span><span class="text-muted">${esc([ev.version, ev.os].filter(Boolean).join(" · "))}</span>`;
      feed.prepend(li);
      while (feed.children.length > 40) feed.lastElementChild.remove();
    };
  }
  const stop = () => { source?.close(); window.removeEventListener("popstate", stop); };
  window.addEventListener("popstate", stop);
  document.addEventListener("click", function onNav(e) {
    if (e.target.closest("a[data-link]") && !view.contains(e.target)) { source?.close(); document.removeEventListener("click", onNav); }
  });

  renderSetup();
  await load();
}
