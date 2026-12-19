import { api, emptyState, esc, icon, initials, toast } from "/assets/ui.js";

/*
 * Roles: named sets of responsibilities given to people on top of member, publisher or admin. A role can also
 * approve a step of an approval flow (IT, Security, Legal…).
 */

/** Common starting points; the admin can change everything after. */
const TEMPLATES = [
  { name: "IT approvers", description: "Approve the IT step of approval flows.", permissions: [] },
  { name: "Release managers", description: "Review every release and withdraw broken ones.", permissions: ["releases.review", "releases.withdraw"] },
  { name: "Catalogue editors", description: "Look after every app's page and settings.", permissions: ["apps.manage", "insights.view", "announcements.manage"] },
  { name: "People managers", description: "Add people, look after teams and handle requests.", permissions: ["people.manage", "teams.manage", "developers.review", "access.review"] },
];

export async function render(view, ctx) {
  ctx.setTitle("Roles");
  ctx.setCrumbs([["Admin"], ["Roles"]]);
  const [{ items: roles }, { items: perms }, { items: people }] = await Promise.all([
    api("/api/v1/roles"), api("/api/v1/roles/permissions"), api("/api/v1/users"),
  ]);
  const label = Object.fromEntries(perms.map((p) => [p.key, p.label]));

  view.innerHTML = `
    <div class="page-head"><div><h1>Roles</h1>
      <p>Give people responsibilities without making them admins: reviewing releases, managing people, looking after teams. A role can also approve a step in an <a class="text-link" href="/console/flows" data-link>approval flow</a>, such as IT or Security.</p></div>
      <button class="btn btn-primary" type="button" data-new>${icon("plus")}<span>New role</span></button></div>
    <div id="roles">${roles.length ? roles.map(roleCard).join("") : `<div class="card">${emptyState("id-card", "No roles yet", "Create one, or start from a common one.",
      `<div class="chip-row">${TEMPLATES.map((t, i) => `<button class="btn btn-secondary btn-sm" type="button" data-template="${i}">${esc(t.name)}</button>`).join("")}</div>`)}</div>`}</div>
    <datalist id="people-list">${people.map((p) => `<option value="${esc(p.email)}">${esc(p.name ?? "")}</option>`).join("")}</datalist>
    <dialog class="modal modal-wide" id="role-dialog"><form id="role-form" novalidate>
      <h2 id="role-title">New role</h2>
      <div class="field"><label class="label" for="r-name">Name</label><input class="input" id="r-name" name="name" required maxlength="60" placeholder="e.g. IT approvers"></div>
      <div class="field"><label class="label" for="r-desc">What it's for</label><input class="input" id="r-desc" name="description" maxlength="300" placeholder="Shown to admins on this page"></div>
      <fieldset class="field"><legend class="label">Responsibilities</legend>
        <p class="help">Leave them all off for a role that only approves steps in approval flows.</p>
        <div class="perm-list">${perms.map((p) => `<label class="switch-row"><input type="checkbox" name="perm" value="${esc(p.key)}"><span><b>${esc(p.label)}</b><small>${esc(p.help)}</small></span></label>`).join("")}</div>
      </fieldset>
      <p class="help">Settings, server settings, roles and approval flows always stay with admins.</p>
      <div id="role-msg" role="alert"></div>
      <div class="form-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save role</button></div>
    </form></dialog>`;

  const dialog = view.querySelector("#role-dialog");
  const form = view.querySelector("#role-form");
  let editing = null;

  function open(role) {
    editing = role?.id ?? null;
    form.reset();
    view.querySelector("#role-title").textContent = editing ? `Edit ${role.name}` : "New role";
    form.elements.name.value = role?.name ?? "";
    form.elements.description.value = role?.description ?? "";
    for (const cb of form.querySelectorAll('[name="perm"]')) cb.checked = !!role?.permissions?.includes(cb.value);
    view.querySelector("#role-msg").innerHTML = "";
    dialog.showModal();
    form.elements.name.focus();
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = {
      name: form.elements.name.value.trim(),
      description: form.elements.description.value.trim(),
      permissions: [...form.querySelectorAll('[name="perm"]:checked')].map((c) => c.value),
    };
    try {
      if (editing) await api(`/api/v1/roles/${editing}`, { method: "PATCH", body });
      else await api("/api/v1/roles", { method: "POST", body });
      dialog.close();
      toast(editing ? "Role saved" : "Role created");
      await render(view, ctx);
    } catch (err) {
      view.querySelector("#role-msg").innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span>${esc(err.message)}</span></div>`;
    }
  });

  view.addEventListener("click", async (e) => {
    if (e.target.closest("[data-cancel]")) return dialog.close();
    if (e.target.closest("[data-new]")) return open(null);
    const tpl = e.target.closest("[data-template]");
    if (tpl) return open({ ...TEMPLATES[+tpl.dataset.template], id: null });
    const role = roles.find((r) => r.id === e.target.closest("[data-role]")?.dataset.role);
    if (!role) return;
    try {
      if (e.target.closest("[data-edit]")) return open(role);
      if (e.target.closest("[data-delete]") && confirm(`Delete the role "${role.name}"? ${role.members.length} ${role.members.length === 1 ? "person loses" : "people lose"} its responsibilities.`)) {
        await api(`/api/v1/roles/${role.id}`, { method: "DELETE" });
        toast("Role deleted");
        return render(view, ctx);
      }
      const rm = e.target.closest("[data-remove]")?.dataset.remove;
      if (rm) {
        await api(`/api/v1/roles/${role.id}/members`, { method: "PUT", body: { ids: role.members.map((m) => m.id).filter((id) => id !== rm) } });
        return render(view, ctx);
      }
    } catch (err) { toast(err.message, "error"); }
  });

  view.addEventListener("submit", async (e) => {
    const roleId = e.target.dataset.add;
    if (!roleId) return;
    e.preventDefault();
    const role = roles.find((r) => r.id === roleId);
    const email = e.target.elements.email.value.trim().toLowerCase();
    const person = people.find((p) => p.email.toLowerCase() === email);
    if (!person) return toast("Nobody with that email has an account here yet", "error");
    try {
      await api(`/api/v1/roles/${roleId}/members`, { method: "PUT", body: { ids: [...new Set([...role.members.map((m) => m.id), person.id])] } });
      toast(`${person.name || person.email} now holds ${role.name}`);
      await render(view, ctx);
    } catch (err) { toast(err.message, "error"); }
  });

  function roleCard(r) {
    return `<article class="card role-card" data-role="${r.id}">
      <header><span class="role-ico">${icon("id-card")}</span>
        <div class="grow"><h2>${esc(r.name)}</h2>${r.description ? `<p class="text-muted">${esc(r.description)}</p>` : ""}</div>
        <button class="btn btn-ghost btn-sm" type="button" data-edit>${icon("pencil")}<span>Edit</span></button>
        <button class="btn btn-ghost btn-sm" type="button" data-delete aria-label="Delete ${esc(r.name)}">${icon("trash-2")}</button></header>
      <div class="chip-row">${r.permissions.length ? r.permissions.map((p) => `<span class="badge badge-brand">${esc(label[p] ?? p)}</span>`).join("") : `<span class="badge">Approves flow steps only</span>`}</div>
      <div class="role-members">${r.members.map((m) => `<span class="chip"><span class="avatar avatar-xs">${esc(initials(m.name || m.email))}</span>${esc(m.name || m.email)}<button type="button" data-remove="${m.id}" aria-label="Remove ${esc(m.name || m.email)}">${icon("x", "icon-sm")}</button></span>`).join("") || `<span class="text-muted text-sm">Nobody holds this role yet.</span>`}</div>
      <form class="token-form" data-add="${r.id}" novalidate>
        <input class="input" name="email" type="email" list="people-list" required placeholder="Give this role to someone, by email" aria-label="Email of the person to add">
        <button class="btn btn-secondary" type="submit">Add</button></form>
    </article>`;
  }
}
