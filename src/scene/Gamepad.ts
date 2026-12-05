/**
 * Game-controller input (Xbox / PlayStation / generic "standard" mapping) for the walk-in.
 *
 * Polled once per frame. Sticks get a radial dead-zone, a smooth response curve (fine control near the centre,
 * full speed at the edge) and a little low-pass filtering so the camera never jitters. Buttons report "pressed this
 * frame" edges so a tap does one thing, with key-repeat on the D-pad.
 *
 *   Left stick  walk (analog speed)          Right stick  look (accelerates the longer you hold it)
 *   RT / L3     run (analog)                 LT           slow walk (precise)
 *   A / ✕       photo view of this spot      B / ○        back (photo → 3D, 3D → exit)
 *   X / □       balcony                      Y / △        room list
 *   LB / RB     previous / next room         D-pad        ← → previous/next photo (photo view) or 45° turns, ↑ ↓ step
 *   Menu        exit                         View         back to the entrance
 */
export const Btn = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, View: 8, Menu: 9, L3: 10, R3: 11, Up: 12, Down: 13, Left: 14, Right: 15 } as const;
export type Btn = (typeof Btn)[keyof typeof Btn];

const DEAD = 0.14;
const REPEAT_DELAY = 0.42, REPEAT_RATE = 0.16;

function shape(x: number, y: number, curve: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m < DEAD) return [0, 0];
  const n = Math.min(1, (m - DEAD) / (1 - DEAD));
  const k = Math.pow(n, curve) / m;
  return [x * k, y * k];
}

export class GamepadInput {
  connected = false;
  name = '';
  /** shaped, filtered stick values in -1..1 (y down = +1, as the hardware reports) */
  move = { x: 0, y: 0 };
  look = { x: 0, y: 0 };
  run = 0;      // 0..1
  slow = 0;     // 0..1
  /** seconds the look stick has been held, for turn acceleration */
  lookHeld = 0;
  private prev: boolean[] = [];
  private now: boolean[] = [];
  private held: number[] = [];
  private fired: boolean[] = [];
  private index = -1;
  private pad: Gamepad | null = null;
  onConnect?: (name: string) => void;
  onDisconnect?: () => void;

  constructor() {
    if (typeof window === 'undefined' || !('getGamepads' in navigator)) return;
    window.addEventListener('gamepadconnected', (e) => {
      const g = (e as GamepadEvent).gamepad;
      if (this.index < 0) { this.index = g.index; this.connected = true; this.name = g.id; this.rumble(0.35, 0.15, 120); this.onConnect?.(g.id); }
    });
    window.addEventListener('gamepaddisconnected', (e) => {
      if ((e as GamepadEvent).gamepad.index !== this.index) return;
      this.index = -1; this.connected = false; this.pad = null; this.reset(); this.onDisconnect?.();
    });
  }

  private reset() {
    this.move.x = this.move.y = this.look.x = this.look.y = this.run = this.slow = this.lookHeld = 0;
    this.prev = []; this.now = []; this.held = []; this.fired = [];
  }

  /** read the controller; call once per frame before querying */
  poll(dt: number) {
    if (!('getGamepads' in navigator)) return false;
    const pads = navigator.getGamepads();
    let g = this.index >= 0 ? pads[this.index] : null;
    if (!g) {                                            // some browsers only expose pads after a button press
      g = Array.from(pads).find((p) => p && p.connected && p.mapping === 'standard') ?? Array.from(pads).find((p) => p && p.connected) ?? null;
      if (g) { this.index = g.index; if (!this.connected) { this.connected = true; this.name = g.id; this.onConnect?.(g.id); } }
    }
    this.pad = g;
    if (!g) return false;
    const ax = (i: number) => (Number.isFinite(g!.axes[i]) ? g!.axes[i] : 0);
    const [mx, my] = shape(ax(0), ax(1), 1.6);
    const [lx, ly] = shape(ax(2), ax(3), 2.2);
    const f = 1 - Math.exp(-30 * dt), fl = 1 - Math.exp(-24 * dt);
    this.move.x += (mx - this.move.x) * f; this.move.y += (my - this.move.y) * f;
    this.look.x += (lx - this.look.x) * fl; this.look.y += (ly - this.look.y) * fl;
    this.lookHeld = Math.hypot(lx, ly) > 0.02 ? this.lookHeld + dt : 0;
    const val = (i: number) => g!.buttons[i]?.value ?? 0;
    this.run = Math.max(val(Btn.RT), g.buttons[Btn.L3]?.pressed ? 1 : 0);
    this.slow = val(Btn.LT);
    this.prev = this.now;
    this.now = g.buttons.map((b) => b.pressed);
    for (let i = 0; i < this.now.length; i++) {
      this.held[i] = this.now[i] ? (this.held[i] ?? 0) + dt : 0;
      const first = this.now[i] && !this.prev[i];
      let rep = false;
      if (this.now[i] && i >= Btn.Up && i <= Btn.Right && this.held[i] > REPEAT_DELAY) {
        const before = Math.floor((this.held[i] - dt - REPEAT_DELAY) / REPEAT_RATE), after = Math.floor((this.held[i] - REPEAT_DELAY) / REPEAT_RATE);
        rep = after > before;
      }
      this.fired[i] = first || rep;
    }
    return true;
  }

  /** pressed this frame (or D-pad auto-repeat) */
  hit(b: Btn) { return !!this.fired[b]; }
  down(b: Btn) { return !!this.now[b]; }
  /** true if any stick or button is in use, so other input modes can step aside */
  busy() { return Math.hypot(this.move.x, this.move.y) > 0.05 || Math.hypot(this.look.x, this.look.y) > 0.05 || this.now.some(Boolean); }

  rumble(strong = 0.3, weak = 0.2, ms = 80) {
    const a = (this.pad as unknown as { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } } | null)?.vibrationActuator;
    a?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }
}

/** one shared instance: the 3D walk and the photo walk hand the controller back and forth */
export const gamepad = new GamepadInput();
