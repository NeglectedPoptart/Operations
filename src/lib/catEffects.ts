// The oo-ee-aa cat (Supreme Tab > Scare): the effects you can switch on, and the limits for how long it stays.
export const CAT_EFFECTS = [
  { key: "fadeIn", label: "Fade in" },
  { key: "fadeOut", label: "Fade out" },
  { key: "zoom", label: "Zoom in" },
  { key: "spin", label: "Spin" },
  { key: "bounce", label: "Bounce" },
  { key: "shake", label: "Shake" },
  { key: "rainbow", label: "Rainbow colors" },
  { key: "flash", label: "White flash" },
] as const;

export type CatEffect = (typeof CAT_EFFECTS)[number]["key"];
export const CAT_EFFECT_KEYS: string[] = CAT_EFFECTS.map((e) => e.key);

export const CAT_MIN_SECONDS = 2;
export const CAT_MAX_SECONDS = 30;
export const CAT_DEFAULT_SECONDS = 6;
export const CAT_DEFAULT_EFFECTS: CatEffect[] = ["fadeIn", "fadeOut", "spin"];

export interface CatConfig {
  durationMs: number;
  effects: CatEffect[];
}
