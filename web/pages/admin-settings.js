import { ApiError, api, esc, icon, toast, typeOf } from "/assets/ui.js";
import { mountAppearance } from "/assets/pages/appearance.js";
import { mountBanners } from "/assets/pages/settings-banners.js";
import { mountDeveloperForm } from "/assets/pages/settings-devform.js";

export async function render(view, ctx) {
  ctx.setTitle("Settings");
  ctx.setCrumbs([["Admin"], ["Settings"]]);
  const [s, ai, smtp] = await Promise.all([api("/api/v1/store/settings"), api("/api/v1/ai/settings"), api("/api/v1/admin/smtp")]);
  const p = s.policy;
  view.innerHTML = `
    <div class="page-head"><div><h1>Settings</h1><p>How ${esc(s.name)} looks and who can do what.</p></div></div>
    <div class="settings-layout">
    <div class="settings-main">
    <form id="form" class="settings">
      <section class="card panel" id="store"><div class="panel-head"><h2>Store</h2></div>
        <div class="field"><label class="label" for="name">Store name</label><input class="input" id="name" name="name" maxlength="80" value="${esc(s.name)}"></div>
        <div class="field"><label class="label" for="tagline">Description</label><input class="input" id="tagline" name="tagline" maxlength="160" value="${esc(s.tagline ?? "")}"></div>
        <div class="field"><label class="label" for="support">Support email</label><input class="input" id="support" name="supportEmail" type="email" value="${esc(s.supportEmail ?? "")}"></div>
        <label class="switch-row"><input type="checkbox" name="poweredByFooter" ${s.poweredByFooter === false ? "" : "checked"}><span><b>Show "Built with love by Kofra"</b><small>A small credit at the end of each page.</small></span></label>
      </section>
      <section class="card panel" id="logo-card"><div class="panel-head"><h2>Logo</h2></div>
        <div class="logo-field">
          <div class="logo-preview" id="logo-preview"></div>
          <div>
            <input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden>
            <button class="btn btn-secondary btn-sm" type="button" id="logo-pick">${icon("upload")}<span>Upload logo</span></button>
            <button class="btn btn-ghost btn-sm" type="button" id="logo-remove" ${s.logo ? "" : "hidden"}>Remove</button>
          </div>
        </div>
        <p class="help">PNG, JPEG, WebP or SVG, up to 512 KB. Any shape works. A square icon sits beside the store name. A wide logo, such as a wordmark, replaces the name. Use a transparent background so it suits light and dark themes.</p>
        <div id="logo-msg" role="alert"></div>
      </section>

      <section class="card panel appearance" id="appearance"></section>

      <section class="card panel" id="access"><div class="panel-head"><h2>Access and review</h2></div>
        <label class="switch-row"><input type="checkbox" name="requireSignIn" ${p.requireSignIn || s.signInForced ? "checked" : ""} ${s.signInForced ? "disabled" : ""}><span><b>Require sign-in to browse and download</b><span class="help">${s.signInForced ? "Always on while a directory sign-in is connected, so every download and install is linked to a person." : "Turn off to let anyone on your network see and download apps."}</span></span></label>
        <div class="field"><label class="label" for="review">Review before publishing</label><select class="select" id="review" name="reviewMode">
          <option value="new-apps" ${p.reviewMode === "new-apps" ? "selected" : ""}>A new app's first release</option>
          <option value="every-release" ${p.reviewMode === "every-release" ? "selected" : ""}>Every release</option>
          <option value="auto" ${p.reviewMode === "auto" ? "selected" : ""}>Never — publish immediately</option></select>
          <p class="help">Admins' own releases are always published immediately.</p></div>
        <div class="field"><label class="label" for="max">Largest file people can upload</label>
          <div class="input-group"><input class="input num" id="max" name="maxUploadMb" type="number" min="1" max="65536" value="${Math.round(p.maxUploadBytes / 1024 ** 2)}"><span class="addon addon-end">MB</span></div></div>
        <div class="field"><label class="label" for="ret">Keep app telemetry for</label>
          <div class="input-group"><input class="input num" id="ret" name="telemetryRetentionDays" type="number" min="0" max="3650" value="${p.telemetryRetentionDays ?? 90}"><span class="addon addon-end">days</span></div>
          <p class="help">Older usage events, errors and crash reports are deleted every day. Grouped issues and their totals stay. Enter 0 to keep everything.</p></div>
        <div class="field"><label class="label" for="allowed-hosts">Internet addresses apps may contact</label>
          <textarea class="input textarea mono" id="allowed-hosts" name="allowedHosts" rows="4" placeholder="mycompany.com&#10;login.microsoftonline.com&#10;10.0.0.0/8">${esc((p.allowedHosts ?? []).join("\n"))}</textarea>
          <p class="help">One per line: a domain (covers its subdomains), an IPv4 address or a range. Kofra reads every uploaded file and shows approvers any other address it finds. This doesn't block anything by itself; block it at your firewall too.</p></div>
      </section>

      <section class="card panel" id="sign-in"><div class="panel-head"><h2>Sign-in</h2></div>
        <ul class="facts">
          <li>${icon("key-round")}<span><b>Email and password</b><span class="help">Always on, for accounts added on the People page.</span></span><span class="badge badge-success badge-dot">On</span></li>
          <li>${icon("users")}<span><b>LDAP / Active Directory</b><span class="help">${s.ldapEnabled ? "Connected. Change it in the server configuration file." : "Set <code>KOFRA_LDAP_URL</code> and related settings in the server configuration file, then restart. See the install guide."}</span></span>
            <span class="badge badge-dot ${s.ldapEnabled ? "badge-success" : ""}">${s.ldapEnabled ? "On" : "Off"}</span></li>
          <li>${icon("layers")}<span><b>Database</b><span class="help">SQLite database file, stored with the server's data.</span></span></li>
        </ul>
        <p class="help">App types accepted: ${s.enabledAppTypes.map((t) => esc(typeOf(t).label)).join(", ")}.</p>
      </section>

      <section class="card panel" id="storage"><div class="panel-head"><h2>File storage</h2></div>
        <p>${s.storage?.kind === "s3" ? `Release files are kept in the S3 bucket <b>${esc(s.storage.bucket)}</b>${s.storage.endpoint ? ` at ${esc(s.storage.endpoint)}` : ""}.` : "Release files are kept on this server's disk."}</p>
        <p class="help">This is set in the settings file. See <a href="https://vineetjk.github.io/kofra/configure/storage" target="_blank" rel="noopener">File storage</a> for S3, MinIO and other S3-compatible services.</p>
      </section>
      <div class="form-actions settings-save"><span class="help">Changes apply to everyone as soon as you save.</span><button class="btn btn-primary" type="submit">Save settings</button></div>
    </form>

    <section class="card panel settings-block" id="banners"></section>
    <section class="card panel settings-block" id="developer-form"></section>

    <form class="card panel settings-smtp" id="email">
      <div class="panel-head panel-head-row"><div><h2>${icon("mail")} Email</h2>
        <p>Connect your own mail server (SMTP) so the store can email people: new developer requests and decisions, and announcements you choose to send. Nothing is sent until you save this.</p></div>
        <span class="badge badge-dot ${smtp ? "badge-success" : ""}">${smtp ? "On" : "Off"}</span></div>
      <div class="row3">
        <div class="field"><label class="label" for="smtp-host">Server</label><input class="input mono" id="smtp-host" name="host" required placeholder="smtp.example.com" value="${esc(smtp?.host ?? "")}"></div>
        <div class="field"><label class="label" for="smtp-port">Port</label><input class="input mono" id="smtp-port" name="port" type="number" min="1" max="65535" required value="${smtp?.port ?? 587}"></div>
        <div class="field"><label class="label" for="smtp-sec">Encryption</label><select class="select" id="smtp-sec" name="security">
          ${[["starttls", "STARTTLS (587)"], ["tls", "SSL/TLS (465)"], ["none", "None (internal relay)"]].map(([v, l]) => `<option value="${v}" ${(smtp?.security ?? "starttls") === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      </div>
      <div class="row2">
        <div class="field"><label class="label" for="smtp-user">Username <span class="optional">(if it needs one)</span></label><input class="input mono" id="smtp-user" name="user" autocomplete="off" value="${esc(smtp?.user ?? "")}"></div>
        <div class="field"><label class="label" for="smtp-pass">Password</label><input class="input mono" id="smtp-pass" name="password" type="password" autocomplete="new-password" placeholder="${smtp?.hasPassword ? "Saved — leave empty to keep it" : ""}"></div>
      </div>
      <div class="field"><label class="label" for="smtp-from">Send as</label><input class="input" id="smtp-from" name="from" required placeholder="Acme Apps &lt;apps@example.com&gt;" value="${esc(smtp?.from ?? "")}">
        <p class="help">The sender people see. The password is stored encrypted and never shown again.</p></div>
      <div id="smtp-msg" role="status"></div>
      <div class="form-actions">${smtp ? `<button class="btn btn-ghost" type="button" data-action="smtp-off" style="margin-right:auto">Turn off</button>` : ""}
        <button class="btn btn-secondary" type="button" data-action="smtp-test">Send me a test email</button><button class="btn btn-primary" type="submit">Save email settings</button></div>
    </form>

    <form class="card panel settings-ai" id="ai">
      <div class="panel-head panel-head-row"><div><h2>${icon("sparkles")} AI assistant</h2>
        <p>Any OpenAI-compatible endpoint: OpenAI, Azure OpenAI, Ollama, vLLM, LM Studio or your own model server. It drafts descriptions and release notes, writes screenshot alt text and analyses the store. People review everything before it's saved.</p></div>
        <span class="badge badge-dot ${ai ? "badge-success" : ""}">${ai ? "Connected" : "Off"}</span></div>
      <div class="field"><label class="label" for="ai-url">Endpoint base URL</label><input class="input mono" id="ai-url" name="baseUrl" type="url" required placeholder="https://api.openai.com/v1  ·  http://localhost:11434/v1" value="${esc(ai?.baseUrl ?? "")}">
        <p class="help">The address that ends before <code>/chat/completions</code>.</p></div>
      <div class="row2">
        <div class="field"><label class="label" for="ai-model">Model</label><input class="input mono" id="ai-model" name="model" required placeholder="gpt-4o-mini · qwen2.5:14b" value="${esc(ai?.model ?? "")}"></div>
        <div class="field"><label class="label" for="ai-vision">Vision model <span class="optional">(for screenshots)</span></label><input class="input mono" id="ai-vision" name="visionModel" placeholder="Same as model" value="${esc(ai?.visionModel ?? "")}"></div>
      </div>
      <div class="field"><label class="label" for="ai-key">API key <span class="optional">(if the endpoint needs one)</span></label><input class="input mono" id="ai-key" name="apiKey" type="password" autocomplete="off" placeholder="${ai?.hasApiKey ? "Saved — leave empty to keep it" : "sk-…"}">
        <p class="help">Stored encrypted. It's never shown again or sent to browsers.</p></div>
      <div id="ai-msg" role="status"></div>
      <div class="form-actions">${ai ? `<button class="btn btn-ghost" type="button" data-action="ai-off" style="margin-right:auto">Turn off</button>` : ""}
        <button class="btn btn-secondary" type="button" data-action="ai-test">Save and test</button><button class="btn btn-primary" type="submit">Save AI settings</button></div>
    </form>
    </div>
    ${rail(s, smtp, ai)}
    </div>`;

  const form = view.querySelector("#form");
  mountSmtp(view, smtp);
  const appearance = await mountAppearance(view.querySelector("#appearance"), s);

  const aiForm = view.querySelector("#ai");
  const aiBody = () => {
    const f = new FormData(aiForm);
    const body = { baseUrl: f.get("baseUrl"), model: f.get("model"), visionModel: f.get("visionModel") || undefined };
    if (f.get("apiKey")) body.apiKey = f.get("apiKey");
    return body;
  };
  const aiMsg = (ok, text) => {
    view.querySelector("#ai-msg").innerHTML = `<p class="check-line ${ok ? "ok" : "bad"}">${icon(ok ? "circle-check" : "triangle-alert")}<span></span></p>`;
    view.querySelector("#ai-msg span").textContent = text;
  };
  aiForm.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-action]")?.dataset.action;
    if (act === "ai-test") {
      if (!aiForm.reportValidity()) return;
      aiMsg(true, "Saving and testing…");
      try {
        // The server only calls addresses it has checked and saved, so the settings are saved before the test.
        await api("/api/v1/ai/settings", { method: "PUT", body: aiBody() });
        const r = await api("/api/v1/ai/test", { method: "POST" });
        aiMsg(true, `Connected. The model answered in ${(r.ms / 1000).toFixed(1)} s.`);
      } catch (err) { aiMsg(false, `${err.message}${err.detailText ? ` — ${err.detailText}` : ""}`); }
    }
    if (act === "ai-off" && confirm("Turn off the AI assistant? The saved key is deleted.")) {
      await api("/api/v1/ai/settings", { method: "DELETE" });
      toast("AI assistant turned off");
      setTimeout(() => location.reload(), 500);
    }
  });
  aiForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/v1/ai/settings", { method: "PUT", body: aiBody() });
      toast("AI assistant connected");
      setTimeout(() => location.reload(), 600);
    } catch (err) { aiMsg(false, `${err.message} ${err.detailText}`); }
  });

  mountLogo(view, s);
  await Promise.all([mountBanners(view.querySelector("#banners"), s.home), mountDeveloperForm(view.querySelector("#developer-form"))]);
  mountRail(view);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    try {
      await api("/api/v1/store", {
        method: "PATCH",
        body: {
          name: f.get("name"),
          tagline: f.get("tagline") || null,
          supportEmail: f.get("supportEmail") || null,
          poweredByFooter: f.has("poweredByFooter"),
          theme: appearance.value(),
          policy: { requireSignIn: s.signInForced ? p.requireSignIn : f.has("requireSignIn"), reviewMode: f.get("reviewMode"), maxUploadBytes: Number(f.get("maxUploadMb")) * 1024 ** 2, telemetryRetentionDays: Number(f.get("telemetryRetentionDays")),
            allowedHosts: String(f.get("allowedHosts") ?? "").split(/[\s,]+/).map((x) => x.trim()).filter(Boolean) },
        },
      });
      toast("Settings saved");
      setTimeout(() => location.reload(), 600);
    } catch (err) {
      toast(err instanceof ApiError ? `${err.message} ${err.detailText}` : "Couldn't save", "error");
    }
  });
}

function mountSmtp(view, smtp) {
  const form = view.querySelector("#email");
  const body = () => {
    const f = new FormData(form);
    const b = { host: String(f.get("host")).trim(), port: Number(f.get("port")), security: f.get("security"), user: String(f.get("user")).trim(), from: String(f.get("from")).trim() };
    if (f.get("password")) b.password = f.get("password");
    return b;
  };
  const msg = (ok, text) => {
    view.querySelector("#smtp-msg").innerHTML = `<p class="check-line ${ok ? "ok" : "bad"}">${icon(ok ? "circle-check" : "triangle-alert")}<span></span></p>`;
    view.querySelector("#smtp-msg span").textContent = text;
  };
  const port = form.querySelector("#smtp-port");
  form.querySelector("#smtp-sec").addEventListener("change", (e) => {
    const usual = { starttls: 587, tls: 465, none: 25 };
    if ([587, 465, 25].includes(Number(port.value))) port.value = usual[e.target.value];
  });
  form.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-action]")?.dataset.action;
    if (act === "smtp-test") {
      if (!form.reportValidity()) return;
      msg(true, "Sending…");
      try {
        // With nothing changed, test what is saved (including its saved password).
        const r = await api("/api/v1/admin/smtp/test", { method: "POST", body: body() });
        msg(true, `Sent to ${r.to} in ${(r.ms / 1000).toFixed(1)} s. Check your inbox.`);
      } catch (err) { msg(false, `${err.message}${err.detailText ? ` — ${err.detailText}` : ""}`); }
    }
    if (act === "smtp-off" && confirm("Turn off email? The saved password is deleted and nothing more is sent.")) {
      await api("/api/v1/admin/smtp", { method: "DELETE" });
      toast("Email turned off");
      setTimeout(() => location.reload(), 500);
    }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/v1/admin/smtp", { method: "PUT", body: body() });
      toast("Email settings saved");
      setTimeout(() => location.reload(), 600);
    } catch (err) { msg(false, `${err.message} ${err.detailText}`); }
  });
}

/* Logo upload. The browser measures the image so the store knows whether it is square, wide or tall. */
function mountLogo(view, s) {
  const preview = view.querySelector("#logo-preview"), msg = view.querySelector("#logo-msg");
  const file = view.querySelector("#logo-file"), remove = view.querySelector("#logo-remove");
  const show = (logo) => {
    preview.innerHTML = logo ? `<img src="${esc(logo.url)}" alt="Current logo">` : `<span class="text-muted">Using the Kofra mark</span>`;
    remove.hidden = !logo;
  };
  const say = (text, bad) => { msg.innerHTML = text ? `<p class="check-line ${bad ? "bad" : "ok"}">${icon(bad ? "triangle-alert" : "circle-check")}<span></span></p>` : ""; if (text) msg.querySelector("span").textContent = text; };
  show(s.logo);
  view.querySelector("#logo-pick").addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    say("");
    if (f.size > 512 * 1024) return say("That file is over 512 KB. Export a smaller one.", true);
    const url = URL.createObjectURL(f);
    try {
      const dims = await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res({ w: img.naturalWidth || 256, h: img.naturalHeight || 256 });
        img.onerror = () => rej(new Error("That file isn't a readable image."));
        img.src = url;
      });
      const body = new FormData();
      body.append("width", String(dims.w)); body.append("height", String(dims.h));
      body.append("file", f);
      const r = await api("/api/v1/store/logo", { method: "POST", form: body });
      show(r.logo);
      say("Logo updated. Reloading…");
      setTimeout(() => location.reload(), 700);
    } catch (err) {
      say(err instanceof ApiError ? `${err.message} ${err.detailText}`.trim() : String(err.message || err), true);
    } finally { URL.revokeObjectURL(url); }
  });
  remove.addEventListener("click", async () => {
    try { await api("/api/v1/store/logo", { method: "DELETE" }); show(null); say("Logo removed. Reloading…"); setTimeout(() => location.reload(), 700); }
    catch (err) { say(err instanceof ApiError ? err.message : "Couldn't remove the logo", true); }
  });
}

/* ---------- the right-hand column: where things are, and how the store is set up at a glance ---------- */

const SECTIONS = [
  ["store", "settings", "Store"], ["logo-card", "image", "Logo"], ["appearance", "palette", "Appearance"],
  ["access", "shield-check", "Access and review"], ["sign-in", "key-round", "Sign-in"], ["storage", "archive", "File storage"],
  ["banners", "megaphone", "Home banners"], ["developer-form", "clipboard-check", "Developer application"],
  ["email", "mail", "Email"], ["ai", "sparkles", "AI assistant"],
];

function rail(s, smtp, ai) {
  const p = s.policy;
  const review = { "new-apps": "First release of a new app", "every-release": "Every release", auto: "No review" }[p.reviewMode] ?? p.reviewMode;
  const glance = [
    ["lock", "Sign-in to browse", p.requireSignIn || s.signInForced ? "Required" : "Not required"],
    ["clipboard-check", "Review", review],
    ["users", "Directory sign-in", s.ldapEnabled ? "On" : "Off", s.ldapEnabled],
    ["mail", "Email", smtp ? "On" : "Off", !!smtp],
    ["sparkles", "AI assistant", ai ? "Connected" : "Off", !!ai],
    ["archive", "Files", s.storage?.kind === "s3" ? "S3 bucket" : "This server's disk"],
  ];
  return `<aside class="settings-rail" aria-label="Settings sections">
    <nav class="settings-toc"><p class="rail-title">On this page</p>
      ${SECTIONS.map(([id, ic, label]) => `<a href="#${id}" data-section="${id}">${icon(ic, "icon-sm")}<span>${label}</span></a>`).join("")}</nav>
    <div class="settings-glance"><p class="rail-title">At a glance</p>
      <dl>${glance.map(([ic, k, v, on]) => `<div>${icon(ic, "icon-sm")}<dt>${k}</dt><dd>${on === undefined ? esc(v) : `<span class="dot ${on ? "on" : ""}"></span>${esc(v)}`}</dd></div>`).join("")}</dl>
    </div>
  </aside>`;
}

function mountRail(view) {
  const links = [...view.querySelectorAll("[data-section]")];
  const scroller = document.getElementById("scroll") ?? document.scrollingElement;
  const go = (id, smooth) => {
    const target = view.querySelector(`#${CSS.escape(id)}`);
    if (!target) return;
    target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    history.replaceState(null, "", `#${id}`);
  };
  for (const a of links) a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.section, true); });
  // Highlight the section being read: the last one whose top has passed the upper third of the screen.
  const sections = links.map((a) => view.querySelector(`#${a.dataset.section}`)).filter(Boolean);
  const mark = () => {
    if (!view.isConnected) return scroller.removeEventListener("scroll", mark);
    const line = (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top) + 140;
    let active = sections[0];
    for (const sec of sections) if (sec.getBoundingClientRect().top <= line) active = sec;
    for (const a of links) a.toggleAttribute("aria-current", a.dataset.section === active?.id);
  };
  scroller.addEventListener("scroll", mark, { passive: true });
  mark();
  if (location.hash) setTimeout(() => go(location.hash.slice(1), false), 50);
}
