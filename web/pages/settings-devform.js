import { api, esc, icon, toast } from "/assets/ui.js";

/*
 * Settings › Developer application: the questions people answer when they apply to publish.
 * Admins switch questions on or off, make them required, reword them, reorder them and add
 * their own (short or long text, a link, an email, choices, or a file such as the source code).
 */

const TYPES = {
  text: ["Short answer", "pencil"],
  textarea: ["Paragraph", "list"],
  url: ["Link", "external-link"],
  email: ["Email", "mail"],
  select: ["One choice", "chevron-down"],
  multi: ["Several choices", "check"],
  file: ["File upload", "file-archive"],
};

export async function mountDeveloperForm(el) {
  const { fields: saved, defaults } = await api("/api/v1/developer-requests/form");
  const builtIn = new Set(defaults.map((f) => f.id));
  let fields = structuredClone(saved);
  let editing = null;

  el.innerHTML = `
    <div class="panel-head panel-head-row"><div><h2>${icon("clipboard-check")} Developer application</h2>
      <p>What people answer when they apply to publish. Switch questions on or off, make them required, or add your own, such as a link to the source code or the source as a file.</p></div>
      <span class="badge" data-count></span></div>
    <ol class="q-list" data-list></ol>
    <div class="q-foot"><button class="btn btn-secondary btn-sm" type="button" data-add>${icon("plus")}<span>Add a question</span></button>
      <button class="btn btn-ghost btn-sm" type="button" data-reset>Use the standard questions</button></div>
    <div class="form-actions"><span class="help">Applications already sent keep the questions they were asked.</span><button class="btn btn-primary" type="button" data-save>Save questions</button></div>
    <dialog class="modal modal-wide" data-dialog><form method="dialog" data-qform novalidate>
      <h2 data-qtitle>Add a question</h2>
      <div class="field"><label class="label" for="q-label">Question</label><input class="input" id="q-label" name="label" required maxlength="120" placeholder="e.g. Which business unit will use it?"></div>
      <div class="row2">
        <div class="field"><label class="label" for="q-type">Answer type</label><select class="select" id="q-type" name="type">${Object.entries(TYPES).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
        <div class="field"><span class="label">&nbsp;</span><label class="check-pill"><input type="checkbox" name="required"><span>Required</span></label></div>
      </div>
      <div class="field" data-options><label class="label" for="q-options">Choices</label><textarea class="input textarea" id="q-options" name="options" rows="4" placeholder="One per line"></textarea><p class="help">Two to twenty, one per line.</p></div>
      <div class="field"><label class="label" for="q-help">Help text <span class="optional">(optional)</span></label><input class="input" id="q-help" name="help" maxlength="300" placeholder="Shown under the question"></div>
      <div data-qmsg role="alert"></div>
      <div class="form-actions"><button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="ok">Done</button></div>
    </form></dialog>`;

  const list = el.querySelector("[data-list]");
  const dialog = el.querySelector("[data-dialog]");
  const qform = el.querySelector("[data-qform]");
  const q = (n) => qform.elements.namedItem(n);

  const draw = () => {
    const on = fields.filter((f) => f.enabled).length;
    el.querySelector("[data-count]").textContent = `${on} of ${fields.length} asked`;
    list.innerHTML = fields.map((f, i) => {
      const [typeLabel, typeIcon] = TYPES[f.type];
      const locked = f.id === "reason";
      return `<li class="q-row${f.enabled ? "" : " is-off"}" data-i="${i}">
        <span class="q-icon">${icon(typeIcon, "icon-sm")}</span>
        <div class="q-text"><b>${esc(f.label)}</b><span>${esc(typeLabel)}${f.options ? ` · ${f.options.length} choices` : ""}${locked ? " · always asked" : ""}${builtIn.has(f.id) ? "" : " · your question"}</span></div>
        <label class="check-pill check-pill-sm" title="${locked ? "Always required" : "Required"}"><input type="checkbox" data-required ${f.required ? "checked" : ""} ${locked ? "disabled" : ""}><span>Required</span></label>
        <label class="switch" title="${locked ? "Always asked" : f.enabled ? "Asked" : "Not asked"}"><input type="checkbox" data-enabled ${f.enabled ? "checked" : ""} ${locked ? "disabled" : ""} aria-label="Ask ${esc(f.label)}"></label>
        <div class="q-actions">
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-move="-1" ${i === 0 ? "disabled" : ""} aria-label="Move up">${icon("chevron-down", "icon-sm flip")}</button>
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-move="1" ${i === fields.length - 1 ? "disabled" : ""} aria-label="Move down">${icon("chevron-down", "icon-sm")}</button>
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-edit aria-label="Edit">${icon("pencil", "icon-sm")}</button>
          ${builtIn.has(f.id) ? "" : `<button class="btn btn-ghost btn-icon btn-sm" type="button" data-delete aria-label="Remove">${icon("trash-2", "icon-sm")}</button>`}
        </div></li>`;
    }).join("");
  };
  draw();

  const syncType = () => { el.querySelector("[data-options]").hidden = !["select", "multi"].includes(q("type").value); };
  q("type").addEventListener("change", syncType);

  const open = (i) => {
    editing = i;
    const f = i === null ? { label: "", type: "text", required: false, help: "" } : fields[i];
    el.querySelector("[data-qtitle]").textContent = i === null ? "Add a question" : "Edit question";
    qform.querySelector('[name="label"]').value = f.label;
    q("type").value = f.type;
    // A standard question keeps its answer type: other parts of the store rely on it.
    q("type").disabled = i !== null && builtIn.has(f.id);
    q("required").checked = !!f.required;
    q("required").disabled = f.id === "reason";
    q("options").value = (f.options ?? []).join("\n");
    q("help").value = f.help ?? "";
    el.querySelector("[data-qmsg]").innerHTML = "";
    syncType();
    dialog.showModal();
  };

  el.addEventListener("click", (e) => {
    const row = e.target.closest("[data-i]");
    const i = row ? Number(row.dataset.i) : null;
    if (e.target.closest("[data-add]")) return open(null);
    if (e.target.closest("[data-reset]")) { fields = structuredClone(defaults); return draw(); }
    if (row && e.target.closest("[data-edit]")) return open(i);
    if (row && e.target.closest("[data-delete]")) { fields.splice(i, 1); return draw(); }
    const move = e.target.closest("[data-move]");
    if (row && move) {
      const j = i + Number(move.dataset.move);
      [fields[i], fields[j]] = [fields[j], fields[i]];
      return draw();
    }
  });
  el.addEventListener("change", (e) => {
    const row = e.target.closest("[data-i]");
    if (!row) return;
    const f = fields[Number(row.dataset.i)];
    if (e.target.matches("[data-required]")) f.required = e.target.checked;
    if (e.target.matches("[data-enabled]")) f.enabled = e.target.checked;
    draw();
  });

  qform.addEventListener("submit", (e) => {
    if (e.submitter?.value !== "ok") return;
    const label = qform.querySelector('[name="label"]').value.trim();
    const type = q("type").value;
    const options = q("options").value.split("\n").map((o) => o.trim()).filter(Boolean);
    const problem = !label ? "Write the question." : ["select", "multi"].includes(type) && (options.length < 2 || options.length > 20) ? "Give two to twenty choices, one per line." : "";
    if (problem) {
      e.preventDefault();
      el.querySelector("[data-qmsg]").innerHTML = `<p class="field-error">${icon("triangle-alert")}<span>${esc(problem)}</span></p>`;
      return;
    }
    const next = { label, type, required: q("required").checked, help: q("help").value.trim() || undefined, ...(["select", "multi"].includes(type) ? { options } : {}) };
    if (editing === null) {
      const base = label.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : "")).replace(/^[^a-z]+/, "").slice(0, 24) || "question";
      let id = base, n = 2;
      while (fields.some((f) => f.id === id)) id = `${base}${n++}`;
      fields.push({ id, enabled: true, ...next });
    } else {
      const f = fields[editing];
      Object.assign(f, next, builtIn.has(f.id) ? { type: f.type } : {});
      if (!["select", "multi"].includes(f.type)) delete f.options;
    }
    draw();
  });

  el.querySelector("[data-save]").addEventListener("click", async () => {
    try {
      const r = await api("/api/v1/developer-requests/form", { method: "PUT", body: { fields } });
      fields = r.fields;
      draw();
      toast("Questions saved");
    } catch (err) {
      toast([err.message, err.detailText].filter(Boolean).join(" "), "error");
    }
  });
  return { count: () => fields.filter((f) => f.enabled).length };
}
