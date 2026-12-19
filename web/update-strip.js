import { api, esc, icon } from "/assets/ui.js";

/*
 * One strip across the top for store admins when a newer Kofra release exists. "Update now"
 * asks the server to download and install it; the page then follows the progress, rides out the
 * restart, and reloads on the new version. Nothing is shown to anyone else, or when up to date.
 */

const POLL_MS = 2000;
const STAGE = { queued: "Queued", downloading: "Downloading", verifying: "Verifying", "backing-up": "Backing up", installing: "Installing", configuring: "Configuring", restarting: "Restarting", recovering: "Recovering" };
const SLOW_START_MS = 60_000;

export async function mountUpdateStrip(host) {
  let pending = null; // the version we asked for in this tab
  let askedAt = 0;
  let timer = 0;

  const render = (html, tone = "") => {
    host.hidden = !html;
    host.className = `update-strip ${tone}`.trim();
    host.innerHTML = html;
  };

  async function refresh() {
    clearTimeout(timer);
    let info;
    try {
      info = await api("/api/v1/admin/update");
    } catch {
      // The store is restarting while it installs; keep waiting.
      if (pending) render(working("Restarting the store…"), "is-busy");
      if (pending) timer = setTimeout(refresh, POLL_MS);
      return;
    }
    if (!info.available) {
      if (pending) return location.reload(); // now running the version we asked for
      return render("");
    }
    const v = info.latest.version;
    const s = info.status;
    const active = s && ["queued", "downloading", "verifying", "backing-up", "installing", "configuring", "restarting", "recovering"].includes(s.state);
    if (active) {
      pending = v;
      const slow = s.state === "queued" && Date.now() - askedAt > SLOW_START_MS && askedAt;
      const text = slow ? "Still waiting for the updater to start. On Linux, check that kofra-updater.path is active." : s.message || "Updating…";
      render(working(`${STAGE[s.state] ? `${STAGE[s.state]}: ` : ""}${text}`, s.state === "downloading" ? s.progress : undefined, v), "is-busy");
      timer = setTimeout(refresh, POLL_MS);
      return;
    }
    pending = null;
    if (s?.state === "failed") {
      return render(`
        ${icon("triangle-alert")}
        <div class="update-text"><b>The update to ${esc(v)} didn't finish.</b> <span>${esc(s.message || "Your data was not changed.")}</span>
          ${s.log?.length ? `<details class="update-log"><summary>Installer output</summary><pre>${esc(s.log.join("\n"))}</pre></details>` : ""}</div>
        <div class="update-actions">${link(info)}${info.canApply ? `<button class="btn btn-sm btn-primary" data-update="${esc(v)}" type="button">Try again</button>` : ""}</div>`, "is-warning");
    }
    render(`
      ${icon("refresh-cw")}
      <p class="update-text"><b>Kofra ${esc(v)} is available.</b>
        <span>${info.canApply ? `You're on ${esc(info.current)}. Updating keeps all your data and restarts the store for about a minute.` : esc(info.reason || "")}</span></p>
      <div class="update-actions">${link(info)}${info.canApply ? `<button class="btn btn-sm btn-primary" data-update="${esc(v)}" type="button">Update now</button>` : ""}</div>`);
  }

  host.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-update]");
    if (!b) return;
    b.disabled = true;
    try {
      await api("/api/v1/admin/update", { method: "POST", body: { version: b.dataset.update } });
      pending = b.dataset.update;
      askedAt = Date.now();
    } catch (err) {
      b.disabled = false;
      host.querySelector(".update-text span")?.replaceChildren(err.message || "The update couldn't be started.");
      return;
    }
    refresh();
  });

  // Admin tabs stay open for days; look again now and then.
  setInterval(() => !pending && document.visibilityState === "visible" && refresh(), 30 * 60_000);
  await refresh();
}

const link = (info) => `<a class="btn btn-sm btn-ghost" href="https://vineetjk.github.io/kofra/download" target="_blank" rel="noopener noreferrer">What's new${icon("external-link")}</a>`;

function working(text, progress, version) {
  const pct = typeof progress === "number" ? Math.round(progress * 100) : null;
  return `
    <span class="update-spinner" aria-hidden="true"></span>
    <p class="update-text" role="status"><b>${version ? `Updating to Kofra ${esc(version)}` : "Updating Kofra"}</b> <span>${esc(text)}${pct !== null ? ` ${pct}%` : ""}</span></p>
    ${pct !== null ? `<div class="update-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>` : ""}`;
}
