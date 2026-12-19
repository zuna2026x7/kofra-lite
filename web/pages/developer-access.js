import { api, date, esc, icon, toast, upload } from "/assets/ui.js";

/*
 * A member applies for developer access here; an admin decides on the Developer requests page.
 * The questions come from the store: admins choose them in Settings.
 */

export async function render(view, ctx) {
  ctx.setTitle("Developer access");
  ctx.setCrumbs([["Developer access"]]);
  await draw();

  async function draw() {
    const mine = await api("/api/v1/developer-requests/mine");
    const r = mine.request;
    let body;
    if (mine.role !== "member") {
      body = `<div class="alert alert-success">${icon("circle-check")}<div><b>You have developer access.</b>
        <p>You can publish apps and upload releases.</p><a class="btn btn-primary btn-sm" href="/publish" data-link>${icon("upload")}<span>Publish an app</span></a></div></div>`;
    } else if (r?.status === "pending") {
      body = `<div class="alert alert-info">${icon("clock")}<div><b>Your application is with the admins.</b>
        <p>Sent ${esc(date(r.createdAt))}. You'll get an email when it's decided, if the store has email set up. You'll see it here either way.</p>
        <button class="btn btn-secondary btn-sm" type="button" data-withdraw>Withdraw application</button></div></div>
        <section class="card panel answers-card"><div class="panel-head"><h2>What you sent</h2></div>${answersList(r)}</section>`;
    } else {
      body = `${r?.status === "rejected" ? `<div class="alert alert-warning">${icon("triangle-alert")}<div><b>Your last application wasn't approved.</b>
          <p>${esc(r.decisionNote || "No reason was given.")}</p><p class="text-muted">You can apply again.</p></div></div>` : ""}
        <form id="apply" class="card panel apply-form" novalidate>
          <div class="panel-head"><h2>Tell us about your app</h2><p>Fields marked optional can be left empty. An admin reads this before deciding.</p></div>
          ${mine.form.map((f) => fieldHtml(f, ctx.user, mine.maxFileBytes)).join("")}
          <div id="msg" role="alert"></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${icon("user-check")}<span>Apply for developer access</span></button></div>
        </form>`;
    }
    view.innerHTML = `
      <div class="narrow">
        <div class="page-head"><div><h1>Developer access</h1>
          <p>Everyone can browse, download and review apps. Publishing is for developers an admin has approved.</p></div></div>
        ${body}
      </div>`;
    view.querySelector("[data-withdraw]")?.addEventListener("click", async () => {
      await api("/api/v1/developer-requests/mine", { method: "DELETE" });
      toast("Application withdrawn");
      draw();
    });
    const form = view.querySelector("#apply");
    if (!form) return;
    form.addEventListener("change", (e) => {
      const input = e.target.closest('input[type="file"]');
      if (!input) return;
      const label = input.closest(".dropzone").querySelector("[data-file-name]");
      const f = input.files[0];
      label.textContent = f ? `${f.name} · ${(f.size / 1024 ** 2).toFixed(1)} MB` : "Choose a file or drop it here";
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = view.querySelector("#msg");
      msg.innerHTML = "";
      const answers = {};
      const files = [];
      const missing = [];
      for (const f of mine.form) {
        if (f.type === "multi") answers[f.id] = [...form.querySelectorAll(`[name="${f.id}"]:checked`)].map((c) => c.value);
        else if (f.type === "file") { const file = form.querySelector(`[name="${f.id}"]`).files[0]; if (file) files.push([f.id, file]); }
        else answers[f.id] = form.querySelector(`[name="${f.id}"]`).value.trim();
        const empty = f.type === "file" ? !files.some(([id]) => id === f.id) : !(Array.isArray(answers[f.id]) ? answers[f.id].length : answers[f.id]);
        if (f.required && empty) missing.push(f.label);
      }
      if (missing.length) return fail(`Answer "${missing[0]}"${missing.length > 1 ? ` and ${missing.length - 1} more` : ""}.`);
      if (String(answers.reason ?? "").length < 10) return fail("Tell us a little more about what it does (at least 10 characters).");
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        if (files.length) {
          const data = new FormData();
          data.append("answers", JSON.stringify(answers));
          for (const [id, file] of files) data.append(id, file, file.name);
          const label = btn.querySelector("span");
          await upload("/api/v1/developer-requests", data, (p) => { label.textContent = `Uploading ${Math.round(p * 100)}%`; });
        } else {
          await api("/api/v1/developer-requests", { method: "POST", body: { answers } });
        }
        toast("Application sent");
        draw();
      } catch (err) {
        btn.disabled = false;
        btn.querySelector("span").textContent = "Apply for developer access";
        fail([err.message, err.detailText].filter(Boolean).join(" "));
      }
      function fail(text) {
        msg.innerHTML = `<p class="field-error">${icon("triangle-alert")}<span></span></p>`;
        msg.querySelector("span").textContent = text;
      }
    });
  }
}

function fieldHtml(f, user, maxBytes) {
  const id = `q-${f.id}`;
  const opt = f.required ? "" : ` <span class="optional">(optional)</span>`;
  const help = f.help ? `<p class="help">${esc(f.help)}</p>` : "";
  const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : "";
  const req = f.required ? " required" : "";
  // The team they gave on their profile is a good first answer for the owning team.
  const value = f.id === "team" ? esc(user?.team ?? "") : "";
  switch (f.type) {
    case "textarea":
      return `<div class="field"><label class="label" for="${id}">${esc(f.label)}${opt}</label><textarea class="input textarea" id="${id}" name="${esc(f.id)}" rows="4" maxlength="2000"${ph}${req}></textarea>${help}</div>`;
    case "select":
      return `<div class="field"><label class="label" for="${id}">${esc(f.label)}${opt}</label><select class="select" id="${id}" name="${esc(f.id)}"${req}><option value="">Choose…</option>${f.options.map((o) => `<option>${esc(o)}</option>`).join("")}</select>${help}</div>`;
    case "multi":
      return `<fieldset class="field"><legend class="label">${esc(f.label)}${opt}</legend><div class="pill-group">${f.options.map((o) => `<label class="check-pill"><input type="checkbox" name="${esc(f.id)}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join("")}</div>${help}</fieldset>`;
    case "file":
      return `<div class="field"><span class="label">${esc(f.label)}${opt}</span>
        <label class="dropzone dropzone-sm">${icon("file-archive")}<b data-file-name>Choose a file or drop it here</b><span>.zip, .tar.gz or .7z, up to ${Math.round(maxBytes / 1024 ** 2)} MB</span>
          <input type="file" name="${esc(f.id)}" accept=".zip,.tar,.tgz,.gz,.bz2,.xz,.7z" aria-label="${esc(f.label)}"></label>${help}</div>`;
    default: {
      const type = f.type === "url" ? "url" : f.type === "email" ? "email" : "text";
      return `<div class="field"><label class="label" for="${id}">${esc(f.label)}${opt}</label><input class="input${f.type === "url" ? " mono" : ""}" id="${id}" name="${esc(f.id)}" type="${type}" maxlength="${f.type === "url" ? 500 : 200}" value="${value}"${ph}${req}>${help}</div>`;
    }
  }
}

/** An application's answers, in the order they were asked. Also used on the admins' review page. */
export function answersList(r) {
  const answers = r.answers?.length ? r.answers : [{ id: "reason", label: "What would you like to publish?", type: "textarea", value: r.reason }];
  return `<dl class="answers">${answers.map((a) => `<div class="answer${a.type === "textarea" ? " wide" : ""}"><dt>${esc(a.label)}</dt><dd>${answerValue(a)}</dd></div>`).join("")}</dl>`;
}

function answerValue(a) {
  if (Array.isArray(a.value)) return `<span class="chip-row">${a.value.map((v) => `<span class="badge">${esc(v)}</span>`).join("")}</span>`;
  if (a.type === "file" && a.value?.url) return `<a class="text-link" href="${esc(a.value.url)}" download>${icon("file-archive", "icon-sm")}<span>${esc(a.value.name)}</span></a> <span class="text-muted">${(a.value.size / 1024 ** 2).toFixed(1)} MB</span>`;
  if (a.type === "url") return `<a class="text-link mono" href="${esc(a.value)}" target="_blank" rel="noopener noreferrer">${esc(a.value)}</a>`;
  if (a.type === "email") return `<a class="text-link" href="mailto:${esc(a.value)}">${esc(a.value)}</a>`;
  return `<span class="pre-line">${esc(a.value)}</span>`;
}
