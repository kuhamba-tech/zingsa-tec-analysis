"""OpenAI embeddings for scientific chunks — server-side key only."""
from __future__ import annotations

import math
import os

from zgiis.ai.openai_client import embed_texts as _embed_texts
from zgiis.scientific_rag.config import embedding_model


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na <= 0 or nb <= 0:
        return 0.0
    return dot / (na * nb)


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    # Honour RAG-specific embedding model env via config helper.
    os.environ.setdefault("OPENAI_EMBEDDING_MODEL", embedding_model())
    try:
        return _embed_texts(texts, timeout=90)
    except RuntimeError as exc:
        raise RuntimeError(str(exc).replace("embeddings failed", "Embedding request failed")) from exc
