import { KINDS, announcementHTML } from "/assets/announce.js";
import { api, date, emptyState, esc, icon, toast } from "/assets/ui.js";

const AUDIENCE = { everyone: "Everyone", publishers: "Publishers and admins", admins: "Admins only" };
const STATUS = { live: ["badge-success badge-dot", "Live"], scheduled: ["badge-dot", "Scheduled"], ended: ["", "Ended"] };

/** ISO time ↔ the value of an <input type="datetime-local"> in the person's time zone. */
const toLocal = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const fromLocal = (v) => (v ? new Date(v).toISOString() : null);
const when = (iso) => new Date(iso).toLocaleString("en", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export async function render(view, ctx) {
  ctx.setTitle("Announcements");
  ctx.setCrumbs([["Admin"], ["Announcements"]]);
  const [apps, smtp] = await Promise.all([api("/api/v1/apps?mine=1").then((r) => r.items), api("/api/v1/admin/smtp")]);
  const mailOn = !!smtp;

  view.innerHTML = `
    <div class="page-head">
      <div><h1>Announcements</h1><p>Tell people about a new app, an update or a change to the store. Each person sees an announcement once, as a popup, in the browser and in Kofra Desktop.</p></div>
      <button class="btn btn-primary" type="button" data-action="new">${icon("plus")}<span>New announcement</span></button>
    </div>
    <div class="card" id="list"></div>
    <dialog class="modal modal-wide" id="editor" aria-labelledby="editor-title"></dialog>`;
  const list = view.querySelector("#list");
  const dialog = view.querySelector("#editor");

  async function load() {
    const { items, people } = await api("/api/v1/announcements");
    list.innerHTML = items.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Announcement</th><th class="col-type">Audience</th><th>Status</th><th class="col-updated">Showing</th><th class="right">Seen by</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${items.map((n) => {
        const k = KINDS[n.kind] ?? KINDS.news;
        const [cls, label] = STATUS[n.status];
        const reach = people[n.audience] ?? people.everyone;
        return `<tr>
          <td><div class="announce-row"><span class="badge ${k.badge}">${icon(k.icon)}${k.label}</span>
            <div><b>${esc(n.title)}</b><span class="text-muted">${n.app ? `${esc(n.app.name)} · ` : ""}by ${esc(n.createdBy ?? "an admin")}${n.emailedAt ? ` · ${icon("mail", "icon-sm")} emailed to ${n.emailRecipients}` : ""}</span></div></div></td>
          <td class="col-type text-muted">${AUDIENCE[n.audience]}</td>
          <td><span class="badge ${cls}">${label}</span></td>
          <td class="col-updated text-muted nowrap">${n.status === "scheduled" ? `From ${esc(when(n.startsAt))}` : esc(date(n.startsAt))}${n.endsAt ? ` – ${esc(n.status === "ended" ? date(n.endsAt) : when(n.endsAt))}` : ""}</td>
          <td class="right num">${n.reads} <span class="text-muted">of ${reach}</span></td>
          <td class="right"><div class="row-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-edit="${n.id}">Edit</button>
            ${n.status === "live" && mailOn && !n.emailedAt ? `<button class="btn btn-ghost btn-sm" type="button" data-email="${n.id}" title="Send this to ${esc(AUDIENCE[n.audience].toLowerCase())} by email">Email</button>` : ""}
            ${n.status === "live" ? `<button class="btn btn-ghost btn-sm" type="button" data-end="${n.id}">End now</button>` : ""}
            <button class="btn btn-ghost btn-icon btn-sm" type="button" data-delete="${n.id}" aria-label="Delete ${esc(n.title)}">${icon("trash-2")}</button>
          </div></td></tr>`;
      }).join("")}</tbody></table></div>`
      : emptyState("bell", "No announcements yet", "Announce a new app, a release people should install, or a change to the store. It pops up once for each person.",
        `<button class="btn btn-primary" type="button" data-action="new">${icon("plus")}<span>New announcement</span></button>`);
    return items;
  }
  let items = await load();

  /* ---------- editor ---------- */
  function open(n = {}) {
    const editing = !!n.id;
    const startsLater = editing && n.status === "scheduled";
    dialog.innerHTML = `<form method="dialog" id="form" novalidate>
      <h2 id="editor-title">${editing ? "Edit announcement" : "New announcement"}</h2>
      <div class="editor-grid">
        <div class="editor-fields">
          <div class="field"><span class="label">Type</span><div class="segmented">
            ${Object.entries(KINDS).map(([v, k]) => `<label><input type="radio" name="kind" value="${v}" ${(n.kind ?? "news") === v ? "checked" : ""}>${k.label}</label>`).join("")}</div></div>
          <div class="field"><label class="label" for="a-title">Title</label>
            <input class="input" id="a-title" name="title" maxlength="120" required value="${esc(n.title ?? "")}" placeholder="e.g. Fleet Flasher 4.2 is out"></div>
          <div class="field"><label class="label" for="a-body">Message <span class="optional">(optional)</span></label>
            <textarea class="input textarea" id="a-body" name="body" rows="5" maxlength="4000" placeholder="What changed, and what people should do">${esc(n.body ?? "")}</textarea>
            <p class="help">A blank line starts a new paragraph. Lines starting with “- ” become a list. Links work.</p></div>
          <div class="field"><label class="label" for="a-app">App <span class="optional">(optional)</span></label>
            <select class="select" id="a-app" name="app"><option value="">None</option>
              ${apps.map((a) => `<option value="${esc(a.slug)}" ${n.app?.slug === a.slug ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>
            <p class="help">Shows the app in the popup with a button to open it.</p></div>
          <div class="row2">
            <div class="field"><label class="label" for="a-cta">Button text <span class="optional">(optional)</span></label>
              <input class="input" id="a-cta" name="ctaLabel" maxlength="40" value="${esc(n.ctaLabel ?? "")}" placeholder="e.g. Read the guide"></div>
            <div class="field"><label class="label" for="a-url">Button link</label>
              <input class="input" id="a-url" name="ctaUrl" maxlength="500" value="${esc(n.ctaUrl ?? "")}" placeholder="https://… or /apps/…"></div>
          </div>
          <div class="field"><label class="label" for="a-aud">Who sees it</label>
            <select class="select" id="a-aud" name="audience">${Object.entries(AUDIENCE).map(([v, l]) => `<option value="${v}" ${(n.audience ?? "everyone") === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div class="row2">
            <div class="field"><span class="label">Starts</span>
              <div class="segmented"><label><input type="radio" name="startMode" value="now" ${startsLater ? "" : "checked"}>${editing && !startsLater ? "As set" : "Now"}</label><label><input type="radio" name="startMode" value="later" ${startsLater ? "checked" : ""}>Later</label></div>
              <input class="input" type="datetime-local" name="startsAt" value="${n.startsAt ? toLocal(n.startsAt) : ""}" ${startsLater ? "" : "hidden"}></div>
            <div class="field"><span class="label">Ends</span>
              <div class="segmented"><label><input type="radio" name="endMode" value="never" ${n.endsAt ? "" : "checked"}>Never</label><label><input type="radio" name="endMode" value="on" ${n.endsAt ? "checked" : ""}>On a date</label></div>
              <input class="input" type="datetime-local" name="endsAt" value="${n.endsAt ? toLocal(n.endsAt) : ""}" ${n.endsAt ? "" : "hidden"}></div>
          </div>
          ${!editing && mailOn ? `<label class="switch-row"><input type="checkbox" name="email"><span><b>Also send it by email</b><span class="help">Goes out straight away to the people who see it, except anyone who has turned store emails off.</span></span></label>` : ""}
          ${editing && n.reads ? `<p class="help">${n.reads} ${n.reads === 1 ? "person has" : "people have"} already closed it and won't see it again.</p>` : ""}
          <div id="editor-msg" role="alert"></div>
        </div>
        <div class="editor-preview" aria-label="Preview">
          <span class="preview-label">${icon("eye", "icon-sm")}Preview</span>
          <div class="announce announce-preview" id="preview" inert></div>
        </div>
      </div>
      <div class="form-actions">
        <button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button>
        <button class="btn btn-primary" value="save" id="save">${editing ? "Save changes" : "Publish"}</button>
      </div></form>`;
    const form = dialog.querySelector("#form");
    const values = () => Object.fromEntries(new FormData(form));
    const preview = () => {
      const v = values();
      const a = apps.find((x) => x.slug === v.app);
      dialog.querySelector("#preview").innerHTML = announcementHTML({
        kind: v.kind, title: v.title || "Title", body: v.body, ctaLabel: v.ctaLabel, ctaUrl: v.ctaUrl,
        app: a ? { slug: a.slug, name: a.name, version: a.version, summary: a.summary, type: a.type, iconUrl: a.iconUrl } : null,
      });
      form.startsAt.hidden = v.startMode !== "later";
      form.endsAt.hidden = v.endMode !== "on";
      dialog.querySelector("#save").textContent = editing ? "Save changes" : v.startMode === "later" ? "Schedule" : "Publish";
    };
    form.addEventListener("input", preview);
    preview();
    form.addEventListener("submit", async (e) => {
      if (e.submitter?.value !== "save") return;
      e.preventDefault();
      const v = values();
      const body = {
        kind: v.kind, title: v.title.trim(), body: v.body, app: v.app || null, audience: v.audience,
        ctaLabel: v.ctaLabel.trim() || null, ctaUrl: v.ctaUrl.trim() || null,
        endsAt: v.endMode === "on" ? fromLocal(v.endsAt) : null,
      };
      if (v.startMode === "later") body.startsAt = fromLocal(v.startsAt);
      if (!editing && v.email) body.email = true;
      const msg = dialog.querySelector("#editor-msg");
      if (!body.title) return (msg.innerHTML = `<p class="field-error">${icon("triangle-alert")}<span>Give it a title.</span></p>`);
      if (v.startMode === "later" && !v.startsAt) return (msg.innerHTML = `<p class="field-error">${icon("triangle-alert")}<span>Choose when it starts.</span></p>`);
      if (v.endMode === "on" && !v.endsAt) return (msg.innerHTML = `<p class="field-error">${icon("triangle-alert")}<span>Choose when it ends.</span></p>`);
      try {
        let sent;
        if (editing) await api(`/api/v1/announcements/${n.id}`, { method: "PATCH", body });
        else sent = (await api("/api/v1/announcements", { method: "POST", body })).emailed;
        dialog.close();
        toast(editing ? "Announcement saved" : sent !== undefined ? `Announcement published and emailed to ${sent} ${sent === 1 ? "person" : "people"}` : v.startMode === "later" ? "Announcement scheduled" : "Announcement published");
        items = await load();
      } catch (err) {
        msg.innerHTML = `<p class="field-error">${icon("triangle-alert")}<span></span></p>`;
        msg.querySelector("span").textContent = err.detailText || err.message;
      }
    });
    dialog.showModal();
    form.title.focus();
  }

  view.addEventListener("click", async (e) => {
    if (e.target.closest('[data-action="new"]')) return open();
    const edit = e.target.closest("[data-edit]")?.dataset.edit;
    if (edit) return open(items.find((n) => n.id === edit));
    const mail = e.target.closest("[data-email]")?.dataset.email;
    if (mail) {
      const n = items.find((x) => x.id === mail);
      if (!confirm(`Email "${n.title}" to ${AUDIENCE[n.audience].toLowerCase()} now? It can only be sent once.`)) return;
      try {
        const r = await api(`/api/v1/announcements/${mail}/email`, { method: "POST" });
        toast(`Emailing ${r.recipients} ${r.recipients === 1 ? "person" : "people"}`);
        items = await load();
      } catch (err) { toast(err.message, "error"); }
    }
    const end = e.target.closest("[data-end]")?.dataset.end;
    if (end) {
      await api(`/api/v1/announcements/${end}`, { method: "PATCH", body: { endsAt: new Date().toISOString() } });
      toast("Announcement ended. It no longer pops up.");
      items = await load();
    }
    const del = e.target.closest("[data-delete]")?.dataset.delete;
    if (del && confirm("Delete this announcement? This can't be undone.")) {
      await api(`/api/v1/announcements/${del}`, { method: "DELETE" });
      toast("Announcement deleted");
      items = await load();
    }
  });

  // "Announce" on an app page opens the editor filled in for its latest release.
  const slug = new URLSearchParams(location.search).get("app");
  if (slug) {
    const a = await api(`/api/v1/apps/${encodeURIComponent(slug)}`).catch(() => null);
    history.replaceState(null, "", "/console/announcements");
    if (a) {
      const v = a.latest?.version;
      open({
        kind: "update",
        title: v ? `${a.name} ${v} is out` : `Introducing ${a.name}`,
        body: a.latest?.notes || a.summary || "",
        app: { slug: a.slug },
      });
    }
  }
}
