"""ZGIIS AI Ionosphere Assistant powered by the OpenAI API."""
from __future__ import annotations

from typing import Dict, List, Optional

from zgiis.ai.context import build_context_block, trim_messages
from zgiis.ai.openai_client import openai_api_key, openai_max_output_tokens, responses_complete
from zgiis.ai.scientific_policy import (
    build_scientific_instructions,
    normalise_mode,
)

SYSTEM_PROMPT = build_scientific_instructions("operational")


def grounded_fallback(
    context_text: str,
    tec_summary: Optional[dict],
    sw: Optional[dict],
    ekf_summary: Optional[dict],
    provider_unavailable: bool = False,
) -> str:
    """Deterministic operator brief when OpenAI is not configured."""
    lines = [
        (
            "ZINGSA AI Assistant is running in grounded mode because the language-model provider is unavailable."
            if provider_unavailable
            else "ZINGSA AI Assistant is running in grounded mode (OPENAI_API_KEY not set)."
        ),
        "The following brief uses only live platform context - no invented measurements.",
        "",
    ]
    if context_text:
        lines.append(context_text)
    else:
        lines.append("No live TEC / space-weather / EKF context was available for this request.")
    if sw:
        lines.append("")
        lines.append(
            "Zimbabwe note: NOAA G-scale / Kp describe planetary geomagnetic activity. "
            "Claim a local GNSS effect only when Zimbabwe TEC, S4, CORS performance, or EKF "
            "deviation also supports it."
        )
    if tec_summary or ekf_summary:
        lines.append(
            "Review the live Space Weather cards and EKF overlays before issuing an advisory."
        )
    return "\n".join(lines)


def chat(
    messages: List[Dict[str, str]],
    tec_summary: Optional[dict] = None,
    sw: Optional[dict] = None,
    ekf_summary: Optional[dict] = None,
    live_summary: Optional[dict] = None,
    trend_summary: Optional[dict] = None,
    *,
    observation_brief: str | None = None,
    mode: str | None = None,
    timeout: int = 60,
) -> str:
    """Send chat messages to OpenAI and return the assistant reply."""
    context_text, _, _ = build_context_block(
        tec_summary,
        sw,
        ekf_summary,
        live_summary,
        trend_summary,
    )
    if not openai_api_key():
        return grounded_fallback(context_text, tec_summary, sw, ekf_summary)

    selected_mode = normalise_mode(mode)
    system = build_scientific_instructions(selected_mode, context_text=context_text)
    if observation_brief:
        system += (
            "\n\nUse the timestamped evidence below. Distinguish current, delayed, and stale readings. "
            "Use the selected time window. Only describe changes supported by the supplied timestamps "
            "and observations; for station comparisons use shared bins. Explain potential GNSS effects in "
            "Zimbabwe, and distinguish possible impacts from measured local disruptions. "
            "VTEC is not direct evidence of a positioning failure. "
            "Lead with Key Scientific Insights. "
            "Use plain text, with short paragraphs or bullets.\n\n" + observation_brief
        )

    api_messages = [
        {"role": m["role"], "content": m["content"]}
        for m in trim_messages(messages)
        if m.get("role") in {"user", "assistant"} and m.get("content")
    ]

    reply = responses_complete(
        instructions=system,
        input_messages=api_messages,
        max_output_tokens=openai_max_output_tokens(1024),
        timeout=timeout,
    )
    if not reply:
        raise RuntimeError("OpenAI returned no assistant text.")
    return reply
