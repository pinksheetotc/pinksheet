const menu = document.querySelector(".menu-button");
const nav = document.querySelector(".primary");
function menuOpen(open) {
  nav.classList.toggle("open", open);
  menu.setAttribute("aria-expanded", String(open));
  menu.setAttribute(
    "aria-label",
    open ? "Close navigation" : "Open navigation",
  );
  menu.textContent = open ? "×" : "☰";
}
menu.addEventListener("click", () =>
  menuOpen(menu.getAttribute("aria-expanded") === "false"),
);
nav.addEventListener("click", () => menuOpen(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && nav.classList.contains("open")) {
    menuOpen(false);
    menu.focus();
  }
});

const stages = [
  [
    "V1 · AT LAUNCH",
    "Start where a price already trades.",
    "V1 starts with micro-cap stocks already tokenized on-chain. Each fee adds to the treasury that will fund V2.",
  ],
  [
    "V2 · BUILDING NEXT",
    "Give the pool a price and a limit.",
    "Verify feed coverage, check the eligible names, and test the USDC pool against skew, funding, session gaps and corporate actions.",
  ],
  [
    "V2 · AFTER TESTNET",
    "Size the first allocations.",
    "Replay the proposed launch list against historical data. The plan targets 10–20 eligible names, starting small and scaling only if the book meets its risk criteria.",
  ],
];
document.querySelectorAll("[data-stage]").forEach((button) =>
  button.addEventListener("click", () => {
    const stage = stages[Number(button.dataset.stage)];
    ["#stage-tag", "#stage-heading", "#stage-body"].forEach(
      (selector, index) =>
        (document.querySelector(selector).textContent = stage[index]),
    );
    document
      .querySelectorAll("[data-stage]")
      .forEach((item) =>
        item.setAttribute("aria-pressed", String(item === button)),
      );
  }),
);
const links = [...nav.querySelectorAll("a")];
const sections = links.map((link) => document.querySelector(link.hash));
function updateNavigation() {
  const current =
    sections
      .filter((section) => section.getBoundingClientRect().top <= 140)
      .at(-1) || sections[0];
  links.forEach((link) =>
    link.classList.toggle("current", link.hash === "#" + current.id),
  );
}
addEventListener("scroll", updateNavigation, { passive: true });
updateNavigation();

const mediaQuery = matchMedia("(prefers-reduced-motion: reduce)");
const motionButton = document.querySelector(".motion-switch");
const videos = [...document.querySelectorAll("video")];
const visible = new Set();
let preference = null;
try {
  preference = localStorage.getItem("pinksheets-motion");
} catch {}
function applyMotion() {
  const paused = preference === "pause" || mediaQuery.matches;
  document.documentElement.dataset.paused = String(paused || document.hidden);
  motionButton.textContent = mediaQuery.matches
    ? "Reduced motion"
    : paused
      ? "Resume motion"
      : "Pause motion";
  motionButton.setAttribute("aria-pressed", String(paused));
  motionButton.disabled = mediaQuery.matches;
  videos.forEach((video) => {
    if (paused || document.hidden || !visible.has(video)) video.pause();
    else video.play().catch(() => {});
  });
}
const observer = new IntersectionObserver((entries) => {
  entries.forEach(({ target, isIntersecting }) =>
    isIntersecting ? visible.add(target) : visible.delete(target),
  );
  applyMotion();
});
videos.forEach((video) => observer.observe(video));
motionButton.addEventListener("click", () => {
  preference = preference === "pause" ? "play" : "pause";
  try {
    localStorage.setItem("pinksheets-motion", preference);
  } catch {}
  applyMotion();
});
mediaQuery.addEventListener("change", applyMotion);
document.addEventListener("visibilitychange", applyMotion);
applyMotion();
