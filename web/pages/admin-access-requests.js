import { api, date, emptyState, esc, icon, initials, timeAgo, toast } from "/assets/ui.js";

export async function render(view, ctx) {
  ctx.setTitle("Access requests");
  ctx.setCrumbs(location.pathname.endsWith("/console/access-requests") ? [["Access requests"]] : [["My apps", "/my-apps"], ["Access requests"]]);
  let showAll = false;
  let rejecting = null;

  view.innerHTML = `
    <div class="page-head"><div><h1>Access requests</h1>
      <p>People asking to use apps that are open on request. Approving lets that person see, download and install the app. Sending back needs a reason.</p></div>
      <label class="check-pill"><input type="checkbox" id="all"><span>Show decided</span></label></div>
    <div id="list"></div>
    <dialog class="modal" id="reject-dialog"><form method="dialog">
      <h2>Send back</h2><p class="text-muted">They see this note, and get it by email if the store has email set up.</p>
      <div class="field"><label class="label" for="note">Reason</label><textarea class="input textarea" id="note" rows="3" required maxlength="1000" placeholder="e.g. This app is for the hardware team"></textarea></div>
      <div class="form-actions"><button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="ok">Send back</button></div>
    </form></dialog>`;
  const list = view.querySelector("#list");
  const dialog = view.querySelector("#reject-dialog");

  async function load() {
    const { items } = await api(`/api/v1/access-requests${showAll ? "?status=all" : ""}`);
    list.innerHTML = items.length ? items.map(card).join("") : `<div class="card">${emptyState("lock", "No requests waiting", "When someone asks for access to a private app, it shows up here.")}</div>`;
    ctx.refreshCounts();
  }
  await load();

  view.querySelector("#all").addEventListener("change", (e) => { showAll = e.target.checked; load(); });
  list.addEventListener("click", async (e) => {
    const ok = e.target.closest("[data-approve]")?.dataset.approve;
    const no = e.target.closest("[data-reject]")?.dataset.reject;
    if (ok) {
      try { await api(`/api/v1/access-requests/${ok}/approve`, { method: "POST", body: {} }); toast("Approved. They can install it now."); load(); } catch (err) { toast(err.message, "error"); }
    }
    if (no) { rejecting = no; dialog.querySelector("#note").value = ""; dialog.showModal(); }
  });
  dialog.addEventListener("close", async () => {
    if (dialog.returnValue !== "ok" || !rejecting) return;
    const note = dialog.querySelector("#note").value.trim();
    if (!note) return;
    try { await api(`/api/v1/access-requests/${rejecting}/reject`, { method: "POST", body: { note } }); toast("Sent back"); load(); } catch (err) { toast(err.message, "error"); }
  });
}

const STATUS = { approved: ["badge-success", "Approved"], rejected: ["badge-warning", "Sent back"], withdrawn: ["", "Withdrawn"] };

function card(r) {
  const who = r.user.name || r.user.email;
  const pending = r.status === "pending";
  const [cls, label] = STATUS[r.status] ?? ["", r.status];
  return `<article class="card review-card">
    <header>
      <span class="avatar">${esc(initials(who))}</span>
      <div><h2>${esc(who)} <span class="text-muted">wants</span> <a href="/apps/${esc(r.app.slug)}" data-link>${esc(r.app.name)}</a> ${pending ? "" : `<span class="badge ${cls}">${label}</span>`}</h2>
        <p class="text-muted">${esc(r.user.email)} · asked ${esc(timeAgo(r.createdAt))}${r.decidedAt && r.decidedBy ? ` · ${label.toLowerCase()} ${esc(date(r.decidedAt))} by ${esc(r.decidedBy)}` : ""}</p></div>
      ${pending ? `<div class="review-actions"><button class="btn btn-secondary" type="button" data-reject="${r.id}">Send back</button>
        <button class="btn btn-primary" type="button" data-approve="${r.id}">${icon("check")}<span>Approve</span></button></div>` : ""}
    </header>
    ${r.note ? `<p class="review-notes">${esc(r.note)}</p>` : `<p class="text-muted">No note.</p>`}
    ${r.decisionNote ? `<p class="text-muted">Reply: ${esc(r.decisionNote)}</p>` : ""}
  </article>`;
}
