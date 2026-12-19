import { APP_TYPES, api, emptyState, esc, icon, toast, typeOf } from "/assets/ui.js";

/*
 * Approval flows: which app types go through which steps, who approves each step, and what the publisher has to
 * tell the approvers. Types without a flow follow the store's review setting.
 */

const REVIEW_MODE = {
  auto: "publishes straight away",
  "new-apps": "store reviewers, first release",
  "every-release": "store reviewers, every release",
};
const KINDS = { text: "Short text", textarea: "Long text", url: "Web address", select: "Choice" };

/** Ready-made flows to start from. */
const STARTERS = [
  {
    name: "Desktop software", description: "Installers people run on their computers.", appTypes: ["windows", "macos", "linux"], appliesTo: "every-release",
    stages: [{ name: "Security", approvers: { kind: "reviewers" }, required: 1 }, { name: "IT", approvers: { kind: "reviewers" }, required: 1 }],
    fields: [
      { key: "vendor", label: "Vendor", help: "Who makes it", kind: "text", required: true, options: [] },
      { key: "licence", label: "Licence", help: "", kind: "select", required: true, options: ["Free / open source", "Paid, licence held", "Trial"] },
      { key: "business_reason", label: "Why people need it", help: "", kind: "textarea", required: true, options: [] },
      { key: "endpoints", label: "Internet addresses it contacts", help: "Every server it talks to, and why. Approvers compare this with Kofra's network check.", kind: "textarea", required: true, options: [] },
    ],
  },
  {
    name: "Mobile apps", description: "", appTypes: ["android", "ios"], appliesTo: "new-apps",
    stages: [{ name: "Review", approvers: { kind: "reviewers" }, required: 1 }],
    fields: [
      { key: "data_collected", label: "Data the app collects", help: "", kind: "textarea", required: true, options: [] },
      { key: "endpoints", label: "Internet addresses it contacts", help: "Every server it talks to, and why. Approvers compare this with Kofra's network check.", kind: "textarea", required: true, options: [] },
    ],
  },
];

const blankFlow = () => ({ name: "", description: "", appTypes: [], isDefault: false, appliesTo: "new-apps", includeAdmins: false, adminsOverride: true, stages: [{ name: "Review", approvers: { kind: "reviewers" }, required: 1 }], fields: [] });
const keyOf = (label) => (label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "") || "question").slice(0, 40);

export async function render(view, ctx) {
  ctx.setTitle("Approval flows");
  ctx.setCrumbs([["Admin"], ["Approval flows"]]);
  const [{ items: flows, reviewMode }, { items: teams }, { items: roles }] = await Promise.all([
    api("/api/v1/approval-flows"), api("/api/v1/teams"), api("/api/v1/roles"),
  ]);
  const types = (ctx.store.enabledAppTypes ?? Object.keys(APP_TYPES));
  const owner = Object.fromEntries(flows.flatMap((f) => f.appTypes.map((t) => [t, f])));
  const defaultFlow = flows.find((f) => f.isDefault);
  const approverName = (a) => a.kind === "reviewers" ? "Store reviewers" : a.kind === "team" ? `Team: ${teams.find((t) => t.id === a.id)?.name ?? "deleted"}` : `Role: ${roles.find((r) => r.id === a.id)?.name ?? "deleted"}`;

  view.innerHTML = `
    <div class="page-head"><div><h1>Approval flows</h1>
      <p>Decide which kinds of apps need which approvals before they're published. For example, Windows and macOS installers can go to Security and then IT, while VS Code extensions need one reviewer.</p></div>
      <button class="btn btn-primary" type="button" data-new>${icon("plus")}<span>New flow</span></button></div>
    <section class="card flow-map">
      <h2 class="section-title">Who approves what</h2>
      <div class="flow-map-grid">${types.map((t) => {
        const f = owner[t] ?? defaultFlow;
        const ty = typeOf(t);
        return `<div class="flow-map-row"><span>${icon(ty.icon, "icon-sm")}${esc(ty.plural)}</span>${icon("arrow-right", "icon-sm text-muted")}
          ${f ? `<span><b>${esc(f.name)}</b>${f.isDefault && !owner[t] ? ` <span class="badge">default</span>` : ""}</span>` : `<span class="text-muted">${esc(REVIEW_MODE[reviewMode] ?? reviewMode)}</span>`}</div>`;
      }).join("")}</div>
      <p class="help">The store's review setting is in <a class="text-link" href="/console/settings" data-link>Settings</a>. Admins' own releases skip approval unless a flow includes them.</p>
    </section>
    <div id="flows">${flows.length ? flows.map(flowCard).join("") : `<div class="card">${emptyState("route", "No approval flows yet", "Start from a common one, or make your own.",
      `<div class="chip-row">${STARTERS.map((s, i) => `<button class="btn btn-secondary btn-sm" type="button" data-starter="${i}">${esc(s.name)}</button>`).join("")}</div>`)}</div>`}</div>
    <dialog class="modal modal-wide" id="flow-dialog"><form id="flow-form" novalidate></form></dialog>`;

  const dialog = view.querySelector("#flow-dialog");
  const form = view.querySelector("#flow-form");
  let draft = null;

  function flowCard(f) {
    return `<article class="card flow-card" data-flow="${f.id}">
      <header><span class="role-ico">${icon("route")}</span>
        <div class="grow"><h2>${esc(f.name)} ${f.isDefault ? `<span class="badge badge-brand">Default for other types</span>` : ""}</h2>
          <p class="text-muted">${f.appTypes.length ? f.appTypes.map((t) => esc(typeOf(t).plural)).join(", ") : f.isDefault ? "Every type without its own flow" : "No app types yet"}
            · ${f.appliesTo === "every-release" ? "every release" : "first release of each app"}${f.waiting ? ` · <b>${f.waiting} waiting</b>` : ""}</p></div>
        <button class="btn btn-ghost btn-sm" type="button" data-edit>${icon("pencil")}<span>Edit</span></button>
        <button class="btn btn-ghost btn-sm" type="button" data-delete aria-label="Delete ${esc(f.name)}">${icon("trash-2")}</button></header>
      <ol class="approval-steps">${f.stages.map((s, i) => `<li data-state="todo"><span class="dot">${i + 1}</span><span><b>${esc(s.name)}</b><small>${esc(approverName(s.approvers))}${s.required > 1 ? ` · ${s.required} approvals` : ""}</small></span></li>`).join("")}</ol>
      ${f.fields.length ? `<p class="help">The publisher answers: ${f.fields.map((q) => esc(q.label) + (q.required ? "" : " (optional)")).join(", ")}</p>` : ""}
    </article>`;
  }

  /* ---------- the editor ---------- */

  const approverOptions = (a) => [
    `<option value="reviewers" ${a.kind === "reviewers" ? "selected" : ""}>Store reviewers</option>`,
    teams.length ? `<optgroup label="Teams">${teams.map((t) => `<option value="team:${t.id}" ${a.kind === "team" && a.id === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</optgroup>` : "",
    roles.length ? `<optgroup label="Roles">${roles.map((r) => `<option value="role:${r.id}" ${a.kind === "role" && a.id === r.id ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</optgroup>` : "",
  ].join("");

  function paint() {
    const d = draft;
    form.innerHTML = `
      <h2>${d.id ? `Edit ${esc(d.name)}` : "New approval flow"}</h2>
      <div class="field"><label class="label" for="f-name">Name</label><input class="input" id="f-name" data-k="name" required maxlength="60" value="${esc(d.name)}" placeholder="e.g. Desktop software"></div>
      <div class="field"><label class="label" for="f-desc">Description</label><input class="input" id="f-desc" data-k="description" maxlength="300" value="${esc(d.description)}"></div>
      <fieldset class="field"><legend class="label">App types</legend>
        <div class="type-checks">${types.map((t) => {
          const other = owner[t] && owner[t].id !== d.id ? owner[t] : null;
          return `<label class="check-pill${other ? " is-taken" : ""}" ${other ? `title="Uses ${esc(other.name)}"` : ""}><input type="checkbox" data-type="${esc(t)}" ${d.appTypes.includes(t) ? "checked" : ""} ${other ? "disabled" : ""}>${icon(typeOf(t).icon, "icon-sm")}${esc(typeOf(t).plural)}</label>`;
        }).join("")}</div>
        <label class="switch-row"><input type="checkbox" data-k="isDefault" ${d.isDefault ? "checked" : ""}><span><b>Use for every other type</b><small>Types without their own flow go through this one instead of the store's review setting.</small></span></label>
      </fieldset>
      <div class="field"><label class="label" for="f-applies">Which releases</label><select class="select" id="f-applies" data-k="appliesTo">
        <option value="new-apps" ${d.appliesTo === "new-apps" ? "selected" : ""}>The first release of each app; later ones publish straight away</option>
        <option value="every-release" ${d.appliesTo === "every-release" ? "selected" : ""}>Every release</option></select></div>

      <fieldset class="field"><legend class="label">Steps, in order</legend>
        <p class="help">Each step must be approved before the next starts. Sending back at any step stops the release.</p>
        <ol class="stage-editor">${d.stages.map((s, i) => `<li data-stage="${i}">
          <span class="dot">${i + 1}</span>
          <input class="input" data-s="name" value="${esc(s.name)}" maxlength="60" required aria-label="Step ${i + 1} name" placeholder="e.g. IT">
          <select class="select" data-s="approvers" aria-label="Who approves step ${i + 1}">${approverOptions(s.approvers)}</select>
          <label class="stage-required"><input class="input" type="number" min="1" max="20" data-s="required" value="${s.required}" aria-label="Approvals needed at step ${i + 1}"><span>approval${s.required === 1 ? "" : "s"}</span></label>
          <span class="stage-tools">
            <button class="btn btn-ghost btn-icon btn-sm" type="button" data-move="${i}:-1" ${i === 0 ? "disabled" : ""} aria-label="Move up">${icon("chevron-down", "flip")}</button>
            <button class="btn btn-ghost btn-icon btn-sm" type="button" data-move="${i}:1" ${i === d.stages.length - 1 ? "disabled" : ""} aria-label="Move down">${icon("chevron-down")}</button>
            <button class="btn btn-ghost btn-icon btn-sm" type="button" data-drop-stage="${i}" ${d.stages.length === 1 ? "disabled" : ""} aria-label="Remove step">${icon("x")}</button></span>
        </li>`).join("")}</ol>
        ${d.stages.length < 10 ? `<button class="btn btn-secondary btn-sm" type="button" data-add-stage>${icon("plus")}<span>Add a step</span></button>` : ""}
        ${!teams.length || !roles.length ? `<p class="help">To have a group such as IT approve a step, create a <a class="text-link" href="/console/teams" data-link>team</a> or a <a class="text-link" href="/console/roles" data-link>role</a> first.</p>` : ""}
      </fieldset>

      <fieldset class="field"><legend class="label">Questions for the publisher</legend>
        <p class="help">Asked on the publish form; approvers see the answers next to the files.</p>
        <div class="field-editor">${d.fields.map((q, i) => `<div class="field-row" data-field="${i}">
          <input class="input" data-q="label" value="${esc(q.label)}" maxlength="80" placeholder="Question, e.g. Vendor" aria-label="Question ${i + 1}">
          <select class="select" data-q="kind" aria-label="Answer type">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${q.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select>
          <label class="inline-check"><input type="checkbox" data-q="required" ${q.required ? "checked" : ""}>Required</label>
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-drop-field="${i}" aria-label="Remove question">${icon("x")}</button>
          ${q.kind === "select" ? `<input class="input field-options" data-q="options" value="${esc(q.options.join(", "))}" placeholder="Choices, separated by commas" aria-label="Choices">` : ""}
        </div>`).join("")}</div>
        ${d.fields.length < 20 ? `<button class="btn btn-secondary btn-sm" type="button" data-add-field>${icon("plus")}<span>Add a question</span></button>` : ""}
      </fieldset>

      <fieldset class="field"><legend class="label">Admins</legend>
        <label class="switch-row"><input type="checkbox" data-k="adminsOverride" ${d.adminsOverride ? "checked" : ""}><span><b>Admins can decide any step</b><small>Useful when an approver is away. It's recorded as an admin decision.</small></span></label>
        <label class="switch-row"><input type="checkbox" data-k="includeAdmins" ${d.includeAdmins ? "checked" : ""}><span><b>Admins' own releases go through this flow too</b><small>Off: releases by admins publish straight away.</small></span></label>
      </fieldset>
      <div id="flow-msg" role="alert"></div>
      <div class="form-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save flow</button></div>`;
  }

  function open(flow) {
    draft = structuredClone(flow);
    paint();
    dialog.showModal();
    form.querySelector("#f-name").focus();
  }

  // Keep the draft in step with what's typed, so repainting (adding a step) loses nothing.
  form.addEventListener("input", (e) => sync(e.target));
  form.addEventListener("change", (e) => { sync(e.target); if (e.target.matches('[data-q="kind"], [data-s="required"]')) paint(); });
  function sync(el) {
    const d = draft;
    if (el.dataset.k) d[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value;
    if (el.dataset.type) d.appTypes = el.checked ? [...new Set([...d.appTypes, el.dataset.type])] : d.appTypes.filter((t) => t !== el.dataset.type);
    const si = el.closest("[data-stage]")?.dataset.stage;
    if (si !== undefined && el.dataset.s) {
      const s = d.stages[+si];
      if (el.dataset.s === "name") s.name = el.value;
      if (el.dataset.s === "required") s.required = Math.max(1, Math.min(20, +el.value || 1));
      if (el.dataset.s === "approvers") { const [kind, id] = el.value.split(":"); s.approvers = id ? { kind, id } : { kind }; }
    }
    const fi = el.closest("[data-field]")?.dataset.field;
    if (fi !== undefined && el.dataset.q) {
      const q = d.fields[+fi];
      if (el.dataset.q === "label") { q.label = el.value; if (!q.keyFixed) q.key = keyOf(el.value); }
      if (el.dataset.q === "kind") q.kind = el.value;
      if (el.dataset.q === "required") q.required = el.checked;
      if (el.dataset.q === "options") q.options = el.value.split(",").map((o) => o.trim()).filter(Boolean);
    }
  }

  form.addEventListener("click", (e) => {
    const d = draft;
    if (e.target.closest("[data-cancel]")) return dialog.close();
    if (e.target.closest("[data-add-stage]")) { d.stages.push({ name: "", approvers: { kind: "reviewers" }, required: 1 }); paint(); form.querySelector(`[data-stage="${d.stages.length - 1}"] input`)?.focus(); return; }
    if (e.target.closest("[data-add-field]")) { d.fields.push({ key: "", label: "", help: "", kind: "text", required: true, options: [] }); paint(); form.querySelector(`[data-field="${d.fields.length - 1}"] input`)?.focus(); return; }
    const mv = e.target.closest("[data-move]")?.dataset.move;
    if (mv) { const [i, dir] = mv.split(":").map(Number); [d.stages[i], d.stages[i + dir]] = [d.stages[i + dir], d.stages[i]]; return paint(); }
    const ds = e.target.closest("[data-drop-stage]")?.dataset.dropStage;
    if (ds !== undefined) { d.stages.splice(+ds, 1); return paint(); }
    const df = e.target.closest("[data-drop-field]")?.dataset.dropField;
    if (df !== undefined) { d.fields.splice(+df, 1); return paint(); }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = draft;
    // Keys must be unique: number repeats.
    const seen = new Set();
    const fields = d.fields.filter((q) => q.label.trim()).map((q) => {
      let key = q.key || keyOf(q.label), n = 2;
      while (seen.has(key)) key = `${(q.key || keyOf(q.label)).slice(0, 37)}_${n++}`;
      seen.add(key);
      return { key, label: q.label.trim(), help: q.help ?? "", kind: q.kind, required: !!q.required, options: q.kind === "select" ? q.options : [] };
    });
    const body = { name: d.name.trim(), description: d.description.trim(), appTypes: d.appTypes, isDefault: !!d.isDefault, appliesTo: d.appliesTo, includeAdmins: !!d.includeAdmins, adminsOverride: !!d.adminsOverride, stages: d.stages.map((s) => ({ ...s, name: s.name.trim() })), fields };
    try {
      if (d.id) await api(`/api/v1/approval-flows/${d.id}`, { method: "PUT", body });
      else await api("/api/v1/approval-flows", { method: "POST", body });
      dialog.close();
      toast(d.id ? "Flow saved. Releases already waiting keep the steps they started with." : "Flow created");
      await render(view, ctx);
    } catch (err) {
      const msg = err.detailText ? `${err.message} ${err.detailText}` : err.message;
      form.querySelector("#flow-msg").innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span>${esc(msg)}</span></div>`;
    }
  });

  view.addEventListener("click", async (e) => {
    if (e.target.closest("#flow-dialog")) return;
    if (e.target.closest("[data-new]")) return open(blankFlow());
    const st = e.target.closest("[data-starter]");
    if (st) {
      const s = structuredClone(STARTERS[+st.dataset.starter]);
      s.appTypes = s.appTypes.filter((t) => types.includes(t) && !owner[t]);
      return open({ ...blankFlow(), ...s, fields: s.fields.map((q) => ({ ...q, keyFixed: true })) });
    }
    const f = flows.find((x) => x.id === e.target.closest("[data-flow]")?.dataset.flow);
    if (!f) return;
    if (e.target.closest("[data-edit]")) return open({ ...f, fields: f.fields.map((q) => ({ ...q, keyFixed: true })) });
    if (e.target.closest("[data-delete]") && confirm(`Delete the flow "${f.name}"? Its app types go back to the store's review setting. ${f.waiting ? "Releases already waiting finish the steps they started with." : ""}`)) {
      try { await api(`/api/v1/approval-flows/${f.id}`, { method: "DELETE" }); toast("Flow deleted"); await render(view, ctx); }
      catch (err) { toast(err.message, "error"); }
    }
  });
}
