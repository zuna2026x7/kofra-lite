import { ApiError, TONES, api, customBanner, esc, icon, toast, url } from "/assets/ui.js";

/*
 * Settings › Discover banners. Kofra designs banners for featured and newly launched apps by
 * itself; these switches say which kinds to show. Admins can add their own banners too (a
 * picture, words and a link), which show first and rotate with the rest.
 */

export async function mountBanners(el, home) {
  let state = structuredClone(home ?? { featured: true, newApps: true, banners: [] });
  let editing = null;

  el.innerHTML = `
    <div class="panel-head"><h2>${icon("image")} Home banners</h2>
      <p>Kofra designs a banner for each featured or newly launched app from its name, logo and colours, so nobody has to make artwork app by app. Add your own for news, events or anything else. They show first.</p></div>
    <label class="switch-row"><input type="checkbox" data-auto="featured" ${state.featured ? "checked" : ""}><span><b>Featured apps</b><small>Apps you promote, or the most installed this month when none are promoted.</small></span></label>
    <label class="switch-row"><input type="checkbox" data-auto="newApps" ${state.newApps ? "checked" : ""}><span><b>Just launched</b><small>Apps first published in the last 30 days.</small></span></label>
    <h3 class="subhead">Your banners</h3>
    <ol class="banner-list" data-list></ol>
    <div class="q-foot"><button class="btn btn-secondary btn-sm" type="button" data-add>${icon("plus")}<span>Add a banner</span></button></div>
    <div class="form-actions"><span class="help">Up to 10 of your own. Everyone sees changes as soon as you save.</span><button class="btn btn-primary" type="button" data-save>Save banners</button></div>

    <dialog class="modal modal-wide" data-dialog><form method="dialog" data-bform novalidate>
      <h2 data-btitle>Add a banner</h2>
      <div class="banner-preview" data-preview></div>
      <div class="field"><label class="label" for="b-title">Title</label><input class="input" id="b-title" name="title" required maxlength="80" placeholder="e.g. Hack week demos are live"></div>
      <div class="field"><label class="label" for="b-sub">Text <span class="optional">(optional)</span></label><input class="input" id="b-sub" name="subtitle" maxlength="200" placeholder="One sentence under the title"></div>
      <div class="row2 align-top">
        <div class="field"><label class="label" for="b-link">Link <span class="optional">(optional)</span></label><input class="input mono" id="b-link" name="link" maxlength="500" placeholder="/apps/fleet-flasher or https://…"><p class="help">A page in the store, or a web address.</p></div>
        <div class="field"><label class="label" for="b-label">Button text</label><input class="input" id="b-label" name="linkLabel" maxlength="30" placeholder="Learn more"></div>
      </div>
      <div class="field"><span class="label">Picture <span class="optional">(optional)</span></span>
        <div class="banner-pic">
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-file>
          <button class="btn btn-secondary btn-sm" type="button" data-upload>${icon("upload")}<span>Upload a picture</span></button>
          <input class="input mono" name="imageUrl" maxlength="500" placeholder="or https://… address of a picture" aria-label="Picture address">
          <button class="btn btn-ghost btn-sm" type="button" data-clear-pic>Remove</button>
        </div>
        <p class="help">A wide picture works best, about 1600 × 400 pixels. PNG, JPEG or WebP.</p>
        <label class="switch-row"><input type="checkbox" name="imageOnly"><span><b>The picture has its own words</b><small>Show only the picture, like a finished poster. The title is read out to screen readers.</small></span></label>
      </div>
      <div class="field" data-tones><span class="label">Colour <span class="optional">(used when there's no picture)</span></span>
        <div class="tone-row">${TONES.map((t, i) => `<label class="tone-swatch" style="background:linear-gradient(135deg, ${t[0]}, ${t[1]})"><input type="radio" name="tone" value="${i}" aria-label="Colour ${i + 1}"></label>`).join("")}</div></div>
      <div data-bmsg role="alert"></div>
      <div class="form-actions"><button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="ok">Done</button></div>
    </form></dialog>`;

  const list = el.querySelector("[data-list]");
  const dialog = el.querySelector("[data-dialog]");
  const bform = el.querySelector("[data-bform]");
  const b = (n) => bform.elements.namedItem(n);

  const draw = () => {
    list.innerHTML = state.banners.length ? state.banners.map((x, i) => `<li class="banner-row${x.enabled === false ? " is-off" : ""}" data-i="${i}">
        <span class="banner-thumb" style="background:linear-gradient(135deg, ${TONES[x.tone ?? 0][0]}, ${TONES[x.tone ?? 0][1]})">${x.imageUrl ? `<img src="${esc(url(x.imageUrl))}" alt="">` : ""}</span>
        <div class="q-text"><b>${esc(x.title)}</b><span>${esc(x.subtitle || (x.link ? x.link : "No link"))}</span></div>
        <label class="switch" title="${x.enabled === false ? "Hidden" : "Showing"}"><input type="checkbox" data-enabled ${x.enabled === false ? "" : "checked"} aria-label="Show ${esc(x.title)}"></label>
        <div class="q-actions">
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-move="-1" ${i === 0 ? "disabled" : ""} aria-label="Move up">${icon("chevron-down", "icon-sm flip")}</button>
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-move="1" ${i === state.banners.length - 1 ? "disabled" : ""} aria-label="Move down">${icon("chevron-down", "icon-sm")}</button>
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-edit aria-label="Edit">${icon("pencil", "icon-sm")}</button>
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-delete aria-label="Remove">${icon("trash-2", "icon-sm")}</button>
        </div></li>`).join("")
      : `<li class="banner-empty">${icon("image")}<span>No banners of your own yet. Home shows the ones Kofra makes from your apps.</span></li>`;
    el.querySelector("[data-add]").disabled = state.banners.length >= 10;
  };
  draw();

  const current = () => ({
    title: b("title").value.trim() || "Your banner title",
    subtitle: b("subtitle").value.trim() || undefined,
    link: b("link").value.trim() || undefined,
    linkLabel: b("linkLabel").value.trim() || undefined,
    imageUrl: b("imageUrl").value.trim() || undefined,
    showText: !(b("imageOnly").checked && b("imageUrl").value.trim()),
    tone: Number(bform.querySelector('[name="tone"]:checked')?.value ?? 0),
  });
  const preview = () => {
    el.querySelector("[data-preview]").innerHTML = customBanner(current(), 0);
    el.querySelector("[data-tones]").hidden = !!b("imageUrl").value.trim();
  };
  bform.addEventListener("input", preview);
  bform.addEventListener("change", preview);
  // The preview's links are for looking at, not following.
  el.querySelector("[data-preview]").addEventListener("click", (e) => { if (e.target.closest("a")) e.preventDefault(); }, true);

  const open = (i) => {
    editing = i;
    const x = i === null ? { title: "", tone: state.banners.length % TONES.length } : state.banners[i];
    el.querySelector("[data-btitle]").textContent = i === null ? "Add a banner" : "Edit banner";
    for (const n of ["title", "subtitle", "link", "linkLabel", "imageUrl"]) b(n).value = x[n] ?? "";
    b("imageOnly").checked = x.showText === false;
    bform.querySelector(`[name="tone"][value="${x.tone ?? 0}"]`).checked = true;
    el.querySelector("[data-bmsg]").innerHTML = "";
    preview();
    dialog.showModal();
  };

  const fileInput = el.querySelector("[data-file]");
  el.querySelector("[data-upload]").addEventListener("click", () => fileInput.click());
  el.querySelector("[data-clear-pic]").addEventListener("click", () => { b("imageUrl").value = ""; b("imageOnly").checked = false; preview(); });
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files[0];
    if (!f) return;
    const data = new FormData();
    data.append("file", f, f.name);
    try {
      const r = await api("/api/v1/store/banner-image", { method: "POST", form: data });
      b("imageUrl").value = r.imageUrl;
      preview();
    } catch (err) {
      el.querySelector("[data-bmsg]").innerHTML = `<p class="field-error">${icon("triangle-alert")}<span>${esc(err instanceof ApiError ? err.message : "Couldn't upload the picture")}</span></p>`;
    }
    fileInput.value = "";
  });

  bform.addEventListener("submit", (e) => {
    if (e.submitter?.value !== "ok") return;
    const x = current();
    if (!b("title").value.trim()) {
      e.preventDefault();
      el.querySelector("[data-bmsg]").innerHTML = `<p class="field-error">${icon("triangle-alert")}<span>Give the banner a title.</span></p>`;
      return;
    }
    const keep = editing === null ? { enabled: true } : { id: state.banners[editing].id, enabled: state.banners[editing].enabled !== false };
    const next = { ...keep, ...x };
    if (editing === null) state.banners.push(next); else state.banners[editing] = next;
    draw();
  });

  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-add]")) return open(null);
    const row = e.target.closest("[data-i]");
    if (!row) return;
    const i = Number(row.dataset.i);
    if (e.target.closest("[data-edit]")) return open(i);
    if (e.target.closest("[data-delete]")) { state.banners.splice(i, 1); return draw(); }
    const move = e.target.closest("[data-move]");
    if (move) {
      const j = i + Number(move.dataset.move);
      [state.banners[i], state.banners[j]] = [state.banners[j], state.banners[i]];
      draw();
    }
  });
  el.addEventListener("change", (e) => {
    const auto = e.target.closest("[data-auto]");
    if (auto) state[auto.dataset.auto] = auto.checked;
    const row = e.target.closest("[data-i]");
    if (row && e.target.matches("[data-enabled]")) { state.banners[Number(row.dataset.i)].enabled = e.target.checked; draw(); }
  });

  el.querySelector("[data-save]").addEventListener("click", async () => {
    try {
      state = await api("/api/v1/store/home", { method: "PUT", body: state });
      draw();
      toast("Banners saved");
    } catch (err) {
      toast([err.message, err.detailText].filter(Boolean).join(" "), "error");
    }
  });
  return { count: () => state.banners.filter((x) => x.enabled !== false).length, state: () => state };
}
