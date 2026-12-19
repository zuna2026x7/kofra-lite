import { api, appTile, date, desktop, emptyState, esc, icon, toast } from "/assets/ui.js";

export async function render(view, ctx) {
  ctx.setTitle("Installed");
  ctx.setCrumbs([["Installed"]]);
  if (!desktop) {
    view.innerHTML = `<div class="card">${emptyState("monitor", "Open this in Kofra Desktop", "Kofra Desktop keeps track of the apps you install and tells you when updates arrive.", `<a class="btn btn-primary" href="/desktop" data-link>Get Kofra Desktop</a>`)}</div>`;
    return;
  }
  const [installed, updates, catalogue] = await Promise.all([desktop.installed(), desktop.checkUpdates(), api("/api/v1/apps")]);
  const bySlug = new Map(catalogue.items.map((a) => [a.slug, a]));
  const updateFor = new Map(updates.map((u) => [u.slug, u]));
  const rows = installed.sort((a, b) => Number(updateFor.has(b.slug)) - Number(updateFor.has(a.slug)) || a.name.localeCompare(b.name));
  view.innerHTML = `
    <div class="page-head"><div><h1>Installed</h1><p>Apps you installed with Kofra Desktop on this computer.</p></div>
      ${updates.filter((u) => u.hasBuild).length > 1 ? `<button class="btn btn-primary" type="button" data-action="all">${icon("refresh-cw")}<span>Update all (${updates.filter((u) => u.hasBuild).length})</span></button>` : ""}</div>
    ${rows.length ? `<div class="card"><div class="table-wrap"><table>
      <thead><tr><th>App</th><th>Installed</th><th>Latest</th><th class="col-updated">Installed on</th><th></th></tr></thead>
      <tbody>${rows.map((r) => {
        const a = bySlug.get(r.slug) ?? { slug: r.slug, name: r.name, type: "generic" };
        const u = updateFor.get(r.slug);
        return `<tr data-href="/apps/${esc(r.slug)}">
          <td><a class="cell-app" href="/apps/${esc(r.slug)}" data-link>${appTile(a, "sm")}<div><b>${esc(r.name)}</b><span>${esc(r.fileName)}</span></div></a></td>
          <td class="ver">${esc(r.version)}</td>
          <td>${u ? `<span class="badge badge-dot badge-info">${esc(u.to)} available</span>` : `<span class="badge badge-dot badge-success">Up to date</span>`}</td>
          <td class="col-updated text-muted">${esc(date(r.installedAt))}</td>
          <td class="right"><div class="row-actions">
            ${u && u.hasBuild ? `<button class="btn btn-primary btn-sm" type="button" data-install="${esc(r.slug)}">${icon("download")}<span>Update</span></button>` : ""}
            <button class="btn btn-ghost btn-sm" type="button" data-forget="${esc(r.slug)}" title="Stop tracking. This doesn't uninstall the app.">Remove from list</button></div></td>
        </tr>`;
      }).join("")}</tbody></table></div></div>`
      : `<div class="card">${emptyState("package", "Nothing installed yet", "Apps you install from the store with Kofra Desktop appear here, with updates when new versions are published.", `<a class="btn btn-primary" href="/" data-link>Discover apps</a>`)}</div>`}`;

  view.addEventListener("click", async (e) => {
    const f = e.target.closest("[data-forget]");
    if (f) {
      await desktop.forget(f.dataset.forget);
      ctx.navigate("/installed", { replace: true });
    }
    if (e.target.closest('[data-action="all"]')) {
      for (const b of view.querySelectorAll("[data-install]")) b.click();
      toast("Updating apps one by one");
    }
  });
}
