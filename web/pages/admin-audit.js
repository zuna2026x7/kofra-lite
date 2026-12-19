import { api, emptyState, esc, icon, timeAgo, url } from "/assets/ui.js";

/**
 * Console › Audit log: sign-ins and changes made in the store, newest first. Filters run on the server, so
 * "Load more" and the CSV export both use the same filters as the list on screen.
 */

// Readable names for the actions the server records. Anything not listed shows its raw action name.
const LABELS = {
  "auth.sign_in": "Signed in",
  "auth.sign_in_failed": "Sign-in failed",
  "auth.sign_out": "Signed out",
  "auth.device": "Approved a device sign-in",
  "account.password": "Changed their password",
  "account.password_reset": "Reset their password",
  "token.create": "Created an access token",
  "token.revoke": "Revoked an access token",
  "user.create": "Added a person",
  "user.update": "Changed a person",
  "team.create": "Created a team",
  "team.update": "Changed a team",
  "team.delete": "Deleted a team",
  "team.member_add": "Added a team member",
  "team.member_remove": "Removed a team member",
  "app.create": "Created an app",
  "app.update": "Changed an app",
  "app.archive": "Archived an app",
  "release.create": "Published a release",
  "release.withdraw": "Withdrew a release",
  "store.settings": "Changed store settings",
  "settings.server": "Changed server settings",
  "server.restart": "Restarted the server",
  "audit.export": "Exported the audit log",
  "user.roles": "Changed a person's roles",
  "app.feature": "Featured an app",
  "app.unfeature": "Stopped featuring an app",
  "app.icon": "Changed an app's icon",
  "app.screenshot_add": "Added a screenshot",
  "app.screenshot_remove": "Removed a screenshot",
  "app.telemetry_key": "Made a new telemetry key",
  "app.telemetry_alerts": "Changed telemetry alerts",
  "release.approve": "Approved a release",
  "release.reject": "Rejected a release",
  "release.rescan": "Scanned a release again",
  "release.scan_passed": "Release passed the scan",
  "release.scan_failed": "Release failed the scan",
  "review.remove": "Removed a rating",
  "access.request": "Asked for access to an app",
  "access.withdraw": "Withdrew an access request",
  "access.approve": "Approved access to an app",
  "access.reject": "Turned down an access request",
  "access.revoke": "Removed access to an app",
  "developer.apply": "Asked to publish apps",
  "developer.approve": "Approved a publisher request",
  "developer.reject": "Turned down a publisher request",
  "developer.withdraw": "Withdrew a publisher request",
  "role.create": "Created a role",
  "role.update": "Changed a role",
  "role.delete": "Deleted a role",
  "role.members": "Changed a role's members",
  "flow.create": "Created an approval flow",
  "flow.update": "Changed an approval flow",
  "flow.delete": "Deleted an approval flow",
  "announcement.create": "Posted an announcement",
  "announcement.update": "Changed an announcement",
  "announcement.delete": "Deleted an announcement",
  "announcement.email": "Emailed an announcement",
  "store.home": "Changed the store home page",
  "store.logo": "Changed the store logo",
  "store.logo_remove": "Removed the store logo",
  "store.banner_image": "Changed a banner image",
  "settings.ai": "Changed AI settings",
  "settings.ai_remove": "Removed AI settings",
  "settings.smtp": "Changed email settings",
  "settings.smtp_remove": "Removed email settings",
  "settings.developer_form": "Changed the publisher request form",
};

// Any action without a label still reads as words: "app.screenshot_add" becomes "App screenshot add".
const label = (action) => LABELS[action] ?? (action.charAt(0).toUpperCase() + action.slice(1)).replace(/[._]/g, " ");
const group = (action) => action.split(".")[0];
const GROUPS = { auth: "Sign-in", account: "Accounts", token: "Access tokens", user: "People", team: "Teams", role: "Roles", flow: "Approval flows", app: "Apps", release: "Releases", review: "Ratings", access: "App access", developer: "Publishers", announcement: "Announcements", store: "Store", settings: "Settings", server: "Server", audit: "Audit log" };
const groupName = (g) => GROUPS[g] ?? g.charAt(0).toUpperCase() + g.slice(1);

function detailText(details) {
  const entries = Object.entries(details ?? {});
  if (!entries.length) return "";
  return entries.map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : typeof v === "object" && v !== null ? JSON.stringify(v) : v}`).join(" · ");
}

// One line per detail, each cut to the column's width; the whole text is in the tooltip.
function detailLines(details) {
  const entries = Object.entries(details ?? {});
  if (!entries.length) return `<span class="text-muted">–</span>`;
  const value = (v) => Array.isArray(v) ? v.join(", ") : typeof v === "object" && v !== null ? JSON.stringify(v) : String(v);
  const show = (k, v) => k === "userAgent" ? browserName(String(v)) : k === "reason" ? REASONS[v] ?? value(v).replace(/-/g, " ") : value(v);
  const name = (k) => KEYS[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/([A-Z])/g, " $1").toLowerCase();
  return `<div class="audit-details" title="${esc(detailText(details))}">${entries.map(([k, v]) => `<div><span>${esc(name(k))}</span> ${esc(show(k, v))}</div>`).join("")}</div>`;
}

// "Mozilla/5.0 (Windows NT 10.0; …) … Edg/131.0" reads as "Edge on Windows"; the full string stays in the tooltip and the CSV.
function browserName(ua) {
  const app = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /^curl\//.test(ua) ? "curl" : /Kofra/i.test(ua) ? "Kofra Desktop" : "";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return app && os ? `${app} on ${os}` : app || os || ua;
}

const REASONS = { "wrong-password": "Wrong password", "unknown-name": "No account with that name", "disabled": "Account turned off", "locked": "Too many tries", "rate-limited": "Too many tries" };
const SOURCES = { web: "Web", api: "Access token" };
const KEYS = { ip: "IP", userAgent: "Browser", method: "Method", reason: "Reason", changed: "Changed", role: "Role", scopes: "Scopes", files: "Files", state: "State", rows: "Rows", audience: "Audience" };

export async function render(view, ctx) {
  ctx.setTitle("Audit log");
  ctx.setCrumbs([["Admin"], ["Audit log"]]);
  const { items: actions } = await api("/api/v1/audit/actions");
  const groups = [...new Set(actions.map((a) => group(a.action)))];
  view.innerHTML = `
    <div class="page-head">
      <div><h1>Audit log</h1><p>Sign-ins and changes made in ${esc(ctx.store.name)}, newest first. Passwords and secret settings are never recorded.</p></div>
      <a class="btn btn-secondary" id="export" href="${url("/api/v1/audit.csv")}" download>${icon("download")}<span>Export CSV</span></a>
    </div>
    <div class="card">
      <div class="toolbar audit-toolbar">
        <label class="input-icon"><span class="sr-only">Search targets and details</span>${icon("search", "icon-sm")}<input class="input" id="q" type="search" placeholder="Search targets and details…" autocomplete="off"></label>
        <label><span class="sr-only">Action</span><select class="select" id="action">
          <option value="">All actions</option>
          ${groups.map((g) => `<optgroup label="${esc(groupName(g))}"><option value="${esc(g)}.">All ${esc(groupName(g).toLowerCase())} actions</option>${actions.filter((a) => group(a.action) === g).map((a) => `<option value="${esc(a.action)}">${esc(label(a.action))} (${a.count})</option>`).join("")}</optgroup>`).join("")}
        </select></label>
        <label><span class="sr-only">Person</span><input class="input" id="actor" type="search" placeholder="Person" autocomplete="off" style="width:140px"></label>
        <span class="audit-dates"><label><span class="sr-only">From</span><input class="input" id="from" type="date" title="From"></label>
        <label><span class="sr-only">To</span><input class="input" id="to" type="date" title="To"></label></span>
      </div>
      <div id="list"></div>
    </div>`;

  const $ = (s) => view.querySelector(s);
  const list = $("#list");
  let rows = [];
  let next = null;
  let seq = 0;

  const query = (extra = {}) => {
    const p = new URLSearchParams();
    for (const k of ["q", "action", "actor", "from", "to"]) { const v = $(`#${k}`).value.trim(); if (v) p.set(k, v); }
    for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
    return p.toString();
  };

  const row = (e) => `<tr>
    <td class="text-muted" title="${esc(new Date(e.at).toLocaleString())}">${esc(timeAgo(e.at))}<br><span class="audit-source">${esc(SOURCES[e.source] ?? e.source)}</span></td>
    <td>${e.actor ? `<b>${esc(e.actor.name || e.actor.email)}</b>${e.actor.name ? `<br><span class="text-muted">${esc(e.actor.email)}</span>` : ""}` : `<span class="text-muted">System</span>`}</td>
    <td>${e.action === "auth.sign_in_failed" ? `<span class="badge badge-dot badge-warning">${esc(label(e.action))}</span>` : esc(label(e.action))}<br><span class="text-muted mono audit-code">${esc(e.action)}</span>${e.target ? `<span class="audit-target-inline">${esc(e.target)}</span>` : ""}</td>
    <td class="col-target">${e.target ? esc(e.target) : `<span class="text-muted">None</span>`}</td>
    <td class="audit-details-cell">${detailLines(e.details)}</td>
  </tr>`;

  const draw = () => {
    if (!rows.length) {
      list.innerHTML = emptyState("history", "Nothing recorded", query() ? "No events match these filters." : "Sign-ins and changes appear here as people use the store.");
      return;
    }
    list.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>When</th><th>Person</th><th>Action</th><th class="col-target">Target</th><th>Details</th></tr></thead>
      <tbody>${rows.map(row).join("")}</tbody></table></div>
      ${next ? `<div class="toolbar" style="border-bottom:0;justify-content:center"><button class="btn btn-secondary btn-sm" id="more">Load more</button></div>` : ""}`;
    $("#more")?.addEventListener("click", load.bind(null, true));
  };

  async function load(more = false) {
    const mine = ++seq;
    const res = await api(`/api/v1/audit?${query(more && next ? { before: next } : {})}`);
    if (mine !== seq) return; // a newer filter change won
    rows = more ? rows.concat(res.items) : res.items;
    next = res.next;
    $("#export").href = `${url("/api/v1/audit.csv")}${query() ? `?${query()}` : ""}`;
    draw();
  }

  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(() => load(), 250); };
  for (const id of ["q", "actor"]) $(`#${id}`).addEventListener("input", later);
  for (const id of ["action", "from", "to"]) $(`#${id}`).addEventListener("change", () => load());
  await load();
}
