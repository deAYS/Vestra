// Theme files: "Open in Vestra" links come from themes.json, built by scripts/build-site.mjs.
const hint = document.getElementById("theme-open-hint");
// Published pages pin the file they serve; local previews link to the published copy.
function vestraLink(gallery, entry) {
  const local = location.protocol !== "https:";
  const source = new URL(entry.file, local ? gallery.site : document.baseURI);
  let link = `vestra://theme/install?v=1&url=${encodeURIComponent(source.href)}`;
  if (!local && /^[0-9a-f]{64}$/.test(entry.sha256 ?? ""))
    link += `&sha256=${entry.sha256}`;
  return link;
}
fetch("themes.json")
  .then((response) => (response.ok ? response.json() : null))
  .then((manifest) => {
    if (manifest?.version !== 1 || !Array.isArray(manifest.themes)) return;
    let shown = false;
    for (const row of document.querySelectorAll("[data-theme]")) {
      const entry = manifest.themes.find((theme) => theme.id === row.dataset.theme);
      const open = row.querySelector("[data-open]");
      if (!entry || !open) continue;
      open.href = vestraLink(manifest, entry);
      open.setAttribute("aria-label", `Open ${entry.name} in Vestra`);
      open.hidden = false;
      shown = true;
    }
    hint.hidden = !shown;
  })
  .catch(() => {});
document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element) || !event.target.closest("[data-open]"))
    return;
  hint.removeAttribute("data-nudge");
  // A handled link moves focus to the browser prompt or the Manager.
  setTimeout(() => {
    if (document.hasFocus()) hint.setAttribute("data-nudge", "true");
  }, 2500);
});

// Startup animation preview, using the same splash code as the client.
const startup = document.getElementById("startup-preview");
if (window.VestraSplash && startup) {
  startup.hidden = false;
  document.getElementById("preview-startup").addEventListener("click", () => {
    if (document.getElementById("vestra-splash")) return;
    const splash = window.VestraSplash.showSplash();
    splash.set(12, "Starting Vestra…");
    const timers = [
      setTimeout(() => splash.set(50, "Loading settings…"), 650),
      setTimeout(() => splash.set(78, "Starting plugins and themes…"), 1250),
      setTimeout(() => splash.set(100, "Ready"), 2100),
    ];
    const dismiss = (event) => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      for (const timer of timers) clearTimeout(timer);
      window.removeEventListener("keydown", dismiss);
    };
    window.addEventListener("keydown", dismiss);
    document
      .querySelector("#vestra-splash button")
      ?.addEventListener("click", dismiss, { once: true });
    setTimeout(() => window.removeEventListener("keydown", dismiss), 3500);
  });
}
