"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DashboardData } from "@/lib/dashboardTypes";
import { getDashboardData } from "./actions";
import { PAGE_INFO, SECTION_INFO, liveLine } from "./webInfo";
import { HUB_R, PAGE_R, SECTION_R, layoutWeb, wrapLabel, type WebSection } from "./webLayout";

// The Web: every section you can open is a big bubble, its pages are the small bubbles around it. Hover for a quick
// summary; click a page to open it in a window right here (no new tab, no screen change); click a section for its
// summary window. Pan by dragging the background, zoom with the wheel or the + / - buttons.

type Popup = {
  id: string;
  kind: "page" | "section";
  href?: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  restore?: { x: number; y: number; w: number; h: number };
};

type Hover = { key: string; title: string; text: string; live: string | null; x: number; y: number };

const REFRESH_MS = 90_000;
const MAX_POPUPS = 5;
const btn = "rounded-md border border-black/20 bg-white/80 px-2.5 py-1.5 text-xs font-medium hover:bg-white dark:border-white/20 dark:bg-neutral-800/80 dark:hover:bg-neutral-800";

// A gently bowed line between two bubbles, so the web looks drawn by hand rather than ruled.
function curve(x1: number, y1: number, x2: number, y2: number, bow: number): string {
  const mx = (x1 + x2) / 2 + (y2 - y1) * bow;
  const my = (y1 + y2) / 2 - (x2 - x1) * bow;
  return `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`;
}

const sectionFill = (hue: number) => `hsl(${hue} 55% 30%)`;
const pageFill = (hue: number) => `hsl(${hue} 50% 40%)`;
const lineStroke = (hue: number) => `hsl(${hue} 35% 55%)`;

export default function WebMap({ sections }: { sections: WebSection[] }) {
  const layout = useMemo(() => layoutWeb(sections), [sections]);
  const hueOf = useMemo(() => new Map(layout.sections.map((s) => [s.label, s.hue])), [layout]);
  const sectionByLabel = useMemo(() => new Map(sections.map((s) => [s.label, s])), [sections]);

  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 640 });
  // The view: the world point at the centre of the box, and pixels per world unit.
  const [view, setView] = useState({ cx: 0, cy: 0, k: 0.5 });
  const [minK, setMinK] = useState(0.2);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });

  const [data, setData] = useState<DashboardData | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [dragging, setDragging] = useState(false);
  const zTop = useRef(10);

  // ---- live numbers
  useEffect(() => {
    let live = true;
    const load = () =>
      getDashboardData()
        .then((d) => live && setData(d))
        .catch(() => {});
    void load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  // ---- size and fit
  const fit = useCallback(() => {
    const b = layout.bounds;
    const k = Math.min(size.w / b.w, size.h / b.h) * 0.98;
    setMinK(k * 0.5);
    setView({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, k });
  }, [layout, size]);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth || 1000, h: el.clientHeight || 640 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fittedFor = useRef<string>("");
  useEffect(() => {
    const key = `${layout.bounds.w.toFixed(0)}x${layout.bounds.h.toFixed(0)}@${Math.round(size.w / 40)}x${Math.round(size.h / 40)}`;
    if (fittedFor.current === key) return;
    fittedFor.current = key;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fit();
  }, [fit, layout, size]);

  // ---- zoom (wheel) and pan (drag)
  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      setView((v) => {
        const k = Math.min(3, Math.max(minK, v.k * factor));
        const wx = v.cx + (px - size.w / 2) / v.k;
        const wy = v.cy + (py - size.h / 2) / v.k;
        return { k, cx: wx - (px - size.w / 2) / k, cy: wy - (py - size.h / 2) / k };
      });
    },
    [minK, size],
  );

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest("[data-popup]")) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const pan = useRef<{ x: number; y: number } | null>(null);
  function onBgDown(e: React.PointerEvent) {
    pan.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setHover(null);
  }
  function onBgMove(e: React.PointerEvent) {
    if (!pan.current) return;
    const dx = e.clientX - pan.current.x;
    const dy = e.clientY - pan.current.y;
    pan.current = { x: e.clientX, y: e.clientY };
    setView((v) => ({ ...v, cx: v.cx - dx / v.k, cy: v.cy - dy / v.k }));
  }
  function onBgUp() {
    pan.current = null;
  }

  // ---- hover card
  function showHover(e: React.PointerEvent, key: string, title: string, text: string, liveKey: string) {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return;
    setHover({ key, title, text, live: liveLine(liveKey, data), x: e.clientX - r.left, y: e.clientY - r.top });
  }

  // ---- windows
  function openPopup(kind: "page" | "section", label: string, href?: string) {
    const id = kind === "page" ? `page:${href}` : `section:${label}`;
    zTop.current += 1;
    setHover(null);
    setPopups((prev) => {
      const existing = prev.find((p) => p.id === id);
      if (existing) return prev.map((p) => (p.id === id ? { ...p, z: zTop.current } : p));
      const w = Math.max(320, Math.min(kind === "page" ? 860 : 460, size.w - 40));
      const h = Math.max(240, Math.min(kind === "page" ? 580 : 400, size.h - 40));
      const n = prev.length;
      const next: Popup = { id, kind, href, label, w, h, x: Math.min(30 + n * 34, Math.max(0, size.w - w)), y: Math.min(24 + n * 30, Math.max(0, size.h - h)), z: zTop.current };
      return [...prev, next].slice(-MAX_POPUPS);
    });
  }
  const closePopup = (id: string) => setPopups((prev) => prev.filter((p) => p.id !== id));
  const front = (id: string) => {
    zTop.current += 1;
    setPopups((prev) => prev.map((p) => (p.id === id ? { ...p, z: zTop.current } : p)));
  };
  function toggleMax(id: string) {
    setPopups((prev) =>
      prev.map((p) =>
        p.id !== id
          ? p
          : p.restore
            ? { ...p, ...p.restore, restore: undefined }
            : { ...p, restore: { x: p.x, y: p.y, w: p.w, h: p.h }, x: 0, y: 0, w: size.w, h: size.h },
      ),
    );
  }

  const drag = useRef<{ id: string; ox: number; oy: number; px: number; py: number } | null>(null);
  function startDrag(e: React.PointerEvent, p: Popup) {
    if ((e.target as HTMLElement).closest("button, a")) return;
    front(p.id);
    drag.current = { id: p.id, ox: e.clientX, oy: e.clientY, px: p.x, py: p.y };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDragging(true);
  }
  function moveDrag(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const x = Math.min(Math.max(-200, d.px + e.clientX - d.ox), size.w - 80);
    const y = Math.min(Math.max(0, d.py + e.clientY - d.oy), size.h - 40);
    setPopups((prev) => prev.map((p) => (p.id === d.id ? { ...p, x, y } : p)));
  }
  function endDrag() {
    drag.current = null;
    setDragging(false);
  }

  const vbW = size.w / view.k;
  const vbH = size.h / view.k;
  const viewBox = `${view.cx - vbW / 2} ${view.cy - vbH / 2} ${vbW} ${vbH}`;

  if (sections.length === 0) {
    return <p className="text-sm text-black/60 dark:text-white/60">There is nothing to show yet.</p>;
  }

  return (
    <div
      ref={boxRef}
      className="relative h-full w-full overflow-hidden bg-[#f7f6f1] dark:bg-neutral-900"
      style={{ minHeight: 420 }}
    >
      <svg width="100%" height="100%" viewBox={viewBox} className="block touch-none select-none" style={{ cursor: "grab" }}>
        <rect x={view.cx - vbW / 2} y={view.cy - vbH / 2} width={vbW} height={vbH} fill="transparent" onPointerDown={onBgDown} onPointerMove={onBgMove} onPointerUp={onBgUp} onPointerCancel={onBgUp} />
        {/* the web: a ring joining the sections, spokes to the hub, and a line from each section to its pages */}
        <circle cx={0} cy={0} r={layout.ringRadius} fill="none" stroke="currentColor" strokeOpacity={0.18} strokeDasharray="6 8" strokeWidth={2} pointerEvents="none" />
        {layout.sections.map((s) => (
          <g key={`l-${s.label}`} pointerEvents="none">
            <path d={curve(0, 0, s.x, s.y, 0.07)} fill="none" stroke={lineStroke(s.hue)} strokeOpacity={0.45} strokeWidth={3} strokeLinecap="round" />
            {s.pages.map((p, i) => (
              <path key={p.href} d={curve(s.x, s.y, p.x, p.y, i % 2 ? 0.1 : -0.1)} fill="none" stroke={lineStroke(s.hue)} strokeOpacity={0.5} strokeWidth={2} strokeLinecap="round" />
            ))}
          </g>
        ))}

        <g pointerEvents="none">
          <circle cx={0} cy={0} r={HUB_R} fill="#1f3d17" stroke="#c9962b" strokeWidth={4} />
          <text x={0} y={7} textAnchor="middle" fontSize={20} fontWeight={800} fill="#fff" letterSpacing={1}>
            HOPS
          </text>
        </g>

        {layout.sections.map((s) => {
          const info = SECTION_INFO[s.label] ?? "";
          const hovered = hover?.key === `s:${s.label}`;
          const open = (e?: React.SyntheticEvent) => {
            e?.stopPropagation();
            if (s.href) openPopup("page", s.label, s.href);
            else openPopup("section", s.label);
          };
          return (
            <g key={s.label}>
              {s.pages.map((p) => {
                const key = `p:${p.href}`;
                const on = hover?.key === key;
                const lines = wrapLabel(p.label, 11);
                return (
                  <g
                    key={p.href}
                    role="button"
                    tabIndex={0}
                    aria-label={p.label}
                    style={{ cursor: "pointer" }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onPointerEnter={(e) => showHover(e, key, p.label, PAGE_INFO[p.href] ?? "", p.href)}
                    onPointerMove={(e) => showHover(e, key, p.label, PAGE_INFO[p.href] ?? "", p.href)}
                    onPointerLeave={() => setHover((h) => (h?.key === key ? null : h))}
                    onClick={(e) => {
                      e.stopPropagation();
                      openPopup("page", p.label, p.href);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && openPopup("page", p.label, p.href)}
                  >
                    <circle cx={p.x} cy={p.y} r={on ? PAGE_R + 5 : PAGE_R} fill={pageFill(s.hue)} stroke="#fff" strokeWidth={on ? 4 : 2.5} style={{ transition: "r 140ms ease, stroke-width 140ms ease", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.25))" }} />
                    <text textAnchor="middle" fontSize={11} fontWeight={600} fill="#fff" pointerEvents="none">
                      {lines.map((ln, i) => (
                        <tspan key={i} x={p.x} y={p.y + 4 + (i - (lines.length - 1) / 2) * 12.5}>
                          {ln}
                        </tspan>
                      ))}
                    </text>
                  </g>
                );
              })}
              <g
                role="button"
                tabIndex={0}
                aria-label={s.label}
                style={{ cursor: "pointer" }}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerEnter={(e) => showHover(e, `s:${s.label}`, s.label, s.href ? (PAGE_INFO[s.href] ?? info) : info, s.href ?? s.label)}
                onPointerMove={(e) => showHover(e, `s:${s.label}`, s.label, s.href ? (PAGE_INFO[s.href] ?? info) : info, s.href ?? s.label)}
                onPointerLeave={() => setHover((h) => (h?.key === `s:${s.label}` ? null : h))}
                onClick={open}
                onKeyDown={(e) => e.key === "Enter" && open(e)}
              >
                <circle cx={s.x} cy={s.y} r={hovered ? SECTION_R + 6 : SECTION_R} fill={sectionFill(s.hue)} stroke="#fff" strokeWidth={hovered ? 5 : 3.5} style={{ transition: "r 140ms ease, stroke-width 140ms ease", filter: "drop-shadow(0 3px 5px rgba(0,0,0,.3))" }} />
                <text textAnchor="middle" fontSize={Math.min(16, 100 / (0.6 * Math.max(...wrapLabel(s.label, 10, 2).map((l) => l.length), 1)))} fontWeight={800} fill="#fff" pointerEvents="none">
                  {wrapLabel(s.label, 10, 2).map((ln, i, all) => (
                    <tspan key={i} x={s.x} y={s.y + 5 + (i - (all.length - 1) / 2) * 18}>
                      {ln}
                    </tspan>
                  ))}
                </text>
              </g>
            </g>
          );
        })}
      </svg>

      {/* zoom controls */}
      <div className="absolute right-3 top-3 z-20 flex gap-1">
        <button className={btn} onClick={() => zoomAt(1.25, size.w / 2, size.h / 2)} aria-label="Zoom in">
          +
        </button>
        <button className={btn} onClick={() => zoomAt(1 / 1.25, size.w / 2, size.h / 2)} aria-label="Zoom out">
          −
        </button>
        <button className={btn} onClick={fit}>
          Fit
        </button>
      </div>
      <p className="pointer-events-none absolute bottom-2 left-3 z-20 text-[11px] text-black/40 dark:text-white/40">Hover for a summary · click to open · drag to move around · scroll to zoom</p>

      {/* hover summary */}
      {hover && (
        <div
          className="pointer-events-none absolute z-20 w-64 rounded-lg border border-black/15 bg-white p-3 text-sm text-black shadow-lg dark:border-white/20 dark:bg-neutral-800 dark:text-white"
          style={{ left: Math.min(hover.x + 16, size.w - 270), top: Math.min(hover.y + 16, size.h - 120) }}
        >
          <p className="font-bold">{hover.title}</p>
          {hover.text && <p className="mt-0.5 text-black/70 dark:text-white/70">{hover.text}</p>}
          {hover.live && <p className="mt-1.5 rounded bg-green-50 px-2 py-1 text-xs font-semibold text-green-900 dark:bg-green-900/30 dark:text-green-200">{hover.live}</p>}
        </div>
      )}

      {/* windows */}
      {popups.map((p) => (
        <section
          key={p.id}
          data-popup
          onPointerDown={() => front(p.id)}
          className="absolute flex flex-col overflow-hidden rounded-lg border border-black/25 bg-white text-black shadow-2xl dark:border-white/25 dark:bg-neutral-900 dark:text-white"
          style={{ left: p.x, top: p.y, width: p.w, height: p.h, zIndex: 30 + p.z, resize: p.restore ? "none" : "both", minWidth: 280, minHeight: 200, maxWidth: "100%", maxHeight: "100%" }}
        >
          <div
            className="flex shrink-0 cursor-move items-center gap-2 px-3 py-1.5 text-white"
            style={{ background: sectionFill(p.kind === "section" ? (hueOf.get(p.label) ?? 140) : (layout.sections.find((s) => s.pages.some((pg) => pg.href === p.href) || s.href === p.href)?.hue ?? 140)) }}
            onPointerDown={(e) => startDrag(e, p)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={() => toggleMax(p.id)}
          >
            <span className="min-w-0 flex-1 truncate text-sm font-bold">{p.label}</span>
            {p.kind === "page" && p.href && (
              <a href={p.href} target="_blank" rel="noreferrer" className="rounded border border-white/40 px-2 py-0.5 text-xs hover:bg-white/15" title="Open this page in its own tab">
                Open in tab
              </a>
            )}
            <button className="rounded border border-white/40 px-2 py-0.5 text-xs hover:bg-white/15" onClick={() => toggleMax(p.id)}>
              {p.restore ? "Restore" : "Maximize"}
            </button>
            <button className="rounded border border-white/40 px-2 py-0.5 text-xs hover:bg-red-600" onClick={() => closePopup(p.id)} aria-label="Close">
              ×
            </button>
          </div>
          <div className="relative min-h-0 flex-1 overflow-auto">
            {p.kind === "page" && p.href ? (
              <iframe
                // Named like a pop-out window, so the page shows without its menu.
                name={`hops-popout:web-${p.id}`}
                src={p.href}
                title={p.label}
                className={`h-full w-full border-0 bg-white ${dragging ? "pointer-events-none" : ""}`}
              />
            ) : (
              <SectionWindow
                section={sectionByLabel.get(p.label)}
                data={data}
                onOpen={(href, label) => openPopup("page", label, href)}
              />
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

function SectionWindow({ section, data, onOpen }: { section?: WebSection; data: DashboardData | null; onOpen: (href: string, label: string) => void }) {
  if (!section) return null;
  const live = liveLine(section.label, data);
  return (
    <div className="space-y-3 p-4">
      <p className="text-sm text-black/70 dark:text-white/70">{SECTION_INFO[section.label] ?? ""}</p>
      {live && <p className="rounded bg-green-50 px-3 py-2 text-sm font-semibold text-green-900 dark:bg-green-900/30 dark:text-green-200">{live}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {section.items.map((item) => {
          const line = liveLine(item.href, data);
          return (
            <button
              key={item.href}
              type="button"
              onClick={() => onOpen(item.href, item.label)}
              className="rounded-lg border border-black/15 p-3 text-left hover:border-green-600 hover:bg-green-50/60 dark:border-white/15 dark:hover:bg-white/5"
            >
              <span className="block text-sm font-bold">{item.label}</span>
              <span className="mt-0.5 block text-xs text-black/60 dark:text-white/60">{PAGE_INFO[item.href] ?? ""}</span>
              {line && <span className="mt-1 block text-xs font-semibold text-green-800 dark:text-green-300">{line}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
