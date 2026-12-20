/**
 * Photoreal HD walkthrough of the Type A sample flat.
 *
 * Every view is one of the 19 full-resolution photographs (walk/real), shown as it is: no projection onto geometry,
 * so nothing smears. You walk by stepping between the photo spots:
 *  - glowing floor rings mark the spots you can see from here; tap one (or click near it, or press W / ↑) to walk there
 *  - ‹ › (or A / D, ← / →) turn to the next photo taken from about the same place
 *  - S / ↓ steps back, the floor plan and room chips jump anywhere
 * A step is a zoom into the target point while the next photo settles in, which reads as walking forward.
 */
import { IS_MOBILE } from './World';
import { t, tx, typ } from '../ui/i18n';
import { icon } from '../ui/icons';
import { ver, verOf } from '../ver';

type Spot = { key: string; room: string; label: string; pos: [number, number, number]; target: [number, number, number]; hfov: number };
type Room = { id: string; name: string; rect: [number, number, number, number] };
type Wall = [number, number, number, number, string];

export type PhotoWalkHooks = {
  onExit: () => void;
  on3D?: () => void;
  enquireHref: () => string;
  roomName: (name: string) => string;
  viewName: (label: string) => string;
};

const BASE = './walk';
const ASPECT = 16 / 9;
const ZOOM = 1.08;                      // a little overscan so the view can be panned
const CHIPS = ['living', 'kitchen', 'pass', 'bed2', 'bed1', 'roadbalcony'];

export class PhotoWalk {
  active = false;
  hooks?: PhotoWalkHooks;
  private spots: Spot[] = [];
  private rooms: Room[] = [];
  private walls: Wall[] = [];
  private furn: Wall[] = [];
  private ui?: HTMLElement;
  private stage!: HTMLElement;
  private layers: HTMLElement[] = [];
  private front = 0;
  private cur = -1;
  private busy = false;
  private pan = { x: 0, y: 0 };
  private drag?: { x: number; y: number; px: number; py: number; moved: boolean };
  private cache = new Map<string, Promise<string>>();
  private mini!: HTMLCanvasElement;
  private loaded?: Promise<void>;
  private offKeys?: () => void;

  private load() {
    if (this.loaded) return this.loaded;
    const v = `?v=${verOf('walk/x')}`;
    const j = (u: string) => fetch(u + v).then((r) => { if (!r.ok) throw new Error(`${u} ${r.status}`); return r.json(); });
    this.loaded = Promise.all([j(`${BASE}/real/index.json`), j(`${BASE}/rooms.json`), j(`${BASE}/colliders.json`)]).then(([ri, rj, cj]) => {
      this.spots = ri.spots;
      this.rooms = rj.rooms;
      this.walls = (cj as Wall[]).filter((c) => c[4][0] === 'w');
      this.furn = (cj as Wall[]).filter((c) => c[4][0] !== 'w' && c[4][0] !== 'd');
    });
    this.loaded.catch(() => (this.loaded = undefined));
    return this.loaded;
  }

  constructor() {
    addEventListener('resize', () => { if (this.active && this.cur >= 0) { this.layout(); this.placeSpots(this.layers[this.front], this.cur); } });
  }

  private src(s: Spot) { return ver(`${BASE}/real/${s.key}${IS_MOBILE ? '_p' : ''}.webp`); }
  private fetchImg(s: Spot) {
    const u = this.src(s);
    let p = this.cache.get(u);
    if (!p) {
      p = new Promise<string>((res, rej) => { const im = new Image(); im.decoding = 'async'; im.onload = () => res(u); im.onerror = rej; im.src = u; });
      p.catch(() => this.cache.delete(u));
      this.cache.set(u, p);
    }
    return p;
  }

  /** fetch the room list and the first photographs in a quiet moment, so the walk-in opens at once when tapped */
  async warm() {
    try { await this.load(); } catch { return; }
    for (const k of ['living', 'balcony']) { const s = this.spots.find((x) => x.key === k); if (s) await this.fetchImg(s).catch(() => undefined); }
  }

  async open(at: 'door' | 'balcony' = 'door') {
    this.build();
    this.active = true;
    this.ui!.classList.add('on');
    document.body.classList.add('pw-open');
    this.ui!.classList.add('loading');
    try { await this.load(); } catch {
      this.ui!.querySelector('.pw-load b')!.textContent = t('wLoadFail');
      return;
    }
    if (!this.active) return;
    this.fillChips();
    const start = Math.max(0, this.spots.findIndex((s) => s.key === (at === 'balcony' ? 'balcony' : 'living')));
    await this.fetchImg(this.spots[start]).catch(() => undefined);
    this.ui!.classList.remove('loading');
    this.show(start, 'fade');
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.ui?.classList.remove('on');
    document.body.classList.remove('pw-open');
    this.cur = -1;
  }

  // ------------------------------------------------------------------ UI
  private build() {
    this.ui?.remove(); this.offKeys?.();      // rebuilt on every visit so it always speaks the chosen language
    this.cur = -1; this.front = 0; this.busy = false; this.pan = { x: 0, y: 0 };
    const H = this.hooks!;
    const ui = document.createElement('div');
    ui.className = 'pw';
    ui.innerHTML = `
      <div class="pw-stage"><div class="pw-layer"><img alt=""><div class="pw-spots"></div></div><div class="pw-layer"><img alt=""><div class="pw-spots"></div></div></div>
      <div class="pw-top">
        <div class="pw-title"><b></b><span></span></div>
        <div class="pw-acts">
          ${H.on3D ? `<button class="pw-btn" data-a="3d">${icon('cube')}<span>${tx('Free walk in 3D', '3Dમાં ચાલો', '3D में चलें')}</span></button>` : ''}
          <a class="pw-btn pw-enq" target="_blank" rel="noopener" aria-label="${t('enquire')}">${icon('wa')}<span>${t('enquire')}</span></a>
          <button class="pw-btn pw-x" data-a="x" aria-label="${t('close')}">${icon('x')}</button>
        </div>
      </div>
      <button class="pw-turn l" data-a="l" aria-label="${tx('Turn left', 'ડાબે ફરો', 'बाएँ मुड़ें')}">${icon('back')}</button>
      <button class="pw-turn r" data-a="r" aria-label="${tx('Turn right', 'જમણે ફરો', 'दाएँ मुड़ें')}">${icon('go')}</button>
      <div class="pw-bottom">
        <div class="pw-hint">${IS_MOBILE ? tx('Tap a ring on the floor to walk there', 'ચાલવા માટે ફ્લોર પરના ગોળ પર ટેપ કરો', 'चलने के लिए फ़र्श के गोले पर टैप करें') : tx('Click a ring on the floor to walk there, drag to look around', 'ચાલવા ફ્લોર પરના ગોળ પર ક્લિક કરો, આસપાસ જોવા ખેંચો', 'चलने के लिए फ़र्श के गोले पर क्लिक करें, आस-पास देखने के लिए ड्रैग करें')}</div>
        <div class="pw-chips"></div>
        <small class="pw-note">${tx('Photoreal visualisation, finishes indicative', 'ફોટોરિયલ ચિત્ર, ફિનિશ સૂચક છે', 'फ़ोटोरियल चित्र, फ़िनिश सांकेतिक है')}</small>
      </div>
      <canvas class="pw-mini" width="360" height="224" aria-label="${t('floorPlan')}"></canvas>
      <div class="pw-load"><div><b>${t('walkLoading')}</b><i></i><small>${t('sampleFlat')}, ${typ('A')}</small></div></div>`;
    document.body.appendChild(ui);
    this.ui = ui;
    this.stage = ui.querySelector('.pw-stage')!;
    this.layers = [...ui.querySelectorAll<HTMLElement>('.pw-layer')];
    this.mini = ui.querySelector('.pw-mini')!;
    (ui.querySelector('.pw-enq') as HTMLAnchorElement).href = H.enquireHref();
    ui.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
      if (a === 'x') H.onExit();
      else if (a === '3d') H.on3D?.();
      else if (a === 'l') this.turn(1);
      else if (a === 'r') this.turn(-1);
    });
    this.mini.addEventListener('click', (e) => this.miniClick(e));
    // look around: drag (touch and mouse) or a gentle follow of the mouse
    this.stage.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.pw-spot')) return;
      this.drag = { x: e.clientX, y: e.clientY, px: this.pan.x, py: this.pan.y, moved: false };
      this.stage.setPointerCapture(e.pointerId);
    });
    this.stage.addEventListener('pointermove', (e) => {
      if (this.drag) {
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        if (Math.hypot(dx, dy) > (e.pointerType === 'mouse' ? 6 : 13)) this.drag.moved = true;
        this.setPan(this.drag.px + dx, this.drag.py + dy);
      }
    });
    const up = (e: PointerEvent) => {
      const d = this.drag; this.drag = undefined;
      if (d && !d.moved && e.type === 'pointerup') this.clickAt(e.clientX, e.clientY);
    };
    this.stage.addEventListener('pointerup', up);
    this.stage.addEventListener('pointercancel', up);
    const key = (e: KeyboardEvent) => {
      if (!this.active || (e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
      const k = e.key.toLowerCase();
      if (k === 'w' || k === 'arrowup') this.forward();
      else if (k === 's' || k === 'arrowdown') this.back();
      else if (k === 'a' || k === 'arrowleft') this.turn(1);
      else if (k === 'd' || k === 'arrowright') this.turn(-1);
      else if (k === 'escape') H.onExit();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', key);
    this.offKeys = () => removeEventListener('keydown', key);
  }

  private fillChips() {
    const el = this.ui!.querySelector('.pw-chips')!;
    el.innerHTML = CHIPS.filter((id) => this.spots.some((s) => s.room === id))
      .map((id) => `<button class="pw-chip" data-room="${id}">${this.name(id)}</button>`).join('');
    el.querySelectorAll<HTMLElement>('[data-room]').forEach((b) => (b.onclick = () => {
      const i = this.spots.findIndex((s) => s.room === b.dataset.room);
      if (i >= 0 && i !== this.cur) this.show(i, 'fade');
    }));
  }

  private name(id: string) { return this.hooks!.roomName(id === 'roadbalcony' ? 'Balcony' : this.rooms.find((r) => r.id === id)?.name ?? id); }

  // ------------------------------------------------------------------ geometry
  /** camera basis for a photo (Blender: x right/east, y north, z up) */
  private basis(s: Spot) {
    const p = s.pos, t = s.target;
    let f = [t[0] - p[0], t[1] - p[1], t[2] - p[2]];
    const fl = Math.hypot(f[0], f[1], f[2]); f = f.map((x) => x / fl);
    let r = [f[1], -f[0], 0];
    const rl = Math.hypot(r[0], r[1]) || 1; r = r.map((x) => x / rl);
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const th = Math.tan((s.hfov * Math.PI) / 360);
    return { f, r, u, th, tv: th / ASPECT };
  }
  /** a world point → normalised photo coords (0..1, 0..1) and depth, or null if behind */
  private project(s: Spot, q: [number, number, number]) {
    const b = this.basis(s);
    const d = [q[0] - s.pos[0], q[1] - s.pos[1], q[2] - s.pos[2]];
    const z = d[0] * b.f[0] + d[1] * b.f[1] + d[2] * b.f[2];
    if (z < 0.3) return null;
    const x = (d[0] * b.r[0] + d[1] * b.r[1] + d[2] * b.r[2]) / (z * b.th);
    const y = (d[0] * b.u[0] + d[1] * b.u[1] + d[2] * b.u[2]) / (z * b.tv);
    return { u: (x + 1) / 2, v: (1 - y) / 2, z, x, y };
  }
  private yaw(s: Spot) { return Math.atan2(s.target[1] - s.pos[1], s.target[0] - s.pos[0]); }
  private dist(a: Spot, b: Spot) { return Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]); }
  /** where the floor segment a→b enters a box, as a 0..1 fraction, or null */
  private enter(x0: number, y0: number, x1: number, y1: number, [ax, bx, ay, by]: Wall, e = 0.04) {
    let t0 = 0, t1 = 1;
    for (const [o, d, lo, hi] of [[x0, x1 - x0, ax + e, bx - e], [y0, y1 - y0, ay + e, by - e]]) {
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
      let ta = (lo - o) / d, tb = (hi - o) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) return null;
    }
    return [t0, t1] as const;
  }
  /** no wall between two floor points */
  private clear(a: Spot, b: Spot) {
    return !this.walls.some((w) => this.enter(a.pos[0], a.pos[1], b.pos[0], b.pos[1], w) !== null);
  }
  /** the eye-to-floor line of sight to b's floor ring passes over furniture low enough to hide it (beds, sofas, tables…) */
  private hidden(a: Spot, b: Spot) {
    const h = a.pos[2];
    return this.furn.some((f) => {
      const t = this.enter(a.pos[0], a.pos[1], b.pos[0], b.pos[1], f, 0);
      return t !== null && t[1] < 0.98 && h * (1 - t[1]) < 0.7;   // still below furniture height where the sight line leaves it
    });
  }
  /** spots you can walk to from i that are in view, with where their floor point sits in the photo */
  private visible(i: number) {
    const s = this.spots[i];
    const out: { j: number; u: number; v: number; z: number; x: number }[] = [];
    this.spots.forEach((o, j) => {
      if (j === i) return;
      const d = this.dist(s, o);
      if (d < 0.7 || d > 7.5) return;
      const p = this.project(s, [o.pos[0], o.pos[1], 0.02]);
      if (!p || Math.abs(p.x) > 0.9 || p.v < 0.45 || p.v > 0.98) return;
      if (!this.clear(s, o) || this.hidden(s, o) || this.furn.some(([ax, bx, ay, by]) => o.pos[0] > ax && o.pos[0] < bx && o.pos[1] > ay && o.pos[1] < by)) return;
      // two spots in almost the same direction: keep the nearer one
      const dup = out.findIndex((q) => Math.abs(q.u - p.u) < 0.06 && Math.abs(q.v - p.v) < 0.08);
      if (dup >= 0) { if (out[dup].z > p.z) out[dup] = { j, ...p }; return; }
      out.push({ j, u: p.u, v: p.v, z: p.z, x: p.x });
    });
    return out;
  }

  // ------------------------------------------------------------------ layout
  private size() {
    const W = innerWidth, H = innerHeight;
    const s = Math.max(W / ASPECT, H) * ZOOM;
    return { W, H, dw: s * ASPECT, dh: s };
  }
  private layout() {
    const { W, H, dw, dh } = this.size();
    for (const l of this.layers) { l.style.width = `${dw}px`; l.style.height = `${dh}px`; l.style.left = `${(W - dw) / 2}px`; l.style.top = `${(H - dh) / 2}px`; }
    this.setPan(this.pan.x, this.pan.y);
  }
  private setPan(x: number, y: number) {
    const { W, H, dw, dh } = this.size();
    const mx = Math.max(0, (dw - W) / 2), my = Math.max(0, (dh - H) / 2);
    this.pan = { x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) };
    this.stage.style.transform = `translate(${this.pan.x}px, ${this.pan.y}px)`;
  }

  private placeSpots(layer: HTMLElement, i: number) {
    const box = layer.querySelector('.pw-spots') as HTMLElement;
    const { dw } = this.size();
    const here = this.spots[i];
    box.innerHTML = this.visible(i).map((p) => {
      const o = this.spots[p.j];
      const w = Math.max(46, Math.min(150, (dw * 0.075) / p.z * 2.2));
      const other = o.room !== here.room;
      const name = other ? this.name(o.room) : '';
      return `<button class="pw-spot" data-j="${p.j}" style="left:${p.u * 100}%;top:${p.v * 100}%;--w:${w}px" aria-label="${this.name(o.room)}">
        <i></i>${name ? `<span>${name}</span>` : ''}</button>`;
    }).join('');
    box.querySelectorAll<HTMLElement>('.pw-spot').forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const r = b.getBoundingClientRect();
      this.walkTo(+b.dataset.j!, r.left + r.width / 2, r.top + r.height / 2);
    }));
  }

  // ------------------------------------------------------------------ moving
  private async show(i: number, how: 'fade' | 'walk' | 'left' | 'right' | 'back', ox = innerWidth / 2, oy = innerHeight * 0.62) {
    if (this.busy || !this.active || !this.spots[i]) return;
    this.busy = true;
    const s = this.spots[i];
    try { await this.fetchImg(s); } catch { this.busy = false; return; }
    const prev = this.layers[this.front], next = this.layers[1 - this.front];
    const img = next.querySelector('img') as HTMLImageElement;
    img.src = this.src(s);
    try { await img.decode(); } catch { /* shown anyway */ }
    // upright phones see only a slice of the photo: start with the nearest floor ring inside it, so there is always somewhere to walk
    const { W, dw } = this.size(), half = W / dw / 2, m = 70 / dw;
    const ring = this.visible(i).sort((a, b) => Math.abs(a.u - 0.5) - Math.abs(b.u - 0.5))[0];
    const off = ring ? Math.sign(ring.u - 0.5) * Math.max(0, Math.abs(ring.u - 0.5) - half + m) : 0;
    const toX = Math.abs(off) < 0.22 ? -off * dw : 0;
    // the first look on an upright phone: begin on the sofa, then drift across the room to where one can walk
    const look = how === 'fade' && s.key === 'living' && half < 0.3 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.pan = { x: look ? 0.09 * dw : toX, y: 0 };
    this.layout();
    if (look) {
      const a = this.pan.x, t0 = performance.now() + 1500;
      const go = (t: number) => { if (!this.active || this.drag || this.cur !== i) return; const k = Math.min(1, Math.max(0, (t - t0) / 3200)); if (k > 0) this.setPan(a + (toX - a) * (k * k * (3 - 2 * k)), 0); if (k < 1) requestAnimationFrame(go); };
      setTimeout(() => requestAnimationFrame(go), 1400);
    }
    this.placeSpots(next, i);
    next.classList.add('front'); prev.classList.remove('front');
    const sr = this.stage.getBoundingClientRect();
    const po = `${ox - sr.left - prev.offsetLeft}px ${oy - sr.top - prev.offsetTop}px`;
    const T = how === 'fade' ? 520 : 760;
    const ease = 'cubic-bezier(.45,.05,.25,1)';
    const outK: Keyframe[] = how === 'walk' ? [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.7)', opacity: 0 }]
      : how === 'back' ? [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.82)', opacity: 0 }]
      : how === 'left' ? [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(18%)', opacity: 0 }]
      : how === 'right' ? [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(-18%)', opacity: 0 }]
      : [{ opacity: 1 }, { opacity: 0 }];
    const inK: Keyframe[] = how === 'walk' ? [{ transform: 'scale(.86)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]
      : how === 'back' ? [{ transform: 'scale(1.18)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]
      : how === 'left' ? [{ transform: 'translateX(-18%)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }]
      : how === 'right' ? [{ transform: 'translateX(18%)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }]
      : [{ opacity: 0 }, { opacity: 1 }];
    if (this.cur >= 0) {
      prev.style.transformOrigin = po;
      prev.animate(outK, { duration: T, easing: ease, fill: 'both' });
    }
    next.style.transformOrigin = '50% 55%';
    const a = next.animate(inK, { duration: T, delay: this.cur >= 0 && how === 'walk' ? 160 : 0, easing: ease, fill: 'both' });
    this.front = 1 - this.front;
    this.cur = i;
    this.caption();
    this.drawMini();
    this.ui!.classList.remove('hint-off');
    await a.finished.catch(() => undefined);
    prev.getAnimations().forEach((x) => x.cancel());
    next.getAnimations().forEach((x) => x.cancel());
    this.busy = false;
    // warm up what's reachable from here
    for (const p of this.visible(i)) this.fetchImg(this.spots[p.j]).catch(() => undefined);
    const t = this.turnTarget(1), r = this.turnTarget(-1);
    if (t >= 0) this.fetchImg(this.spots[t]).catch(() => undefined);
    if (r >= 0) this.fetchImg(this.spots[r]).catch(() => undefined);
    this.ui!.querySelector('.pw-turn.l')!.toggleAttribute('hidden', t < 0);
    this.ui!.querySelector('.pw-turn.r')!.toggleAttribute('hidden', r < 0);
  }

  private walkTo(j: number, x: number, y: number) { this.show(j, 'walk', x, y); }

  private clickAt(x: number, y: number) {
    const spots = [...this.layers[this.front].querySelectorAll<HTMLElement>('.pw-spot')];
    let best: HTMLElement | null = null, bd = IS_MOBILE ? 90 : 220;
    for (const b of spots) {
      const r = b.getBoundingClientRect();
      const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
      if (d < bd) { bd = d; best = b; }
    }
    if (best) { const r = best.getBoundingClientRect(); this.walkTo(+best.dataset.j!, r.left + r.width / 2, r.top + r.height / 2); }
  }

  private forward() {
    if (this.cur < 0) return;
    const v = this.visible(this.cur);
    if (!v.length) return;
    v.sort((a, b) => Math.abs(a.x) + a.z * 0.08 - (Math.abs(b.x) + b.z * 0.08));
    const el = this.layers[this.front].querySelector<HTMLElement>(`.pw-spot[data-j="${v[0].j}"]`);
    const r = el?.getBoundingClientRect();
    this.walkTo(v[0].j, r ? r.left + r.width / 2 : innerWidth / 2, r ? r.top + r.height / 2 : innerHeight * 0.62);
  }

  private back() {
    if (this.cur < 0) return;
    const s = this.spots[this.cur], b = this.basis(s);
    let best = -1, bd = 1e9;
    this.spots.forEach((o, j) => {
      if (j === this.cur) return;
      const dx = o.pos[0] - s.pos[0], dy = o.pos[1] - s.pos[1], d = Math.hypot(dx, dy);
      if (d < 0.7 || d > 6 || dx * b.f[0] + dy * b.f[1] > -0.3 || !this.clear(s, o)) return;
      const yd = Math.abs(Math.atan2(Math.sin(this.yaw(o) - this.yaw(s)), Math.cos(this.yaw(o) - this.yaw(s))));
      const score = d + yd * 1.5;
      if (score < bd) { bd = score; best = j; }
    });
    if (best >= 0) this.show(best, 'back');
  }

  /** the photo taken from about here that looks further left (dir 1) or right (-1) */
  private turnTarget(dir: 1 | -1) {
    if (this.cur < 0) return -1;
    const s = this.spots[this.cur], y0 = this.yaw(s);
    for (const reach of [1.9, 3.2]) {
      let best = -1, bd = 1e9;
      this.spots.forEach((o, j) => {
        if (j === this.cur || this.dist(s, o) > reach || !this.clear(s, o)) return;
        let d = Math.atan2(Math.sin(this.yaw(o) - y0), Math.cos(this.yaw(o) - y0)) * dir;
        if (d < 0.35) d += 2 * Math.PI;               // wrap round; ignore near-identical headings
        const score = d + this.dist(s, o) * 0.4;
        if (score < bd) { bd = score; best = j; }
      });
      if (best >= 0) return best;
    }
    return -1;
  }
  private turn(dir: 1 | -1) {
    const j = this.turnTarget(dir);
    if (j >= 0) this.show(j, dir === 1 ? 'left' : 'right');
  }

  private caption() {
    const s = this.spots[this.cur];
    const room = this.rooms.find((r) => r.id === s.room);
    this.ui!.querySelector('.pw-title b')!.textContent = this.name(s.room);
    this.ui!.querySelector('.pw-title span')!.textContent = [s.label.includes('·') ? this.hooks!.viewName(s.label.split('·')[1].trim()) : '', room && 'dim' in room ? (room as Room & { dim: string }).dim : ''].filter(Boolean).join(', ');
    const on = this.ui!.querySelector<HTMLElement>(`.pw-chip[data-room="${s.room}"]`);
    const row = on?.parentElement;
    if (on && row) row.scrollTo({ left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' });
    this.ui!.querySelectorAll<HTMLElement>('.pw-chip').forEach((c) => c.classList.toggle('on', c.dataset.room === s.room));
  }

  // ------------------------------------------------------------------ floor plan
  private miniTf() {
    const xs = this.rooms.flatMap((r) => [r.rect[0], r.rect[1]]), ys = this.rooms.flatMap((r) => [r.rect[2], r.rect[3]]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const c = this.mini, pad = 8;
    const k = Math.min((c.width - pad * 2) / (x1 - x0), (c.height - pad * 2) / (y1 - y0));
    const ox = (c.width - (x1 - x0) * k) / 2, oy = (c.height - (y1 - y0) * k) / 2;
    return { to: (x: number, y: number) => [ox + (x - x0) * k, oy + (y1 - y) * k] as const, from: (px: number, py: number) => [x0 + (px - ox) / k, y1 - (py - oy) / k] as const, k };
  }
  private drawMini() {
    const c = this.mini, g = c.getContext('2d')!;
    const { to, k } = this.miniTf();
    const s = this.spots[this.cur];
    g.clearRect(0, 0, c.width, c.height);
    for (const r of this.rooms) {
      const [a, b] = to(r.rect[0], r.rect[3]), [e, f] = to(r.rect[1], r.rect[2]);
      g.fillStyle = r.id === s?.room ? 'rgba(120,190,235,.6)' : 'rgba(255,255,255,.12)';
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
      g.fillRect(a, b, e - a, f - b); g.strokeRect(a + .5, b + .5, e - a - 1, f - b - 1);
    }
    for (const o of this.spots) {
      const [x, y] = to(o.pos[0], o.pos[1]);
      g.fillStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.arc(x, y, 3.6, 0, 7); g.fill();
    }
    if (s) {
      const [x, y] = to(s.pos[0], s.pos[1]), yw = this.yaw(s), half = (s.hfov * Math.PI) / 360, L = 1.6 * k;
      g.fillStyle = 'rgba(190,224,247,.42)';
      g.beginPath(); g.moveTo(x, y);
      g.lineTo(x + Math.cos(yw + half) * L, y - Math.sin(yw + half) * L);
      g.lineTo(x + Math.cos(yw - half) * L, y - Math.sin(yw - half) * L);
      g.closePath(); g.fill();
      g.fillStyle = '#0b86c9'; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
    }
  }
  private miniClick(e: MouseEvent) {
    const r = this.mini.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * this.mini.width, py = ((e.clientY - r.top) / r.height) * this.mini.height;
    const [x, y] = this.miniTf().from(px, py);
    let best = -1, bd = 1e9;
    this.spots.forEach((o, j) => { const d = Math.hypot(o.pos[0] - x, o.pos[1] - y); if (d < bd) { bd = d; best = j; } });
    if (best >= 0 && best !== this.cur) this.show(best, 'fade');
  }

  dispose() { this.offKeys?.(); this.ui?.remove(); this.ui = undefined; }
}
