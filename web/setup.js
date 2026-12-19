import { TABLE_HEAD, appRowHTML, crateMark, esc, icon, sidebarHTML, themeToggleHTML, topbarHTML, url } from "/assets/ui.js";

const status = await fetch("/api/v1/setup/status").then((r) => r.json());
if (!status.setupRequired) {
  location.replace(url("/"));
  await new Promise(() => {});
}

const $ = (id) => document.getElementById(id);
const form = $("form");
const sections = [...form.querySelectorAll("section[data-step]")];
let step = 1;
const LAST = 4;

$("kofra-mark").innerHTML = crateMark;
$("host").textContent = location.host;

/* ---------- setup token from the link printed at first start ---------- */
const urlToken = new URLSearchParams(location.search).get("token");
if (urlToken) {
  form.token.value = urlToken;
  history.replaceState(null, "", "/setup");
  $("token-field").hidden = true;
  $("token-ok").hidden = false;
  $("token-ok").innerHTML = `${icon("circle-check")}<span>Setup token detected from your link</span>`;
  sessionStorage.setItem("kofra-setup-token", urlToken);
}
$("server-link").href = `${url("/setup/server")}${urlToken ? `?token=${encodeURIComponent(urlToken)}` : ""}`;

/* ---------- step 1: name and short name ---------- */
const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
let slugEdited = false;
form.slug.addEventListener("input", () => { slugEdited = true; });

/* ---------- step 2: brand colour ---------- */
const PRESETS = [
  ["Amber", "#B45309"], ["Rust", "#C2410C"], ["Crimson", "#BE123C"], ["Violet", "#6D28D9"],
  ["Indigo", "#4338CA"], ["Blue", "#1D4ED8"], ["Teal", "#0F766E"], ["Green", "#15803D"], ["Graphite", "#3F3F46"],
];
$("swatches").innerHTML = PRESETS.map(([name, hex]) =>
  `<button type="button" class="swatch" role="radio" aria-checked="false" aria-label="${name}" title="${name}" data-hex="${hex}" style="background:${hex}"></button>`).join("");

const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v);
function setPrimary(hex) {
  hex = hex.toUpperCase();
  form.primary.value = hex;
  $("primary-picker").value = hex;
  for (const s of $("swatches").children) s.setAttribute("aria-checked", String(s.dataset.hex === hex));
  update();
}
$("swatches").addEventListener("click", (e) => { const s = e.target.closest(".swatch"); if (s) setPrimary(s.dataset.hex); });
$("primary-picker").addEventListener("input", (e) => setPrimary(e.target.value));
form.primary.addEventListener("input", () => { if (isHex(form.primary.value)) setPrimary(form.primary.value); });

const theme = () => ({
  colors: { primary: isHex(form.primary.value) ? form.primary.value.toUpperCase() : "#B45309" },
  mode: form.mode.value,
  radius: Number(form.radius.value),
});

/* ---------- live preview, rendered by the server from the same theme code ---------- */
const NOW = Date.now();
const ago = (h) => new Date(NOW - h * 36e5).toISOString();
const SAMPLE = [
  { slug: "fleet-flasher", name: "Fleet Flasher", summary: "Flash firmware to many boards at once", type: "windows", version: "4.2.0", channel: "stable", updatedAt: ago(3), downloads: 1284, platforms: ["windows", "linux"], rating: 4.6, ratingCount: 12, match: { url: "#" } },
  { slug: "modbus-lens", name: "Modbus Lens", summary: "Decode Modbus frames while you debug", type: "vscode-extension", version: "0.9.4", channel: "stable", updatedAt: ago(9), downloads: 642, platforms: ["any"], rating: 4.8, ratingCount: 9, match: { url: "#" } },
  { slug: "release-notes-mcp", name: "Release Notes MCP", summary: "Search release notes from any assistant", type: "mcp-server", version: "0.3.0", channel: "beta", updatedAt: ago(20), downloads: 87, platforms: ["windows", "linux"], rating: 4, ratingCount: 3, match: { url: "#" } },
  { slug: "gateway-firmware", name: "Gateway Firmware", summary: "Cellular gateway image with OTA deltas", type: "firmware", version: "3.1.7", channel: "stable", updatedAt: ago(30), downloads: 3410, platforms: ["firmware"], rating: 4.5, ratingCount: 6 },
  { slug: "canbus-tools", name: "canbus-tools", summary: "CAN and J1939 helpers for scripts", type: "python", version: "0.14.1", channel: "stable", updatedAt: ago(75), downloads: 2210, platforms: ["any"], rating: 5, ratingCount: 4, match: { url: "#" } },
];
const previewStyle = document.head.appendChild(document.createElement("style"));

function renderPreviewMarkup() {
  const name = form.name.value.trim() || "Your store";
  $("preview").innerHTML = `
    <div class="shell">
      <aside class="sidebar">${sidebarHTML({ storeName: name, path: "/", user: { name: form.adminName?.value || "You", email: form.email?.value || "admin@your-company.com", role: "admin" }, counts: { review: 2 } })}</aside>
      <div class="main">
        <header class="topbar">${topbarHTML("Discover", { showTheme: false })}</header>
        <div class="page">
          <div class="page-head"><div><h1>Discover</h1><p>${esc(form.tagline.value.trim() || "Every app published to this store, at its latest approved version.")}</p></div></div>
          <div class="card"><table>${TABLE_HEAD}<tbody>${SAMPLE.map((a) => appRowHTML(a, NOW)).join("")}</tbody></table></div>
        </div>
      </div>
    </div>`;
  $("preview-caption").innerHTML = `${icon("monitor", "icon-sm")}<span>Preview of ${esc(name)}</span>`;
}

let pending = 0;
async function renderPreviewTheme() {
  const ticket = ++pending;
  const res = await fetch("/api/v1/theme/preview", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(theme()),
  });
  if (!res.ok || ticket !== pending) return;
  const { css, issues } = await res.json();
  previewStyle.textContent = css;
  const problem = issues.find((i) => i.pair.startsWith("button text") || i.pair.startsWith("primary on"));
  $("contrast").className = `check-line ${problem ? "bad" : "ok"}`;
  $("contrast").innerHTML = problem
    ? `${icon("triangle-alert")}<span>Too light to read on white (${problem.ratio}:1). Pick a darker shade.</span>`
    : `${icon("circle-check")}<span>Readable in light and dark mode</span>`;
}

let timer;
function update() {
  if (!slugEdited) form.slug.value = slugify(form.name.value);
  $("slug-echo").textContent = form.slug.value || "acme-tools";
  renderPreviewMarkup();
  clearTimeout(timer);
  timer = setTimeout(renderPreviewTheme, 60);
}
form.addEventListener("input", update);
setPrimary("#B45309");

/* ---------- steps ---------- */
function show(n) {
  step = n;
  sections.forEach((s) => (s.hidden = Number(s.dataset.step) !== n));
  [...$("stepper").children].forEach((li, i) => {
    const state = i + 1 < n ? "done" : i + 1 === n ? "current" : "";
    li.dataset.state = state;
    li.querySelector(".dot").innerHTML = state === "done" ? icon("check") : String(i + 1);
  });
  $("back").hidden = n === 1;
  $("next").textContent = n === LAST ? "Create store" : "Continue";
  $("skip").hidden = n !== LAST;
  $("msg").innerHTML = "";
  sections[n - 1].querySelector("input:not([type=radio]):not([type=color])")?.focus();
}
$("back").addEventListener("click", () => show(step - 1));

function messageFor(input) {
  const v = input.validity;
  if (v.valueMissing) return "This is required.";
  if (v.typeMismatch) return "Enter a valid email address.";
  if (v.tooShort) return `Use at least ${input.minLength} characters (${input.value.length} so far).`;
  if (v.patternMismatch) return "Use lowercase letters, numbers and dashes.";
  return input.validationMessage;
}
function showFieldError(input) {
  input.setAttribute("aria-invalid", "true");
  const el = document.createElement("p");
  el.className = "field-error";
  el.id = `${input.id}-error`;
  el.innerHTML = `${icon("triangle-alert")}<span></span>`;
  el.querySelector("span").textContent = messageFor(input);
  input.setAttribute("aria-describedby", el.id);
  input.closest(".field").append(el);
  input.closest(".field").querySelector(".help")?.setAttribute("hidden", "");
}
function clearErrors() {
  $("msg").innerHTML = "";
  form.querySelectorAll(".field-error").forEach((e) => e.remove());
  form.querySelectorAll(".field .help[hidden]").forEach((e) => e.removeAttribute("hidden"));
  form.querySelectorAll("[aria-invalid]").forEach((i) => { i.removeAttribute("aria-invalid"); i.removeAttribute("aria-describedby"); });
}
form.addEventListener("input", (e) => {
  if (e.target.getAttribute?.("aria-invalid") && e.target.checkValidity()) {
    e.target.removeAttribute("aria-invalid");
    e.target.closest(".field")?.querySelector(".field-error")?.remove();
    e.target.closest(".field")?.querySelector(".help")?.removeAttribute("hidden");
  }
});

function fail(text) {
  $("msg").innerHTML = `<div class="alert alert-danger">${icon("triangle-alert")}<span></span></div>`;
  $("msg").querySelector("span").textContent = text;
}

let skipAi = false;
$("skip").addEventListener("click", () => {
  skipAi = true;
  form.aiUrl.value = "";
  form.aiModel.value = "";
  form.aiKey.value = "";
  form.requestSubmit();
});
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearErrors();
  const invalid = [...sections[step - 1].querySelectorAll("input")].filter((i) => !i.checkValidity());
  if (invalid.length) {
    invalid.forEach(showFieldError);
    invalid[0].focus();
    return;
  }
  if (step < LAST) return show(step + 1);
  const ai = { baseUrl: form.aiUrl.value.trim(), model: form.aiModel.value.trim(), apiKey: form.aiKey.value };
  if (!skipAi && (ai.baseUrl || ai.model) && !(ai.baseUrl && ai.model)) return fail("Enter both the endpoint and the model, or skip this step.");

  const btn = $("next");
  btn.disabled = true;
  btn.textContent = "Creating store…";
  const res = await fetch("/api/v1/setup", {
    method: "POST",
    headers: { "content-type": "application/json", "x-setup-token": form.token.value.trim() },
    body: JSON.stringify({
      admin: { email: form.email.value.trim(), password: form.password.value, name: form.adminName.value.trim() || undefined },
      store: { name: form.name.value.trim(), slug: form.slug.value || undefined, tagline: form.tagline.value.trim() || undefined },
      theme: theme(),
    }),
  });
  if (res.ok) {
    if (!skipAi && ai.baseUrl && ai.model) {
      // Signed in as the new admin now; connect the assistant (Settings can fix it later).
      await fetch("/api/v1/ai/settings", { method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseUrl: ai.baseUrl, model: ai.model, ...(ai.apiKey ? { apiKey: ai.apiKey } : {}) }) }).catch(() => {});
    }
    return location.replace(url("/"));
  }
  const p = await res.json().catch(() => ({}));
  btn.disabled = false;
  btn.textContent = "Create store";
  if (res.status === 401) { $("token-field").hidden = false; $("token-ok").hidden = true; show(3); }
  fail(p.title ?? "Something went wrong. Check the server log.");
});
document.body.insertAdjacentHTML("beforeend", themeToggleHTML("theme-corner"));
