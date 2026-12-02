// Desk: course overview, uploads, documents, key concepts, quick actions.
import { api } from "../api.js";
import { $, $$, esc, hlFor, icon, modal, toast, timeAgo } from "../ui.js";
import { deleteCurrentCourse } from "../app.js";

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? "Burning the midnight oil" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export default async function home(root, ctx) {
  const c = ctx.course;
  const empty = c.docs.length === 0;
  const prog = empty ? null : await api.progress(ctx.courseId).catch(() => null);
  const mastery = prog?.accuracy != null ? Math.round(prog.accuracy * 100) + "%" : "–";

  root.innerHTML = `
    <section class="hero">
      <div class="card hero-main">
        <span class="hand">${esc(c.emoji)} today's desk</span>
        <div class="eyebrow">${greeting()}</div>
        <h1 class="title">${esc(c.name)}</h1>
        <p class="lede">${empty
          ? "This notebook is empty. Drop in lecture slides, PDFs or notes and every tool here starts working from <span class='hl'>your</span> material."
          : `Everything below is grounded in <span class="hl">${c.docs.length} file${c.docs.length > 1 ? "s" : ""}</span> you uploaded. Ask anything, or let the desk test you.`}</p>
        <div class="stats">
          <div class="stat"><b>${c.docs.length}</b><span>files</span></div>
          <div class="stat"><b>${c.chunks}</b><span>passages indexed</span></div>
          <div class="stat"><b>${c.keyterms.length}</b><span>concepts found</span></div>
          <div class="stat"><b>${mastery}</b><span>practice accuracy</span></div>
        </div>
      </div>
      <label class="dropzone" id="drop">
        <input type="file" id="file" multiple accept=".pdf,.pptx,.docx,.txt,.md" hidden>
        <span class="big-icon">${icon("upload")}</span>
        <h3>Drop lecture slides here</h3>
        <span class="muted">or click to browse · up to 40 MB each</span>
        <span class="formats">${["PDF", "PPTX", "DOCX", "MD", "TXT"].map((f) => `<span class="tag">${f}</span>`).join("")}</span>
        <div id="upload-status" style="width:100%"></div>
      </label>
    </section>

    ${empty ? `
      <div class="card pad empty">
        <span class="hand">No notes yet - want a test drive?</span>
        <p class="muted" style="margin:6px 0 18px">Load a sample Operating Systems lecture (scheduling, deadlocks, paging) and try every feature in seconds.</p>
        <button class="btn pen" id="sample">${icon("sparkle")} Load sample lecture</button>
      </div>` : `
      <div class="tiles" style="margin-bottom:22px">
        ${tile("ask", "ask", "Ask your notes", "Cited answers, never guesses", "var(--hl-yellow)")}
        ${tile("quiz", "quiz", "Quick MCQ quiz", "10 questions, instant feedback", "var(--hl-mint)")}
        ${tile("exam", "paper", "Generate a paper", "Mid-Sem or End-Sem, with answer key", "var(--hl-pink)")}
        ${tile("viva", "viva", "Viva voce", "Answer out loud, get graded", "var(--hl-blue)")}
      </div>
      <div class="two-col">
        <div class="card pad">
          <div style="display:flex;justify-content:space-between;align-items:baseline"><h2 class="sub">Library</h2><span class="muted">${c.chunks} passages</span></div>
          <div class="docs" id="docs">${c.docs.map(docRow).join("")}</div>
        </div>
        <div class="grid">
          <div class="card pad">
            <h2 class="sub">Key concepts</h2>
            <p class="muted" style="margin:0 0 12px">Mined from your notes. Tap one to ask about it.</p>
            <div class="concepts">${c.keyterms.slice(0, 22).map((t) => `<button class="chip hl-chip" style="--hl:${hlFor(t.term)}" data-term="${esc(t.term)}">${esc(t.term)}</button>`).join("")}</div>
          </div>
          <div class="card pad">
            <h2 class="sub">Recently</h2>
            ${c.activity.length ? c.activity.slice(0, 5).map((a) => `<div class="muted" style="font-size:13.5px;padding:5px 0;border-bottom:1px dashed var(--rule)"><b style="color:var(--ink-2);text-transform:capitalize">${esc(a.kind)}</b> · ${esc(a.detail)} <span style="float:right">${timeAgo(a.ts)}</span></div>`).join("") : '<p class="muted">Nothing yet.</p>'}
            <button class="btn ghost small danger" id="del-course" style="margin-top:14px">${icon("trash")} Delete course</button>
          </div>
        </div>
      </div>`}`;

  // ---------------- uploads
  const drop = $("#drop", root);
  const input = $("#file", root);
  const upload = async (files) => {
    if (!files.length) return;
    const status = $("#upload-status", root);
    status.innerHTML = `<div class="writing" style="margin-top:10px"><span class="spin"></span> Reading ${files.length} file${files.length > 1 ? "s" : ""}, chunking and indexing…</div>`;
    try {
      const { results } = await api.upload(ctx.courseId, files);
      const ok = results.filter((r) => r.ok);
      results.filter((r) => r.error).forEach((r) => toast(`${r.name}: ${r.error}`, "error"));
      if (ok.length) toast(`Indexed ${ok.length} file${ok.length > 1 ? "s" : ""} · ${ok.reduce((a, r) => a + r.chunks, 0)} passages`);
      await ctx.refresh();
      home(root, ctx);
    } catch (e) { status.innerHTML = ""; toast(e.message, "error"); }
  };
  input.addEventListener("change", () => upload([...input.files]));
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("drag"); }));
  drop.addEventListener("drop", (e) => upload([...e.dataTransfer.files]));

  $("#sample", root)?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    e.target.innerHTML = '<span class="spin"></span> Loading…';
    try { await api.loadSample(ctx.courseId); await ctx.refresh(); toast("Sample lecture loaded"); home(root, ctx); }
    catch (err) { toast(err.message, "error"); e.target.disabled = false; }
  });

  $$("[data-term]", root).forEach((b) => b.addEventListener("click", () => ctx.go("ask", { q: `What is ${b.dataset.term}?` })));

  $$("[data-del]", root).forEach((b) => b.addEventListener("click", async () => {
    const doc = c.docs.find((d) => d.id === b.dataset.del);
    modal(`<h3>Remove “${esc(doc.name)}”?</h3><p class="muted">Its ${doc.chunks} passages will no longer be used for answers, quizzes or papers. The file is deleted from this app.</p>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="yes">Remove file</button></div>`,
    (m, close) => $("#yes", m).addEventListener("click", async () => {
      close();
      await api.deleteDoc(ctx.courseId, doc.id);
      await ctx.refresh();
      toast("File removed");
      home(root, ctx);
    }));
  }));

  $("#del-course", root)?.addEventListener("click", () => {
    modal(`<h3>Delete “${esc(c.name)}”?</h3><p class="muted">This permanently deletes the course, its ${c.docs.length} uploaded files and all practice history. This can't be undone.</p>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px"><button class="btn ghost" data-close>Keep it</button><button class="btn primary" id="yes" style="background:var(--bad);border-color:var(--bad)">Delete course</button></div>`,
    (m, close) => $("#yes", m).addEventListener("click", async () => { close(); await deleteCurrentCourse(); toast("Course deleted"); }));
  });
}

function tile(view, ico, title, sub, hl) {
  return `<a class="tile" href="#/${view}" style="--hl:${hl}"><span class="ico">${icon(ico)}</span><b>${title}</b><small>${sub}</small></a>`;
}

function docRow(d) {
  const kb = d.size > 1e6 ? `${(d.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(d.size / 1e3))} KB`;
  const unit = d.ext === "pptx" ? "slides" : d.ext === "pdf" ? "pages" : "sections";
  return `<div class="doc-row"><span class="ftype ${esc(d.ext)}">${esc(d.ext.toUpperCase())}</span>
    <div class="meta"><b title="${esc(d.name)}">${esc(d.name)}</b><small>${d.sections} ${unit} · ${d.chunks} passages · ${kb}</small></div>
    <button class="icon-btn" data-del="${d.id}" aria-label="Remove ${esc(d.name)}">${icon("trash")}</button></div>`;
}
