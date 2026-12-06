// Exam paper generator: presets, Bloom's blueprint, printable sheet with an answer key in red pen.
import { api } from "../api.js";
import { emptyCourse } from "./home.js";
import { chosenDocIds, mountSourcePicker, sourcePickerHTML } from "../sources.js";
import { $, $$, BLOOM_COLORS, esc, icon, showSource, toast } from "../ui.js";

const saved = {}; // last paper per course

export default async function exam(root, ctx) {
  if (!ctx.course.docs.length) {
    return emptyCourse(root);
  }
  const presets = await api.presets();
  const s = (saved[ctx.courseId] ||= { preset: "mid_sem", institute: "", title: ctx.course.name, topic: "", showKey: false, showBloom: true, paper: null });
  // Show the Mid-Sem paper from the study pack straight away, if it's ready.
  if (!s.paper) s.paper = (await api.pack(ctx.courseId).catch(() => ({}))).paper || null;

  root.innerHTML = `
    <div class="view-head"><div><h1 class="title">Exam <em>paper.</em></h1>
      <p class="lede">Pick a format and get a real-looking question paper from your notes. Turn on the answer key to check yourself.</p></div></div>
    <div class="exam-layout">
      <div class="exam-controls">
        <div class="card pad" style="display:flex;flex-direction:column;gap:10px">
          <div class="eyebrow">Exam type</div>
          ${Object.entries(presets).map(([k, p]) => `<button class="preset ${k === s.preset ? "on" : ""}" data-p="${k}"><span><b>${esc(p.label)}</b><small>${esc(p.duration)}</small></span><span class="marks">${p.marks}</span></button>`).join("")}
        </div>
        <div class="card pad" style="display:flex;flex-direction:column;gap:12px">
          <div class="field"><label>Institute</label><input class="input" id="inst" placeholder="Department of Computer Science" value="${esc(s.institute)}"></div>
          <div class="field"><label>Course title</label><input class="input" id="ctitle" value="${esc(s.title)}"></div>
          <div class="field"><label>Focus topic (optional)</label><input class="input" id="topic" list="ex-topics" placeholder="Whole syllabus" value="${esc(s.topic)}">
            <datalist id="ex-topics">${ctx.course.keyterms.map((t) => `<option value="${esc(t.term)}">`).join("")}</datalist></div>
          ${sourcePickerHTML(ctx)}
          <button class="btn primary" id="gen">${icon("sparkle")} Generate paper</button>
        </div>
        <div class="card pad toggles">
          <label class="switch">Show answer key <input type="checkbox" id="key" ${s.showKey ? "checked" : ""}></label>
          <label class="switch">Show Bloom tags <input type="checkbox" id="bloom" ${s.showBloom ? "checked" : ""}></label>
          <button class="btn" id="print" ${s.paper ? "" : "disabled"}>${icon("print")} Print / Save as PDF</button>
        </div>
      </div>
      <div id="paper-area"></div>
    </div>`;

  const area = $("#paper-area", root);
  mountSourcePicker(root, ctx);

  function renderPaper() {
    const p = s.paper;
    if (!p) {
      area.innerHTML = `<div class="sheet" style="min-height:560px;display:grid;place-items:center;text-align:center">
        <div><div style="font:italic 400 28px var(--serif);color:#999">Your paper will appear here</div>
        <p style="font:14px var(--sans);color:#888">Choose an exam type and press <b>Generate paper</b>.</p></div></div>`;
      return;
    }
    const all = p.sections.flatMap((sec) => sec.questions);
    const counts = {};
    all.forEach((q) => (counts[q.bloom] = (counts[q.bloom] || 0) + q.marks));
    const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
    let n = 0;
    area.innerHTML = `
      <div class="card pad no-print" style="margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px"><b style="font-family:var(--serif);font-size:17px">Blueprint: marks by Bloom level</b>
        <span class="muted" style="font-size:12.5px">${all.length} questions · ${p.mode === "ai" ? "AI-written" : "template generator (offline)"}</span></div>
        <div class="blueprint">${Object.entries(counts).map(([b, m]) => `<i style="width:${(m / total) * 100}%;background:${BLOOM_COLORS[b] || "#ccc"}" title="${b}: ${m} marks"></i>`).join("")}</div>
        <div class="legend">${Object.entries(counts).map(([b, m]) => `<span style="--c:${BLOOM_COLORS[b] || "#ccc"}">${b} · ${Math.round((m / total) * 100)}%</span>`).join("")}</div>
      </div>
      <article class="sheet">
        ${s.showKey ? '<div class="watermark">Answer key ✓</div>' : ""}
        <div class="reg">Reg. No. ${"<span></span>".repeat(9)}</div>
        <div class="inst">${esc(p.header.institute)}</div>
        <div class="exam-name">${esc(p.header.exam)}</div>
        <div class="course">${esc(p.header.course)}</div>
        <div class="meta-row"><span>Time: ${esc(p.header.duration)}</span><span>Max. Marks: ${p.header.max_marks}</span></div>
        <ol class="instructions"><li>Answer as directed in each part.</li><li>Draw neat diagrams wherever necessary.</li><li>Figures to the right indicate full marks.</li></ol>
        ${p.sections.map((sec) => `
          <div class="section-title">${esc(sec.title)}</div>
          <div class="section-ins">${esc(sec.instructions)}</div>
          ${sec.questions.map((q) => { n++; return `
            <div class="q"><span class="num">${n}.</span>
              <span>${esc(q.text)}${s.showBloom ? `<span class="bloom" style="background:${BLOOM_COLORS[q.bloom] || "#eee"}">${esc(q.bloom)}</span>` : ""}</span>
              <span class="mk">[${q.marks}]</span>
              ${s.showKey ? `<div class="key">${q.answer_points?.length ? `<ul>${q.answer_points.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : "Refer to source."}
                ${q.source ? `<button class="src" data-src='${esc(JSON.stringify(q.source))}' style="border:0;background:none;cursor:pointer;padding:0">↳ ${esc(q.source.doc)} · ${esc(q.source.loc)}</button>` : ""}</div>` : ""}
            </div>`; }).join("")}`).join("")}
        <div class="end">*** END OF PAPER ***</div>
      </article>`;
    $$("[data-src]", area).forEach((b) => b.addEventListener("click", () => showSource(ctx.courseId, JSON.parse(b.dataset.src))));
  }

  $$("[data-p]", root).forEach((b) => b.addEventListener("click", () => {
    s.preset = b.dataset.p;
    $$("[data-p]", root).forEach((x) => x.classList.toggle("on", x === b));
  }));
  $("#key", root).addEventListener("change", (e) => { s.showKey = e.target.checked; renderPaper(); });
  $("#bloom", root).addEventListener("change", (e) => { s.showBloom = e.target.checked; renderPaper(); });
  $("#print", root).addEventListener("click", () => window.print());
  $("#gen", root).addEventListener("click", async (e) => {
    s.institute = $("#inst", root).value.trim();
    s.title = $("#ctitle", root).value.trim();
    s.topic = $("#topic", root).value.trim();
    const btn = e.currentTarget;
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Setting the paper…';
    area.innerHTML = `<div class="sheet"><div class="skeleton" style="height:22px;width:60%;margin:0 auto 10px"></div><div class="skeleton" style="height:16px;width:40%;margin:0 auto 30px"></div>${"<div class='skeleton' style='height:18px;margin:14px 0'></div>".repeat(10)}</div>`;
    const print = $("#print", root);
    try {
      s.paper = await api.paper(ctx.courseId, { preset: s.preset, institute: s.institute, course_title: s.title, topic: s.topic, doc_ids: chosenDocIds(ctx) });
      print.disabled = false;
    } catch (err) { toast(err.message, "error"); }
    if (!btn.isConnected) return; // user moved to another tab meanwhile; the paper shows when they come back
    btn.disabled = false; btn.innerHTML = `${icon("refresh")} Regenerate`;
    renderPaper();
  });
  if (s.paper) $("#gen", root).innerHTML = `${icon("refresh")} Regenerate`;
  renderPaper();
}
