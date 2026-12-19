import { OS, TABLE_HEAD, api, appCard, appRowHTML, categoryLabel, emptyState, esc, icon, osLabel, platformLabel, typeOf } from "/assets/ui.js";

const DEVICE_KEY = "kofra.device";
const PLATFORMS = ["windows", "macos", "linux", "android", "ios", "firmware", "web"];
const RATINGS = [["4.5", "4.5 and up"], ["4", "4 and up"], ["3", "3 and up"]];
const SORTS = [["popular", "Popular"], ["newest", "Newest"], ["rating", "Top rated"], ["updated", "Recently updated"], ["name", "Name"]];
const FILTERS = ["platform", "category", "team", "rating"];

/**
 * All apps, and a category's page (/category/windows): the same list, with filter chips for platform,
 * category, team and rating, and a sort. The filters live in the address, so a filtered list can be shared.
 */
export async function render(view, ctx, [fixedType] = []) {
  const params = new URLSearchParams(location.search);
  // Older links to All apps by type now open that category.
  if (!fixedType && params.get("type")) return ctx.navigate(`/category/${encodeURIComponent(params.get("type"))}`, { replace: true });
  const title = fixedType ? categoryLabel(fixedType) : "All apps";
  ctx.setTitle(title);
  ctx.setCrumbs(fixedType ? [["Home", "/"], [title]] : [["Home", "/"], ["All apps"]]);

  // A visitor can override the detected device; remembered in this browser.
  let override = null;
  try { override = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "null"); } catch { /* storage unavailable */ }
  const query = (o) => (o ? `?os=${o.os}&arch=${o.arch}` : "");
  let data = await api(`/api/v1/apps${query(override)}`);
  const apps = () => data.items.filter((a) => !fixedType || a.type === fixedType);
  const teamOf = (a) => a.team || a.publisher || "";

  const t = fixedType ? typeOf(fixedType) : null;
  view.innerHTML = `
    <div class="page-head">
      ${fixedType
        ? `<div class="category-head"><span class="app-tile category-ico" data-tone="${t.tone}">${icon(t.icon)}</span>
            <div><h1>${esc(title)}</h1><p id="cat-sub"></p></div></div>`
        : `<div><h1>All apps</h1><p>Every app in ${esc(ctx.store.name)}, at its latest approved version.</p></div>`}
    </div>
    ${fixedType ? `<section class="section" id="cat-top"></section>` : ""}
    <div class="device-bar" id="device" ${fixedType ? "hidden" : ""}></div>
    <section class="section">
      <div class="card">
        <div class="filter-bar">
          <label class="input-icon filter-search">
            <span class="sr-only">Filter apps</span>${icon("search", "icon-sm")}
            <input class="input" id="q" type="search" placeholder="Filter by name, team…" autocomplete="off">
          </label>
          <div class="filter-chips" role="group" aria-label="Filters">
            ${FILTERS.map((f) => `<label class="chip-select" data-filter="${f}"><span class="chip-text"></span>${icon("chevron-down", "icon-sm")}<select aria-label="${f[0].toUpperCase() + f.slice(1)}" id="f-${f}"></select></label>`).join("")}
            <button class="btn btn-ghost btn-sm chip-clear" type="button" data-action="clear" hidden>${icon("x", "icon-sm")}<span>Clear</span></button>
          </div>
          <label class="sort-select"><span class="text-muted">Sort</span>
            <select class="select select-sm" id="sort">${SORTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
          </label>
        </div>
        <div class="filter-count meta num" id="count"></div>
        <div class="table-wrap"><table id="table"></table></div>
        <div id="empty" hidden></div>
      </div>
    </section>`;
  const $ = (id) => view.querySelector(`#${id}`);

  const LABEL = { platform: "Platform", category: "Category", team: "Team", rating: "Rating" };
  function options() {
    const list = apps();
    const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const present = new Set(list.flatMap((a) => a.platforms ?? []));
    return {
      platform: [["device", "Works on this device"], ...PLATFORMS.filter((p) => present.has(p)).map((p) => [p, osLabel(p)])],
      category: uniq(list.map((a) => a.category)).map((c) => [c, c]),
      team: uniq(list.map(teamOf)).map((c) => [c, c]),
      rating: RATINGS,
    };
  }
  function fillChips() {
    const opts = options();
    for (const f of FILTERS) {
      const sel = $(`f-${f}`);
      const keep = sel.value || params.get(f) || "";
      sel.innerHTML = `<option value="">${f === "platform" ? "Any platform" : f === "rating" ? "Any rating" : `Every ${f}`}</option>` +
        opts[f].map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
      sel.value = opts[f].some(([v]) => v === keep) ? keep : "";
      // A filter with only one choice can't narrow anything, so it's left out.
      sel.closest(".chip-select").hidden = opts[f].length < (f === "platform" ? 2 : f === "rating" ? 1 : 2);
    }
    paintChips();
  }
  function paintChips() {
    let any = false;
    for (const f of FILTERS) {
      const sel = $(`f-${f}`);
      const on = !!sel.value;
      any ||= on;
      const chip = sel.closest(".chip-select");
      chip.toggleAttribute("data-active", on);
      chip.querySelector(".chip-text").textContent = on ? sel.selectedOptions[0].textContent : LABEL[f];
    }
    view.querySelector(".chip-clear").hidden = !any;
  }
  function syncAddress() {
    const p = new URLSearchParams();
    if ($("q").value.trim()) p.set("q", $("q").value.trim());
    for (const f of FILTERS) if ($(`f-${f}`).value) p.set(f, $(`f-${f}`).value);
    if ($("sort").value !== "popular") p.set("sort", $("sort").value);
    const s = p.toString();
    history.replaceState(null, "", location.pathname + (s ? `?${s}` : ""));
  }

  function renderDevice() {
    const c = data.client;
    const available = apps().filter((a) => a.match).length;
    $("device").innerHTML = `
      <span class="device-ico">${icon((OS[c.os] ?? OS.any).icon)}</span>
      <div class="device-text"><b>${c.os === "any" ? "Your device wasn't recognised" : `Showing builds for ${esc(platformLabel(c))}`}</b>
        <span>${available} of ${apps().length} apps have a build for this device.${override ? " (Chosen by you.)" : " Detected automatically."}</span></div>
      <label class="device-pick"><span class="sr-only">Device</span>
        <select class="select" id="device-select">
          <option value="">Detect automatically</option>
          ${[["windows", "x64"], ["windows", "arm64"], ["macos", "arm64"], ["macos", "x64"], ["linux", "x64"], ["linux", "arm64"], ["android", "any"]]
            .map(([os, arch]) => `<option value="${os}:${arch}" ${override?.os === os && override?.arch === arch ? "selected" : ""}>${esc(platformLabel({ os, arch }))}</option>`).join("")}
        </select>
      </label>`;
    $("device-select").addEventListener("change", async (e) => {
      const v = e.target.value;
      override = v ? { os: v.split(":")[0], arch: v.split(":")[1] } : null;
      try { v ? localStorage.setItem(DEVICE_KEY, JSON.stringify(override)) : localStorage.removeItem(DEVICE_KEY); } catch { /* ignore */ }
      data = await api(`/api/v1/apps${query(override)}`);
      renderAll();
    });
  }

  // On a category page, its most installed apps come first as cards.
  function renderTop() {
    if (!fixedType) return;
    const list = apps();
    $("cat-sub").textContent = list.length === 1 ? "1 app" : `${list.length} apps`;
    const top = [...list].sort((a, b) => b.downloads - a.downloads).slice(0, 4);
    $("cat-top").hidden = list.length < 3;
    $("cat-top").innerHTML = `<div class="section-head"><h2>Most popular</h2></div><div class="card-grid">${top.map(appCard).join("")}</div>`;
  }

  const time = (v) => (v ? Date.parse(v) : 0);
  const BY = {
    popular: (a, b) => b.downloads - a.downloads || b.ratingCount - a.ratingCount,
    newest: (a, b) => time(b.firstPublishedAt) - time(a.firstPublishedAt),
    rating: (a, b) => b.rating - a.rating || b.ratingCount - a.ratingCount,
    updated: (a, b) => time(b.updatedAt) - time(a.updatedAt),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  function renderTable() {
    const q = $("q").value.trim().toLowerCase();
    const f = Object.fromEntries(FILTERS.map((k) => [k, $(`f-${k}`).value]));
    const sort = $("sort").value;
    const rows = apps().filter((a) =>
      (!f.platform || (f.platform === "device" ? a.match || data.client.os === "any" : (a.platforms ?? []).includes(f.platform))) &&
      (!f.category || a.category === f.category) &&
      (!f.team || teamOf(a) === f.team) &&
      (!f.rating || (a.ratingCount && a.rating >= Number(f.rating))) &&
      (!q || `${a.name} ${a.summary} ${a.publisher ?? ""} ${a.team ?? ""}`.toLowerCase().includes(q))).sort(BY[sort] ?? BY.popular);
    $("count").textContent = apps().length ? `${rows.length} of ${apps().length} app${apps().length === 1 ? "" : "s"}` : "";
    $("table").innerHTML = rows.length ? TABLE_HEAD + `<tbody>${rows.map((a) => appRowHTML(a)).join("")}</tbody>` : "";
    $("empty").hidden = rows.length > 0;
    paintChips();
    syncAddress();
    if (rows.length) return;
    if (!apps().length) {
      const canPublish = ctx.user && ctx.user.role !== "member";
      $("empty").innerHTML = emptyState("inbox", fixedType ? `No ${esc(title)} yet` : "Nothing published yet",
        `When the first release is approved it appears here for everyone in ${esc(ctx.store.name)}.`,
        canPublish ? `<a class="btn btn-primary" href="/publish" data-link>${icon("upload")}<span>Publish an app</span></a>` : "");
    } else {
      $("empty").innerHTML = emptyState("search", "No apps match", "Try another name, or clear the filters.",
        `<button class="btn btn-secondary" type="button" data-action="clear">Clear filters</button>`);
    }
  }

  function renderAll() {
    fillChips();
    renderDevice();
    renderTop();
    renderTable();
  }

  $("q").addEventListener("input", renderTable);
  for (const id of [...FILTERS.map((f) => `f-${f}`), "sort"]) $(id).addEventListener("change", renderTable);
  view.addEventListener("click", (e) => {
    if (!e.target.closest('[data-action="clear"]')) return;
    $("q").value = "";
    for (const f of FILTERS) $(`f-${f}`).value = "";
    renderTable();
  });
  $("sort").value = SORTS.some(([v]) => v === params.get("sort")) ? params.get("sort") : "popular";
  if (params.get("q")) $("q").value = params.get("q");
  renderAll();
  if (params.get("focus")) $("q").focus();
}
