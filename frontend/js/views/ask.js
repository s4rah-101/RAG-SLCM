// Ask your notes: grounded Q&A on ruled paper, with sources pinned in the margin.
import { api } from "../api.js";
import { $, $$, esc, highlight, icon, md, showSource, toast, writing } from "../ui.js";

const STYLES = [["default", "Standard"], ["simple", "Explain simply"], ["exam", "Exam answer"], ["bullets", "Bullet notes"]];
const threads = {}; // per-course conversation, kept while the tab is open

export default function ask(root, ctx) {
  if (!ctx.course.docs.length) {
    root.innerHTML = `<div class="card pad empty"><span class="hand">Nothing to read yet.</span><p class="muted">Upload notes on the Desk first.</p><a class="btn primary" href="#/home">Go to Desk</a></div>`;
    return;
  }
  const thread = (threads[ctx.courseId] ||= []);
  let style = "default";
  let activeSources = [];
  let activeQuery = "";
  const terms = ctx.course.keyterms.map((t) => t.term);
  const suggestions = [
    terms[0] && `What is ${terms[0]}?`,
    terms[1] && terms[2] && `Difference between ${terms[1]} and ${terms[2]}?`,
    terms[3] && `Explain ${terms[3]} with an example`,
    terms[4] && `Why is ${terms[4]} important?`,
  ].filter(Boolean);

  root.innerHTML = `
    <div class="view-head">
      <div><div class="eyebrow">Ask your notes</div><h1 class="title">Ask anything, <em>get the page number.</em></h1>
      <p class="lede">Every answer is built only from your uploads. Click a <button class="cite" tabindex="-1">1</button> to see the exact passage. If it's not in your notes, it says so.</p></div>
      <button class="btn ghost small" id="clear">${icon("refresh")} New page</button>
    </div>
    <div class="ask-layout">
      <div class="notebook">
        <div class="thread" id="thread"></div>
        <div class="composer">
          <div class="styles"><span class="muted" style="font-size:12.5px;margin-right:4px">Answer style</span>
            <div class="seg" id="styles">${STYLES.map(([k, l]) => `<button data-s="${k}" class="${k === style ? "on" : ""}">${l}</button>`).join("")}</div></div>
          <div class="composer-box">
            <textarea id="q" rows="1" placeholder="Ask about any concept in ${esc(ctx.course.name)}…"></textarea>
            <button class="icon-btn" id="mic" title="Ask by voice">${icon("viva")}</button>
            <button class="btn primary" id="send">${icon("send")}</button>
          </div>
        </div>
      </div>
      <aside class="margin" id="margin"></aside>
    </div>`;

  const threadEl = $("#thread", root);
  const marginEl = $("#margin", root);
  const q = $("#q", root);

  function renderMargin() {
    if (!activeSources.length) {
      marginEl.innerHTML = `<div class="margin-head"><span class="hand">margin notes</span></div>
        <p class="muted" style="font-size:13.5px">Sources for the latest answer show up here, with your search words highlighted.</p>`;
      return;
    }
    marginEl.innerHTML = `<div class="margin-head"><span class="hand">margin notes</span><span class="muted" style="font-size:12px">${activeSources.length} sources</span></div>` +
      activeSources.map((s) => `
        <div class="source-note" id="src-${s.n}">
          <span class="n">${s.n}</span>
          <div class="where">${icon("book").replace("<svg", '<svg style="width:13px;height:13px;flex:none"')}<span>${esc(s.doc)} · <b>${esc(s.loc)}</b></span></div>
          <div class="txt">${highlight(s.snippet, activeQuery)}…</div>
          <button class="more" data-open="${s.n}">Read full passage →</button>
        </div>`).join("");
    $$("[data-open]", marginEl).forEach((b) => b.addEventListener("click", () =>
      showSource(ctx.courseId, activeSources.find((s) => s.n == b.dataset.open), activeQuery)));
  }

  function renderThread() {
    if (!thread.length) {
      threadEl.innerHTML = `<div style="margin-top:10px"><span class="hand" style="font-size:26px">Try asking…</span>
        <div class="suggest">${suggestions.map((s) => `<button data-sg="${esc(s)}">${esc(s)}</button>`).join("")}</div></div>`;
      $$("[data-sg]", threadEl).forEach((b) => b.addEventListener("click", () => send(b.dataset.sg)));
      return;
    }
    threadEl.innerHTML = thread.map((m, i) => m.role === "user"
      ? `<div class="msg-q"><div class="bubble">${esc(m.content)}</div></div>`
      : `<div class="msg-a" data-i="${i}"><span class="who">ans.</span>
          <div class="body ${m.grounded === false ? "guard" : ""}">${m.pending ? writing() : md(m.content)}</div>
          ${m.pending ? "" : meta(m)}</div>`).join("");
    $$(".msg-a", threadEl).forEach((el) => {
      const m = thread[el.dataset.i];
      $$(".cite", el).forEach((b) => b.addEventListener("click", () => {
        activeSources = m.citations || []; activeQuery = m.query; renderMargin();
        const note = $(`#src-${b.dataset.n}`, marginEl);
        if (note) { note.scrollIntoView({ behavior: "smooth", block: "nearest" }); note.classList.remove("flash"); void note.offsetWidth; note.classList.add("flash"); }
      }));
    });
    threadEl.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "end" });
  }

  function meta(m) {
    if (m.mode === "guard") return `<div class="answer-meta">🛡️ Hallucination guard · grounding ${Math.round(m.confidence * 100)}%</div>`;
    const pct = Math.round(m.confidence * 100);
    const cls = pct >= 70 ? "" : pct >= 45 ? "mid" : "low";
    return `<div class="answer-meta"><span>Grounding</span><span class="meter ${cls}"><i style="width:${pct}%"></i></span><b>${pct}%</b>
      <span>·</span><span class="tag">${m.mode === "ai" ? "AI · cited" : "Extractive · offline"}</span><span>· ${m.citations.length} sources</span></div>`;
  }

  async function send(text) {
    const question = (text ?? q.value).trim();
    if (!question) return;
    q.value = ""; q.style.height = "";
    const history = thread.filter((m) => !m.pending).map((m) => ({ role: m.role, content: m.content }));
    thread.push({ role: "user", content: question });
    const pending = { role: "assistant", pending: true };
    thread.push(pending);
    renderThread();
    try {
      const r = await api.ask(ctx.courseId, question, history, style);
      Object.assign(pending, { pending: false, content: r.answer, citations: r.citations, confidence: r.confidence, grounded: r.grounded, mode: r.mode, query: question });
      activeSources = r.citations; activeQuery = question;
      renderMargin();
    } catch (e) {
      Object.assign(pending, { pending: false, content: `⚠️ ${e.message}`, citations: [], confidence: 0, mode: "guard", grounded: false });
    }
    renderThread();
  }

  $("#send", root).addEventListener("click", () => send());
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
  q.addEventListener("input", () => { q.style.height = "auto"; q.style.height = Math.min(q.scrollHeight, 160) + "px"; });
  $("#styles", root).addEventListener("click", (e) => {
    const b = e.target.closest("[data-s]"); if (!b) return;
    style = b.dataset.s;
    $$("#styles button", root).forEach((x) => x.classList.toggle("on", x === b));
  });
  $("#clear", root).addEventListener("click", () => { thread.length = 0; activeSources = []; renderThread(); renderMargin(); });

  // Voice question (Web Speech API, works in Chrome/Edge)
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = $("#mic", root);
  if (!SR) mic.remove();
  else {
    let rec = null;
    mic.addEventListener("click", () => {
      if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = "en-IN"; rec.interimResults = true;
      mic.classList.add("mic-btn", "on");
      rec.onresult = (e) => { q.value = [...e.results].map((r) => r[0].transcript).join(""); };
      rec.onend = () => { mic.classList.remove("on"); rec = null; if (q.value.trim()) send(); };
      rec.onerror = (e) => toast(`Mic: ${e.error}`, "error");
      rec.start();
    });
  }

  const last = [...thread].reverse().find((m) => m.citations?.length);
  if (last) { activeSources = last.citations; activeQuery = last.query; }
  renderThread();
  renderMargin();
  if (ctx.params.q) { history.replaceState(null, "", "#/ask"); send(ctx.params.q); }
  else q.focus();
}
