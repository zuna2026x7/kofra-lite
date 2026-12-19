import { api, ApiError, esc, icon, url } from "/assets/ui.js";

/*
 * Approving an app's sign-in. The VS Code extension (or another app) shows a code and opens this page; the
 * person signs in here the usual way, single sign-on included, checks the code matches and approves. The app
 * then receives a read-only token for this person.
 */

export async function render(view, ctx) {
  ctx.setTitle("Connect an app");
  ctx.setCrumbs([["Connect an app"]]);
  if (!ctx.user) {
    location.replace(`${url("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
    return new Promise(() => {});
  }
  const given = new URLSearchParams(location.search).get("code") ?? "";
  if (given) await show(given); else ask();

  function frame(body) {
    view.innerHTML = `
      <div class="narrow">
        <div class="page-head"><div><h1>Connect an app</h1>
          <p>Lets an app such as the Kofra extension for VS Code use ${esc(ctx.store.name)} as you, without an API token to copy.</p></div></div>
        ${body}
      </div>`;
  }

  function ask(error = "") {
    frame(`
      <form id="code-form" class="card panel" novalidate>
        <div class="field"><label class="label" for="code">Code shown in the app</label>
          <input class="input connect-code" id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="ABCD-EFGH" required></div>
        <div id="msg" role="alert">${error ? `<p class="alert alert-danger">${icon("triangle-alert")}<span>${esc(error)}</span></p>` : ""}</div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Continue</button></div>
      </form>`);
    const form = view.querySelector("#code-form");
    form.code.focus();
    form.addEventListener("submit", (e) => { e.preventDefault(); if (form.code.value.trim()) show(form.code.value.trim()); });
  }

  async function show(code) {
    let info;
    try {
      info = await api(`/api/v1/auth/device/${encodeURIComponent(code)}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return ask(err.message);
      throw err;
    }
    frame(`
      <section class="card panel connect-card">
        <div class="connect-ask">${icon("key-round")}<div>
          <h2>Sign <b>${esc(info.client)}</b> in as ${esc(ctx.user.name || ctx.user.email)}?</h2>
          <p class="text-muted">Check that the app shows this code:</p></div></div>
        <p class="connect-code-shown">${esc(info.userCode)}</p>
        <p class="help">The app will be able to see and download what you can in this store. It can't publish, change or delete anything.
          You can sign it out any time under Account → API tokens.</p>
        <p class="alert alert-warning">${icon("triangle-alert")}<span>Only approve if you started this yourself, just now. Never approve a code someone sent you.</span></p>
        <div id="msg" role="alert"></div>
        <div class="form-actions">
          <button class="btn btn-primary" type="button" data-approve>${icon("circle-check")}<span>Approve</span></button>
          <button class="btn btn-secondary" type="button" data-deny>Deny</button>
        </div>
      </section>`);
    const decide = async (approve) => {
      for (const b of view.querySelectorAll("button")) b.disabled = true;
      try {
        await api("/api/v1/auth/device/approve", { method: "POST", body: { userCode: info.userCode, approve } });
      } catch (err) {
        view.querySelector("#msg").innerHTML = `<p class="alert alert-danger">${icon("triangle-alert")}<span>${esc(err.message)}</span></p>`;
        return;
      }
      history.replaceState(null, "", url("/connect"));
      frame(approve
        ? `<div class="alert alert-success">${icon("circle-check")}<div><b>${esc(info.client)} is signed in.</b><p>You can close this tab and go back to the app.</p></div></div>`
        : `<div class="alert alert-info">${icon("circle-x")}<div><b>Sign-in denied.</b><p>The app wasn't given access. You can close this tab.</p></div></div>`);
    };
    view.querySelector("[data-approve]").addEventListener("click", () => decide(true));
    view.querySelector("[data-deny]").addEventListener("click", () => decide(false));
  }
}
