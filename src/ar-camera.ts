/** The project standing in the visitor's own room, seen through the phone's camera, inside this page (no other app needed).
 *   room     the phone finds the table itself and you can walk around the model (WebXR, phones with Google Play Services for AR)
 *   camera   live camera picture behind the model, steered by the phone's motion sensor: works on every phone with a camera
 *  The first is tried where the phone offers it; whenever it fails to start, the second takes over by itself. */
import * as THREE from 'three';

export interface Scene3 { r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; model: THREE.Group; sun: THREE.DirectionalLight; tick: (dt: number) => void; pause: () => void; resume: () => void }
type T = (en: string, gu: string, hi: string) => string;
interface Opts { tx: T; icons: { x: string; moon: string; shot: string }; evening: () => boolean; toggleEvening: () => void; closed: (why?: 'denied' | 'nocamera') => void }

const nav = navigator as Navigator & { xr?: XRSystem };
let roomOk = false;
void nav.xr?.isSessionSupported?.('immersive-ar').then((v) => (roomOk = v)).catch(() => undefined);
export const hasCamera = () => !!navigator.mediaDevices?.getUserMedia;

export class RoomView {
  private ui = document.createElement('div');
  private video?: HTMLVideoElement;
  private stream?: MediaStream;
  private session?: XRSession;
  private mode: 'off' | 'room' | 'camera' = 'off';
  private placed = false; private size = 1; private turn = 0.7; private turnTo = 0.7; private sizeTo = 1;
  private at = new THREE.Vector3(); private atTo = new THREE.Vector3(); private seen = false;
  private fingers = new Map<number, { x: number; y: number }>(); private start?: { d: number; a: number; size: number; turn: number; x: number; y: number; t: number; moved: boolean; many: boolean };
  private off: (() => void)[] = [];
  private ring = new THREE.Mesh(new THREE.RingGeometry(0.31, 0.318, 72).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
  private home = { p: new THREE.Vector3(), q: new THREE.Quaternion(), fov: 28 };

  constructor(private s: Scene3, private o: Opts) { this.ui.id = 'room'; document.body.appendChild(this.ui); this.ring.visible = false; s.scene.add(this.ring); }
  get active() { return this.mode !== 'off'; }

  /** call straight from a tap */
  async open() {
    if (this.active) return;
    const { cam } = this.s; this.home.p.copy(cam.position); this.home.q.copy(cam.quaternion); this.home.fov = cam.fov;
    this.placed = this.seen = false; this.size = this.sizeTo = 1; this.turn = this.turnTo = 0.7; this.fingers.clear();
    this.draw(); document.body.classList.add('room'); history.pushState({ room: 1 }, '');
    const pop = () => this.close(true); addEventListener('popstate', pop); this.off.push(() => removeEventListener('popstate', pop));
    if (roomOk && !new URLSearchParams(location.search).has('cam')) { try { await this.room(); return; } catch { /* the simpler way always works */ } }
    if (document.body.classList.contains('room')) await this.camera();
  }

  // ------------------------------------------------------------------ the phone knows where the table is
  private async room() {
    const ss = await nav.xr!.requestSession('immersive-ar', { requiredFeatures: ['hit-test'], optionalFeatures: ['dom-overlay'], domOverlay: { root: this.ui } } as XRSessionInit);
    const { r, cam } = this.s;
    this.session = ss; this.mode = 'room'; this.s.pause(); cam.clearViewOffset();
    r.xr.enabled = true; r.xr.setReferenceSpaceType('local');
    try { await r.xr.setSession(ss); } catch (e) { r.xr.enabled = false; this.session = undefined; this.mode = 'off'; await ss.end().catch(() => undefined); throw e; }
    const ended = () => { this.session = undefined; if (this.mode === 'room') this.close(); };
    ss.addEventListener('end', ended); this.off.push(() => ss.removeEventListener('end', ended));
    // without an overlay the only gesture is a tap anywhere
    if (!(ss as XRSession & { domOverlayState?: unknown }).domOverlayState) { const f = () => this.put(); ss.addEventListener('select', f); } else this.gestures();
    const viewer = await ss.requestReferenceSpace('viewer'), hits = await ss.requestHitTestSource!({ space: viewer });
    this.say('find');
    const v = new THREE.Vector3(), d = new THREE.Vector3(), t0 = performance.now(); let last = t0, tracked = 0;
    r.setAnimationLoop((t, frame?: XRFrame) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      const ref = r.xr.getReferenceSpace(); if (!frame || !ref) return;
      const pose = frame.getViewerPose(ref); if (pose) tracked++;
      // the sensor never wakes up on some phones: carry on with the plain camera instead of leaving a frozen screen
      if (!tracked && performance.now() - t0 > 6000) { void this.swap(); return; }
      if (pose && !this.placed) {
        const h = frame.getHitTestResults(hits!)[0]?.getPose(ref); const c = r.xr.getCamera();
        v.setFromMatrixPosition(c.matrixWorld);
        if (h) { this.atTo.set(h.transform.position.x, h.transform.position.y, h.transform.position.z); if (!this.seen) { this.seen = true; this.at.copy(this.atTo); this.turn = this.turnTo = Math.atan2(v.x - this.at.x, v.z - this.at.z) - 0.65; this.say('tap'); } }
        else if (!this.seen && performance.now() - t0 > 7000) { d.set(0, 0, -1).transformDirection(c.matrixWorld).setY(0).normalize(); this.atTo.copy(v).addScaledVector(d, 0.8).setY(v.y - 0.45); this.at.copy(this.atTo); this.seen = true; this.turn = this.turnTo = Math.atan2(v.x - this.at.x, v.z - this.at.z) - 0.65; this.say('tap'); }
      }
      this.settle(dt); r.render(this.s.scene, cam);
    });
  }
  private async swap() { const ss = this.session; this.session = undefined; this.mode = 'off'; this.s.r.setAnimationLoop(null); await ss?.end().catch(() => undefined); this.s.r.xr.enabled = false; await this.camera(); }

  // ------------------------------------------------------------------ live camera picture and the motion sensor
  private async camera() {
    const { r, cam } = this.s;
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }); }
    catch (e) { const n = (e as DOMException)?.name; this.close(false, n === 'NotAllowedError' || n === 'SecurityError' ? 'denied' : 'nocamera'); return; }
    if (!document.body.classList.contains('room')) { this.stream.getTracks().forEach((t) => t.stop()); return; }      // closed while the question was open
    this.mode = 'camera'; this.s.pause(); this.size = 0.3; this.sizeTo = 0.62;      // fits the width of an upright phone
    const v = this.video = document.createElement('video'); v.id = 'roomCam'; v.muted = true; v.playsInline = true; v.autoplay = true; v.srcObject = this.stream; document.body.prepend(v);
    await v.play().catch(() => undefined);
    const back = () => { if (!document.hidden) void v.play().catch(() => undefined); }; document.addEventListener('visibilitychange', back); this.off.push(() => document.removeEventListener('visibilitychange', back));
    this.gestures();
    // where the phone points
    const q = new THREE.Quaternion(), e = new THREE.Euler(), z = new THREE.Vector3(0, 0, 1), half = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2), qs = new THREE.Quaternion(), rad = THREE.MathUtils.degToRad;
    let sensor = false, yaw0: number | null = null;
    const ask = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent?.requestPermission;
    if (ask) await ask().catch(() => undefined);
    const turn = (ev: DeviceOrientationEvent) => {
      if (ev.beta === null || ev.gamma === null) return;
      const face = rad(screen.orientation?.angle ?? 0); e.set(rad(ev.beta), rad(ev.alpha ?? 0), -rad(ev.gamma), 'YXZ'); q.setFromEuler(e).multiply(half).multiply(qs.setFromAxisAngle(z, -face));
      sensor = true;
    };
    addEventListener('deviceorientation', turn); this.off.push(() => removeEventListener('deviceorientation', turn));
    const fit = () => { cam.clearViewOffset(); cam.aspect = innerWidth / innerHeight; cam.fov = innerWidth < innerHeight ? 60 : 40; cam.updateProjectionMatrix(); r.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(2.2e6 / (innerWidth * innerHeight)))); r.setSize(innerWidth, innerHeight, false); };
    fit(); addEventListener('resize', fit); this.off.push(() => removeEventListener('resize', fit));
    cam.position.set(0, 0, 0); cam.rotation.set(rad(-34), 0, 0);      // a hand held over a table, until the sensor speaks
    this.say('tap');
    let last = performance.now(), first = true;
    r.setAnimationLoop((t) => {
      if (document.hidden) return; const dt = Math.min(0.05, (t - last) / 1000); last = t;
      if (sensor) { if (first) { cam.quaternion.copy(q); first = false; } else cam.quaternion.slerp(q, 1 - Math.exp(-dt * 16)); }
      if (!this.placed) { this.aim(0, -0.1); if (!this.seen) { this.seen = true; this.at.copy(this.atTo); } const y = Math.atan2(-this.at.x, -this.at.z) - 0.65; if (yaw0 === null) { yaw0 = y; this.turn = this.turnTo = y; } else if (!this.start) this.turnTo = y + (this.turnTo - yaw0), yaw0 = y; }
      this.settle(dt); r.render(this.s.scene, cam);
    });
  }
  private ray = new THREE.Raycaster(); private v2 = new THREE.Vector2(); private dir = new THREE.Vector3();
  /** the point of the table (45 cm below the phone) that lies under this spot of the screen */
  private aim(x: number, y: number) {
    const { cam } = this.s; cam.updateMatrixWorld(); this.ray.setFromCamera(this.v2.set(x, y), cam); const d = this.dir.copy(this.ray.ray.direction);
    const h = 0.45, k = d.y < -0.12 ? h / -d.y : 99, far = Math.min(1.25, Math.max(0.35, Math.hypot(d.x, d.z) * k)), f = Math.hypot(d.x, d.z) || 1;
    this.atTo.set((d.x / f) * far, -h, (d.z / f) * far);
  }

  // ------------------------------------------------------------------ one finger turns, two fingers resize, a tap puts it down
  private gestures() {
    const el = this.ui, F = this.fingers;
    const begin = () => { const p = [...F.values()]; this.start = { d: p[1] ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0, a: p[1] ? Math.atan2(p[1].y - p[0].y, p[1].x - p[0].x) : 0, size: this.sizeTo, turn: this.turnTo, x: p[0]?.x ?? 0, y: p[0]?.y ?? 0, t: this.start && F.size > 1 ? this.start.t : performance.now(), moved: false, many: F.size > 1 || !!this.start?.many }; };
    const dn = (e: PointerEvent) => { if ((e.target as HTMLElement).closest('button')) return; F.set(e.pointerId, { x: e.clientX, y: e.clientY }); begin(); };
    const mv = (e: PointerEvent) => {
      const p = F.get(e.pointerId), s = this.start; if (!p || !s) return; p.x = e.clientX; p.y = e.clientY; const a = [...F.values()];
      if (a.length > 1) { const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); if (s.d > 10) this.sizeTo = THREE.MathUtils.clamp(s.size * d / s.d, 0.35, 8); let w = Math.atan2(a[1].y - a[0].y, a[1].x - a[0].x) - s.a; w = Math.atan2(Math.sin(w), Math.cos(w)); this.turnTo = s.turn - w; s.moved = true; }
      else { if (Math.hypot(p.x - s.x, p.y - s.y) > 12) s.moved = true; if (s.moved) this.turnTo = s.turn + (p.x - s.x) * 0.0085; }
    };
    const up = (e: PointerEvent) => { if (!F.delete(e.pointerId)) return; const s = this.start; if (F.size) { begin(); return; } this.start = undefined; if (s && !s.moved && !s.many && e.type === 'pointerup' && performance.now() - s.t < 600) this.put(e.clientX, e.clientY); };
    const no = (e: Event) => { if ((e.target as HTMLElement).closest?.('button')) e.preventDefault(); };
    el.addEventListener('pointerdown', dn); el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('beforexrselect', no);
    this.off.push(() => { el.removeEventListener('pointerdown', dn); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('beforexrselect', no); });
  }
  private put(x = innerWidth / 2, y = innerHeight / 2) {
    if (!this.seen) return;
    if (this.placed) { if (this.mode === 'room') { this.placed = false; this.say('tap'); } else this.aim((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2); return; }
    if (this.mode === 'camera') this.aim((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2);
    this.placed = true; navigator.vibrate?.(18); this.say('done');
  }
  private settle(dt: number) {
    const { model, sun } = this.s, k = 1 - Math.exp(-dt * 12);
    this.at.lerp(this.atTo, k); this.turn += (this.turnTo - this.turn) * k; this.size += (this.sizeTo - this.size) * k;
    model.visible = this.seen; model.position.copy(this.at); model.rotation.y = this.turn; model.scale.setScalar(this.size);
    this.ring.visible = this.seen && !this.placed; this.ring.position.copy(this.at); this.ring.scale.setScalar(this.size);
    const b = 0.42 * this.size, c = sun.shadow.camera; if (Math.abs(c.right - b) > 0.004) { c.left = c.bottom = -b; c.right = c.top = b; c.far = 2.6 * Math.max(1, this.size); c.updateProjectionMatrix(); }
    this.s.tick(dt);
  }

  // ------------------------------------------------------------------ what is written over the picture
  private draw() {
    const { tx, icons } = this.o;
    this.ui.innerHTML = `<div class="rm-t"><p id="rmSay">${tx('Opening the camera', 'કેમેરા ખુલી રહ્યો છે', 'कैमरा खुल रहा है')}</p><button id="rmX" aria-label="${tx('Close', 'બંધ', 'बंद')}">${icons.x}</button></div>
      <div class="rm-b"><button id="rmE">${icons.moon}<span>${this.o.evening() ? tx('Daylight', 'દિવસ', 'दिन') : tx('Evening', 'સાંજ', 'शाम')}</span></button><button id="rmS" hidden>${icons.shot}<span>${tx('Photo', 'ફોટો', 'फ़ोटो')}</span></button></div>`;
    const q = (i: string) => this.ui.querySelector<HTMLButtonElement>(i)!;
    q('#rmX').onclick = () => this.close();
    q('#rmE').onclick = () => { this.o.toggleEvening(); q('#rmE span').textContent = this.o.evening() ? tx('Daylight', 'દિવસ', 'दिन') : tx('Evening', 'સાંજ', 'शाम'); };
    q('#rmS').onclick = () => void this.photo();
  }
  private say(k: 'find' | 'tap' | 'done') {
    const { tx } = this.o;
    const el = this.ui.querySelector('#rmSay'); if (!el) return;
    el.textContent = k === 'find' ? tx('Move the phone slowly over the table', 'ફોનને ટેબલ ઉપર ધીમે ધીમે ફેરવો', 'फ़ोन को टेबल के ऊपर धीरे-धीरे घुमाएँ')
      : k === 'tap' ? tx('Tap to put it down here', 'અહીં મૂકવા ટેપ કરો', 'यहाँ रखने के लिए टैप करें')
      : tx('Swipe to turn it, two fingers to resize', 'ફેરવવા આંગળી સરકાવો, નાનું-મોટું કરવા બે આંગળી', 'घुमाने के लिए उँगली सरकाएँ, छोटा-बड़ा करने के लिए दो उँगलियाँ');
    this.ui.querySelector<HTMLElement>('#rmS')!.hidden = !(k === 'done' && this.mode === 'camera');
  }
  /** the camera picture with the model in it, ready to send on WhatsApp */
  private async photo() {
    const v = this.video, { r, scene, cam } = this.s; if (!v?.videoWidth) return;
    const W = Math.min(1440, Math.round(innerWidth * 3)), H = Math.round(W * innerHeight / innerWidth), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')!;
    const k = Math.max(W / v.videoWidth, H / v.videoHeight); g.drawImage(v, (W - v.videoWidth * k) / 2, (H - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
    r.render(scene, cam); g.drawImage(r.domElement, 0, 0, W, H);
    const f = document.createElement('div'); f.className = 'rm-f'; this.ui.appendChild(f); setTimeout(() => f.remove(), 350);
    const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9)); if (!b) return;
    const file = new File([b], 'vraj-platinum.jpg', { type: 'image/jpeg' });
    try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Vraj Platinum' }); return; } } catch (e) { if ((e as DOMException).name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  close(popped = false, why?: 'denied' | 'nocamera') {
    if (!document.body.classList.contains('room')) return;
    const { r, cam, model } = this.s, ss = this.session;
    this.mode = 'off'; this.session = undefined; this.off.splice(0).forEach((f) => f());
    r.setAnimationLoop(null); void ss?.end().catch(() => undefined); r.xr.enabled = false;
    this.stream?.getTracks().forEach((t) => t.stop()); this.stream = undefined; this.video?.remove(); this.video = undefined;
    document.body.classList.remove('room'); this.ui.innerHTML = ''; this.ring.visible = false;
    model.visible = true; model.position.set(0, 0, 0); model.rotation.set(0, 0, 0); model.scale.setScalar(1);
    const c = this.s.sun.shadow.camera; c.left = c.bottom = -0.42; c.right = c.top = 0.42; c.far = 2.6; c.updateProjectionMatrix();
    cam.fov = this.home.fov; cam.position.copy(this.home.p); cam.quaternion.copy(this.home.q);
    if (!popped && (history.state as { room?: number } | null)?.room) history.back();
    this.s.resume(); this.o.closed(why);
  }
}
