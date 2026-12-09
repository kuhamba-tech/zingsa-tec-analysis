"""Scientific Knowledge Assistant answers grounded in Drive passages + optional live context."""
from __future__ import annotations

from typing import Any

from zgiis.ai.openai_client import openai_api_key, openai_max_output_tokens, responses_complete
from zgiis.ai.scientific_policy import build_scientific_instructions, normalise_mode
from zgiis.scientific_rag.literature_discovery import discover_literature
from zgiis.scientific_rag.retrieve import format_evidence_block, retrieve_evidence


def _format_discovery_block(discovery: dict[str, Any]) -> str:
    lines: list[str] = [
        "External scholarly discovery hits (verify before citing; metadata only — not full-text review):"
    ]
    providers = discovery.get("providers") or {}
    for name in ("openalex", "nasa_ads"):
        block = providers.get(name) or {}
        if not block.get("available"):
            lines.append(f"- {name}: unavailable ({block.get('reason', 'n/a')})")
            continue
        hits = block.get("hits") or []
        if not hits:
            lines.append(f"- {name}: available but no hits")
            continue
        for i, hit in enumerate(hits[:5], start=1):
            authors = ", ".join((hit.get("authors") or [])[:3])
            year = hit.get("year") or "n.d."
            doi = hit.get("doi")
            doi_bit = f" DOI {doi}" if doi else ""
            lines.append(
                f"- [{name}:{i}] {authors} ({year}). {hit.get('title')}. "
                f"{hit.get('journal') or 'Journal n/a'}.{doi_bit}"
            )
    lines.append(str(discovery.get("guidance") or ""))
    return "\n".join(lines)


def answer_scientific_question(
    question: str,
    *,
    include_live_context: bool = True,
    live_context: str | None = None,
    mode: str | None = "research",
    include_external_discovery: bool = True,
) -> dict[str, Any]:
    evidence = retrieve_evidence(question, top_k=6)
    evidence_block = format_evidence_block(evidence)
    audience_mode = normalise_mode(mode)
    answer_mode = "literature+observations" if include_live_context and live_context else "literature-only"

    discovery = None
    discovery_block = ""
    if include_external_discovery and len(evidence) < 3:
        try:
            discovery = discover_literature(question, limit=5)
            discovery_block = _format_discovery_block(discovery)
        except Exception:
            discovery = {
                "available": False,
                "reason": "discovery_failed",
            }

    combined_evidence = evidence_block
    if discovery_block:
        combined_evidence = (
            f"{evidence_block}\n\n{discovery_block}" if evidence_block else discovery_block
        )

    if not openai_api_key():
        return {
            "mode": answer_mode,
            "audience_mode": audience_mode,
            "answer": (
                "OPENAI_API_KEY is not configured, so a generated synthesis is unavailable. "
                "Retrieved evidence passages are listed below for manual scientific review."
            ),
            "evidence": evidence,
            "evidence_block": evidence_block,
            "literature_discovery": discovery,
        }
    if not evidence and not discovery_block:
        return {
            "mode": answer_mode,
            "audience_mode": audience_mode,
            "answer": (
                "No indexed scientific passages were retrieved and external discovery returned no usable hits. "
                "Synchronise the Google Drive library and/or configure ADS/OpenAlex access before literature questions. "
                "ZINGSA live measurements were not substituted with literature values."
            ),
            "evidence": [],
            "evidence_block": evidence_block,
            "literature_discovery": discovery,
        }

    user = (
        f"Question: {question}\n\n"
        f"Answer mode: {answer_mode}\n\n"
        f"Retrieved evidence:\n{combined_evidence}\n\n"
    )
    if include_live_context and live_context:
        user += f"ZINGSA observation context (authoritative for numbers):\n{live_context}\n\n"
    user += (
        "Write a concise scientific answer. Lead with Key Scientific Insights, "
        "then use the mandatory section framework where evidence supports it. "
        "Cite Drive passages with [n]. Treat external discovery hits as candidate references only "
        "after stating they were not full-text reviewed unless an abstract/full text was supplied."
    )

    answer = responses_complete(
        instructions=build_scientific_instructions(
            audience_mode,
            context_text=live_context if include_live_context else "",
            evidence_text=combined_evidence,
        ),
        input_messages=[{"role": "user", "content": user}],
        max_output_tokens=openai_max_output_tokens(1200),
        timeout=90,
    ) or "No assistant text returned."

    return {
        "mode": answer_mode,
        "audience_mode": audience_mode,
        "answer": answer,
        "evidence": evidence,
        "evidence_block": evidence_block,
        "literature_discovery": discovery,
    }
