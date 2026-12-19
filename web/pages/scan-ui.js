import { ApiError, api, esc, icon, timeAgo, toast } from "/assets/ui.js";

/*
 * Source code and code scans, shared by the publisher's app page and the review queue:
 * the picker that says where a release's source comes from, the scan report, and the short summary reviewers see.
 */

export const SEVERITIES = [["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]];

/** Four counts as small badges, the ones that fail the rule in red. */
export function countsHTML(counts, rule) {
  if (!counts) return "";
  return `<span class="sev-counts">${SEVERITIES.map(([k, label]) => {
    const n = counts[k] ?? 0;
    const over = rule && rule[k] !== null && rule[k] !== undefined && n > rule[k];
    return `<span class="sev" data-sev="${k}" ${over ? 'data-over=""' : ""} title="${n} ${label}"><b>${n}</b>${label}</span>`;
  }).join("")}</span>`;
}

const SOURCE_ICON = { gitlab: "git-branch", svn: "git-commit", zip: "file-archive" };
const shortRev = (s) => (!s.revision ? "" : s.kind === "svn" ? `r${s.revision}` : s.revision.slice(0, 8));

/** Where the scanned code came from, in one line. */
export function sourceLine(s) {
  if (!s) return "";
  const what = s.kind === "zip" ? esc(s.repo) : `${esc(s.repo)}${s.ref && s.ref !== s.revision ? ` · ${esc(s.ref)}` : ""}`;
  return `<span class="source-line">${icon(SOURCE_ICON[s.kind] ?? "code-xml", "icon-sm")}<span>${s.kind === "gitlab" ? "GitLab" : s.kind === "svn" ? "SVN" : "Zip"}: ${what}</span>${shortRev(s) ? `<code>${esc(shortRev(s))}</code>` : ""}</span>`;
}

const STATUS = {
  queued: ["badge-info", "clock", "Waiting to scan"],
  running: ["badge-info", "loader", "Scanning"],
  passed: ["badge-success", "circle-check", "Passed"],
  failed: ["badge-danger", "circle-x", "Needs fixes"],
  error: ["badge-warning", "triangle-alert", "Couldn't scan"],
};
export const statusBadge = (status) => {
  const [cls, ic, label] = STATUS[status] ?? ["", "circle", status];
  return `<span class="badge ${cls}">${icon(ic)}${label}</span>`;
};

/** The card reviewers see above the files: who scanned, against which rule, the counts and the code. */
export function reviewScanHTML(r) {
  const s = r.scan;
  if (!s) return "";
  return `<div class="scan-summary">
    <div class="scan-summary-head">${icon("shield-check", "icon-sm")}<b>${esc(s.providerLabel)}</b>${statusBadge(s.status)}
      ${s.attempts > 1 ? `<span class="text-muted">after ${s.attempts} scans</span>` : ""}</div>
    <div class="scan-summary-body">
      ${countsHTML(s.counts, null)}
      ${s.ruleText ? `<span class="text-muted">Rule: ${esc(s.ruleText)}</span>` : ""}
    </div>
    <div class="scan-summary-foot">${sourceLine(s.source)}
      <span class="scan-links"><a class="btn btn-ghost btn-sm" href="/api/v1/releases/${r.id}/source" download>${icon("download")}<span>Source code</span></a>
      <button class="btn btn-ghost btn-sm" type="button" data-scan-report="${r.id}">${icon("file-code")}<span>Scan report</span></button>
      ${s.reportUrl ? `<a class="btn btn-ghost btn-sm" href="${esc(s.reportUrl)}" target="_blank" rel="noopener noreferrer">${icon("external-link")}<span>Open in Fortify</span></a>` : ""}</span></div>
  </div>`;
}

/* ---------------- the report ---------------- */

/** Issues grouped by file, most serious first, each with its line and what to change. */
function issuesHTML(issues) {
  if (!issues?.length) return `<p class="text-muted">No issues found.</p>`;
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  const files = new Map();
  for (const i of issues) files.set(i.file, [...(files.get(i.file) ?? []), i]);
  const worst = (l) => Math.min(...l.map((i) => rank[String(i.severity).toLowerCase()] ?? 4));
  return `<div class="scan-files">${[...files.entries()].sort((a, b) => worst(a[1]) - worst(b[1]) || a[0].localeCompare(b[0])).map(([file, list]) => `
    <details class="scan-file" ${worst(list) <= 1 ? "open" : ""}><summary>${icon("file-code", "icon-sm")}<span class="mono">${esc(file)}</span><span class="text-muted">${list.length} issue${list.length === 1 ? "" : "s"}</span></summary>
      <ul>${list.sort((a, b) => (rank[String(a.severity).toLowerCase()] ?? 4) - (rank[String(b.severity).toLowerCase()] ?? 4) || (a.line ?? 0) - (b.line ?? 0)).map((i) => `<li>
        <span class="sev-tag" data-sev="${esc(String(i.severity).toLowerCase())}">${esc(i.severity)}</span>
        <div><b>${esc(i.category)}</b> <span class="mono text-muted">${i.line ? `line ${i.line}` : ""}</span>
          ${i.message ? `<p class="text-muted">${esc(i.message)}</p>` : ""}
          ${i.advice ? `<p class="scan-advice">${icon("lightbulb", "icon-sm")}<span>${esc(i.advice)}</span></p>` : ""}</div></li>`).join("")}</ul></details>`).join("")}</div>`;
}

/** The newest scan of a release: what it found, against which rule, and the way to send fixed code. */
export async function showScanReport(view, id, { canFix = false, onChange } = {}) {
  const d = await api(`/api/v1/releases/${id}/scan`);
  let dialog = view.querySelector("#scan-dialog");
  if (!dialog) { dialog = document.createElement("dialog"); dialog.className = "modal modal-wide scan-dialog"; dialog.id = "scan-dialog"; view.append(dialog); }
  const s = d.scan;
  const failed = d.state === "scan_failed";
  const errored = s?.status === "error";
  const fix = canFix && (failed || errored);
  dialog.innerHTML = `
    <div class="scan-dialog-head"><div><h2>Code scan · ${esc(d.version)}</h2>
      <p class="text-muted">${s ? `${esc(s.providerLabel)} · ${s.finishedAt ? `finished ${esc(timeAgo(s.finishedAt))}` : `started ${esc(timeAgo(s.startedAt))}`}` : "Not scanned"}</p></div>
      ${s ? statusBadge(s.status) : ""}</div>
    ${s ? `
    ${failed ? `<div class="alert alert-danger">${icon("circle-x")}<span>This version didn't meet the store's rule (${esc(s.ruleText ?? "")}), so it hasn't gone to review. Fix the issues below and send the new code; nothing else needs filling in again.</span></div>` : ""}
    ${errored ? `<div class="alert alert-warning">${icon("triangle-alert")}<span>The scan couldn't run: ${esc(s.error ?? "unknown error")}</span></div>` : ""}
    ${s.status === "passed" ? `<div class="alert alert-success">${icon("circle-check")}<span>The code meets the store's rule (${esc(s.ruleText ?? "")}).</span></div>` : ""}
    <div class="scan-meta">${countsHTML(s.counts, s.rule)}${sourceLine(s.source)}</div>
    ${s.counts ? issuesHTML(s.issues) : ""}
    ${d.history.length ? `<details class="scan-history"><summary>Earlier scans (${d.history.length})</summary><ul>${d.history.map((h) => `<li>${statusBadge(h.status)}${countsHTML(h.counts, h.rule)}${sourceLine(h.source)}<span class="text-muted">${esc(timeAgo(h.startedAt))}</span></li>`).join("")}</ul></details>` : ""}`
    : `<p class="text-muted">This release has no scan.</p>`}
    <div id="fix-box"></div>
    <div class="form-actions">
      ${s?.counts ? `<a class="btn btn-ghost" href="/api/v1/releases/${id}/scan/report.csv" download style="margin-right:auto">${icon("download")}<span>Download CSV</span></a>` : ""}
      ${s?.reportUrl ? `<a class="btn btn-ghost" href="${esc(s.reportUrl)}" target="_blank" rel="noopener noreferrer">${icon("external-link")}<span>Fortify's report</span></a>` : ""}
      <button class="btn btn-secondary" type="button" data-close>Close</button>
      ${fix && errored ? `<button class="btn btn-secondary" type="button" data-rescan>${icon("refresh-cw")}<span>Scan again</span></button>` : ""}
      ${fix ? `<button class="btn btn-primary" type="button" data-fix>${icon("upload")}<span>Send fixed code</span></button>` : ""}
    </div>`;
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.querySelector("[data-rescan]")?.addEventListener("click", async () => {
    try { await api(`/api/v1/releases/${id}/rescan`, { method: "POST", body: {} }); toast("Scanning again"); dialog.close(); onChange?.(); } catch (err) { toast(err.message, "error"); }
  });
  dialog.querySelector("[data-fix]")?.addEventListener("click", async (e) => {
    e.currentTarget.hidden = true;
    const box = dialog.querySelector("#fix-box");
    box.innerHTML = `<form class="fix-form" novalidate><h3>New source code</h3><div class="source-picker-host"></div><div class="fix-msg" role="alert"></div>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${icon("shield-check")}<span>Send and scan</span></button></div></form>`;
    const options = await api("/api/v1/source/options");
    const picker = mountSourcePicker(box.querySelector(".source-picker-host"), options, { required: true, next: location.pathname + location.search, prefer: d.source });
    box.querySelector("form").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData();
      const problem = picker.collect(fd);
      const msg = box.querySelector(".fix-msg");
      if (problem) { msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`; msg.querySelector("span").textContent = problem; return; }
      const btn = box.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        await api(`/api/v1/releases/${id}/source`, { method: "POST", form: fd });
        toast("New code sent. It's being scanned.");
        dialog.close();
        onChange?.();
      } catch (err) {
        msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`;
        msg.querySelector("span").textContent = err instanceof ApiError ? `${err.message} ${err.detailText}`.trim() : "Couldn't send it";
        btn.disabled = false;
      }
    });
    box.scrollIntoView({ block: "nearest" });
  });
  if (!dialog.open) dialog.showModal();
}

/* ---------------- the source picker ---------------- */

/**
 * Where a release's code comes from: GitLab (the publisher's own sign-in or the store's service account), an SVN path
 * at a revision, or a zip. `collect(formData)` adds the choice to the release form and returns a problem to show, if any.
 */
export function mountSourcePicker(host, o, { required = o.required, next = location.pathname, prefer } = {}) {
  const ways = [o.gitlab && ["gitlab", "GitLab", "git-branch"], o.svn && ["svn", "SVN", "git-branch"], o.zip && ["zip", "Zip file", "file-archive"]].filter(Boolean);
  if (!ways.length) { host.innerHTML = ""; return { collect: () => (required ? "This store hasn't connected GitLab or SVN yet. Ask an admin." : "") }; }
  const first = prefer && ways.some((w) => w[0] === prefer.kind) ? prefer.kind : ways[0][0];
  const name = `src-${Math.random().toString(36).slice(2, 7)}`;
  host.innerHTML = `<div class="source-picker">
    <div class="segmented source-ways" role="radiogroup" aria-label="Where the source code comes from">
      ${required ? "" : `<label><input type="radio" name="${name}" value="" checked>None</label>`}
      ${ways.map(([v, label, ic]) => `<label><input type="radio" name="${name}" value="${v}" ${required && v === first ? "checked" : ""}>${icon(ic, "icon-sm")}${label}</label>`).join("")}
    </div>
    <div class="source-pane" data-way="" ${required ? "hidden" : ""}><p class="help">${o.scanning?.on ? `Releases with source code are scanned by ${esc(o.scanning.label)} before review. Without it, this release isn't scanned.` : "Optional. The code is kept with this version for reviewers."}</p></div>
    ${o.gitlab ? `<div class="source-pane" data-way="gitlab" hidden>${gitlabPaneHTML(o.gitlab, next)}</div>` : ""}
    ${o.svn ? `<div class="source-pane" data-way="svn" hidden>${svnPaneHTML(o.svn)}</div>` : ""}
    ${o.zip ? `<div class="source-pane" data-way="zip" hidden>
      <label class="dropzone dropzone-sm"><input type="file" accept=".zip,application/zip" data-zip>${icon("file-archive", "icon-lg")}<b data-zip-name>Choose a .zip of the source</b><span>The whole project, as you'd hand it to a colleague. Leave out build output and dependencies.</span></label></div>` : ""}
    ${o.scanning?.on ? `<p class="source-scan-note">${icon("shield-check", "icon-sm")}<span>Scanned by <b>${esc(o.scanning.label)}</b> before review. It passes with ${esc(o.scanning.ruleText)}.</span></p>` : ""}
  </div>`;
  const $ = (s) => host.querySelector(s);
  const show = () => {
    const way = host.querySelector(`input[name="${name}"]:checked`)?.value ?? "";
    host.querySelectorAll(".source-pane").forEach((p) => { p.hidden = p.dataset.way !== way; });
  };
  host.querySelector(".source-ways").addEventListener("change", show);
  show();

  /* GitLab: pick a project, then a branch, tag or commit. */
  let project = null;
  const gl = $(".source-pane[data-way=gitlab]");
  if (gl) {
    const results = gl.querySelector("[data-projects]");
    const refs = gl.querySelector("[data-refs]");
    let timer;
    const search = async () => {
      const q = gl.querySelector("[data-project-search]").value.trim();
      try {
        const r = await api(`/api/v1/scm/gitlab/projects?search=${encodeURIComponent(q)}`);
        results.innerHTML = r.items.length ? r.items.map((p) => `<button type="button" class="project-row" data-project="${p.id}" data-path="${esc(p.path)}">${icon("git-branch", "icon-sm")}<span class="mono">${esc(p.path)}</span>${p.lastActivity ? `<span class="text-muted">${esc(timeAgo(p.lastActivity))}</span>` : ""}</button>`).join("")
          : `<p class="help">No projects match${r.as === "service" ? ". The store's service account only sees projects it has been added to." : "."}</p>`;
      } catch (err) {
        results.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span>${esc(err.message)}</span></p>`;
      }
    };
    const box = gl.querySelector("[data-project-search]");
    if (box) {
      box.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 250); });
      box.addEventListener("focus", () => { if (!results.innerHTML) search(); }, { once: true });
    }
    results?.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-project]");
      if (!b) return;
      project = { id: b.dataset.project, path: b.dataset.path };
      results.innerHTML = "";
      gl.querySelector("[data-chosen]").innerHTML = `${icon("git-branch", "icon-sm")}<span class="mono">${esc(project.path)}</span><button class="link-btn" type="button" data-change>Change</button>`;
      gl.querySelector("[data-chosen]").hidden = false;
      box.parentElement.hidden = true;
      refs.innerHTML = `<p class="help">Loading branches and tags…</p>`;
      try {
        const r = await api(`/api/v1/scm/gitlab/projects/${project.id}/refs`);
        const opt = (x) => `<option value="${esc(x.name)}" data-commit="${esc(x.commit)}" ${x.name === r.defaultBranch ? "selected" : ""}>${esc(x.name)}</option>`;
        refs.innerHTML = `<div class="row2">
          <div class="field"><label class="label">Branch or tag</label><select class="select" data-ref>
            ${r.branches.length ? `<optgroup label="Branches">${r.branches.map(opt).join("")}</optgroup>` : ""}
            ${r.tags.length ? `<optgroup label="Tags">${r.tags.map(opt).join("")}</optgroup>` : ""}
            <option value="__commit">A specific commit…</option></select></div>
          <div class="field" data-commit-field hidden><label class="label">Commit</label><input class="input mono" data-commit placeholder="e.g. 3f2a8c1" spellcheck="false" maxlength="64"></div>
        </div><p class="help" data-pin></p>`;
        const sel = refs.querySelector("[data-ref]");
        const pin = () => {
          const o2 = sel.selectedOptions[0];
          refs.querySelector("[data-commit-field]").hidden = sel.value !== "__commit";
          refs.querySelector("[data-pin]").innerHTML = sel.value === "__commit" ? "Paste the commit's ID. That exact commit is scanned and kept." : `Kofra takes commit <code>${esc(o2.dataset.commit.slice(0, 8))}</code>, the newest on ${esc(sel.value)} now, and keeps it with this version.`;
        };
        sel.addEventListener("change", pin);
        pin();
      } catch (err) { refs.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span>${esc(err.message)}</span></p>`; }
    });
    gl.querySelector("[data-chosen]")?.addEventListener("click", (e) => {
      if (!e.target.closest("[data-change]")) return;
      project = null;
      refs.innerHTML = "";
      gl.querySelector("[data-chosen]").hidden = true;
      box.parentElement.hidden = false;
      box.focus();
      search();
    });
    gl.querySelector("[data-disconnect]")?.addEventListener("click", async () => {
      if (!confirm("Disconnect your GitLab account from this store?")) return;
      await api("/api/v1/scm/gitlab", { method: "DELETE" });
      toast("GitLab disconnected");
      location.reload();
    });
  }

  /* SVN: a path under the store's address, at a revision. */
  const sv = $(".source-pane[data-way=svn]");
  if (sv) {
    sv.querySelector("[data-svn-check]").addEventListener("click", async () => {
      const out = sv.querySelector("[data-svn-msg]");
      out.innerHTML = `<p class="help">Checking…</p>`;
      try {
        const r = await api("/api/v1/scm/svn/resolve", { method: "POST", body: { path: sv.querySelector("[data-svn-path]").value.trim(), revision: sv.querySelector("[data-svn-rev]").value.trim() || undefined } });
        out.innerHTML = `<p class="check-line ok">${icon("circle-check")}<span>Found. Kofra will take revision <b>${esc(r.revision)}</b> of <span class="mono"></span>.</span></p>`;
        out.querySelector(".mono").textContent = r.url;
      } catch (err) { out.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`; out.querySelector("span").textContent = err.message; }
    });
    sv.querySelector("[data-svn-login]")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        await api("/api/v1/scm/svn/credentials", { method: "PUT", body: { username: f.username.value.trim(), password: f.password.value } });
        toast("SVN login saved");
        location.reload();
      } catch (err) { toast(err.message, "error"); }
    });
    sv.querySelector("[data-svn-forget]")?.addEventListener("click", async () => {
      await api("/api/v1/scm/svn/credentials", { method: "DELETE" });
      toast("SVN login removed");
      location.reload();
    });
  }

  /* Zip */
  const zip = host.querySelector("[data-zip]");
  zip?.addEventListener("change", () => { host.querySelector("[data-zip-name]").textContent = zip.files[0] ? `${zip.files[0].name}` : "Choose a .zip of the source"; });

  return {
    collect(fd) {
      const way = host.querySelector(`input[name="${name}"]:checked`)?.value ?? "";
      if (!way) return required ? "Add the source code" : "";
      if (way === "gitlab") {
        if (!project) return "Source code: choose a GitLab project";
        const sel = gl.querySelector("[data-ref]");
        const ref = sel?.value === "__commit" ? gl.querySelector("[data-commit]").value.trim() : sel?.value;
        if (!ref) return "Source code: choose a branch, tag or commit";
        fd.append("sourceKind", "gitlab"); fd.append("sourceProject", project.id); fd.append("sourceRef", ref);
      }
      if (way === "svn") {
        const path = sv.querySelector("[data-svn-path]").value.trim();
        if (!path) return "Source code: enter the SVN path, such as trunk";
        fd.append("sourceKind", "svn"); fd.append("sourcePath", path);
        const rev = sv.querySelector("[data-svn-rev]").value.trim();
        if (rev) fd.append("sourceRevision", rev);
      }
      if (way === "zip") {
        const file = zip.files[0];
        if (!file) return "Source code: choose the zip";
        if (!/\.zip$/i.test(file.name)) return "Source code: the file has to be a .zip";
        fd.append("sourceKind", "zip"); fd.append("sourceArchive", file, file.name);
      }
      return "";
    },
  };
}

function gitlabPaneHTML(g, next) {
  const signIn = `/api/v1/scm/gitlab/connect?next=${encodeURIComponent(next)}`;
  const who = g.connected
    ? `<p class="scm-who">${icon("circle-check", "icon-sm")}<span>Signed in to GitLab as <b>@${esc(g.username ?? "you")}</b></span><button class="link-btn" type="button" data-disconnect>Disconnect</button></p>`
    : g.canSignIn
      ? `<div class="scm-connect"><div><b>Sign in to GitLab to pick your project</b><span class="help">Kofra only reads code, and only when you send a release. ${g.service ? "Or use the store's service account below." : ""}</span></div>
          <a class="btn btn-secondary btn-sm" href="${esc(signIn)}">${icon("log-in")}<span>Sign in to GitLab</span></a></div>`
      : "";
  const canPick = g.connected || g.service;
  return `${who}
    ${!g.connected && g.service ? `<p class="help">${g.canSignIn ? "Without signing in, Kofra reads" : "Kofra reads"} through the store's read-only service account, so add it to your project first.</p>` : ""}
    ${canPick ? `<div class="field src-project"><label class="label">Project</label><div class="input-icon">${icon("search", "icon-sm")}<input class="input" data-project-search placeholder="Search ${esc(new URL(g.baseUrl).host)}" autocomplete="off"></div></div>
      <p class="chosen-project" data-chosen hidden></p>
      <div class="project-list" data-projects></div>
      <div data-refs></div>` : ""}`;
}

function svnPaneHTML(s) {
  return `<div class="row2 svn-row">
      <div class="field"><label class="label">Path</label><div class="input-group"><span class="addon mono" title="${esc(s.baseUrl)}">${esc(s.baseUrl.replace(/^[a-z]+:\/\//, ""))}/</span><input class="input mono" data-svn-path placeholder="trunk" spellcheck="false" maxlength="500"></div></div>
      <div class="field"><label class="label">Revision <span class="optional">(optional)</span></label><div class="input-group"><input class="input mono num" data-svn-rev placeholder="Latest" inputmode="numeric" maxlength="12"><button class="btn btn-secondary" type="button" data-svn-check>Check</button></div></div>
    </div>
    <div data-svn-msg></div>
    ${s.allowPersonal ? (s.personal
      ? `<p class="scm-who">${icon("key-round", "icon-sm")}<span>Using your SVN login <b>${esc(s.personal.username)}</b></span><button class="link-btn" type="button" data-svn-forget>Forget it</button></p>`
      : `<details class="svn-login"><summary>${s.service ? "Use my own SVN login instead" : "Add your SVN login"}</summary>
          <form data-svn-login class="row3"><input class="input" name="username" placeholder="Username" autocomplete="off" required><input class="input" name="password" type="password" placeholder="Password" autocomplete="new-password" required><button class="btn btn-secondary" type="submit">Save</button></form>
          <p class="help">Checked against SVN first, then stored encrypted. Used only to read code for your releases.</p></details>`) : ""}`;
}
