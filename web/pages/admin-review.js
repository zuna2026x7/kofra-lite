import { reviewScanHTML, showScanReport } from "/assets/pages/scan-ui.js";
import { OS, api, bytes, emptyState, esc, icon, platformLabel, timeAgo, toast, typeOf } from "/assets/ui.js";

/*
 * Approvals: releases waiting at a step this person decides, with the details the publisher gave and every
 * decision so far. Reviewers and admins see every waiting release; team and role approvers see the ones at their step.
 */
export async function render(view, ctx) {
  ctx.setTitle("Review queue");
  ctx.setCrumbs([["Admin"], ["Review queue"]]);
  const { items, allowedHosts } = await api("/api/v1/approvals");
  const mine = items.filter((r) => r.canDecide && !r.ownRelease);
  const others = items.filter((r) => !(r.canDecide && !r.ownRelease));
  const admin = ctx.user.role === "admin";
  view.innerHTML = `
    <div class="page-head"><div><h1>Review queue</h1>
      <p>Releases waiting for a decision. Check the files and the details the publisher gave, then approve your step or send it back with a reason.</p></div>
      ${admin ? `<a class="btn btn-secondary" href="/console/flows" data-link>${icon("route")}<span>Approval flows</span></a>` : ""}</div>
    <div id="queue">
      ${mine.length ? mine.map((r) => card(r, admin)).join("") : `<div class="card">${emptyState("clipboard-check", "Nothing waiting for you", "Releases that need your approval will appear here.")}</div>`}
      ${others.length ? `<h2 class="section-title" style="margin-top:var(--s-8)">Waiting on others</h2>${others.map((r) => card(r, admin)).join("")}` : ""}
    </div>
    <dialog class="modal" id="decide-dialog">
      <form method="dialog" id="decide-form">
        <h2 id="decide-title">Approve</h2><p class="text-muted" id="decide-help"></p>
        <div class="field"><label class="label" for="comment" id="comment-label">Comment</label>
          <textarea class="input textarea" id="comment" name="comment" rows="3" maxlength="1000"></textarea></div>
        <div class="form-actions"><button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="ok" id="decide-ok">Approve</button></div>
      </form>
    </dialog>`;

  const dialog = view.querySelector("#decide-dialog");
  const comment = dialog.querySelector("#comment");
  let pending = null;

  view.querySelector("#queue").addEventListener("click", async (e) => {
    const report = e.target.closest("[data-scan-report]")?.dataset.scanReport;
    if (report) return showScanReport(view, report);
    const allow = e.target.closest("[data-allow]");
    if (allow) {
      const host = allow.dataset.allow;
      if (!confirm(`Allow apps to contact ${host}${/^[\d.]+$/.test(host) ? "" : " and its subdomains"}? This applies to every app in the store.`)) return;
      try {
        await api("/api/v1/store", { method: "PATCH", body: { policy: { allowedHosts: [...(allowedHosts ?? []), host] } } });
        toast(`${host} is allowed`);
      } catch (err) {
        toast(err.message, "error");
      }
      await render(view, ctx);
      return;
    }
    const b = e.target.closest("[data-decide]");
    if (!b) return;
    const r = items.find((x) => x.id === b.dataset.id);
    pending = { id: r.id, decision: b.dataset.decide };
    const approve = pending.decision === "approve";
    const step = r.flow.stages[r.stage];
    const last = r.stage === r.flow.stages.length - 1 && r.approvedHere + 1 >= step.required;
    const unlisted = [...new Set((r.files ?? []).flatMap((f) => f.network?.unlisted ?? []))];
    dialog.querySelector("#decide-title").textContent = approve ? `Approve ${r.name} ${r.version}` : `Send back ${r.name} ${r.version}`;
    dialog.querySelector("#decide-help").textContent = approve
      ? (last ? "This is the last approval it needs: it will be published." : `This records your approval for "${step.name}".`) + (r.asAdmin ? " You're deciding as an admin, outside the step's approvers; that's recorded." : "")
        + (unlisted.length ? ` Its files may contact ${unlisted.length} address${unlisted.length === 1 ? "" : "es"} not on the allowed list (${unlisted.slice(0, 3).join(", ")}${unlisted.length > 3 ? "…" : ""}); your approval records that.` : "")
      : "The publisher sees this reason on their app's page.";
    dialog.querySelector("#comment-label").textContent = approve ? "Comment (optional)" : "Reason";
    comment.required = !approve;
    comment.placeholder = approve ? "e.g. Checked the signature and the licence" : "e.g. The installer isn't signed";
    comment.value = "";
    dialog.querySelector("#decide-ok").textContent = approve ? "Approve" : "Send back";
    dialog.showModal();
  });

  dialog.addEventListener("close", async () => {
    if (dialog.returnValue !== "ok" || !pending) return;
    const text = comment.value.trim();
    if (pending.decision === "reject" && !text) return;
    try {
      const res = await api(`/api/v1/releases/${pending.id}/${pending.decision}`, { method: "POST", body: pending.decision === "approve" ? { comment: text || undefined } : { note: text } });
      toast(res.state === "published" ? "Approved and published" : res.state === "rejected" ? "Sent back to the publisher" : "Approval recorded");
    } catch (err) {
      toast(err.message, "error");
    }
    ctx.refreshCounts();
    await render(view, ctx);
  });
}

/** The steps of a flow, with where this release is. */
export function stepsHTML(flow, stage, state) {
  if (!flow) return "";
  return `<ol class="approval-steps">${flow.stages.map((s, i) => {
    const st = state === "published" || i < stage ? "done" : state === "rejected" && i === stage ? "rejected" : i === stage && state === "in_review" ? "current" : "todo";
    return `<li data-state="${st}"><span class="dot">${st === "done" ? icon("check") : st === "rejected" ? icon("x") : i + 1}</span>
      <span><b>${esc(s.name)}</b><small>${esc(s.approvers)}${s.required > 1 ? ` · ${s.required} approvals` : ""}</small></span></li>`;
  }).join("")}</ol>`;
}

/** What the publisher answered. */
export function detailsHTML(details) {
  if (!details?.length) return "";
  return `<dl class="approval-details">${details.map((d) => `<div><dt>${esc(d.label)}</dt><dd>${d.kind === "url"
    ? `<a class="text-link" href="${esc(d.value)}" target="_blank" rel="noopener noreferrer">${esc(d.value)}</a>` : esc(d.value)}</dd></div>`).join("")}</dl>`;
}

/** Every decision so far, oldest first. */
export function historyHTML(decisions) {
  if (!decisions?.length) return "";
  return `<ul class="approval-history">${decisions.map((d) => `<li data-decision="${esc(d.decision)}">
    ${icon(d.decision === "approved" ? "circle-check" : "circle-x", "icon-sm")}
    <span><b>${esc(d.by ?? "Someone")}</b> ${d.decision === "approved" ? "approved" : "sent it back"} at <b>${esc(d.stageName)}</b>${d.asAdmin ? ` <span class="badge">as admin</span>` : ""}
      <span class="text-muted"> · ${esc(timeAgo(d.at))}</span>${d.comment ? `<q>${esc(d.comment)}</q>` : ""}</span></li>`).join("")}</ul>`;
}

/** What a file may contact: from reading the file, and from a sandbox run when there is one. */
export function networkHTML(net, canAllow = false) {
  if (!net) return "";
  const st = net.static, sb = net.sandbox;
  const badges = [];
  if (!st || st.status === "pending") badges.push(`<span class="badge badge-info">${icon("clock")}Checking addresses…</span>`);
  else if (st.status === "failed") badges.push(`<span class="badge badge-danger" title="${esc(st.error ?? "")}">${icon("circle-x")}Check failed</span>`);
  if (net.unlisted.length) badges.push(`<span class="badge badge-warning">${icon("triangle-alert")}${net.unlisted.length} not on the allowed list</span>`);
  const sdks = [...new Set([...(st?.sdks ?? []), ...(sb?.sdks ?? [])])];
  if (sdks.length) badges.push(`<span class="badge badge-warning" title="Analytics or crash-reporting code that sends data out">${icon("chart-column")}${esc(sdks.join(", "))}</span>`);
  if (st?.coverage === "partial") badges.push(`<span class="badge badge-warning" title="${esc(st.notes ?? "")}">Partly checked</span>`);
  if (sb?.status === "done") badges.push(`<span class="badge">${icon("shield-check")}Sandbox: ${esc(sb.tool ?? "run")}</span>`);

  // One row per address, from either report.
  const rows = new Map();
  for (const [src, rep] of [["file", st], ["sandbox", sb]]) {
    for (const h of rep?.status === "done" ? rep.hosts : []) {
      const row = rows.get(h.host) ?? { host: h.host, seen: [], ports: new Set(), where: [], status: "usual", reason: h.reason, sdk: h.sdk };
      row.seen.push(src);
      h.ports.forEach((p) => row.ports.add(p));
      row.where.push(...h.where.filter(Boolean).map((w) => (src === "sandbox" ? w.toUpperCase() : w)));
      if (h.status === "unlisted" || (h.status === "allowed" && row.status === "usual")) row.status = h.status;
      if (h.status === "usual") row.reason ??= h.reason;
      rows.set(h.host, row);
    }
  }
  const order = { unlisted: 0, allowed: 1, usual: 2 };
  const list = [...rows.values()].sort((a, b) => order[a.status] - order[b.status] || a.host.localeCompare(b.host));
  const done = st?.status === "done" || sb?.status === "done";
  if (done && !list.length) badges.push(`<span class="badge">${icon("globe")}No internet addresses found</span>`);
  else if (done && !net.unlisted.length) badges.push(`<span class="badge badge-success">${icon("circle-check")}Every address is allowed or usual</span>`);

  const status = (r) => r.status === "unlisted"
    ? `<span class="badge badge-warning">Not allowed</span>${canAllow ? ` <button class="btn btn-ghost btn-sm" type="button" data-allow="${esc(r.host)}">Allow</button>` : ""}`
    : r.status === "allowed" ? `<span class="badge badge-success">Allowed</span>` : `<span class="text-muted" title="${esc(r.reason ?? "")}">${esc(r.reason ?? "Usual")}</span>`;
  const table = list.length ? `<details class="netcheck-details"${net.unlisted.length ? " open" : ""}><summary>${list.length} address${list.length === 1 ? "" : "es"}</summary>
    <div class="table-wrap"><table class="compact netcheck-table"><thead><tr><th>Address</th><th>Found by</th><th>Ports</th><th>Where</th><th></th></tr></thead><tbody>
    ${list.map((r) => `<tr data-status="${r.status}"><td class="mono">${esc(r.host)}${r.sdk ? ` <span class="text-muted">(${esc(r.sdk)})</span>` : ""}</td>
      <td>${r.seen.map((s) => (s === "file" ? "Reading the file" : "Sandbox run")).join(", ")}</td>
      <td class="mono">${[...r.ports].join(", ")}</td>
      <td class="mono text-muted netcheck-where" title="${esc([...new Set(r.where)].join("\n"))}">${esc([...new Set(r.where)].slice(0, 2).join(", ")) || "—"}</td>
      <td class="netcheck-status">${status(r)}</td></tr>`).join("")}
    </tbody></table></div></details>` : "";
  const note = [st?.status === "failed" ? `Kofra couldn't read this file: ${st.error}` : "", st?.coverage === "partial" ? st.notes : "", sb?.notes ? `Sandbox: ${sb.notes}` : ""].filter(Boolean);
  return `<div class="netcheck">${badges.length ? `<div class="netcheck-badges">${icon("globe", "icon-sm")}${badges.join("")}</div>` : ""}
    ${note.map((n) => `<p class="help">${esc(n)}</p>`).join("")}${table}</div>`;
}

function card(r, admin = false) {
  const t = typeOf(r.type);
  const step = r.flow.stages[r.stage];
  const act = r.canDecide && !r.ownRelease;
  return `<article class="card review-card" data-release="${r.id}">
    <header>
      <span class="app-tile" data-tone="${t.tone}">${icon(t.icon)}</span>
      <div><h2><a href="/apps/${esc(r.slug)}" data-link>${esc(r.name)}</a> <span class="mono text-muted">${esc(r.version)}</span>
        ${r.firstRelease ? `<span class="badge badge-brand">First release</span>` : ""}${r.channel !== "stable" ? ` <span class="badge badge-info">${esc(r.channel)}</span>` : ""}</h2>
        <p class="text-muted">${esc(t.label)} · from ${esc(r.createdBy ?? "unknown")} via ${esc(r.source)} · ${esc(timeAgo(r.createdAt))}</p></div>
      <div class="review-actions">${act ? `<button class="btn btn-secondary" type="button" data-decide="reject" data-id="${r.id}">Send back</button>
        <button class="btn btn-primary" type="button" data-decide="approve" data-id="${r.id}">${icon("check")}<span>Approve</span></button>`
        : `<span class="text-muted text-sm">${r.ownRelease ? "Your own release" : `Waiting on ${esc(step?.approvers ?? "approvers")}`}</span>`}</div>
    </header>
    <div class="approval-flow-name">${icon("route", "icon-sm")}<span>${esc(r.flow.name)}</span>
      ${step ? `<span class="text-muted">· step ${r.stage + 1} of ${r.flow.stages.length}${step.required > 1 ? ` · ${r.approvedHere} of ${step.required} approvals` : ""}</span>` : ""}</div>
    ${stepsHTML(r.flow, r.stage, "in_review")}
    ${reviewScanHTML(r)}
    ${detailsHTML(r.details)}
    ${r.notes ? `<p class="review-notes">${esc(r.notes)}</p>` : ""}
    <ul class="files">${(r.files ?? []).map((f) => `<li><a href="/download/${f.id}" download>${icon((OS[f.os] ?? OS.any).icon, "icon-sm")}<span class="file-name">${esc(f.fileName)}</span></a>
      <span class="text-muted">${esc(platformLabel(f))} · ${bytes(f.size)}</span><code class="sha" title="${esc(f.sha256)}">sha256 ${esc(f.sha256.slice(0, 16))}…</code>
      ${networkHTML(f.network, admin)}</li>`).join("")}</ul>
    ${historyHTML(r.decisions)}
  </article>`;
}
