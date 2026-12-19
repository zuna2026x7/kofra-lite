import { api, emptyState, esc, icon, toast } from "/assets/ui.js";

/* Teams: groups of people. An app can be limited to some teams (on the app's Manage page). */

export async function render(view, ctx) {
  ctx.setTitle("Teams");
  ctx.setCrumbs([["Admin"], ["Teams"]]);
  let openId = null;

  view.innerHTML = `
    <div class="page-head"><div><h1>Teams</h1>
      <p>Put people in teams, then limit apps to them. Apps that are limited to teams don't show up for anyone else.</p></div></div>
    <form id="new-team" class="token-form" novalidate>
      <input class="input" name="name" required maxlength="60" placeholder="New team, e.g. Hardware" aria-label="Team name">
      <button class="btn btn-primary" type="submit">${icon("plus")}<span>Create team</span></button>
    </form>
    <div id="msg" role="alert"></div>
    <div class="card" id="list" style="margin-top:var(--s-4)"></div>`;
  const list = view.querySelector("#list"), msg = view.querySelector("#msg");
  const fail = (err) => { msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`; msg.querySelector("span").textContent = `${err.message ?? "Something went wrong"} ${err.detailText ?? ""}`.trim(); };

  async function load() {
    const { items } = await api("/api/v1/teams");
    if (!items.length) { list.innerHTML = emptyState("layers", "No teams yet", "Create one above, then add people to it."); return; }
    const rows = [];
    for (const t of items) {
      let detail = "";
      if (t.id === openId) {
        const d = await api(`/api/v1/teams/${t.id}`);
        detail = `<div class="team-detail" style="padding:0 var(--s-4) var(--s-4)">
          <div class="team-people">${d.members.map((m) => `<span class="chip">${esc(m.name || m.email)}<button type="button" data-remove="${esc(m.id)}" aria-label="Remove ${esc(m.name || m.email)}">${icon("x", "icon-sm")}</button></span>`).join("") || `<span class="text-muted">Nobody yet.</span>`}</div>
          <form class="token-form" data-add="${esc(t.id)}" novalidate>
            <input class="input" name="email" type="email" required placeholder="Add someone by email" aria-label="Email of the person to add">
            <button class="btn btn-secondary" type="submit">Add</button></form>
          ${d.apps.length ? `<p class="help" style="margin-top:var(--s-3)">Apps limited to this team: ${d.apps.map((a) => `<a href="/apps/${esc(a.slug)}" data-link>${esc(a.name)}</a>`).join(", ")}</p>` : ""}
          <p style="margin-top:var(--s-3)"><button class="btn btn-ghost btn-sm" type="button" data-rename="${esc(t.id)}" data-name="${esc(t.name)}">Rename</button>
            <button class="btn btn-ghost btn-sm" type="button" data-delete="${esc(t.id)}" data-name="${esc(t.name)}">Delete team</button></p></div>`;
      }
      rows.push(`<div><button class="team-row" type="button" data-open="${esc(t.id)}" style="width:100%;background:none;border:0;text-align:left;cursor:pointer;font:inherit;color:inherit">
        <span class="grow"><b>${esc(t.name)}</b></span><span class="text-muted">${t.members} ${t.members === 1 ? "person" : "people"} · ${t.apps} ${t.apps === 1 ? "app" : "apps"}</span>${icon(t.id === openId ? "chevron-down" : "chevron-right")}</button>${detail}</div>`);
    }
    list.innerHTML = rows.join("");
  }
  await load();

  view.querySelector("#new-team").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = e.target.elements.name;
    try { const t = await api("/api/v1/teams", { method: "POST", body: { name: input.value } }); input.value = ""; msg.innerHTML = ""; openId = t.id; await load(); }
    catch (err) { fail(err); }
  });
  list.addEventListener("click", async (e) => {
    const open = e.target.closest("[data-open]")?.dataset.open;
    if (open) { openId = openId === open ? null : open; return load(); }
    const rm = e.target.closest("[data-remove]")?.dataset.remove;
    try {
      if (rm) { await api(`/api/v1/teams/${openId}/members/${rm}`, { method: "DELETE" }); await load(); }
      const del = e.target.closest("[data-delete]");
      if (del && confirm(`Delete the team "${del.dataset.name}"? Apps limited only to it become visible to admins and their owners only.`)) { await api(`/api/v1/teams/${del.dataset.delete}`, { method: "DELETE" }); openId = null; toast("Team deleted"); await load(); }
      const ren = e.target.closest("[data-rename]");
      if (ren) { const name = prompt("New name", ren.dataset.name); if (name?.trim()) { await api(`/api/v1/teams/${ren.dataset.rename}`, { method: "PATCH", body: { name } }); await load(); } }
    } catch (err) { fail(err); }
  });
  list.addEventListener("submit", async (e) => {
    const id = e.target.dataset.add;
    if (!id) return;
    e.preventDefault();
    try { await api(`/api/v1/teams/${id}/members`, { method: "POST", body: { email: e.target.elements.email.value } }); msg.innerHTML = ""; await load(); list.querySelector("[data-add] input")?.focus(); }
    catch (err) { fail(err); }
  });
}
