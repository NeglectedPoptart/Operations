"use client";

import { useEffect, useRef, useState } from "react";
import type { CatConfig } from "@/lib/catEffects";

// The oo-ee-aa cat. In order of preference:
//   1. public/oiia/cat.mp4 - a green-screen video: the green is removed on the fly and the video's own sound plays.
//   2. public/oiia/cat.gif (+ public/oiia/oiia.mp3 for the sound).
//   3. A cartoon cat drawn right here, its mouth going oo / ee / aa to a made-up "oo ee oo ee aa" tune.
const STEP = 0.27; // seconds per syllable
const SYLLABLES = ["oo", "ee", "oo", "ee", "aa", "oo", "ee", "aa"] as const;
const PITCH = [392, 587, 392, 587, 523, 392, 587, 659];
const FORMANTS = { oo: [300, 870], ee: [270, 2290], aa: [730, 1090] } as const;

// Sings oo / ee / aa with two band-passed saw waves (the vowel "formants"). Returns a function that stops it.
function sing(durationMs: number): () => void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    void ctx.resume();
    const t0 = ctx.currentTime + 0.05;
    const master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
    const total = durationMs / 1000;
    const count = Math.ceil(total / STEP);
    for (let i = 0; i < count; i++) {
      const v = SYLLABLES[i % SYLLABLES.length];
      const f = PITCH[i % PITCH.length];
      const start = t0 + i * STEP;
      const end = Math.min(start + STEP * 0.92, t0 + total);
      if (end <= start) break;
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(f * 0.94, start);
      osc.frequency.exponentialRampToValueAtTime(f, start + 0.05);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.exponentialRampToValueAtTime(1, start + 0.03);
      env.gain.exponentialRampToValueAtTime(0.0001, end);
      env.connect(master);
      FORMANTS[v].forEach((hz, k) => {
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = hz;
        bp.Q.value = 7;
        const g = ctx.createGain();
        g.gain.value = k === 0 ? 1.4 : 0.8;
        osc.connect(bp).connect(g).connect(env);
      });
      osc.start(start);
      osc.stop(end + 0.02);
    }
    const closer = window.setTimeout(() => void ctx.close(), durationMs + 600);
    return () => {
      window.clearTimeout(closer);
      void ctx.close();
    };
  } catch {
    return () => {};
  }
}

export default function CatOverlay({ config, onClose }: { config: CatConfig; onClose: () => void }) {
  const { durationMs, effects } = config;
  const has = (e: string) => (effects as string[]).includes(e);
  const [gifFailed, setGifFailed] = useState(false);
  const stopSound = useRef<() => void>(() => {});
  // "probe": still checking for the green-screen video. "video": it's there. "other": use the GIF / drawn cat.
  const [mode, setMode] = useState<"probe" | "video" | "other">("probe");
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Green-screen video: play it (with its sound) and paint it onto a canvas with the green made see-through.
  useEffect(() => {
    if (mode !== "video") return;
    const v = videoRef.current;
    const canvas = canvasRef.current;
    if (!v || !canvas) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    v.muted = false;
    v.play().catch(() => {
      v.muted = true; // the browser wouldn't allow sound yet - at least show it
      void v.play().catch(() => {});
    });
    let raf = 0;
    const draw = () => {
      if (v.videoWidth > 0 && v.readyState >= 2) {
        const w = Math.min(720, v.videoWidth);
        const h = Math.round((w * v.videoHeight) / v.videoWidth);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(v, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i];
          const g = d[i + 1];
          const b = d[i + 2];
          const m = r > b ? r : b;
          const over = g - m;
          if (over > 40) d[i + 3] = 0;
          else if (over > 15) d[i + 3] = Math.round(255 * (1 - (over - 15) / 25));
          if (over > 0) d[i + 1] = m; // take the green tint off the edges
        }
        ctx.putImageData(img, 0, 0);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      v.pause();
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== "other") return;
    // A real sound file wins when there is one; otherwise the made-up tune.
    const audio = new Audio("/oiia/oiia.mp3");
    audio.loop = true;
    let usedFile = false;
    const fallbackTune = () => {
      if (!usedFile) stopSound.current = sing(durationMs);
      usedFile = true;
    };
    audio.addEventListener("error", fallbackTune, { once: true });
    audio.play().then(
      () => {
        usedFile = true;
        stopSound.current = () => audio.pause();
      },
      () => {
        if (!audio.error) return; // blocked by the browser: stay silent rather than sing twice
        fallbackTune();
      },
    );
    return () => {
      audio.pause();
      stopSound.current();
    };
  }, [mode, durationMs]);

  useEffect(() => {
    const timer = window.setTimeout(onClose, durationMs);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [durationMs, onClose]);

  const fadeOutAt = Math.max(0, durationMs - 900);
  const overlayAnim = [has("fadeIn") ? "cat-in .7s ease-out both" : "", has("fadeOut") ? `cat-out .9s ease-in ${fadeOutAt}ms forwards` : ""].filter(Boolean).join(", ");
  const layer = (name: string, css: string) => (has(name) ? css : "none");

  return (
    <div
      role="alertdialog"
      aria-label="Oo ee aa cat"
      onClick={onClose}
      className="cat-bg fixed inset-0 z-[99999] flex cursor-pointer items-center justify-center overflow-hidden bg-black/85"
      // The real cat is dark for part of its spin, so it gets a lighter blue-grey backdrop to stay visible.
      style={mode === "video" ? { background: "radial-gradient(circle at 50% 45%, rgba(125,145,175,.96), rgba(28,38,54,.96))" } : undefined}
    >
      <style>{`
        @keyframes cat-in { from { opacity: 0; } to { opacity: 1; } }
        @keyframes cat-out { from { opacity: 1; } to { opacity: 0; } }
        @keyframes cat-zoom { 0% { transform: scale(.05); } 60% { transform: scale(1.15); } 100% { transform: scale(1); } }
        @keyframes cat-spin { to { transform: rotate(360deg); } }
        @keyframes cat-bounce { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-9vmin); } }
        @keyframes cat-shake { 0%,100% { translate: 0 0; } 25% { translate: -2vmin 1vmin; } 50% { translate: 2vmin -1vmin; } 75% { translate: -1vmin -1.5vmin; } }
        @keyframes cat-rainbow { to { filter: hue-rotate(360deg); } }
        @keyframes cat-flash { from { opacity: 1; } to { opacity: 0; } }
        @keyframes cat-mouth {
          0%, 12.49% { transform: scale(1, 1.25); } 12.5%, 24.99% { transform: scale(2.3, .45); }
          25%, 37.49% { transform: scale(1, 1.25); } 37.5%, 49.99% { transform: scale(2.3, .45); }
          50%, 62.49% { transform: scale(1.9, 1.9); } 62.5%, 74.99% { transform: scale(1, 1.25); }
          75%, 87.49% { transform: scale(2.3, .45); } 87.5%, 100% { transform: scale(1.9, 1.9); }
        }
        .cat-bg { animation: ${overlayAnim || "none"}; }
        .cat-l1 { animation: ${layer("zoom", "cat-zoom .7s cubic-bezier(.2,.9,.3,1.2) both")}; }
        .cat-l2 { animation: ${layer("bounce", `cat-bounce ${STEP * 2}s ease-in-out infinite`)}; }
        .cat-l3 { animation: ${layer("shake", "cat-shake .18s linear infinite")}; }
        .cat-l4 { animation: ${layer("rainbow", "cat-rainbow 2s linear infinite")}; }
        .cat-l5 { animation: ${layer("spin", ".55s cat-spin linear infinite")}; }
        .cat-mouth { transform-box: fill-box; transform-origin: center; animation: cat-mouth ${STEP * SYLLABLES.length}s linear infinite; }
        .cat-flash { animation: cat-flash .35s ease-out forwards; }
        .cat-size { width: min(70vw, 70vh); height: min(70vw, 70vh); }
        @media (prefers-reduced-motion: reduce) { .cat-l1, .cat-l2, .cat-l3, .cat-l4, .cat-l5, .cat-flash { animation: none; } }
      `}</style>
      {has("flash") && <div className="cat-flash pointer-events-none absolute inset-0 bg-white" />}
      <div className="cat-l1">
        <div className="cat-l2">
          <div className="cat-l3">
            <div className="cat-l4">
              <div className="cat-l5">
                {mode !== "other" && (
                  <video ref={videoRef} src="/oiia/cat.mp4" loop playsInline preload="auto" className="hidden" onCanPlay={() => setMode((m) => (m === "probe" ? "video" : m))} onError={() => setMode("other")} />
                )}
                {mode === "video" ? (
                  <canvas ref={canvasRef} className="cat-size object-contain" />
                ) : mode === "probe" ? (
                  <div className="cat-size" />
                ) : !gifFailed ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src="/oiia/cat.gif" alt="" className="cat-size object-contain" onError={() => setGifFailed(true)} />
                ) : (
                  <svg className="cat-size" viewBox="0 0 200 200" aria-hidden="true">
                    <path d="M44 78 56 14l44 42Z" fill="#f2a03d" />
                    <path d="M156 78 144 14l-44 42Z" fill="#f2a03d" />
                    <path d="M56 66 62 32l24 22Z" fill="#f7b3bd" />
                    <path d="M144 66 138 32l-24 22Z" fill="#f7b3bd" />
                    <ellipse cx="100" cy="112" rx="68" ry="58" fill="#f2a03d" />
                    <path d="M100 58v20M82 62l4 16M118 62l-4 16" stroke="#c9741b" strokeWidth="5" strokeLinecap="round" />
                    <ellipse cx="100" cy="140" rx="34" ry="24" fill="#fff6ea" />
                    <ellipse cx="74" cy="104" rx="11" ry="14" fill="#1b1209" />
                    <ellipse cx="126" cy="104" rx="11" ry="14" fill="#1b1209" />
                    <circle cx="78" cy="99" r="4" fill="#fff" />
                    <circle cx="130" cy="99" r="4" fill="#fff" />
                    <path d="M92 124h16l-8 9Z" fill="#e77b8c" />
                    <ellipse className="cat-mouth" cx="100" cy="147" rx="7" ry="6" fill="#6b1d24" />
                    <path d="M62 128 14 118M62 136 12 140M138 128l48-10M138 136l50 4" stroke="#6b4a2a" strokeWidth="2.5" strokeLinecap="round" />
                  </svg>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
