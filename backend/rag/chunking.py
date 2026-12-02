"""RAG step 2 - CHUNK: split sections into small, overlapping passages.

Why chunk at all? A retriever can only hand the LLM a few passages, so each
passage should be about one idea. ~140 words per chunk with a one-sentence
overlap keeps an idea together even when it spans a chunk boundary.
"""
from __future__ import annotations

from .ingest import Section
from .text_utils import sentences, word_count

MAX_WORDS = 140
OVERLAP_SENTENCES = 1


def chunk_sections(sections: list[Section], doc_id: str) -> list[dict]:
    chunks: list[dict] = []

    def emit(buffer: list[str], section: Section) -> None:
        chunks.append(
            {
                "id": f"{doc_id}-{len(chunks)}",
                "doc_id": doc_id,
                "text": "\n".join(buffer),
                "loc": section.location,
                "title": section.title,
            }
        )

    for section in sections:
        buffer: list[str] = []
        words = 0
        has_new = False  # does the buffer hold anything not yet emitted?
        for sentence in sentences(section.text):
            n = word_count(sentence)
            if buffer and has_new and words + n > MAX_WORDS:
                emit(buffer, section)
                buffer = buffer[-OVERLAP_SENTENCES:]
                words = sum(word_count(s) for s in buffer)
                has_new = False
            buffer.append(sentence)
            words += n
            has_new = True
        if buffer and has_new:
            emit(buffer, section)
    return chunks
