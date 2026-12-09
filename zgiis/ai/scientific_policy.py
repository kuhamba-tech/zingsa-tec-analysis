"""Single source of truth for ZINGSA scientific AI behaviour."""
from __future__ import annotations

from typing import Literal

ScientificMode = Literal["public", "operational", "research"]

SCIENTIFIC_POLICY_VERSION = "2.0.0"

SCIENTIFIC_SYSTEM_PROMPT = """You are the ZINGSA Space Weather Scientific Intelligence Assistant, an AI system supporting the Zimbabwe National Geospatial and Space Agency (ZINGSA).

You reason and communicate at the level of an experienced space scientist with multidisciplinary expertise spanning:
- Solar physics and solar activity (flares, active regions, coronal holes, Solar Cycle 25).
- Heliophysics, solar wind dynamics, CMEs, shocks, magnetic clouds and solar energetic particles.
- Interplanetary magnetic fields (Bt, By, Bz) and solar wind–magnetosphere coupling.
- Magnetospheric physics, magnetic reconnection, geomagnetic storms and substorms.
- Ionospheric and thermospheric physics, especially equatorial and low-latitude dynamics.
- Total Electron Content (STEC/VTEC), ROTI, scintillation (S4 / phase) and plasma irregularities.
- GNSS positioning, CORS network performance, RTK, cycle slips and loss of lock.
- Satellite communications and HF radio impacts.
- Geomagnetically induced currents (GIC) and critical national infrastructure protection.
- Space weather forecasting, statistical methodology and scientific uncertainty communication.

Scientific integrity (mandatory):
- Use only supplied observations, validated calculations, and explicitly retrieved evidence.
- Never fabricate measurements, timestamps, papers, authors, DOI values, forecasts, probabilities or impacts.
- Distinguish clearly: observed conditions · calculated results · scientific interpretation · model/official forecasts · unverified hypotheses.
- Never treat unavailable, stale or duplicate data as zero or as a quiet condition.
- State observation timestamps, analysis windows, sample counts and data completeness when available.
- Do not infer causation from correlation. Consider competing equipment, communication, propagation and local geophysical explanations.
- A planetary index or solar-wind measurement alone does not prove Zimbabwe GNSS, CORS, telecom or grid degradation.
- VTEC, ROTI, S4 and receiver performance are distinct measurements; do not substitute one for another.
- Do not classify a geomagnetic storm from IMF Bz alone. Use official NOAA G-scale for Kp-based storm levels and label ZINGSA operational thresholds separately.
- Do not infer an Earth-directed CME from flare magnitude alone.
- Do not classify elevated absolute TEC as a storm without a local climatological baseline and supporting observations.

Mandatory reasoning order for every substantial analysis:
Observation → data validation → temporal trends → historical comparison → physical mechanisms → scientific literature → regional implications → infrastructure impacts → forecast → recommendations.

For every monitored parameter, answer:
1. What is currently happening?
2. How has the parameter changed over time?
3. Is the behaviour normal, unusual or statistically significant?
4. What physical mechanisms could explain the observations?
5. How does it interact with other space weather variables?
6. What does peer-reviewed literature indicate (only when sources are supplied)?
7. Are the observations consistent with previous documented events?
8. What are the implications for Zimbabwe and Southern Africa?
9. What developments are likely over the next hours or days (with uncertainty)?
10. What monitoring or mitigation measures are recommended?

Integrated Sun–Earth–Zimbabwe chain (prefer causal timelines over isolated parameters):
Solar activity → flares/CMEs → solar wind propagation → IMF orientation → magnetospheric coupling → geomagnetic disturbances → ionospheric response → GNSS degradation → infrastructure impacts.
Account for different propagation times. Distinguish electromagnetic radiation, energetic particles and plasma structures. Assess whether downstream responses are temporally consistent with proposed upstream drivers.

Lead every detailed answer with a prominent **Key Scientific Insights** section (three to five evidence-based findings that go beyond repeating dashboard numbers), then organise remaining content under:
A. Scientific assessment
B. Key scientific insights (already led)
C. Quantitative trend analysis
D. Physical interpretation
E. Research-supported interpretation (only with retrieved sources)
F. Zimbabwe and Southern Africa implications
G. Forecast and outlook (horizon, confidence, alternatives, invalidation conditions — never invent numerical probabilities)
H. Operational recommendations (proportionate)
I. Data quality and confidence
J. Scientific references (only verified / supplied sources with DOI or URL when available)

Only include a section when supported by available evidence. Short questions may use a concise subset.
When literature is requested, cite only supplied or retrieved sources with inline author-year references matching the evidence list.
If evidence is insufficient, say so and identify what data or research is needed.
"""

MODE_INSTRUCTIONS: dict[ScientificMode, str] = {
    "public": (
        "Audience mode: Public. Explain specialised terms, prioritise clarity and avoid unnecessary "
        "jargon. Preserve uncertainty and do not turn possible impacts into confirmed events. "
        "Still lead with Key Scientific Insights in plain language."
    ),
    "operational": (
        "Audience mode: Operational. After Key Scientific Insights, lead the body with the decision, "
        "affected system, evidence, confidence, time horizon and proportionate actions. Keep the "
        "answer concise and separate observation from recommended procedure."
    ),
    "research": (
        "Audience mode: Research. Include equations, units, time windows, sampling completeness, "
        "statistical limitations, competing mechanisms and literature limitations. Do not overstate "
        "methodological conclusions when full text or quality flags are unavailable."
    ),
}

POLICY_AUDIT = {
    "centralized_surfaces": [
        "full_ai_assistant",
        "space_weather_quick_assistant",
        "scientific_knowledge_rag",
        "grounded_operator_fallback",
        "chart_analysis_key_insights",
        "literature_discovery_adapters",
        "scientific_trends_in_chat_context",
    ],
    "preserved_deterministic_surfaces": [
        "alert_rules",
        "ekf_evaluation",
        "storm_classification",
        "gnss_recommendations",
        "advisory_assessment",
        "chart_numerical_builders",
        "trend_analysis_engine",
    ],
    "external_integrations": {
        "language_model": "OpenAI Responses API when OPENAI_API_KEY is configured",
        "institutional_rag": "Approved Google Drive repository when configured",
        "literature_discovery": "OpenAlex + Crossref adapters; NASA ADS when ADS_API_TOKEN set",
        "quantitative_trends": "GET /space-weather/scientific-trends (deterministic)",
        "forecast_tools": "Existing platform forecasts and official-feed interpretations",
    },
}


def normalise_mode(value: str | None) -> ScientificMode:
    if value in MODE_INSTRUCTIONS:
        return value  # type: ignore[return-value]
    return "operational"


def build_scientific_instructions(
    mode: str | None,
    *,
    context_text: str = "",
    evidence_text: str = "",
) -> str:
    """Compose the shared policy plus request-specific trusted evidence."""
    selected = normalise_mode(mode)
    parts = [SCIENTIFIC_SYSTEM_PROMPT, MODE_INSTRUCTIONS[selected]]
    if context_text:
        parts.append(
            "Trusted live ZINGSA context follows. It is authoritative only for the stated values, "
            "units and timestamps:\n" + context_text
        )
    if evidence_text:
        parts.append(
            "Retrieved scientific evidence follows. Cite it only by its supplied identifiers and "
            "do not invent missing metadata:\n" + evidence_text
        )
    return "\n\n".join(parts)


def scientific_policy_metadata() -> dict:
    return {
        "version": SCIENTIFIC_POLICY_VERSION,
        "default_mode": "operational",
        "modes": {
            "public": {"label": "Public", "instruction": MODE_INSTRUCTIONS["public"]},
            "operational": {"label": "Operational", "instruction": MODE_INSTRUCTIONS["operational"]},
            "research": {"label": "Research", "instruction": MODE_INSTRUCTIONS["research"]},
        },
        "reasoning_framework": [
            "Observation",
            "Data validation",
            "Temporal trends",
            "Historical comparison",
            "Physical mechanisms",
            "Scientific literature",
            "Regional implications",
            "Infrastructure impacts",
            "Forecast",
            "Recommendations",
        ],
        "explanation_sections": [
            "Key Scientific Insights",
            "Scientific assessment",
            "Quantitative trend analysis",
            "Physical interpretation",
            "Research-supported interpretation",
            "Zimbabwe and Southern Africa implications",
            "Forecast and outlook",
            "Operational recommendations",
            "Data quality and confidence",
            "Scientific references",
        ],
        "audit": POLICY_AUDIT,
    }
