import { api, date, emptyState, esc, icon, initials, timeAgo, toast } from "/assets/ui.js";
import { answersList } from "/assets/pages/developer-access.js";

export async function render(view, ctx) {
  ctx.setTitle("Developer requests");
  ctx.setCrumbs([["Admin"], ["Developer requests"]]);
  let showAll = false;
  let rejecting = null;

  view.innerHTML = `
    <div class="page-head"><div><h1>Developer requests</h1>
      <p>Everyone signs in as a member. People who want to publish apply here. Approving makes them a publisher; sending back tells them why. <a class="text-link" href="/console/settings#developer-form" data-link>Change the questions</a></p></div>
      <label class="check-pill"><input type="checkbox" id="all"><span>Show decided</span></label></div>
    <div id="list"></div>
    <dialog class="modal" id="reject-dialog"><form method="dialog" id="reject-form">
      <h2>Send back</h2><p class="text-muted">The applicant sees this note, and gets it by email if the store has email set up.</p>
      <div class="field"><label class="label" for="note">Reason</label><textarea class="input textarea" id="note" name="note" rows="3" required maxlength="1000" placeholder="e.g. Please apply with your work account"></textarea></div>
      <div class="form-actions"><button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="ok">Send back</button></div>
    </form></dialog>`;
  const list = view.querySelector("#list");
  const dialog = view.querySelector("#reject-dialog");

  async function load() {
    const { items } = await api(`/api/v1/developer-requests${showAll ? "?status=all" : ""}`);
    list.innerHTML = items.length ? items.map(card).join("") : `<div class="card">${emptyState("user-check", "No requests waiting", "When someone applies for developer access, it shows up here.")}</div>`;
    ctx.refreshCounts();
  }
  await load();

  view.querySelector("#all").addEventListener("change", (e) => { showAll = e.target.checked; load(); });
  list.addEventListener("click", async (e) => {
    const ok = e.target.closest("[data-approve]")?.dataset.approve;
    const no = e.target.closest("[data-reject]")?.dataset.reject;
    if (ok) {
      try { await api(`/api/v1/developer-requests/${ok}/approve`, { method: "POST", body: {} }); toast("Approved. They can publish now."); load(); } catch (err) { toast(err.message, "error"); }
    }
    if (no) { rejecting = no; dialog.querySelector("#note").value = ""; dialog.showModal(); }
  });
  dialog.addEventListener("close", async () => {
    if (dialog.returnValue !== "ok" || !rejecting) return;
    const note = dialog.querySelector("#note").value.trim();
    if (!note) return;
    try { await api(`/api/v1/developer-requests/${rejecting}/reject`, { method: "POST", body: { note } }); toast("Sent back"); load(); } catch (err) { toast(err.message, "error"); }
  });
}

const STATUS = { approved: ["badge-success", "Approved"], rejected: ["badge-warning", "Sent back"] };

function card(r) {
  const who = r.user.name || r.user.email;
  const decided = r.status !== "pending";
  const [cls, label] = STATUS[r.status] ?? ["", r.status];
  return `<article class="card review-card">
    <header>
      <span class="avatar">${esc(initials(who))}</span>
      <div><h2>${esc(who)} ${decided ? `<span class="badge ${cls}">${label}</span>` : ""}</h2>
        <p class="text-muted">${r.user.username ? `@${esc(r.user.username)} · ` : ""}${esc(r.user.email)}${r.user.team ? ` · ${esc(r.user.team)}` : ""} · applied ${esc(timeAgo(r.createdAt))}${decided ? ` · ${label.toLowerCase()} ${esc(date(r.decidedAt))} by ${esc(r.decidedBy ?? "an admin")}` : ""}</p></div>
      ${decided ? "" : `<div class="review-actions"><button class="btn btn-secondary" type="button" data-reject="${r.id}">Send back</button>
        <button class="btn btn-primary" type="button" data-approve="${r.id}">${icon("check")}<span>Approve</span></button></div>`}
    </header>
    ${answersList(r)}
    ${r.decisionNote ? `<p class="text-muted">Note: ${esc(r.decisionNote)}</p>` : ""}
  </article>`;
}
