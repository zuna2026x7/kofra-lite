import { api, crateMark, esc, icon } from "/assets/ui.js";

/*
 * Settings → Appearance: presets (flat colours and gradients), every colour, an optional gradient for the brand
 * surfaces, light or dark, corners and density, with a live preview drawn from the server's own theme code.
 */

const COLORS = [
  ["primary", "Brand", "Buttons, links and highlights"],
  ["accent", "Accent", "Secondary highlights"],
  ["background", "Background", "The page"],
  ["surface", "Surface", "Cards and panels"],
  ["text", "Text", "Headings and body text"],
  ["muted", "Secondary text", "Hints and captions"],
];
const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v);
const css = (g) => `linear-gradient(${g.angle}deg, ${[g.from, g.via, g.to].filter(Boolean).join(", ")})`;

export async function mountAppearance(root, store) {
  const { items: presets } = await api("/api/v1/theme/presets");
  const t = structuredClone(store.theme);
  t.gradient ??= null;
  // The gradient the editor shows while it's switched off, so switching it back on restores it.
  let lastGradient = t.gradient ?? { from: t.colors.primary, to: t.colors.accent, angle: 135 };

  root.innerHTML = `
    <div class="panel-head panel-head-row"><div><h2>${icon("palette")} Appearance</h2>
      <p>Start from a preset, then adjust anything. Text and buttons are checked for readability as you go.</p></div></div>
    <div class="field"><span class="label">Presets</span>
      <div class="preset-grid" role="radiogroup" aria-label="Theme presets">${presets.map((p) => `
        <button type="button" class="preset" role="radio" aria-checked="false" data-preset="${esc(p.id)}">
          <span class="preset-swatch" style="background:${p.gradient ? css(p.gradient) : p.colors.primary}">${p.mode === "dark" ? `<span class="preset-dark">${icon("moon", "icon-sm")}</span>` : ""}</span>
          <span class="preset-name">${esc(p.name)}</span><span class="preset-kind">${esc(p.note ?? (p.kind === "gradient" ? "Gradient" : "Solid"))}</span>
        </button>`).join("")}</div></div>

    <div class="appearance-grid">
      <div class="appearance-controls">
        <fieldset class="field"><legend class="label">Colours</legend>
          <div class="color-grid">${COLORS.map(([k, label, help]) => `
            <label class="color-row"><input type="color" data-color="${k}" aria-label="${label}">
              <span><b>${label}</b><small>${help}</small></span>
              <input class="input mono" data-hex="${k}" maxlength="7" aria-label="${label} hex value"></label>`).join("")}</div>
          <p class="help">Dark mode is worked out from these, keeping the brand readable.</p></fieldset>

        <fieldset class="field"><legend class="label">Gradient</legend>
          <label class="switch-row"><input type="checkbox" id="g-on"><span><b>Use a gradient for the brand</b><small>Primary buttons, the store's mark and page banners.</small></span></label>
          <div id="g-editor" class="gradient-editor">
            <div class="gradient-bar" id="g-bar"></div>
            <div class="gradient-stops">
              <label class="stop"><input type="color" data-stop="from" aria-label="Start colour"><span>Start</span></label>
              <label class="stop"><input type="checkbox" id="g-via-on" aria-label="Use a middle colour"><input type="color" data-stop="via" aria-label="Middle colour"><span>Middle</span></label>
              <label class="stop"><input type="color" data-stop="to" aria-label="End colour"><span>End</span></label>
              <label class="angle"><span>Angle</span><input type="range" id="g-angle" min="0" max="360" step="15" aria-label="Angle"><output id="g-angle-out"></output></label>
            </div>
          </div></fieldset>

        <div class="row2">
          <div class="field"><span class="label">Mode</span><div class="segmented" id="mode">
            ${[["light", "Light"], ["system", "System"], ["dark", "Dark"]].map(([v, l]) => `<label><input type="radio" name="theme-mode" value="${v}">${l}</label>`).join("")}</div>
            <p class="help">The default; people can still switch for themselves.</p></div>
          <div class="field"><span class="label">Density</span><div class="segmented" id="density">
            ${[["comfortable", "Comfortable"], ["compact", "Compact"]].map(([v, l]) => `<label><input type="radio" name="theme-density" value="${v}">${l}</label>`).join("")}</div></div>
        </div>
        <div class="field"><label class="label" for="radius">Corners <output id="radius-out" class="text-muted"></output></label>
          <input type="range" id="radius" min="0" max="20" step="1"></div>
        <p class="check-line" id="contrast" role="status"></p>
      </div>

      <div class="appearance-preview">
        <span class="preview-label">${icon("eye", "icon-sm")}Preview</span>
        <div class="preview-frame theme-preview" id="theme-preview">
          <div class="tp-side">
            <div class="tp-brand"><span class="store-logo">${crateMark}</span><b>${esc(store.name)}</b></div>
            <div class="tp-nav"><span aria-current="page">${icon("house", "icon-sm")}Home</span><span>${icon("trophy", "icon-sm")}Top charts</span><span>${icon("layout-grid", "icon-sm")}All apps</span></div>
          </div>
          <div class="tp-main">
            <div class="tp-banner"><b>Welcome to ${esc(store.name)}</b><span>Every approved app, one click away.</span></div>
            <div class="tp-card">
              <div class="tp-row"><span class="tp-tile">${icon("monitor", "icon-sm")}</span><span class="tp-grow"><b>VPN Client</b><small>Connects to the office network</small></span>
                <span class="badge badge-brand">New</span><button type="button" class="btn btn-primary btn-sm" tabindex="-1">${icon("download")}<span>Install</span></button></div>
              <div class="tp-row"><span class="tp-tile">${icon("code-xml", "icon-sm")}</span><span class="tp-grow"><b>Lint Rules</b><small>Shared settings for the editor</small></span>
                <a class="text-link" href="#" tabindex="-1">Details</a><button type="button" class="btn btn-secondary btn-sm" tabindex="-1">Open</button></div>
              <div class="tp-row"><span class="tp-tile">${icon("cpu", "icon-sm")}</span><span class="tp-grow"><b>Gateway Firmware</b><small>Version 3.1.7 for the field gateways</small></span>
                <span class="badge">Firmware</span><button type="button" class="btn btn-secondary btn-sm" tabindex="-1">${icon("download")}<span>Download</span></button></div>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  const $ = (sel) => root.querySelector(sel);
  const style = document.head.appendChild(document.createElement("style"));

  /** Shows the state in the controls. */
  function paint() {
    for (const [k] of COLORS) { root.querySelector(`[data-color="${k}"]`).value = t.colors[k].length === 7 ? t.colors[k] : "#000000"; root.querySelector(`[data-hex="${k}"]`).value = t.colors[k].toUpperCase(); }
    const g = t.gradient ?? lastGradient;
    $("#g-on").checked = !!t.gradient;
    $("#g-editor").toggleAttribute("data-off", !t.gradient);
    for (const k of ["from", "via", "to"]) root.querySelector(`[data-stop="${k}"]`).value = g[k] ?? g.from;
    $("#g-via-on").checked = !!g.via;
    root.querySelector('[data-stop="via"]').disabled = !g.via;
    $("#g-angle").value = g.angle;
    $("#g-angle-out").textContent = `${g.angle}°`;
    $("#g-bar").style.background = css(g);
    for (const r of root.querySelectorAll('[name="theme-mode"]')) r.checked = r.value === t.mode;
    for (const r of root.querySelectorAll('[name="theme-density"]')) r.checked = r.value === t.density;
    $("#radius").value = t.radius;
    $("#radius-out").textContent = `${t.radius}px`;
    for (const b of root.querySelectorAll("[data-preset]")) b.setAttribute("aria-checked", String(b.dataset.preset === t.preset));
  }

  let ticket = 0;
  async function preview() {
    const mine = ++ticket;
    const r = await api("/api/v1/theme/preview", { method: "POST", body: value() }).catch(() => null);
    if (!r || mine !== ticket) return;
    // The preview follows the chosen mode, whatever this page is shown in.
    const frame = $("#theme-preview");
    if (t.mode === "system") frame.removeAttribute("data-theme"); else frame.dataset.theme = t.mode;
    style.textContent = r.css;
    const el = $("#contrast");
    el.className = `check-line ${r.issues.length ? "bad" : "ok"}`;
    el.innerHTML = r.issues.length
      ? `${icon("triangle-alert")}<span>Hard to read: ${r.issues.map((i) => `${esc(i.pair)} (${i.ratio}:1, needs ${i.required}:1)`).join("; ")}</span>`
      : `${icon("circle-check")}<span>Readable in light and dark mode</span>`;
  }
  const changed = (fromPreset = false) => { if (!fromPreset) t.preset = null; paint(); preview(); };

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-preset]");
    if (!b) return;
    const p = presets.find((x) => x.id === b.dataset.preset);
    t.colors = { ...p.colors };
    t.gradient = p.gradient ? { ...p.gradient } : null;
    if (p.gradient) lastGradient = { ...p.gradient };
    t.mode = p.mode ?? "system";
    if (p.radius !== undefined) t.radius = p.radius;
    t.preset = p.id;
    changed(true);
  });
  root.addEventListener("input", (e) => {
    const el = e.target;
    if (el.dataset.color) { t.colors[el.dataset.color] = el.value.toUpperCase(); return changed(); }
    if (el.dataset.hex) { if (isHex(el.value)) { t.colors[el.dataset.hex] = el.value.toUpperCase(); root.querySelector(`[data-color="${el.dataset.hex}"]`).value = el.value; t.preset = null; preview(); } return; }
    if (el.dataset.stop || el.id === "g-angle") {
      const g = t.gradient ?? lastGradient;
      if (el.dataset.stop) g[el.dataset.stop] = el.value.toUpperCase(); else g.angle = Number(el.value);
      lastGradient = g;
      return changed();
    }
    if (el.id === "radius") { t.radius = Number(el.value); return changed(); }
  });
  root.addEventListener("change", (e) => {
    const el = e.target;
    if (el.id === "g-on") { t.gradient = el.checked ? { ...lastGradient } : null; return changed(); }
    if (el.id === "g-via-on") {
      const g = t.gradient ?? lastGradient;
      if (el.checked) g.via = root.querySelector('[data-stop="via"]').value.toUpperCase(); else delete g.via;
      lastGradient = g;
      return changed();
    }
    if (el.name === "theme-mode") { t.mode = el.value; return changed(); }
    if (el.name === "theme-density") { t.density = el.value; return changed(); }
  });

  /** The theme to save: everything, so presets and edits replace what's stored. */
  function value() {
    return { colors: { ...t.colors }, gradient: t.gradient ? { ...t.gradient } : null, preset: t.preset ?? null, mode: t.mode, radius: t.radius, density: t.density };
  }

  paint();
  await preview();
  return { value };
}
