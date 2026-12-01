(() => {
  const key = "pinksheets.theme";
  const html = document.documentElement;
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  function apply(value) {
    const dark = value === "dark";
    html.dataset.theme = dark ? "dark" : "light";
    document.querySelectorAll("[data-theme-toggle]").forEach(button => {
      button.setAttribute("aria-pressed", String(dark));
      button.setAttribute("aria-label", "Dark mode");
      button.title = dark ? "Switch to light mode" : "Switch to dark mode";
    });
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#171519" : "#f7f5f3");
  }
  apply(read());
  document.addEventListener("DOMContentLoaded", () => apply(read()));
  document.addEventListener("click", event => {
    if (!event.target.closest("[data-theme-toggle]")) return;
    const next = html.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem(key, next); } catch {}
    apply(next);
  });
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) apply(read());
  });
})();
