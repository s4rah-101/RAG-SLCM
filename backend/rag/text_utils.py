"""Small text helpers shared by every RAG step.

Keeping these in one place means retrieval, key-term extraction and the
offline generators all "see" text the same way.
"""
import re

# Words that carry almost no meaning on their own. We ignore them when
# matching a question against the course material.
STOPWORDS = frozenset(
    """a about above after again against all also am an and any are as at be because been
    before being below between both but by can cannot could did do does doing down during each
    either else etc few for from further get gets got had has have having he her here hers him
    his how however i if in into is it its itself just let like made make many may me might more
    most much must my no nor not now of off often on once one only or other our out over own per
    same she should since so some such than that the their them then there these they this those
    through thus to too two under until up upon us use used uses using very via was we were what
    when where whether which while who whom whose why will with within without would yet you your
    explain describe define tell give show list briefly difference differences differ compare comparison
    contrast mean meaning meant work works working happen happens purpose role example detail details
    another others whole every""".split()
)

# Words that are common in lecture notes but are never a useful "topic".
GENERIC = frozenset(
    """example examples figure fig slide slides lecture lectures chapter unit section page note
    notes following given called known include includes including different various important
    introduction overview summary definition type types way ways part parts case cases thing
    things number numbers new first second third key main basic general simple point points
    time times result results value values set sets kind kinds form forms step steps""".split()
)

_WORD = re.compile(r"[a-z0-9][a-z0-9+#]*")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])")
_BULLET = re.compile(r"^\s*(?:[-*•▪●◦–>]+|\d+[.)])\s+")


def normalize_token(word: str) -> str:
    """Very light stemming so 'processes' and 'process' match."""
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 4 and word.endswith("sses"):
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
        return word[:-1]
    return word


def tokenize(text: str) -> list[str]:
    """Lower-case content words, with stopwords removed."""
    words = _WORD.findall(text.lower().replace("-", " "))
    return [normalize_token(w) for w in words if len(w) > 1 and w not in STOPWORDS]


def sentences(text: str) -> list[str]:
    """Split text into sentences. Each line (e.g. a slide bullet) is also a boundary."""
    out = []
    for line in text.splitlines():
        line = _BULLET.sub("", line).strip()
        if not line:
            continue
        out.extend(s.strip() for s in _SENTENCE_END.split(line) if s.strip())
    return out


def word_count(text: str) -> int:
    return len(text.split())
