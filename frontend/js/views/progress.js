// Progress: accuracy, syllabus coverage, weakest topics and an activity timeline.
import { api } from "../api.js";
import { $$, esc, icon, timeAgo } from "../ui.js";

const KIND_ICON = { upload: "upload", ask: "ask", quiz: "quiz", paper: "paper", flashcards: "cards", viva: "viva" };

export default async function progress(root, ctx) {
  const p = await api.progress(ctx.courseId);
  const pct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
  const barColor = (l) => (l < 0.45 ? "var(--bad)" : l < 0.7 ? "var(--warn)" : "var(--good)");

  root.innerHTML = `
    <div class="view-head"><div><div class="eyebrow">Progress</div><h1 class="title">How ready <em>are you?</em></h1>
      <p class="lede">Every quiz answer, flashcard and viva answer updates your mastery for that concept. Coverage is the share of the course's concepts you've practised at least once.</p></div></div>
    <div class="kpis">
      <div class="card kpi"><small>Practice attempts</small><b>${p.attempts}</b></div>
      <div class="card kpi"><small>Accuracy</small><b>${pct(p.accuracy)}</b></div>
      <div class="card kpi"><small>Syllabus coverage</small><b>${pct(p.coverage)}</b></div>
      <div class="card kpi"><small>Concepts tracked</small><b>${p.topics.length}</b></div>
    </div>
    <div class="two-col">
      <div class="card pad">
        <h2 class="sub">Weakest first</h2>
        <p class="muted" style="margin:0 0 10px">Tap a topic to drill it with a focused quiz.</p>
        ${p.topics.length ? p.topics.slice(0, 14).map((t) => `
          <div class="topic-row"><button class="btn ghost small" data-topic="${esc(t.label)}" style="justify-content:flex-start;padding-left:0">${esc(t.label)}</button>
            <div class="bar"><i style="width:${t.level * 100}%;background:${barColor(t.level)}"></i></div>
            <span class="muted" style="font-size:12.5px;text-align:right">${t.right}/${t.seen}</span></div>`).join("")
          : `<div class="empty" style="padding:24px"><span class="hand">No practice yet</span><p class="muted">Take a quiz and your topic map fills in here.</p><a class="btn primary" href="#/quiz">Start a quiz</a></div>`}
      </div>
      <div class="grid">
        <div class="card pad">
          <h2 class="sub">Not touched yet</h2>
          <p class="muted" style="margin:0 0 10px">Concepts from your notes you haven't practised.</p>
          <div class="concepts">${p.untouched.length ? p.untouched.map((t) => `<button class="chip" data-topic="${esc(t)}">${esc(t)}</button>`).join("") : '<span class="muted">You have practised every key concept. 🎉</span>'}</div>
        </div>
        <div class="card pad">
          <h2 class="sub">Timeline</h2>
          <div class="timeline">${p.activity.length ? p.activity.slice(0, 10).map((a) => `
            <div class="tl-item"><span class="dot">${icon(KIND_ICON[a.kind] || "sparkle")}</span>
              <div><b style="text-transform:capitalize;font-weight:600">${esc(a.kind)}</b> · ${esc(a.detail)}<small>${timeAgo(a.ts)}</small></div></div>`).join("") : '<p class="muted">No activity yet.</p>'}</div>
        </div>
      </div>
    </div>`;
  $$("[data-topic]", root).forEach((b) => b.addEventListener("click", () => ctx.go("quiz", { topic: b.dataset.topic })));
}
