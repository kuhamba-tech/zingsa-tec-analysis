"""Shared OpenAI HTTP helpers for chat, RAG answers and embeddings."""
from __future__ import annotations

import json
import os
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def openai_api_key() -> str:
    return (os.environ.get("OPENAI_API_KEY") or "").strip()


def openai_chat_model() -> str:
    return os.environ.get("OPENAI_MODEL", "gpt-5.4")


def openai_max_output_tokens(default: int = 1024) -> int:
    return int(os.environ.get("OPENAI_MAX_OUTPUT_TOKENS", str(default)))


def openai_embedding_model() -> str:
    return os.environ.get("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small")


def responses_complete(
    *,
    instructions: str,
    input_messages: list[dict[str, str]],
    max_output_tokens: int | None = None,
    timeout: int = 60,
) -> str:
    """Call the OpenAI Responses API and return concatenated output text."""
    key = openai_api_key()
    if not key:
        raise RuntimeError("OPENAI_API_KEY is not configured.")

    body = json.dumps(
        {
            "model": openai_chat_model(),
            "instructions": instructions,
            "input": input_messages,
            "max_output_tokens": max_output_tokens if max_output_tokens is not None else openai_max_output_tokens(),
            "store": False,
        }
    ).encode("utf-8")
    request = Request(
        "https://api.openai.com/v1/responses",
        data=body,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            payload: dict[str, Any] = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        request_id = exc.headers.get("x-request-id", "unavailable")
        raise RuntimeError(
            f"OpenAI request failed ({exc.code}; request ID: {request_id})."
        ) from exc

    text_parts = [
        part.get("text", "")
        for item in payload.get("output", [])
        if item.get("type") == "message"
        for part in item.get("content", [])
        if part.get("type") == "output_text"
    ]
    return "".join(text_parts).strip()


def embed_texts(texts: list[str], *, timeout: int = 60) -> list[list[float]]:
    """Embed texts with the configured OpenAI embedding model."""
    key = openai_api_key()
    if not key:
        raise RuntimeError("OPENAI_API_KEY is not configured.")
    if not texts:
        return []

    body = json.dumps(
        {
            "model": openai_embedding_model(),
            "input": texts,
        }
    ).encode("utf-8")
    request = Request(
        "https://api.openai.com/v1/embeddings",
        data=body,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            payload: dict[str, Any] = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        request_id = exc.headers.get("x-request-id", "unavailable")
        raise RuntimeError(
            f"OpenAI embeddings failed ({exc.code}; request ID: {request_id})."
        ) from exc

    rows = sorted(payload.get("data", []), key=lambda row: row.get("index", 0))
    return [list(row.get("embedding") or []) for row in rows]
