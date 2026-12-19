import { api, crateMark, desktop, esc, icon, storeOrigin, toast } from "/assets/ui.js";

export async function render(view, ctx) {
  ctx.setTitle("Kofra Desktop");
  ctx.setCrumbs([["Kofra Desktop"]]);
  const DOCS = "https://vineetjk.github.io/kofra/download";
  const info = desktop ? await desktop.info() : null;
  let offer = { url: undefined, downloads: null };
  if (!desktop) { try { offer = await api("/api/v1/store/desktop"); } catch { /* the buttons fall back to the docs */ } }
  const file = (kind) => offer.downloads?.files.find((f) => f.kind === kind)?.url;
  const mirror = offer.url;
  const btn = (kind, cls, ic, label) => {
    const href = mirror ?? file(kind) ?? DOCS;
    const direct = !mirror && file(kind);
    return `<a class="btn ${cls} btn-lg" href="${esc(href)}" ${direct ? "download" : 'target="_blank" rel="noopener"'}>${icon(ic)}<span>${label}</span></a>`;
  };
  view.innerHTML = `
    <div class="desktop-hero">
      <div class="desktop-hero-mark">${crateMark}</div>
      <div>
        <h1>Kofra Desktop</h1>
        <p>The ${esc(ctx.store.name)} store as an app on your computer. Install apps in one click, keep them up to date, and see what's installed — without hunting for the right file.</p>
        ${desktop ? `<p class="alert alert-success" style="display:inline-flex">${icon("circle-check")}<span>You're using Kofra Desktop ${esc(info?.version ?? "")}.</span></p>` : `
        <div class="desktop-downloads">
          ${btn("windows", "btn-primary", "monitor", "Windows")}
          ${btn("deb", "btn-secondary", "terminal", "Ubuntu / Debian (.deb)")}
          ${btn("appimage", "btn-secondary", "terminal", "Linux (AppImage)")}
          ${btn("mac", "btn-secondary", "laptop", "macOS")}
        </div>
        <p class="help">${offer.downloads ? `Version ${esc(offer.downloads.version)}. ` : ""}Need Windows on ARM, or an older version? See the <a class="text-link" href="${DOCS}" target="_blank" rel="noopener">download page</a>.</p>`}
      </div>
    </div>
    <div class="feature-grid">
      ${[
        ["download", "One-click installs", "Downloads the right build for your machine, checks its SHA-256, and runs the installer for you."],
        ["refresh-cw", "Updates", "Checks for new versions of the apps you installed and lets you update them together."],
        ["shield-check", "Verified files", "Every file is checked against the store's checksum before it runs. Tampered files are refused."],
        ["package", "What's installed", "See every app you installed from the store, with its version, in one place."],
      ].map(([ic, t, d]) => `<div class="card feature-tile"><span class="feature-ico">${icon(ic)}</span><b>${t}</b><p>${d}</p></div>`).join("")}
    </div>
    <section class="card panel" style="margin-top:var(--s-8)">
      <div class="panel-head"><h2>Connect it to this store</h2><p>When Kofra Desktop asks for your store's address, use:</p></div>
      <div class="key-row"><code>${esc(storeOrigin)}</code><button class="btn btn-secondary btn-sm" type="button" data-copy>${icon("copy")}<span>Copy</span></button></div>
      <p class="help">Then sign in with the same account you use here${ctx.store.requireSignIn ? "" : " (or browse without signing in)"}.</p>
    </section>`;
  view.querySelector("[data-copy]").addEventListener("click", () => navigator.clipboard.writeText(storeOrigin).then(() => toast("Address copied")));
}
