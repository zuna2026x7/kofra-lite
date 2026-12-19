import { appCard, emptyState, esc } from "/assets/ui.js";

const DAY = 86400000;

/** New releases: apps that arrived in the store recently, newest first, grouped by when they launched. */
export async function render(view, ctx) {
  ctx.setTitle("New releases");
  ctx.setCrumbs([["Home", "/"], ["New releases"]]);
  const { items } = await ctx.catalogue();
  const now = Date.now();
  const at = (a) => Date.parse(a.firstPublishedAt ?? a.updatedAt ?? 0) || 0;
  const recent = items.filter((a) => at(a) > now - 90 * DAY).sort((a, b) => at(b) - at(a));
  const groups = [
    ["This week", recent.filter((a) => at(a) > now - 7 * DAY)],
    ["This month", recent.filter((a) => at(a) <= now - 7 * DAY && at(a) > now - 30 * DAY)],
    ["Earlier", recent.filter((a) => at(a) <= now - 30 * DAY)],
  ].filter(([, list]) => list.length);
  view.innerHTML = `
    <div class="page-head"><div><h1>New releases</h1><p>Apps added to ${esc(ctx.store.name)} in the last three months.</p></div></div>
    ${groups.length ? groups.map(([label, list]) => `<section class="section"><div class="section-head"><h2>${label}</h2><span class="meta">${list.length === 1 ? "1 app" : `${list.length} apps`}</span></div>
        <div class="card-grid">${list.map(appCard).join("")}</div></section>`).join("")
      : `<div class="card">${emptyState("sparkles", "Nothing new lately", "Apps published in the last three months appear here.", `<a class="btn btn-secondary" href="/browse" data-link>See all apps</a>`)}</div>`}`;
}
