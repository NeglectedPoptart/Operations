// Music and sound effects for the Mancala game, made live in the browser (Web Audio) - an original little tune, no
// audio files. Browsers only allow sound after a click, so start() is called from a button press.

const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function freq(note: string): number {
  const m = /^([A-G])(#?)(\d)$/.exec(note);
  if (!m) return 440;
  const midi = 12 * (Number(m[3]) + 1) + SEMI[m[1]] + (m[2] ? 1 : 0);
  return 440 * 2 ** ((midi - 69) / 12);
}

const BPM = 104;
const STEP_SECONDS = 60 / BPM / 2; // one eighth note

// Four chords, each lasting one bar of eight steps; the tune runs through them twice (the second time a little busier).
const CHORDS = [
  { root: "C3", fifth: "G3", arp: ["C4", "E4", "G4"] },
  { root: "A2", fifth: "E3", arp: ["A3", "C4", "E4"] },
  { root: "F2", fifth: "C3", arp: ["F3", "A3", "C4"] },
  { root: "G2", fifth: "D3", arp: ["G3", "B3", "D4"] },
];

const _ = null;
const MELODY: (string | null)[][] = [
  ["E5", _, "G5", "E5", "D5", _, "C5", _],
  ["C5", _, "E5", "C5", "A4", _, "C5", "E5"],
  ["A4", _, "C5", "A4", "F4", _, "A4", "C5"],
  ["D5", _, "G5", "D5", "B4", _, "D5", _],
  ["G5", "E5", "G5", "A5", "G5", _, "E5", _],
  ["A5", "E5", "C5", "E5", "A5", _, "G5", "E5"],
  ["F5", "A5", "C6", "A5", "F5", _, "C5", "A4"],
  ["D5", "G5", "B5", "G5", "D5", _, "G5", _],
];

export class MancalaAudio {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private step = 0;
  private musicOn = true;
  private sfxOn = true;

  private ensure(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicOn ? 0.5 : 0;
      this.musicGain.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxOn ? 0.7 : 0;
      this.sfxGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  // Starts the background tune (does nothing if it's already playing).
  start(): void {
    const ctx = this.ensure();
    if (!ctx || this.timer) return;
    this.nextTime = ctx.currentTime + 0.15;
    this.step = 0;
    this.timer = setInterval(() => this.schedule(), 100);
    this.schedule();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  dispose(): void {
    this.stop();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.musicGain = null;
    this.sfxGain = null;
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (this.musicGain && this.ctx) this.musicGain.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.05);
  }

  setSfx(on: boolean): void {
    this.sfxOn = on;
    if (this.sfxGain && this.ctx) this.sfxGain.gain.setTargetAtTime(on ? 0.7 : 0, this.ctx.currentTime, 0.05);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    while (this.nextTime < ctx.currentTime + 0.35) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += STEP_SECONDS;
      this.step = (this.step + 1) % 64;
    }
  }

  private tone(out: GainNode | null, f: number, t: number, dur: number, type: OscillatorType, peak: number): void {
    const ctx = this.ctx;
    if (!ctx || !out) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  private playStep(step: number, t: number): void {
    const bar = Math.floor(step / 8) % 8;
    const i = step % 8;
    const chord = CHORDS[bar % 4];
    const note = MELODY[bar][i];
    if (note) this.tone(this.musicGain, freq(note), t, 0.34, "triangle", 0.13);
    // A soft broken chord under the tune, busier in the second half.
    if (i % 2 === 0 || bar >= 4) this.tone(this.musicGain, freq(chord.arp[(i >> 1) % 3]), t, 0.28, "sine", 0.045);
    if (i === 0) this.tone(this.musicGain, freq(chord.root), t, 0.95, "sine", 0.11);
    if (i === 4) this.tone(this.musicGain, freq(chord.fifth), t, 0.5, "sine", 0.07);
  }

  // ---- sound effects ----

  private blip(f: number, dur = 0.12, type: OscillatorType = "sine", peak = 0.2, delay = 0): void {
    const ctx = this.ensure();
    if (!ctx) return;
    this.tone(this.sfxGain, f, ctx.currentTime + delay, dur, type, peak);
  }

  // A stone dropping into a pit; later stones in the same move sound a little higher.
  drop(n: number): void {
    this.blip(330 + Math.min(n, 12) * 28, 0.1, "triangle", 0.22);
  }
  capture(): void {
    this.blip(523, 0.14, "triangle", 0.25);
    this.blip(784, 0.2, "triangle", 0.25, 0.1);
    this.blip(1047, 0.28, "sine", 0.2, 0.2);
  }
  extraTurn(): void {
    this.blip(659, 0.12, "triangle", 0.22);
    this.blip(988, 0.22, "triangle", 0.22, 0.09);
  }
  win(): void {
    ["C5", "E5", "G5", "C6", "G5", "C6"].forEach((n, k) => this.blip(freq(n), 0.3, "triangle", 0.24, k * 0.14));
  }
  lose(): void {
    ["E5", "D5", "C5", "A4"].forEach((n, k) => this.blip(freq(n), 0.34, "sine", 0.22, k * 0.2));
  }
  click(): void {
    this.blip(440, 0.06, "square", 0.08);
  }
}
