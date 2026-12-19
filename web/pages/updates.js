import { appTile, desktop, emptyState, esc, getButton, icon, timeAgo } from "/assets/ui.js";

const DAY = 86400000;

/**
 * Updates: new versions of apps already in the store, most recent first. In Kofra Desktop the apps
 * installed on this computer that have an update come first, with the update one click away.
 */
export async function render(view, ctx) {
  ctx.setTitle("Updates");
  ctx.setCrumbs([["Home", "/"], ["Updates"]]);
  const { items } = await ctx.catalogue();
  const now = Date.now();
  const at = (v) => Date.parse(v ?? 0) || 0;
  // A first release isn't an update, so apps that launched with their latest version are left to New releases.
  const updated = items.filter((a) => a.updatedAt && at(a.updatedAt) > at(a.firstPublishedAt) + 60000 && at(a.updatedAt) > now - 60 * DAY)
    .sort((a, b) => at(b.updatedAt) - at(a.updatedAt));
  let mine = [];
  if (desktop?.installed) {
    try {
      const installed = await desktop.installed();
      const bySlug = new Map(items.map((a) => [a.slug, a]));
      mine = installed.map((i) => ({ i, a: bySlug.get(i.slug) })).filter(({ i, a }) => a && a.version && a.version !== i.version);
    } catch { /* not available */ }
  }
  const row = (a, note) => `<li class="update-row">
    <a class="cell-app" href="/apps/${esc(a.slug)}" data-link>${appTile(a, "sm")}<div style="min-width:0"><b>${esc(a.name)}</b><span>${note}</span></div></a>
    <span class="text-muted update-when">${esc(timeAgo(a.updatedAt, now))}</span>
    <span>${getButton(a)}</span></li>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Updates</h1><p>New versions published in the last two months.</p></div></div>
    ${mine.length ? `<section class="section"><div class="section-head"><h2>On this computer</h2><a class="btn btn-secondary btn-sm" href="/installed" data-link>${icon("package")}<span>Installed apps</span></a></div>
      <div class="card"><ul class="update-list">${mine.map(({ i, a }) => row(a, `${esc(i.version)} → <span class="ver">${esc(a.version)}</span>`)).join("")}</ul></div></section>` : ""}
    <section class="section">
      ${updated.length ? `<div class="card"><ul class="update-list">${updated.map((a) => row(a, `Version <span class="ver">${esc(a.version)}</span>`)).join("")}</ul></div>`
        : `<div class="card">${emptyState("refresh-cw", "No updates lately", "When a publisher releases a new version of an app, it shows up here.")}</div>`}
    </section>`;
}
