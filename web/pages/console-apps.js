import { api, appTile, can, compact, emptyState, esc, icon, timeAgo, typeOf } from "/assets/ui.js";

/**
 * Console › Apps: every app in the store, live or not, with what's waiting for review. People who can
 * manage every app open its management page; reviewers open its store page.
 */
export async function render(view, ctx) {
  ctx.setTitle("Apps");
  ctx.setCrumbs([["Apps"]]);
  const { items } = await api("/api/v1/apps?all=1");
  const manage = can(ctx.user, "apps.manage");
  const waiting = items.filter((a) => a.pendingReleases).length;
  const href = (a) => (manage || a.ownerId === ctx.user.id ? `/manage/${esc(a.slug)}` : `/apps/${esc(a.slug)}`);
  view.innerHTML = `
    <div class="page-head">
      <div><h1>Apps</h1><p>${items.length} app${items.length === 1 ? "" : "s"} in ${esc(ctx.store.name)}${waiting ? `, ${waiting} with a release waiting for review` : ""}.</p></div>
      ${waiting && (ctx.user.role === "admin" || ctx.user.approver) ? `<a class="btn btn-primary" href="/console/review" data-link>${icon("clipboard-check")}<span>Open the review queue</span></a>` : ""}
    </div>
    ${items.length ? `<div class="card">
      <div class="toolbar"><label class="input-icon"><span class="sr-only">Filter apps</span>${icon("search", "icon-sm")}<input class="input" id="q" type="search" placeholder="Filter by name or team…" autocomplete="off"></label>
        <span class="meta num" id="count"></span></div>
      <div class="table-wrap"><table>
      <thead><tr><th>App</th><th class="col-type">Type</th><th>Latest</th><th>Status</th><th class="col-updated">Updated</th><th class="right col-downloads">Installs</th><th></th></tr></thead>
      <tbody id="rows">${items.map((a) => `<tr data-href="${href(a)}" data-text="${esc(`${a.name} ${a.summary} ${a.team ?? ""} ${a.publisher ?? ""}`.toLowerCase())}">
        <td><a class="cell-app" href="${href(a)}" data-link>${appTile(a, "sm")}<div style="min-width:0"><b>${esc(a.name)}</b><span>${esc(a.team || a.publisher || "")}</span></div></a></td>
        <td class="col-type"><span class="badge">${icon(typeOf(a.type).icon)}${esc(typeOf(a.type).label)}</span></td>
        <td>${a.version ? `<span class="ver">${esc(a.version)}</span>` : `<span class="text-muted">None</span>`}</td>
        <td>${a.pendingReleases ? `<span class="badge badge-dot badge-warning">${a.pendingReleases} in review</span>` : a.version ? `<span class="badge badge-dot badge-success">Live</span>` : `<span class="badge badge-dot">Draft</span>`}${a.visibility && a.visibility !== "org" ? ` <span class="badge">${icon("lock", "icon-sm")}Limited</span>` : ""}</td>
        <td class="col-updated text-muted">${esc(timeAgo(a.updatedAt))}</td>
        <td class="right col-downloads num text-muted">${compact(a.downloads)}</td>
        <td class="right"><a class="btn btn-secondary btn-sm" href="${href(a)}" data-link>${manage || a.ownerId === ctx.user.id ? "Manage" : "View"}</a></td>
      </tr>`).join("")}</tbody></table></div></div>`
      : `<div class="card">${emptyState("package", "No apps yet", "Apps appear here as soon as a publisher creates them, before their first release is approved.")}</div>`}`;
  const q = view.querySelector("#q");
  const count = view.querySelector("#count");
  const filter = () => {
    const t = q.value.trim().toLowerCase();
    let n = 0;
    for (const tr of view.querySelectorAll("#rows tr")) { const show = !t || tr.dataset.text.includes(t); tr.hidden = !show; n += show; }
    count.textContent = `${n} of ${items.length}`;
  };
  q?.addEventListener("input", filter);
  if (q) filter();
}
