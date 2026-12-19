import { ApiError, api, crateMark, esc, icon, isWideLogo, storeLogoHTML, strip, themeToggleHTML } from "/assets/ui.js";

/* /forgot-password asks for a link by email. /reset-password#<token> sets a new password. */

const $ = (id) => document.getElementById(id);
const [store, methods] = await Promise.all([api("/api/v1/store"), api("/api/v1/auth/methods")]);
document.title = `Reset password · ${store.name}`;
if (store.logo) $("brand").innerHTML = storeLogoHTML(store.logo, store.name) + (isWideLogo(store.logo) ? "" : `<span>${esc(store.name)}</span>`);
else $("mark").innerHTML = crateMark;
document.body.insertAdjacentHTML("beforeend", themeToggleHTML("theme-corner"));

const form = $("form");
const say = (kind, text) => { $("msg")?.remove(); form.insertAdjacentHTML("afterbegin", `<div id="msg" role="alert" class="alert alert-${kind}">${icon(kind === "danger" ? "triangle-alert" : "circle-check")}<span>${esc(text)}</span></div>`); };
const token = location.hash.slice(1);
history.replaceState(null, "", location.pathname);

if (strip(location.pathname) === "/reset-password" && token) {
  $("lead").textContent = "Choose a new password. Use at least 12 characters.";
  form.innerHTML = `<div class="field"><label class="label" for="pw">New password</label><input class="input" id="pw" type="password" autocomplete="new-password" minlength="12" required autofocus></div>
    <div class="field"><label class="label" for="pw2">Repeat it</label><input class="input" id="pw2" type="password" autocomplete="new-password" required></div>
    <button class="btn btn-primary btn-lg auth-submit" type="submit">Save new password</button>`;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("pw").value !== $("pw2").value) return say("danger", "The two passwords don't match.");
    try {
      await api("/api/v1/auth/reset", { method: "POST", body: { token, password: $("pw").value } });
      form.innerHTML = "";
      $("lead").textContent = "";
      say("success", "Your password was changed. You can sign in now.");
      form.insertAdjacentHTML("beforeend", `<a class="btn btn-primary btn-lg auth-submit" href="/login">Sign in</a>`);
    } catch (err) { say("danger", err instanceof ApiError ? `${err.message} ${err.detailText}`.trim() : "Couldn't save the password. Try again."); }
  });
} else if (strip(location.pathname) === "/reset-password") {
  $("title").textContent = "This link isn't valid";
  $("lead").innerHTML = `Open the link from your email again, or <a href="/forgot-password">ask for a new one</a>.`;
} else if (!methods.passwordReset) {
  $("title").textContent = "Password reset isn't set up";
  $("lead").textContent = "Ask a store admin to reset your password.";
} else {
  $("lead").textContent = "Enter your email address and we'll send you a link to choose a new password.";
  form.innerHTML = `<div class="field"><label class="label" for="email">Email</label><input class="input" id="email" type="email" autocomplete="email" required autofocus></div>
    <button class="btn btn-primary btn-lg auth-submit" type="submit">Send reset link</button>`;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/v1/auth/forgot", { method: "POST", body: { email: $("email").value } });
      form.innerHTML = "";
      $("lead").textContent = "";
      say("success", r.message);
    } catch (err) { say("danger", err instanceof ApiError ? err.message : "Couldn't send the link. Try again."); }
  });
}
