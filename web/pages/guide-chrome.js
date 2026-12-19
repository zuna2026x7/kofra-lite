import { esc, icon } from "/assets/ui.js";

/* How to add a Chrome or Edge extension from this store. Browsers only add extensions from their own web stores
   unless the company allows another source, so this explains both the one-click path and the manual one. */

export async function render(view, ctx) {
  ctx.setTitle("Add a Chrome extension");
  ctx.setCrumbs([["Add a Chrome extension"]]);
  const origin = location.origin;
  const zip = new URLSearchParams(location.search).get("zip");
  const policy = JSON.stringify({ "*": { install_sources: [`${origin}/*`] } }, null, 2);
  const oneLine = JSON.stringify({ "*": { install_sources: [`${origin}/*`] } });
  const steps = (items) => `<ol class="guide-steps">${items.map(([t, b]) => `<li class="card guide-step"><h3>${t}</h3><p>${b}</p></li>`).join("")}</ol>`;

  view.innerHTML = `<div class="guide">
    <div class="page-head"><div><h1>Add a Chrome extension</h1>
      <p>Chrome and Edge add extensions in one click only from their own web stores, or from a store your company has allowed. Here's how to add one from this store either way.</p></div></div>

    <section class="guide-part"><h2>${icon("circle-check")}<span>If your company allows this store</span></h2>
      ${steps([
        ["Click Add to Chrome", "On the extension's page, click <b>Add to Chrome</b> (or <b>Add to Edge</b>)."],
        ["Confirm in the browser", "The browser asks <b>Add “name”?</b> and lists what the extension can see. Click <b>Add extension</b>."],
        ["Pin it", "Click the puzzle icon next to the address bar and pin the extension so it stays in view."],
      ])}
      <p class="help">${icon("info")}<span>If the file downloads instead, or the browser says it can't add it, your browser doesn't allow this store yet. Use one of the options below.</span></p>
    </section>

    <section class="guide-part"><h2>${icon("shield-check")}<span>For IT: allow this store once, for everyone</span></h2>
      <p>Add this store to the browser's <b>ExtensionSettings</b> policy. After that, <b>Add to Chrome</b> works in one click for every managed computer. Merge it with any settings you already have.</p>
      <pre class="code"><code>${esc(policy)}</code></pre>
      <div class="guide-os">
        <div class="card panel"><h3>${icon("monitor")}<span>Windows</span></h3><p>Group Policy: <b>Extension management settings</b>, or the registry value <code>ExtensionSettings</code> (string) under <code>HKLM\\Software\\Policies\\Google\\Chrome</code>. For Edge, use <code>…\\Policies\\Microsoft\\Edge</code>.</p></div>
        <div class="card panel"><h3>${icon("laptop")}<span>macOS</span></h3><p>A configuration profile for <code>com.google.Chrome</code> (or <code>com.microsoft.Edge</code>) with the <code>ExtensionSettings</code> key set to the JSON above.</p></div>
        <div class="card panel"><h3>${icon("terminal")}<span>Linux</span></h3><p>Save the JSON as <code>{"ExtensionSettings": …}</code> in <code>/etc/opt/chrome/policies/managed/kofra.json</code>.</p></div>
      </div>
      <p class="help">${icon("info")}<span>As a single line: <code>${esc(oneLine)}</code>. Check it took effect at <code>chrome://policy</code>.</span></p>
    </section>

    <section class="guide-part"><h2>${icon("settings")}<span>Without IT: add it by hand</span></h2>
      ${steps([
        ["Download and unzip", `Download the extension's <code>.zip</code>${zip ? "" : " from <b>Other downloads</b> on its page"} and unzip it to a folder you'll keep. The browser loads it from there.${zip ? `<br><a class="btn btn-secondary btn-sm guide-btn" href="/download/${esc(zip)}" download data-download>${icon("download")}<span>Download .zip</span></a>` : ""}`],
        ["Open the extensions page", "Type <code>chrome://extensions</code> in the address bar (<code>edge://extensions</code> in Edge) and press Enter."],
        ["Turn on Developer mode", "Switch on <b>Developer mode</b> at the top right of the page (on the left in Edge)."],
        ["Load the folder", "Click <b>Load unpacked</b> and choose the unzipped folder. The extension appears in the list, ready to use."],
      ])}
      <p class="help">${icon("info")}<span>Added this way, the extension doesn't update by itself: repeat the steps for a new version. Some companies turn Developer mode off; if the switch is greyed out, ask IT to allow the store instead.</span></p>
    </section>
  </div>`;
}
