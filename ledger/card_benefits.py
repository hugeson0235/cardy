"""Local retrieval from the Korean card benefits reference."""

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import re
import unicodedata


DEFAULT_KNOWLEDGE_PATH = Path(__file__).resolve().parents[1] / "docs/knowledge/korean-cards-benefits.md"
_HEADING = re.compile(r"^ {0,3}(#{1,3})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$")
_WORD = re.compile(r"[^\W_]+")
_EXCERPT_CHARS = 240
_GENERIC_QUERY_WORDS = frozenset({"카드", "카드는", "카드를", "추천", "추천해", "추천해주세요", "알려줘", "알려주세요", "어떤"})
_BENEFIT_KEYWORDS = {
    "카페": {"커피", "커피전문점", "스타벅스", "폴바셋"},
    "커피": {"카페", "커피전문점", "스타벅스", "폴바셋"},
    "배달": {"배달의민족", "배민", "요기요", "쿠팡이츠"},
}


def _words(value: str) -> list[str]:
    return _WORD.findall(unicodedata.normalize("NFKC", value).casefold())


def _bigrams(word: str) -> frozenset[str]:
    return frozenset(word[index:index + 2] for index in range(len(word) - 1))


@dataclass(frozen=True)
class _SearchText:
    words: frozenset[str]
    bigrams: frozenset[str]
    phrase: str

    @classmethod
    def index(cls, text: str, *, expand_benefits: bool = False) -> "_SearchText":
        tokens = _words(text)
        words = frozenset(tokens)
        if expand_benefits:
            words |= {topic for topic, keywords in _BENEFIT_KEYWORDS.items() if words & keywords}
        bigrams = frozenset(bigram for token in words for bigram in _bigrams(token))
        return cls(words, bigrams, f" {' '.join(tokens)} ")

    def score(self, terms: dict[str, frozenset[str]], phrases: tuple[str, ...]) -> float:
        score = sum(1.0 for word in terms if word in self.words)
        for word, bigrams in terms.items():
            if word not in self.words:
                overlap = len(bigrams & self.bigrams) / len(bigrams)
                if overlap >= 0.5:
                    score += 0.6 * overlap
        return score + sum(2.0 for phrase in phrases if phrase in self.phrase)


@dataclass(frozen=True)
class _Section:
    title: str
    parent_document: str
    content: str
    title_index: _SearchText
    parent_index: _SearchText
    content_index: _SearchText

    def score(self, terms: dict[str, frozenset[str]], phrases: tuple[str, ...]) -> float:
        return (
            4 * self.title_index.score(terms, phrases)
            + 2 * self.parent_index.score(terms, phrases)
            + self.content_index.score(terms, phrases)
        )

    def result(self) -> dict[str, str]:
        excerpt = self.content[:_EXCERPT_CHARS].rstrip()
        if len(self.content) > _EXCERPT_CHARS:
            excerpt += "…"
        return {"title": self.title, "parent_document": self.parent_document, "content": excerpt}


def _read_sections(path: Path) -> list[_Section]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []

    sections: list[_Section] = []
    headings: list[tuple[int, int, str]] = []

    def save_parent(end: int) -> None:
        if not headings:
            return

        parent_start, parent_level, parent_title = headings[0]
        parent_document = "\n".join(lines[parent_start:end]).strip() if parent_level == 2 else ""
        for index, (start, level, title) in enumerate(headings):
            stop = headings[index + 1][0] if index + 1 < len(headings) else end
            content = "\n".join(lines[start + 1:stop]).strip()
            if not content:
                continue

            parent_context = parent_title if parent_document and level == 3 else ""
            sections.append(_Section(
                title,
                parent_document or "\n".join(lines[start:stop]).strip(),
                content,
                _SearchText.index(title),
                _SearchText.index(parent_context),
                _SearchText.index(content, expand_benefits=True),
            ))

    for index, line in enumerate(lines):
        heading = _HEADING.match(line)
        if heading is None:
            continue
        level = len(heading[1])
        if level < 3:
            save_parent(index)
            headings.clear()
        if level > 1:
            headings.append((index, level, heading[2]))

    save_parent(len(lines))
    return sections


class KnowledgeBase:
    def __init__(self, path: Path = DEFAULT_KNOWLEDGE_PATH) -> None:
        self._sections = _read_sections(Path(path))

    def retrieve_card_benefits(self, query: str, top_k: int = 5) -> list[dict[str, str]]:
        """Return ranked excerpts with the full parent Markdown for grounding."""
        tokens = _words(query)
        terms = {word: _bigrams(word) for word in tokens if len(word) > 1 and word not in _GENERIC_QUERY_WORDS}
        if not terms:
            return []
        phrases = tuple(dict.fromkeys(f" {left} {right} " for left, right in zip(tokens, tokens[1:])))
        scores = ((section.score(terms, phrases), section) for section in self._sections)
        ranked = sorted(scores, key=lambda match: match[0], reverse=True)
        return [section.result() for score, section in ranked[:max(1, min(top_k, 8))] if score > 0]


@lru_cache(maxsize=1)
def _default_knowledge_base() -> KnowledgeBase:
    return KnowledgeBase()


def retrieve_card_benefits(query: str, top_k: int = 5) -> list[dict[str, str]]:
    return _default_knowledge_base().retrieve_card_benefits(query, top_k)
