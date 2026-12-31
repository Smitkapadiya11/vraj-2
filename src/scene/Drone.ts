import * as THREE from 'three';
import type { World } from './World';
import { IS_MOBILE } from './World';
import { SITE } from '../data/project';

/** Fly the project yourself: three temperaments, true altitude, speed and heading, and a camera button. */
export type DroneMode = 'cine' | 'sport' | 'free';
const FEEL: Record<DroneMode, { v: number; acc: number; turn: number; bank: number }> = {
  cine: { v: 13, acc: 1.3, turn: 2.4, bank: 0.10 }, sport: { v: 38, acc: 2.6, turn: 5, bank: 0.30 }, free: { v: 60, acc: 4.2, turn: 8, bank: 0.55 },
};
const TOP = SITE.groundH + SITE.floors * SITE.floorH + 4;

export class Drone {
  active = false; mode: DroneMode = 'sport';
  private vel = new THREE.Vector3(); private yaw = 0; private pitch = -0.1; private yawT = 0; private pitchT = -0.1; private roll = 0;
  private keys = new Set<string>(); private off: (() => void)[] = [];
  /** thumb-sticks: left = move, right = height and turn */
  sticks = { mx: 0, my: 0, h: 0, r: 0 };
  onHud?: (alt: number, spd: number, hdg: number) => void;
  onExit?: () => void;
  private hudT = 0;

  constructor(private world: World) { world.onTick((dt) => { if (this.active) this.tick(Math.min(dt, 0.05)); }); }

  start() {
    if (this.active) return; const w = this.world, c = w.camera;
    this.active = true; w.stopFlight(); w.controls.enabled = false;
    const e = new THREE.Euler().setFromQuaternion(c.quaternion, 'YXZ'); this.yaw = this.yawT = e.y; this.pitch = this.pitchT = THREE.MathUtils.clamp(e.x, -0.6, 0.4); this.roll = 0; this.vel.set(0, 0, 0);
    const on = (t: EventTarget, k: string, f: (e: never) => void, o?: AddEventListenerOptions) => { t.addEventListener(k, f as EventListener, o); this.off.push(() => t.removeEventListener(k, f as EventListener, o)); };
    on(window, 'keydown', (e: KeyboardEvent) => { if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return; const k = e.key.toLowerCase(); if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault(); this.keys.add(k); });
    on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase())); on(window, 'blur', () => this.keys.clear());
    let g: { id: number; x: number; y: number } | null = null;
    on(w.canvas, 'pointerdown', (e: PointerEvent) => { g = { id: e.pointerId, x: e.clientX, y: e.clientY }; w.canvas.setPointerCapture?.(e.pointerId); });
    on(w.canvas, 'pointermove', (e: PointerEvent) => { if (!g || g.id !== e.pointerId) return; const s = IS_MOBILE ? 0.0042 : 0.0026; this.yawT += (e.clientX - g.x) * s; this.pitchT = THREE.MathUtils.clamp(this.pitchT + (e.clientY - g.y) * s, -1.45, 0.9); g.x = e.clientX; g.y = e.clientY; });
    for (const k of ['pointerup', 'pointercancel']) on(w.canvas, k, (e: PointerEvent) => { if (g?.id === e.pointerId) g = null; });
    on(w.canvas, 'wheel', (e: WheelEvent) => { this.vel.y -= e.deltaY * 0.02; }, { passive: true });
  }
  stop() {
    if (!this.active) return; this.active = false; this.off.splice(0).forEach((f) => f()); this.keys.clear(); Object.assign(this.sticks, { mx: 0, my: 0, h: 0, r: 0 });
    const c = this.world.camera, f = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion); this.world.controls.target.copy(c.position).addScaledVector(f, 60); this.world.controls.target.y = Math.max(4, this.world.controls.target.y); c.up.set(0, 1, 0); this.world.controls.enabled = true;
  }
  private tick(dt: number) {
    const k = this.keys, s = this.sticks, F = FEEL[this.mode], c = this.world.camera, has = (...a: string[]) => a.some((x) => k.has(x)) ? 1 : 0;
    const fwd = has('w', 'arrowup') - has('s', 'arrowdown') - s.my, side = has('d') - has('a') + s.mx, lift = has('e', ' ') - has('q', 'c') + s.h, turn = has('arrowleft') - has('arrowright') - s.r, boost = has('shift') ? 1.8 : 1;
    this.yawT += turn * 1.5 * dt;
    const dir = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)), right = new THREE.Vector3(-dir.z, 0, dir.x);
    if (this.mode !== 'cine') dir.y = Math.sin(this.pitch) * 0.85;
    const want = dir.multiplyScalar(fwd).addScaledVector(right, side * 0.8); want.y += lift * 0.7; if (want.lengthSq() > 1) want.normalize(); want.multiplyScalar(F.v * boost);
    this.vel.lerp(want, 1 - Math.exp(-F.acc * dt));
    const p = c.position.clone().addScaledVector(this.vel, dt);
    p.y = THREE.MathUtils.clamp(p.y, 1.7, 420); const R = Math.hypot(p.x, p.z); if (R > 900) { p.x *= 900 / R; p.z *= 900 / R; }
    if (p.y < TOP) for (const b of SITE.blocks) {      // never through the walls
      const [x0, x1, n0, n1] = b.rect, m = 1.9, a = x0 - m, d = x1 + m, z0 = -n1 - m, z1 = -n0 + m;
      if (p.x > a && p.x < d && p.z > z0 && p.z < z1) { const o = [p.x - a, d - p.x, p.z - z0, z1 - p.z], i = o.indexOf(Math.min(...o)); if (c.position.y >= TOP - 0.2) { p.y = TOP; this.vel.y = 0; } else if (i === 0) p.x = a; else if (i === 1) p.x = d; else if (i === 2) p.z = z0; else p.z = z1; this.vel.multiplyScalar(0.9); }
    }
    c.position.copy(p);
    const q = 1 - Math.exp(-F.turn * dt), was = this.yaw; this.yaw += (this.yawT - this.yaw) * q; this.pitch += (this.pitchT - this.pitch) * q;
    const lean = THREE.MathUtils.clamp(-side * 0.7 - (was - this.yaw) / Math.max(dt, 0.001) * -0.25, -1, 1) * F.bank; this.roll += (lean - this.roll) * (1 - Math.exp(-3 * dt));
    c.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ'); this.world.touch(600);
    this.hudT += dt; if (this.hudT > 0.1) { this.hudT = 0; const h = (-THREE.MathUtils.radToDeg(this.yaw) % 360 + 360) % 360; this.onHud?.(p.y, this.vel.length(), h); }
  }
}
