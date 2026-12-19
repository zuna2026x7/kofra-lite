import { ApiError, api, esc, icon, typeOf } from "/assets/ui.js";

const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);

export async function render(view, ctx) {
  ctx.setTitle("Publish an app");
  ctx.setCrumbs([["My apps", "/my-apps"], ["Publish an app"]], { showPublish: false });
  view.innerHTML = `
    <div class="narrow">
      <div class="page-head"><div><h1>Publish an app</h1>
        <p>Create the listing first. You'll upload the first release and screenshots on the next page.</p></div></div>
      <form class="card form-card" id="form" novalidate>
        <div class="field"><label class="label" for="name">App name</label>
          <input class="input" id="name" name="name" required maxlength="80" placeholder="e.g. Fleet Flasher"></div>
        <div class="field"><label class="label" for="slug">Short name</label>
          <input class="input mono" id="slug" name="slug" required pattern="[a-z0-9](?:[a-z0-9\\-]{0,62}[a-z0-9])?" maxlength="64" spellcheck="false">
          <p class="help">Used in links and by CI: <code>/apps/<span id="slug-echo">your-app</span></code>. It can't be changed later.</p></div>
        <div class="field"><span class="label" id="type-label">What kind of app is it?</span>
          <div class="type-grid" role="radiogroup" aria-labelledby="type-label">
            ${ctx.store.enabledAppTypes.map((t, i) => `<label class="type-option"><input type="radio" name="type" value="${esc(t)}" ${i === 0 ? "checked" : ""}>
              ${icon(typeOf(t).icon)}<span>${esc(typeOf(t).label)}</span></label>`).join("")}
          </div></div>
        <div class="field"><label class="label" for="summary">One-line summary</label>
          <input class="input" id="summary" name="summary" required maxlength="140" placeholder="What it does, in a sentence">
          <p class="help"><span id="summary-count">0</span>/140 · shown in lists and search.</p></div>
        <div class="field"><div class="label-row"><label class="label" for="description">Description <span class="optional">(optional)</span></label>
          ${ctx.store.aiEnabled ? `<button class="btn btn-ghost btn-sm" type="button" id="ai-draft">${icon("sparkles")}<span>Draft with AI</span></button>` : ""}</div>
          <textarea class="input textarea" id="description" name="description" rows="6" maxlength="10000" placeholder="What it's for, who should use it, and anything people need before installing."></textarea></div>
        <div class="row2">
          <div class="field"><label class="label" for="category">Category <span class="optional">(optional)</span></label>
            <input class="input" id="category" name="category" maxlength="40" placeholder="e.g. Production" list="categories"><datalist id="categories">
            ${["Developer tools", "Production", "Testing", "Firmware", "Operations", "Service", "AI", "Security"].map((c) => `<option value="${c}">`).join("")}</datalist></div>
          <div class="field"><label class="label" for="homepage">Docs or homepage <span class="optional">(optional)</span></label>
            <input class="input" id="homepage" name="homepage" type="url" maxlength="300" placeholder="https://"></div>
        </div>
        <div id="msg" role="alert"></div>
        <div class="form-actions"><a class="btn btn-ghost" href="/my-apps" data-link>Cancel</a>
          <button class="btn btn-primary" type="submit">Create and continue</button></div>
      </form>
    </div>`;
  const form = view.querySelector("#form");
  let slugEdited = false;
  form.slug.addEventListener("input", () => { slugEdited = true; view.querySelector("#slug-echo").textContent = form.slug.value || "your-app"; });
  form.name.addEventListener("input", () => {
    if (!slugEdited) form.slug.value = slugify(form.name.value);
    view.querySelector("#slug-echo").textContent = form.slug.value || "your-app";
  });
  form.summary.addEventListener("input", () => { view.querySelector("#summary-count").textContent = form.summary.value.length; });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = view.querySelector("#msg");
    msg.innerHTML = "";
    const bad = [...form.querySelectorAll("input[required], input[pattern], input[type=url]")].find((i) => !i.checkValidity());
    if (bad) {
      bad.focus();
      bad.setAttribute("aria-invalid", "true");
      msg.innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span>${esc(bad.labels?.[0]?.textContent?.replace("(optional)", "").trim() ?? "A field")}: ${esc(bad.validationMessage)}</span></div>`;
      return;
    }
    const body = Object.fromEntries(new FormData(form));
    for (const k of ["description", "category", "homepage"]) if (!body[k]) delete body[k];
    try {
      const r = await api("/api/v1/apps", { method: "POST", body });
      ctx.navigate(`/manage/${r.slug}?new=1`);
    } catch (err) {
      msg.innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span></span></div>`;
      msg.querySelector("span").textContent = err instanceof ApiError ? `${err.message}${err.detailText ? ` — ${err.detailText}` : ""}` : "Something went wrong";
    }
  });
  view.querySelector("#ai-draft")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!form.name.value.trim()) { form.name.focus(); return; }
    btn.disabled = true;
    btn.lastChild.textContent = "Drafting…";
    try {
      const r = await api("/api/v1/ai/listing", { method: "POST", body: {
        name: form.name.value.trim(), type: form.type.value, summary: form.summary.value || undefined, description: form.description.value || undefined,
      } });
      form.summary.value = r.summary;
      form.description.value = r.description;
      if (r.category && !form.category.value) form.category.value = r.category;
      view.querySelector("#summary-count").textContent = form.summary.value.length;
    } catch (err) {
      view.querySelector("#msg").innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span>${esc(err.message)}</span></div>`;
    }
    btn.disabled = false;
    btn.lastChild.textContent = "Draft with AI";
  });
  form.name.focus();
}
