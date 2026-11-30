"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Agent, AgentEvent } from "@/lib/agents/types";
import { AgentChat, OFFICE_CSS, lookFor } from "./AgentOffice";

// The agents as an orbit (matches design_options/agents_option_1_orbit.html): HOPS in the middle like a radar with the
// HOP@ inbox on the left, and every agent a satellite around it. The number in each bubble is what that agent did in
// the last 24 hours; the label is what it does. A satellite that just did something glows, pings and has a beam running
// to the core; a switched-off one is dim; an amber badge means emails/replies waiting for you and a red ! means its last
// run failed. Click a satellite to open that agent (status, activity, run now, on/off, settings).

const POLL_MS = 6000;
const DAY_MS = 24 * 3_600_000;
// Something logged this recently counts as "working right now".
const BUSY_MS = 90_000;

const CX = 450;
const CY = 300;
const RADII = [150, 245];
const SAT_R = 24;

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

function point(ring: number, deg: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: r1(CX + RADII[ring] * Math.cos(a)), y: r1(CY + RADII[ring] * Math.sin(a)) };
}

// Alternate agents between the inner and outer ring, fanned across the right of the diagram so the inbox on the left
// stays clear (inner ring -90..130 degrees, outer -50..150), like the design.
function layout(count: number): { x: number; y: number }[] {
  const inner = Math.ceil(count / 2);
  const outer = count - inner;
  const spread = (n: number, i: number, from: number, to: number) => (n === 1 ? (from + to) / 2 : from + ((to - from) / (n - 1)) * i);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const k = Math.floor(i / 2);
    out.push(i % 2 === 0 ? point(0, spread(inner, k, -90, 130)) : point(1, spread(outer, k, -50, 150)));
  }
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
  const colorOf = (a: Agent) => lookFor(a.key).shirt;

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
  const inboxToday = events.filter((e) => e.kind === "inbox" || e.kind === "reply").length;
  const talking = agents.find((a) => a.id === talkingId) ?? null;
  const hover = agents.find((a) => a.id === hoverId) ?? null;
  const hoverInfo = hover ? info.get(hover.id) : null;
  const feed = events.filter((e) => e.agent_id).slice(0, 6);

  return (
    <>
      <style>{OFFICE_CSS}</style>
      <style>{`
        @keyframes ao-spin { to { transform: rotate(360deg); } }
        @keyframes ao-flow { to { stroke-dashoffset: -30; } }
        @keyframes ao-ping { 0% { opacity: .8; transform: scale(1); } 100% { opacity: 0; transform: scale(2.4); } }
        .ao-sweep { animation: ao-spin ${anyBusy ? 3.5 : 7}s linear infinite; transform-origin: ${CX}px ${CY}px; }
        .ao-ringA { animation: ao-spin 90s linear infinite; transform-origin: ${CX}px ${CY}px; }
        .ao-ringB { animation: ao-spin 140s linear infinite reverse; transform-origin: ${CX}px ${CY}px; }
        .ao-flow { animation: ao-flow .8s linear infinite; }
        .ao-ping { animation: ao-ping 1.5s ease-out infinite; transform-box: fill-box; transform-origin: center; }
        .ao-sat { cursor: pointer; outline: none; }
        .ao-sat:hover circle.ao-body, .ao-sat:focus-visible circle.ao-body { stroke-width: 3.5; }
        @media (prefers-reduced-motion: reduce) { .ao-sweep, .ao-ringA, .ao-ringB, .ao-flow, .ao-ping { animation: none; } }
      `}</style>

      <div className="relative overflow-hidden rounded-[18px] border border-[#1b2b4d] text-[#e2e8f0] shadow-lg" style={{ background: "radial-gradient(1200px 520px at 45% 0%, #16264a 0%, #0b1220 55%, #070b14 100%)" }}>
        <svg viewBox="0 0 900 600" className="block h-auto w-full" role="img" aria-label="The HOPS agents in orbit around HOPS">
          <defs>
            <radialGradient id="ao-core" cx="50%" cy="40%" r="70%">
              <stop offset="0" stopColor="#2a4d96" />
              <stop offset="1" stopColor="#0a1530" />
            </radialGradient>
            <linearGradient id="ao-wedge" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#fbbf24" stopOpacity="0" />
              <stop offset="1" stopColor="#fbbf24" stopOpacity="0.28" />
            </linearGradient>
            <filter id="ao-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="5" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            {agents.map((a, i) => (
              <path key={`beam-${a.id}`} id={`ao-beam-${a.id}`} d={`M ${CX} ${CY} L ${spots[i].x} ${spots[i].y}`} />
            ))}
          </defs>

          <g stroke="#fff" strokeOpacity=".04">
            <path d="M450 0V600M0 300H900" />
          </g>
          <g className="ao-ringA">
            <circle cx={CX} cy={CY} r={RADII[0]} fill="none" stroke="#2b4a86" strokeOpacity=".7" strokeDasharray="3 9" />
          </g>
          <g className="ao-ringB">
            <circle cx={CX} cy={CY} r={RADII[1]} fill="none" stroke="#2b4a86" strokeOpacity=".55" strokeDasharray="2 12" />
            <circle cx={CX} cy={CY} r="285" fill="none" stroke="#1b2b4d" />
          </g>
          <path className="ao-sweep" d="M450 300 L450 15 A285 285 0 0 1 735 300 Z" fill="url(#ao-wedge)" />

          {/* beams from the core to every agent that is working */}
          {agents.map((a) => {
            if (!info.get(a.id)?.busy) return null;
            return (
              <g key={`b-${a.id}`}>
                <use href={`#ao-beam-${a.id}`} fill="none" stroke={colorOf(a)} strokeWidth="2.5" strokeDasharray="6 8" opacity=".9" className="ao-flow" />
                <circle r="5" fill="#fde68a" filter="url(#ao-glow)">
                  <animateMotion dur="1s" repeatCount="indefinite">
                    <mpath href={`#ao-beam-${a.id}`} />
                  </animateMotion>
                </circle>
              </g>
            );
          })}

          {/* the HOP@ inbox */}
          <g transform="translate(70 300)">
            <circle r="38" fill="#0f1b33" stroke={anyBusy ? "#fbbf24" : "#475569"} strokeWidth="2" />
            <rect x="-17" y="-11" width="34" height="22" rx="3" fill="none" stroke="#e2e8f0" strokeWidth="2" />
            <path d="M-17 -9L0 3L17 -9" fill="none" stroke="#e2e8f0" strokeWidth="2" />
            <text y="62" textAnchor="middle" fontSize="13" fontWeight="700" fill="#e2e8f0">
              HOP@ inbox
            </text>
            <text y="80" textAnchor="middle" fontSize="11" fill="#94a3b8">
              {inboxToday} emails today
            </text>
          </g>
          <path d="M108 300 L350 300" stroke={anyBusy ? "#fbbf24" : "#334155"} strokeWidth="2" strokeDasharray="6 8" fill="none" className={anyBusy ? "ao-flow" : ""} />

          {/* core */}
          <g>
            <circle cx={CX} cy={CY} r="78" fill="none" stroke="#1e293b" strokeWidth="6" />
            <circle cx={CX} cy={CY} r="78" fill="none" stroke="#fbbf24" strokeWidth="6" strokeLinecap="round" strokeDasharray="100 700" className="ao-sweep" opacity={anyBusy ? 1 : 0} filter="url(#ao-glow)" />
            <circle cx={CX} cy={CY} r="66" fill="url(#ao-core)" stroke="#2b4a86" strokeWidth="1.5" />
            <text x={CX} y={CY - 2} textAnchor="middle" fontSize="28" fontWeight="800" letterSpacing="2" fill="#f1f5f9">
              HOPS
            </text>
            <text x={CX} y={CY + 18} textAnchor="middle" fontSize="11" fill={anyBusy ? "#fde68a" : "#94a3b8"}>
              {anyBusy ? "processing…" : `${onShift} of ${agents.length} on shift`}
            </text>
          </g>

          {/* the agents */}
          {agents.map((a, i) => {
            const p = spots[i];
            const color = colorOf(a);
            const s = info.get(a.id)!;
            const count = waiting[a.id] ?? 0;
            const off = !a.enabled;
            return (
              <g
                key={a.id}
                className="ao-sat"
                transform={`translate(${p.x} ${p.y})`}
                opacity={off ? 0.5 : 1}
                tabIndex={0}
                role="button"
                aria-label={`${a.name} - open`}
                onClick={() => setTalkingId(a.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setTalkingId(a.id);
                  }
                }}
                onMouseEnter={() => setHoverId(a.id)}
                onMouseLeave={() => setHoverId((h) => (h === a.id ? null : h))}
              >
                {s.busy && <circle r={SAT_R} fill="none" stroke={color} strokeWidth="2" className="ao-ping" />}
                <circle className="ao-body" r={SAT_R} fill="#0f1b33" stroke={s.busy ? color : off ? "#334155" : `${color}88`} strokeWidth="2" filter={s.busy ? "url(#ao-glow)" : undefined} />
                <text y="5" textAnchor="middle" fontSize="15" fontWeight="800" fill={s.today > 0 ? color : "#64748b"} style={{ pointerEvents: "none" }}>
                  {s.today}
                </text>
                {s.error && (
                  <g>
                    <circle cx="19" cy="-19" r="9" fill="#dc2626" />
                    <text x="19" y="-15" textAnchor="middle" fontSize="12" fontWeight="800" fill="#fff">
                      !
                    </text>
                  </g>
                )}
                {count > 0 && (
                  <g>
                    <rect x="-40" y="-34" width="30" height="16" rx="8" fill="#fbbf24" />
                    <text x="-25" y="-22.5" textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#451a03">
                      ✉ {count}
                    </text>
                  </g>
                )}
                <text y="44" textAnchor="middle" fontSize="12" fontWeight="700" fill="#e2e8f0">
                  {a.name}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="min-h-[54px] border-t border-[#1b2b4d] bg-[#0a1226] px-5 py-3.5 text-[13px] text-[#cbd5e1]">
          {hover && hoverInfo ? (
            <>
              <b style={{ color: colorOf(hover) }}>{hover.name}</b> — {hover.description ?? lookFor(hover.key).intro}
              <br />
              <span className="text-[#94a3b8]">
                {hover.enabled ? (hover.mode === "approve" ? "You approve each email" : "Sends on its own") : "Switched off"} · ran {ago(hover.last_run_at, now)} · {hoverInfo.today} in the last 24 hours
                {hoverInfo.last ? ` · last: ${hoverInfo.last.message}` : ""}
              </span>
            </>
          ) : (
            "Hover or tap any agent to see what it does and what it last did - click one to open it."
          )}
        </div>

        <div className="grid border-t border-[#1b2b4d] sm:grid-cols-2">
          <div className="px-5 py-3.5 text-[12.5px]">
            <h4 className="mb-2 text-[11px] tracking-[2px] text-[#64748b]">LIVE FEED</h4>
            {feed.length === 0 ? (
              <p className="text-[#64748b]">Nothing yet.</p>
            ) : (
              feed.map((e) => {
                const a = agents.find((x) => x.id === e.agent_id);
                return (
                  <div key={e.id} className="flex items-start gap-2.5 border-b border-white/[0.03] py-[5px]">
                    <span className="mt-1 h-2 w-2 flex-none rounded-full" style={{ background: e.kind === "error" ? "#f87171" : a ? colorOf(a) : "#64748b" }} />
                    <span className={e.kind === "error" ? "text-red-400" : ""}>
                      <b style={{ color: a ? colorOf(a) : undefined }}>{a?.name ?? "Agent"}</b> {e.message}
                    </span>
                    <small className="ml-auto flex-none text-[#64748b]">{ago(e.created_at, now)}</small>
                  </div>
                );
              })
            )}
          </div>
          <div className="px-5 py-3.5 text-[12.5px]">
            <h4 className="mb-2 text-[11px] tracking-[2px] text-[#64748b]">TODAY</h4>
            {agents.map((a) => {
              const s = info.get(a.id)!;
              return (
                <div key={a.id} className="flex items-start gap-2.5 border-b border-white/[0.03] py-[5px]">
                  <span className="mt-1 h-2 w-2 flex-none rounded-full" style={{ background: s.today > 0 ? colorOf(a) : "#334155" }} />
                  {a.name}
                  <small className="ml-auto flex-none text-[#64748b]">{a.enabled ? `${s.today} actions` : "off"}</small>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {talking && <AgentChat key={talking.id} agent={talking} events={events} waiting={waiting[talking.id] ?? 0} renderSettings={renderSettings} onClose={() => setTalkingId(null)} />}
    </>
  );
}
