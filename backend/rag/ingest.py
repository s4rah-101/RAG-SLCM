"""RAG step 1 - INGEST: turn an uploaded file into text sections.

Each section remembers *where* it came from ("Slide 4", "Page 2", "§ Paging"),
which is what lets the chatbot cite its sources later.
"""
from __future__ import annotations

import posixpath
import re
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from pathlib import Path

SUPPORTED = {".pdf", ".pptx", ".docx", ".txt", ".md"}


@dataclass
class Section:
    text: str
    location: str  # human-readable place in the original file
    title: str = ""  # slide title / heading, boosts retrieval


class IngestError(Exception):
    pass


def extract(path: Path, original_name: str) -> list[Section]:
    ext = Path(original_name).suffix.lower()
    if ext not in SUPPORTED:
        raise IngestError(f"Unsupported file type '{ext}'. Use PDF, PPTX, DOCX, TXT or MD.")
    reader = {".pdf": _pdf, ".pptx": _pptx, ".docx": _docx}.get(ext, _text)
    sections = [s for s in reader(path) if s.text.strip()]
    if not sections:
        raise IngestError("No readable text found. Scanned PDFs need OCR first.")
    return sections


# ---------------------------------------------------------------- PDF
def _pdf(path: Path) -> list[Section]:
    from pypdf import PdfReader

    pages = [page.extract_text() or "" for page in PdfReader(str(path)).pages]
    boilerplate = _repeated_lines(pages)
    out = []
    for number, raw in enumerate(pages, start=1):
        kept = [ln for ln in raw.splitlines() if _footer_key(ln) not in boilerplate]
        text = reflow("\n".join(kept))
        out.append(Section(text, f"Page {number}", _first_line(text)))
    return out


def _footer_key(line: str) -> str:
    """Compare lines ignoring numbers, so 'MIT, Manipal 12' and 'MIT, Manipal 13' match."""
    return re.sub(r"[\d\s]+", " ", line).strip().lower()


def _repeated_lines(pages: list[str]) -> set[str]:
    """Headers/footers (college name, date, page number) repeat on most slides: find them."""
    if len(pages) < 4:
        return set()
    counts: dict[str, int] = {}
    for raw in pages:
        for key in {_footer_key(ln) for ln in raw.splitlines()}:
            if key:
                counts[key] = counts.get(key, 0) + 1
    return {k for k, c in counts.items() if c >= max(3, 0.3 * len(pages))}


def reflow(text: str) -> str:
    """PDF text breaks lines mid-sentence. Re-join wrapped lines, keep bullets and headings."""
    # Slides exported from PowerPoint draw bullets with Wingdings symbols, which come out as
    # "private use" characters (U+E000-U+F8FF). Turn each into a real bullet on its own line.
    text = re.sub(r"\s*[-]+\s*", "\n• ", text)
    lines = [ln.rstrip() for ln in text.splitlines()]
    out: list[str] = []
    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue
        starts_new = (
            not out
            or re.match(r"^([-*•▪●–]|\d+[.)])\s", stripped)
            or out[-1].endswith((".", "!", "?", ":"))
            or (stripped[0].isupper() and len(out[-1]) < 45)
        )
        if starts_new:
            out.append(stripped)
        else:
            out[-1] = f"{out[-1]} {stripped}"
    return "\n".join(out)


# ---------------------------------------------------------------- PowerPoint / Word
# .pptx and .docx files are just ZIP archives of XML. We read them with the
# standard library only (zipfile + ElementTree): no extra packages, nothing to
# break on locked-down lab machines, and easy to explain.
NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}


def _xml(zf: zipfile.ZipFile, name: str):
    return ET.fromstring(zf.read(name))


def _rels(zf: zipfile.ZipFile, rels_path: str) -> dict[str, tuple[str, str]]:
    """Relationship id -> (type, target) from a _rels/*.rels file."""
    if rels_path not in zf.namelist():
        return {}
    return {r.get("Id"): (r.get("Type", ""), r.get("Target", "")) for r in _xml(zf, rels_path).findall("rel:Relationship", NS)}


def _paragraphs(element) -> list[str]:
    lines = []
    for para in element.iter(f"{{{NS['a']}}}p"):
        text = "".join(t.text or "" for t in para.iter(f"{{{NS['a']}}}t")).strip()
        if text:
            lines.append(text)
    return lines


def _pptx(path: Path) -> list[Section]:
    out = []
    with zipfile.ZipFile(path) as zf:
        # Slide order comes from presentation.xml (file names can be out of order).
        rels = _rels(zf, "ppt/_rels/presentation.xml.rels")
        order = [rels[s.get(f"{{{NS['r']}}}id")][1] for s in _xml(zf, "ppt/presentation.xml").iter(f"{{{NS['p']}}}sldId")]
        slide_files = [posixpath.normpath(posixpath.join("ppt", t)) for t in order] or sorted(
            (n for n in zf.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
            key=lambda n: int(re.search(r"(\d+)", n.rsplit("/", 1)[1]).group(1)),
        )
        for number, name in enumerate(slide_files, start=1):
            root = _xml(zf, name)
            title, lines = "", []
            for shape in root.iter(f"{{{NS['p']}}}sp"):
                ph = shape.find(".//p:nvPr/p:ph", NS)
                kind = ph.get("type", "") if ph is not None else ""
                if kind in ("sldNum", "dt", "ftr"):
                    continue  # slide number, date, footer: noise
                text = _paragraphs(shape)
                if kind in ("title", "ctrTitle") and text:
                    title = " ".join(text)
                lines.extend(text)
            for frame in root.iter(f"{{{NS['p']}}}graphicFrame"):  # tables
                for row in frame.iter(f"{{{NS['a']}}}tr"):
                    cells = [" ".join(_paragraphs(tc)) for tc in row.iter(f"{{{NS['a']}}}tc")]
                    lines.append(" | ".join(cells))
            folder, file = name.rsplit("/", 1)
            for kind, target in _rels(zf, f"{folder}/_rels/{file}.rels").values():
                if kind.endswith("/notesSlide"):
                    notes_root = _xml(zf, posixpath.normpath(posixpath.join(folder, target)))
                    notes = [t for sp in notes_root.iter(f"{{{NS['p']}}}sp")
                             if (ph := sp.find(".//p:nvPr/p:ph", NS)) is not None and ph.get("type") == "body"
                             for t in _paragraphs(sp)]
                    if notes:
                        lines.append("Speaker notes: " + " ".join(notes))
            out.append(Section("\n".join(lines), f"Slide {number}", title))
    return out


def _docx(path: Path) -> list[Section]:
    w = NS["w"]
    with zipfile.ZipFile(path) as zf:
        body = _xml(zf, "word/document.xml").find("w:body", NS)
    out: list[Section] = []
    heading, buffer, tables = "Introduction", [], 0
    for block in body:
        if block.tag == f"{{{w}}}p":
            text = "".join(t.text or "" for t in block.iter(f"{{{w}}}t")).strip()
            if not text:
                continue
            style = block.find("w:pPr/w:pStyle", NS)
            style_name = (style.get(f"{{{w}}}val", "") if style is not None else "").lower()
            if style_name.startswith(("heading", "title")):
                if buffer:
                    out.append(Section("\n".join(buffer), f"§ {heading}", heading))
                heading, buffer = text, [text]
            else:
                buffer.append(text)
        elif block.tag == f"{{{w}}}tbl":
            if buffer:  # keep reading order: text before the table comes first
                out.append(Section("\n".join(buffer), f"§ {heading}", heading))
                buffer = []
            tables += 1
            rows = []
            for row in block.iter(f"{{{w}}}tr"):
                cells = ["".join(t.text or "" for t in tc.iter(f"{{{w}}}t")).strip() for tc in row.iter(f"{{{w}}}tc")]
                rows.append(" | ".join(cells))
            out.append(Section("\n".join(rows), f"Table {tables} (near § {heading})", heading))
    if buffer:
        out.append(Section("\n".join(buffer), f"§ {heading}", heading))
    return out


# ---------------------------------------------------------------- Text / Markdown
def _text(path: Path) -> list[Section]:
    raw = path.read_text(encoding="utf-8", errors="ignore")
    out: list[Section] = []
    heading, buffer = "Start", []
    for line in raw.splitlines():
        match = re.match(r"^#{1,6}\s+(.*)", line)
        if match:
            if any(b.strip() for b in buffer):
                out.append(Section("\n".join(buffer), f"§ {heading}", heading))
            heading, buffer = _clean_md(match.group(1)), [_clean_md(match.group(1))]
        else:
            buffer.append(_clean_md(line))
    if any(b.strip() for b in buffer):
        out.append(Section("\n".join(buffer), f"§ {heading}", heading))
    return out


def _clean_md(line: str) -> str:
    line = re.sub(r"[*_`]{1,3}([^*_`]+)[*_`]{1,3}", r"\1", line)  # bold/italic/code
    line = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", line)  # links
    return line.strip()


def _first_line(text: str) -> str:
    first = text.strip().splitlines()[0] if text.strip() else ""
    return first if len(first) < 80 else ""
