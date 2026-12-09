"""Public journal metadata relevant to a dashboard analysis."""
import re
from functools import lru_cache
from time import monotonic
from urllib.parse import quote

from zgiis.scientific_rag.literature_discovery import search_openalex, verify_doi_crossref

TOPICS = {
    "wind": "high speed solar wind streams geomagnetic response",
    "bz": "southward interplanetary magnetic field dayside reconnection geomagnetic storms",
    "pressure": "Earth magnetopause compression solar wind dynamic pressure geomagnetic response",
    "dst": "Dst ring current geomagnetic storm solar wind coupling",
    "xray": "solar flare X-ray D region HF radio absorption",
    "stations": "Southern Africa Zimbabwe low latitude ionospheric total electron content GNSS variability",
}
OTHER_PLANETS = re.compile(r"\b(?:hermaean|mercury|mercurian|venus|venusian|mars|martian|jupiter|jovian|saturn)\b", re.I)


def analysis_references(topic: str) -> dict:
    return _verified_matches(topic, int(monotonic() // 900))


@lru_cache(maxsize=24)
def _verified_matches(topic: str, _cache_interval: int) -> dict:
    discovery = search_openalex(TOPICS[topic], per_page=5, timeout=3)
    if not discovery.get("available"):
        return {"status": "unavailable", "references": []}
    hits = discovery.get("hits") or []
    references = []
    seen = set()
    for hit in hits[:4]:
        doi = str(hit.get("doi") or "").strip().lower()
        if not doi.startswith("10.") or doi in seen:
            continue
        seen.add(doi)
        checked = verify_doi_crossref(doi, timeout=2)
        record = checked.get("record") or {}
        if (
            not checked.get("available")
            or checked.get("doi", "").lower() != doi
            or record.get("type") != "journal-article"
            or not record.get("title")
            or OTHER_PLANETS.search(record["title"])
        ):
            continue
        references.append({
            "doi": doi,
            "title": record["title"],
            "year": record.get("year"),
            "journal": record.get("journal"),
            "authors": record.get("authors") or [],
            "url": f"https://doi.org/{quote(doi, safe='/')}",
        })
        if len(references) == 3:
            break
    return {"status": "verified" if references else "no_verified_matches", "references": references}
