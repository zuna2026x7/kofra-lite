import { esc, icon } from "/assets/ui.js";

/* How to add a downloaded .vsix to VS Code without a terminal. Self-contained so it works on internal or offline stores. */

const STEPS = [
  { title: "Open the Extensions view", body: "Click the Extensions icon in the activity bar on the left, or press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd> (<kbd>⇧⌘X</kbd> on a Mac).", img: "vscode-extensions.png", alt: "VS Code with the Extensions icon in the left bar and the three-dots menu circled" },
  { title: "Choose Install from VSIX…", body: "Click the <b>…</b> button at the top of the Extensions panel, then pick <b>Install from VSIX…</b>. Prefer the keyboard? Press <kbd>F1</kbd> (or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>, <kbd>⇧⌘P</kbd> on a Mac), type <b>Install from VSIX</b> and press Enter.", img: "vscode-palette.png", alt: "The VS Code command palette showing Extensions: Install from VSIX" },
  { title: "Pick the downloaded file", body: "A file window opens. Choose the <code>.vsix</code> you downloaded. It's usually in your <b>Downloads</b> folder. Click <b>Install</b>." },
  { title: "Check it's installed", body: "VS Code shows a message when it's done. If it asks, click <b>Reload</b>. The extension now appears in your installed list.", img: "vscode-installed.png", alt: "The VS Code installed extensions list showing Modbus Lens" },
];

export async function render(view, ctx) {
  ctx.setTitle("Install a .vsix in VS Code");
  ctx.setCrumbs([["Install a .vsix in VS Code"]]);
  view.innerHTML = `<div class="guide">
    <div class="page-head"><div><h1>Install a .vsix in VS Code</h1>
      <p>A <code>.vsix</code> file is a VS Code extension. Once you've downloaded one from the store, add it like this. No terminal needed.</p></div></div>
    <ol class="guide-steps">${STEPS.map((s) => `<li class="card guide-step"><h3>${esc(s.title)}</h3><p>${s.body}</p>
      ${s.img ? `<img src="/assets/${s.img}" alt="${esc(s.alt)}" loading="lazy">` : ""}</li>`).join("")}</ol>
    <section class="card panel"><h2>Prefer the terminal?</h2>
      <p>Use <b>Copy install command</b> on the app page, then paste it into a terminal:</p>
      <pre class="code"><code>code --install-extension ~/Downloads/your-file.vsix</code></pre>
      <p class="help">If <code>code</code> isn't found, open VS Code, press <kbd>F1</kbd> and run <b>Shell Command: Install 'code' command in PATH</b>.</p></section>
    <section class="card panel"><h2>Good to know</h2><ul>
      <li>The same steps work in VS Code Insiders, VSCodium and Cursor.</li>
      <li>Installing a newer <code>.vsix</code> of the same extension updates it. Your settings are kept.</li>
      <li>To remove it, right-click the extension in the Extensions view and choose <b>Uninstall</b>.</li>
      <li>Using Kofra Desktop? It installs <code>.vsix</code> files for you, so you can skip this.</li></ul>
      <p class="help">${icon("info")}<span>Screenshots use a sample extension in a dark theme. Yours will look the same with its own name.</span></p></section>
  </div>`;
}
