import { appTile, categoriesOf, compact, emptyState, esc, getButton, icon } from "/assets/ui.js";

const CHARTS = [
  ["downloads", "Most downloaded", (a, b) => b.downloads - a.downloads],
  ["trending", "Trending", (a, b) => b.downloads30d - a.downloads30d || b.downloads - a.downloads],
  ["rated", "Top rated", (a, b) => (b.ratingCount ? b.rating : 0) - (a.ratingCount ? a.rating : 0) || b.ratingCount - a.ratingCount],
];

/** Top charts: the store's apps ranked by downloads, by downloads this month, or by rating, optionally in one category. */
export async function render(view, ctx) {
  ctx.setTitle("Top charts");
  ctx.setCrumbs([["Home", "/"], ["Top charts"]]);
  const params = new URLSearchParams(location.search);
  const { items } = await ctx.catalogue();
  const cats = categoriesOf(items);
  let chart = CHARTS.some(([k]) => k === params.get("chart")) ? params.get("chart") : "downloads";
  let type = cats.some((c) => c.type === params.get("category")) ? params.get("category") : "";

  view.innerHTML = `
    <div class="page-head"><div><h1>Top charts</h1><p>What people in ${esc(ctx.store.name)} use most.</p></div></div>
    <div class="chart-bar">
      <div class="segmented" role="tablist" aria-label="Chart">${CHARTS.map(([k, l]) => `<button type="button" role="tab" data-chart="${k}">${l}</button>`).join("")}</div>
      <label class="sort-select"><span class="text-muted">Category</span>
        <select class="select select-sm" id="cat"><option value="">All categories</option>${cats.map((c) => `<option value="${esc(c.type)}">${esc(c.label)}</option>`).join("")}</select></label>
    </div>
    <div class="card"><ol class="chart-list" id="list"></ol><div id="empty" hidden></div></div>`;
  const list = view.querySelector("#list");

  function paint() {
    view.querySelectorAll("[data-chart]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.chart === chart)));
    view.querySelector("#cat").value = type;
    const by = CHARTS.find(([k]) => k === chart)[2];
    const rows = items.filter((a) => !type || a.type === type).sort(by).slice(0, 50);
    list.innerHTML = rows.map((a, i) => `<li class="chart-row">
      <span class="rank num">${i + 1}</span>
      <a class="cell-app" href="/apps/${esc(a.slug)}" data-link>${appTile(a, "sm")}<div style="min-width:0"><b>${esc(a.name)}</b><span>${esc(a.team || a.publisher || "")}${a.category ? ` · ${esc(a.category)}` : ""}</span></div></a>
      <span class="chart-stat">${a.ratingCount ? `<span class="rating-inline">${icon("star", "icon-sm")}${(+a.rating).toFixed(1)}</span>` : ""}</span>
      <span class="chart-stat text-muted num">${chart === "trending" ? `${compact(a.downloads30d)} this month` : `${compact(a.downloads)} installs`}</span>
      <span class="chart-get">${getButton(a)}</span>
    </li>`).join("");
    view.querySelector("#empty").hidden = rows.length > 0;
    view.querySelector("#empty").innerHTML = rows.length ? "" : emptyState("trophy", "Nothing to rank yet", "Charts fill in as people install apps.");
    const p = new URLSearchParams();
    if (chart !== "downloads") p.set("chart", chart);
    if (type) p.set("category", type);
    history.replaceState(null, "", location.pathname + (p.size ? `?${p}` : ""));
  }
  view.addEventListener("click", (e) => {
    const b = e.target.closest("[data-chart]");
    if (b) { chart = b.dataset.chart; paint(); }
  });
  view.querySelector("#cat").addEventListener("change", (e) => { type = e.target.value; paint(); });
  paint();
}
