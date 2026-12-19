import { api, esc, icon } from "/assets/ui.js";
import { bindProfileForm, identityLine, profileFields } from "/assets/pages/profile-form.js";

/* The first time someone signs in: confirm who they are before using the store. */

export async function render(view, ctx, done) {
  ctx.setTitle("Welcome");
  ctx.setCrumbs([["Welcome"]]);
  const p = await api("/api/v1/me/profile");
  const first = (p.name || "").split(" ")[0];
  view.innerHTML = `
    <div class="welcome-profile">
      <div class="welcome-profile-head">
        <span class="welcome-profile-badge">${icon("user-check")}</span>
        <h1>${first ? `Welcome, ${esc(first)}` : `Welcome to ${esc(ctx.store.name)}`}</h1>
        <p>Before you start, tell us your name and team. Admins and publishers see them when you request access to an app or apply to publish.</p>
      </div>
      <form class="card panel" id="profile" novalidate>
        ${identityLine(p)}
        ${profileFields(p, { idPrefix: "w" })}
        <div id="profile-msg" role="alert"></div>
        <div class="form-actions"><span class="help">You can change these later on your Account page.</span>
          <button class="btn btn-primary" type="submit">${icon("arrow-right")}<span>Continue to ${esc(ctx.store.name)}</span></button></div>
      </form>
    </div>`;
  const form = view.querySelector("#profile");
  bindProfileForm(form, view.querySelector("#profile-msg"), async (saved) => {
    Object.assign(ctx.user, { name: saved.name, username: saved.username, team: saved.team, profileComplete: true });
    await done();
  });
}
