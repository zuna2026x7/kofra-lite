import { api, esc, icon } from "/assets/ui.js";

/*
 * The profile fields. Username and email come from the account itself (the company directory,
 * single sign-on, or the store account) and can't be changed; people give their full name and
 * team. Shown once on someone's first sign-in (welcome.js) and kept on the Account page.
 */

const SOURCE = {
  ldap: "From your company directory account.",
  oidc: "From your company sign-in.",
  saml: "From your company sign-in.",
  local: "From the email you sign in with.",
};
const USERNAME_NOTE = { ldap: "Your directory account ID.", oidc: "Your company sign-in name.", saml: "Your company sign-in name.", local: "Made from your email." };
const EMAIL_NOTE = { ldap: "From your company directory.", oidc: "From your company sign-in.", saml: "From your company sign-in.", local: "The address you sign in with." };

/** The two details that come from the account, as a line: shown on the first sign-in screen. */
export function identityLine(p) {
  return `<div class="profile-identity">${icon("lock", "icon-sm")}
    <span>Signed in as <strong class="mono">@${esc(p.username ?? "")}</strong></span><span class="text-muted">${esc(p.email)}</span>
    <span class="help">${esc(SOURCE[p.authSource] ?? SOURCE.local)} These can't be changed.</span></div>`;
}

const locked = (id, label, value, note, mono = false) => `
      <div class="field"><label class="label" for="${id}">${label}</label>
        <div class="input-icon readonly">${icon("lock", "icon-sm")}<input class="input${mono ? " mono" : ""}" id="${id}" value="${esc(value ?? "")}" readonly aria-describedby="${id}-help"></div>
        <p class="help" id="${id}-help">${esc(note)}</p></div>`;

/** Full name and team. With `withIdentity`, the locked username and email come first (Account page). */
export function profileFields(p, { idPrefix = "pf", withIdentity = false } = {}) {
  const id = (n) => `${idPrefix}-${n}`;
  const src = p.authSource in SOURCE ? p.authSource : "local";
  return `${withIdentity ? `
    <div class="row2 align-top">${locked(id("username"), "Username", p.username ? `@${p.username}` : "", USERNAME_NOTE[src], true)}${locked(id("email"), "Email", p.email, EMAIL_NOTE[src])}</div>` : ""}
    <div class="row2 align-top">
      <div class="field"><label class="label" for="${id("name")}">Full name</label>
        <input class="input" id="${id("name")}" name="name" required maxlength="80" autocomplete="name" value="${esc(p.name ?? "")}"></div>
      <div class="field"><label class="label" for="${id("team")}">Team</label>
        <input class="input" id="${id("team")}" name="team" required maxlength="80" list="${id("teams")}" autocomplete="organization-title" placeholder="e.g. Firmware Tools" value="${esc(p.team ?? "")}">
        <datalist id="${id("teams")}">${(p.teams ?? []).map((t) => `<option value="${esc(t)}"></option>`).join("")}</datalist>
        <p class="help">Pick one from the list or type your own.</p></div>
    </div>`;
}

/** Saves the name and team. Calls onSaved with the saved profile. */
export function bindProfileForm(form, msg, onSaved) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.innerHTML = "";
    if (!form.reportValidity()) return;
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      const saved = await api("/api/v1/me/profile", { method: "PUT", body: { name: form.querySelector('[name="name"]').value.trim(), team: form.querySelector('[name="team"]').value.trim() } });
      await onSaved(saved);
    } catch (err) {
      msg.innerHTML = `<p class="field-error">${icon("triangle-alert")}<span></span></p>`;
      msg.querySelector("span").textContent = [err.message, err.detailText].filter(Boolean).join(" ");
    } finally {
      btn.disabled = false;
    }
  });
}
