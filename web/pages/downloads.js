import { TABLE_HEAD, api, appRowHTML, emptyState, esc, icon } from "/assets/ui.js";

/** My downloads: every app this person has downloaded from the store, most recent first. */
export async function render(view, ctx) {
  ctx.setTitle("My downloads");
  ctx.setCrumbs([["My downloads"]]);
  const { items } = await api("/api/v1/apps?downloaded=1");
  const now = Date.now();
  view.innerHTML = `
    <div class="page-head"><div><h1>My downloads</h1><p>Apps you've downloaded from ${esc(ctx.store.name)}, with their latest version.</p></div></div>
    ${items.length ? `<div class="card"><div class="table-wrap"><table class="downloads-table">${TABLE_HEAD.replace("<th class=\"col-updated\">Updated</th>", "<th class=\"col-updated\">You downloaded</th>")}
      <tbody>${items.map((a) => appRowHTML({ ...a, updatedAt: a.downloadedAt ?? a.updatedAt }, now)).join("")}</tbody></table></div></div>`
      : `<div class="card">${emptyState("hard-drive-download", "Nothing downloaded yet", "Apps you download appear here, so you can find them again and get new versions.",
          `<a class="btn btn-primary" href="/browse" data-link>${icon("layout-grid")}<span>Browse apps</span></a>`)}</div>`}`;
}
