// Home: ask straight away, jump into practice, manage your files.
// An empty course shows a 3-step onboarding with one big upload area instead.
import { api } from "../api.js";
import { $, $$, esc, hlFor, icon, modal, toast } from "../ui.js";
import { deleteCurrentCourse, renameCourseModal } from "../app.js";

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? "Up late?" : h < 12 ? "Good morning." : h < 17 ? "Good afternoon." : "Good evening.";
};

// Shown by other screens when the course has no files yet.
export function emptyCourse(root) {
  root.innerHTML = `<div class="welcome small"><span class="hand">Nothing to study yet</span>
    <p class="lede">Add your lecture slides on Home first. It takes a few seconds.</p>
    <a class="btn primary big" href="#/home">${icon("upload")} Add notes</a></div>`;
}

export default async function home(root, ctx) {
  const c = ctx.course;
  if (!c.docs.length) return onboarding(root, ctx);
  const prog = await api.progress(ctx.courseId).catch(() => null);
  const terms = c.keyterms.map((t) => t.term);
  const tries = [terms[0] && `What is ${terms[0]}?`, terms[1] && `Explain ${terms[1]} with an example`, terms[2] && `Why is ${terms[2]} important?`].filter(Boolean);

  root.innerHTML = `
    <section class="home-hero">
      <span class="hand">${esc(c.emoji)} ${greeting()}</span>
      <h1 class="title">What shall we <em>study today?</em></h1>
      <p class="lede">Ask anything about <span class="hl">${esc(c.name)}</span>. Answers come only from your ${c.docs.length} file${c.docs.length > 1 ? "s" : ""}, with page numbers.</p>
      <form class="askbar sticker" id="askbar">
        ${icon("ask")}
        <input id="askq" autocomplete="off" placeholder="e.g. ${esc(tries[0] || "Explain the main idea of lecture 1")}" aria-label="Ask a question about your notes">
        <button class="btn primary" type="submit">Ask ${icon("arrow")}</button>
      </form>
      ${ctx.status?.llm?.online ? "" : `<button class="ai-banner" id="connect">${icon("sparkle")}<span><b>Connect your AI key</b> to get written answers, MCQs and papers. Right now answers are quoted straight from your notes.</span><span class="go">Connect →</span></button>`}
      ${tries.length ? `<div class="try"><span class="muted">Try</span>${tries.map((t) => `<button class="chip" data-try="${esc(t)}">${esc(t)}</button>`).join("")}</div>` : ""}
    </section>

    <div class="tiles">
      ${tile("quiz", "quiz", "MCQ quiz", "Test yourself in 5 minutes", "var(--hl-mint)")}
      ${tile("exam", "paper", "Exam paper", "Mid-Sem or End-Sem + answer key", "var(--hl-pink)")}
      ${tile("cards", "cards", "Flashcards", "Quick revision before class", "var(--hl-yellow)")}
      ${tile("viva", "viva", "Viva voce", "Answer out loud, get a score", "var(--hl-blue)")}
    </div>

    <div class="home-grid">
      <section class="card pad files" id="drop">
        <div class="row-head"><h2 class="sub">Your notes</h2>
          <label class="btn small">${icon("upload")} Add files<input type="file" id="file" multiple accept=".pdf,.pptx,.docx,.txt,.md" hidden></label></div>
        <div id="upload-status"></div>
        <div class="docs">${c.docs.map(docRow).join("")}</div>
        <p class="drop-hint muted">${icon("upload")} Drop PDF, PPTX, DOCX or TXT files anywhere on this card</p>
        <div class="course-actions"><button class="link" id="rename-course">Rename course</button><button class="link danger" id="del-course">Delete this course</button></div>
      </section>
      <section class="card pad">
        <div class="row-head"><h2 class="sub">Key concepts</h2><a class="link" href="#/map">See the map →</a></div>
        <p class="muted" style="margin:0 0 12px">Found in your notes. Tap one to ask about it.</p>
        <div class="concepts">${c.keyterms.slice(0, 18).map((t) => `<button class="chip hl-chip" style="--hl:${hlFor(t.term)}" data-term="${esc(t.term)}">${esc(t.term)}</button>`).join("")}</div>
        ${prog?.attempts ? `<a class="mini-progress" href="#/progress"><b>${Math.round((prog.accuracy || 0) * 100)}%</b> accuracy · <b>${Math.round((prog.coverage || 0) * 100)}%</b> of the syllabus practised <span>→</span></a>` : ""}
      </section>
    </div>`;

  const askq = $("#askq", root);
  $("#askbar", root).addEventListener("submit", (e) => {
    e.preventDefault();
    const q = askq.value.trim();
    if (!q) return askq.focus();
    ctx.go("ask", { q });
  });
  $("#connect", root)?.addEventListener("click", () => ctx.connectAI());
  $$("[data-try]", root).forEach((b) => b.addEventListener("click", () => ctx.go("ask", { q: b.dataset.try })));
  $$("[data-term]", root).forEach((b) => b.addEventListener("click", () => ctx.go("ask", { q: `What is ${b.dataset.term}?` })));

  wireUpload(root, ctx, $("#drop", root));

  $$("[data-del]", root).forEach((b) => b.addEventListener("click", () => {
    const doc = c.docs.find((d) => d.id === b.dataset.del);
    modal(`<h3>Remove “${esc(doc.name)}”?</h3><p class="muted">It won't be used for answers, quizzes or papers any more.</p>
      <div class="modal-actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="yes">Remove file</button></div>`,
    (m, close) => $("#yes", m).addEventListener("click", async () => {
      close();
      await api.deleteDoc(ctx.courseId, doc.id);
      await ctx.refresh();
      toast("File removed");
      home(root, ctx);
    }));
  }));

  $("#rename-course", root).addEventListener("click", () => renameCourseModal());
  $("#del-course", root).addEventListener("click", () => {
    modal(`<h3>Delete “${esc(c.name)}”?</h3><p class="muted">This permanently deletes the course, its ${c.docs.length} files and all practice history. It can't be undone.</p>
      <div class="modal-actions"><button class="btn ghost" data-close>Keep it</button><button class="btn primary danger-fill" id="yes">Delete course</button></div>`,
    (m, close) => $("#yes", m).addEventListener("click", async () => { close(); await deleteCurrentCourse(); toast("Course deleted"); }));
  });
}

// ------------------------------------------------------------ empty course: 3 simple steps
function onboarding(root, ctx) {
  root.innerHTML = `
    <section class="onboard">
      <span class="hand">${esc(ctx.course.emoji)} ${esc(ctx.course.name)}</span>
      <h1 class="title">First, <em>add your notes.</em></h1>
      <p class="lede">Drop in lecture slides or PDFs. Everything else in the app works from them.</p>
      <label class="dropzone sticker" id="drop">
        <input type="file" id="file" multiple accept=".pdf,.pptx,.docx,.txt,.md" hidden>
        <span class="big-icon">${icon("upload")}</span>
        <h3>Drop files here or <u>browse</u></h3>
        <span class="formats">${["PDF", "PPTX", "DOCX", "TXT", "MD"].map((f) => `<span class="tag">${f}</span>`).join("")}</span>
        <div id="upload-status"></div>
      </label>
      <ol class="steps">
        <li><b>1</b><span><strong>Upload</strong>your slides</span></li>
        <li><b>2</b><span><strong>Ask</strong>anything, get page numbers</span></li>
        <li><b>3</b><span><strong>Practise</strong>MCQs, papers, viva</span></li>
      </ol>
      ${ctx.status?.llm?.online ? "" : `<button class="link" id="connect">${icon("sparkle")} Connect your AI key for written answers</button>`}
    </section>`;
  wireUpload(root, ctx, $("#drop", root));
  $("#connect", root)?.addEventListener("click", () => ctx.connectAI());
}

// Upload by file picker or drag-and-drop onto `zone`.
function wireUpload(root, ctx, zone) {
  const input = $("#file", root);
  const upload = async (files) => {
    if (!files.length) return;
    const status = $("#upload-status", root);
    status.innerHTML = `<div class="uploading"><span class="spin"></span> Reading ${files.length} file${files.length > 1 ? "s" : ""}… this can take a few seconds for big PDFs</div>`;
    try {
      const { results } = await api.upload(ctx.courseId, files);
      const ok = results.filter((r) => r.ok);
      results.filter((r) => r.error).forEach((r) => toast(`${r.name}: ${r.error}`, "error"));
      if (ok.length) toast(`Added ${ok.length} file${ok.length > 1 ? "s" : ""} ✓`);
      await ctx.refresh();
      home(root, ctx);
    } catch (e) { status.innerHTML = ""; toast(e.message, "error"); }
  };
  input.addEventListener("change", () => upload([...input.files]));
  ["dragenter", "dragover"].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); if (ev === "drop" || !zone.contains(e.relatedTarget)) zone.classList.remove("drag"); }));
  zone.addEventListener("drop", (e) => upload([...e.dataTransfer.files]));
}

function tile(view, ico, title, sub, hl) {
  return `<a class="tile sticker" href="#/${view}" style="--hl:${hl}"><span class="ico">${icon(ico)}</span><b>${title}</b><small>${sub}</small></a>`;
}

function docRow(d) {
  const kb = d.size > 1e6 ? `${(d.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(d.size / 1e3))} KB`;
  const unit = d.ext === "pptx" ? "slides" : d.ext === "pdf" ? "pages" : "sections";
  return `<div class="doc-row"><span class="ftype ${esc(d.ext)}">${esc(d.ext.toUpperCase())}</span>
    <div class="meta"><b title="${esc(d.name)}">${esc(d.name.replace(/\.[^.]+$/, ""))}</b><small>${d.sections} ${unit} · ${kb}</small></div>
    <button class="icon-btn" data-del="${d.id}" aria-label="Remove ${esc(d.name)}" title="Remove">${icon("trash")}</button></div>`;
}
