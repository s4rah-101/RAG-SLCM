// Start screen: the first thing you see. Drop in a PDF (or slides) and Inkling
// creates a workspace named after the file, reads it, and builds a study pack.
import { $, esc, icon, toast } from "../ui.js";
import { startFromFiles } from "../app.js";

export default function start(root, ctx) {
  const first = !ctx.courseId;
  root.innerHTML = `
    <section class="onboard start">
      <span class="hand">${first ? "Hello, scholar ✎" : "New document"}</span>
      <h1 class="title">Start with your <em>PDF.</em></h1>
      <p class="lede">Upload lecture notes or slides. Inkling reads them and makes a summary, MCQs, flashcards and an exam paper, all from your file.</p>
      <label class="dropzone sticker" id="drop">
        <input type="file" id="file" multiple accept=".pdf,.pptx,.docx,.txt,.md" hidden>
        <span class="big-icon">${icon("upload")}</span>
        <h3>Drop your PDF here or <u>browse</u></h3>
        <span class="formats">${["PDF", "PPTX", "DOCX", "TXT", "MD"].map((f) => `<span class="tag">${f}</span>`).join("")}</span>
        <div id="upload-status"></div>
      </label>
      <ol class="steps">
        <li><b>1</b><span><strong>Upload</strong>your PDF</span></li>
        <li><b>2</b><span><strong>Read</strong>the summary it makes</span></li>
        <li><b>3</b><span><strong>Practise</strong>MCQs, cards, papers, viva</span></li>
      </ol>
      ${ctx.status?.llm?.online ? "" : `<button class="link" id="connect">${icon("sparkle")} Connect your AI key for better summaries and questions</button>`}
      ${first ? "" : `<a class="link" href="#/home">← Back to ${esc(ctx.course?.name || "your notes")}</a>`}
    </section>`;

  const zone = $("#drop", root);
  const input = $("#file", root);
  let busy = false;
  const go = async (files) => {
    if (!files.length || busy) return;
    busy = true;
    $("#upload-status", root).innerHTML = `<div class="uploading"><span class="spin"></span> Reading ${esc(files[0].name)}${files.length > 1 ? ` and ${files.length - 1} more` : ""}…</div>`;
    try {
      await startFromFiles(files);
    } catch (e) {
      $("#upload-status", root).innerHTML = "";
      toast(e.message, "error");
    }
    busy = false;
    input.value = "";
  };
  input.addEventListener("change", () => go([...input.files]));
  ["dragenter", "dragover"].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); if (ev === "drop" || !zone.contains(e.relatedTarget)) zone.classList.remove("drag"); }));
  zone.addEventListener("drop", (e) => go([...e.dataTransfer.files]));
  $("#connect", root)?.addEventListener("click", () => ctx.connectAI());
}
