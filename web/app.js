import { showAnnouncements } from "/assets/announce.js";
import { mountUpdateStrip } from "/assets/update-strip.js";
import { ApiError, api, can, canOpenConsole, categoriesOf, consoleLinks, desktop, emptyState, esc, icon, inConsole, isCurrentPath, mayOpen, sidebarHTML, strip, toast, topbarHTML, url } from "/assets/ui.js";

/*
 * The signed-in shell: loads the store and the user, renders the sidebar and routes between
 * page modules in /assets/pages/. Each page exports render(view, ctx, params).
 */

const ROUTES = [
  [/^\/$/, "home", "member"],
  [/^\/browse$/, "browse", "member"],
  [/^\/top$/, "top", "member"],
  [/^\/new$/, "new", "member"],
  [/^\/updates$/, "updates", "member"],
  [/^\/category\/([a-z0-9-]+)$/, "browse", "member"],
  [/^\/downloads$/, "downloads", "signed-in"],
  [/^\/desktop$/, "desktop", "member"],
  [/^\/installed$/, "installed", "member"],
  [/^\/insights\/([a-z0-9-]+)$/, "insights", "publisher|insights.view"],
  [/^\/apps\/([a-z0-9-]+)$/, "app", "member"],
  [/^\/my-apps$/, "my-apps", "publisher"],
  [/^\/publish$/, "publish", "publisher"],
  [/^\/manage\/([a-z0-9-]+)$/, "manage", "publisher|apps.manage"],
  [/^\/access-requests$/, "admin-access-requests", "publisher|access.review"],
  [/^\/developer-access$/, "developer-access", "member"],
  [/^\/guides\/vscode$/, "guide-vscode", "member"],
  [/^\/guides\/chrome$/, "guide-chrome", "member"],
  [/^\/account$/, "account", "member"],
  [/^\/connect$/, "connect", "member"],
  // The console: its own sidebar and pages. The server only sends these pages to people who may open them.
  [/^\/console$/, "admin-overview", "admin"],
  [/^\/console\/review$/, "admin-review", "approver"],
  [/^\/console\/apps$/, "console-apps", "console"],
  [/^\/console\/people$/, "admin-users", "perm:people.manage"],
  [/^\/console\/roles$/, "admin-roles", "admin"],
  [/^\/console\/flows$/, "admin-flows", "admin"],
  [/^\/console\/developers$/, "admin-developers", "perm:developers.review"],
  [/^\/console\/teams$/, "admin-teams", "perm:teams.manage"],
  [/^\/console\/access-requests$/, "admin-access-requests", "perm:access.review"],
  [/^\/console\/code-scanning$/, "admin-scanning", "admin"],
  [/^\/console\/settings$/, "admin-settings", "admin"],
  [/^\/console\/server$/, "admin-server", "admin"],
  [/^\/console\/announcements$/, "admin-announcements", "perm:announcements.manage"],
  [/^\/console\/audit$/, "admin-audit", "perm:audit.view"],
];
const $ = (id) => document.getElementById(id);

const status = await api("/api/v1/setup/status");
if (status.setupRequired) {
  location.replace(url("/setup"));
  await new Promise(() => {});
}

const store = await api("/api/v1/store");
const { user } = await api("/api/v1/auth/session");
if (!user && store.requireSignIn) {
  location.replace(`${url("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
  await new Promise(() => {});
}

// Branding: the store's own logo as the tab icon, and the footer credit if the admin hasn't turned it off.
if (store.logo) {
  let link = document.querySelector('link[rel="icon"]');
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.append(link); }
  link.href = store.logo.url;
}
if (store.poweredByFooter === false) document.getElementById("site-foot")?.remove();

const counts = {};
// The catalogue, loaded once: the sidebar's categories and the browse pages share it.
let catalogue = null;
let categories = null;
const ctx = {
  store,
  user,
  navigate,
  setTitle(t) { document.title = t ? `${t} · ${store.name}` : store.name; },
  setCrumbs(crumbs, opts) {
    const path = strip(location.pathname);
    if (inConsole(path)) {
      const list = Array.isArray(crumbs) ? crumbs : [[crumbs]];
      if (path !== "/console" || list.length > 1) crumbs = [["Console", "/console"], ...list.filter(([l]) => l !== "Admin")];
      $("topbar").innerHTML = topbarHTML(crumbs, { showPublish: false, showSearch: false, ...opts });
      return;
    }
    $("topbar").innerHTML = topbarHTML(crumbs, { showPublish: user && user.role !== "member", ...opts });
  },
  catalogue() {
    catalogue ??= api("/api/v1/apps").catch((e) => { catalogue = null; throw e; });
    return catalogue;
  },
  async refreshCounts() {
    if (!user) return;
    // Each count only for the people who act on it.
    const jobs = [];
    if (user.role !== "member" || can(user, "access.review")) jobs.push(api("/api/v1/access-requests").then((r) => { counts.access = r.pending || null; }));
    if (user.role === "admin" || user.approver) jobs.push(api("/api/v1/approvals/summary").then((r) => { counts.review = r.waiting || null; }));
    if (can(user, "developers.review")) jobs.push(api("/api/v1/developer-requests").then((r) => { counts.developers = r.pending || null; }));
    if (!jobs.length) return;
    await Promise.allSettled(jobs);
    renderSidebar();
  },
};

let mode = null;
function renderSidebar() {
  const path = strip(location.pathname);
  mode = inConsole(path) ? "console" : "store";
  $("shell").dataset.mode = mode;
  $("sidebar").innerHTML = sidebarHTML({ storeName: store.name, logo: store.logo, path, user, counts, categories });
}
// Categories come from the apps in the store, so they appear once the catalogue has loaded.
if (!store.requireSignIn || user) ctx.catalogue().then((d) => { categories = categoriesOf(d.items); if (mode === "store") renderSidebar(); }).catch(() => { categories = []; if (mode === "store") renderSidebar(); });

/** Moving between pages only moves the highlight; the sidebar isn't rebuilt, so it doesn't flicker or lose its scroll position. */
function markSidebar() {
  const nav = $("sidebar");
  // Moving between the store and the console swaps the whole sidebar.
  if (!nav.querySelector("a[data-link]") || mode !== (inConsole(strip(location.pathname)) ? "console" : "store")) return renderSidebar();
  nav.querySelector("details.user-menu")?.removeAttribute("open");
  for (const a of nav.querySelectorAll("a[data-link]")) {
    const href = new URL(a.href).pathname;
    if (a.closest(".store-switch, .menu")) continue;
    if (isCurrentPath(strip(href), strip(location.pathname))) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
}

// While the next page loads, the current one stays on screen (dimmed, with a thin progress bar if it takes a moment)
// instead of the content area going blank, so moving around doesn't feel like a reload.
let busyTimer;
const busy = (on) => {
  const view = $("view");
  clearTimeout(busyTimer);
  if (on) busyTimer = setTimeout(() => document.body.setAttribute("data-loading", ""), 120);
  else document.body.removeAttribute("data-loading");
  view.toggleAttribute("aria-busy", on);
};

let current = 0;
async function route() {
  const ticket = ++current;
  const path = strip(location.pathname);
  $("shell").removeAttribute("data-nav-open");
  busy(false);
  markSidebar();
  const hit = ROUTES.map(([re, mod, role]) => [path.match(re), mod, role]).find(([m]) => m);
  const view = $("view");
  if (!hit) return notFound(view);
  const [match, mod, role] = hit;
  // Reviewers and people with one responsibility land on their first console page.
  if (path === "/console" && user && user.role !== "admin" && canOpenConsole(user)) return navigate(consoleLinks(user)[0][0], { replace: true });
  // The first sign-in asks for name, username and team before anything else.
  if (user && !user.profileComplete) {
    busy(true);
    const welcome = await import("/assets/pages/welcome.js");
    if (ticket !== current) return;
    await welcome.render(view, ctx, async () => { renderSidebar(); await route(); });
    busy(false);
    return;
  }
  if (!mayOpen(user, role)) {
    ctx.setCrumbs("Not allowed");
    view.innerHTML = emptyState("shield-check", "You don't have access to this page", "Ask a store admin if you need it.");
    return;
  }
  try {
    busy(true);
    const page = await import(`/assets/pages/${mod}.js`);
    if (ticket !== current) return;
    // The page writes its own content when its data has arrived; until then the old page stays visible.
    await page.render(view, ctx, match.slice(1));
    if (ticket !== current) return;
    busy(false);
    view.classList.remove("enter");
    void view.offsetWidth;
    view.classList.add("enter");
    // Moving focus to the page helps screen readers, but not when the page just focused its own search box.
    if (!document.activeElement?.matches?.("input, textarea, select")) view.focus({ preventScroll: true });
  } catch (err) {
    if (ticket !== current) return;
    busy(false);
    console.error(err);
    if (err instanceof ApiError && err.status === 404) return notFound(view);
    if (err instanceof ApiError && err.status === 401) return location.replace(`${url("/login")}?next=${encodeURIComponent(location.pathname)}`);
    view.innerHTML = emptyState("triangle-alert", "This page couldn't load", esc(err.message));
  }
}

function notFound(view) {
  ctx.setCrumbs("Not found");
  ctx.setTitle("Not found");
  view.innerHTML = emptyState("search", "Page not found", "It may have moved, or the app was archived.", `<a class="btn btn-secondary" href="/" data-link>Back to Home</a>`);
}

function navigate(href, { replace = false } = {}) {
  href = url(strip(href));
  if (href === location.pathname + location.search && !replace) return;
  history[replace ? "replaceState" : "pushState"](null, "", href);
  document.getElementById("scroll")?.scrollTo(0, 0);
  route();
}

document.addEventListener("click", (e) => {
  const shell = $("shell");
  if (e.target.closest('[data-action="nav"]')) return shell.toggleAttribute("data-nav-open");
  if (shell.hasAttribute("data-nav-open") && !e.target.closest(".sidebar")) shell.removeAttribute("data-nav-open");
  if (e.target.closest('[data-action="search"]')) return openSearch();
  const a = e.target.closest("a[data-link]");
  if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && a.origin === location.origin) {
    e.preventDefault();
    navigate(a.pathname + a.search + a.hash);
    return;
  }
  // Whole table rows open the app, unless a button or link inside was clicked.
  const row = e.target.closest("tr[data-href]");
  if (row && !e.target.closest("a, button")) navigate(row.dataset.href);
});
document.addEventListener("click", (e) => {
  if (e.target.closest("a[data-download]")) setTimeout(() => toast("Download started"), 50);
  // The account menu closes when something else is clicked.
  const menu = document.querySelector("details.user-menu[open]");
  if (menu && !e.target.closest("details.user-menu")) menu.removeAttribute("open");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") document.querySelector("details.user-menu[open]")?.removeAttribute("open");
});
document.addEventListener("click", async (e) => {
  if (!e.target.closest('[data-action="sign-out"]')) return;
  try { await api("/api/v1/auth/logout", { method: "POST" }); } catch { /* signed out already */ }
  location.replace(url("/login"));
});
window.addEventListener("popstate", route);

// Inside Kofra Desktop, "Install" downloads, verifies and runs the installer on this machine.
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-install]");
  if (!b || !desktop) return;
  e.preventDefault();
  const label = b.querySelector("span");
  const before = label?.textContent;
  b.disabled = true;
  try {
    const app = await api(`/api/v1/apps/${b.dataset.install}`);
    if (!app.match) throw new Error("There's no build for this device");
    const f = app.match;
    await desktop.install({
      slug: app.slug, name: app.name, version: app.latest.version, fileId: f.id, fileName: f.fileName,
      sha256: f.sha256, size: f.size, url: new URL(f.url, location.origin).href,
    }, (p) => { if (label) label.textContent = p.stage === "download" ? `${Math.round(p.progress * 100)}%` : "Installing…"; });
    toast(`${app.name} ${app.latest.version} installed`);
    if (label) label.textContent = "Installed";
  } catch (err) {
    toast(err.message || "Install failed", "error");
    if (label) label.textContent = before;
  } finally {
    b.disabled = false;
  }
});

// The search box is the filter on All apps; from any other page, go there with it focused.
function openSearch() {
  const q = document.getElementById("q");
  if (strip(location.pathname) === "/browse" && q) q.focus();
  else navigate("/browse?focus=1");
}
document.addEventListener("keydown", (e) => {
  if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName))) {
    e.preventDefault();
    openSearch();
  }
});

ctx.refreshCounts();
await route();
if (user?.role === "admin") mountUpdateStrip($("update-strip"));
// News from the store's admins. Kofra Desktop windows stay open for days, so check again later.
const announce = () => !document.querySelector("dialog.announce") && showAnnouncements({ signedIn: !!user });
announce();
setInterval(() => document.visibilityState === "visible" && announce(), 30 * 60 * 1000);
