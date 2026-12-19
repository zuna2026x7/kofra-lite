import { ApiError, api, crateMark, esc, icon, isWideLogo, storeLogoHTML, themeToggleHTML, url } from "/assets/ui.js";

const $ = (id) => document.getElementById(id);
const status = await api("/api/v1/setup/status");
if (status.setupRequired) location.replace(url("/setup"));

const next = (() => {
  const n = new URLSearchParams(location.search).get("next") ?? "/";
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
})();

if ((await api("/api/v1/auth/session")).user) location.replace(url(next));

const [store, methods] = await Promise.all([api("/api/v1/store"), api("/api/v1/auth/methods")]);
document.title = `Sign in · ${store.name}`;
if (store.logo) { const l = document.createElement("link"); l.rel = "icon"; l.href = store.logo.url; document.head.append(l); }
$("store-name").textContent = store.name;
if (store.logo) {
  // Same rule as the sidebar: a wide logo stands in for the name.
  $("brand").innerHTML = storeLogoHTML(store.logo, store.name) + (isWideLogo(store.logo) ? "" : `<span>${esc(store.name)}</span>`);
  $("brand").classList.add("has-logo");
} else $("mark").innerHTML = crateMark;
$("lead").textContent = `Sign in to ${store.name} to browse and install apps.`;
// With a directory connected, signing in with it is the main path; a local account stays available for admins.
const dir = methods.ldap?.label;
let mode = dir ? "directory" : "local";
function setMode(m) {
  mode = m;
  if (!dir) return;
  const d = m === "directory";
  $("title").textContent = d ? `Sign in with ${dir}` : "Sign in";
  $("lead").textContent = d ? `Use your ${dir} username and password.` : `Sign in to ${store.name} with a local account.`;
  $("user-label").textContent = d ? `${dir} username` : "Email";
  $("username").placeholder = d ? "username or name@company.com" : "name@company.com";
  $("submit").innerHTML = d ? `${icon("shield-check")}<span>Sign in with ${esc(dir)}</span>` : "Sign in";
  $("switch").textContent = d ? "Use a local account instead" : `Sign in with ${dir} instead`;
  if (d) $("foot").textContent = `Use the same sign-in as your ${dir}.`;
  else if (methods.passwordReset) $("foot").innerHTML = `<a class="link-btn" href="/forgot-password">Forgot your password?</a>`;
  else $("foot").textContent = "Local accounts are managed by a store admin.";
}
if (methods.passwordReset && !dir) $("foot").innerHTML = `<a class="link-btn" href="/forgot-password">Forgot your password?</a>`;
if (dir) { $("switch").hidden = false; $("switch").addEventListener("click", () => setMode(mode === "directory" ? "local" : "directory")); setMode("directory"); }

// Single sign-on: the provider's button leads. With only SSO and local accounts, the password form sits behind a link.
const SSO_ERRORS = { expired: "That sign-in took too long. Try again.", denied: "Sign-in was cancelled.", failed: "Couldn't sign you in. Try again, or ask an admin.", unreachable: "The sign-in provider can't be reached right now.", unverified: "Your email address isn't verified with the provider.", domain: "That email domain isn't allowed to sign in here.", disabled: "This account is disabled. Ask a store admin.", noemail: "The sign-in provider didn't send an email address. Ask an admin to check its settings." };
const ssoError = new URLSearchParams(location.search).get("sso_error");
const ssoErrorHTML = ssoError ? `<div class="alert alert-danger" role="alert" style="margin-bottom:var(--s-4)">${icon("triangle-alert")}<span>${esc(SSO_ERRORS[ssoError] ?? SSO_ERRORS.failed)}</span></div>` : "";
// OpenID Connect and SAML can both be set up; each gets its own button, the first one leading.
const providers = [["oidc", methods.oidc], ["saml", methods.saml]].filter(([, m]) => m);
if (providers.length) {
  const label = providers.length === 1 ? providers[0][1].label : "single sign-on";
  $("sso").hidden = false;
  $("sso").innerHTML = ssoErrorHTML + providers.map(([kind, m], i) =>
    `<a class="btn ${i === 0 ? "btn-primary" : "btn-secondary"} btn-lg auth-submit sso-btn" href="/api/v1/auth/${kind}/start?next=${encodeURIComponent(next)}">${icon("shield-check")}<span>Sign in with ${esc(m.label)}</span></a>`).join("");
  $("title").textContent = "Sign in";
  $("lead").textContent = `Sign in to ${store.name}.`;
  if (dir) {
    $("sso").insertAdjacentHTML("beforeend", `<p class="or-line"><span>or</span></p>`);
  } else {
    $("form").hidden = true;
    $("switch").hidden = false;
    $("switch").textContent = "Use a local account instead";
    $("switch").addEventListener("click", () => { $("form").hidden = !$("form").hidden; $("switch").textContent = $("form").hidden ? "Use a local account instead" : `Sign in with ${label} instead`; });
  }
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const msg = $("msg");
  msg.innerHTML = "";
  if (!form.username.value.trim() || !form.password.value) {
    msg.innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span>Enter your username and password.</span></div>`;
    return;
  }
  $("submit").disabled = true;
  const label = $("submit").innerHTML;
  $("submit").textContent = "Signing in…";
  try {
    await api("/api/v1/auth/login", { method: "POST", body: { username: form.username.value.trim(), password: form.password.value } });
    location.replace(url(next));
  } catch (err) {
    msg.innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span>${esc(err instanceof ApiError ? err.message : "Couldn't sign in. Try again.")}</span></div>`;
    form.password.value = "";
    form.password.focus();
    $("submit").disabled = false;
    $("submit").innerHTML = label;
  }
});
document.body.insertAdjacentHTML("beforeend", themeToggleHTML("theme-corner"));
