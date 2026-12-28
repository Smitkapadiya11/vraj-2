/**
 * How much the device can carry. Chosen once at start from what the browser tells us, and lowered for good on this device
 * if the graphics card ever drops the page, so a visitor never meets the same crash twice.
 *   2  laptop or desktop with its own graphics card
 *   1  phones, tablets and laptops with built-in graphics
 *   0  small or old devices, or any device that has already run out of memory once
 */
export type Tier = 0 | 1 | 2;
const KEY = 'vp-tier', ALIVE = 'vp-alive', LOST = 'vp-lost';
const get = (s: 'localStorage' | 'sessionStorage', k: string) => { try { return window[s].getItem(k); } catch { return null; } };
const set = (s: 'localStorage' | 'sessionStorage', k: string, v: string | null) => { try { if (v === null) window[s].removeItem(k); else window[s].setItem(k, v); } catch { /* private mode */ } };

export const TOUCH = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 700;

function gpu() {
  try {
    const g = document.createElement('canvas').getContext('webgl'); if (!g) return '';
    const e = g.getExtension('WEBGL_debug_renderer_info'), n = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER));
    g.getExtension('WEBGL_lose_context')?.loseContext();
    return n;
  } catch { return ''; }
}
function guess(): Tier {
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8, n = gpu();
  if (TOUCH) return mem <= 3 || /Mali-(T|G3|G5[12])|Adreno \(TM\) [3-5]\d\d|Adreno \(TM\) 6[01]\d|PowerVR/i.test(n) ? 0 : 1;
  if (mem <= 4) return 0;
  return /Intel|UHD|Iris|Radeon\(TM\) (Graphics|Vega)|Vega \d|Microsoft Basic|Apple M1\b/i.test(n) && !/NVIDIA|GeForce|RTX|GTX|Arc\(TM\) [AB]\d/i.test(n) ? 1 : 2;
}
const q = new URLSearchParams(location.search).get('tier');
// a step down is remembered for three days, then the device gets a fresh chance
const [was, when] = (get('localStorage', KEY) ?? '').split(':');
const saved = was && Date.now() - +when < 2.6e8 ? was : null;
const keep = (t: number) => set('localStorage', KEY, `${t}:${Date.now()}`);
// the page vanished last time without saying goodbye: the browser killed the tab
const crashed = get('sessionStorage', ALIVE) === '1';
let tier: Tier = q !== null ? (Math.max(0, Math.min(2, +q)) as Tier) : guess();
if (q === null && saved !== null) tier = Math.min(tier, +saved) as Tier;
if (q === null && crashed && tier > 0) { tier = (tier - 1) as Tier; keep(tier); }
export const TIER: Tier = tier;

set('sessionStorage', ALIVE, '1');
addEventListener('pagehide', () => set('sessionStorage', ALIVE, null));
addEventListener('pageshow', () => set('sessionStorage', ALIVE, '1'));
// phones may drop a background tab without warning; that is not a crash
document.addEventListener('visibilitychange', () => set('sessionStorage', ALIVE, document.hidden ? null : '1'));

/** the graphics card dropped us: note it, and come back one step lighter. Returns false when there is nothing lighter left to try. */
export function stepDown() {
  const n = +(get('sessionStorage', LOST) ?? 0) + 1;
  set('sessionStorage', LOST, String(n));
  if (TIER > 0) keep(TIER - 1);
  set('sessionStorage', ALIVE, null);
  return n <= 3;
}
/** this visit began because of stepDown(): go straight back to where the visitor was, without the opening film */
export const RECOVERED = crashed || +(get('sessionStorage', LOST) ?? 0) > 0;
/** a few quiet minutes: forget the earlier trouble of this visit */
setTimeout(() => set('sessionStorage', LOST, null), 180000);

/** numbers the rest of the app reads */
export const Q = {
  /** most pixels the 3D picture may have */
  pixels: [0.95e6, TOUCH ? 1.35e6 : 2.1e6, 4.2e6][TIER],
  dpr: [1.4, 1.75, 2][TIER],
  shadow: [1024, 2048, 4096][TIER],
  msaa: [0, 4, 4][TIER],
  /** side of the surface textures */
  tex: [256, 512, 1024][TIER],
  relief: TIER > 0,                       // normal and roughness maps
  near: ['near_2k', 'near_2k', 'near_4k'][TIER],
  far: [1024, TOUCH ? 1024 : 2048, 2048][TIER],
  region: ['region_2k', 'region_2k', 'region_4k'][TIER],
  flora: TIER,
  bloom: TIER > 0,
  contact: TIER === 2,                    // soft shade where surfaces meet
  aniso: [2, 4, 8][TIER],
};
