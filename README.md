# Inkling: your slides, answered

*A RAG-SLCM project (Retrieval-Augmented Generation for Student Learning & Course Management).*

Upload your lecture slides or notes, and Inkling turns them into a study kit: answers with slide
citations, MCQ quizzes, flashcards, exam papers with an answer key, a spoken viva and a concept map.
Everything comes **only from your own files**.

**Live site:** https://inkling-sl3j.onrender.com (free server: the first visit can take about a minute to wake it up)

![Home screen](docs/screenshots/home.png)

---

## What it does

| | |
|---|---|
| **Ask your notes**: every answer cites the exact slide it came from. If the notes don't cover the question, Inkling says so instead of guessing. | ![Ask](docs/screenshots/ask.png) |
| **MCQ quiz**: instant feedback, with the slide that explains the right answer. | ![Quiz](docs/screenshots/quiz.png) |
| **Exam papers**: Class Test, Mid-Sem or End-Sem, with an answer key in red pen. Print or save as PDF. | ![Exam](docs/screenshots/exam.png) |
| **Concept map**: the key ideas in your notes as a star map, coloured by how well you know them. | ![Concept map](docs/screenshots/map.png) |

Also: **flashcards**, a **viva** (the examiner asks out loud, you answer by voice and get a score),
and a **progress** page with your weakest topics.

Each person has their own **account**, and nobody else can see their courses.

![Sign-in page](docs/screenshots/login.png)

---

## How it works (RAG in 4 steps)

```
 upload ──► 1. READ ──► 2. CHUNK ──► 3. SEARCH ──► 4. ANSWER
            text from    small        find the       the AI writes an answer
            each slide   passages     best passages  using only those passages
```

1. **Read**: text is pulled out of each PDF page or PPTX slide, remembering where it came from ("Slide 4").
2. **Chunk**: the text is cut into short passages of about 140 words.
3. **Search**: for each question, **BM25** ranks the passages (rare words count more than common ones).
   If the best passages don't match the question well enough, the app refuses to answer.
4. **Answer**: the top passages are numbered `[1] [2] …` and sent to the AI with the rule
   "use only these, and cite them". Without an AI key, the app still works using the best sentences from the notes.

### Where the code is

| Folder / file | What's in it |
|---|---|
| `backend/app.py` | The web server (FastAPI): every `/api/...` endpoint |
| `backend/rag/ingest.py` | Step 1: reading PDF, PPTX, DOCX, TXT and MD files |
| `backend/rag/chunking.py` | Step 2: splitting text into passages |
| `backend/rag/retriever.py` | Step 3: BM25 search and the "is this in the notes?" check |
| `backend/rag/generators.py` | Step 4: answers, MCQs, flashcards, papers, viva |
| `backend/rag/llm.py` | Talks to the AI (Groq, Gemini, OpenAI, Claude or Ollama) |
| `backend/auth.py` | Accounts: sign up, sign in, hashed passwords, login cookie |
| `backend/store.py` | Saves courses and files (local `data/` folder, or Supabase online) |
| `frontend/` | The website: plain HTML, CSS and JavaScript (one file per screen in `js/views/`) |

---

## Run it on your laptop

```powershell
cd E:\RAG-SLCM\marginalia
.\run.ps1
```

This installs everything and opens http://127.0.0.1:8765. Then:

1. Click **Create an account**.
2. Click **Connect AI**, pick **Groq** or **Gemini** (both free), and paste your key.
3. Upload a PDF. Your summary, quiz, flashcards and a mid-sem paper are made automatically.

> After changing Python files, stop the server (Ctrl+C) and run `.\run.ps1` again.
> Changes in `frontend/` only need a browser refresh.

## Put it online (free)

The live site runs on **Render** (the website) and **Supabase** (stores the files). Both are free.

1. **Supabase:** create a project, then copy the **Project URL** and the **secret key**
   (Project Settings → API Keys).
2. **Render:** New → **Blueprint** → pick this GitHub repo. It reads [`render.yaml`](render.yaml)
   and asks for three values:
   - `LLM_API_KEY`: your Groq key from [console.groq.com/keys](https://console.groq.com/keys)
   - `SUPABASE_URL`: the Project URL
   - `SUPABASE_SERVICE_KEY`: the Supabase secret key
3. Click **Apply**. Every push to `main` updates the site.

Good to know:
- On Render use **Groq**, not Gemini: Gemini blocks requests from Render's Singapore servers.
- The free server sleeps after 15 minutes without visitors, so open it a minute before a demo.
- Supabase pauses free projects after a week without use; un-pause it from its dashboard. No data is lost.
