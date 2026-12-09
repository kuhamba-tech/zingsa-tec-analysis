"""External scholarly discovery interfaces (OpenAlex, Crossref, NASA ADS).

Phase 1: documented adapters that return structured results when network/API
access is available, and empty results with an explicit reason when not.
Never invent papers, DOIs or abstracts.
"""
from __future__ import annotations

import json
import os
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from typing import Any


@dataclass
class LiteratureHit:
    title: str
    year: int | None
    authors: list[str]
    journal: str | None
    doi: str | None
    url: str | None
    abstract: str | None
    source: str
    relevance_note: str = ""


def _http_get_json(url: str, *, timeout: int = 20, headers: dict[str, str] | None = None) -> dict[str, Any] | list[Any] | None:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "ZINGSA-Scientific-AI/1.0 (mailto:spaceweather@zingsa.co.zw)",
            **(headers or {}),
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def search_openalex(query: str, *, per_page: int = 5, timeout: int = 20) -> dict[str, Any]:
    """Search OpenAlex works. Returns hits or a disclosed unavailable status."""
    if not (query or "").strip():
        return {"provider": "openalex", "available": False, "reason": "empty_query", "hits": []}
    q = urllib.parse.quote(query.strip())
    mail = (os.environ.get("OPENALEX_MAILTO") or "spaceweather@zingsa.co.zw").strip()
    url = f"https://api.openalex.org/works?search={q}&per_page={per_page}&mailto={urllib.parse.quote(mail)}"
    payload = _http_get_json(url, timeout=timeout)
    if not isinstance(payload, dict):
        return {
            "provider": "openalex",
            "available": False,
            "reason": "request_failed_or_offline",
            "hits": [],
        }
    hits: list[LiteratureHit] = []
    for row in payload.get("results") or []:
        authorships = row.get("authorships") or []
        authors = [
            (a.get("author") or {}).get("display_name")
            for a in authorships
            if (a.get("author") or {}).get("display_name")
        ]
        ids = row.get("ids") or {}
        doi = ids.get("doi") or row.get("doi")
        if isinstance(doi, str) and doi.startswith("https://doi.org/"):
            doi = doi.replace("https://doi.org/", "")
        primary = row.get("primary_location") or {}
        source = (primary.get("source") or {}).get("display_name")
        hits.append(
            LiteratureHit(
                title=(row.get("display_name") or "").strip() or "Untitled",
                year=row.get("publication_year"),
                authors=[a for a in authors if a][:8],
                journal=source,
                doi=doi,
                url=ids.get("openalex") or primary.get("landing_page_url"),
                abstract=None,  # OpenAlex abstracts often inverted-index only
                source="openalex",
                relevance_note="OpenAlex search hit — verify relevance before citing.",
            )
        )
    return {
        "provider": "openalex",
        "available": True,
        "query": query,
        "hits": [asdict(h) for h in hits],
    }


def verify_doi_crossref(doi: str, *, timeout: int = 20) -> dict[str, Any]:
    """Verify a DOI against Crossref. Never invent metadata."""
    clean = (doi or "").strip().replace("https://doi.org/", "")
    if not clean:
        return {"provider": "crossref", "available": False, "reason": "empty_doi", "record": None}
    url = f"https://api.crossref.org/works/{urllib.parse.quote(clean)}"
    payload = _http_get_json(url, timeout=timeout)
    if not isinstance(payload, dict) or "message" not in payload:
        return {
            "provider": "crossref",
            "available": False,
            "reason": "not_found_or_offline",
            "doi": clean,
            "record": None,
        }
    msg = payload["message"]
    if not isinstance(msg, dict) or str(msg.get("DOI") or "").casefold() != clean.casefold():
        return {"provider": "crossref", "available": False, "reason": "doi_mismatch", "record": None}
    authors = []
    for a in msg.get("author") or []:
        name = " ".join(p for p in [a.get("given"), a.get("family")] if p).strip()
        if name:
            authors.append(name)
    title_list = msg.get("title") or []
    container = msg.get("container-title") or []
    year = None
    issued = (msg.get("issued") or {}).get("date-parts") or []
    if issued and issued[0]:
        year = issued[0][0]
    return {
        "provider": "crossref",
        "available": True,
        "doi": clean,
        "record": {
            "title": title_list[0] if title_list else None,
            "year": year,
            "authors": authors,
            "journal": container[0] if container else None,
            "url": msg.get("URL") or f"https://doi.org/{clean}",
            "type": msg.get("type"),
        },
    }


def search_nasa_ads(query: str, *, rows: int = 5) -> dict[str, Any]:
    """NASA ADS search. Requires ADS_API_TOKEN; discloses when missing."""
    token = (os.environ.get("ADS_API_TOKEN") or "").strip()
    if not token:
        return {
            "provider": "nasa_ads",
            "available": False,
            "reason": "ADS_API_TOKEN not configured",
            "hits": [],
        }
    if not (query or "").strip():
        return {"provider": "nasa_ads", "available": False, "reason": "empty_query", "hits": []}
    q = urllib.parse.quote(query.strip())
    url = (
        f"https://api.adsabs.harvard.edu/v1/search/query"
        f"?q={q}&fl=title,author,year,doi,bibcode,pub&rows={rows}"
    )
    payload = _http_get_json(url, headers={"Authorization": f"Bearer {token}"})
    if not isinstance(payload, dict):
        return {
            "provider": "nasa_ads",
            "available": False,
            "reason": "request_failed_or_offline",
            "hits": [],
        }
    hits: list[LiteratureHit] = []
    for row in (payload.get("response") or {}).get("docs") or []:
        doi_list = row.get("doi") or []
        doi = doi_list[0] if doi_list else None
        hits.append(
            LiteratureHit(
                title=(row.get("title") or ["Untitled"])[0],
                year=row.get("year"),
                authors=(row.get("author") or [])[:8],
                journal=row.get("pub"),
                doi=doi,
                url=f"https://ui.adsabs.harvard.edu/abs/{row.get('bibcode')}/abstract" if row.get("bibcode") else None,
                abstract=None,
                source="nasa_ads",
                relevance_note="NASA ADS search hit — verify relevance before citing.",
            )
        )
    return {
        "provider": "nasa_ads",
        "available": True,
        "query": query,
        "hits": [asdict(h) for h in hits],
    }


def discover_literature(query: str, *, limit: int = 5) -> dict[str, Any]:
    """Hybrid discovery: OpenAlex always attempted; ADS when token present."""
    openalex = search_openalex(query, per_page=limit)
    ads = search_nasa_ads(query, rows=limit)
    return {
        "query": query,
        "providers": {
            "openalex": openalex,
            "nasa_ads": ads,
            "institutional_drive_rag": {
                "provider": "zinga_drive_rag",
                "note": "Use POST /scientific-rag/ask for institutional Google Drive passages.",
            },
        },
        "guidance": (
            "Cite only retrieved hits after relevance review. "
            "Validate DOIs with verify_doi_crossref before display. "
            "Never invent references to fill a count."
        ),
    }
