import { api, appTile, esc, icon } from "/assets/ui.js";

/*
 * Announcements: news and app updates from the store's admins, shown as a popup once per
 * person. Signed-in reads are stored on the server; visitors without an account (stores that
 * don't require sign-in) are remembered in this browser.
 */

export const KINDS = {
  news: { label: "News", icon: "info", badge: "" },
  update: { label: "Update", icon: "refresh-cw", badge: "" },
  important: { label: "Important", icon: "triangle-alert", badge: "badge-warning" },
};

const LOCAL_KEY = "kofra.announcements.read";
const localReads = () => { try { return new Set(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]")); } catch { return new Set(); } };
const saveLocal = (set) => { try { localStorage.setItem(LOCAL_KEY, JSON.stringify([...set].slice(-200))); } catch { /* storage off */ } };

/**
 * Plain text to safe HTML: paragraphs on blank lines, "- " lines as a list, line breaks kept,
 * and http(s) addresses as links. Everything else is escaped.
 */
export function formatText(text) {
  const link = (s) => esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a class="text-link" href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  return String(text ?? "").trim().split(/\n\s*\n/).filter(Boolean).map((block) => {
    const lines = block.split("\n");
    if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${link(l.replace(/^\s*[-*•]\s+/, ""))}</li>`).join("")}</ul>`;
    return `<p>${lines.map(link).join("<br>")}</p>`;
  }).join("");
}

/** The popup's inner HTML; also used for the live preview while an admin writes one. */
export function announcementHTML(n, { index = 0, total = 1 } = {}) {
  const k = KINDS[n.kind] ?? KINDS.news;
  const cta = n.ctaLabel && n.ctaUrl
    ? { label: n.ctaLabel, url: n.ctaUrl }
    : n.app ? { label: `View ${n.app.name}`, url: `/apps/${n.app.slug}` } : null;
  const external = cta && /^https?:/i.test(cta.url);
  return `
    <div class="announce-head">
      <span class="badge ${k.badge}">${icon(k.icon)}${k.label}</span>
      ${total > 1 ? `<span class="announce-count">${index + 1} of ${total}</span>` : ""}
      <button class="btn btn-ghost btn-icon btn-sm announce-close" type="button" data-announce="close" aria-label="Close">${icon("x")}</button>
    </div>
    <h2 id="announce-title">${esc(n.title || "Untitled")}</h2>
    ${n.app ? `<a class="announce-app" href="/apps/${esc(n.app.slug)}" data-announce="link" data-link>
        ${appTile(n.app)}<span class="announce-app-text"><b>${esc(n.app.name)}</b><span class="announce-app-meta">${n.app.version ? `Version <code>${esc(n.app.version)}</code>` : esc(n.app.summary ?? "")}</span></span>${icon("chevron-right")}</a>` : ""}
    ${n.body ? `<div class="announce-body">${formatText(n.body)}</div>` : ""}
    <div class="announce-actions">
      ${cta ? `<button class="btn btn-ghost" type="button" data-announce="close">${total > index + 1 ? "Next" : "Close"}</button>
        <a class="btn btn-primary" href="${esc(cta.url)}" data-announce="link" ${external ? 'target="_blank" rel="noopener"' : "data-link"}>${esc(cta.label)}${external ? icon("external-link") : ""}</a>`
      : `<button class="btn btn-primary" type="button" data-announce="close">${total > index + 1 ? "Next" : "Got it"}</button>`}
    </div>`;
}

/** Fetches what this person hasn't seen yet and shows it, one after another. */
export async function showAnnouncements({ signedIn }) {
  let items;
  try {
    items = (await api("/api/v1/announcements/current")).items;
  } catch {
    return; // never let announcements get in the way of the store
  }
  if (!signedIn) {
    const seen = localReads();
    items = items.filter((n) => !seen.has(n.id));
  }
  if (!items.length) return;

  const dialog = document.createElement("dialog");
  dialog.className = "modal announce";
  dialog.setAttribute("aria-labelledby", "announce-title");
  document.body.append(dialog);
  let i = 0;

  const markRead = (n) => {
    if (signedIn) api(`/api/v1/announcements/${n.id}/read`, { method: "POST" }).catch(() => {});
    else { const s = localReads(); s.add(n.id); saveLocal(s); }
  };
  const show = () => {
    dialog.innerHTML = announcementHTML(items[i], { index: i, total: items.length });
    if (!dialog.open) dialog.showModal();
    dialog.querySelector(".announce-actions .btn-primary")?.focus();
  };
  const next = () => {
    markRead(items[i]);
    i += 1;
    if (i < items.length) show();
    else { dialog.close(); dialog.remove(); }
  };

  dialog.addEventListener("click", (e) => {
    const action = e.target.closest("[data-announce]")?.dataset.announce;
    if (action === "close") next();
    if (action === "link") { // the shell's link handler navigates; this records the read and closes
      markRead(items[i]);
      dialog.close();
      dialog.remove();
    }
    if (e.target === dialog) next(); // click on the backdrop
  });
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); next(); }); // Escape
  show();
}
