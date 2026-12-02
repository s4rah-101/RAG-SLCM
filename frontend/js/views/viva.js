// Viva voce: the examiner asks out loud, you answer by voice or typing, and get graded against your notes.
import { api } from "../api.js";
import { $, esc, icon, showSource, toast } from "../ui.js";

export default function viva(root, ctx) {
  if (!ctx.course.docs.length) {
    root.innerHTML = `<div class="card pad empty"><span class="hand">The examiner is waiting…</span><p class="muted">…for some notes. Upload material on the Desk first.</p><a class="btn primary" href="#/home">Go to Desk</a></div>`;
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canSpeak = "speechSynthesis" in window;
  let current = null, rec = null, scores = [], autoRead = true;

  root.innerHTML = `
    <div class="view-head"><div><div class="eyebrow">Oral exam practice</div><h1 class="title">Viva voce, <em>graded honestly.</em></h1>
      <p class="lede">The examiner asks about the concepts you're weakest on. Answer out loud${SR ? "" : " (voice needs Chrome or Edge, so type here)"}. Your answer is checked against your own notes, and you see what you covered and what you missed.</p></div>
      <div class="session-stats" id="stats"></div></div>
    <div class="viva-stage">
      <div class="card examiner">
        <div class="avatar" id="avatar">?</div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="eyebrow">Examiner asks</span><span class="chip" id="term" hidden></span></div>
          <p class="q" id="question">Ready when you are.</p>
          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center">
            <button class="btn primary" id="ask">${icon("sparkle")} Ask me a question</button>
            ${canSpeak ? `<button class="btn ghost small" id="read" hidden>${icon("volume")} Read again</button>
              <label class="switch" style="font-size:13px;gap:8px">Read aloud <input type="checkbox" id="auto" checked></label>` : ""}
            <input class="input" id="topic" list="viva-topics" placeholder="Any topic" style="max-width:200px;padding:7px 10px">
            <datalist id="viva-topics">${ctx.course.keyterms.map((t) => `<option value="${esc(t.term)}">`).join("")}</datalist>
          </div>
        </div>
      </div>
      <div class="card answer-box" id="answer-box" hidden>
        <div class="field"><label for="answer">Your answer</label>
          <textarea class="textarea" id="answer" placeholder="${SR ? "Press the mic and speak, or type…" : "Type your answer…"}"></textarea></div>
        <div class="answer-actions">
          ${SR ? `<button class="btn mic-btn" id="mic">${icon("viva")} <span>Answer by voice</span></button>` : ""}
          <button class="btn primary" id="submit">Submit answer</button>
          <span class="muted" style="font-size:12.5px;margin-left:auto">Aim for 3–5 sentences with key terms.</span>
        </div>
      </div>
      <div id="grade"></div>
    </div>`;

  const avatar = $("#avatar", root);
  const renderStats = () => {
    const avg = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "–";
    $("#stats", root).innerHTML = `<span><b>${scores.length}</b> answered</span><span><b>${avg}</b> avg / 10</span>`;
  };

  function speak(text) {
    if (!canSpeak || !autoRead) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-IN"; u.rate = 1;
    u.onstart = () => avatar.classList.add("speaking");
    u.onend = () => avatar.classList.remove("speaking");
    speechSynthesis.speak(u);
  }

  async function next() {
    const btn = $("#ask", root);
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Thinking…';
    try {
      current = await api.vivaQuestion(ctx.courseId, $("#topic", root).value.trim());
      $("#question", root).textContent = current.question;
      const term = $("#term", root); term.hidden = false; term.textContent = current.term;
      avatar.textContent = "Q";
      $("#answer-box", root).hidden = false;
      $("#answer", root).value = "";
      $("#grade", root).innerHTML = "";
      const read = $("#read", root); if (read) read.hidden = false;
      speak(current.question);
      $("#answer", root).focus();
    } catch (e) { toast(e.message, "error"); }
    btn.disabled = false; btn.innerHTML = `${icon("refresh")} Next question`;
  }

  async function submit() {
    const answer = $("#answer", root).value.trim();
    if (!current) return;
    if (!answer) return toast("Say or type an answer first");
    rec?.stop();
    const btn = $("#submit", root);
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Grading…';
    try {
      const g = await api.vivaGrade(ctx.courseId, { question: current.question, answer, key: current.key, term: current.term, chunks: current.chunks });
      scores.push(g.score); renderStats();
      renderGrade(g);
      speak(g.verdict);
    } catch (e) { toast(e.message, "error"); }
    btn.disabled = false; btn.textContent = "Submit answer";
  }

  function renderGrade(g) {
    const pct = g.score / 10, r = 54, c = 2 * Math.PI * r, arc = c * 0.75;
    const color = g.score >= 8 ? "var(--good)" : g.score >= 5 ? "var(--warn)" : "var(--bad)";
    $("#grade", root).innerHTML = `
      <div class="card grade">
        <div class="dial"><svg viewBox="0 0 130 130"><circle cx="65" cy="65" r="${r}" fill="none" stroke="var(--paper-2)" stroke-width="12" stroke-dasharray="${arc} ${c}" stroke-linecap="round"/>
          <circle id="dial-fg" cx="65" cy="65" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-dasharray="0 ${c}" stroke-linecap="round" style="transition:stroke-dasharray 1s cubic-bezier(.2,.8,.2,1)"/></svg>
          <div class="label"><div><b>${g.score}</b><small>out of 10</small></div></div></div>
        <div>
          <h2 class="sub">${esc(g.verdict)}</h2>
          ${g.covered?.length ? `<div class="eyebrow" style="margin-top:12px">You covered</div><div class="pts">${g.covered.map((p) => `<span class="chip ok">✓ ${esc(p)}</span>`).join("")}</div>` : ""}
          ${g.missed?.length ? `<div class="eyebrow">You missed</div><div class="pts">${g.missed.map((p) => `<span class="chip no">+ ${esc(p)}</span>`).join("")}</div>` : ""}
          <div class="eyebrow" style="margin-bottom:6px">Model answer</div>
          <div class="model-answer">${esc(g.model_answer)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${(g.sources || []).filter((s, k, all) => all.findIndex((x) => x.loc === s.loc) === k).map((s) => `<button class="btn small ghost" data-n="${s.n}">${icon("book")} ${esc(s.loc)}</button>`).join("")}</div>
        </div>
      </div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => { $("#dial-fg", root).style.strokeDasharray = `${arc * pct} ${c}`; }));
    root.querySelectorAll("#grade [data-n]").forEach((b) => b.addEventListener("click", () =>
      showSource(ctx.courseId, g.sources.find((s) => s.n == b.dataset.n), current.term)));
  }

  $("#ask", root).addEventListener("click", next);
  $("#submit", root).addEventListener("click", submit);
  $("#read", root)?.addEventListener("click", () => { const a = autoRead; autoRead = true; speak(current?.question || ""); autoRead = a; });
  $("#auto", root)?.addEventListener("change", (e) => { autoRead = e.target.checked; if (!autoRead) speechSynthesis.cancel(); });

  const mic = $("#mic", root);
  mic?.addEventListener("click", () => {
    if (rec) { rec.stop(); return; }
    speechSynthesis?.cancel();
    const box = $("#answer", root);
    const before = box.value ? box.value + " " : "";
    rec = new SR(); rec.lang = "en-IN"; rec.interimResults = true; rec.continuous = true;
    rec.onresult = (e) => { box.value = before + [...e.results].map((r) => r[0].transcript).join(""); };
    rec.onend = () => { rec = null; mic.classList.remove("on"); avatar.classList.remove("listening"); mic.querySelector("span").textContent = "Answer by voice"; };
    rec.onerror = (e) => toast(`Mic: ${e.error}`, "error");
    rec.start();
    mic.classList.add("on"); avatar.classList.add("listening");
    mic.querySelector("span").textContent = "Stop recording";
  });

  ctx.onLeave(() => { rec?.stop(); if (canSpeak) speechSynthesis.cancel(); });
  renderStats();
  if (ctx.params.topic) { $("#topic", root).value = ctx.params.topic; next(); }
}
