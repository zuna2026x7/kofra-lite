import { ApiError, api, esc, icon, toast } from "/assets/ui.js";
import { SEVERITIES } from "/assets/pages/scan-ui.js";

/*
 * Code scanning: where release source code comes from (GitLab, SVN, a zip) and the scanner that checks it before
 * review (Fortify SSC with ScanCentral SAST, Fortify on Demand, or a built-in test scanner). Secrets are write-only.
 */
export async function render(view, ctx) {
  ctx.setTitle("Code scanning");
  ctx.setCrumbs([["Admin"], ["Code scanning"]]);
  const [src, sc] = await Promise.all([api("/api/v1/admin/source"), api("/api/v1/admin/scanner")]);
  const s = sc.scanner ?? { enabled: false, provider: "ssc", rule: { critical: 0, high: 0, medium: null, low: null }, ssc: null, fod: null, mappings: [] };
  const keep = (has) => (has ? "Saved, leave empty to keep it" : "");
  const on = (x) => (x ? "checked" : "");

  const provName = { ssc: "Fortify SSC", fod: "Fortify on Demand", test: "Test scanner" };
  const glance = [
    ["shield-check", "Scanner", s.enabled ? provName[s.provider] : "Off", s.enabled],
    ["loader", "Being scanned", `${sc.scanning} ${sc.scanning === 1 ? "release" : "releases"}`],
    ["circle-x", "Waiting on fixes", `${sc.failed} ${sc.failed === 1 ? "release" : "releases"}`],
    ["git-branch", "GitLab", src.gitlab ? "On" : "Off", !!src.gitlab],
    ["git-commit", "SVN", src.svn ? "On" : "Off", !!src.svn],
    ["file-archive", "Zip upload", src.allowZip ? "On" : "Off", !!src.allowZip],
  ];
  const TABS = [["source", "Source code", "code-xml"], ["scanner", "Scanner", "shield-check"], ["apps", "Fortify apps", "route"]];
  const tab = TABS.some(([k]) => k === new URLSearchParams(location.search).get("tab")) ? new URLSearchParams(location.search).get("tab") : "source";

  view.innerHTML = `
    <div class="page-head"><div><h1>Code scanning</h1>
      <p>Publishers send the source code with each release. It's scanned before review, and a release that fails goes back to its publisher with the report.</p></div></div>

    <div class="settings-layout">
    <div class="settings-main">
    <div class="tabs page-tabs" role="tablist" aria-label="Code scanning">${TABS.map(([k, l, ic]) =>
      `<button type="button" role="tab" id="tab-${k}" aria-controls="pane-${k}" aria-selected="${k === tab}" data-tab="${k}">${icon(ic, "icon-sm")}${l}</button>`).join("")}</div>

    <form id="source-form" class="scan-pane" data-pane="source" role="tabpanel" aria-labelledby="tab-source" ${tab === "source" ? "" : "hidden"} novalidate>
      <section class="card panel">
        <div class="panel-head"><h2>Source code</h2><p>Where publishers pick their code from. Kofra keeps a copy of exactly what was sent with each version, at its commit or revision.</p></div>
        <label class="switch-row"><input type="checkbox" name="requireSource" ${on(src.requireSource)}><span><b>Ask for the source code with every release</b><span class="help">When off, it's optional, and releases sent without it skip the scan.</span></span></label>
        <label class="switch-row"><input type="checkbox" name="allowZip" ${on(src.allowZip)}><span><b>Let publishers upload a zip</b><span class="help">For apps that aren't in GitLab or SVN.</span></span></label>
      </section>

      <section class="card panel conn-card" data-conn="gitlab">
        <div class="panel-head panel-head-row"><div><h2>GitLab</h2><p>GitLab.com or your own GitLab server.</p></div>
          <label class="switch-row switch-compact"><input type="checkbox" data-toggle="gitlab" ${on(src.gitlab)} aria-label="Use GitLab"><span><b>${src.gitlab ? "On" : "Off"}</b></span></label></div>
        <div class="conn-body" ${src.gitlab ? "" : "hidden"}>
          <div class="field"><label class="label" for="gl-url">GitLab address</label><input class="input mono" id="gl-url" name="gl.baseUrl" placeholder="https://gitlab.example.com" value="${esc(src.gitlab?.baseUrl ?? "")}"></div>
          <h3 class="conn-sub">Sign in with GitLab <span class="optional">(recommended)</span></h3>
          <p class="help">Publishers sign in with their own GitLab account and pick from the projects they can already see. Register an application in GitLab (Admin area or a group, then Applications) with the scope <code>read_api</code> and this redirect URI:</p>
          ${src.redirectUri ? `<div class="copy-line"><code>${esc(src.redirectUri)}</code><button class="btn btn-ghost btn-sm" type="button" data-copy="${esc(src.redirectUri)}">${icon("copy")}<span>Copy</span></button></div>`
            : `<p class="alert alert-warning">${icon("triangle-alert")}<span>Set the store's public address (<code>KOFRA_PUBLIC_URL</code>) first, so GitLab knows where to send people back.</span></p>`}
          <div class="row2">
            <div class="field"><label class="label" for="gl-id">Application ID</label><input class="input mono" id="gl-id" name="gl.clientId" autocomplete="off" value="${esc(src.gitlab?.clientId ?? "")}"></div>
            <div class="field"><label class="label" for="gl-secret">Secret</label><input class="input mono" id="gl-secret" name="gl.clientSecret" type="password" autocomplete="new-password" placeholder="${keep(src.gitlab?.hasClientSecret)}"></div>
          </div>
          <h3 class="conn-sub">Service account <span class="optional">(fallback)</span></h3>
          <div class="field"><label class="label" for="gl-token">Read-only access token</label><input class="input mono" id="gl-token" name="gl.serviceToken" type="password" autocomplete="new-password" placeholder="${keep(src.gitlab?.hasServiceToken) || "glpat-…"}">
            <p class="help">A token with <code>read_api</code> for a bot user. Teams add it to their projects as a Reporter, and publishers who don't sign in pick from those.</p></div>
          <div class="conn-test"><button class="btn btn-secondary btn-sm" type="button" data-test="gitlab">Save and test</button><span data-msg="gitlab"></span></div>
        </div>
      </section>

      <section class="card panel conn-card" data-conn="svn">
        <div class="panel-head panel-head-row"><div><h2>Subversion (SVN)</h2><p>Over https:// or svn://. The server needs the <code>svn</code> command.</p></div>
          <label class="switch-row switch-compact"><input type="checkbox" data-toggle="svn" ${on(src.svn)} aria-label="Use SVN"><span><b>${src.svn ? "On" : "Off"}</b></span></label></div>
        <div class="conn-body" ${src.svn ? "" : "hidden"}>
          <div class="field"><label class="label" for="svn-url">Repository address</label><input class="input mono" id="svn-url" name="svn.baseUrl" placeholder="https://svn.example.com/repos" value="${esc(src.svn?.baseUrl ?? "")}">
            <p class="help">Publishers pick a path under this, such as <code>trunk</code> or <code>branches/2.4</code>.</p></div>
          <div class="row2">
            <div class="field"><label class="label" for="svn-user">Service account <span class="optional">(read-only)</span></label><input class="input mono" id="svn-user" name="svn.username" autocomplete="off" value="${esc(src.svn?.username ?? "")}"></div>
            <div class="field"><label class="label" for="svn-pass">Password</label><input class="input mono" id="svn-pass" name="svn.password" type="password" autocomplete="new-password" placeholder="${keep(src.svn?.hasPassword)}"></div>
          </div>
          <label class="switch-row"><input type="checkbox" name="svn.allowPersonal" ${on(src.svn ? src.svn.allowPersonal : true)}><span><b>Let publishers use their own SVN login</b><span class="help">Checked against SVN, then stored encrypted for that person only.</span></span></label>
          <div class="conn-test"><button class="btn btn-secondary btn-sm" type="button" data-test="svn">Test connection</button><span data-msg="svn"></span></div>
        </div>
      </section>
      <div id="source-msg" role="alert"></div>
      <div class="form-bar"><span class="help">Tokens and passwords are stored encrypted and never shown again.</span><button class="btn btn-primary" type="submit">Save source settings</button></div>
    </form>

    <form id="scanner-form" class="scan-pane" data-pane="scanner" role="tabpanel" aria-labelledby="tab-scanner" ${tab === "scanner" ? "" : "hidden"} novalidate>
      <section class="card panel">
        <div class="panel-head panel-head-row"><div><h2>Scanner</h2><p>Runs on every release that comes with source code, before anyone reviews it.</p></div>
          <label class="switch-row switch-compact"><input type="checkbox" name="enabled" ${on(s.enabled)}><span><b>Scan before review</b></span></label></div>
        <div class="provider-cards" role="radiogroup" aria-label="Scanner">
        ${[["ssc", "Fortify SSC", "On-premises Software Security Center, with ScanCentral SAST to run the scans."],
           ["fod", "Fortify on Demand", "OpenText's hosted service. Scans run in their cloud."],
           ["test", "Test scanner", "Built in, for trying the flow. It's not Fortify and not a real security scan."]].map(([v, t, d]) =>
          `<label class="provider-card"><input type="radio" name="provider" value="${v}" ${s.provider === v ? "checked" : ""}><span><b>${t}</b><small>${d}</small></span></label>`).join("")}
      </div>
      </section>

      <section class="card panel">
        <div class="panel-head"><h2 data-conn-title>Connection</h2></div>
        <div class="provider-pane" data-provider="ssc">
        <div class="row2">
          <div class="field"><label class="label" for="ssc-url">SSC address</label><input class="input mono" id="ssc-url" name="ssc.url" placeholder="https://ssc.example.com/ssc" value="${esc(s.ssc?.url ?? "")}"></div>
          <div class="field"><label class="label" for="ssc-token">CIToken</label><input class="input mono" id="ssc-token" name="ssc.token" type="password" autocomplete="new-password" placeholder="${keep(s.ssc?.hasToken)}"></div>
        </div>
        <div class="row2 align-top">
          <div class="field"><label class="label" for="ssc-ctrl">ScanCentral controller <span class="optional">(optional)</span></label><input class="input mono" id="ssc-ctrl" name="ssc.controllerUrl" placeholder="Found through SSC" value="${esc(s.ssc?.controllerUrl ?? "")}"></div>
          <div class="field"><label class="label" for="ssc-client">ScanCentral client on this server</label><input class="input mono" id="ssc-client" value="${esc(s.ssc?.client ?? "scancentral")}" readonly>
            <p class="help">Set on the server with <code>KOFRA_SCANCENTRAL_CLIENT</code>: the <code>scancentral</code> command, or its full path.</p></div>
        </div>
        ${namingHTML("ssc", "Application", "Version", s.ssc?.application ?? "{app}", s.ssc?.version ?? "kofra", s.ssc ? s.ssc.autoCreate : true)}
        <div class="field"><label class="label" for="ssc-tmpl">Issue template for new versions <span class="optional">(optional)</span></label><input class="input" id="ssc-tmpl" name="ssc.issueTemplate" placeholder="SSC's default" value="${esc(s.ssc?.issueTemplate ?? "")}"></div>
      </div>

      <div class="provider-pane" data-provider="fod">
        <div class="row2">
          <div class="field"><label class="label" for="fod-api">API address</label><input class="input mono" id="fod-api" name="fod.apiUrl" placeholder="https://api.ams.fortify.com" value="${esc(s.fod?.apiUrl ?? "")}"></div>
          <div class="field"><label class="label" for="fod-portal">Portal address <span class="optional">(for report links)</span></label><input class="input mono" id="fod-portal" name="fod.portalUrl" placeholder="https://ams.fortify.com" value="${esc(s.fod?.portalUrl ?? "")}"></div>
        </div>
        <div class="row2">
          <div class="field"><label class="label" for="fod-key">API key</label><input class="input mono" id="fod-key" name="fod.clientId" autocomplete="off" value="${esc(s.fod?.clientId ?? "")}"></div>
          <div class="field"><label class="label" for="fod-secret">API secret</label><input class="input mono" id="fod-secret" name="fod.secret" type="password" autocomplete="new-password" placeholder="${keep(s.fod?.hasSecret)}"></div>
        </div>
        ${namingHTML("fod", "Application", "Release", s.fod?.application ?? "{app}", s.fod?.release ?? "kofra", s.fod ? s.fod.autoCreate : true)}
        <details class="fod-setup"><summary>Settings for applications Kofra creates</summary>
          <p class="help">Fortify on Demand needs these numbers to create an application and set up its static scan. Find them in the portal or ask your Fortify admin.</p>
          <div class="row3">${[["ownerId", "Owner user ID"], ["assessmentTypeId", "Assessment type ID"], ["entitlementId", "Entitlement ID"], ["technologyStackId", "Technology stack ID"], ["languageLevelId", "Language level ID"]].map(([k, l]) =>
            `<div class="field"><label class="label" for="fod-${k}">${l}</label><input class="input mono num" id="fod-${k}" name="fod.setup.${k}" inputmode="numeric" value="${esc(s.fod?.setup?.[k] ?? "")}"></div>`).join("")}</div>
        </details>
      </div>

      <div class="provider-pane" data-provider="test">
        <p class="alert alert-warning">${icon("triangle-alert")}<span>The test scanner looks for a few obvious problems, such as passwords written in the code, <code>eval</code> and plain <code>http://</code> links. Use it to try the flow, not to judge security.</span></p>
      </div>
      </section>

      <section class="card panel">
        <div class="panel-head"><h2>Pass rule</h2><p>A release goes to review only when its scan stays within these limits.</p></div>
        <div class="rule-grid">${SEVERITIES.map(([k, label]) => {
        const v = s.rule?.[k];
        const mode = v === null || v === undefined ? "any" : v === 0 ? "none" : "upto";
        return `<div class="rule-row" data-sev="${k}"><span class="sev-tag" data-sev="${k}">${label}</span>
          <select class="select select-sm" name="rule.${k}.mode"><option value="none" ${mode === "none" ? "selected" : ""}>None allowed</option><option value="upto" ${mode === "upto" ? "selected" : ""}>Up to</option><option value="any" ${mode === "any" ? "selected" : ""}>Any number</option></select>
          <input class="input input-sm num" name="rule.${k}.n" type="number" min="1" max="100000" value="${mode === "upto" ? v : 5}" ${mode === "upto" ? "" : "hidden"} aria-label="Most ${label} issues allowed"></div>`;
      }).join("")}</div>
      </section>

      <div id="scanner-msg" role="alert"></div>
      <div class="form-bar"><button class="btn btn-secondary" type="button" data-test="scanner">Save and test</button><button class="btn btn-primary" type="submit">Save scanner</button></div>
    </form>

    <form id="mapping-form" class="scan-pane" data-pane="apps" role="tabpanel" aria-labelledby="tab-apps" ${tab === "apps" ? "" : "hidden"} novalidate>
      <section class="card panel">
        <div class="panel-head"><h2>Fortify apps</h2>
          <p>By default each app gets its own Fortify application, named from the patterns on the Scanner tab. Map an app here to scan it into an entry your security team already has. Kofra won't create anything for a mapped app.</p></div>
        <div class="table-wrap"><table class="compact mapping-table"><thead><tr><th>Kofra app</th><th>Fortify application</th><th>Version or release</th><th></th></tr></thead><tbody id="maps"></tbody></table></div>
        <div class="map-add"><button class="btn btn-ghost btn-sm" type="button" data-add-map>${icon("plus")}<span>Map an app</span></button></div>
      </section>
      <div class="form-bar"><span></span><button class="btn btn-primary" type="submit">Save mappings</button></div>
    </form>
    </div>

    <aside class="settings-rail" aria-label="Code scanning status">
      <div class="settings-glance"><p class="rail-title">At a glance</p>
        <dl>${glance.map(([ic, k, v, onOff]) => `<div>${icon(ic, "icon-sm")}<dt>${k}</dt><dd>${onOff === undefined ? esc(v) : `<span class="dot ${onOff ? "on" : ""}"></span>${esc(v)}`}</dd></div>`).join("")}</dl>
      </div>
      <div class="settings-glance rail-steps"><p class="rail-title">How a release moves</p>
        <ol><li>The publisher picks the code from GitLab, SVN or a zip.</li><li>Kofra saves a copy and scans it.</li><li>A pass goes to review. A fail goes back with the report.</li></ol>
      </div>
    </aside>
    </div>`;

  for (const b of view.querySelectorAll("[data-tab]")) b.addEventListener("click", () => {
    for (const x of view.querySelectorAll("[data-tab]")) x.setAttribute("aria-selected", String(x === b));
    for (const p of view.querySelectorAll("[data-pane]")) p.hidden = p.dataset.pane !== b.dataset.tab;
    const u = new URL(location.href);
    if (b.dataset.tab === "source") u.searchParams.delete("tab"); else u.searchParams.set("tab", b.dataset.tab);
    history.replaceState(history.state, "", u);
  });

  const $ = (sel) => view.querySelector(sel);
  const msg = (where, ok, text) => {
    const el = typeof where === "string" ? $(where) : where;
    el.innerHTML = `<p class="check-line ${ok ? "ok" : "bad"}">${icon(ok ? "circle-check" : "triangle-alert")}<span></span></p>`;
    el.querySelector("span").textContent = text;
  };
  const errText = (err) => (err instanceof ApiError ? `${err.message} ${err.detailText}`.trim() : "Something went wrong");

  /* ---------- source ---------- */
  const sf = $("#source-form");
  sf.addEventListener("change", (e) => {
    const t = e.target.dataset.toggle;
    if (!t) return;
    const card = sf.querySelector(`[data-conn=${t}]`);
    card.querySelector(".conn-body").hidden = !e.target.checked;
    card.querySelector(".switch-compact b").textContent = e.target.checked ? "On" : "Off";
  });
  const sourceBody = () => {
    const f = new FormData(sf);
    const v = (k) => String(f.get(k) ?? "").trim();
    const secret = (k) => (v(k) ? v(k) : undefined);
    return {
      requireSource: f.has("requireSource"), allowZip: f.has("allowZip"),
      gitlab: sf.querySelector("[data-toggle=gitlab]").checked ? { baseUrl: v("gl.baseUrl"), clientId: v("gl.clientId"), clientSecret: secret("gl.clientSecret"), serviceToken: secret("gl.serviceToken") } : null,
      svn: sf.querySelector("[data-toggle=svn]").checked ? { baseUrl: v("svn.baseUrl"), username: v("svn.username"), password: secret("svn.password"), allowPersonal: f.has("svn.allowPersonal") } : null,
    };
  };
  sf.addEventListener("click", async (e) => {
    const copy = e.target.closest("[data-copy]");
    if (copy) { await navigator.clipboard?.writeText(copy.dataset.copy); toast("Copied"); return; }
    const which = e.target.closest("[data-test]")?.dataset.test;
    if (!which) return;
    const out = sf.querySelector(`[data-msg=${which}]`);
    const b = sourceBody();
    msg(out, true, which === "gitlab" ? "Saving and testing…" : "Testing…");
    try {
      if (which === "gitlab") {
        // The server only calls addresses it has checked and saved, so the settings are saved before the test.
        await api("/api/v1/admin/source", { method: "PUT", body: b });
        const r = await api("/api/v1/admin/source/gitlab/test", { method: "POST" });
        msg(out, true, `Connected to GitLab${r.version ? ` ${r.version}` : ""}${r.serviceAccount ? ` as @${r.serviceAccount}` : ""}.`);
      } else {
        const r = await api("/api/v1/admin/source/svn/test", { method: "POST", body: { baseUrl: b.svn.baseUrl, username: b.svn.username, password: b.svn.password } });
        msg(out, true, `Connected. The repository is at revision ${r.revision}.`);
      }
    } catch (err) { msg(out, false, errText(err)); }
  });
  sf.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/v1/admin/source", { method: "PUT", body: sourceBody() });
      toast("Source settings saved");
      setTimeout(() => render(view, ctx), 400);
    } catch (err) { msg("#source-msg", false, errText(err)); }
  });

  /* ---------- scanner ---------- */
  const scf = $("#scanner-form");
  const showProvider = () => {
    const p = scf.elements.provider.value;
    scf.querySelectorAll(".provider-pane").forEach((x) => { x.hidden = x.dataset.provider !== p; });
    scf.querySelector("[data-conn-title]").textContent = { ssc: "Fortify SSC connection", fod: "Fortify on Demand connection", test: "Test scanner" }[p];
  };
  scf.addEventListener("change", (e) => {
    if (e.target.name === "provider") showProvider();
    const m = e.target.name?.match(/^rule\.(\w+)\.mode$/);
    if (m) scf.elements[`rule.${m[1]}.n`].hidden = e.target.value !== "upto";
  });
  showProvider();
  const num = (x) => (String(x ?? "").trim() ? Number(x) : undefined);
  const scannerBody = () => {
    const f = new FormData(scf);
    const v = (k) => String(f.get(k) ?? "").trim();
    const provider = v("provider");
    const rule = Object.fromEntries(SEVERITIES.map(([k]) => {
      const mode = v(`rule.${k}.mode`);
      return [k, mode === "none" ? 0 : mode === "any" ? null : Math.max(1, Number(v(`rule.${k}.n`)) || 1)];
    }));
    const body = { enabled: f.has("enabled"), provider, rule, mappings: s.mappings };
    if (provider === "ssc") body.ssc = { url: v("ssc.url"), token: v("ssc.token") || undefined, controllerUrl: v("ssc.controllerUrl"), application: v("ssc.application") || "{app}", version: v("ssc.version") || "kofra", autoCreate: f.has("ssc.autoCreate"), issueTemplate: v("ssc.issueTemplate") };
    if (provider === "fod") body.fod = {
      apiUrl: v("fod.apiUrl"), portalUrl: v("fod.portalUrl"), clientId: v("fod.clientId"), secret: v("fod.secret") || undefined,
      application: v("fod.application") || "{app}", release: v("fod.version") || "kofra", autoCreate: f.has("fod.autoCreate"),
      setup: Object.fromEntries(["ownerId", "assessmentTypeId", "entitlementId", "technologyStackId", "languageLevelId"].map((k) => [k, num(f.get(`fod.setup.${k}`))]).filter(([, x]) => x !== undefined)),
    };
    return body;
  };
  scf.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-test=scanner]")) return;
    msg("#scanner-msg", true, "Saving and testing…");
    try {
      await api("/api/v1/admin/scanner", { method: "PUT", body: scannerBody() });
      const r = await api("/api/v1/admin/scanner/test", { method: "POST" });
      msg("#scanner-msg", true, r.message);
    }
    catch (err) { msg("#scanner-msg", false, errText(err)); }
  });
  scf.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const body = scannerBody();
      await api("/api/v1/admin/scanner", { method: "PUT", body });
      toast(body.enabled ? "Scanner saved. New releases with source code are scanned." : "Scanner saved. It's off.");
      setTimeout(() => render(view, ctx), 400);
    } catch (err) { msg("#scanner-msg", false, errText(err)); }
  });

  /* ---------- mappings ---------- */
  const { items: apps } = await api("/api/v1/apps?all=1").catch(() => ({ items: [] }));
  const maps = [...(s.mappings ?? [])];
  const renderMaps = () => {
    $("#maps").innerHTML = maps.length ? maps.map((m, i) => `<tr>
      <td><select class="select select-sm" data-i="${i}" data-k="slug"><option value="">Choose an app…</option>${apps.map((a) => `<option value="${esc(a.slug)}" ${a.slug === m.slug ? "selected" : ""}>${esc(a.name)}</option>`).join("")}${m.slug && !apps.some((a) => a.slug === m.slug) ? `<option selected>${esc(m.slug)}</option>` : ""}</select></td>
      <td><input class="input input-sm" data-i="${i}" data-k="application" value="${esc(m.application)}" placeholder="e.g. Firmware Tools"></td>
      <td><input class="input input-sm" data-i="${i}" data-k="version" value="${esc(m.version)}" placeholder="e.g. main"></td>
      <td class="right"><button class="btn btn-ghost btn-icon btn-sm" type="button" data-del="${i}" aria-label="Remove">${icon("x")}</button></td></tr>`).join("")
      : `<tr><td colspan="4" class="text-muted">No apps mapped. Each app gets its own Fortify entry.</td></tr>`;
  };
  renderMaps();
  const mf = $("#mapping-form");
  mf.addEventListener("input", (e) => { const t = e.target; if (t.dataset.i) maps[+t.dataset.i][t.dataset.k] = t.value.trim(); });
  mf.addEventListener("click", (e) => {
    if (e.target.closest("[data-add-map]")) { maps.push({ slug: "", application: "", version: "" }); renderMaps(); }
    const d = e.target.closest("[data-del]");
    if (d) { maps.splice(+d.dataset.del, 1); renderMaps(); }
  });
  mf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const list = maps.filter((m) => m.slug || m.application || m.version);
    if (list.some((m) => !m.slug || !m.application || !m.version)) return toast("Fill in the app, the application and the version on each row", "error");
    try {
      await api("/api/v1/admin/scanner", { method: "PUT", body: { ...scannerBody(), mappings: list } });
      toast("Mappings saved");
    } catch (err) { toast(errText(err), "error"); }
  });
}

function namingHTML(p, appLabel, verLabel, app, ver, autoCreate) {
  return `<div class="row2">
      <div class="field"><label class="label" for="${p}-app">${appLabel} name</label><input class="input mono" id="${p}-app" name="${p}.application" value="${esc(app)}"></div>
      <div class="field"><label class="label" for="${p}-ver">${verLabel} name</label><input class="input mono" id="${p}-ver" name="${p}.version" value="${esc(ver)}"></div>
    </div>
    <p class="help">Use <code>{app}</code> for the app's name, <code>{slug}</code> for its short name and <code>{version}</code> for the release's version.</p>
    <label class="switch-row"><input type="checkbox" name="${p}.autoCreate" ${autoCreate ? "checked" : ""}><span><b>Create it in Fortify when it doesn't exist</b><span class="help">Otherwise the scan stops with a message until your Fortify admin creates it or you map the app on the Fortify apps tab.</span></span></label>`;
}
