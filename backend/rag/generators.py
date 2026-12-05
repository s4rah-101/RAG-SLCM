"""Study tools built on top of retrieval.

Every tool has two paths:
  * AI path      - retrieved passages are numbered [1], [2]... and given to the LLM
                   with strict "use only this context, cite [n]" instructions.
  * Offline path - deterministic generators that use key terms and sentences
                   from the material itself (no API key needed).
If the AI call fails, we fall back to the offline path instead of erroring.
"""
from __future__ import annotations

import random
import re

from . import llm
from .retriever import CourseIndex
from .text_utils import sentences, tokenize, word_count

NOT_FOUND = (
    "I couldn't find this in your uploaded materials, so I won't guess. "
    "Try rephrasing, or upload the lecture that covers it."
)
GROUNDING_THRESHOLD = 0.3


def _items(data, key: str) -> list[dict]:
    """The list of objects an AI reply holds under `key`. Models sometimes skip the
    wrapper and send the bare list, or put plain strings in it: accept the first,
    drop the second."""
    items = data if isinstance(data, list) else data.get(key) if isinstance(data, dict) else None
    return [x for x in items if isinstance(x, dict)] if isinstance(items, list) else []


def _context(index: CourseIndex, chunks: list[dict]) -> str:
    return "\n\n".join(
        f"[{n}] ({index.doc_name(c['doc_id'])} - {c['loc']})\n{c['text']}" for n, c in enumerate(chunks, 1)
    )


def _cite_for_chunk(index: CourseIndex, chunk_id: str | None) -> dict | None:
    return index.cite(1, index.by_id[chunk_id]) if chunk_id in index.by_id else None


# =================================================================== Ask (Q&A)
def answer(index: CourseIndex, question: str, history: list[dict] | None = None, style: str = "default") -> dict:
    hits = index.search(question, k=6)
    confidence = index.grounding(question, hits)
    citations = [index.cite(n, h) for n, h in enumerate(hits, 1)]
    if not hits or confidence < GROUNDING_THRESHOLD:
        return {"answer": NOT_FOUND, "citations": [], "confidence": confidence, "grounded": False, "mode": "guard"}

    styles = {
        "default": "Give a clear, well-structured answer.",
        "simple": "Explain it like I'm a first-year student, with an everyday analogy.",
        "exam": "Write it as a model exam answer: definition, explanation, example, conclusion.",
        "bullets": "Answer as crisp revision bullet points.",
    }
    if llm.available():
        system = (
            "You are Inkling, a study assistant for a university course. Answer ONLY from the numbered "
            "context passages. Put a citation like [2] after every factual sentence. If the context does not "
            "contain the answer, say so plainly. Use Markdown (short paragraphs, bullet lists, **bold** key "
            "terms). Write maths and formulas as plain text or `inline code` (e.g. `j mod 128`), never "
            f"LaTeX or $...$. {styles.get(style, styles['default'])}"
        )
        convo = "".join(f"{m['role'].upper()}: {m['content'][:600]}\n" for m in (history or [])[-4:])
        convo_block = "CONVERSATION SO FAR:\n" + convo if convo else ""
        user = f"CONTEXT:\n{_context(index, hits)}\n\n{convo_block}QUESTION: {question}"
        try:
            text = llm.chat(system, user)
            return {"answer": text, "citations": citations, "confidence": confidence, "grounded": True, "mode": "ai"}
        except llm.LLMError as exc:
            fallback = _extractive(index, question, hits, citations, confidence)
            fallback["answer"] += f"\n\n_AI unavailable ({exc}). Showing extractive answer._"
            return fallback
    return _extractive(index, question, hits, citations, confidence)


def _extractive(index, question, hits, citations, confidence) -> dict:
    """Offline answer: the most relevant sentences, in reading order, each cited."""
    q = set(tokenize(question))
    candidates = []
    for n, chunk in enumerate(hits[:4], 1):
        for pos, sent in enumerate(sentences(chunk["text"])):
            n_words = word_count(sent)
            if n_words < 4:
                continue
            overlap = q & set(tokenize(sent))
            if not overlap:
                continue
            score = sum(index.idf(t) for t in overlap) / (1 + 0.015 * n_words) + (0.4 if n == 1 else 0)
            candidates.append((score, n, pos, sent))
    picked = sorted(sorted(candidates, reverse=True)[:4], key=lambda c: (c[1], c[2]))
    if not picked:
        return {"answer": NOT_FOUND, "citations": [], "confidence": confidence, "grounded": False, "mode": "guard"}
    lines = "\n".join(f"- {s} [{n}]" for _, n, _, s in picked)
    text = f"Here's what your materials say:\n\n{lines}"
    return {"answer": text, "citations": citations, "confidence": confidence, "grounded": True, "mode": "offline"}


# =================================================================== MCQs
def mcqs(index: CourseIndex, count: int = 10, topic: str = "", difficulty: str = "medium") -> list[dict]:
    if llm.available():
        for attempt in (1, 2):  # models occasionally return unusable JSON: try once more
            try:
                return _mcqs_ai(index, count, topic, difficulty)
            except llm.LLMError as exc:
                print(f"[mcq] AI attempt {attempt} failed: {exc}")
        print("[mcq] using offline generator")
    return _mcqs_offline(index, count, topic, difficulty)


def _mcqs_ai(index, count, topic, difficulty):
    chunks = _topic_chunks(index, topic, 10)
    data = llm.chat_json(
        "You write high-quality university multiple-choice questions strictly from the given context. "
        "Distractors must be plausible misconceptions, not jokes. Vary the position of the correct answer.",
        f"CONTEXT:\n{_context(index, chunks)}\n\nWrite {count} {difficulty}-difficulty MCQs"
        f"{' about ' + topic if topic else ''}. JSON shape: "
        '{"questions":[{"question":str,"options":[4 strings],"answer_index":0-3,"explanation":str,'
        '"source":n (context number),"topic":short concept name,"bloom":"Remember|Understand|Apply|Analyze"}]}',
    )
    out = []
    for q in _items(data, "questions"):
        opts = q.get("options") or []
        idx = q.get("answer_index")
        if isinstance(idx, str):  # accept "1" or "B" as well as 1
            idx = idx.strip().upper()
            idx = int(idx) if idx.isdigit() else "ABCD".find(idx) if len(idx) == 1 else None
        if len(opts) != 4 or not isinstance(idx, int) or not 0 <= idx < 4:
            continue
        src = q.get("source")
        chunk = chunks[src - 1] if isinstance(src, int) and 0 < src <= len(chunks) else None
        out.append(
            {
                "question": q.get("question", ""),
                "options": [str(o) for o in opts],
                "answer_index": idx,
                "explanation": q.get("explanation", ""),
                "topic": q.get("topic", topic or "General"),
                "bloom": q.get("bloom", "Understand"),
                "source": index.cite(1, chunk) if chunk else None,
            }
        )
    if not out:
        raise llm.LLMError("No valid questions in model output.")
    return out[:count]


def _mcqs_offline(index, count, topic, difficulty):
    """Cloze-style MCQs: take a defining sentence, blank out the concept,
    and use other course concepts as distractors. On 'hard', distractors are
    *related* concepts from the concept map, which are much more confusable."""
    rng = random.Random()
    terms = [t for t in index.keyterms_for(topic) if t["definition"]]
    # Terms with a real "X is ..." definition make the best questions, so favour them.
    terms.sort(key=lambda t: -t["score"] * (2.2 if t.get("defined") else 1) * rng.uniform(0.6, 1.4))
    all_terms = [t for t in index.keyterms]
    out = []
    for t in terms:
        if len(out) >= count:
            break
        sent = t["definition"]
        pattern = re.compile(rf"\b{re.escape(t['term'])}\b", re.I)
        blanked = pattern.sub("______", sent)
        if word_count(blanked) < 6:
            continue
        related = set(index.neighbours(t["key"]))
        def ok(o):
            return o["key"] != t["key"] and o["key"] not in t["key"] and t["key"] not in o["key"] \
                and not re.search(rf"\b{re.escape(o['term'])}\b", sent, re.I)
        pool = [o for o in all_terms if ok(o)]
        if difficulty == "hard":
            pool.sort(key=lambda o: (o["key"] not in related, rng.random()))
        elif difficulty == "easy":
            pool.sort(key=lambda o: (o["key"] in related, rng.random()))
        else:
            pool.sort(key=lambda o: (abs(o["key"].count(" ") - t["key"].count(" ")), rng.random()))
        distractors = [o["term"] for o in pool[:3]]
        if len(distractors) < 3:
            continue
        options = distractors + [t["term"]]
        rng.shuffle(options)
        starts_with_blank = blanked.lower().startswith(("______", "a ______", "an ______", "the ______"))
        stem = (
            f"Which concept is being described?\n“{blanked}”"
            if starts_with_blank
            else f"Fill in the blank:\n“{blanked}”"
        )
        out.append(
            {
                "question": stem,
                "options": options,
                "answer_index": options.index(t["term"]),
                "explanation": f"From your notes: “{sent}”",
                "topic": t["term"],
                "bloom": "Remember" if starts_with_blank else "Understand",
                "source": _cite_for_chunk(index, t["definition_chunk"]),
            }
        )
    return out


# =================================================================== Exam paper
PRESETS = {
    "class_test": {
        "label": "Class Test", "duration": "45 minutes",
        "sections": [
            {"title": "Section A", "count": 5, "attempt": 5, "marks": 2, "bloom": ["Remember", "Understand"]},
            {"title": "Section B", "count": 2, "attempt": 2, "marks": 5, "bloom": ["Understand", "Apply"]},
        ],
    },
    "mid_sem": {
        "label": "Mid-Semester Examination", "duration": "1 hour 30 minutes",
        "sections": [
            {"title": "Part A - Short Answer", "count": 5, "attempt": 5, "marks": 2, "bloom": ["Remember", "Understand"]},
            {"title": "Part B - Descriptive", "count": 5, "attempt": 4, "marks": 5, "bloom": ["Understand", "Apply", "Analyze"]},
        ],
    },
    "end_sem": {
        "label": "End-Semester Examination", "duration": "3 hours",
        "sections": [
            {"title": "Part A - Short Answer", "count": 5, "attempt": 5, "marks": 2, "bloom": ["Remember", "Understand"]},
            {"title": "Part B - Descriptive", "count": 4, "attempt": 4, "marks": 5, "bloom": ["Apply", "Analyze"]},
            {"title": "Part C - Long Answer", "count": 3, "attempt": 2, "marks": 10, "bloom": ["Analyze", "Evaluate", "Create"]},
        ],
    },
}

TEMPLATES = {
    "Remember": ["Define {a}.", "What is meant by {a}?", "State the purpose of {a}.", "List any two characteristics of {a}."],
    "Understand": ["Explain {a} with a suitable example.", "Describe how {a} works.", "Why is {a} important? Explain briefly.", "Summarize the key ideas behind {a}."],
    "Apply": ["Illustrate {a} with a worked example.", "Show how {a} would be applied in a practical scenario.", "Demonstrate the use of {a} with a neat diagram or example."],
    "Analyze": ["Compare and contrast {a} and {b}.", "Differentiate between {a} and {b} with examples.", "Analyze the relationship between {a} and {b}."],
    "Evaluate": ["Critically evaluate the advantages and limitations of {a}.", "Assess the significance of {a}, citing its strengths and weaknesses."],
    "Create": ["Design a solution that combines {a} and {b}. Explain each design decision."],
}


def paper(index: CourseIndex, preset: str = "mid_sem", course_title: str = "", institute: str = "", topic: str = "") -> dict:
    spec = PRESETS.get(preset, PRESETS["mid_sem"])
    header = {
        "institute": institute or "Department of Computer Science",
        "course": course_title or "Course",
        "exam": spec["label"],
        "duration": spec["duration"],
        "max_marks": sum(s["attempt"] * s["marks"] for s in spec["sections"]),
    }
    sections = None
    if llm.available():
        try:
            sections = _paper_ai(index, spec, topic)
        except llm.LLMError as exc:
            print(f"[paper] AI failed, using offline generator: {exc}")
    mode = "ai" if sections is not None else "offline"
    if sections is None:
        sections = _paper_offline(index, spec, topic)
    return {"header": header, "sections": sections, "mode": mode}


def _section_instructions(s: dict) -> str:
    if s["attempt"] < s["count"]:
        return f"Answer any {s['attempt']} of {s['count']} questions. Each carries {s['marks']} marks."
    return f"Answer all questions. Each carries {s['marks']} marks."


def _paper_ai(index, spec, topic):
    chunks = _topic_chunks(index, topic, 12)
    layout = "\n".join(
        f"- {s['title']}: {s['count']} questions x {s['marks']} marks, Bloom levels {', '.join(s['bloom'])}"
        for s in spec["sections"]
    )
    data = llm.chat_json(
        "You are an experienced university examiner. Write exam questions that are answerable from the "
        "context, unambiguous and well spread across topics. Higher-mark questions need deeper thinking.",
        f"CONTEXT:\n{_context(index, chunks)}\n\nCreate a {spec['label']} with this structure:\n{layout}\n"
        'JSON shape: {"sections":[{"title":str,"questions":[{"text":str,"marks":int,"bloom":str,'
        '"source":n,"answer_points":[3-5 short marking-scheme points]}]}]}',
        max_tokens=8000,
    )
    out = []
    for s_spec, s in zip(spec["sections"], _items(data, "sections")):
        qs = []
        for q in _items(s, "questions")[: s_spec["count"]]:
            src = q.get("source")
            chunk = chunks[src - 1] if isinstance(src, int) and 0 < src <= len(chunks) else None
            qs.append({
                "text": q.get("text", ""), "marks": s_spec["marks"], "bloom": q.get("bloom", s_spec["bloom"][0]),
                "answer_points": q.get("answer_points", []), "source": index.cite(1, chunk) if chunk else None,
            })
        if len(qs) < s_spec["count"]:
            raise llm.LLMError("Model returned too few questions.")
        out.append({"title": s_spec["title"], "instructions": _section_instructions(s_spec), "questions": qs})
    if len(out) != len(spec["sections"]):
        raise llm.LLMError("Model returned the wrong number of sections.")
    return out


def _paper_offline(index, spec, topic):
    rng = random.Random()
    terms = index.keyterms_for(topic)
    # Big concepts go to the high-mark questions, so sort by score and hand out from the top
    # for long answers and from the rest for short answers.
    terms = sorted(terms, key=lambda t: -t["score"])
    used: set[str] = set()
    pairs: set[frozenset] = set()

    def take(prefer_top: bool) -> dict | None:
        third = len(terms) // 3  # short questions start from the less central concepts
        ordered = terms if prefer_top else terms[third:] + terms[:third]
        if not prefer_top:  # "Define X" needs an X that the notes actually define
            ordered = sorted(ordered, key=lambda t: not t.get("defined"))
        for t in ordered:
            if t["key"] not in used:
                used.add(t["key"])
                return t
        return terms[rng.randrange(len(terms))] if terms else None

    sections = []
    for s in sorted(spec["sections"], key=lambda s: -s["marks"]):  # fill long answers first
        qs = []
        for i in range(s["count"]):
            bloom = s["bloom"][i % len(s["bloom"])]
            a = take(prefer_top=s["marks"] >= 5)
            if a is None:
                break
            related = [k for k in index.neighbours(a["key"]) if k != a["key"]]
            # Pair with a *related* concept (from the concept map), never repeating a pair.
            b = next((t for t in sorted(terms, key=lambda t: t["key"] in used)
                      if t["key"] in related and frozenset((a["key"], t["key"])) not in pairs), None)
            b_term = b["term"] if b else None
            if b:
                pairs.add(frozenset((a["key"], b["key"])))
            templates = TEMPLATES[bloom]
            if "{b}" in "".join(templates) and not b_term:
                bloom = "Understand"
                templates = TEMPLATES[bloom]
            text = rng.choice([tp for tp in templates if b_term or "{b}" not in tp])
            qs.append({
                "text": text.format(a=a["term"], b=b_term or ""),
                "marks": s["marks"],
                "bloom": bloom,
                "answer_points": _answer_points(index, a),
                "source": _cite_for_chunk(index, a["definition_chunk"] or (a["chunks"] or [None])[0]),
            })
        sections.append({"title": s["title"], "instructions": _section_instructions(s), "questions": qs, "_order": spec["sections"].index(s)})
    sections.sort(key=lambda s: s.pop("_order"))
    return sections


def _answer_points(index, term: dict, limit: int = 4) -> list[str]:
    points = [term["definition"]] if term["definition"] else []
    pattern = re.compile(rf"\b{re.escape(term['term'])}\b", re.I)
    for cid in term["chunks"][:3]:
        for sent in sentences(index.by_id[cid]["text"]):
            if sent not in points and 5 <= word_count(sent) <= 45 and (pattern.search(sent) or len(points) < 2):
                points.append(sent)
            if len(points) >= limit:
                return points
    return points


# =================================================================== Flashcards
def flashcards(index: CourseIndex, count: int = 12, topic: str = "") -> list[dict]:
    if llm.available():
        try:
            chunks = _topic_chunks(index, topic, 10)
            data = llm.chat_json(
                "You create concise, exam-focused flashcards strictly from the context.",
                f"CONTEXT:\n{_context(index, chunks)}\n\nCreate {count} flashcards{' about ' + topic if topic else ''}. "
                'JSON: {"cards":[{"front":short question or term,"back":1-3 sentence answer,"source":n}]}',
            )
            cards = []
            for c in _items(data, "cards"):
                src = c.get("source")
                chunk = chunks[src - 1] if isinstance(src, int) and 0 < src <= len(chunks) else None
                cards.append({"front": c.get("front", ""), "back": c.get("back", ""), "topic": c.get("front", ""),
                              "source": index.cite(1, chunk) if chunk else None})
            if cards:
                return cards[:count]
        except llm.LLMError as exc:
            print(f"[flashcards] AI failed, using offline generator: {exc}")
    terms = [t for t in index.keyterms_for(topic) if t["definition"]][:count]
    return [
        {"front": t["term"], "back": t["definition"], "topic": t["term"],
         "source": _cite_for_chunk(index, t["definition_chunk"])}
        for t in terms
    ]


# =================================================================== Summary (study pack)
def _spread(chunks: list[dict], k: int) -> list[dict]:
    """Pick k chunks evenly spaced through the material, so a summary covers all of it."""
    if len(chunks) <= k:
        return list(chunks)
    step = len(chunks) / k
    return [chunks[int(i * step)] for i in range(k)]


def summary(index: CourseIndex) -> dict:
    """Overview of the uploaded material: a short paragraph, key points and the main topics."""
    topics = [t["term"] for t in index.keyterms[:10]]
    if llm.available():
        try:
            chunks = _spread(index.chunks, 16)
            data = llm.chat_json(
                "You summarise university lecture material for a student, strictly from the given context. "
                "Write plain text, no LaTeX, no markdown.",
                f"CONTEXT:\n{_context(index, chunks)}\n\nSummarise this material. JSON: "
                '{"overview":2-3 sentence paragraph,"points":[5-7 key takeaways, one sentence each, '
                '{"text":str,"source":n}],"topics":[6-10 short topic names in the order they are taught]}',
            )
            if not isinstance(data, dict):
                raise llm.LLMError("Summary reply was not a JSON object.")
            points = []
            for pt in data.get("points", []):
                text = pt.get("text") if isinstance(pt, dict) else str(pt)
                src = pt.get("source") if isinstance(pt, dict) else None
                chunk = chunks[src - 1] if isinstance(src, int) and 0 < src <= len(chunks) else None
                if text:
                    points.append({"text": text, "source": index.cite(1, chunk) if chunk else None})
            if data.get("overview") and points:
                return {"overview": data["overview"], "points": points,
                        "topics": [str(t) for t in data.get("topics", [])][:10] or topics, "mode": "ai"}
        except llm.LLMError as exc:
            print(f"[summary] AI failed, using offline summary: {exc}")
    # Offline: definitions of the most important concepts, in their own words.
    terms = [t for t in index.keyterms if t["definition"]][:6]
    names = sorted({index.doc_name(c["doc_id"]) for c in index.chunks})
    return {
        "overview": f"These notes ({', '.join(names)}) cover {', '.join(topics[:5])} and more.",
        "points": [{"text": t["definition"], "source": _cite_for_chunk(index, t["definition_chunk"])} for t in terms],
        "topics": topics,
        "mode": "offline",
    }


# =================================================================== Viva (oral exam)
def viva_question(index: CourseIndex, mastery: dict, topic: str = "") -> dict | None:
    """Pick a concept the student is weakest on (or hasn't seen) and ask about it."""
    terms = [t for t in index.keyterms_for(topic) if t["definition"]]
    if not terms:
        return None
    rng = random.Random()

    def weakness(t):
        m = mastery.get(t["key"])
        level = 0.5 if not m else (m["right"] + 1) / (m["seen"] + 2)
        return level - 0.3 * t["score"] + rng.uniform(0, 0.25)

    term = min(terms, key=weakness)
    question = rng.choice(TEMPLATES["Understand"] + TEMPLATES["Remember"][:2]).format(a=term["term"])
    if llm.available():
        try:
            chunks = [index.by_id[c] for c in term["chunks"][:3]]
            question = llm.chat(
                "You are a friendly but rigorous viva examiner. Ask ONE short spoken-style question "
                "answerable from the context. Output only the question.",
                f"CONTEXT:\n{_context(index, chunks)}\n\nAsk about: {term['term']}",
                max_tokens=120,
            ).strip().strip('"')
        except llm.LLMError:
            pass
    return {"question": question, "term": term["term"], "key": term["key"], "chunks": term["chunks"][:3]}


def viva_grade(index: CourseIndex, question: str, answer_text: str, term_key: str, chunk_ids: list[str]) -> dict:
    chunks = [index.by_id[c] for c in chunk_ids if c in index.by_id]
    term = next((t for t in index.keyterms if t["key"] == term_key), None)
    sources = [index.cite(n, c) for n, c in enumerate(chunks, 1)]
    if llm.available() and chunks:
        try:
            data = llm.chat_json(
                "You are a fair university viva examiner. Grade the student's spoken answer against the "
                "context only. Be encouraging but honest.",
                f"CONTEXT:\n{_context(index, chunks)}\n\nQUESTION: {question}\nSTUDENT ANSWER: {answer_text}\n"
                'JSON: {"score":0-10,"verdict":one sentence,"covered":[points they got right],'
                '"missed":[important points they missed],"model_answer":3-4 sentence ideal answer}',
                max_tokens=3000,
            )
            return {**data, "score": max(0, min(10, int(data.get("score", 0)))), "sources": sources, "mode": "ai"}
        except (llm.LLMError, ValueError, TypeError) as exc:
            print(f"[viva] AI grading failed, using offline grader: {exc}")

    # Offline grading: compare the answer with the *model answer* built from the notes.
    #  1. key ideas = course concepts (and distinctive words) that appear in the model answer
    #  2. score = how many of those ideas the student mentioned (recall)
    model_points = _answer_points(index, term, 3) if term else [c["text"] for c in chunks[:1]]
    model_answer = " ".join(model_points)
    model_low = model_answer.lower()
    term_tokens = set(tokenize(term["term"])) if term else set()
    ideas = [t["term"] for t in index.keyterms
             if t["key"] != term_key and re.search(rf"\b{re.escape(t['key'])}\b", model_low)][:6]
    idea_tokens = {tok for i in ideas for tok in tokenize(i)}
    # Distinctive words: course vocabulary (used in 2+ passages) but not everywhere, rarest first.
    distinctive = sorted({w for w in tokenize(model_answer)
                          if w not in term_tokens and w not in idea_tokens and len(w) > 3
                          and 2 <= index.bm25.df.get(w, 0) <= max(2, len(index.chunks) // 2)},
                         key=lambda w: -index.idf(w))[: max(3, 7 - len(ideas))]
    answer_tokens = set(tokenize(answer_text))
    covered = [i for i in ideas if set(tokenize(i)) <= answer_tokens] + [w for w in distinctive if w in answer_tokens]
    missed = [i for i in ideas if i not in covered] + [w for w in distinctive if w not in answer_tokens]
    recall = len(covered) / max(len(ideas) + len(distinctive), 1)
    n_words = word_count(answer_text)
    raw = 10 * min(1.0, 0.15 + recall * 1.1)  # some credit for a relevant attempt
    if n_words < 10:
        raw *= n_words / 10  # one-word answers can't score well
    score = round(raw)
    verdict = (
        "Excellent - you covered the core ideas." if score >= 8 else
        "Good attempt - add the missing points for full marks." if score >= 5 else
        "Revise this concept - key ideas are missing."
    )
    return {"score": score, "verdict": verdict, "covered": covered[:8], "missed": missed[:5],
            "model_answer": model_answer, "sources": sources, "mode": "offline"}


# =================================================================== helpers
def _topic_chunks(index: CourseIndex, topic: str, k: int) -> list[dict]:
    if topic.strip():
        return index.search(topic, k=k)
    # No topic: passages holding the most important concepts, taken from each file in
    # turn, so questions over several files cover all of them, not just the biggest.
    per_doc: dict[str, list[dict]] = {}
    seen = set()
    for t in index.keyterms:
        cid = t["chunks"][0] if t["chunks"] else None
        if cid and cid not in seen:
            seen.add(cid)
            chunk = index.by_id[cid]
            per_doc.setdefault(chunk["doc_id"], []).append(chunk)
    for doc_id in dict.fromkeys(c["doc_id"] for c in index.chunks):  # files with no key terms yet
        if doc_id not in per_doc:
            per_doc[doc_id] = _spread([c for c in index.chunks if c["doc_id"] == doc_id], 3)
    queues, out = list(per_doc.values()), []
    while len(out) < k and any(queues):
        for queue in queues:
            if queue and len(out) < k:
                out.append(queue.pop(0))
    return out or index.chunks[:k]
