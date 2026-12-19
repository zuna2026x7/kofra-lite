import { detailsHTML, historyHTML, stepsHTML } from "/assets/pages/admin-review.js";
import { mountSourcePicker, showScanReport } from "/assets/pages/scan-ui.js";
import { ApiError, OS, api, appTile, bytes, can, date, esc, icon, platformLabel, storeOrigin, timeAgo, toast, upload } from "/assets/ui.js";

/* Mirrors the server's file-name rules so publishers see the platform before uploading. */
function guessOs(n) {
  n = n.toLowerCase();
  if (/\.(msi|msix|msixbundle|appx|exe)$/.test(n)) return "windows";
  if (/\.(deb|rpm|appimage|snap|flatpak)$/.test(n)) return "linux";
  if (/\.(dmg|pkg)$/.test(n)) return "macos";
  if (/\.(apk|aab)$/.test(n)) return "android";
  if (/\.ipa$/.test(n)) return "ios";
  if (/\.(bin|hex|img|elf|uf2|fw|dfu)$/.test(n)) return "firmware";
  return "any";
}
function guessArch(n) {
  n = n.toLowerCase();
  if (/(arm64|aarch64)/.test(n)) return "arm64";
  if (/(armv7|armhf)/.test(n)) return "armv7";
  if (/(x86_64|amd64|x64|win64)/.test(n)) return "x64";
  if (/universal/.test(n)) return "universal";
  if (/(i[3-6]86|x86|win32)/.test(n)) return "x86";
  return "any";
}
const OS_OPTIONS = ["windows", "macos", "linux", "android", "ios", "firmware", "web", "any"];
const ARCH_OPTIONS = ["x64", "arm64", "x86", "armv7", "universal", "any"];

export async function render(view, ctx, [slug]) {
  const app = await api(`/api/v1/apps/${slug}`);
  if (!app.canManage) throw new ApiError(404, {});
  ctx.setTitle(`Manage ${app.name}`);
  ctx.setCrumbs([["My apps", "/my-apps"], [app.name, `/apps/${slug}`], ["Manage"]], { showPublish: false });
  const isNew = new URLSearchParams(location.search).has("new");

  view.innerHTML = `
    <div class="page-head">
      <div class="manage-head">${appTile(app, "lg")}<div><h1>${esc(app.name)}</h1><p>${esc(app.summary)}</p></div></div>
      <div class="head-actions"><a class="btn btn-secondary" href="/insights/${esc(slug)}" data-link>${icon("chart-column")}<span>Insights</span></a>
      <a class="btn btn-secondary" href="/apps/${esc(slug)}" data-link>${icon("eye")}<span>View in store</span></a></div>
    </div>
    ${isNew ? `<div class="alert alert-success" style="margin:0 0 var(--s-6)">${icon("circle-check")}<span>App created. Upload the first release below — it goes live once it's approved.</span></div>` : ""}

    <div class="manage-grid">
      <div class="manage-col">
        <section class="card panel" id="release-panel">
          <div class="panel-head"><h2>New release</h2><p>Upload installers for every platform you support. Each file is matched to visitors' devices.</p></div>
          <form id="release-form" novalidate>
            <div class="row2">
              <div class="field"><label class="label" for="version">Version</label>
                <input class="input ver" id="version" name="version" required pattern="[0-9A-Za-z][0-9A-Za-z.+_\\-]{0,63}" placeholder="${esc(suggestVersion(app.latest?.version))}" spellcheck="false"></div>
              <div class="field"><label class="label" for="channel">Channel</label>
                <select class="select" id="channel" name="channel"><option value="stable">Stable</option><option value="beta">Beta</option><option value="nightly">Nightly</option></select></div>
            </div>
            <div class="field"><div class="label-row"><label class="label" for="notes">What's new</label>
              ${ctx.store.aiEnabled ? `<button class="btn btn-ghost btn-sm" type="button" data-action="ai-notes">${icon("sparkles")}<span>Draft from changes</span></button>` : ""}</div>
              <textarea class="input textarea" id="notes" name="notes" rows="3" maxlength="10000" placeholder="Changes people will notice in this version"></textarea></div>
            <div class="field"><span class="label">Files</span>
              <label class="dropzone" id="dropzone">
                <input type="file" id="files" multiple>
                ${icon("upload", "icon-lg")}<b>Drop installers here or browse</b>
                <span>.msi, .exe, .deb, .rpm, .AppImage, .dmg, .apk, .vsix, .whl, firmware images…</span>
              </label>
              <ul class="pending" id="pending"></ul></div>
            <div class="field" id="rollout-field"><span class="label">Who gets it</span>
              <label class="switch-row"><input type="radio" name="rollout" value="all" checked><span><b>Everyone</b></span></label>
              <label class="switch-row"><input type="radio" name="rollout" value="staged"><span><b>Some people first</b><span class="help">Start with a share of people or chosen teams, then widen it from the release list. The app's owner always gets it.</span></span></label>
              <div id="rollout-picks" class="rollout-picks" hidden></div></div>
            <div class="field"><span class="label">SBOM <span class="optional">(optional)</span></span>
              <label class="dropzone dropzone-sm" id="sbom-drop">
                <input type="file" id="sbom-file" accept=".json,application/json">
                ${icon("layers")}<b data-sbom-name>Add the SBOM from your build</b>
                <span>CycloneDX or SPDX JSON. Without one, Kofra lists what your lock files and packages name.</span>
              </label></div>
            <div class="field" id="source-field" hidden><span class="label">Source code <span class="optional" id="source-optional">(optional)</span></span><div id="source-picker"></div></div>
            <div id="approval-box"></div>
            <div id="release-msg" role="alert"></div>
            <div class="progress" id="progress" hidden><span></span></div>
            <div class="form-actions">
              <span class="help" id="approval-help"></span>
              <button class="btn btn-primary" type="submit" id="release-submit">${icon("upload")}<span>Upload release</span></button></div>
          </form>
        </section>

        <section class="card panel">
          <div class="panel-head panel-head-row"><h2>Listing</h2>
            ${ctx.store.aiEnabled ? `<button class="btn btn-ghost btn-sm" type="button" data-action="ai-listing">${icon("sparkles")}<span>Improve with AI</span></button>` : ""}</div>
          <form id="listing-form">
            <div class="icon-row">${appTile(app, "lg")}<label class="btn btn-secondary btn-sm file-btn">${icon("image")}<span>Change icon</span>
              <input type="file" id="icon-input" accept="image/png,image/jpeg,image/webp"></label><span class="help">Square, at least 256×256.</span></div>
            <div class="field"><label class="label" for="l-name">App name</label><input class="input" id="l-name" name="name" maxlength="80" value="${esc(app.name)}"></div>
            <div class="field"><label class="label" for="l-summary">One-line summary</label><input class="input" id="l-summary" name="summary" maxlength="140" value="${esc(app.summary)}"></div>
            <div class="field"><label class="label" for="l-desc">Description</label><textarea class="input textarea" id="l-desc" name="description" rows="6" maxlength="10000">${esc(app.description)}</textarea></div>
            <div class="row2">
              <div class="field"><label class="label" for="l-cat">Category</label><input class="input" id="l-cat" name="category" maxlength="40" value="${esc(app.category ?? "")}"></div>
              <div class="field"><label class="label" for="l-home">Docs or homepage</label><input class="input" id="l-home" name="homepage" type="url" maxlength="300" value="${esc(app.homepage ?? "")}"></div>
            </div>
            <div class="form-actions"><button class="btn btn-secondary" type="submit">Save listing</button></div>
          </form>
        </section>

        <section class="card panel">
          <div class="panel-head"><h2>Publish from CI</h2><p>Releases can come straight from your pipeline with an API token.</p></div>
          <pre class="code"><code>- uses: vineetjk/kofra/integrations/github-action@main
  with:
    server: ${esc(storeOrigin)}
    token: \${{ secrets.KOFRA_TOKEN }}
    app: ${esc(slug)}
    version: \${{ github.ref_name }}
    files: |
      dist/*.msi
      dist/*.deb</code></pre>
          <a class="btn btn-secondary btn-sm" href="/account" data-link>${icon("key-round")}<span>Create an API token</span></a>
        </section>
      </div>
      <div class="manage-col">
        <section class="card panel">
          <div class="panel-head"><h2>Releases</h2></div>
          <div id="releases">${releaseList(app, can(ctx.user, "releases.withdraw"))}</div>
        </section>

        <section class="card panel">
          <div class="panel-head"><h2>Screenshots</h2><p>PNG, JPEG or WebP, up to 10 MB each. The first one leads the gallery.</p></div>
          <div class="shot-grid" id="shots"></div>
          <label class="btn btn-secondary btn-sm file-btn">${icon("image")}<span>Add screenshots</span><input type="file" id="shot-input" accept="image/png,image/jpeg,image/webp" multiple></label>
        </section>

        <section class="card panel" id="access-panel">
          <div class="panel-head"><h2>Who can see it</h2><p>Limit this app to some teams, such as a hardware group. Everyone else won't see it in the store or be able to download it.</p></div>
          <form id="access-form" novalidate>
            <label class="switch-row"><input type="radio" name="vis" value="everyone" ${app.visibility === "teams" || app.visibility === "request" ? "" : "checked"}><span><b>Everyone who can sign in</b></span></label>
            <label class="switch-row"><input type="radio" name="vis" value="teams" ${app.visibility === "teams" ? "checked" : ""}><span><b>Only chosen teams</b><span class="help">Hidden from everyone else. You and the admins can always see it.</span></span></label>
            <label class="switch-row"><input type="radio" name="vis" value="request" ${app.visibility === "request" ? "checked" : ""}><span><b>Listed, but people ask to use it</b><span class="help">Everyone sees its name and summary. Files stay locked until you or an admin approve a request. Chosen teams below get in without asking.</span></span></label>
            <div id="team-picks" class="team-picks" ${app.visibility === "everyone" ? "hidden" : ""}></div>
            <div id="access-msg" role="alert"></div>
            <div class="form-actions"><button class="btn btn-secondary" type="submit">Save</button></div>
          </form>
        </section>

        <section class="card panel" id="requests-panel" hidden>
          <div class="panel-head"><h2>Access requests</h2><p>People who asked to use this app, and anyone you've let in one by one.</p></div>
          <div id="requests"></div>
        </section>
      </div>
    </div>`;
  const $ = (id) => view.querySelector(`#${id}`);

  /* ---------- approval: which flow the next release goes through, and its questions ---------- */
  let approval = { review: false };
  try { approval = await api(`/api/v1/approval-flows/preview?slug=${encodeURIComponent(slug)}`); } catch { /* the server decides anyway */ }
  if (approval.review) {
    const f = approval.flow;
    $("approval-help").textContent = f.stages.length > 1 ? `It goes live once ${f.stages.length} steps approve it.` : "It goes live once it's approved.";
    $("approval-box").innerHTML = `<div class="approval-box">
      <p class="approval-flow-name">${icon("route", "icon-sm")}<span>This release goes through <b>${esc(f.name)}</b></span></p>
      ${stepsHTML(f, 0, "todo")}
      ${f.fields.length ? `<p class="help">The approvers need these details.</p>${f.fields.map((q) => {
        const id = `detail-${q.key}`;
        const req = q.required ? "required" : "";
        const input = q.kind === "textarea" ? `<textarea class="input textarea" id="${id}" name="detail:${esc(q.key)}" rows="3" maxlength="4000" ${req}></textarea>`
          : q.kind === "select" ? `<select class="select" id="${id}" name="detail:${esc(q.key)}" ${req}><option value="">Choose…</option>${q.options.map((o) => `<option>${esc(o)}</option>`).join("")}</select>`
          : `<input class="input" id="${id}" name="detail:${esc(q.key)}" ${q.kind === "url" ? 'type="url" placeholder="https://"' : ""} maxlength="500" ${req}>`;
        return `<div class="field"><label class="label" for="${id}">${esc(q.label)}${q.required ? "" : ` <span class="optional">(optional)</span>`}</label>${input}${q.help ? `<p class="help">${esc(q.help)}</p>` : ""}</div>`;
      }).join("")}` : ""}
    </div>`;
  } else {
    $("approval-help").textContent = "It goes live as soon as it's uploaded.";
  }

  /* ---------- source code: where it comes from, and whether it's scanned before review ---------- */
  let picker = { collect: () => "" };
  const params = new URLSearchParams(location.search);
  try {
    const opts = await api("/api/v1/source/options");
    if (opts.gitlab || opts.svn || opts.zip) {
      $("source-field").hidden = false;
      $("source-optional").hidden = opts.required;
      picker = mountSourcePicker($("source-picker"), opts, { next: `/manage/${slug}` });
      if (opts.scanning?.on) $("approval-help").textContent = `It's scanned first, then ${approval.review ? "goes to review" : "goes live if it passes"}.`;
    }
  } catch { /* publishing still works without it */ }
  const glState = params.get("gitlab");
  if (glState) {
    toast({ connected: "GitLab connected. Pick your project below.", denied: "GitLab sign-in was cancelled", expired: "The GitLab sign-in took too long. Try again.", failed: "GitLab sign-in didn't work. Try again." }[glState] ?? "GitLab", glState === "connected" ? "success" : "error");
    history.replaceState(null, "", location.pathname);
    if (glState === "connected") $("release-panel").scrollIntoView({ block: "start" });
  }

  /* ---------- staged rollout ---------- */
  let rolloutTeams;
  const teamsForRollout = async () => rolloutTeams ??= (await api(`/api/v1/apps/${slug}/rollout-teams`)).items;
  $("release-form").addEventListener("change", async (e) => {
    if (e.target.name !== "rollout") return;
    const box = $("rollout-picks");
    box.hidden = e.target.value !== "staged";
    if (!box.hidden && !box.childElementCount) box.innerHTML = rolloutPicks(await teamsForRollout(), { percent: 10, teams: [] }, "new");
  });

  /* ---------- release upload ---------- */
  const pending = [];
  const renderPending = () => {
    $("pending").innerHTML = pending.map((p, i) => `<li>
      ${icon((OS[p.os] ?? OS.any).icon)}<span class="file-name">${esc(p.file.name)}</span><span class="text-muted num">${bytes(p.file.size)}</span>
      <select class="select select-sm" data-i="${i}" data-k="os" aria-label="Platform for ${esc(p.file.name)}">${OS_OPTIONS.map((o) => `<option value="${o}" ${o === p.os ? "selected" : ""}>${esc(OS[o]?.label ?? o)}</option>`).join("")}</select>
      <select class="select select-sm" data-i="${i}" data-k="arch" aria-label="CPU for ${esc(p.file.name)}">${ARCH_OPTIONS.map((a) => `<option value="${a}" ${a === p.arch ? "selected" : ""}>${a === "any" ? "Any CPU" : a}</option>`).join("")}</select>
      <button class="btn btn-ghost btn-icon btn-sm" type="button" data-remove="${i}" aria-label="Remove ${esc(p.file.name)}">${icon("x")}</button></li>`).join("");
  };
  const addFiles = (list) => {
    for (const file of list) {
      if (pending.some((p) => p.file.name === file.name)) continue;
      pending.push({ file, os: guessOs(file.name), arch: guessArch(file.name) });
    }
    renderPending();
  };
  $("files").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
  const dz = $("dropzone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("over"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("over"); addFiles(e.dataTransfer.files); });
  $("sbom-file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    $("sbom-drop").querySelector("[data-sbom-name]").textContent = f ? `${f.name} · ${bytes(f.size)}` : "Add the SBOM from your build";
  });
  $("pending").addEventListener("change", (e) => { const s = e.target.closest("select"); if (s) pending[+s.dataset.i][s.dataset.k] = s.value; });
  $("pending").addEventListener("click", (e) => { const b = e.target.closest("[data-remove]"); if (b) { pending.splice(+b.dataset.remove, 1); renderPending(); } });

  $("release-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const msg = $("release-msg");
    msg.innerHTML = "";
    const fail = (t) => { msg.innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span></span></div>`; msg.querySelector("span").textContent = t; };
    if (!form.version.checkValidity()) { form.version.focus(); return fail("Version: use something like 1.2.3"); }
    if (!pending.length) return fail("Add at least one file");
    const details = [...form.querySelectorAll('[name^="detail:"]')];
    const missing = details.find((el) => !el.checkValidity());
    if (missing) { missing.focus(); return fail(`${missing.labels?.[0]?.textContent?.replace("(optional)", "").trim()}: ${missing.validationMessage}`); }
    const fd = new FormData();
    for (const el of details) if (el.value.trim()) fd.append(el.name, el.value.trim());
    fd.append("version", form.version.value.trim());
    fd.append("channel", form.channel.value);
    fd.append("notes", form.notes.value);
    for (const p of pending) { fd.append(`os:${p.file.name}`, p.os); fd.append(`arch:${p.file.name}`, p.arch); }
    for (const p of pending) fd.append("files", p.file, p.file.name);
    if (form.elements.rollout.value === "staged") {
      const r = readPicks($("rollout-picks"));
      if (r.problem) return fail(r.problem);
      fd.append("rolloutPercent", String(r.percent));
      fd.append("rolloutTeams", r.teams.join(","));
    }
    const sbomFile = $("sbom-file").files[0];
    if (sbomFile) fd.append("sbom", sbomFile, sbomFile.name);
    const sourceProblem = picker.collect(fd);
    if (sourceProblem) return fail(sourceProblem);
    const bar = $("progress");
    bar.hidden = false;
    $("release-submit").disabled = true;
    try {
      const r = await upload(`/api/v1/apps/${slug}/releases`, fd, (f) => bar.firstElementChild.style.width = `${Math.round(f * 100)}%`);
      const staged = r.rollout && (r.rollout.percent < 100 || r.rollout.teams.length);
      toast(r.state === "published" ? (staged ? `Version ${r.version} is out to ${rolloutText(r.rollout.percent, r.rollout.teams.length)}` : `Version ${r.version} is live`) : r.state === "scanning" ? `Version ${r.version} is being scanned. You'll get an email if it needs fixes.` : `Version ${r.version} was sent for approval${r.approval ? ` (${r.approval.flow})` : ""}`);
      ctx.navigate(`/manage/${slug}`, { replace: true });
    } catch (err) {
      fail(err instanceof ApiError ? `${err.message} ${err.detailText}`.trim() : "Upload failed");
    } finally {
      bar.hidden = true;
      $("release-submit").disabled = false;
    }
  });

  /* ---------- screenshots ---------- */
  const renderShots = () => {
    $("shots").innerHTML = app.screenshots.length
      ? app.screenshots.map((s) => `<div class="shot-item"><figure><img src="${esc(s.url)}" alt="${esc(s.caption ?? "")}" loading="lazy"><button class="btn btn-secondary btn-icon btn-sm" type="button" data-shot-del="${s.id}" aria-label="Delete screenshot">${icon("trash-2")}</button></figure>
          <p class="shot-caption ${s.caption ? "" : "is-empty"}" title="${esc(s.caption ?? "")}">${s.caption ? esc(s.caption) : "No alt text yet"}</p>
          ${ctx.store.aiEnabled ? `<button class="link-btn" type="button" data-describe="${s.id}">${icon("sparkles", "icon-sm")}<span>${s.caption ? "Rewrite alt text" : "Write alt text"}</span></button>` : ""}</div>`).join("")
      : `<p class="text-muted">No screenshots yet. Apps with screenshots get noticeably more installs.</p>`;
  };
  renderShots();
  $("shot-input").addEventListener("change", async (e) => {
    const fd = new FormData();
    for (const f of e.target.files) fd.append("files", f, f.name);
    e.target.value = "";
    try {
      const r = await api(`/api/v1/apps/${slug}/screenshots`, { method: "POST", form: fd });
      app.screenshots.push(...r.items);
      renderShots();
      toast(`${r.items.length} screenshot${r.items.length > 1 ? "s" : ""} added`);
    } catch (err) { toast(err.message, "error"); }
  });
  $("shots").addEventListener("click", async (e) => {
    const d = e.target.closest("[data-describe]");
    if (d) {
      d.disabled = true;
      d.lastChild.textContent = "Describing…";
      try {
        const r = await api(`/api/v1/apps/${slug}/screenshots/${d.dataset.describe}/describe`, { method: "POST" });
        app.screenshots.find((x) => x.id === d.dataset.describe).caption = r.caption;
        renderShots();
        toast("Alt text added");
      } catch (err) { toast(err.message, "error"); renderShots(); }
      return;
    }
    const id = e.target.closest("[data-shot-del]")?.dataset.shotDel;
    if (!id) return;
    await api(`/api/v1/apps/${slug}/screenshots/${id}`, { method: "DELETE" });
    app.screenshots = app.screenshots.filter((s) => s.id !== id);
    renderShots();
  });

  /* ---------- listing and icon ---------- */
  $("icon-input").addEventListener("change", async (e) => {
    const fd = new FormData();
    fd.append("file", e.target.files[0], e.target.files[0].name);
    try {
      await api(`/api/v1/apps/${slug}/icon`, { method: "POST", form: fd });
      toast("Icon updated");
      ctx.navigate(`/manage/${slug}`, { replace: true });
    } catch (err) { toast(err.message, "error"); }
  });
  /* ---------- who can see it ---------- */
  {
    const picks = $("team-picks"), msg = $("access-msg");
    const chosen = new Set(app.teams.map((t) => t.id));
    const { items: teams } = await api("/api/v1/teams");
    picks.innerHTML = teams.length
      ? teams.map((t) => `<label class="switch-row"><input type="checkbox" value="${esc(t.id)}" ${chosen.has(t.id) ? "checked" : ""}><span>${esc(t.name)} <span class="text-muted">${t.members} ${t.members === 1 ? "person" : "people"}</span></span></label>`).join("")
      : `<p class="help">${ctx.user.role === "admin" ? `No teams yet. <a href="/console/teams" data-link>Create one</a> first.` : "You aren't in any team yet. Ask an admin to add you to one."}</p>`;
    const reqPanel = $("requests-panel"), reqBox = $("requests");
    async function showRequests() {
      const mode = $("access-form").elements.vis.value;
      reqPanel.hidden = mode !== "request";
      if (reqPanel.hidden) return;
      try {
        const [{ items: asks }, { items: people }] = await Promise.all([api(`/api/v1/access-requests?app=${slug}`), api(`/api/v1/apps/${slug}/access`)]);
        const waiting = asks.filter((r) => r.status === "pending");
        reqBox.innerHTML = `${waiting.length ? waiting.map((r) => `<div class="switch-row"><span><b>${esc(r.user.name || r.user.email)}</b> <span class="text-muted">${esc(r.user.email)} · ${esc(timeAgo(r.createdAt))}</span>${r.note ? `<span class="help">${esc(r.note)}</span>` : ""}</span>
            <span class="row-actions"><button class="btn btn-secondary btn-sm" type="button" data-send-back="${r.id}">Send back</button><button class="btn btn-primary btn-sm" type="button" data-ok="${r.id}">Approve</button></span></div>`).join("") : `<p class="help">No requests waiting.</p>`}
          ${people.length ? `<h3>Let in one by one</h3>${people.map((p) => `<div class="switch-row"><span>${esc(p.name || p.email)} <span class="text-muted">${esc(p.email)}</span></span><button class="btn btn-ghost btn-sm" type="button" data-revoke="${p.id}">Remove</button></div>`).join("")}` : ""}`;
      } catch (err) { reqBox.innerHTML = `<p class="help">${esc(err.message ?? "Couldn't load requests")}</p>`; }
    }
    reqBox.addEventListener("click", async (e) => {
      const ok = e.target.closest("[data-ok]")?.dataset.ok, back = e.target.closest("[data-send-back]")?.dataset.sendBack, rev = e.target.closest("[data-revoke]")?.dataset.revoke;
      try {
        if (ok) { await api(`/api/v1/access-requests/${ok}/approve`, { method: "POST", body: {} }); toast("Approved"); }
        else if (back) {
          const note = prompt("Why is this being sent back? They will see your reason.");
          if (!note?.trim()) return;
          await api(`/api/v1/access-requests/${back}/reject`, { method: "POST", body: { note: note.trim() } }); toast("Sent back");
        } else if (rev) { await api(`/api/v1/apps/${slug}/access/${rev}`, { method: "DELETE" }); toast("Removed"); }
        else return;
        showRequests();
      } catch (err) { toast(err.message, "error"); }
    });
    showRequests();
    $("access-form").addEventListener("change", (e) => { if (e.target.name === "vis") picks.hidden = e.target.value === "everyone"; });
    $("access-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const vis = $("access-form").elements.vis.value;
      const teamIds = [...picks.querySelectorAll("input:checked")].map((i) => i.value);
      try {
        await api(`/api/v1/apps/${slug}`, { method: "PATCH", body: { visibility: vis, teamIds } });
        msg.innerHTML = "";
        toast(vis === "teams" ? "Now limited to the chosen teams" : vis === "request" ? "People can now ask to use it" : "Now visible to everyone");
        showRequests();
      } catch (err) {
        msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`;
        msg.querySelector("span").textContent = `${err.message ?? "Couldn't save"} ${err.detailText ?? ""}`.trim();
      }
    });
  }

  $("listing-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      await api(`/api/v1/apps/${slug}`, { method: "PATCH", body });
      toast("Listing saved");
    } catch (err) { toast(err instanceof ApiError ? `${err.message} ${err.detailText}` : "Couldn't save", "error"); }
  });

  /* ---------- AI helpers ---------- */
  view.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-action]")?.dataset.action;
    if (act === "ai-listing") {
      const btn = e.target.closest("button");
      const f = $("listing-form");
      btn.disabled = true;
      try {
        const r = await api("/api/v1/ai/listing", { method: "POST", body: {
          name: f.name.value, type: app.type, summary: f.summary.value, description: f.description.value,
          notes: app.latest?.notes ?? undefined, fileNames: app.latest?.files.map((x) => x.fileName),
        } });
        f.summary.value = r.summary;
        f.description.value = r.description;
        if (r.category && !f.category.value) f.category.value = r.category;
        toast("Draft filled in. Review it, then save.");
      } catch (err) { toast(err.message, "error"); }
      btn.disabled = false;
    }
    if (act === "ai-notes") {
      const changes = prompt("Paste the changes in this version (commit messages, a changelog or a few notes):");
      if (!changes?.trim()) return;
      const btn = e.target.closest("button");
      btn.disabled = true;
      try {
        const r = await api("/api/v1/ai/release-notes", { method: "POST", body: { name: app.name, version: $("release-form").version.value || "next", changes } });
        $("release-form").notes.value = r.notes;
        toast("Release notes drafted. Edit them as you like.");
      } catch (err) { toast(err.message, "error"); }
      btn.disabled = false;
    }
  });

  const openScan = params.get("scan");
  if (openScan && app.releases.some((r) => r.id === openScan)) {
    history.replaceState(null, "", location.pathname);
    showScanReport(view, openScan, { canFix: true, onChange: () => ctx.navigate(`/manage/${slug}`, { replace: true }) }).catch(() => {});
  }

  $("releases").addEventListener("click", async (e) => {
    const trail = e.target.closest("[data-approvals]")?.dataset.approvals;
    if (trail) return showApprovals(view, trail);
    const addSbom = e.target.closest("[data-sbom-add]")?.dataset.sbomAdd;
    if (addSbom) return pickSbom(slug, addSbom, () => ctx.navigate(`/manage/${slug}`, { replace: true }));
    const scan = e.target.closest("[data-scan]")?.dataset.scan;
    if (scan) return showScanReport(view, scan, { canFix: true, onChange: () => ctx.navigate(`/manage/${slug}`, { replace: true }) });
    const widen = e.target.closest("[data-widen]")?.dataset.widen;
    if (widen) return showWiden(view, app.releases.find((r) => r.id === widen), await teamsForRollout(), () => ctx.navigate(`/manage/${slug}`, { replace: true }));
    const back = e.target.closest("[data-rollback]")?.dataset.rollback;
    if (back) return showRollback(view, app, back, () => ctx.navigate(`/manage/${slug}`, { replace: true }));
    const again = e.target.closest("[data-restore]")?.dataset.restore;
    if (again) {
      const r = app.releases.find((x) => x.id === again);
      if (!confirm(`Release version ${r.version} again? It goes back to the people it was out to before.`)) return;
      try {
        await api(`/api/v1/releases/${again}/restore`, { method: "POST" });
        toast(`Version ${r.version} is out again`);
        ctx.navigate(`/manage/${slug}`, { replace: true });
      } catch (err) { toast(err.message, "error"); }
      return;
    }
    const id = e.target.closest("[data-yank]")?.dataset.yank;
    if (!id || !confirm("Withdraw this release? People won't be able to download it any more.")) return;
    try {
      await api(`/api/v1/releases/${id}/yank`, { method: "POST" });
      ctx.navigate(`/manage/${slug}`, { replace: true });
    } catch (err) { toast(err.message, "error"); }
  });
}

/** Lets the publisher attach or replace a version's SBOM after it was uploaded. */
function pickSbom(slug, version, done) {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
  input.addEventListener("change", async () => {
    const f = input.files[0];
    if (!f) return;
    const fd = new FormData();
    fd.append("sbom", f, f.name);
    try {
      const r = await upload(`/api/v1/apps/${encodeURIComponent(slug)}/releases/${encodeURIComponent(version)}/sbom`, fd);
      toast(`SBOM added to ${version}: ${r.components} ${r.components === 1 ? "component" : "components"}`);
      done();
    } catch (err) { toast(err instanceof ApiError ? `${err.message} ${err.detailText}`.trim() : "Couldn't add the SBOM", "error"); }
  });
  input.click();
}

const sbomHref = (app, r) => `/api/v1/apps/${encodeURIComponent(app.slug)}/releases/${encodeURIComponent(r.version)}/sbom`;

function suggestVersion(v) {
  if (!v) return "1.0.0";
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? `${m[1]}.${m[2]}.${+m[3] + 1}` : "";
}

/** "10% of people and 2 teams", "2 teams", "everyone". */
function rolloutText(percent, teamCount) {
  if (percent >= 100) return "everyone";
  const teams = teamCount ? `${teamCount} ${teamCount === 1 ? "team" : "teams"}` : "";
  return percent > 0 ? `${percent}% of people${teams ? ` and ${teams}` : ""}` : teams;
}

const isStaged = (r) => r.state === "published" && r.rollout && (r.rollout.percent < 100 || r.rollout.teams.length > 0);

/** The share and team choices, used on the release form and in the widen dialog. */
function rolloutPicks(teams, current, key) {
  const chosen = new Set(current.teams.map((t) => t.id ?? t));
  return `<div class="field"><label class="label" for="rp-percent-${key}">Share of people</label>
      <div class="input-group rp-percent"><input class="input num" type="number" inputmode="numeric" min="0" max="100" step="1" id="rp-percent-${key}" value="${current.percent}"><span class="addon addon-end">%</span></div>
      <p class="help">Each person is picked by a fixed draw, so the same people keep it as you widen it. Use 0% to give it only to the teams below.</p></div>
    <div class="field"><span class="label">Teams that get it now <span class="optional">(optional)</span></span>
      ${teams.length ? `<div class="chip-row">${teams.map((t) => `<label class="check-pill"><input type="checkbox" value="${esc(t.id)}" ${chosen.has(t.id) ? "checked" : ""}><span>${esc(t.name)}</span></label>`).join("")}</div>`
        : `<p class="help">This store has no teams yet, so only the share above applies.</p>`}</div>`;
}

function readPicks(root) {
  const el = root.querySelector('input[type="number"]');
  const percent = Number(el.value);
  const teams = [...root.querySelectorAll('input[type="checkbox"]:checked')].map((i) => i.value);
  if (el.value === "" || !Number.isInteger(percent) || percent < 0 || percent > 100) return { problem: "Share of people: use a whole number from 0 to 100" };
  if (percent === 0 && !teams.length) return { problem: "Pick a share above 0% or at least one team" };
  return { percent, teams };
}

function dialogIn(view, id) {
  let d = view.querySelector(`#${id}`);
  if (!d) { d = document.createElement("dialog"); d.className = "modal"; d.id = id; view.append(d); }
  return d;
}

/** Widen (or narrow) a staged version, or release it to everyone. */
function showWiden(view, rel, teams, done) {
  const d = dialogIn(view, "widen-dialog");
  d.innerHTML = `<form novalidate><h2>Roll out version ${esc(rel.version)}</h2>
    <p>It's out to ${esc(rolloutText(rel.rollout.percent, rel.rollout.teams.length))} now.</p>
    <div class="rollout-picks">${rolloutPicks(teams, rel.rollout, "widen")}</div>
    <div role="alert" class="rollout-msg"></div>
    <div class="form-actions"><button class="btn btn-secondary rp-everyone" type="button" data-everyone>Release to everyone</button>
      <button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save</button></div></form>`;
  const form = d.querySelector("form"), msg = d.querySelector(".rollout-msg");
  const save = async (body) => {
    try {
      await api(`/api/v1/releases/${rel.id}/rollout`, { method: "PUT", body });
      d.close();
      toast(body.percent >= 100 ? `Version ${rel.version} is out to everyone` : `Version ${rel.version} is out to ${rolloutText(body.percent, body.teams.length)}`);
      done();
    } catch (err) { msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`; msg.querySelector("span").textContent = `${err.message} ${err.detailText ?? ""}`.trim(); }
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const r = readPicks(form);
    if (r.problem) { msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`; msg.querySelector("span").textContent = r.problem; return; }
    save({ percent: r.percent, teams: r.teams });
  });
  d.querySelector("[data-everyone]").addEventListener("click", () => save({ percent: 100, teams: [] }));
  d.querySelector("[data-close]").addEventListener("click", () => d.close());
  d.showModal();
}

/** Make an earlier version the newest again. Every newer live version is taken out of use. */
function showRollback(view, app, version, done) {
  const target = app.releases.find((r) => r.version === version);
  const newer = app.releases.filter((r) => r.state === "published" && r.publishedAt > target.publishedAt).map((r) => r.version);
  const d = dialogIn(view, "rollback-dialog");
  d.innerHTML = `<form novalidate><h2>Roll back to version ${esc(version)}?</h2>
    <p>${newer.length === 1 ? `Version ${esc(newer[0])} is` : `Versions ${newer.map(esc).join(", ")} are`} taken out of use, and everyone gets ${esc(version)} again. You can release ${newer.length === 1 ? "it" : "them"} again later from this list.</p>
    <div class="field"><label class="label" for="rollback-reason">Reason <span class="optional">(optional)</span></label>
      <textarea class="input textarea" id="rollback-reason" rows="2" maxlength="500" placeholder="For example: crashes on start for some people"></textarea>
      <p class="help">Kept in the audit log and shown beside the rolled-back version.</p></div>
    <div role="alert" class="rollout-msg"></div>
    <div class="form-actions"><button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Roll back</button></div></form>`;
  const form = d.querySelector("form"), msg = d.querySelector(".rollout-msg");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api(`/api/v1/apps/${app.slug}/rollback`, { method: "POST", body: { version, reason: form.querySelector("textarea").value.trim() || undefined } });
      d.close();
      toast(`Rolled back to version ${version}`);
      done();
    } catch (err) { msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`; msg.querySelector("span").textContent = `${err.message} ${err.detailText ?? ""}`.trim(); }
  });
  d.querySelector("[data-close]").addEventListener("click", () => d.close());
  d.showModal();
}

/** A release's approval record: its steps, the publisher's answers and every decision. */
async function showApprovals(view, id) {
  const a = await api(`/api/v1/releases/${id}/approvals`);
  let dialog = view.querySelector("#approvals-dialog");
  if (!dialog) { dialog = document.createElement("dialog"); dialog.className = "modal modal-wide"; dialog.id = "approvals-dialog"; view.append(dialog); }
  dialog.innerHTML = `<h2>Approvals</h2>
    ${a.flow ? `<p class="approval-flow-name">${icon("route", "icon-sm")}<span>${esc(a.flow.name)}</span></p>${stepsHTML(a.flow, a.stage, a.state)}` : `<p class="text-muted">This release didn't need approval.</p>`}
    ${detailsHTML(a.details)}
    ${historyHTML(a.decisions) || (a.flow ? `<p class="text-muted">No decisions yet.</p>` : "")}
    <div class="form-actions"><button class="btn btn-secondary" type="button" data-close>Close</button></div>`;
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.showModal();
}

const scanFailText = (c) => [["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]].filter(([k]) => c[k]).map(([k, l]) => `${c[k]} ${l}`).join(", ");

function releaseList(app, isAdmin) {
  if (!app.releases.length) return `<p class="text-muted">No releases yet.</p>`;
  const STATE = { published: ["badge-success", "Live"], scanning: ["badge-info", "Scanning"], scan_failed: ["badge-danger", "Needs fixes"], in_review: ["badge-warning", "In review"], rejected: ["badge-danger", "Rejected"], yanked: ["badge-danger", "Withdrawn"], deprecated: ["", "Deprecated"], rolled_back: ["badge-warning", "Rolled back"] };
  const live = app.releases.filter((r) => r.state === "published" && r.publishedAt);
  const hasNewerLive = (r) => r.publishedAt && live.some((x) => x.id !== r.id && x.publishedAt > r.publishedAt);
  const teamNames = (r) => r.rollout.teams.map((t) => t.name).join(", ");
  const files = (r) => `<span class="file-icons" title="${esc(r.files.map((f) => platformLabel(f)).join("\n"))}">${[...new Set(r.files.map((f) => f.os))].map((os) => icon((OS[os] ?? OS.any).icon, "icon-sm")).join("")}<span>${r.files.length} ${r.files.length === 1 ? "file" : "files"}</span></span>`;
  const sbom = (r) => `<span>${r.sbom ? `SBOM <a href="${esc(sbomHref(app, r))}" download title="${r.sbom.origin === "publisher" ? "From your build" : "Made by Kofra"}">${r.sbom.components} ${r.sbom.components === 1 ? "component" : "components"}</a>` : "No SBOM"}${["yanked", "rejected"].includes(r.state) ? "" : ` <button class="link-btn" type="button" data-sbom-add="${esc(r.version)}">${r.sbom ? "Replace" : "Add"}</button>`}</span>`;
  return `<ul class="rel-list">
    ${app.releases.map((r) => `<li class="rel-row">
      <div class="rel-main">
        <div class="rel-title"><span class="ver">${esc(r.version)}</span>${r.channel !== "stable" ? `<span class="badge">${esc(r.channel)}</span>` : ""}${isStaged(r) ? `<span class="badge badge-dot badge-info">Rolling out</span>` : `<span class="badge badge-dot ${STATE[r.state]?.[0] ?? ""}">${STATE[r.state]?.[1] ?? esc(r.state)}</span>`}</div>
        <div class="rel-meta"><span>${esc(date(r.publishedAt ?? r.createdAt))}</span>${files(r)}${sbom(r)}${isStaged(r) ? `<span>To ${r.rollout.percent > 0 ? `${r.rollout.percent}% of people` : "only"}${r.rollout.teams.length ? `${r.rollout.percent > 0 ? " and " : " "}${esc(teamNames(r))}` : ""}</span>` : ""}</div>
        ${r.state === "rolled_back" ? `<p class="help">Rolled back ${esc(date(r.rolledBackAt))}${r.rollbackNote ? `: ${esc(r.rollbackNote)}` : ""}</p>` : ""}${r.reviewNote && r.state === "rejected" ? `<p class="help">${esc(r.reviewNote)}</p>` : ""}${r.state === "scan_failed" && r.scan?.counts ? `<p class="help">${scanFailText(r.scan.counts)}</p>` : ""}${r.state === "scanning" && r.scan?.status === "error" ? `<p class="help">The scan couldn't run</p>` : ""}
      </div>
      <div class="rel-actions">${r.scan ? `<button class="btn ${r.state === "scan_failed" ? "btn-secondary" : "btn-ghost"} btn-sm" type="button" data-scan="${r.id}">${icon("shield-check", "icon-sm")}<span>${r.state === "scan_failed" ? "Fix" : "Scan"}</span></button>` : ""}${["in_review", "rejected"].includes(r.state) || r.approved ? `<button class="btn btn-ghost btn-sm" type="button" data-approvals="${r.id}">${icon("route", "icon-sm")}<span>Approvals</span></button>` : ""}${isStaged(r) ? `<button class="btn btn-secondary btn-sm" type="button" data-widen="${r.id}">${icon("users", "icon-sm")}<span>Widen</span></button>` : ""}${["published", "deprecated"].includes(r.state) && hasNewerLive(r) ? `<button class="btn btn-ghost btn-sm" type="button" data-rollback="${esc(r.version)}">${icon("history", "icon-sm")}<span>Roll back to this</span></button>` : ""}${r.state === "rolled_back" ? `<button class="btn btn-ghost btn-sm" type="button" data-restore="${r.id}">${icon("refresh-cw", "icon-sm")}<span>Release again</span></button>` : ""}${isAdmin && r.state === "published" ? `<button class="btn btn-ghost btn-sm" type="button" data-yank="${r.id}">Withdraw</button>` : ""}</div>
    </li>`).join("")}</ul>`;
}
