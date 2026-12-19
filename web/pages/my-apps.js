import { api, appTile, compact, emptyState, esc, icon, timeAgo, typeOf } from "/assets/ui.js";

export async function render(view, ctx) {
  ctx.setTitle("My apps");
  ctx.setCrumbs([["My apps"]]);
  const { items } = await api("/api/v1/apps?mine=1");
  view.innerHTML = `
    <div class="page-head">
      <div><h1>My apps</h1><p>${ctx.user.role === "admin" ? "Every app in the store. As an admin you can manage all of them." : "Apps you publish. Upload new versions and keep listings current."}</p></div>
      <div class="head-actions"><a class="btn btn-secondary" href="/access-requests" data-link>${icon("lock")}<span>Access requests</span></a>
      <a class="btn btn-primary" href="/publish" data-link>${icon("plus")}<span>New app</span></a></div>
    </div>
    ${items.length ? `<div class="card"><div class="table-wrap"><table>
      <thead><tr><th>App</th><th class="col-type">Type</th><th>Latest</th><th>Status</th><th class="col-updated">Updated</th><th class="right col-downloads">Installs</th><th class="right col-rating">Rating</th><th></th></tr></thead>
      <tbody>${items.map((a) => `<tr data-href="/manage/${esc(a.slug)}">
        <td><a class="cell-app" href="/manage/${esc(a.slug)}" data-link>${appTile(a, "sm")}<div style="min-width:0"><b>${esc(a.name)}</b><span>${esc(a.summary)}</span></div></a></td>
        <td class="col-type"><span class="badge">${icon(typeOf(a.type).icon)}${esc(typeOf(a.type).label)}</span></td>
        <td>${a.version ? `<span class="ver">${esc(a.version)}</span>` : `<span class="text-muted">None</span>`}</td>
        <td>${a.pendingReleases ? `<span class="badge badge-dot badge-warning">${a.pendingReleases} in review</span>` : a.version ? `<span class="badge badge-dot badge-success">Live</span>` : `<span class="badge badge-dot">Draft</span>`}</td>
        <td class="col-updated text-muted">${esc(timeAgo(a.updatedAt))}</td>
        <td class="right col-downloads num text-muted">${compact(a.downloads)}</td>
        <td class="right col-rating">${a.ratingCount ? `<span class="rating-inline">${icon("star", "icon-sm")}${(+a.rating).toFixed(1)}</span>` : `<span class="text-muted">–</span>`}</td>
        <td class="right"><div class="row-actions"><a class="btn btn-ghost btn-sm" href="/insights/${esc(a.slug)}" data-link title="Insights">${icon("chart-column")}</a><a class="btn btn-secondary btn-sm" href="/manage/${esc(a.slug)}" data-link>Manage</a></div></td>
      </tr>`).join("")}</tbody></table></div></div>`
      : `<div class="card">${emptyState("package", "You haven't published anything yet", "Create a listing, upload your installers and they'll appear in the store once approved.",
          `<a class="btn btn-primary" href="/publish" data-link>${icon("plus")}<span>Publish your first app</span></a>`)}</div>`}`;
}
