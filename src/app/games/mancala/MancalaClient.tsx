"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MancalaAudio } from "@/lib/games/mancalaAudio";
import { chooseMove, legalMoves, newBoard, playMove, winner, type Level, type Player } from "@/lib/games/mancala";

// Mancala for the office: play the computer ("Pip") or a friend on the same screen. An original icy-board game with its
// own little tune. Rules and engine are in src/lib/games/mancala.ts, sounds in mancalaAudio.ts.

type Mode = "cpu" | "two";

const STONE_COLORS = ["#f87171", "#fbbf24", "#34d399", "#60a5fa", "#a78bfa", "#f472b6"];
const MUTE_KEY = "mancala-music-off";

// A little penguin (drawn from scratch): a body color, and a mood for the face.
function Penguin({ body, mood, size = 64 }: { body: string; mood: "happy" | "think" | "sad"; size?: number }) {
  return (
    <svg viewBox="0 0 64 72" width={size} height={(size * 72) / 64} aria-hidden="true" className={mood === "happy" ? "mc-bounce" : ""}>
      <ellipse cx="32" cy="68" rx="20" ry="3.5" fill="#000" opacity="0.15" />
      <ellipse cx="18" cy="66" rx="8" ry="3.5" fill="#fb923c" />
      <ellipse cx="46" cy="66" rx="8" ry="3.5" fill="#fb923c" />
      <ellipse cx="32" cy="38" rx="23" ry="29" fill={body} />
      <ellipse cx="32" cy="44" rx="15" ry="21" fill="#f8fafc" />
      <path d="M 10 40 Q 3 52 12 58 Q 14 48 14 40 Z" fill={body} />
      <path d="M 54 40 Q 61 52 52 58 Q 50 48 50 40 Z" fill={body} />
      <circle cx="25" cy="27" r="5" fill="#fff" />
      <circle cx="39" cy="27" r="5" fill="#fff" />
      <circle cx={mood === "think" ? 27 : 25} cy="27.5" r="2.4" fill="#0f172a" />
      <circle cx={mood === "think" ? 41 : 39} cy="27.5" r="2.4" fill="#0f172a" />
      <path d="M 26 33 L 38 33 L 32 41 Z" fill="#fb923c" />
      {mood === "sad" && <path d="M 22 20 L 29 23 M 42 20 L 35 23" stroke="#0f172a" strokeWidth="2" strokeLinecap="round" />}
    </svg>
  );
}

// Where the k-th stone sits inside a pit (a sunflower spiral, so stones keep their place as more are added).
function stoneSpot(k: number): { left: string; top: string } {
  const angle = k * 2.399963;
  const r = Math.min(34, 8.5 * Math.sqrt(k + 0.5));
  return { left: `${50 + r * Math.cos(angle)}%`, top: `${50 + r * Math.sin(angle)}%` };
}

function Stones({ count, seed }: { count: number; seed: number }) {
  const shown = Math.min(count, 30);
  return (
    <>
      {Array.from({ length: shown }, (_, k) => {
        const pos = stoneSpot(k);
        return (
          <span
            key={k}
            className="absolute rounded-full shadow"
            style={{
              left: pos.left,
              top: pos.top,
              width: "17%",
              height: "17%",
              transform: "translate(-50%, -50%)",
              background: `radial-gradient(circle at 30% 30%, #fff8, ${STONE_COLORS[(seed * 3 + k) % STONE_COLORS.length]} 55%)`,
            }}
          />
        );
      })}
    </>
  );
}

function Store({ count, label, mine, flash }: { count: number; label: string; mine: boolean; flash: boolean }) {
  const shown = Math.min(count, 48);
  return (
    <div
      className={`relative row-span-2 flex flex-col items-center justify-between rounded-[2.2rem] border-4 px-1 py-2 ${mine ? "border-sky-300" : "border-sky-200"} ${flash ? "mc-flash" : ""}`}
      style={{ background: "linear-gradient(#a5d8f0, #7cc2e6)", boxShadow: "inset 0 6px 14px #0006, inset 0 -3px 8px #fff7" }}
    >
      <span className="text-[10px] font-bold uppercase tracking-wider text-sky-900/70">{label}</span>
      <div className="flex min-h-0 flex-1 flex-wrap-reverse content-start justify-center gap-[3px] overflow-hidden px-1 py-1">
        {Array.from({ length: shown }, (_, k) => (
          <span key={k} className="h-3 w-3 rounded-full shadow" style={{ background: `radial-gradient(circle at 30% 30%, #fff8, ${STONE_COLORS[k % STONE_COLORS.length]} 60%)` }} />
        ))}
      </div>
      <span className="rounded-full bg-white/80 px-2.5 text-lg font-extrabold text-sky-950">{count}</span>
    </div>
  );
}

export default function MancalaClient() {
  const [started, setStarted] = useState(false);
  const [mode, setMode] = useState<Mode>("cpu");
  const [level, setLevel] = useState<Level>("medium");
  const [board, setBoard] = useState<number[]>(newBoard());
  const [turn, setTurn] = useState<Player>(0);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [lastAt, setLastAt] = useState<number | null>(null);
  const [message, setMessage] = useState("Your move!");
  const [musicOn, setMusicOn] = useState(true);
  const [sfxOn, setSfxOn] = useState(true);
  const [record, setRecord] = useState({ wins: 0, losses: 0, ties: 0 });
  const [flashStore, setFlashStore] = useState<number | null>(null);
  const [showRules, setShowRules] = useState(false);

  const audio = useRef<MancalaAudio | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const names = useMemo(() => (mode === "cpu" ? { 0: "You", 1: "Pip" } : { 0: "Player 1", 1: "Player 2" }) as Record<Player, string>, [mode]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      audio.current?.dispose();
    };
  }, []);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  };

  const runMove = useCallback(
    (pit: number, p: Player) => {
      const res = playMove(board, pit, p);
      const snd = audio.current;
      setBusy(true);
      setFlashStore(null);
      res.steps.forEach((s, i) => {
        later(() => {
          setBoard(s.board);
          setLastAt(s.at);
          if (s.kind === "drop") snd?.drop(i);
          if (s.kind === "capture") snd?.capture();
        }, i * 270);
      });
      later(() => {
        setBoard(res.board);
        setBusy(false);
        setTurn(res.next);
        if (res.over) {
          setOver(true);
          const w = winner(res.board);
          const mineWon = w === 0;
          if (mode === "cpu") {
            setRecord((r) => ({ wins: r.wins + (w === 0 ? 1 : 0), losses: r.losses + (w === 1 ? 1 : 0), ties: r.ties + (w === "tie" ? 1 : 0) }));
            if (w === 0) snd?.win();
            else if (w === 1) snd?.lose();
          } else if (w !== "tie") snd?.win();
          setMessage(w === "tie" ? "It's a tie!" : `${names[w]} ${w === 0 && mode === "cpu" ? "win" : "wins"}! ${board.length ? `${res.board[6]} to ${res.board[13]}` : ""}`);
          void mineWon;
        } else if (res.extraTurn) {
          snd?.extraTurn();
          setFlashStore(p === 0 ? 6 : 13);
          setMessage(`${names[p]} ${p === 0 && mode === "cpu" ? "go" : "goes"} again!`);
        } else if (res.captured > 0) {
          setMessage(`${names[p]} ${p === 0 && mode === "cpu" ? "capture" : "captures"} ${res.captured}!`);
          setFlashStore(p === 0 ? 6 : 13);
        } else {
          setMessage(mode === "cpu" ? (res.next === 0 ? "Your move!" : "Pip is thinking...") : `${names[res.next]}'s move`);
        }
      }, res.steps.length * 270 + 120);
    },
    [board, mode, names],
  );

  // The computer's turn.
  useEffect(() => {
    if (!started || mode !== "cpu" || turn !== 1 || busy || over) return;
    const t = setTimeout(() => {
      const m = chooseMove(board, 1, level);
      if (m >= 0) runMove(m, 1);
    }, 800);
    return () => clearTimeout(t);
  }, [started, mode, turn, busy, over, board, level, runMove]);

  function begin(m: Mode) {
    if (!audio.current) audio.current = new MancalaAudio();
    const off = typeof window !== "undefined" && window.localStorage.getItem(MUTE_KEY) === "1";
    setMusicOn(!off);
    audio.current.setMusic(!off);
    audio.current.start();
    audio.current.click();
    setMode(m);
    newGame(m);
    setStarted(true);
  }

  function newGame(m: Mode = mode) {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setBoard(newBoard());
    setTurn(0);
    setBusy(false);
    setOver(false);
    setLastAt(null);
    setFlashStore(null);
    setMessage(m === "cpu" ? "Your move!" : "Player 1's move");
  }

  function toggleMusic() {
    const next = !musicOn;
    setMusicOn(next);
    audio.current?.setMusic(next);
    try {
      window.localStorage.setItem(MUTE_KEY, next ? "0" : "1");
    } catch {
      // private mode - the choice just isn't remembered
    }
  }

  function toggleSfx() {
    const next = !sfxOn;
    setSfxOn(next);
    audio.current?.setSfx(next);
  }

  const canClick = (i: number): boolean => {
    if (busy || over || board[i] === 0) return false;
    if (turn === 0) return i >= 0 && i <= 5;
    return mode === "two" && i >= 7 && i <= 12;
  };

  const flakes = useMemo(() => Array.from({ length: 26 }, (_, k) => ({ left: (k * 37) % 100, delay: (k * 0.7) % 9, dur: 8 + ((k * 13) % 7), size: 3 + (k % 4) })), []);
  const movesLeft = legalMoves(board, turn).length;

  return (
    <div className="relative mx-auto max-w-4xl overflow-hidden rounded-2xl border-2 border-sky-300 p-4 text-slate-900 shadow-lg" style={{ background: "linear-gradient(#bfe6ff, #eaf7ff 55%, #fff)" }}>
      <style>{`
        @keyframes mc-fall { 0% { transform: translateY(-20px); opacity: 0; } 10% { opacity: .9; } 100% { transform: translateY(560px); opacity: 0; } }
        @keyframes mc-bounce { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-5px); } }
        @keyframes mc-flash { 0%,100% { box-shadow: inset 0 6px 14px #0006, inset 0 -3px 8px #fff7; } 50% { box-shadow: 0 0 0 4px #fde047, 0 0 22px #fde047, inset 0 6px 14px #0006; } }
        .mc-flake { position: absolute; top: 0; border-radius: 9999px; background: #fff; animation: mc-fall linear infinite; pointer-events: none; }
        .mc-bounce { animation: mc-bounce 1.1s ease-in-out infinite; }
        .mc-flash { animation: mc-flash .8s ease-in-out 3; }
        @media (prefers-reduced-motion: reduce) { .mc-flake, .mc-bounce, .mc-flash { animation: none; } }
      `}</style>
      {flakes.map((f, k) => (
        <span key={k} className="mc-flake" style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s` }} />
      ))}

      <div className="relative">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-extrabold text-sky-900">Mancala</h1>
          {started && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <button type="button" onClick={toggleMusic} className="rounded-full border border-sky-400 bg-white/80 px-3 py-1 font-semibold text-sky-900 hover:bg-white">
                {musicOn ? "🎵 Music on" : "🔇 Music off"}
              </button>
              <button type="button" onClick={toggleSfx} className="rounded-full border border-sky-400 bg-white/80 px-3 py-1 font-semibold text-sky-900 hover:bg-white">
                {sfxOn ? "🔊 Sounds on" : "🔈 Sounds off"}
              </button>
              <button type="button" onClick={() => newGame()} className="rounded-full bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-700">
                New game
              </button>
              <button type="button" onClick={() => setStarted(false)} className="rounded-full border border-sky-400 bg-white/80 px-3 py-1 font-semibold text-sky-900 hover:bg-white">
                Menu
              </button>
            </div>
          )}
        </div>

        {!started ? (
          <div className="mx-auto mt-6 max-w-md space-y-4 rounded-2xl bg-white/80 p-6 text-center shadow">
            <div className="flex justify-center gap-4">
              <Penguin body="#1e3a8a" mood="happy" size={80} />
              <Penguin body="#7c2d12" mood="happy" size={80} />
            </div>
            <p className="text-lg font-bold text-sky-900">Collect the most stones in your store!</p>
            <div className="flex items-center justify-center gap-2 text-sm">
              <span className="font-semibold">Computer level:</span>
              {(["easy", "medium", "hard"] as Level[]).map((l) => (
                <button key={l} type="button" onClick={() => setLevel(l)} className={`rounded-full border px-3 py-1 font-semibold capitalize ${level === l ? "border-sky-600 bg-sky-600 text-white" : "border-sky-400 bg-white text-sky-900"}`}>
                  {l}
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <button type="button" onClick={() => begin("cpu")} className="rounded-xl bg-emerald-500 px-4 py-3 text-lg font-extrabold text-white shadow hover:bg-emerald-600">
                ▶ Play Pip (the computer)
              </button>
              <button type="button" onClick={() => begin("two")} className="rounded-xl bg-sky-500 px-4 py-3 text-lg font-extrabold text-white shadow hover:bg-sky-600">
                👥 Two players, one screen
              </button>
            </div>
            <p className="text-xs text-sky-900/60">Music starts when you press play - there&apos;s a switch to turn it off.</p>
          </div>
        ) : (
          <>
            <div className="mt-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Penguin body="#7c2d12" mood={over ? (winner(board) === 1 ? "happy" : "sad") : turn === 1 ? "think" : "happy"} size={46} />
                <div>
                  <p className="text-sm font-bold">{names[1]}</p>
                  {mode === "cpu" && <p className="text-[11px] capitalize text-sky-900/60">{level} computer</p>}
                </div>
              </div>
              <p className={`rounded-full px-4 py-1 text-center text-sm font-extrabold ${over ? "bg-amber-300 text-amber-950" : turn === 0 ? "bg-emerald-200 text-emerald-900" : "bg-orange-200 text-orange-900"}`} aria-live="polite">
                {message}
              </p>
              <div className="text-right text-[11px] text-sky-900/70">
                {mode === "cpu" && (
                  <p>
                    Record: {record.wins}W - {record.losses}L{record.ties ? ` - ${record.ties}T` : ""}
                  </p>
                )}
              </div>
            </div>

            {/* the board */}
            <div className="mt-2 rounded-[2.5rem] border-4 border-sky-400 p-3 shadow-xl" style={{ background: "linear-gradient(#dff3ff, #b5defa)" }}>
              <div className="grid items-stretch gap-2" style={{ gridTemplateColumns: "minmax(3.4rem, 1fr) repeat(6, minmax(0, 1.5fr)) minmax(3.4rem, 1fr)", gridTemplateRows: "1fr 1fr" }}>
                <Store count={board[13]} label={names[1]} mine={false} flash={flashStore === 13} />
                {/* top row: the second player's pits, 12 down to 7 (right to left) */}
                {[12, 11, 10, 9, 8, 7].map((i) => (
                  <Pit key={i} index={i} count={board[i]} playable={canClick(i)} last={lastAt === i} onClick={() => runMove(i, 1)} top />
                ))}
                <Store count={board[6]} label={names[0]} mine flash={flashStore === 6} />
                {/* bottom row: the first player's pits, 0 to 5 */}
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Pit key={i} index={i} count={board[i]} playable={canClick(i)} last={lastAt === i} onClick={() => runMove(i, 0)} />
                ))}
              </div>
            </div>

            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Penguin body="#1e3a8a" mood={over ? (winner(board) === 0 ? "happy" : "sad") : "happy"} size={46} />
                <p className="text-sm font-bold">{names[0]}</p>
              </div>
              <button type="button" onClick={() => setShowRules((s) => !s)} className="text-xs font-semibold text-sky-800 underline">
                {showRules ? "Hide rules" : "How to play"}
              </button>
            </div>
            {showRules && (
              <ul className="mt-2 list-disc space-y-1 rounded-xl bg-white/80 p-3 pl-6 text-xs text-slate-700">
                <li>Pick one of the pits on your side (bottom row). Its stones are dropped one by one going around the board, counter-clockwise, skipping your opponent&apos;s store.</li>
                <li>If your last stone lands in your own store, you go again.</li>
                <li>If your last stone lands in an empty pit on your side and the pit across has stones, you capture them (and your stone) into your store.</li>
                <li>When one side runs out of stones, the other player keeps everything left on their side. Most stones in the store wins.</li>
              </ul>
            )}
            {!over && !busy && movesLeft === 0 && <p className="mt-2 text-center text-xs text-slate-500">No moves.</p>}
          </>
        )}
      </div>
    </div>
  );
}

function Pit({ index, count, playable, last, onClick, top }: { index: number; count: number; playable: boolean; last: boolean; onClick: () => void; top?: boolean }) {
  return (
    <button
      type="button"
      disabled={!playable}
      onClick={onClick}
      aria-label={`Pit with ${count} stone${count === 1 ? "" : "s"}${playable ? ", play it" : ""}`}
      className={`relative aspect-square w-full rounded-full transition ${playable ? "cursor-pointer hover:scale-[1.06] hover:ring-4 hover:ring-emerald-300" : "cursor-default"} ${last ? "ring-4 ring-yellow-300" : ""}`}
      style={{ background: "radial-gradient(circle at 50% 35%, #8fcbec, #5fa9d3)", boxShadow: "inset 0 7px 12px #0007, inset 0 -3px 6px #fff6" }}
    >
      <Stones count={count} seed={index} />
      <span className={`absolute ${top ? "-top-1" : "-bottom-1"} left-1/2 -translate-x-1/2 rounded-full bg-white/90 px-1.5 text-[11px] font-extrabold text-sky-950 shadow`}>{count}</span>
    </button>
  );
}
