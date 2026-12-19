// Runs before the page paints so a saved light/dark choice never flashes the other one.
try { const t = localStorage.getItem("kofra-theme"); if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; } catch {}
