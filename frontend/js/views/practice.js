// Practice hub: one friendly page that leads to the three ways of testing yourself.
import { api } from "../api.js";
import { esc, hlFor } from "../ui.js";
import { emptyCourse } from "./home.js";

const MODES = [
  ["quiz", "quiz", "MCQ quiz", "10 quick questions with instant feedback. Hard mode uses tricky look-alike options.", "var(--hl-mint)", "5 min"],
  ["cards", "cards", "Flashcards", "Flip a card, recall the idea, mark it Got it or Again.", "var(--hl-yellow)", "3 min"],
  ["viva", "viva", "Viva voce", "The examiner asks out loud, you answer by voice, and get a score out of 10.", "var(--hl-pink)", "voice"],
];

export default async function practice(root, ctx) {
  if (!ctx.course.docs.length) return emptyCourse(root);
  const prog = await api.progress(ctx.courseId).catch(() => null);
  const weak = (prog?.topics || []).filter((t) => t.level < 0.7).slice(0, 6);

  root.innerHTML = `
    <div class="page-head">
      <h1 class="title">Practice <em>makes permanent.</em></h1>
      <p class="lede">Pick a way to test yourself. Every question comes from your own notes.</p>
    </div>
    <div class="modes">
      ${MODES.map(([view, ico, title, sub, hl, meta]) => `
        <a class="mode sticker" href="#/${view}" style="--hl:${hl}">
          <span class="mode-art">${art(ico)}</span>
          <span class="mode-meta">${meta}</span>
          <b>${title}</b><small>${sub}</small>
          <span class="go">Start →</span>
        </a>`).join("")}
    </div>
    <div class="card pad soft-row">
      <div><h2 class="sub">${weak.length ? "Your weak spots" : "No weak spots yet"}</h2>
        <p class="muted">${weak.length ? "Tap one to drill it with a focused quiz." : "Take a quiz and the topics you miss will show up here."}</p></div>
      <div class="concepts">${weak.map((t) => `<a class="chip hl-chip" style="--hl:${hlFor(t.label)}" href="#/quiz?topic=${encodeURIComponent(t.label)}">${esc(t.label)}</a>`).join("")}
        <a class="chip" href="#/map">✦ Open concept map</a></div>
    </div>`;
}

// Big friendly illustrations for each mode (simple inline SVG, no image files).
function art(kind) {
  const s = 'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"';
  if (kind === "quiz") return `<svg viewBox="0 0 64 64" ${s}><rect x="10" y="10" width="44" height="44" rx="10"/><path d="m22 32 7 7 14-15"/></svg>`;
  if (kind === "cards") return `<svg viewBox="0 0 64 64" ${s}><rect x="8" y="18" width="34" height="38" rx="6" transform="rotate(-10 25 37)"/><rect x="22" y="8" width="34" height="38" rx="6"/><path d="M31 22h16M31 30h10"/></svg>`;
  return `<svg viewBox="0 0 64 64" ${s}><rect x="24" y="8" width="16" height="30" rx="8"/><path d="M14 30a18 18 0 0 0 36 0M32 48v8M24 56h16"/></svg>`;
}
