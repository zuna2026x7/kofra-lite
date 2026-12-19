import { renderConsole } from "/assets/console.js";

export async function render(view, ctx) {
  ctx.setTitle("Server settings");
  ctx.setCrumbs([["Admin"], ["Server"]]);
  view.innerHTML = `<div class="page-head"><div><h1>Server settings</h1>
    <p>The settings Kofra reads when it starts: its address, database, file storage and sign-in. Changes take effect after a restart.</p></div></div>
    <div id="console-root"></div>`;
  await renderConsole(view.querySelector("#console-root"));
}
