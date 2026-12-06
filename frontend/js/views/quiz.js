// MCQ quiz: setup -> one question at a time with instant feedback -> results & review.
import { api } from "../api.js";
import { emptyCourse } from "./home.js";
import { packPart } from "../pack.js";
import { chosenDocIds, mountSourcePicker, sourcePickerHTML } from "../sources.js";
import { $, $$, animateRings, esc, icon, ring, showSource, sourceLabel, toast } from "../ui.js";
import { burst } from "../motion.js";

const LETTERS = ["A", "B", "C", "D"];

export default function quiz(root, ctx) {
  if (!ctx.course.docs.length) {
    return emptyCourse(root);
  }
  let opts = { count: 10, difficulty: "medium", topic: ctx.params.topic || "" };
  let questions = [], answers = [], i = 0;

  function setup() {
    root.innerHTML = `
      <div class="view-head"><div><a class="back" href="#/practice">← Practice</a><h1 class="title">MCQ <em>quiz.</em></h1>
        <p class="lede">Choose how many questions and go. <b>Hard</b> uses look-alike options from related concepts.</p></div></div>
      <div class="card pad setup">
        ${sourcePickerHTML(ctx)}
        <div class="field"><label>Questions: <b id="cv">${opts.count}</b></label><input type="range" id="count" min="5" max="20" value="${opts.count}"></div>
        <div class="field"><label>Difficulty</label><div class="seg" id="diff">${["easy", "medium", "hard"].map((d) => `<button data-d="${d}" class="${d === opts.difficulty ? "on" : ""}">${d[0].toUpperCase() + d.slice(1)}</button>`).join("")}</div></div>
        <div class="field"><label for="topic">Focus topic (optional)</label><input class="input" id="topic" list="topics" placeholder="Whole course" value="${esc(opts.topic)}">
          <datalist id="topics">${ctx.course.keyterms.map((t) => `<option value="${esc(t.term)}">`).join("")}</datalist></div>
        <button class="btn primary" id="go">${icon("sparkle")} Start quiz</button>
      </div>
      <div class="card pad empty" style="margin-top:18px"><span class="hand">Tip</span><p class="muted">Use keys <span class="kbd">1</span>–<span class="kbd">4</span> to answer and <span class="kbd">Enter</span> for the next question.</p></div>`;
    $("#count", root).addEventListener("input", (e) => { opts.count = +e.target.value; $("#cv", root).textContent = opts.count; });
    $("#diff", root).addEventListener("click", (e) => {
      const b = e.target.closest("[data-d]"); if (!b) return;
      opts.difficulty = b.dataset.d; $$("#diff button", root).forEach((x) => x.classList.toggle("on", x === b));
    });
    mountSourcePicker(root, ctx);
    $("#go", root).addEventListener("click", start);
  }

  async function start() {
    opts.topic = $("#topic", root)?.value.trim() ?? opts.topic;
    opts.doc_ids = chosenDocIds(ctx);
    root.innerHTML = `<div class="quiz-wrap"><div class="card qcard"><div class="skeleton" style="height:24px;width:40%;margin-bottom:18px"></div>
      <div class="skeleton" style="height:60px;margin-bottom:20px"></div>${"<div class='skeleton' style='height:52px;margin-bottom:10px'></div>".repeat(4)}</div></div>`;
    try {
      ({ questions } = await api.mcq(ctx.courseId, opts));
      answers = []; i = 0;
      if (questions.length < opts.count) toast(`Your notes supported ${questions.length} good questions`);
      show();
    } catch (e) { toast(e.message, "error"); setup(); }
  }

  function show() {
    const q = questions[i];
    const answered = answers[i] !== undefined;
    root.innerHTML = `
      <div class="quiz-wrap">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <span class="eyebrow">Question ${i + 1} of ${questions.length}</span>
          <span class="muted" style="font-size:13px">${answers.filter((a, k) => a === questions[k].answer_index).length} correct so far</span></div>
        <div class="progress-bar"><i style="width:${((i + (answered ? 1 : 0)) / questions.length) * 100}%"></i></div>
        <div class="card qcard">
          <div class="qhead"><span class="tag">${esc(q.bloom)}</span><span class="chip">${esc(q.topic)}</span></div>
          <p class="stem">${esc(q.question)}</p>
          <div class="options">${q.options.map((o, k) => {
            let cls = "";
            if (answered) cls = k === q.answer_index ? "correct" : k === answers[i] ? "wrong" : "";
            return `<button class="opt ${cls}" data-k="${k}" ${answered ? "disabled" : ""}><span class="key">${LETTERS[k]}</span><span>${esc(o)}</span></button>`;
          }).join("")}</div>
          ${answered ? `<div class="explain"><span class="hand">${answers[i] === q.answer_index ? "Nice!" : "Not quite."}</span>${esc(q.explanation)}
            ${q.source ? `<div style="margin-top:8px"><button class="btn small ghost" id="src">${icon("book")} ${sourceLabel(q.source)}</button></div>` : ""}</div>` : ""}
          <div class="qfoot">
            <button class="btn ghost small" id="quit">End quiz</button>
            ${answered ? `<button class="btn primary" id="next">${i + 1 < questions.length ? "Next question" : "See results"} ${icon("arrow")}</button>` : '<span class="muted" style="font-size:13px">Press <span class="kbd">1</span>–<span class="kbd">4</span></span>'}
          </div>
        </div>
      </div>`;
    $$(".opt", root).forEach((b) => b.addEventListener("click", () => choose(+b.dataset.k)));
    $("#next", root)?.addEventListener("click", next);
    $("#quit", root).addEventListener("click", finish);
    $("#src", root)?.addEventListener("click", () => showSource(ctx.courseId, q.source, q.topic));
  }

  function choose(k) { if (answers[i] !== undefined) return; answers[i] = k; show(); }
  function next() { if (answers[i] === undefined) return; if (i + 1 < questions.length) { i++; show(); } else finish(); }

  async function finish() {
    const done = questions.map((q, k) => ({ q, a: answers[k] })).filter((x) => x.a !== undefined);
    if (!done.length) return setup();
    const right = done.filter((x) => x.a === x.q.answer_index).length;
    const pct = right / done.length;
    api.record(ctx.courseId, done.map((x) => ({ topic: x.q.topic, correct: x.a === x.q.answer_index, kind: "quiz" }))).catch(() => {});
    const wrong = done.filter((x) => x.a !== x.q.answer_index);
    root.innerHTML = `
      <div class="quiz-wrap">
        <div class="card result-hero">
          <div class="ring">${ring(pct)}<div class="label"><div><b>${right}/${done.length}</b><small class="muted">${Math.round(pct * 100)}%</small></div></div></div>
          <div><span class="hand">${pct >= 0.8 ? "Exam-ready!" : pct >= 0.5 ? "Getting there." : "Time to revise."}</span>
            <h2 class="sub" style="margin-top:6px">${wrong.length ? `Focus next on: ${[...new Set(wrong.map((x) => x.q.topic))].slice(0, 3).map(esc).join(", ")}` : "Clean sweep. Try Hard mode."}</h2>
            <p class="muted">Results were saved to your Progress page and the Constellation map.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
              <button class="btn primary" id="again">${icon("refresh")} New quiz</button>
              ${wrong.length ? `<button class="btn" id="retry">Retry the ${wrong.length} I missed</button>` : ""}
              <a class="btn ghost" href="#/progress">View progress</a></div></div>
        </div>
        <h2 class="sub" style="margin:26px 0 12px">Review</h2>
        <div class="review-list">${done.map((x) => {
          const ok = x.a === x.q.answer_index;
          return `<div class="review-item"><span class="mark ${ok ? "ok" : "no"}">${ok ? "✓" : "✗"}</span><div>
            <div style="white-space:pre-line;font-weight:500">${esc(x.q.question)}</div>
            <div style="font-size:14px;margin-top:4px">${ok ? "" : `<span style="color:var(--bad)">Your answer: ${esc(x.q.options[x.a])}</span> · `}<span style="color:var(--good)">Correct: ${esc(x.q.options[x.q.answer_index])}</span></div>
            <div class="muted" style="font-size:13px;margin-top:4px">${esc(x.q.explanation)}</div></div></div>`;
        }).join("")}</div>
      </div>`;
    animateRings(root);
    if (pct >= 0.8) setTimeout(() => burst($(".ring", root), 60), 400); // celebrate a great score
    $("#again", root).addEventListener("click", setup);
    $("#retry", root)?.addEventListener("click", () => { questions = wrong.map((x) => x.q); answers = []; i = 0; show(); });
  }

  const onKey = (e) => {
    if (!questions.length || e.target.matches("input, textarea")) return;
    const k = "1234".indexOf(e.key) >= 0 ? "1234".indexOf(e.key) : "abcd".indexOf(e.key.toLowerCase());
    if (k >= 0 && $(".opt", root) && answers[i] === undefined) choose(k);
    else if (e.key === "Enter" && $("#next", root)) next();
  };
  document.addEventListener("keydown", onKey);
  ctx.onLeave(() => document.removeEventListener("keydown", onKey));

  // From the study pack on Home: the 10 questions made right after upload.
  async function startPack() {
    root.innerHTML = `<div class="quiz-wrap"><div class="card pad"><div class="uploading"><span class="spin"></span> Getting your study pack ready…</div></div></div>`;
    try {
      ({ questions } = await packPart(ctx.courseId, "mcqs"));
      answers = []; i = 0;
      show();
    } catch (e) { toast(e.message, "error"); setup(); }
  }

  if (ctx.params.pack) startPack(); else if (ctx.params.topic) start(); else setup();
}
