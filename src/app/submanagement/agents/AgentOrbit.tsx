"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Agent, AgentEvent } from "@/lib/agents/types";
import { AgentChat, OFFICE_CSS, lookFor } from "./AgentOffice";

// The agents as an orbit: HOPS sits in the middle like a radar and every agent is a satellite around it. An agent
// that is switched off is dim; one that just did something glows, pings, and has a beam running to the core; one with
// emails to approve or replies to review wears an amber badge; one whose last run failed wears a red one. Click a
// satellite to talk to that agent (status, what they do, recent activity, run now, on/off, settings).

const POLL_MS = 6000;
const DAY_MS = 24 * 3_600_000;
// Something logged this recently counts as "working right now".
const BUSY_MS = 90_000;

const CX = 450;
const CY = 315;
const RADII = [150, 240];
const SAT_R = 27;

const r1 = (n: number) => Math.round(n * 10) / 10;

function ago(iso: string | null, now: number): string {
  if (!iso) return "never run";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

// Spreads the agents over two rings (inner ring first, up to 4 on it), evenly spaced and staggered so labels
// don't sit on top of each other.
function layout(count: number): { x: number; y: number }[] {
  const inner = Math.min(count, count > 5 ? 4 : count);
  const outer = count - inner;
  const out: { x: number; y: number }[] = [];
  const put = (ring: number, n: number, offsetDeg: number) => {
    for (let i = 0; i < n; i++) {
      const a = ((offsetDeg + (360 / n) * i) * Math.PI) / 180;
      out.push({ x: r1(CX + RADII[ring] * Math.cos(a)), y: r1(CY + RADII[ring] * Math.sin(a)) });
    }
  };
  put(0, inner, -90);
  if (outer > 0) put(1, outer, -90 + 180 / outer);
  return out;
}

export default function AgentOrbit({
  agents,
  events: initialEvents,
  waiting,
  renderSettings,
}: {
  agents: Agent[];
  events: AgentEvent[];
  // How many things are waiting for a person (emails to approve, replies to review) per agent id.
  waiting: Record<string, number>;
  renderSettings: (agent: Agent) => ReactNode;
}) {
  const [events, setEvents] = useState<AgentEvent[]>(initialEvents);
  const [now, setNow] = useState(() => Date.now());
  const [talkingId, setTalkingId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const supabase = createClient();
    async function load() {
      const since = new Date(Date.now() - DAY_MS).toISOString();
      const { data } = await supabase.from("agent_events").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(300);
      if (!alive) return;
      if (data) setEvents(data as AgentEvent[]);
      setNow(Date.now());
    }
    void load();
    const poll = setInterval(() => void load(), POLL_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, []);

  const spots = useMemo(() => layout(agents.length), [agents.length]);

  const info = useMemo(() => {
    const map = new Map<string, { busy: boolean; error: boolean; today: number; last: AgentEvent | null }>();
    for (const a of agents) map.set(a.id, { busy: false, error: false, today: 0, last: null });
    for (const e of events) {
      if (!e.agent_id) continue;
      const m = map.get(e.agent_id);
      if (!m) continue;
      if (!m.last) {
        m.last = e;
        m.error = e.kind === "error";
      }
      m.today++;
      if (now - new Date(e.created_at).getTime() < BUSY_MS) m.busy = true;
    }
    return map;
  }, [agents, events, now]);

  const onShift = agents.filter((a) => a.enabled).length;
  const anyBusy = agents.some((a) => info.get(a.id)?.busy);
  const talking = agents.find((a) => a.id === talkingId) ?? null;
  const hover = agents.find((a) => a.id === hoverId) ?? null;
  const hoverInfo = hover ? info.get(hover.id) : null;

  return (
    <>
      <style>{OFFICE_CSS}</style>
      <style>{`
        @keyframes ao-spin { to { transform: rotate(360deg); } }
        @keyframes ao-flow { to { stroke-dashoffset: -30; } }
        @keyframes ao-ping { 0% { opacity: .8; transform: scale(1); } 100% { opacity: 0; transform: scale(2.3); } }
        @keyframes ao-breathe { 0%,100% { opacity: .3; transform: scale(1); } 50% { opacity: .7; transform: scale(1.06); } }
        .ao-sweep { animation: ao-spin ${anyBusy ? 3.5 : 10}s linear infinite; transform-origin: ${CX}px ${CY}px; }
        .ao-orbit-a { animation: ao-spin 120s linear infinite; transform-origin: ${CX}px ${CY}px; }
        .ao-orbit-b { animation: ao-spin 180s linear infinite reverse; transform-origin: ${CX}px ${CY}px; }
        .ao-flow { animation: ao-flow .9s linear infinite; }
        .ao-ping { animation: ao-ping 1.6s ease-out infinite; transform-box: fill-box; transform-origin: center; }
        .ao-breathe { animation: ao-breathe 3.2s ease-in-out infinite; transform-origin: ${CX}px ${CY}px; }
        .ao-sat { cursor: pointer; outline: none; }
        .ao-sat:hover .ao-orb, .ao-sat:focus-visible .ao-orb { stroke-width: 4; }
        @media (prefers-reduced-motion: reduce) { .ao-sweep, .ao-orbit-a, .ao-orbit-b, .ao-flow, .ao-ping, .ao-breathe { animation: none; } }
      `}</style>

      <div
        className="relative overflow-hidden rounded-xl border border-white/10 p-3 text-slate-100 shadow-lg"
        style={{ background: "radial-gradient(1200px 500px at 45% 0%, #16264a 0%, #0b1220 55%, #070b14 100%)" }}
      >
        <svg viewBox="0 0 900 650" className="w-full" role="img" aria-label="The HOPS agents in orbit around HOPS">
          <defs>
            <radialGradient id="ao-core" cx="50%" cy="40%" r="70%">
              <stop offset="0%" stopColor="#2a4d96" />
              <stop offset="100%" stopColor="#0a1530" />
            </radialGradient>
            <linearGradient id="ao-wedge" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity="0" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.24" />
            </linearGradient>
            <filter id="ao-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="5" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            {agents.map((a, i) => {
              const p = spots[i];
              return (
                <g key={`def-${a.id}`}>
                  <radialGradient id={`ao-orb-${a.id}`} cx="35%" cy="30%" r="75%">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
                    <stop offset="45%" stopColor={lookFor(a.key).shirt} />
                    <stop offset="100%" stopColor="#0a1226" />
                  </radialGradient>
                  <path id={`ao-beam-${a.id}`} d={`M ${CX} ${CY} L ${p.x} ${p.y}`} />
                </g>
              );
            })}
          </defs>

          <g stroke="#ffffff" strokeOpacity="0.04">
            <line x1={CX} y1="0" x2={CX} y2="650" />
            <line x1="0" y1={CY} x2="900" y2={CY} />
          </g>
          <g className="ao-orbit-a">
            <circle cx={CX} cy={CY} r={RADII[0]} fill="none" stroke="#2b4a86" strokeOpacity="0.7" strokeDasharray="3 9" />
          </g>
          <g className="ao-orbit-b">
            <circle cx={CX} cy={CY} r={RADII[1]} fill="none" stroke="#2b4a86" strokeOpacity="0.55" strokeDasharray="2 12" />
          </g>
          <circle cx={CX} cy={CY} r="285" fill="none" stroke="#1b2b4d" />
          <g className="ao-sweep">
            <path d={`M ${CX} ${CY} L ${CX} ${CY - 285} A 285 285 0 0 1 ${CX + 285} ${CY} Z`} fill="url(#ao-wedge)" />
          </g>

          {/* beams from the core to every agent that is working */}
          {agents.map((a) => {
            const busy = info.get(a.id)?.busy;
            if (!busy) return null;
            const color = lookFor(a.key).shirt;
            return (
              <g key={`beam-${a.id}`}>
                <use href={`#ao-beam-${a.id}`} fill="none" stroke={color} strokeWidth="2.5" strokeOpacity="0.9" strokeDasharray="6 8" className="ao-flow" />
                {[0, 0.8].map((d) => (
                  <circle key={d} r="5" fill="#fde68a" filter="url(#ao-glow)">
                    <animateMotion dur="1.6s" begin={`${d}s`} repeatCount="indefinite">
                      <mpath href={`#ao-beam-${a.id}`} />
                    </animateMotion>
                  </circle>
                ))}
              </g>
            );
          })}

          {/* core */}
          <g>
            <circle cx={CX} cy={CY} r="84" fill={anyBusy ? "#fbbf24" : "#34d399"} opacity="0.12" className="ao-breathe" />
            <circle cx={CX} cy={CY} r="70" fill="none" stroke="#1e293b" strokeWidth="6" />
            <circle cx={CX} cy={CY} r="70" fill="none" stroke={anyBusy ? "#fbbf24" : "#34d399"} strokeWidth="6" strokeOpacity="0.8" filter="url(#ao-glow)" />
            <circle cx={CX} cy={CY} r="60" fill="url(#ao-core)" stroke="#2b4a86" strokeWidth="1.5" />
            <text x={CX} y={CY - 2} textAnchor="middle" fontSize="28" fontWeight="800" letterSpacing="2" fill="#f1f5f9">
              HOPS
            </text>
            <text x={CX} y={CY + 18} textAnchor="middle" fontSize="11" fill={anyBusy ? "#fde68a" : "#94a3b8"}>
              {anyBusy ? "agents working" : `${onShift} of ${agents.length} on shift`}
            </text>
          </g>

          {/* the agents */}
          {agents.map((a, i) => {
            const p = spots[i];
            const look = lookFor(a.key);
            const s = info.get(a.id)!;
            const count = waiting[a.id] ?? 0;
            const dim = !a.enabled;
            return (
              <g
                key={a.id}
                className="ao-sat"
                tabIndex={0}
                role="button"
                aria-label={`Talk to ${look.name}, the ${look.role}`}
                onClick={() => setTalkingId(a.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setTalkingId(a.id);
                  }
                }}
                onMouseEnter={() => setHoverId(a.id)}
                onMouseLeave={() => setHoverId((h) => (h === a.id ? null : h))}
                opacity={dim ? 0.5 : 1}
              >
                {s.busy && <circle cx={p.x} cy={p.y} r={SAT_R} fill="none" stroke={look.shirt} strokeWidth="2" className="ao-ping" />}
                <circle
                  className="ao-orb"
                  cx={p.x}
                  cy={p.y}
                  r={SAT_R}
                  fill={`url(#ao-orb-${a.id})`}
                  stroke={s.busy ? look.shirt : dim ? "#334155" : `${look.shirt}aa`}
                  strokeWidth={s.busy ? 3.5 : 2.5}
                  filter={s.busy ? "url(#ao-glow)" : undefined}
                />
                <text x={p.x} y={p.y + 7} textAnchor="middle" fontSize="20" fontWeight="800" fill="#ffffff" style={{ pointerEvents: "none" }}>
                  {look.name.slice(0, 1)}
                </text>
                {s.error && (
                  <g>
                    <circle cx={p.x + 20} cy={p.y - 20} r="9" fill="#dc2626" />
                    <text x={p.x + 20} y={p.y - 16} textAnchor="middle" fontSize="12" fontWeight="800" fill="#fff">
                      !
                    </text>
                  </g>
                )}
                {count > 0 && (
                  <g>
                    <rect x={p.x - 40} y={p.y - 36} width="30" height="16" rx="8" fill="#fbbf24" />
                    <text x={p.x - 25} y={p.y - 24.5} textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#451a03">
                      ✉ {count}
                    </text>
                  </g>
                )}
                <text x={p.x} y={p.y + SAT_R + 18} textAnchor="middle" fontSize="13" fontWeight="700" fill="#e2e8f0">
                  {look.name}
                </text>
                <text x={p.x} y={p.y + SAT_R + 32} textAnchor="middle" fontSize="10.5" fill="#94a3b8">
                  {look.role}
                </text>
                <text x={p.x} y={p.y + SAT_R + 46} textAnchor="middle" fontSize="10" fill={dim ? "#64748b" : s.busy ? "#fde68a" : "#64748b"}>
                  {dim ? "switched off" : s.busy ? "working now" : `ran ${ago(a.last_run_at, now)}`}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="min-h-[2.75rem] rounded-md border border-white/10 bg-[#0a1226] px-3 py-2 text-xs text-slate-300">
          {hover && hoverInfo ? (
            <>
              <span className="font-bold" style={{ color: lookFor(hover.key).shirt }}>
                {lookFor(hover.key).name}
              </span>{" "}
              · {lookFor(hover.key).role} · {hover.enabled ? (hover.mode === "approve" ? "you approve each email" : "sends on its own") : "switched off"} · {hoverInfo.today} thing{hoverInfo.today === 1 ? "" : "s"} in the last 24 hours
              {hoverInfo.last && (
                <span className={`block truncate ${hoverInfo.error ? "text-red-400" : "text-slate-400"}`}>
                  {ago(hoverInfo.last.created_at, now)} · {hoverInfo.last.message}
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-500">Hover over an agent to see what they last did - click one to talk to them.</span>
          )}
        </div>
      </div>

      {talking && <AgentChat key={talking.id} agent={talking} events={events} waiting={waiting[talking.id] ?? 0} renderSettings={renderSettings} onClose={() => setTalkingId(null)} />}
    </>
  );
}
