"use client";
import { useEffect, useState } from "react";
import { getScientificAiPolicy, sendChat } from "@/lib/api";
import type { ChatContextSummary, ChatMessage, ScientificAiPolicy } from "@/lib/types";

const SUGGESTIONS = [
  "What is the current ionospheric condition over Zimbabwe?",
  "How does the Kp index affect GNSS positioning accuracy?",
  "Explain the equatorial ionospheric anomaly.",
  "What causes TEC enhancement during geomagnetic storms?",
  "What does a VTEC of 35 TECU mean for RTK accuracy?",
  "Why is TEC highest around 14:00 local time?",
  "What Kp level causes RTK to fail?",
  "Explain STEC vs VTEC and the mapping function.",
];

function formatAssistantText(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
  return escaped
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\n/g, "<br />");
}

function ContextPanel({ context }: { context: ChatContextSummary | null | undefined }) {
  if (!context?.lines?.length) {
    return (
      <div className="banner banner-info" style={{ fontSize: "0.82rem" }}>
        No live platform context available yet — answers will use general ionosphere knowledge.
      </div>
    );
  }
  return (
    <div className="card" style={{ fontSize: "0.82rem" }}>
      <div className="metric-label" style={{ marginBottom: "0.5rem" }}>Live context supplied to OpenAI</div>
      <ul style={{ margin: 0, paddingLeft: "1.1rem", lineHeight: 1.6 }}>
        {context.lines.map((line, i) => (
          <li key={i} style={{ color: "var(--text-muted)" }}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

export default function AiAssistantPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [lastContext, setLastContext] = useState<ChatContextSummary | null>(null);
  const [mode, setMode] = useState<"public" | "operational" | "research">("operational");
  const [policy, setPolicy] = useState<ScientificAiPolicy | null>(null);

  useEffect(() => {
    void getScientificAiPolicy().then(setPolicy).catch(() => setPolicy(null));
  }, []);

  async function send(text: string) {
    if (!text.trim()) return;
    const userMsg: ChatMessage = { role: "user", content: text };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    setLoading(true);
    try {
      const res = await sendChat(next, undefined, mode);
      setLastContext(res.context ?? null);
      setMessages([...next, { role: "assistant", content: res.reply }]);
    } catch (e) {
      setMessages([...next, { role: "assistant", content: `Error: ${e}` }]);
    }
    setLoading(false);
  }

  function exportTranscript() {
    const transcript = messages
      .map((m) => `${m.role === "user" ? "USER" : "TEC AI"}: ${m.content}`)
      .join("\n\n");
    const blob = new Blob([transcript], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "tec_ai_chat.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page-content-narrow">
      <div>
        <h1 className="page-title">🤖 AI Assistant</h1>
        <p className="page-subtitle">
          Ask questions using one versioned scientific policy. Live observations remain distinct
          from calculations, interpretations and model predictions.
        </p>
      </div>

      <section className="card" aria-label="Scientific AI mode and framework">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
          <div>
            <div className="metric-label">ZINGSA Scientific AI policy</div>
            <p style={{ margin: "0.3rem 0 0", color: "var(--text-muted)", fontSize: "0.82rem" }}>
              {policy
                ? `Version ${policy.version} · ${policy.audit.centralized_surfaces.length} AI surfaces centralized`
                : "Loading policy metadata…"}
            </p>
          </div>
          <div role="group" aria-label="Scientific answer mode" style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            {(["public", "operational", "research"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`btn ${mode === value ? "btn-primary" : ""}`}
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
              >
                {value[0].toUpperCase() + value.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <p style={{ margin: "0.75rem 0 0", fontSize: "0.82rem", lineHeight: 1.5 }}>
          {policy?.modes[mode]?.instruction
            ?? "The selected mode changes depth while preserving one evidence and integrity policy."}
        </p>
        {policy && (
          <details style={{ marginTop: "0.65rem" }}>
            <summary style={{ cursor: "pointer", fontWeight: 700 }}>Scientific reasoning framework</summary>
            <ol style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))", gap: "0.35rem 1.4rem", margin: "0.65rem 0 0 1.2rem", fontSize: "0.8rem" }}>
              {policy.reasoning_framework.map((step) => <li key={step}>{step}</li>)}
            </ol>
          </details>
        )}
      </section>

      <ContextPanel context={lastContext} />

      {messages.length === 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          {SUGGESTIONS.map((s) => (
            <button key={s} className="btn" onClick={() => send(s)} style={{ fontSize: "0.78rem" }}>{s}</button>
          ))}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "0.8rem", minHeight: "200px" }}>
        {messages.map((m, i) => (
          <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
            <div
              style={{
                maxWidth: "80%",
                padding: "0.65rem 1rem",
                borderRadius: m.role === "user" ? "12px 12px 0 12px" : "12px 12px 12px 0",
                background: m.role === "user" ? "var(--accent)" : "var(--surface)",
                border: m.role === "assistant" ? "1px solid var(--border)" : "none",
                color: m.role === "user" ? "#000" : "var(--text)",
                fontSize: "0.88rem",
                lineHeight: 1.55,
                whiteSpace: m.role === "user" ? "pre-wrap" : undefined,
              }}
            >
              {m.role === "assistant" ? (
                <span dangerouslySetInnerHTML={{ __html: formatAssistantText(m.content) }} />
              ) : (
                m.content
              )}
            </div>
          </div>
        ))}
        {loading && <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>AI is thinking…</div>}
      </div>

      <div style={{ display: "flex", gap: "0.6rem" }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), send(input))}
          placeholder="Ask about TEC, space weather, GNSS…"
          disabled={loading}
          style={{ flex: 1, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "8px", padding: "0.6rem 0.9rem", color: "var(--text)", fontSize: "0.9rem" }}
        />
        <button className="btn btn-primary" onClick={() => send(input)} disabled={loading || !input.trim()}>
          Send
        </button>
        {messages.length > 0 && (
          <>
            <button className="btn" onClick={exportTranscript}>Export</button>
            <button className="btn" onClick={() => { setMessages([]); setLastContext(null); }}>Clear</button>
          </>
        )}
      </div>
    </div>
  );
}
