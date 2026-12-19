/*
 * Runs first, and only when the store is served under a path such as /store (the server adds it to the page).
 * The pages write root-relative addresses like "/api/v1/..." and "/browse". Here they are all given the base path:
 * requests, the address bar, and the links and images in any markup the pages write.
 */
(() => {
  const B = window.__KOFRA_BASE || "";
  if (!B) return;
  const isRoot = (u) => typeof u === "string" && u[0] === "/" && u[1] !== "/";
  const has = (u) => u === B || u.startsWith(B + "/") || u.startsWith(B + "?") || u.startsWith(B + "#");
  const fix = (u) => (isRoot(u) && !has(u) ? B + u : u);

  const realFetch = window.fetch;
  window.fetch = function (input, init) { return realFetch.call(this, typeof input === "string" ? fix(input) : input, init); };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { return open.call(this, method, typeof url === "string" ? fix(url) : url, ...rest); };

  const RealES = window.EventSource;
  if (RealES) window.EventSource = class extends RealES { constructor(url, opts) { super(fix(String(url)), opts); } };

  for (const m of ["pushState", "replaceState"]) {
    const orig = History.prototype[m];
    History.prototype[m] = function (state, title, url) { return orig.call(this, state, title, typeof url === "string" ? fix(url) : url); };
  }

  const ATTRS = ["href", "src", "action", "data-href", "poster", "formaction"];
  const rewriteMarkup = (html) =>
    typeof html !== "string" ? html : html.replace(new RegExp(`(\\s(?:${ATTRS.join("|")})=)(["'])(/[^"']*)`, "g"), (m, head, q, path) => (isRoot(path) ? `${head}${q}${fix(path)}` : m));

  const innerHTML = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  Object.defineProperty(Element.prototype, "innerHTML", { ...innerHTML, set(v) { innerHTML.set.call(this, rewriteMarkup(v)); } });
  const insertAdjacentHTML = Element.prototype.insertAdjacentHTML;
  Element.prototype.insertAdjacentHTML = function (where, html) { return insertAdjacentHTML.call(this, where, rewriteMarkup(html)); };

  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    return setAttribute.call(this, name, ATTRS.includes(String(name).toLowerCase()) && typeof value === "string" ? fix(value) : value);
  };

  const patchProp = (proto, name) => {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    if (d?.set) Object.defineProperty(proto, name, { ...d, set(v) { d.set.call(this, typeof v === "string" ? fix(v) : v); } });
  };
  patchProp(HTMLAnchorElement.prototype, "href");
  patchProp(HTMLLinkElement.prototype, "href");
  patchProp(HTMLImageElement.prototype, "src");
  patchProp(HTMLScriptElement.prototype, "src");
  patchProp(HTMLFormElement.prototype, "action");
})();
