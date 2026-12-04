import { interpolateTurbo } from 'd3-scale-chromatic';

/** Cold (blue) → hot (red) for an interest score 0..1. */
export const heatCss = (v: number) => interpolateTurbo(0.1 + 0.85 * Math.max(0, Math.min(1, v)));
export function heatHex(v: number) {
  const c = heatCss(v);
  const m = c.match(/\d+/g);
  if (!m) return 0x3366ff;
  return (+m[0] << 16) | (+m[1] << 8) | +m[2];
}
