"""Key-term mining: find the course's important concepts without any AI.

These terms power the offline MCQ/exam generators, the flashcards and the
"Constellation" concept map. A term scores high when it is frequent in the
course but concentrated in a few passages (the TF-IDF idea), and multi-word
phrases like "page table" get a bonus because they are usually real concepts.
"""
from __future__ import annotations

import math
import re
from collections import Counter, defaultdict

from .text_utils import GENERIC, STOPWORDS, sentences, word_count

_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9+#]*(?:-[A-Za-z0-9]+)*")
_DEFINITION_CUE = r"\s+(?:is|are|refers to|means|was|can be defined as|is defined as|describes)\b"


# Lecture notes define their concepts in recognisable ways. Each pattern captures a term.
_DEFINED_PATTERNS = [
    # "A semaphore is ...", "Thrashing occurs when ...", "Mutual exclusion means ..."
    re.compile(r"^(?:An?|The)?\s*([A-Za-z][\w'\-]*(?:\s+[A-Za-z][\w'\-]*){0,3}?)\s+(?:is|are|refers to|occurs when|"
               r"occurs|means|exists when|is defined as|can be defined as)\s", re.M),
    # "Translation Lookaside Buffer (TLB)"
    re.compile(r"((?:[A-Z][\w\-]*\s+){1,4}[A-Z][\w\-]*)\s*\(([A-Z]{2,6})\)"),
    # "... a small unit of CPU time called a time quantum"
    re.compile(r"\b(?:called|known as|termed)\s+(?:an?\s+|the\s+)?([a-z][\w\-]*(?:\s+[a-z][\w\-]*){0,2})"),
]
_LEADING_JUNK = {"each", "every", "this", "that", "these", "those", "it", "if", "in", "when", "there", "such",
                 "which", "what", "one", "its", "their", "all", "any", "some", "both", "however", "here"}


def _defined_terms(chunks: list[dict]) -> Counter:
    found: Counter = Counter()
    for chunk in chunks:
        for sent in sentences(chunk["text"]) + ([chunk["title"]] if chunk.get("title") else []):
            for pattern in _DEFINED_PATTERNS:
                for match in pattern.finditer(sent):
                    for group in match.groups():
                        term = group.strip(" -'")
                        words = term.split()
                        if not words or words[0].lower() in _LEADING_JUNK or words[0].lower() in STOPWORDS:
                            continue
                        if all(w.lower() in STOPWORDS | GENERIC for w in words) or len(term) < 3:
                            continue
                        found[term] += 1
    return found


def extract_keyterms(chunks: list[dict], top: int = 40) -> list[dict]:
    if not chunks:
        return []
    tf: Counter = Counter()
    chunk_sets: dict[str, set[str]] = defaultdict(set)
    surface: dict[str, Counter] = defaultdict(Counter)  # remember original casing

    seen_sentences: set[str] = set()  # chunks overlap by one sentence; count each sentence once
    for chunk in chunks:
        for sent in sentences(chunk["text"]):
            if sent in seen_sentences:
                continue
            seen_sentences.add(sent)
            # Punctuation ends a phrase: "responsiveness, resource sharing" is two ideas.
            for clause in re.split(r"[,;:()\"“”]|\s[-–]\s", sent):
                run: list[str] = []
                for word in _TOKEN.findall(clause) + [""]:
                    low = word.lower()
                    if word and low not in STOPWORDS and low not in GENERIC and len(word) > 2:
                        run.append(word)
                        continue
                    for n in (1, 2, 3):
                        for i in range(len(run) - n + 1):
                            words = run[i : i + n]
                            key = " ".join(w.lower() for w in words)
                            tf[key] += 1
                            chunk_sets[key].add(chunk["id"])
                            surface[key][" ".join(words)] += 1
                    run = []

    # Explicitly defined terms get counted (with exact phrase matching) and a big bonus.
    defined = _defined_terms(chunks)
    # Slide titles make good topics only when they are short names ("Circular Queue"), not
    # sentences ("Configuration when stack i meets stack i + 1, ...") or "X: Y" subtitles.
    headings = {
        t.lower(): t for t in (c.get("title", "").strip() for c in chunks)
        if t and len(t.split()) <= 4 and len(t) <= 40 and not re.search(r"[:,()\-–=+\d]", t)
    }
    defined_keys = set()
    for term in list(defined) + [h for h in headings.values() if h.lower() not in {d.lower() for d in defined}]:
        key = term.lower()
        pattern = re.compile(rf"\b{re.escape(term)}\b", re.I)
        for chunk in chunks:
            hits = len(pattern.findall(f"{chunk.get('title', '')}\n{chunk['text']}"))
            if hits:
                chunk_sets[key].add(chunk["id"])
                if key not in defined_keys:
                    tf[key] = 0
                defined_keys.add(key)
                tf[key] += hits
        surface[key][term] += 5

    total = len(chunks)
    scored = []
    for key, freq in tf.items():
        df = len(chunk_sets[key])
        if not df:
            continue
        n_words = key.count(" ") + 1
        is_defined = key in defined_keys
        is_acronym = bool(re.fullmatch(r"[A-Z]{2,6}", surface[key].most_common(1)[0][0]))
        if not is_defined and (freq < 2 or (total > 6 and df / total > 0.6)):
            continue
        if key.replace(" ", "").isdigit() or (n_words == 1 and re.search(r"(ed|ly)$", key) and not is_defined):
            continue
        idf = math.log((total + 1) / df) + 1
        score = (1 + math.log(freq)) * idf * (1 + 0.5 * (n_words - 1))
        if key in headings:
            score *= 1.3  # section headings: good topics, but rarely "defined"
        elif is_defined:
            score *= 2.5
        elif n_words == 1 and not is_acronym:
            score *= 0.45  # lone words ("memory", "state") are rarely good exam topics
        scored.append((score, key))
    scored.sort(reverse=True)

    # Drop a shorter term when a longer selected phrase explains most of its uses
    # ("table" vs "page table"), and vice versa for weak long phrases.
    chosen: list[str] = []
    for score, key in scored:
        if len(chosen) >= top:
            break
        redundant = False
        for other in chosen:
            if f" {key} " in f" {other} " and tf[key] < 1.6 * tf[other]:
                redundant = True
            elif f" {other} " in f" {key} " and tf[key] < 0.5 * tf[other]:
                redundant = True
        if not redundant:
            chosen.append(key)

    by_id = {c["id"]: c for c in chunks}
    max_score = max((s for s, _ in scored), default=1)
    score_of = dict((k, s) for s, k in scored)
    terms = []
    for key in chosen:
        display = surface[key].most_common(1)[0][0]  # most common original casing
        sentence, chunk_id = best_sentence(display, [by_id[c] for c in chunk_sets[key]])
        defines = bool(sentence) and bool(
            re.match(rf"^(?:an?\s+|the\s+)?{re.escape(display)}(?:\s*\([A-Z]{{2,6}}\))?{_DEFINITION_CUE}", sentence, re.I)
        )
        terms.append(
            {
                "term": display,
                "key": key,
                "defined": defines,
                "score": round(score_of[key] / max_score, 3),
                "freq": tf[key],
                "chunks": sorted(chunk_sets[key]),
                "definition": sentence,
                "definition_chunk": chunk_id,
            }
        )
    return terms


def best_sentence(term: str, chunks: list[dict]) -> tuple[str, str | None]:
    """The sentence that best *defines* a term, preferring 'X is ...' patterns."""
    pattern = re.compile(rf"\b{re.escape(term)}\b", re.I)
    definition = re.compile(rf"^(?:an?\s+|the\s+)?{re.escape(term)}(?:\s*\([A-Z]{{2,6}}\))?{_DEFINITION_CUE}", re.I)
    best, best_score, best_chunk = "", -1.0, None
    for chunk in chunks:
        for sent in sentences(chunk["text"]):
            if not pattern.search(sent):
                continue
            n = word_count(sent)
            score = 0.0
            if definition.search(sent):
                score += 4
            elif re.search(_DEFINITION_CUE, sent, re.I):
                score += 1
            if 7 <= n <= 40:
                score += 1.5
            if n > 55 or n < 4:
                score -= 2
            if sent.endswith(":"):
                score -= 1.5
            if score > best_score:
                best, best_score, best_chunk = sent, score, chunk["id"]
    return best, best_chunk


def build_graph(terms: list[dict], max_edges_per_node: int = 4) -> dict:
    """Concept map: two terms are linked when they appear in the same passage."""
    nodes = [{"id": t["key"], "label": t["term"], "score": t["score"]} for t in terms]
    weights: Counter = Counter()
    for i, a in enumerate(terms):
        a_chunks = set(a["chunks"])
        for b in terms[i + 1 :]:
            if f" {a['key']} " in f" {b['key']} " or f" {b['key']} " in f" {a['key']} ":
                continue
            shared = len(a_chunks & set(b["chunks"]))
            if shared:
                weights[(a["key"], b["key"])] = shared
    per_node: Counter = Counter()
    edges = []
    for (a, b), w in weights.most_common():
        if per_node[a] < max_edges_per_node and per_node[b] < max_edges_per_node:
            edges.append({"source": a, "target": b, "weight": w})
            per_node[a] += 1
            per_node[b] += 1
    return {"nodes": nodes, "edges": edges}
