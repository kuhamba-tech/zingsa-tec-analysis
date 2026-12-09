# ZINGSA Space Weather Scientific AI Intelligence

Operational architecture for upgrading the platform from monitoring into research-grade scientific decision support.

## Guiding principle

Do not merely describe space weather. Explain physical mechanisms, quantify evolution, establish scientific context, assess regional consequences, and translate findings into actionable intelligence — without fabricating measurements, citations or impacts.

## What already exists

| Capability | Location |
|---|---|
| Shared scientific persona + modes | `zgiis/ai/scientific_policy.py` (v2.0) |
| Shared OpenAI client | `zgiis/ai/openai_client.py` |
| Live context block | `zgiis/ai/context.py` |
| Chat + space-weather assistants | `/chat`, `/chat/space-weather` |
| Institutional Google Drive RAG | `zgiis/scientific_rag/` + `/scientific-rag/*` |
| External literature adapters | `literature_discovery.py` + `POST /scientific-rag/discover` |
| Deterministic chart explanations | `frontend/lib/*ChartAnalysis*.ts` + `AnalysisExplainPanel` |
| Key Scientific Insights UI | `ChartAnalysisBox` (`insights` + expandable sections) |

Deterministic alert rules, EKF evaluation, storm classification and advisory assessment remain authoritative for operational thresholds.

## Explanation contract

`ChartAnalysisBlock` supports:

- `lead` — scientific assessment
- `insights[]` — **Key Scientific Insights** (most prominent)
- `bullets[]` — supporting detail
- `sections` — what/why/trends/literature/Zimbabwe/forecast/actions/confidence
- `references[]` — verified sources only

## Phased roadmap

1. **Done (Phase 1 foundation):** Central policy v2, shared OpenAI client, Key Insights UI, IMF/solar-wind/VTEC enrichment, OpenAlex/ADS/Crossref adapters.
2. **Done (Phase 2 foundation):** Deterministic trend engine (`zgiis/ai/trend_analysis.py`, `scientific_trends.py`), `GET /space-weather/scientific-trends`, trends injected into `/chat` context, external discovery auto-used by `/scientific-rag/ask` when Drive evidence is thin.
3. **Phase 3:** Wire discover + Drive RAG into report enhancement; populate DOI/author metadata on sync; quiet-day local-time TEC baselines.
4. **Phase 4:** Multi-parameter Sun–Earth–Zimbabwe correlation engine with support classes.
5. **Phase 5:** Upgrade remaining chart builders to the insights/sections contract.
6. **Phase 6:** Research-grade report automation + scientist approval workflow.
7. **Phase 7:** Historical validation (including May 2024) and forecast skill tracking.

## Environment

| Variable | Purpose |
|---|---|
| `OPENAI_API_KEY` | Chat + embeddings |
| `OPENAI_MODEL` | Responses model |
| `GOOGLE_DRIVE_*` / RAG admin key | Institutional knowledge sync |
| `OPENALEX_MAILTO` | Polite OpenAlex identification |
| `ADS_API_TOKEN` | NASA ADS search (optional) |

Missing credentials must disclose unavailability — never simulate successful integrations.

## Quantitative analysis available in AskSpaceWeather

The existing `/chat/space-weather` endpoint serves the same observation evidence to the public summary
and to the authenticated model. The summary includes the selected window, observed endpoints, extrema,
sample median and the largest coverage gap. Endpoint changes are descriptive and are not tests of
statistical significance. The response generation time is separate from the observation timestamps.

For wind, pressure and IMF graphs, the response also checks for a positive wind speed and a valid GSM
Bz sample at the same UTC timestamp within the past 20 minutes. It estimates the signed L1 electric
field as `−V·Bz × 10⁻³ mV/m`. A southward run is bounded by the query window and breaks on gaps over
two minutes. This is upstream coupling evidence. Regional GNSS or electricity impacts require local
measurements, and forecast confidence requires a separately validated model.

The calculation follows the approximation described by the
[UC Berkeley Space Sciences Laboratory](https://sprg.ssl.berkeley.edu/dst_index/estimate.html).
