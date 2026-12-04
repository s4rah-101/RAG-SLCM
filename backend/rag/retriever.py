"""RAG step 3 - RETRIEVE: find the passages that best match a question.

Two retrievers, combined:

* BM25 (always on): the classic keyword-ranking formula used by search
  engines. Rare words that appear in the question count a lot; common words
  count little; long passages don't win just by being long.
* Semantic search (optional, SEMANTIC_SEARCH=1): passages and question are
  turned into embedding vectors and compared by cosine similarity, so
  "CPU scheduling" can match "process scheduler" even with no shared words.

When both are on, results are merged with Reciprocal Rank Fusion (RRF).
"""
from __future__ import annotations

import math
import os
from collections import Counter
from functools import cached_property

from .keyterms import build_graph, extract_keyterms
from .text_utils import tokenize


class BM25:
    def __init__(self, texts: list[str], k1: float = 1.5, b: float = 0.75):
        self.k1, self.b = k1, b
        self.tokens = [tokenize(t) for t in texts]
        self.tf = [Counter(toks) for toks in self.tokens]
        self.lengths = [len(toks) for toks in self.tokens]
        self.n = len(texts)
        self.avgdl = (sum(self.lengths) / self.n) if self.n else 1.0
        self.df: Counter = Counter()
        for toks in self.tokens:
            self.df.update(set(toks))

    def idf(self, term: str) -> float:
        df = self.df.get(term, 0)
        return math.log(1 + (self.n - df + 0.5) / (df + 0.5))

    def scores(self, query: str) -> list[float]:
        q_terms = tokenize(query)
        out = []
        for tf, length in zip(self.tf, self.lengths):
            s = 0.0
            for term in q_terms:
                f = tf.get(term, 0)
                if f:
                    norm = f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * length / self.avgdl))
                    s += self.idf(term) * norm
            out.append(s)
        return out


class CourseIndex:
    """Everything the generators need to know about one course's materials."""

    def __init__(self, docs: list[dict]):
        self.docs = {d["id"]: d for d in docs}
        self.chunks: list[dict] = [c for d in docs for c in d["chunks"]]
        self.by_id = {c["id"]: c for c in self.chunks}
        # The slide title / heading is indexed too, so "paging" finds the "Paging" slide.
        self.bm25 = BM25([f"{c.get('title', '')}\n{c['text']}" for c in self.chunks])
        self.semantic = Semantic.load(self.chunks) if os.getenv("SEMANTIC_SEARCH") == "1" else None

    # ---------------------------------------------------------- search
    def search(self, query: str, k: int = 6) -> list[dict]:
        if not self.chunks:
            return []
        bm = self.bm25.scores(query)
        bm_rank = [i for i in sorted(range(len(bm)), key=lambda i: -bm[i]) if bm[i] > 0]
        if self.semantic is None:
            ranked = bm_rank
        else:
            sem = self.semantic.scores(query)
            sem_rank = sorted(range(len(sem)), key=lambda i: -sem[i])[: max(k * 3, 10)]
            fused: Counter = Counter()
            for ranking in (bm_rank[: max(k * 3, 10)], sem_rank):
                for pos, i in enumerate(ranking):
                    fused[i] += 1 / (60 + pos)  # RRF with the standard k=60
            ranked = [i for i, _ in fused.most_common()]
        return [dict(self.chunks[i], score=round(bm[i], 3)) for i in ranked[:k]]

    def grounding(self, query: str, hits: list[dict]) -> float:
        """0..1: how much of the question's meaning is covered by the top passages.

        Each question word is weighted by its IDF, so missing a rare, specific word
        (e.g. 'Belady') hurts far more than missing a common one.
        """
        q = set(tokenize(query))
        if not q or not hits:
            return 0.0
        covered_tokens = set()
        for h in hits[:3]:
            covered_tokens |= set(tokenize(f"{h.get('title', '')} {h['text']}"))
        # A word that appears nowhere in the notes ("photosynthesis" in an OS course) is the strongest
        # sign the question is off-syllabus, so it weighs twice as much as the rarest known word.
        unseen = 2 * self.bm25.idf("\0never-seen")
        weights = {t: self.bm25.idf(t) if t in self.bm25.df else unseen for t in q}
        lexical = sum(w for t, w in weights.items() if t in covered_tokens) / sum(weights.values())
        if self.semantic is None:
            return round(lexical, 2)
        best = max(self.semantic.scores(query)[self.chunks.index(self.by_id[hits[0]["id"]])], 0)
        return round(0.5 * lexical + 0.5 * min(max((best - 0.45) / 0.35, 0), 1), 2)

    def idf(self, token: str) -> float:
        return self.bm25.idf(token)

    def doc_name(self, doc_id: str) -> str:
        return self.docs.get(doc_id, {}).get("name", "Unknown")

    def cite(self, n: int, chunk: dict) -> dict:
        return {
            "n": n,
            "chunk_id": chunk["id"],
            "doc": self.doc_name(chunk["doc_id"]),
            "loc": chunk["loc"],
            "snippet": chunk["text"][:220],
        }

    # ---------------------------------------------------------- concepts
    @cached_property
    def keyterms(self) -> list[dict]:
        return extract_keyterms(self.chunks)

    @cached_property
    def graph(self) -> dict:
        return build_graph(self.keyterms)

    def neighbours(self, key: str) -> list[str]:
        out = []
        for e in self.graph["edges"]:
            if e["source"] == key:
                out.append(e["target"])
            elif e["target"] == key:
                out.append(e["source"])
        return out

    def keyterms_for(self, topic: str | None) -> list[dict]:
        """Key terms, optionally restricted to passages about `topic`."""
        if not topic or not topic.strip():
            return list(self.keyterms)
        hit_ids = {h["id"] for h in self.search(topic, k=10)}
        focused = [t for t in self.keyterms if hit_ids & set(t["chunks"])]
        return focused or list(self.keyterms)


class Semantic:
    """Optional embedding search (pip install fastembed). Vectors are cached in memory."""

    _model = None
    _cache: dict[str, list[float]] = {}

    def __init__(self, chunks: list[dict]):
        self.chunk_ids = [c["id"] for c in chunks]
        missing = [c for c in chunks if c["id"] not in self._cache]
        if missing:
            vectors = self.model().embed([c["text"] for c in missing])
            for c, v in zip(missing, vectors):
                Semantic._cache[c["id"]] = self._unit(list(v))

    @classmethod
    def load(cls, chunks):
        try:
            return cls(chunks) if chunks else None
        except Exception as exc:  # model download failed, package missing, ...
            print(f"[semantic search disabled] {exc}")
            return None

    @classmethod
    def model(cls):
        if cls._model is None:
            from fastembed import TextEmbedding

            cls._model = TextEmbedding(os.getenv("EMBEDDING_MODEL", "BAAI/bge-small-en-v1.5"))
        return cls._model

    @staticmethod
    def _unit(v: list[float]) -> list[float]:
        norm = math.sqrt(sum(x * x for x in v)) or 1.0
        return [x / norm for x in v]

    def scores(self, query: str) -> list[float]:
        q = self._unit(list(next(iter(self.model().embed([query])))))
        return [sum(a * b for a, b in zip(q, self._cache[cid])) for cid in self.chunk_ids]
