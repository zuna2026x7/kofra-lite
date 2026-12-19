import {
  ApiError, OS, TONES, api, appTile, bytes, compact, date, desktop, emptyState, esc, gradient, icon, initials, osLabel, platformLabel, stars, timeAgo, toast,
  toneOf, typeOf,
} from "/assets/ui.js";

export async function render(view, ctx, [slug]) {
  const app = await api(`/api/v1/apps/${slug}`);
  ctx.setTitle(app.name);
  ctx.setCrumbs([["All apps", "/browse"], [app.name]]);
  if (app.locked) return renderLocked(view, app, ctx);
  const t = typeOf(app.type);
  const latest = app.latest;
  const otherFiles = (latest?.files ?? []).filter((f) => f.id !== app.match?.id);

  const forOs = esc(osLabel(app.match?.os === "any" ? app.client.os : app.match?.os));
  // A file that runs anywhere (a .vsix, a script, a PDF) isn't "for" this computer, so its button just says Download.
  const anyOs = app.match?.os === "any";
  // A browser extension with a .crx gets "Add to Chrome" (or Edge). The file is opened, not saved, so Chrome shows
  // its own "Add extension" prompt where the company's browser policy allows this store; elsewhere the guide explains.
  const crx = !desktop && app.type === "browser-extension" ? (latest?.files ?? []).find((f) => /\.crx$/i.test(f.fileName)) : null;
  const zip = crx ? (latest?.files ?? []).find((f) => /\.zip$/i.test(f.fileName)) : null;
  const browser = chromium();
  const primary = crx && browser
    ? `<a class="btn btn-primary btn-lg" href="/download/${esc(crx.id)}">${icon("puzzle")}<span>Add to ${browser}</span></a>`
    : crx
    ? `<a class="btn btn-secondary btn-lg" href="/guides/chrome" data-link>${icon("puzzle")}<span>Open in Chrome or Edge to add</span></a>`
    : app.match && desktop
    ? `<button class="btn btn-primary btn-lg" type="button" data-install="${esc(app.slug)}">${icon("download")}<span>${anyOs ? "Install" : `Install on this ${forOs} device`}</span></button>`
    : app.match
    ? `<a class="btn btn-primary btn-lg" href="${esc(app.match.url)}" download data-download data-file="${esc(app.match.fileName)}">${icon("download")}<span>${anyOs ? "Download" : `Download for ${forOs}`}</span></a>`
    : latest
      ? `<a class="btn btn-secondary btn-lg" href="#versions">${icon("download")}<span>See downloads</span></a>`
      : "";
  // A .vsix can't be added to VS Code from a link, so offer the command and the step-by-step guide.
  const isVsix = (f) => /\.vsix$/i.test(f?.fileName ?? "");
  const vsix = !desktop && isVsix(app.match) ? app.match : null;
  // The file name is chosen by the publisher and ends up in the person's terminal, so only plain names are put in the command.
  const safeName = vsix && /^[A-Za-z0-9._+() @-]+$/.test(vsix.fileName) ? vsix.fileName : "<file>.vsix";
  const installCmd = app.client.os === "windows" ? `code --install-extension "$HOME\\Downloads\\${safeName}"` : `code --install-extension "$HOME/Downloads/${safeName}"`;
  const matchNote = crx
    ? (browser ? `If ${browser} doesn't offer to add it, your browser needs a setting from IT or a one-time manual step. <a class="text-link" href="/guides/chrome${zip ? `?zip=${esc(zip.id)}` : ""}" data-link>How to add it</a>` : `Extensions can be added in Chrome or Edge. <a class="text-link" href="/guides/chrome" data-link>How to add it</a>`)
    : app.match
    ? `<span class="mono">${esc(app.match.fileName)}</span> · ${bytes(app.match.size)}`
    : latest ? `No build for ${esc(platformLabel(app.client))}. Available for ${esc([...new Set(latest.files.map((f) => osLabel(f.os)))].join(", "))}.` : "";

  view.innerHTML = `
    <article class="detail">
      <header class="detail-head">
        ${appTile(app, "xl")}
        <div class="detail-title">
          <h1>${esc(app.name)}</h1>
          <p class="detail-publisher">${esc(app.publisher ?? "")}${app.category ? ` · ${esc(app.category)}` : ""}</p>
          ${app.visibility === "teams" && app.canManage ? `<p class="private-note">${icon("lock", "icon-sm")}<span>Only visible to ${app.teams.length ? app.teams.map((t) => esc(t.name)).join(", ") : "its owner and admins"}</span></p>` : ""}
          <p class="detail-summary">${esc(app.summary)}</p>
          <div class="detail-actions">
            ${primary}
            ${vsix ? `<button class="btn btn-secondary btn-lg" type="button" data-copy-cmd="${esc(installCmd)}" title="Paste it in a terminal after downloading. Assumes the file is in your Downloads folder.">${icon("copy")}<span>Copy install command</span></button>` : ""}
            ${otherFiles.length ? `<div class="menu-wrap"><button class="btn btn-secondary btn-lg" type="button" data-action="other" aria-expanded="false">${icon("chevron-down")}<span>Other downloads</span></button>
              <div class="menu" id="other-menu" hidden>${otherFiles.map((f) => `<a href="/download/${f.id}" download data-download class="menu-item">
                ${icon((OS[f.os] ?? OS.any).icon)}<span><b>${esc(platformLabel(f))}</b><span class="mono">${esc(f.fileName)}</span></span><span class="text-muted">${bytes(f.size)}</span></a>`).join("")}</div></div>` : ""}
            ${ctx.user ? `<button class="btn btn-secondary btn-lg btn-icon like ${app.likes.likedByMe ? "on" : ""}" type="button" data-action="like" aria-pressed="${app.likes.likedByMe}" title="Like">${icon("heart")}</button>` : ""}
          </div>
          ${matchNote ? `<p class="detail-match">${matchNote}</p>` : ""}
          ${vsix ? `<div class="vsix-next" id="vsix-next" hidden>
            <p><b>Downloaded. Now add it to VS Code.</b> Open the Extensions view, choose <b>…</b> then <b>Install from VSIX…</b>, and pick the file.</p>
            <p><a class="btn btn-secondary btn-sm" href="/guides/vscode" data-link>${icon("code-xml")}<span>Step-by-step guide with screenshots</span></a>
              <button class="btn btn-ghost btn-sm" type="button" data-copy-cmd="${esc(installCmd)}">${icon("copy")}<span>Copy install command</span></button></p>
            <p class="help"><code>${esc(installCmd)}</code>${app.client.os === "windows" ? " (PowerShell)" : ""}</p></div>
          <p class="detail-match"><a class="text-link" href="/guides/vscode" data-link>How to install a .vsix in VS Code</a></p>` : ""}
        </div>
        ${app.canManage || ctx.user?.role === "admin" ? `<div class="detail-tools" aria-label="Publisher tools">
          ${app.canManage ? `<a class="btn btn-secondary btn-sm" href="/manage/${esc(app.slug)}" data-link>${icon("pencil")}<span>Manage</span></a>
            <a class="btn btn-secondary btn-sm" href="/insights/${esc(app.slug)}" data-link>${icon("chart-column")}<span>Insights</span></a>` : ""}
          ${ctx.user?.role === "admin" ? `<button class="btn btn-secondary btn-sm" type="button" data-action="promote">${icon("megaphone")}<span>${app.promoted?.p ? "Featured" : "Feature"}</span></button>
            <a class="btn btn-secondary btn-sm" href="/console/announcements?app=${esc(app.slug)}" data-link>${icon("bell")}<span>Announce</span></a>` : ""}
        </div>` : ""}
      </header>

      <dl class="stat-strip">
        <div><dt>Rating</dt><dd>${app.rating.count ? `${app.rating.average.toFixed(1)} ${icon("star", "icon-sm star-solid")}` : "–"}</dd><span>${app.rating.count ? `${compact(app.rating.count)} ratings` : "No ratings yet"}</span></div>
        <div><dt>Installs</dt><dd>${compact(app.downloads.total)}</dd><span>${compact(app.downloads.last30Days)} in 30 days</span></div>
        <div><dt>Likes</dt><dd id="like-count">${compact(app.likes.count)}</dd><span>people</span></div>
        <div><dt>Version</dt><dd class="ver">${esc(latest?.version ?? "–")}</dd><span>${latest ? esc(timeAgo(latest.publishedAt)) : "Not released"}</span></div>
        <div><dt>Type</dt><dd>${icon(t.icon)}<span>${esc(t.label)}</span></dd><span>${latest ? esc([...new Set(latest.files.map((f) => osLabel(f.os)))].join(", ")) : ""}</span></div>
      </dl>

      ${app.screenshots.length ? `<section class="detail-section"><h2>Screenshots</h2>
        <div class="gallery" role="list">${app.screenshots.map((s, i) => `<button class="shot" type="button" role="listitem" data-shot="${i}" aria-label="Open screenshot ${i + 1}"><img src="${esc(s.url)}" alt="${esc(s.caption ?? `${app.name} screenshot ${i + 1}`)}" loading="lazy"></button>`).join("")}</div>
      </section>` : ""}

      <div class="detail-grid">
        <div>
          <section class="detail-section"><h2>About</h2><div class="prose">${paragraphs(app.description || app.summary)}</div>
            ${app.homepage ? `<p class="detail-link"><a href="${esc(app.homepage)}" target="_blank" rel="noopener noreferrer">${icon("external-link", "icon-sm")} ${esc(new URL(app.homepage).host)}</a></p>` : ""}
          </section>
          ${latest?.notes ? `<section class="detail-section"><h2>What's new <span class="text-muted">in ${esc(latest.version)}</span></h2><div class="prose">${paragraphs(latest.notes)}</div></section>` : ""}
          ${latest?.sbom ? `<section class="detail-section" id="sbom-section"><h2>What's inside <span class="text-muted">${esc(latest.version)}</span></h2><div id="sbom"></div></section>` : ""}
          <section class="detail-section" id="reviews-section"><h2>Ratings and reviews</h2><div id="reviews"></div></section>
        </div>
        <aside>
          <section class="card side-card"><h3>Installs, last 30 days</h3>${bars(app.downloads.daily)}</section>
          <section class="card side-card" id="versions"><h3>Versions</h3>${versions(app)}</section>
        </aside>
      </div>
    </article>
    <dialog class="modal" id="promote-dialog"><form method="dialog">
      <h2>Feature on Home</h2><p class="text-muted">Featured apps lead the banner carousel at the top of Home.</p>
      <div class="field"><label class="label" for="promo-headline">Headline</label><input class="input" id="promo-headline" maxlength="120" placeholder="${esc(app.summary)}" value="${esc(app.promoted?.headline ?? "")}"></div>
      <div class="field"><span class="label">Colour</span><div class="tone-picker" role="radiogroup">${TONES.map((_, i) => `<button type="button" role="radio" aria-checked="${(app.promoted?.p ? app.promoted.tone : toneOf(app.slug)) === i}" data-tone="${i}" style="background:${gradient(i)}" aria-label="Colour ${i + 1}"></button>`).join("")}</div></div>
      <div class="form-actions">${app.promoted?.p ? `<button class="btn btn-ghost" value="remove" style="margin-right:auto">Stop featuring</button>` : ""}<button class="btn btn-ghost" value="cancel">Cancel</button><button class="btn btn-primary" value="save">${app.promoted?.p ? "Save" : "Feature it"}</button></div>
    </form></dialog>
    <dialog class="lightbox" id="lightbox"><button class="btn btn-ghost btn-icon close" type="button" data-action="close" aria-label="Close">${icon("x")}</button>
      <button class="btn btn-ghost btn-icon prev" type="button" data-action="prev" aria-label="Previous">${icon("chevron-left")}</button>
      <img alt=""><button class="btn btn-ghost btn-icon next" type="button" data-action="next" aria-label="Next">${icon("chevron-right")}</button></dialog>`;

  renderReviews(view.querySelector("#reviews"), app, ctx);
  if (latest?.sbom) renderSbom(view.querySelector("#sbom"), app, latest);
  view.querySelector(".detail-head").style.setProperty("--detail-wash", gradient(app.promoted?.p ? app.promoted.tone : toneOf(app.slug)));

  const promo = view.querySelector("#promote-dialog");
  let tone = app.promoted?.p ? app.promoted.tone : toneOf(app.slug);
  promo.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tone]");
    if (!t) return;
    tone = +t.dataset.tone;
    promo.querySelectorAll("[data-tone]").forEach((b) => b.setAttribute("aria-checked", String(b === t)));
  });
  promo.addEventListener("close", async () => {
    if (promo.returnValue === "save") {
      await api(`/api/v1/apps/${slug}/promote`, { method: "PUT", body: { headline: promo.querySelector("#promo-headline").value.trim() || undefined, tone } });
      toast(`${app.name} is featured on Home`);
      ctx.navigate(location.pathname, { replace: true });
    } else if (promo.returnValue === "remove") {
      await api(`/api/v1/apps/${slug}/promote`, { method: "DELETE" });
      toast("No longer featured");
      ctx.navigate(location.pathname, { replace: true });
    }
  });

  // Lightbox for screenshots.
  const box = view.querySelector("#lightbox");
  let shot = 0;
  const show = (i) => {
    shot = (i + app.screenshots.length) % app.screenshots.length;
    box.querySelector("img").src = app.screenshots[shot].url;
    box.querySelector("img").alt = app.screenshots[shot].caption ?? `Screenshot ${shot + 1}`;
  };
  box.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") show(shot + 1);
    if (e.key === "ArrowLeft") show(shot - 1);
  });
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });

  view.addEventListener("click", async (e) => {
    const cmd = e.target.closest("[data-copy-cmd]");
    if (cmd) {
      await navigator.clipboard.writeText(cmd.dataset.copyCmd).then(() => toast("Command copied. Paste it in a terminal."), () => toast("Couldn't copy. Select the command and copy it.", "error"));
      return;
    }
    // After a .vsix download, show the next step.
    if (/\.vsix$/i.test(e.target.closest("a[data-download]")?.dataset.file ?? "")) view.querySelector("#vsix-next")?.removeAttribute("hidden");
    const s = e.target.closest("[data-shot]");
    if (s) { show(+s.dataset.shot); box.showModal(); return; }
    const act = e.target.closest("[data-action]")?.dataset.action;
    if (act === "promote") return promo.showModal();
    if (act === "close") box.close();
    if (act === "prev") show(shot - 1);
    if (act === "next") show(shot + 1);
    if (act === "other") {
      const menu = view.querySelector("#other-menu");
      menu.hidden = !menu.hidden;
      e.target.closest("button").setAttribute("aria-expanded", String(!menu.hidden));
    } else if (!e.target.closest(".menu")) {
      const menu = view.querySelector("#other-menu");
      if (menu) menu.hidden = true;
    }
    if (act === "like") {
      const btn = e.target.closest("button");
      const on = btn.getAttribute("aria-pressed") !== "true";
      btn.setAttribute("aria-pressed", String(on));
      btn.classList.toggle("on", on);
      app.likes.count += on ? 1 : -1;
      view.querySelector("#like-count").textContent = compact(app.likes.count);
      await api(`/api/v1/apps/${slug}/like`, { method: on ? "PUT" : "DELETE" }).catch(() => toast("Couldn't save your like", "error"));
    }
  });
}

function paragraphs(text) {
  return String(text ?? "").split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
}

function bars(daily) {
  const max = Math.max(1, ...daily.map((d) => d.n));
  const total = daily.reduce((s, d) => s + d.n, 0);
  return `<div class="bars" role="img" aria-label="${total} installs in the last 30 days">
    ${daily.map((d) => `<span style="--h:${Math.round((d.n / max) * 100)}%" title="${esc(date(d.day))}: ${d.n}"></span>`).join("")}
  </div><div class="bars-axis"><span>${esc(date(daily[0]?.day))}</span><span>Today</span></div>`;
}

function versions(app) {
  if (!app.releases.length) return `<p class="text-muted">No releases yet.</p>`;
  const STATE = { scanning: ["badge-info", "Scanning"], scan_failed: ["badge-danger", "Needs fixes"], in_review: ["badge-warning", "In review"], rejected: ["badge-danger", "Rejected"], yanked: ["badge-danger", "Withdrawn"], deprecated: ["", "Deprecated"] };
  return `<ol class="versions">${app.releases.map((r, i) => `
    <li>
      <details ${i === 0 ? "open" : ""}>
        <summary><span class="ver">${esc(r.version)}</span>
          ${r.channel !== "stable" ? `<span class="badge badge-info">${esc(r.channel)}</span>` : ""}
          ${STATE[r.state] ? `<span class="badge ${STATE[r.state][0]}">${STATE[r.state][1]}</span>` : ""}
          <span class="text-muted">${esc(date(r.publishedAt ?? r.createdAt))}</span></summary>
        ${r.reviewNote && r.state === "rejected" ? `<p class="review-note">${icon("info", "icon-sm")} ${esc(r.reviewNote)}</p>` : ""}
        <ul class="files">${r.files.map((f) => `<li><a href="/download/${f.id}" download data-download>${icon((OS[f.os] ?? OS.any).icon, "icon-sm")}
          <span class="file-name">${esc(f.fileName)}</span></a><span class="text-muted">${esc(platformLabel(f))} · ${bytes(f.size)}</span>
          ${f.signed ? `<span class="signed" title="Signature verified">${icon("shield-check", "icon-sm")}</span>` : ""}
          <code class="sha" title="SHA-256">${esc(f.sha256.slice(0, 12))}…</code></li>`).join("")}</ul>
        ${r.sbom ? `<p class="sbom-line">${icon("layers", "icon-sm")}<a href="${esc(sbomUrl(app, r))}" download>SBOM</a><span class="text-muted">${sbomFacts(r.sbom)}</span></p>` : ""}
      </details>
    </li>`).join("")}</ol>`;
}

const sbomUrl = (app, r) => `/api/v1/apps/${encodeURIComponent(app.slug)}/releases/${encodeURIComponent(r.version)}/sbom`;
const SBOM_FORMAT = { cyclonedx: "CycloneDX", spdx: "SPDX" };
const plural = (n, one, many) => `${compact(n)} ${n === 1 ? one : many}`;
const sbomFacts = (b) => `${plural(b.components, "component", "components")} · ${SBOM_FORMAT[b.format] ?? b.format} ${b.specVersion}`;

/** The latest version's software bill of materials: what it's built from, searchable, and the file for IT to download. */
async function renderSbom(host, app, release) {
  const b = release.sbom;
  const from = b.origin === "publisher" ? "the publisher's" : "Kofra's";
  host.innerHTML = `
    <div class="sbom-head">
      <p class="text-muted">${b.components ? `${plural(b.components, "library or package", "libraries and packages")}, from ${from} ${SBOM_FORMAT[b.format] ?? ""} SBOM.` : `No libraries or packages are listed in ${from} SBOM.`}
        ${b.origin === "kofra" && b.note ? `<span class="help">${esc(b.note)}</span>` : ""}</p>
      <a class="btn btn-secondary btn-sm" href="${esc(sbomUrl(app, release))}" download>${icon("download")}<span>Download SBOM</span></a>
    </div>
    ${b.components ? `<div class="toolbar sbom-tools"><input class="input" type="search" placeholder="Search by name or licence" aria-label="Search components" data-sbom-q></div>
    <div class="table-wrap"><table class="compact sbom-table"><thead><tr><th>Name</th><th>Version</th><th>Licence</th></tr></thead><tbody data-sbom-rows></tbody></table></div>
    <p class="sbom-more"><button class="btn btn-ghost btn-sm" type="button" data-sbom-more hidden>Show more</button><span class="text-muted" data-sbom-count></span></p>` : ""}`;
  if (!b.components) return;
  const rows = host.querySelector("[data-sbom-rows]");
  const more = host.querySelector("[data-sbom-more]");
  const count = host.querySelector("[data-sbom-count]");
  let page = 0, q = "", seq = 0;
  const load = async (append) => {
    const mine = ++seq;
    const r = await api(`${sbomUrl(app, release)}/components?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
    if (mine !== seq) return;
    const html = r.items.map((c) => `<tr><td><span class="sbom-name" title="${esc(c.purl ?? c.name)}">${esc(c.name)}</span></td><td class="nowrap"><code>${esc(c.version ?? "–")}</code></td><td>${esc(c.licenses.join(", ") || "–")}</td></tr>`).join("");
    rows.innerHTML = append ? rows.innerHTML + html : html || `<tr><td colspan="3" class="text-muted">Nothing matches "${esc(q)}".</td></tr>`;
    const shown = Math.min(r.total, (page + 1) * r.pageSize);
    more.hidden = shown >= r.total;
    count.textContent = r.total ? `Showing ${compact(shown)} of ${compact(r.total)}` : "";
  };
  let timer;
  host.querySelector("[data-sbom-q]").addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { q = e.target.value.trim(); page = 0; load(false).catch(() => {}); }, 200);
  });
  more.addEventListener("click", () => { page++; load(true).catch(() => {}); });
  await load(false).catch(() => { rows.innerHTML = `<tr><td colspan="3" class="text-muted">Couldn't load the list. The SBOM file can still be downloaded.</td></tr>`; });
}

async function renderReviews(host, app, ctx) {
  const { items } = await api(`/api/v1/apps/${app.slug}/reviews`);
  const r = app.rating;
  const canReview = !!ctx.user && !app.isOwner;
  host.innerHTML = `
    <div class="rating-summary">
      <div class="rating-big"><b>${r.count ? r.average.toFixed(1) : "–"}</b>${stars(r.average, "lg")}<span>${compact(r.count)} ratings</span></div>
      <div class="hist">${r.histogram.map((h) => `<div class="hist-row"><span>${h.star}</span><div class="hist-bar"><span style="width:${r.count ? (h.count / r.count) * 100 : 0}%"></span></div><span class="num text-muted">${h.count}</span></div>`).join("")}</div>
    </div>
    ${canReview ? `<form class="review-form card" id="review-form">
      <div class="review-form-head"><b>${app.myReview ? "Your review" : "Rate this app"}</b>
        <div class="star-input" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" data-star="${n}" aria-checked="${app.myReview?.rating === n}" aria-label="${n} star${n > 1 ? "s" : ""}">${icon("star")}</button>`).join("")}</div>
      </div>
      <textarea class="input textarea" name="body" maxlength="4000" rows="3" placeholder="What works well? What could be better? (optional)">${esc(app.myReview?.body ?? "")}</textarea>
      <div class="review-form-foot">
        ${app.myReview ? `<button class="btn btn-ghost btn-sm" type="button" data-action="delete-review">Delete review</button>` : ""}
        <button class="btn btn-primary btn-sm" type="submit">${app.myReview ? "Update review" : "Post review"}</button>
      </div>
    </form>` : ""}
    <div class="review-list">${items.length ? items.map((v) => `
      <article class="review">
        <header><span class="avatar">${esc(initials(v.author))}</span><div><b>${esc(v.author)}</b>${v.mine ? ` <span class="badge">You</span>` : ""}
          <div class="review-meta">${stars(v.rating)}<span class="text-muted">${esc(timeAgo(v.updatedAt))}${v.version ? ` · ${esc(v.version)}` : ""}</span></div></div>
          ${ctx.user?.role === "admin" && !v.mine ? `<button class="btn btn-ghost btn-sm" type="button" data-remove="${v.id}" title="Remove review">${icon("trash-2")}</button>` : ""}</header>
        ${v.body ? `<p>${esc(v.body)}</p>` : ""}
      </article>`).join("") : emptyState("star", "No reviews yet", "Be the first to say how it works for you.")}</div>`;

  const form = host.querySelector("#review-form");
  let rating = app.myReview?.rating ?? 0;
  const paint = (n) => form?.querySelectorAll("[data-star]").forEach((b) => b.classList.toggle("on", +b.dataset.star <= n));
  paint(rating);
  form?.addEventListener("mouseover", (e) => { const b = e.target.closest("[data-star]"); if (b) paint(+b.dataset.star); });
  form?.addEventListener("mouseleave", () => paint(rating));
  form?.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-star]");
    if (b) {
      rating = +b.dataset.star;
      form.querySelectorAll("[data-star]").forEach((x) => x.setAttribute("aria-checked", String(+x.dataset.star === rating)));
      paint(rating);
    }
    if (e.target.closest('[data-action="delete-review"]')) {
      await api(`/api/v1/apps/${app.slug}/review`, { method: "DELETE" });
      toast("Review deleted");
      ctx.navigate(location.pathname, { replace: true });
    }
  });
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!rating) return toast("Pick a star rating first", "error");
    try {
      await api(`/api/v1/apps/${app.slug}/review`, { method: "PUT", body: { rating, body: form.body.value } });
      toast("Thanks — your review is posted");
      const fresh = await api(`/api/v1/apps/${app.slug}`);
      Object.assign(app, { rating: fresh.rating, myReview: fresh.myReview });
      renderReviews(host, app, ctx);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Couldn't post the review", "error");
    }
  });
  host.onclick = async (e) => {
    const id = e.target.closest("[data-remove]")?.dataset.remove;
    if (!id || !confirm("Remove this review? This can't be undone.")) return;
    await api(`/api/v1/reviews/${id}`, { method: "DELETE" });
    toast("Review removed");
    const fresh = await api(`/api/v1/apps/${app.slug}`);
    Object.assign(app, { rating: fresh.rating });
    renderReviews(host, app, ctx);
  };
}


/* An app that is listed but needs the owner's or an admin's approval before anyone can use it. */
function renderLocked(view, app, ctx) {
  const draw = () => {
    const r = app.accessRequest;
    let action;
    if (!app.canRequest) action = `<p class="text-muted">Sign in to ask for access.</p>`;
    else if (r?.status === "pending") action = `<p class="check-line">${icon("clock")}<span>You asked ${esc(timeAgo(r.createdAt))}. It's waiting for a decision.</span></p>
      <button class="btn btn-secondary" type="button" data-withdraw>Withdraw request</button>`;
    else action = `${r?.status === "rejected" ? `<p class="check-line bad">${icon("triangle-alert")}<span>Your last request was sent back: ${esc(r.decisionNote ?? "no reason given")}</span></p>` : ""}
      <form id="ask" novalidate><div class="field"><label class="label" for="why">Why do you need it? <span class="text-muted">Optional</span></label>
        <textarea class="input textarea" id="why" rows="3" maxlength="1000" placeholder="So the approver knows who you are and what it's for"></textarea></div>
        <div class="form-actions"><button class="btn btn-primary btn-lg" type="submit">${icon("lock")}<span>Request access</span></button></div></form>`;
    view.innerHTML = `<article class="detail"><header class="detail-head">${appTile(app, "xl")}
        <div class="detail-title"><h1>${esc(app.name)}</h1>
          <p class="detail-publisher">${esc(app.publisher ?? "")}</p>
          <p class="private-note">${icon("lock", "icon-sm")}<span>Needs approval from its owner or an admin</span></p>
          <p class="detail-summary">${esc(app.summary)}</p></div></header>
      <section class="detail-section"><h2>About</h2><div class="prose">${paragraphs(app.description || app.summary)}</div></section>
      <section class="card panel" id="ask-box"><div class="panel-head"><h2>Get access</h2><p>Downloads, versions and reviews unlock once your request is approved. You'll get an email if the store has email set up.</p></div>${action}</section></article>`;
    view.querySelector("[data-withdraw]")?.addEventListener("click", async () => {
      try { await api(`/api/v1/apps/${app.slug}/access-requests/mine`, { method: "DELETE" }); app.accessRequest = null; toast("Request withdrawn"); draw(); } catch (err) { toast(err.message, "error"); }
    });
    view.querySelector("#ask")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api(`/api/v1/apps/${app.slug}/access-requests`, { method: "POST", body: { note: view.querySelector("#why").value.trim() } });
        app.accessRequest = { status: "pending", createdAt: new Date().toISOString() };
        toast("Request sent"); draw();
      } catch (err) { toast(err.message, "error"); }
    });
  };
  draw();
}

/** "Chrome" or "Edge" when this browser can add a Chrome extension, otherwise empty. */
function chromium() {
  const brands = (navigator.userAgentData?.brands ?? []).map((b) => b.brand).join(" ");
  const ua = `${brands} ${navigator.userAgent}`;
  if (/Edg(e|A|iOS)?\b|Microsoft Edge/.test(ua)) return "Edge";
  if (/Firefox|FxiOS|OPR|Opera|SamsungBrowser/.test(ua) || /Mobile|Android|iPhone|iPad/.test(ua)) return "";
  return /Chrome|Chromium/.test(ua) ? "Chrome" : "";
}
