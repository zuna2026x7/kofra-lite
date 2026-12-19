import { OS, api, banner, customBanner, desktop, esc, icon, categoryLabel, platformLabel, shelf, typeOf } from "/assets/ui.js";

const DEVICE_KEY = "kofra.device";
const DAY = 86_400_000;

export async function render(view, ctx) {
  ctx.setTitle("Home");
  ctx.setCrumbs([["Home"]]);
  let override = null;
  try { override = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "null"); } catch { /* storage unavailable */ }
  const [data, home] = await Promise.all([
    api(`/api/v1/apps${override ? `?os=${override.os}&arch=${override.arch}` : ""}`),
    api("/api/v1/home").catch(() => ({ featured: true, newApps: true, banners: [] })),
  ]);
  const apps = data.items;
  const client = data.client;
  const time = (v) => (v ? Date.parse(v) : 0);
  const first = (ctx.user?.name || "").split(" ")[0];

  if (!apps.length) {
    const canPublish = ctx.user && ctx.user.role !== "member";
    view.innerHTML = `
      <div class="welcome">
        <div class="welcome-art" aria-hidden="true">${[0, 1, 2, 3].map((i) => `<span style="--i:${i}"></span>`).join("")}</div>
        <h1>${first ? `Welcome, ${esc(first)}` : `Welcome to ${esc(ctx.store.name)}`}</h1>
        <p>Nothing has been published yet. When the first app is approved, it shows up here for everyone.</p>
        ${canPublish ? `<a class="btn btn-primary btn-lg" href="/publish" data-link>${icon("upload")}<span>Publish the first app</span></a>` : ""}
      </div>`;
    return;
  }

  // The carousel: the admins' own banners first, then banners Kofra designs from the apps
  // themselves: featured (promoted, or else the most installed this month) and just launched.
  const promoted = apps.filter((a) => a.promotedAt).sort((a, b) => time(b.promotedAt) - time(a.promotedAt));
  const isNew = (a) => Date.now() - time(a.firstPublishedAt) < 30 * DAY;
  const picks = !home.featured ? [] : promoted.length ? promoted.slice(0, 5)
    : [...apps].filter((a) => a.downloads30d).sort((a, b) => b.downloads30d - a.downloads30d).slice(0, 3);
  const launched = home.newApps ? apps.filter((a) => isNew(a) && !picks.includes(a)).sort((a, b) => time(b.firstPublishedAt) - time(a.firstPublishedAt)).slice(0, 3) : [];
  const slides = [
    ...home.banners.map((b) => ({ label: b.title, html: (i) => customBanner(b, i) })),
    ...picks.map((a) => ({ label: a.name, html: (i) => banner(a, i, a.promotedAt ? "featured" : "popular") })),
    ...launched.map((a) => ({ label: a.name, html: (i) => banner(a, i, "new") })),
  ].slice(0, 15);
  const newest = [...apps].sort((a, b) => time(b.firstPublishedAt) - time(a.firstPublishedAt)).filter((a, i) => isNew(a) || i < 6).slice(0, 12);
  const popular = [...apps].filter((a) => a.downloads30d).sort((a, b) => b.downloads30d - a.downloads30d).slice(0, 12);
  const topRated = [...apps].filter((a) => a.ratingCount).sort((a, b) => b.rating - a.rating || b.ratingCount - a.ratingCount).slice(0, 12);
  const updated = [...apps].sort((a, b) => time(b.updatedAt) - time(a.updatedAt)).slice(0, 12);
  const forDevice = apps.filter((a) => a.match && a.match.os === client.os);

  const types = new Map();
  for (const a of apps) types.set(a.type, (types.get(a.type) ?? 0) + 1);

  view.innerHTML = `
    <div class="home-head">
      <div><h1>${first ? `Good to see you, ${esc(first)}` : "Home"}</h1>
        <p class="text-muted">${esc(ctx.store.tagline ?? `Apps and tools from across ${ctx.store.name}.`)}</p></div>
      <a class="device-chip" href="/browse" data-link title="Change the device on the All apps page">
        ${icon((OS[client.os] ?? OS.any).icon, "icon-sm")}<span>${client.os === "any" ? "Device not recognised" : esc(platformLabel(client))}</span></a>
    </div>

    ${slides.length ? `<section class="carousel" aria-roledescription="carousel" aria-label="Featured">
      <div class="carousel-track" id="carousel">${slides.map((s, i) => s.html(i)).join("")}</div>
      ${slides.length > 1 ? `<div class="carousel-dots" role="tablist">${slides.map((s, i) => `<button type="button" role="tab" aria-label="Show ${esc(s.label)}" data-dot="${i}" ${i === 0 ? 'aria-selected="true"' : ""}></button>`).join("")}</div>` : ""}
    </section>` : ""}

    <nav class="chips" aria-label="Browse by type">
      <a class="chip" href="/browse" data-link>${icon("layout-grid", "icon-sm")}All apps <span>${apps.length}</span></a>
      ${[...types].sort((a, b) => b[1] - a[1]).map(([t, n]) => `<a class="chip" href="/category/${esc(t)}" data-link>${icon(typeOf(t).icon, "icon-sm")}${esc(categoryLabel(t))} <span>${n}</span></a>`).join("")}
    </nav>

    ${shelf("new", "New", "Recently added to the store", newest)}
    ${shelf("popular", "Popular this month", "Most installed in the last 30 days", popular)}
    ${forDevice.length && client.os !== "any" ? shelf("device", `Made for ${OS[client.os]?.label ?? client.os}`, `Apps with a build for your ${platformLabel(client)} device`, forDevice) : ""}
    ${shelf("rated", "Top rated", "Highest rated by people in your organisation", topRated)}
    ${shelf("updated", "Recently updated", "", updated)}

    ${desktop ? "" : `<section class="desktop-promo">
      <div class="desktop-promo-icon">${icon("monitor", "icon-lg")}</div>
      <div><b>Get Kofra Desktop</b><p>Install and update apps in one click, and get notified when new versions arrive.</p></div>
      <a class="btn btn-secondary" href="/desktop" data-link>Learn more</a>
    </section>`}

    <div class="home-foot"><a class="btn btn-secondary" href="/browse" data-link>${icon("layout-grid")}<span>Browse all ${apps.length} apps</span></a></div>`;

  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- carousel ---------- */
  const track = view.querySelector("#carousel");
  if (track) {
    const featured = slides;
    const dots = [...view.querySelectorAll("[data-dot]")];
    let current = 0;
    const go = (i, smooth = true) => {
      current = (i + featured.length) % featured.length;
      track.scrollTo({ left: track.children[current].offsetLeft - track.offsetLeft, behavior: smooth ? "smooth" : "auto" });
    };
    track.addEventListener("scroll", () => {
      const i = Math.round(track.scrollLeft / track.clientWidth);
      if (i !== current && track.children[i]) current = i;
      dots.forEach((d, k) => d.setAttribute("aria-selected", String(k === current)));
    }, { passive: true });
    dots.forEach((d) => d.addEventListener("click", () => go(+d.dataset.dot)));
    let paused = false;
    track.addEventListener("pointerenter", () => (paused = true));
    track.addEventListener("pointerleave", () => (paused = false));
    track.addEventListener("focusin", () => (paused = true));
    if (featured.length > 1 && !reduce) {
      const timer = setInterval(() => {
        if (!view.isConnected) return clearInterval(timer);
        if (!paused && document.visibilityState === "visible") go(current + 1);
      }, 6000);
    }
  }

  /* ---------- shelves ---------- */
  view.addEventListener("click", (e) => {
    const b = e.target.closest("[data-scroll]");
    if (!b) return;
    const [id, dir] = b.dataset.scroll.split(":");
    const t = view.querySelector(`[data-track="${id}"]`);
    t.scrollBy({ left: Number(dir) * t.clientWidth, behavior: reduce ? "auto" : "smooth" });
  });
  // Arrows only when there is somewhere to go: hidden when the row fits, disabled at either end.
  const syncShelf = (t) => {
    const nav = t.parentElement.querySelector(".shelf-nav");
    const max = t.scrollWidth - t.clientWidth;
    nav.hidden = max <= 1;
    const [prev, next] = nav.querySelectorAll("button");
    prev.disabled = t.scrollLeft <= 1;
    next.disabled = t.scrollLeft >= max - 1;
  };
  view.querySelectorAll(".shelf-track").forEach((t) => {
    syncShelf(t);
    t.addEventListener("scroll", () => syncShelf(t), { passive: true });
    new ResizeObserver(() => syncShelf(t)).observe(t);
  });
}
