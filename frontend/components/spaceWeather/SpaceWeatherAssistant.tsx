"use client";

import { useEffect, useState } from "react";
import { askSpaceWeather, getSpaceWeatherReferences, getStations, type SpaceWeatherAnalysis, type SpaceWeatherGraph, type SpaceWeatherResearchTopic } from "@/lib/api";
import { isSurveyorGeneral } from "@/lib/liveStationStatus";
import type { Station } from "@/lib/types";
import styles from "./SpaceWeatherAssistant.module.css";

const EXAMPLE = "What changed in the last hour, and could it affect GNSS in Zimbabwe?";
const GRAPH_RANGES = [
  [0.25, "Past 15 minutes"], [0.5, "Past 30 minutes"], [1, "Past hour"], [3, "Past 3 hours"],
  [6, "Past 6 hours"], [12, "Past 12 hours"], [24, "Past day"], [72, "Past 3 days"], [168, "Past week"],
] as const;
type GraphHours = (typeof GRAPH_RANGES)[number][0];

function ResearchReferences({ topic }: { topic: SpaceWeatherResearchTopic }) {
  const [references, setReferences] = useState<Awaited<ReturnType<typeof getSpaceWeatherReferences>> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function load() {
    setLoading(true);
    setError(false);
    try {
      setReferences(await getSpaceWeatherReferences(topic));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <button className="btn" type="button" disabled={loading} onClick={() => void load()}>
        {loading ? "Checking literature…" : "Find journal references"}
      </button>
      {error || references?.status === "unavailable" ? (
        <p role="status">Literature lookup is temporarily unavailable.</p>
      ) : references?.status === "no_verified_matches" ? (
        <p role="status">No journal references could be verified for this topic.</p>
      ) : references && (
        <>
          <p>Publication metadata verified through Crossref. The papers haven’t been reviewed for this analysis.</p>
          <ul>
            {references.references.map((reference) => (
              <li key={reference.doi}>
                {reference.authors.join(", ")}{reference.year ? ` (${reference.year})` : ""}{" "}
                <a href={reference.url}>{reference.title}</a>
                {reference.journal ? ` · ${reference.journal}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
const GRAPH_LABELS: Record<SpaceWeatherGraph, string> = {
  wind: "Solar wind speed",
  bz: "IMF Bz",
  pressure: "Dynamic pressure",
  dst: "Dst",
  xray: "GOES X-rays",
};

type Props = {
  embedded?: boolean;
  preferredMetric?: SpaceWeatherGraph | null;
};

export default function SpaceWeatherAssistant({ embedded = false, preferredMetric = null }: Props) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof askSpaceWeather>> | null>(null);
  const [pending, setPending] = useState(false);
  const [researchTopic, setResearchTopic] = useState<SpaceWeatherResearchTopic | null>(null);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<"graph" | "stations">("graph");
  const [metric, setMetric] = useState<SpaceWeatherGraph>("wind");
  const [hours, setHours] = useState<1 | 24 | 168>(1);
  const [graphHours, setGraphHours] = useState<GraphHours>(1);
  const [stations, setStations] = useState<Station[] | null>(null);
  const [stationsFailed, setStationsFailed] = useState(false);
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");

  useEffect(() => {
    const selectGraph = (event: Event) => {
      const next = (event as CustomEvent<SpaceWeatherGraph>).detail;
      if (!Object.hasOwn(GRAPH_LABELS, next)) return;
      setMode("graph");
      setMetric(next);
    };
    window.addEventListener("space-weather:explain-graph", selectGraph);
    return () => window.removeEventListener("space-weather:explain-graph", selectGraph);
  }, []);

  useEffect(() => {
    if (!preferredMetric || !Object.hasOwn(GRAPH_LABELS, preferredMetric)) return;
    setMode("graph");
    setMetric(preferredMetric);
  }, [preferredMetric]);

  useEffect(() => {
    if (mode !== "stations" || stations !== null) return;
    let active = true;
    getStations().then((rows) => {
      if (active) setStations(rows.filter((station) => !isSurveyorGeneral(station.code)));
    }).catch(() => {
      if (active) setStationsFailed(true);
    });
    return () => { active = false; };
  }, [mode, stations]);

  async function ask(text: string, analysis?: SpaceWeatherAnalysis) {
    const trimmed = text.trim();
    if (pending || trimmed.length < 3) return;
    if (!analysis) setQuestion(trimmed);
    setPending(true);
    setResult(null);
    setResearchTopic(analysis?.kind === "graph" ? analysis.metric : analysis?.kind === "stations" ? "stations" : null);
    setFailed(false);
    try {
      setResult(await askSpaceWeather(trimmed, analysis));
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  function analyze() {
    if (mode === "graph") {
      void ask(`Explain the ${GRAPH_LABELS[metric]} graph for the selected window and flag gaps or turning points.`, {
        kind: "graph", metric, hours: graphHours,
      });
    } else if (first && second && first !== second) {
      void ask(`Compare VTEC at ${first.toUpperCase()} and ${second.toUpperCase()} over the last ${hours} hours using shared observation bins.`, {
        kind: "stations", first, second, hours,
      });
    }
  }

  return (
    <section
      id="ask-space-weather"
      className={`${embedded ? styles.panelEmbedded : "card"} ${styles.panel}`}
      aria-labelledby="space-weather-assistant-title"
    >
      <h2 id="space-weather-assistant-title">Ask Space Weather</h2>
      <button className={`btn ${styles.example}`} type="button" disabled={pending} onClick={() => void ask(EXAMPLE)}>
        {EXAMPLE}
      </button>
      <form className={styles.form} onSubmit={(event) => {
        event.preventDefault();
        void ask(question);
      }}>
        <label htmlFor="space-weather-question">Your question</label>
        <input
          id="space-weather-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={1000}
          disabled={pending}
          placeholder="Ask about the latest observations"
        />
        <button className="btn" type="submit" disabled={pending || question.trim().length < 3}>
          Ask
        </button>
      </form>
      <form className={styles.analysisForm} onSubmit={(event) => {
        event.preventDefault();
        analyze();
      }}>
        <label>
          Analysis
          <select value={mode} disabled={pending} onChange={(event) => {
            setStationsFailed(false);
            setResult(null);
            setMode(event.target.value === "stations" ? "stations" : "graph");
          }}>
            <option value="graph">Explain a graph</option>
            <option value="stations">Compare CORS stations</option>
          </select>
        </label>
        {mode === "graph" ? (
          <label>
            Graph
            <select value={metric} disabled={pending} onChange={(event) => {
              setResult(null);
              setMetric(event.target.value as SpaceWeatherGraph);
            }}>
              {Object.entries(GRAPH_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
            </select>
          </label>
        ) : (
          <>
            {([["First station", first, setFirst], ["Second station", second, setSecond]] as const).map(([label, value, change]) => (
              <label key={label}>
                {label}
                <select value={value} disabled={pending || !stations?.length} onChange={(event) => {
                  setResult(null);
                  change(event.target.value);
                }}>
                  <option value="">{stations === null && !stationsFailed ? "Loading stations…" : "Select a station"}</option>
                  {stations?.map((station) => <option value={station.code} key={station.code}>{station.name} ({station.code.toUpperCase()})</option>)}
                </select>
              </label>
            ))}
            {stationsFailed && <p role="alert">Station list unavailable. Switch away and back to retry.</p>}
            {stations?.length === 0 && <p role="status">No Zimbabwe CORS stations were returned.</p>}
          </>
        )}
        <label>
          Time range
          {mode === "graph" ? (
            <select value={graphHours} disabled={pending} onChange={(event) => {
              setResult(null);
              setGraphHours(Number(event.target.value) as GraphHours);
            }}>
              {GRAPH_RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          ) : (
            <select value={hours} disabled={pending} onChange={(event) => {
              setResult(null);
              setHours(Number(event.target.value) as 1 | 24 | 168);
            }}>
              <option value={1}>Past hour</option>
              <option value={24}>Past day</option>
              <option value={168}>Past week</option>
            </select>
          )}
        </label>
        <button className="btn" type="submit" disabled={pending || (mode === "stations" && (!first || !second || first === second))}>
          {mode === "graph" ? "Explain graph" : "Compare stations"}
        </button>
      </form>
      {pending && <p role="status">Checking the latest observations…</p>}
      {failed && <p role="alert">The assistant couldn’t load an answer. Please try again.</p>}
      {result && (
        <div className={styles.result} aria-live="polite">
          <h3>{result.generated ? "AI analysis" : "Observation summary"}</h3>
          {result.generated_at && (
            <small>
              Analysis generated <time dateTime={result.generated_at}>
                {new Date(result.generated_at).toISOString().slice(0, 16).replace("T", " ")} UTC
              </time>
            </small>
          )}
          <p>{result.reply}</p>
          <details open>
            <summary>Observations used</summary>
            <ul>{result.evidence.map((line) => <li key={line}>{line}</li>)}</ul>
          </details>
          {researchTopic && <ResearchReferences key={researchTopic} topic={researchTopic} />}
        </div>
      )}
    </section>
  );
}
