from __future__ import annotations

import asyncio
import logging
import os
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

from backend.deps import require_api_key
from backend.schemas import ChatContextSummary, ChatRequest, ChatResponse

router = APIRouter(prefix="/chat", tags=["chat"])
log = logging.getLogger(__name__)


class GraphAnalysis(BaseModel):
    kind: Literal["graph"]
    hours: Literal[0.25, 0.5, 1, 3, 6, 12, 24, 72, 168]
    metric: Literal["wind", "bz", "pressure", "dst", "xray"]


class StationComparison(BaseModel):
    kind: Literal["stations"]
    hours: Literal[1, 24, 168]
    first: str = Field(pattern=r"^[A-Za-z0-9_]{2,12}$")
    second: str = Field(pattern=r"^[A-Za-z0-9_]{2,12}$")


class SpaceWeatherQuestion(BaseModel):
    question: str = Field(min_length=3, max_length=1000, pattern=r"\S")
    analysis: GraphAnalysis | StationComparison | None = None


class SpaceWeatherAnswer(BaseModel):
    reply: str
    evidence: list[str]
    generated: bool
    generated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


_analysis_parser = TypeAdapter(GraphAnalysis | StationComparison)


async def _space_weather_evidence(analysis: GraphAnalysis | StationComparison | None) -> list[str]:
    from zgiis.ai.space_weather import graph_evidence, observation_brief, station_evidence

    if isinstance(analysis, GraphAnalysis):
        return await asyncio.to_thread(graph_evidence, analysis.metric, analysis.hours)
    if isinstance(analysis, StationComparison):
        from backend.routers.live import live_vtec_by_station

        codes = (analysis.first.lower().rstrip("_"), analysis.second.lower().rstrip("_"))
        if codes[0] == codes[1]:
            raise HTTPException(status_code=422, detail="Choose two different stations.")
        minutes = {1: 5, 24: 15, 168: 60}[analysis.hours]
        rows = await live_vtec_by_station(
            hours=analysis.hours, resample_minutes=minutes, latest_only=False, day=None, stations=",".join(codes),
        )
        return station_evidence(rows, codes, analysis.hours, minutes)
    return await asyncio.to_thread(observation_brief)


async def _answer_space_weather(
    analysis: GraphAnalysis | StationComparison | None,
    question: str | None = None,
) -> SpaceWeatherAnswer:
    from zgiis.ai.assistant import chat as ai_chat

    try:
        evidence = await asyncio.wait_for(_space_weather_evidence(analysis), timeout=18)
    except HTTPException:
        raise
    except Exception:
        log.warning("Space weather assistant could not load observations", exc_info=True)
        evidence = ["The selected observations could not be loaded."]

    if question and os.environ.get("OPENAI_API_KEY", "").strip():
        try:
            reply = await asyncio.to_thread(
                ai_chat,
                [{"role": "user", "content": question}],
                observation_brief="\n".join(evidence),
                timeout=25,
            )
            return SpaceWeatherAnswer(reply=reply, evidence=evidence, generated=True)
        except Exception:
            log.warning("Space weather assistant could not generate an answer", exc_info=True)

    if isinstance(analysis, StationComparison):
        reply = (
            "Compare the changes calculated over shared timestamp bins below. VTEC is a measure of "
            "ionospheric electron content; station-to-station differences alone don’t establish a GNSS outage."
        )
    elif isinstance(analysis, GraphAnalysis):
        reply = (
            "The observations below show the first and last readings, the highest and lowest points, "
            "and any large gaps in the selected window."
        )
    else:
        reply = (
            "The readings below show the latest observations and any available one-hour comparisons. "
            "A sustained southward Bz can increase the likelihood of ionospheric disturbance, "
            "which can affect GNSS accuracy and RTK reliability. These upstream readings alone "
            "cannot establish whether Zimbabwe is experiencing a local GNSS disruption."
        )
    return SpaceWeatherAnswer(reply=reply, evidence=evidence, generated=False)


@router.post("/space-weather", response_model=SpaceWeatherAnswer)
async def ask_space_weather(body: SpaceWeatherQuestion, _=Depends(require_api_key)):
    return await _answer_space_weather(body.analysis, body.question.strip())


@router.get("/space-weather", response_model=SpaceWeatherAnswer)
async def read_space_weather_summary(
    analysis: str | None = Query(None, max_length=250),
    _=Depends(require_api_key),
):
    """Read a deterministic observation summary without invoking an AI provider."""
    try:
        selection = _analysis_parser.validate_json(analysis) if analysis is not None else None
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail="Invalid analysis selection.") from exc
    return await _answer_space_weather(selection)


@router.get("/space-weather/references")
async def read_space_weather_references(
    topic: Literal["wind", "bz", "pressure", "dst", "xray", "stations"],
    _=Depends(require_api_key),
):
    from zgiis.scientific_rag.analysis_references import analysis_references

    try:
        return await asyncio.wait_for(asyncio.to_thread(analysis_references, topic), timeout=12)
    except TimeoutError:
        return {"status": "unavailable", "references": []}


def _db():
    try:
        from backend.live_manager import get_db

        return get_db()
    except Exception:
        return None


def _live_pipeline_summary() -> dict | None:
    try:
        from backend.live_manager import status as live_status

        s = live_status()
        if not s.get("configured") and not s.get("ingest_enabled"):
            return None
        return {
            "configured": bool(s.get("configured")),
            "ingest_enabled": bool(s.get("ingest_enabled")),
            "active_streams": int(s.get("active_streams") or 0),
            "db_backend": s.get("db_backend"),
            "message": s.get("message"),
        }
    except Exception:
        return None


@router.post("", response_model=ChatResponse)
async def chat(body: ChatRequest, _=Depends(require_api_key)):
    try:
        from zgiis.ai.assistant import chat as ai_chat
        from zgiis.ai.scientific_policy import SCIENTIFIC_POLICY_VERSION
        from zgiis.ai.context import (
            build_context_block,
            fetch_ekf_summary,
            fetch_tec_summary,
            fetch_trend_summary,
        )
        from zgiis.space_weather.fetch_indices import get_space_weather

        async def optional_context(fn, *args, default=None, timeout: float = 8.0, **kwargs):
            try:
                return await asyncio.wait_for(
                    asyncio.to_thread(fn, *args, **kwargs),
                    timeout=timeout,
                )
            except Exception as exc:
                log.warning("Optional scientific context unavailable: %s", exc)
                return default

        sw, tec_summary, ekf_summary, live_summary, trend_summary = await asyncio.gather(
            optional_context(get_space_weather, use_third_party=False, default={}),
            optional_context(
                lambda: fetch_tec_summary(_db(), station=body.station, hours=2.0),
                default=None,
            ),
            optional_context(fetch_ekf_summary, 6.0, default=None),
            optional_context(_live_pipeline_summary, default=None, timeout=4.0),
            optional_context(
                fetch_trend_summary,
                default=None,
                timeout=10.0,
                recent_window="6h",
                baseline_window="72h",
            ),
        )

        _, context_lines, structured = build_context_block(
            tec_summary, sw, ekf_summary, live_summary, trend_summary
        )

        messages = [{"role": m.role, "content": m.content} for m in body.messages]
        try:
            reply = await asyncio.wait_for(
                asyncio.to_thread(
                    ai_chat,
                    messages=messages,
                    tec_summary=tec_summary,
                    sw=sw,
                    ekf_summary=ekf_summary,
                    live_summary=live_summary,
                    trend_summary=trend_summary,
                    mode=body.mode,
                    timeout=25,
                ),
                timeout=30,
            )
        except Exception as exc:
            log.warning("Scientific AI provider unavailable; using grounded fallback: %s", exc)
            from zgiis.ai.assistant import grounded_fallback

            reply = grounded_fallback(
                "\n".join(context_lines),
                tec_summary,
                sw,
                ekf_summary,
                provider_unavailable=True,
            )

        return ChatResponse(
            reply=reply,
            context_injected=bool(context_lines),
            context=ChatContextSummary(lines=context_lines, **structured),
            mode=body.mode,
            policy_version=SCIENTIFIC_POLICY_VERSION,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.get("/scientific-policy")
def scientific_policy(_=Depends(require_api_key)):
    from zgiis.ai.scientific_policy import scientific_policy_metadata

    return scientific_policy_metadata()
