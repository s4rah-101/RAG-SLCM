// Motion: every animation in the app lives here, built on GSAP (loaded from a CDN in index.html).
//
//   initMotion()      once at start: moving aurora, cursor light, card spotlight, magnetic
//                     buttons, 3D tilt on tiles, scroll bar, and an observer that animates
//                     anything the screens add later (answers, quiz questions, toasts, modals).
//   enter(root)       after a screen renders: headline words rise in, then cards stagger in,
//                     numbers count up and bars grow.
//   moveTabInk(nav)   slides the highlight pill to the active tab.
//   switchTheme(fn)   circular "ink spreading" reveal when switching light/dark.
//
// If GSAP fails to load, or the user prefers reduced motion, every function quietly does
// nothing and the app works exactly the same, just without animation.

const gsap = () => window.gsap;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const on = () => !!gsap() && !reduced();
const fine = () => matchMedia("(pointer: fine)").matches; // a mouse, not a touch screen

const animated = new WeakSet(); // elements already animated in, so they aren't animated twice
let seen = new Set();           // keys of re-rendered items (e.g. pack tiles) shown on this screen

// What rises in when a screen opens (outermost matches only), and what animates when added later.
const ENTER = [".hand", ".lede", ".askbar", ".ai-banner", ".try", ".back", ".view-head > *", ".page-head > *",
  ".card", ".tile", ".mode", ".dropzone", ".steps li", ".kpi", ".sheet", ".deck", ".notebook", ".margin",
  ".exam-controls", ".onboard > .link", ".welcome > .btn"].join(",");
const LATER = [".msg-q", ".msg-a", ".qcard", ".source-note", ".review-item", ".grade", ".explain", ".tile",
  ".result-hero", ".flip", ".suggest button", ".pack-points li", ".uploading"].join(",");
const COUNT = ".kpi b, .ring .label b, .mini-progress b, .dial .label b, .session-stats b";
const BARS = ".bar i, .meter i, .progress-bar i, .blueprint i";

// ------------------------------------------------------------------ once, at start
export function initMotion() {
  if (!on()) return;
  const g = gsap();
  g.defaults({ ease: "power3.out", duration: 0.7 });
  driftAurora();
  if (fine()) { cursorLight(); spotlight(); magnetic(); tilt(); }
  scrollBar();
  watch();
}

function driftAurora() {
  const g = gsap();
  document.querySelectorAll(".backdrop .blob").forEach((b, i) => {
    const wander = () => g.to(b, {
      x: g.utils.random(-140, 140), y: g.utils.random(-100, 120), scale: g.utils.random(0.85, 1.25),
      duration: g.utils.random(9, 15), ease: "sine.inOut", onComplete: wander,
    });
    g.from(b, { opacity: 0, scale: 0.6, duration: 2.2, delay: i * 0.25, ease: "power2.out" });
    wander();
  });
  // the whole sky leans a little towards the mouse
  const sky = document.querySelector(".backdrop");
  if (!sky || !fine()) return;
  const x = g.quickTo(sky, "x", { duration: 2, ease: "power3.out" });
  const y = g.quickTo(sky, "y", { duration: 2, ease: "power3.out" });
  addEventListener("pointermove", (e) => { x((e.clientX / innerWidth - 0.5) * -30); y((e.clientY / innerHeight - 0.5) * -30); });
}

function cursorLight() {
  const g = gsap(), el = document.querySelector(".cursor-glow");
  if (!el) return;
  const x = g.quickTo(el, "x", { duration: 0.6 }), y = g.quickTo(el, "y", { duration: 0.6 });
  let shown = false;
  addEventListener("pointermove", (e) => {
    x(e.clientX); y(e.clientY);
    if (!shown) { shown = true; g.to(el, { opacity: 1, duration: 1 }); }
  });
  document.addEventListener("pointerleave", () => { shown = false; g.to(el, { opacity: 0 }); });
}

// Cards light up where the pointer is (CSS reads --mx / --my).
function spotlight() {
  addEventListener("pointermove", (e) => {
    const el = e.target.closest?.(".card, .sticker, .tile, .mode");
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  }, { passive: true });
}

// Main buttons lean towards the pointer, then spring back.
function magnetic() {
  const g = gsap(), SEL = ".btn.primary, .btn.pen, .account-btn, .brand-mark, #theme-toggle, .dropzone .big-icon";
  document.addEventListener("pointermove", (e) => {
    const el = e.target.closest?.(SEL);
    if (!el) return;
    const r = el.getBoundingClientRect();
    g.to(el, { x: (e.clientX - r.left - r.width / 2) * 0.25, y: (e.clientY - r.top - r.height / 2) * 0.3, duration: 0.4 });
  }, { passive: true });
  document.addEventListener("pointerout", (e) => {
    const el = e.target.closest?.(SEL);
    if (el && !el.contains(e.relatedTarget)) g.to(el, { x: 0, y: 0, duration: 0.9, ease: "elastic.out(1, .4)" });
  });
}

// Tiles and practice cards tilt in 3D under the pointer.
function tilt() {
  const g = gsap(), SEL = ".tile, .mode";
  document.addEventListener("pointermove", (e) => {
    const el = e.target.closest?.(SEL);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
    g.to(el, { rotateY: px * 10, rotateX: -py * 10, y: -4, transformPerspective: 900, duration: 0.5 });
  }, { passive: true });
  document.addEventListener("pointerout", (e) => {
    const el = e.target.closest?.(SEL);
    if (el && !el.contains(e.relatedTarget)) g.to(el, { rotateX: 0, rotateY: 0, y: 0, duration: 0.8, ease: "elastic.out(1, .5)" });
  });
}

function scrollBar() {
  const g = gsap(), bar = document.querySelector(".scroll-bar");
  if (!bar) return;
  const set = g.quickTo(bar, "scaleX", { duration: 0.3, ease: "power2.out" });
  const update = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    set(max > 40 ? scrollY / max : 0);
  };
  addEventListener("scroll", update, { passive: true });
  addEventListener("hashchange", () => setTimeout(update, 50));
}

// Animate what screens add after they first render, and react to quiz answers.
function watch() {
  const view = document.getElementById("view");
  if (view) {
    new MutationObserver((records) => {
      const added = [];
      for (const r of records) {
        if (r.type === "attributes") { answerFeedback(r.target); continue; }
        r.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          if (n.matches(LATER)) added.push(n);
          n.querySelectorAll?.(LATER).forEach((m) => added.push(m));
          // the quiz redraws its card when you answer: play the right/wrong effect on the new options
          n.querySelectorAll?.(".opt.correct, .opt.wrong").forEach((o) => requestAnimationFrame(() => answerFeedback(o)));
        });
      }
      later(added);
    }).observe(view, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  }
  const toasts = document.getElementById("toasts");
  if (toasts) new MutationObserver((rs) => rs.forEach((r) => r.addedNodes.forEach((t) =>
    gsap().from(t, { x: 60, opacity: 0, scale: 0.9, duration: 0.6, ease: "back.out(1.6)" })))).observe(toasts, { childList: true });
  const modals = document.getElementById("modal-root");
  if (modals) new MutationObserver(() => {
    const bd = modals.querySelector(".modal-backdrop:not([data-in])");
    if (!bd) return;
    bd.dataset.in = "1";
    gsap().from(bd, { opacity: 0, duration: 0.3, ease: "power1.out" });
    gsap().from(bd.firstElementChild, { y: 30, scale: 0.94, opacity: 0, duration: 0.55, ease: "back.out(1.4)" });
  }).observe(modals, { childList: true });
}

function later(els) {
  const g = gsap();
  const fresh = els.filter((el) => {
    if (animated.has(el) || !el.isConnected) return false;
    // Redrawn copies of something already shown (a pack tile, the same quiz question) don't animate again.
    const key = el.matches(".tile") ? `tile:${el.getAttribute("href")}`
      : el.matches(".qcard") ? `q:${el.querySelector(".stem")?.textContent}` : null;
    if (key && seen.has(key)) return false;
    if (key) seen.add(key);
    animated.add(el);
    return true;
  });
  if (!fresh.length) return;
  fresh.forEach((el) => {
    if (el.matches(".msg-q")) g.from(el, { x: 40, opacity: 0, scale: 0.96, duration: 0.5, ease: "back.out(1.5)" });
    else if (el.matches(".qcard, .flip")) g.from(el, { x: 70, rotate: 2, opacity: 0, duration: 0.6, ease: "power4.out", clearProps: "transform" });
    else if (el.matches(".source-note")) g.from(el, { x: 30, opacity: 0, duration: 0.5, delay: 0.05 * [...el.parentNode.children].indexOf(el) });
    else g.from(el, { y: 18, opacity: 0, duration: 0.55, delay: 0.04 * fresh.indexOf(el), clearProps: "transform" });
  });
  fresh.forEach((el) => { countUp(el); growBars(el); });
}

// ------------------------------------------------------------------ after each screen renders
export function enter(root) {
  seen = new Set();
  if (!on() || !root) return;
  const g = gsap();
  root.querySelectorAll(".tile").forEach((t) => seen.add(`tile:${t.getAttribute("href")}`));
  root.querySelectorAll(".qcard").forEach((q) => seen.add(`q:${q.querySelector(".stem")?.textContent}`));
  const tl = g.timeline();
  const title = root.querySelector("h1.title");
  if (title) {
    splitWords(title);
    tl.from(title.querySelectorAll(".w"), { yPercent: 80, rotate: 5, opacity: 0, duration: 0.9, stagger: 0.07, ease: "expo.out" }, 0);
  }
  const all = [...root.querySelectorAll(ENTER)].filter((el) => !el.closest("h1.title"));
  const outer = all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
  outer.forEach((el) => animated.add(el));
  root.querySelectorAll(LATER).forEach((el) => animated.add(el));
  tl.from(outer, { y: 26, opacity: 0, duration: 0.8, stagger: { each: 0.06, amount: 0.6 }, ease: "power3.out", clearProps: "transform" }, title ? 0.15 : 0);
  countUp(root);
  growBars(root);
  floatIcon(root);
}

// Wrap each word of a headline in a span (keeping <em> as one piece) so the words can rise in.
function splitWords(h) {
  if (h.dataset.split) return;
  h.dataset.split = "1";
  [...h.childNodes].forEach((n) => {
    if (n.nodeType === 3) {
      const frag = document.createDocumentFragment();
      n.textContent.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) frag.append(part);
        else { const s = document.createElement("span"); s.className = "w"; s.textContent = part; frag.append(s); }
      });
      n.replaceWith(frag);
    } else if (n.nodeType === 1) n.classList.add("w");
  });
}

// "85%" -> counts 0..85; "7/10" -> counts 0..7 and keeps "/10".
function countUp(root) {
  const g = gsap();
  const els = root.matches?.(COUNT) ? [root] : [...root.querySelectorAll(COUNT)];
  els.forEach((el) => {
    const m = el.textContent.match(/^(\D*)(\d+(?:\.\d+)?)(.*)$/s);
    if (!m || el.children.length) return;
    const [, pre, num, post] = m, target = parseFloat(num), dec = num.includes(".") ? num.split(".")[1].length : 0;
    const o = { v: 0 };
    g.to(o, { v: target, duration: 1.4, ease: "power2.out", onUpdate: () => { el.textContent = pre + o.v.toFixed(dec) + post; } });
  });
}

function growBars(root) {
  const els = root.matches?.(BARS) ? [root] : [...root.querySelectorAll(BARS)];
  if (els.length) gsap().from(els, { scaleX: 0, transformOrigin: "0% 50%", duration: 1.2, stagger: 0.04, ease: "expo.out", clearProps: "transform" });
}

function floatIcon(root) {
  const icon = root.querySelector(".dropzone .big-icon");
  if (icon) gsap().to(icon, { y: -8, rotate: -4, duration: 1.8, ease: "sine.inOut", yoyo: true, repeat: -1 });
}

// ------------------------------------------------------------------ quiz feedback
function answerFeedback(el) {
  if (!el.matches?.(".opt") || el.dataset.fx) return;
  if (el.classList.contains("wrong")) {
    el.dataset.fx = "1";
    gsap().fromTo(el, { x: -10 }, { x: 0, duration: 0.6, ease: "elastic.out(1.2, .25)" });
  } else if (el.classList.contains("correct")) {
    el.dataset.fx = "1";
    gsap().fromTo(el, { scale: 0.97 }, { scale: 1, duration: 0.7, ease: "elastic.out(1.1, .35)" });
    if (el.closest(".options")?.querySelector(".wrong") == null) burst(el);
  }
}

// A small burst of highlighter-coloured confetti from an element.
export function burst(el, count = 26) {
  if (!on() || !el) return;
  const g = gsap(), r = el.getBoundingClientRect();
  const colors = ["#d7ff3a", "#2fd3ff", "#a597ff", "#ff8ad8", "#4ff0b0"];
  for (let i = 0; i < count; i++) {
    const p = document.createElement("i");
    const size = g.utils.random(5, 10);
    Object.assign(p.style, {
      position: "fixed", left: `${r.left + r.width * g.utils.random(0.2, 0.8)}px`, top: `${r.top + r.height / 2}px`, width: `${size}px`,
      height: `${size * g.utils.random(0.4, 1)}px`, background: colors[i % colors.length], borderRadius: "2px", zIndex: 200, pointerEvents: "none",
    });
    document.body.append(p);
    g.to(p, {
      x: g.utils.random(-160, 160), y: g.utils.random(-170, -40), rotate: g.utils.random(-360, 360), duration: g.utils.random(0.7, 1.1), ease: "power3.out",
      onComplete: () => g.to(p, { y: "+=120", opacity: 0, duration: 0.7, ease: "power1.in", onComplete: () => p.remove() }),
    });
  }
}

// ------------------------------------------------------------------ nav pill
let inkAt = null; // last { x, width } of the pill, so the next screen slides from there
export function moveTabInk(nav) {
  if (!nav) return;
  let ink = nav.querySelector(".tab-ink");
  if (!ink) { ink = document.createElement("span"); ink.className = "tab-ink"; nav.prepend(ink); }
  if (!nav.dataset.watched) { // re-measure whenever the tab bar changes size (window resize, phone layout, fonts)
    nav.dataset.watched = "1";
    new ResizeObserver(() => requestAnimationFrame(replaceInk)).observe(nav);
  }
  const a = nav.querySelector("a.active");
  if (!a) { ink.style.opacity = 0; return; }
  nav.classList.add("has-ink");
  const to = { x: a.offsetLeft, width: a.offsetWidth };
  if (!on()) { Object.assign(ink.style, { transform: `translateX(${to.x}px)`, width: `${to.width}px`, opacity: 1 }); inkAt = to; return; }
  gsap().fromTo(ink, { x: inkAt?.x ?? to.x, width: inkAt?.width ?? to.width, opacity: 1 }, { ...to, duration: 0.6, ease: "expo.out" });
  inkAt = to;
}
function replaceInk() { inkAt = null; moveTabInk(document.getElementById("nav")); }
document.fonts?.ready.then(replaceInk); // tab widths change once the web fonts arrive

// ------------------------------------------------------------------ theme switch
export function switchTheme(apply, from) {
  if (!document.startViewTransition || reduced()) return apply();
  const r = from?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : innerWidth / 2, y = r ? r.top + r.height / 2 : 0;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(apply).ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)", pseudoElement: "::view-transition-new(root)" });
  }).catch(() => {});
}

// ------------------------------------------------------------------ login page
export function introLogin() {
  if (!on()) return;
  const g = gsap();
  driftAurora();
  if (fine()) { cursorLight(); spotlight(); magnetic(); }
  if (!document.querySelector(".login-wrap")) return;
  g.timeline()
    .from(".pitch .brand-mark", { scale: 0, rotate: -180, duration: 1, ease: "back.out(1.7)" })
    .from(".pitch .brand-text, .pitch .hand, .pitch .lede", { y: 16, opacity: 0, stagger: 0.08, duration: 0.6 }, 0.25)
    .from(".feats .chip", { y: 20, opacity: 0, scale: 0.8, stagger: 0.06, duration: 0.6, ease: "back.out(2)", clearProps: "transform" }, 0.6)
    .from(".demo", { y: 40, opacity: 0, rotate: -2, duration: 1, clearProps: "transform" }, 0.8)
    .from(".demo .q", { x: 30, opacity: 0, duration: 0.5, ease: "back.out(1.6)" }, 1.2)
    .from(".demo .a", { y: 10, opacity: 0, duration: 0.6 }, 1.5)
    .from(".demo .cite", { scale: 0, duration: 0.5, ease: "back.out(3)" }, 1.9);
  const title = document.querySelector(".pitch h1.title");
  if (title) { splitWords(title); g.from(title.querySelectorAll(".w"), { yPercent: 90, opacity: 0, rotate: 6, stagger: 0.08, duration: 0.9, ease: "expo.out", delay: 0.3 }); }
  g.from(".login form, .login .switch", { y: 40, opacity: 0, duration: 1, stagger: 0.12, delay: 0.4, clearProps: "transform" });
  g.to(".demo", { y: -10, duration: 3, ease: "sine.inOut", yoyo: true, repeat: -1, delay: 2 }); // gently floats
}
