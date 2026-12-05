# Inkling — your slides, answered

*A RAG-SLCM project.*

**Retrieval-Augmented Generation for Student Learning & Course Management.**
Upload lecture slides and notes. Inkling answers questions *only* from them (with slide/page citations),
writes MCQs and Mid-Sem / End-Sem papers, deals flashcards, runs a spoken viva, and maps how concepts connect.

**No built-in notes or sample data**: you start with an empty course, upload your own PDF / PPTX files,
and connect your own AI key from inside the app.

---

## Run it

```powershell
cd E:\RAG-SLCM\marginalia
.\run.ps1
```

`run.ps1` creates `.venv`, installs `requirements.txt`, copies `.env.example` → `.env`, and opens
http://127.0.0.1:8765. In VS Code you can also press **F5** (debug config "Inkling") or run the
**Run Inkling** task (`Ctrl+Shift+B`).

> **Restart after Python changes.** Auto-reload (`--reload`) is left off because on locked-down Windows
> lab machines the reloader can hang and keep serving old code. Frontend files (`frontend/`) need only
> a browser refresh.

### Use it

1. **Connect your AI** (once): click **Connect AI** in the top bar, pick a provider, paste your key,
   press **Connect & test**. Gemini and Groq give free keys. The key is tested first, then saved only
   in the local `.env` file (git-ignored), so nobody else sees it.
2. **Drop in your PDF.** The first screen is an upload area (PDF, PPTX, DOCX, TXT, MD). A workspace
   is created and named after the file; rename it any time.
3. **Your study pack builds itself.** Right after the upload, Inkling writes a summary with key
   points and topics, then 10 MCQs, 12 flashcards and a Mid-Sem paper, one after another. Each tile
   on Home shows when its part is ready; the pack is cached and rebuilt when you add or remove files.
4. Ask questions, practise, try the viva, or make other papers. Everything comes from your uploads.
   Use **Upload a new PDF** in the course menu to start another workspace.
5. **Choose your sources.** Quiz, Flashcards and Exam each have a **Files to use** picker: tick only
   the PDFs you want (e.g. just Module 3 for a class test). The choice is remembered per course, and
   questions are spread across all the ticked files.

Without a key the app still runs, but answers are quoted sentences from your notes instead of written answers.

You can also set the key by hand in `.env` (then restart the server):

```ini
LLM_PROVIDER=gemini        # or groq | openai | anthropic | ollama
LLM_API_KEY=your-key-here  # not needed for ollama
```

---

## Deploy on Render (free)

Inkling runs on Render's **free** plan, with courses and uploaded PDFs kept in **Supabase
Storage** (also free). Neither needs a card. [`render.yaml`](render.yaml) describes the setup.

**1. Supabase (storage)**
1. Create a free account at [supabase.com](https://supabase.com) and a **New project**
   (pick the Singapore or Mumbai region; save the database password somewhere, it isn't needed here).
2. Open **Project Settings → API Keys** and copy the **secret** key (`sb_secret_…`; on older projects
   the `service_role` key). Keep it private: it can read and change everything in the project.
3. Copy the **Project URL** too (`https://xxxx.supabase.co`, shown on the project's home page or under
   **Project Settings → Data API**).

Inkling creates a private bucket called `inkling` by itself on first start.

**2. Render (the website)**
1. On [render.com](https://render.com), sign in with GitHub, then **New → Blueprint** and pick this repo.
2. Fill in the secrets Render asks for:

| Secret | Value |
|---|---|
| `LLM_API_KEY` | your Gemini key ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)) |
| `APP_PASSWORD` | a password for your team; anyone opening the site types it once |
| `SUPABASE_URL` | the Project URL from Supabase |
| `SUPABASE_SERVICE_KEY` | the secret key from Supabase |

3. Click **Apply**. The first build takes a few minutes; the site is then at
   `https://inkling-xxxx.onrender.com`. Every push to `main` redeploys.

Good to know:
- The free server **sleeps after 15 minutes** without visitors. The next visit takes about a minute
  to wake it, so open the site a minute before a demo. Nothing is lost while it sleeps.
- Supabase **pauses free projects after a week without use**. Data stays; un-pause it from the
  Supabase dashboard. Free storage is 1 GB, with files up to 50 MB.
- On the server the AI key is read-only (`LOCK_AI_SETTINGS=1`): it comes only from Render's settings.
- Everyone on the site shares the same courses; there are no per-user accounts.
- On your laptop nothing changes: without `SUPABASE_URL` the app keeps using the local `data/` folder.

---|---|
| `APP_PASSWORD` | Turns on the sign-in page (see `backend/auth.py`). Changing it signs everyone out. |
| `LOCK_AI_SETTINGS=1` | The AI key comes only from Render's environment; the Connect AI dialog becomes read-only. |
| `DATA_DIR=/var/data` | Courses and PDFs are saved on the persistent disk, so they survive restarts and deploys. |

Cost: a persistent disk needs Render's **Starter** instance (about $7/month) plus about $0.25/month
for the 1 GB disk. Render's free instances have no disk, so uploads would be lost on every restart.
Everyone on the site shares the same courses; there are no per-user accounts.

---

## Features

| Feature | What it does | Without an API key |
|---|---|---|
| **Ask your notes** | Chat on ruled paper; every claim has a clickable citation `[1]` that opens the exact passage, pinned in a "margin notes" column | Extractive answer: the most relevant sentences, cited |
| **Hallucination guard** | A *grounding score* measures how much of the question the retrieved passages cover; below 30% the bot refuses instead of guessing | Same |
| **Answer styles** | Standard · Explain simply · Exam answer · Bullet notes | Standard only |
| **MCQ quiz** | Instant feedback, keyboard shortcuts, review, "retry the ones I missed". **Hard mode** picks distractors that are *related* concepts from the concept map | Cloze-style MCQs from defining sentences |
| **Exam paper** | Class Test (20) / Mid-Sem (30) / End-Sem (50) presets, Bloom's-taxonomy blueprint, optional choice ("any 2 of 3"), **answer key in red pen** with sources, print / save as PDF | Template questions placed by Bloom level and concept importance |
| **Flashcards** | 3D flip deck; "Again" feeds weak topics | Term → defining sentence |
| **Viva voce** 🎤 | Examiner reads the question aloud, you answer by **voice** (Web Speech API), get a 0–10 score with covered / missed points and a model answer. Targets your weakest concepts | Keyword-recall grader against the model answer |
| **Concept map** ✨ | Under Progress: concept map as an interactive star map: size = importance, links = co-occurrence, colour = your mastery | Same (fully local) |
| **Progress** | Accuracy, syllabus coverage, weakest topics (click to drill), timeline | Same |

Supported uploads: **PDF, PPTX (incl. speaker notes & tables), DOCX, MD, TXT**.

---

## How the RAG pipeline works

```
 upload ──► INGEST ──► CHUNK ──► INDEX ──────────────► RETRIEVE ──► GENERATE
            text +      ~140-word   BM25 (+ optional    top-k        LLM with "use only [n],
            "Slide 4"   passages,   embeddings)         passages +   cite every claim"
            locations   1-sentence  + key-term mining   grounding    ─ or offline generators
                        overlap     + concept graph     score
```

| Step | File | Explain it like this |
|---|---|---|
| Ingest | `backend/rag/ingest.py` | PDF via `pypdf`; PPTX/DOCX are ZIP files of XML, read with the standard library. Each section keeps its location ("Slide 4") for citations. |
| Chunk | `backend/rag/chunking.py` | Sentences are packed into ~140-word chunks with a 1-sentence overlap, so an idea isn't cut in half. |
| Retrieve | `backend/rag/retriever.py` | **BM25**: rare question words count more, common words less, long passages don't win by length. Optional **semantic search** with embeddings, merged with Reciprocal Rank Fusion. |
| Grounding | `CourseIndex.grounding` | IDF-weighted share of the question's words found in the top passages. Below 0.3, the answer is refused. |
| Key terms | `backend/rag/keyterms.py` | TF-IDF over 1–3-word phrases, plus a bonus for terms the notes explicitly *define* ("X is…", "called X", "Full Name (ACR)"). Co-occurrence builds the concept graph. |
| Generate | `backend/rag/generators.py`, `llm.py` | Retrieved passages are numbered `[1]…[n]` and sent with strict instructions; JSON output for MCQs and papers. If the AI fails, it falls back to the offline generator. |
| API | `backend/app.py` | FastAPI endpoints under `/api`; also serves `frontend/`. |
| Storage | `backend/store.py` | One JSON file per course in `data/courses/`; uploads in `data/uploads/`. |
| UI | `frontend/` | Vanilla HTML/CSS/JS modules, no build step. `js/views/*` has one file per screen. |

## Suggested team split (5 members)

1. **Ingestion & chunking**: `ingest.py`, `chunking.py` (add OCR for scanned PDFs).
2. **Retrieval & evaluation**: `retriever.py`, grounding; build a 30-question test set and measure hit-rate.
3. **Generation & prompts**: `generators.py`, `llm.py` (MCQ / paper / viva prompts).
4. **Frontend & UX**: `frontend/` (Home, Ask, Practice hub, Exam). Layout: top bar with 5 tabs; on phones the tabs become a bottom bar.
5. **Signature features**: Viva, Concept map, Progress (spaced repetition, study planner next).

## Ideas for next steps
- OCR for scanned slides (Tesseract) and diagrams (a vision model).
- Upload past papers so the generator copies the department's style.
- Photograph a handwritten answer → OCR → grade with the viva grader.
- "Exam in N days" study planner from weak topics.
- Retrieval evaluation dashboard (hit-rate@k on a labelled question set).

There is no login: the server listens only on 127.0.0.1, so keep it that way and don't expose it publicly.
