import type { ReactNode } from "react";

// What the Home page shows while the dashboard is being rebuilt: a little office with a crew remodeling it. Nothing on
// it is clickable. (Turn it off with HOME_UNDER_CONSTRUCTION in src/app/page.tsx.)

const SKIN = ["#f1c27d", "#c68642", "#8d5524"];

// One crew member, drawn standing with their feet at (0,0). The arms come in as children, drawn from the shoulder (0,-72).
function Worker({ x, y, skin, hat, vest = "#f97316", pants = "#334155", className, children }: { x: number; y: number; skin: string; hat: string; vest?: string; pants?: string; className?: string; children?: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={className}>
        <ellipse cx="0" cy="2" rx="22" ry="5" fill="#000" opacity="0.15" />
        <rect x="-10" y="-38" width="8" height="38" rx="2" fill={pants} />
        <rect x="2" y="-38" width="8" height="38" rx="2" fill={pants} />
        <rect x="-12" y="-4" width="11" height="5" rx="2" fill="#1f2937" />
        <rect x="1" y="-4" width="11" height="5" rx="2" fill="#1f2937" />
        <rect x="-14" y="-80" width="28" height="46" rx="6" fill={vest} />
        <rect x="-14" y="-62" width="28" height="4" fill="#fef9c3" />
        <rect x="-14" y="-52" width="28" height="4" fill="#fef9c3" />
        <circle cx="0" cy="-93" r="12" fill={skin} />
        <circle cx="-4" cy="-94" r="1.4" fill="#1f2937" />
        <circle cx="4" cy="-94" r="1.4" fill="#1f2937" />
        <path d="M -4 -88 Q 0 -85 4 -88" fill="none" stroke="#7c2d12" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M -14 -99 Q 0 -122 14 -99 Z" fill={hat} />
        <rect x="-17" y="-100" width="34" height="4" rx="2" fill={hat} />
        {children}
      </g>
    </g>
  );
}

export default function HomeUnderConstruction() {
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <style>{`
        @keyframes hc-roll { 0%,100% { transform: translateY(8px); } 50% { transform: translateY(-34px); } }
        @keyframes hc-hammer { 0%,100% { transform: rotate(-55deg); } 45% { transform: rotate(18deg); } 55% { transform: rotate(18deg); } }
        @keyframes hc-walk { 0%,8% { transform: translateX(0); } 46%,54% { transform: translateX(150px); } 92%,100% { transform: translateX(0); } }
        @keyframes hc-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
        @keyframes hc-swing { 0%,100% { transform: rotate(-2.5deg); } 50% { transform: rotate(2.5deg); } }
        @keyframes hc-dust { 0% { transform: translateY(0); opacity: 0; } 20% { opacity: .55; } 100% { transform: translateY(-70px); opacity: 0; } }
        @keyframes hc-spark { 0%,40% { opacity: 0; } 50% { opacity: 1; } 70%,100% { opacity: 0; } }
        .hc-roll { animation: hc-roll 1.8s ease-in-out infinite; }
        .hc-hammer { animation: hc-hammer .75s ease-in infinite; transform-origin: 0 -72px; }
        .hc-walk { animation: hc-walk 9s ease-in-out infinite; }
        .hc-bob { animation: hc-bob 1.1s ease-in-out infinite; }
        .hc-swing { animation: hc-swing 3.4s ease-in-out infinite; transform-origin: 450px 0; }
        .hc-dust { animation: hc-dust 3.2s ease-out infinite; }
        .hc-spark { animation: hc-spark .75s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .hc-roll, .hc-hammer, .hc-walk, .hc-bob, .hc-swing, .hc-dust, .hc-spark { animation: none; } }
      `}</style>

      <div className="overflow-hidden rounded-2xl border-2 border-amber-400/70 shadow-lg" role="img" aria-label="An office being remodeled by a crew of workers">
        <svg viewBox="0 0 900 500" className="block w-full select-none" style={{ background: "#efe6d2" }}>
          <defs>
            <pattern id="hc-stripe" width="28" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="14" height="28" fill="#111827" />
              <rect x="14" width="14" height="28" fill="#facc15" />
            </pattern>
            <linearGradient id="hc-sky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#7dd3fc" />
              <stop offset="1" stopColor="#e0f2fe" />
            </linearGradient>
          </defs>

          {/* back wall: fresh paint on the left, bare drywall on the right */}
          <rect x="0" y="0" width="900" height="340" fill="#d8d4ca" />
          <g stroke="#c4bfb3" strokeWidth="2">
            <line x1="300" y1="0" x2="300" y2="340" />
            <line x1="560" y1="0" x2="560" y2="340" />
            <line x1="740" y1="0" x2="740" y2="340" />
          </g>
          <g fill="#e7e3da">
            <circle cx="620" cy="260" r="14" />
            <circle cx="690" cy="300" r="10" />
            <circle cx="830" cy="250" r="12" />
            <circle cx="420" cy="90" r="11" />
          </g>
          <path d="M 0 0 H 255 Q 232 40 252 90 Q 270 140 246 190 Q 228 250 250 340 H 0 Z" fill="#7cc4b0" />
          <path d="M 0 0 H 255 Q 232 40 252 90 Q 270 140 246 190 Q 228 250 250 340 H 0 Z" fill="#fff" opacity="0.06" />

          {/* window with plastic sheeting */}
          <rect x="640" y="60" width="190" height="160" fill="url(#hc-sky)" stroke="#f8fafc" strokeWidth="8" />
          <path d="M 640 190 L 700 150 L 735 175 L 790 120 L 830 150 V 220 H 640 Z" fill="#94a3b8" opacity="0.5" />
          <rect x="640" y="60" width="190" height="160" fill="#fff" opacity="0.35" />
          <path d="M 650 70 L 720 210 M 740 66 L 700 214 M 800 70 L 760 212" stroke="#fff" strokeWidth="2" opacity="0.7" />
          <rect x="626" y="132" width="218" height="9" fill="#d6b86a" opacity="0.9" />

          {/* floor */}
          <rect x="0" y="340" width="900" height="160" fill="#c89f68" />
          <rect x="0" y="334" width="900" height="8" fill="#f5efe2" />
          <g stroke="#b3884f" strokeWidth="2">
            {[372, 410, 450, 492].map((yy) => (
              <line key={yy} x1="0" y1={yy} x2="900" y2={yy} />
            ))}
            {[120, 330, 560, 780].map((xx) => (
              <line key={xx} x1={xx} y1="340" x2={xx - 40} y2="372" />
            ))}
          </g>
          {/* drop cloth on the floor */}
          <path d="M 20 392 L 290 392 L 330 446 L -10 446 Z" fill="#f1f5f9" opacity="0.9" />
          <path d="M 70 400 L 100 440 M 160 398 L 175 442 M 235 400 L 262 440" stroke="#cbd5e1" strokeWidth="2" />

          {/* hanging sign */}
          <g className="hc-swing">
            <line x1="365" y1="0" x2="385" y2="64" stroke="#475569" strokeWidth="3" />
            <line x1="535" y1="0" x2="515" y2="64" stroke="#475569" strokeWidth="3" />
            <rect x="330" y="62" width="240" height="96" rx="8" fill="#facc15" stroke="#111827" strokeWidth="4" />
            <rect x="340" y="70" width="220" height="80" rx="4" fill="none" stroke="url(#hc-stripe)" strokeWidth="6" />
            <text x="450" y="112" textAnchor="middle" fontSize="38" fontWeight="900" fill="#111827" letterSpacing="4">
              HOME
            </text>
            <text x="450" y="136" textAnchor="middle" fontSize="13" fontWeight="800" fill="#111827" letterSpacing="1">
              UNDER CONSTRUCTION
            </text>
          </g>

          {/* bare light bulbs on wires */}
          {[110, 770].map((bx) => (
            <g key={bx}>
              <line x1={bx} y1="0" x2={bx} y2="38" stroke="#334155" strokeWidth="2" />
              <circle cx={bx} cy="46" r="9" fill="#fde68a" />
              <circle cx={bx} cy="46" r="22" fill="#fde68a" opacity="0.25" />
            </g>
          ))}

          {/* ladder + painter */}
          <g>
            <line x1="112" y1="300" x2="104" y2="450" stroke="#92400e" strokeWidth="7" strokeLinecap="round" />
            <line x1="214" y1="300" x2="226" y2="450" stroke="#92400e" strokeWidth="7" strokeLinecap="round" />
            <g stroke="#b45309" strokeWidth="5">
              {[330, 365, 400, 435].map((ry) => (
                <line key={ry} x1={110 - (ry - 300) * 0.05} y1={ry} x2={216 + (ry - 300) * 0.07} y2={ry} />
              ))}
            </g>
            <rect x="200" y="310" width="34" height="22" rx="3" fill="#f97316" />
            <rect x="204" y="316" width="26" height="6" fill="#7cc4b0" />
          </g>
          <Worker x={165} y={330} skin={SKIN[1]} hat="#facc15">
            <g className="hc-roll">
              <line x1="-4" y1="-72" x2="-30" y2="-112" stroke={SKIN[1]} strokeWidth="7" strokeLinecap="round" />
              <line x1="-30" y1="-112" x2="-44" y2="-132" stroke="#64748b" strokeWidth="3" />
              <rect x="-62" y="-148" width="40" height="15" rx="6" fill="#7cc4b0" stroke="#4aa28c" strokeWidth="2" />
            </g>
            <line x1="6" y1="-72" x2="18" y2="-48" stroke={SKIN[1]} strokeWidth="7" strokeLinecap="round" />
          </Worker>

          {/* sawhorses, plank and the carpenter */}
          <g stroke="#92400e" strokeWidth="6" strokeLinecap="round">
            <line x1="412" y1="402" x2="398" y2="448" />
            <line x1="412" y1="402" x2="428" y2="448" />
            <line x1="540" y1="402" x2="526" y2="448" />
            <line x1="540" y1="402" x2="556" y2="448" />
          </g>
          <rect x="392" y="392" width="170" height="11" rx="2" fill="#e5c07b" stroke="#b08a45" strokeWidth="2" />
          <Worker x={478} y={452} skin={SKIN[0]} hat="#f97316" vest="#facc15" pants="#1e3a8a">
            <line x1="-8" y1="-72" x2="-14" y2="-48" stroke={SKIN[0]} strokeWidth="7" strokeLinecap="round" />
            <g className="hc-hammer">
              <line x1="6" y1="-72" x2="34" y2="-62" stroke={SKIN[0]} strokeWidth="7" strokeLinecap="round" />
              <line x1="34" y1="-62" x2="34" y2="-90" stroke="#92400e" strokeWidth="4" strokeLinecap="round" />
              <rect x="26" y="-96" width="20" height="9" rx="2" fill="#475569" />
            </g>
          </Worker>
          <g className="hc-spark" fill="#fde047">
            <circle cx="492" cy="388" r="3" />
            <circle cx="500" cy="381" r="2" />
            <circle cx="484" cy="383" r="2" />
          </g>

          {/* foreman with the blueprints */}
          <Worker x={768} y={448} skin={SKIN[2]} hat="#f8fafc" vest="#fb923c" className="hc-bob">
            <line x1="-6" y1="-72" x2="-24" y2="-52" stroke={SKIN[2]} strokeWidth="7" strokeLinecap="round" />
            <rect x="-48" y="-72" width="34" height="26" rx="2" fill="#bfdbfe" stroke="#60a5fa" strokeWidth="2" />
            <path d="M -42 -66 H -22 M -42 -60 H -30 M -42 -54 H -24" stroke="#2563eb" strokeWidth="1.6" />
            <line x1="8" y1="-72" x2="30" y2="-86" stroke={SKIN[2]} strokeWidth="7" strokeLinecap="round" />
          </Worker>

          {/* a worker carrying a long board back and forth */}
          <g className="hc-walk">
            <Worker x={250} y={482} skin={SKIN[1]} hat="#22c55e" vest="#f97316" pants="#44403c">
              <rect x="-62" y="-92" width="130" height="9" rx="2" fill="#e5c07b" stroke="#b08a45" strokeWidth="2" />
              <line x1="0" y1="-72" x2="0" y2="-86" stroke={SKIN[1]} strokeWidth="7" strokeLinecap="round" />
            </Worker>
          </g>

          {/* paint cans, cones, boxes, toolbox */}
          <g>
            <rect x="262" y="414" width="30" height="34" rx="3" fill="#e5e7eb" stroke="#9ca3af" strokeWidth="2" />
            <rect x="262" y="414" width="30" height="9" fill="#7cc4b0" />
            <rect x="296" y="426" width="26" height="22" rx="3" fill="#e5e7eb" stroke="#9ca3af" strokeWidth="2" />
            <rect x="296" y="426" width="26" height="7" fill="#f87171" />
            <rect x="590" y="424" width="64" height="30" rx="3" fill="#dc2626" />
            <rect x="618" y="418" width="8" height="8" fill="#7f1d1d" />
            <rect x="592" y="436" width="60" height="4" fill="#fecaca" opacity="0.7" />
            <g>
              <rect x="842" y="360" width="50" height="46" fill="#d6a867" stroke="#a87b3c" strokeWidth="2" />
              <rect x="850" y="318" width="44" height="42" fill="#e2b979" stroke="#a87b3c" strokeWidth="2" />
              <path d="M 842 376 H 892 M 866 360 V 406" stroke="#a87b3c" strokeWidth="2" />
            </g>
          </g>
          {[
            { cx: 60, cy: 476 },
            { cx: 640, cy: 478 },
            { cx: 850, cy: 470 },
          ].map((c) => (
            <g key={c.cx} transform={`translate(${c.cx} ${c.cy})`}>
              <rect x="-18" y="-4" width="36" height="6" rx="1" fill="#1f2937" />
              <path d="M -13 -4 L -5 -44 H 5 L 13 -4 Z" fill="#f97316" />
              <path d="M -10 -20 H 10 L 8 -28 H -8 Z" fill="#fff" />
            </g>
          ))}

          {/* a covered desk, the old furniture waiting its turn */}
          <g transform="translate(-60 0)">
            <path d="M 640 372 Q 700 330 766 372 L 772 420 H 636 Z" fill="#f1f5f9" stroke="#cbd5e1" strokeWidth="2" opacity="0.95" />
            <path d="M 668 388 L 664 418 M 712 380 L 714 418 M 744 390 L 750 418" stroke="#cbd5e1" strokeWidth="2" />
          </g>

          {/* dust drifting up */}
          <g fill="#fff" opacity="0.6">
            {[
              [420, 380, 0],
              [470, 372, 0.8],
              [520, 380, 1.6],
              [190, 250, 0.4],
              [150, 262, 1.9],
              [300, 400, 2.4],
              [560, 395, 1.1],
            ].map(([dx, dy, delay]) => (
              <circle key={`${dx}-${dy}`} cx={dx} cy={dy} r="3" className="hc-dust" style={{ animationDelay: `${delay}s` }} />
            ))}
          </g>

          {/* caution tape along the bottom */}
          <rect x="0" y="488" width="900" height="12" fill="url(#hc-stripe)" />
        </svg>
      </div>

      <div className="text-center">
        <h1 className="text-2xl font-bold">Home is getting a remodel</h1>
        <p className="mt-1 text-sm text-black/60 dark:text-white/60">
          The Home dashboard is closed while the crew rebuilds it. Everything else in HOPS works as usual - use the menu on the left.
        </p>
      </div>
    </div>
  );
}
