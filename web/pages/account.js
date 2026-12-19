import { api, date, esc, icon, initials, timeAgo, toast, url } from "/assets/ui.js";
import { bindProfileForm, profileFields } from "/assets/pages/profile-form.js";

const ROLE_TEXT = {
  admin: "You can manage the store, people and every app.",
  publisher: "You can publish apps and upload new versions.",
  member: "You can browse, download, rate and review apps.",
};

export async function render(view, ctx) {
  ctx.setTitle("Account");
  ctx.setCrumbs([["Account"]]);
  const u = ctx.user;
  const canTokens = true;
  const publisher = u.role !== "member";
  const tokens = (await api("/api/v1/tokens")).items;
  const [email, profile] = await Promise.all([api("/api/v1/me/email"), api("/api/v1/me/profile")]);
  view.innerHTML = `
    <div class="narrow">
      <div class="page-head"><div><h1>Account</h1></div></div>
      <section class="card panel">
        <div class="profile"><span class="avatar avatar-lg">${esc(initials(u.name || u.email))}</span>
          <div><b data-profile-name>${esc(u.name || u.email)}</b><span class="profile-meta" data-profile-meta>${profileMeta(profile)}</span><span class="badge">${esc(u.role[0].toUpperCase() + u.role.slice(1))}</span></div>
          <button class="btn btn-secondary" type="button" data-action="logout">${icon("log-out")}<span>Sign out</span></button></div>
        <p class="help" style="margin-top:var(--s-4)">${ROLE_TEXT[u.role]} ${u.authSource === "ldap" ? "You sign in with your company directory account." : u.authSource === "oidc" || u.authSource === "saml" ? "You sign in with your company's single sign-on." : ""}</p>
      </section>
      <form class="card panel" id="profile-form" style="margin-top:var(--s-6)" novalidate>
        <div class="panel-head"><h2>Your details</h2><p>Admins and publishers see these when you request access or apply to publish.</p></div>
        ${profileFields(profile, { idPrefix: "acct", withIdentity: true })}
        <div id="profile-msg" role="alert"></div>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">Save details</button></div>
      </form>
      ${u.role === "member" ? `<section class="card panel" style="margin-top:var(--s-6)">
        <div class="panel-head"><h2>Developer access</h2><p>Want to publish apps here? Apply, and an admin will review it.</p></div>
        <a class="btn btn-secondary" href="/developer-access" data-link>${icon("user-check")}<span>Apply for developer access</span></a>
      </section>` : ""}
      ${u.authSource === "local" ? `<section class="card panel" style="margin-top:var(--s-6)">
        <div class="panel-head"><h2>Password</h2><p>Changing it signs you out on your other devices.</p></div>
        <form id="pw-form" class="stack-form" novalidate>
          <div class="field"><label class="label" for="pw-cur">Current password</label><input class="input" id="pw-cur" type="password" autocomplete="current-password" required></div>
          <div class="field"><label class="label" for="pw-new">New password</label><input class="input" id="pw-new" type="password" autocomplete="new-password" minlength="12" required><p class="help">At least 12 characters.</p></div>
          <div id="pw-msg" role="alert"></div>
          <div class="form-actions"><button class="btn btn-secondary" type="submit">Change password</button></div>
        </form>
      </section>` : ""}
      ${email.available ? `<section class="card panel" style="margin-top:var(--s-6)">
        <div class="panel-head"><h2>Email</h2></div>
        <label class="switch-row"><input type="checkbox" id="email-updates" ${email.updates ? "checked" : ""}><span><b>Email me store updates</b><span class="help">News and new versions the store's admins choose to send. Messages about your own requests, like developer access, are always sent.</span></span></label>
      </section>` : ""}
      ${canTokens ? `<section class="card panel" style="margin-top:var(--s-6)">
        <div class="panel-head"><h2>API tokens</h2><p>${publisher ? "Let CI pipelines and scripts publish as you, or let pip and apt install from the store." : "Let pip and apt install what you can see in the store."} Treat tokens like passwords.</p></div>
        <form class="token-form" id="token-form">
          <input class="input" name="name" required maxlength="80" placeholder="What it's for, e.g. GitHub Actions" aria-label="Token name">
          ${publisher ? `<select class="select" name="scope" aria-label="What it can do"><option value="publish">Publish and read</option><option value="read">Read only (pip, apt)</option>${u.role === "admin" ? `<option value="sandbox">Sandbox: report what files contact</option>` : ""}</select>` : ""}
          <select class="select" name="days" aria-label="Expires"><option value="30">30 days</option><option value="90" selected>90 days</option><option value="365">1 year</option></select>
          <button class="btn btn-primary" type="submit">Create token</button>
        </form>
        <div id="new-token"></div>
        <ul class="token-list" id="tokens">${tokens.map(tokenRow).join("") || `<li class="token-empty">No tokens yet.</li>`}</ul>
      </section>` : ""}
    </div>`;

  bindProfileForm(view.querySelector("#profile-form"), view.querySelector("#profile-msg"), async (saved) => {
    Object.assign(u, { name: saved.name, username: saved.username, team: saved.team });
    view.querySelector("[data-profile-name]").textContent = saved.name;
    view.querySelector("[data-profile-meta]").innerHTML = profileMeta({ ...profile, ...saved });
    toast("Details saved");
  });

  view.querySelector("#pw-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = view.querySelector("#pw-msg");
    try {
      await api("/api/v1/me/password", { method: "POST", body: { current: view.querySelector("#pw-cur").value, next: view.querySelector("#pw-new").value } });
      e.target.reset();
      msg.innerHTML = "";
      toast("Password changed");
    } catch (err) {
      msg.innerHTML = `<p class="check-line bad">${icon("triangle-alert")}<span></span></p>`;
      msg.querySelector("span").textContent = err.message ? `${err.message} ${err.detailText ?? ""}`.trim() : "Couldn't change the password";
    }
  });

  view.addEventListener("click", async (e) => {
    if (e.target.closest('[data-action="logout"]')) {
      await api("/api/v1/auth/logout", { method: "POST" });
      location.href = url("/login");
    }
    const revoke = e.target.closest("[data-revoke]")?.dataset.revoke;
    if (revoke && confirm("Revoke this token? Anything using it will stop working.")) {
      await api(`/api/v1/tokens/${revoke}`, { method: "DELETE" });
      e.target.closest("li").remove();
      toast("Token revoked");
    }
    const copy = e.target.closest("[data-copy]");
    if (copy) {
      await navigator.clipboard.writeText(copy.dataset.copy).then(() => toast("Copied"), () => toast("Copy it manually", "error"));
    }
  });
  view.querySelector("#email-updates")?.addEventListener("change", async (e) => {
    try { await api("/api/v1/me/email", { method: "PUT", body: { updates: e.target.checked } }); toast(e.target.checked ? "You'll get store updates by email" : "Store emails turned off"); } catch (err) { e.target.checked = !e.target.checked; toast(err.message, "error"); }
  });
  view.querySelector("#token-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const r = await api("/api/v1/tokens", { method: "POST", body: { name: f.name.value.trim(), expiresInDays: Number(f.days.value), scopes: [f.scope?.value ?? "read"] } });
    view.querySelector("#new-token").innerHTML = `<div class="alert alert-success new-token">${icon("key-round")}<div><b>Copy this token now. It won't be shown again.</b>
      <div class="token-value"><code>${esc(r.token)}</code><button class="btn btn-secondary btn-sm" type="button" data-copy="${esc(r.token)}">${icon("copy")}<span>Copy</span></button></div></div></div>`;
    f.reset();
    const list = (await api("/api/v1/tokens")).items;
    view.querySelector("#tokens").innerHTML = list.map(tokenRow).join("");
  });
}

const tokenRow = (t) => `<li>${icon("key-round")}<div><b>${esc(t.name)}</b><span class="text-muted"><code>${esc(t.prefix)}…</code> · expires ${esc(date(t.expiresAt))} · ${t.lastUsedAt ? `used ${esc(timeAgo(t.lastUsedAt))}` : "never used"}</span></div>
  <button class="btn btn-ghost btn-sm" type="button" data-revoke="${t.id}">Revoke</button></li>`;

const profileMeta = (p) => [p.username ? `@${esc(p.username)}` : "", esc(p.email), p.team ? esc(p.team) : ""].filter(Boolean).map((x) => `<span>${x}</span>`).join("");
