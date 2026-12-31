import * as THREE from 'three';
import gsap from 'gsap';
import { icon } from './icons';
import { t, tx, sqft, typ } from './i18n';
import { L, TAG3, room } from '../data/i18nContent';
import { PLANS, PLAN_IMG, SITE } from '../data/project';
import type { Unit } from '../data/units';
import type { World } from '../scene/World';
import { Drone, type DroneMode } from '../scene/Drone';
import { sunPosition, istDate } from '../scene/sun';

/** The quiet glass interface around the picture: clock, side rail, floor button, flat hover card, drone cockpit, plan sheet. */
export interface ShellApi {
  world: World; narrow: () => boolean; mode: () => string; tower: () => string | null; lensOn: () => boolean;
  setHour: (h: number) => void; glide: (h: number, s?: number) => void; hour: () => number;
  campus: () => void; tour: () => void; gallery: () => void; floors: () => void; facade: () => void; places: () => void; reset: () => void;
  walk: (u: Unit, roomId?: string) => void; closeModal: () => void; touch: () => void; hint: (s: string, ms?: number) => void;
}
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const el = (id: string, cls: string, html = '') => { const e = document.createElement('div'); e.id = id; e.className = cls; e.innerHTML = html; document.body.appendChild(e); return e; };
export const fmtClock = (h: number) => { h = ((h % 24) + 24) % 24; let m = Math.round(h * 60); if (m === 1440) m = 0; const H = Math.floor(m / 60); return `${((H + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${H < 12 ? 'AM' : 'PM'}`; };

export class Shell {
  drone: Drone;
  private spin = 0;
  constructor(private a: ShellApi) {
    this.drone = new Drone(a.world);
    this.sun();
    el('clock', 'glass clock'); el('rail', 'glass rail'); el('sub', 'subbar'); el('foot', 'footl'); el('shots', 'footr'); el('tip', 'glass tip'); el('cockpit', 'cockpit hidden'); el('flash', 'flash');
    a.world.onTick((dt) => { if (this.spin) { const c = a.world.controls, o = a.world.camera.position.clone().sub(c.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.spin * dt); a.world.camera.position.copy(c.target).add(o); a.world.touch(400); } });
    a.world.canvas.addEventListener('pointerdown', () => this.orbit(0)); a.world.onFly = () => { this.orbit(0); this.hover(null); };
    this.drone.onHud = (alt, spd, hdg) => { const q = (id: string) => $(`#cockpit ${id}`); q('.alt').textContent = `${alt.toFixed(0)} m`; q('.spd').textContent = `${spd.toFixed(0)} m/s`; q('.hdg').textContent = `${hdg.toFixed(0).padStart(3, '0')}°`; };
    addEventListener('keydown', (e) => { if (!this.drone.active) return; if (e.key === 'Escape') { e.stopImmediatePropagation(); this.land(); } if (e.key === 'p' || e.key === 'P') this.photo(); }, true);
    document.addEventListener('fullscreenchange', () => this.render());
    this.render();
  }
  /** sunrise and sunset in Surat today */
  private rise = 7; private set = 18;
  private sun() { const el = (h: number) => sunPosition(istDate(h), SITE.geo.lat, SITE.geo.lng).altitude; for (let h = 4; h < 11; h += 0.05) if (el(h) > 0) { this.rise = h; break; } for (let h = 15; h < 21; h += 0.05) if (el(h) < 0) { this.set = h; break; } }

  render() {
    const a = this.a, m = a.mode(), deep = !!a.tower() || a.lensOn();
    $('#sub').innerHTML = `<div>${deep ? `<button class="pill" data-a="back">${icon('back')}${tx('Overview', 'ઓવરવ્યૂ', 'ओवरव्यू')}</button>` : ''}<button class="pill" data-a="facade">${icon('frame')}${tx('Façade', 'ફેસાડ', 'फ़साड')}</button><button class="pill" data-a="drone">${icon('drone')}${t('tabDrone')}</button></div>
      <div><button class="pill" data-a="tour">${icon('play')}${tx('Take the tour', 'ટૂર જુઓ', 'टूर देखें')}</button></div>`;
    const S = [this.rise + 0.35, this.rise + 1.9, 12.4, this.set - 0.75, this.set + 0.55, 22], I = ['sunrise', 'sun', 'noon', 'sunset', 'dusk', 'moon'], N = [tx('Sunrise', 'સૂર્યોદય', 'सूर्योदय'), tx('Morning', 'સવાર', 'सुबह'), tx('Noon', 'બપોર', 'दोपहर'), tx('Golden hour', 'સોનેરી સાંજ', 'सुनहरी शाम'), tx('Dusk', 'સંધ્યા', 'संध्या'), tx('Night', 'રાત', 'रात')];
    const ck = $('#clock'); this.at = S;
    ck.innerHTML = `<div class="ck-t"><small>${tx('Scene time', 'દૃશ્યનો સમય', 'दृश्य का समय')}</small><b id="ckT">${fmtClock(a.hour())}</b></div>
      <div class="ck-r"><input type="range" id="ckR" min="0" max="24" step="0.02" value="${a.hour()}" aria-label="${tx('Time of day', 'દિવસનો સમય', 'दिन का समय')}"><div><span>12 AM</span><span>12 PM</span><span>12 AM</span></div></div>
      <button class="ck-n" data-now>${tx('Now', 'હમણાં', 'अभी')}</button><div class="ck-p">${S.map((h, i) => `<button data-h="${h}" title="${N[i]}" aria-label="${N[i]}">${icon(I[i])}</button>`).join('')}</div>`;
    const r = $<HTMLInputElement>('#ckR'); r.oninput = () => { a.touch(); a.setHour(+r.value); };
    ck.querySelectorAll<HTMLElement>('[data-h]').forEach((b) => (b.onclick = () => a.glide(+b.dataset.h!, 2.4)));
    ck.querySelector<HTMLElement>('[data-now]')!.onclick = () => { const d = new Date(Date.now() + 19800000); a.glide(d.getUTCHours() + d.getUTCMinutes() / 60, 2.4); };
    $('#rail').innerHTML = `<button data-a="spinl" title="${tx('Turn', 'ફેરવો', 'घुमाएँ')}">${icon('reset')}</button><button data-a="play" class="${this.spin ? 'on' : ''}" title="${tx('Slow orbit', 'ધીમું ચક્કર', 'धीमा चक्कर')}">${icon(this.spin ? 'stop' : 'play')}</button><button data-a="spinr" class="flip" title="${tx('Turn', 'ફેરવો', 'घुमाएँ')}">${icon('reset')}</button><i></i><button data-a="in" aria-label="+">${icon('plus')}</button><button data-a="out" aria-label="-">${icon('minus')}</button><button data-a="fit" title="${t('reset')}">${icon('frame')}</button>`;
    $('#foot').innerHTML = `<button class="pill cream" data-a="floors">${icon('layers')}${tx('Floors', 'માળ', 'मंज़िलें')}</button><span class="pill quiet">${tx('Drag to rotate', 'ફેરવવા ખેંચો', 'घुमाने के लिए खींचें')}</span>`;
    $('#shots').innerHTML = `<button class="pill shot" data-a="gallery"><img src="./img/sample-3.jpg" alt="">${t('gallery')}</button><button class="pill round" data-a="full" aria-label="${tx('Full screen', 'ફુલ સ્ક્રીન', 'फ़ुल स्क्रीन')}">${icon('expand')}</button>`;
    const act: Record<string, () => void> = { back: a.campus, facade: a.facade, drone: () => this.fly(), tour: a.tour, spinl: () => this.nudge(1), spinr: () => this.nudge(-1), play: () => this.orbit(this.spin ? 0 : 0.13), in: () => this.zoom(0.74), out: () => this.zoom(1.36), fit: a.reset, floors: a.floors, gallery: a.gallery, full: () => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => undefined); } };
    document.querySelectorAll<HTMLElement>('#sub [data-a], #rail [data-a], #foot [data-a], #shots [data-a]').forEach((b) => (b.onclick = () => { a.touch(); act[b.dataset.a!](); }));
    document.body.classList.toggle('deep', deep); void m;
    this.tick();
  }
  private at: number[] = [];
  /** follow the clock */
  tick() {
    const h = this.a.hour(), r = document.getElementById('ckR') as HTMLInputElement | null; if (!r) return;
    $('#ckT').textContent = fmtClock(h); if (document.activeElement !== r || Math.abs(+r.value - h) > 0.05) r.value = String(h);
    let k = 0; this.at.forEach((x, i) => { if (Math.abs(x - h) < Math.abs(this.at[k] - h)) k = i; }); document.querySelectorAll('#clock [data-h]').forEach((b, i) => b.classList.toggle('on', i === k && Math.abs(this.at[k] - h) < 0.6));
  }
  orbit(v: number) { if (v === this.spin) return; this.spin = v; const b = document.querySelector('#rail [data-a=play]'); if (b) { b.innerHTML = icon(v ? 'stop' : 'play'); b.classList.toggle('on', !!v); } }
  private nudge(s: number) { this.orbit(0); const c = this.a.world.controls, w = this.a.world, k = { v: 0 }; let was = 0; w.stopFlight(); gsap.to(k, { v: s * Math.PI / 4, duration: 1.1, ease: 'power2.inOut', onUpdate: () => { const o = w.camera.position.clone().sub(c.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), k.v - was); was = k.v; w.camera.position.copy(c.target).add(o); w.touch(400); } }); }
  private zoom(f: number) { const w = this.a.world, c = w.controls, o = w.camera.position.clone().sub(c.target), l0 = o.length(), l1 = THREE.MathUtils.clamp(l0 * f, c.minDistance, c.maxDistance), k = { l: l0 }; w.stopFlight(); gsap.to(k, { l: l1, duration: 0.6, ease: 'power2.out', onUpdate: () => { w.camera.position.copy(c.target).addScaledVector(o.normalize(), k.l); w.touch(400); } }); }

  /** the small card that follows the cursor over the towers */
  hover(u: Unit | null, x = 0, y = 0) {
    const e = $('#tip'); if (!u) { e.classList.remove('on'); return; }
    if (e.dataset.u !== u.id) { e.dataset.u = u.id; e.innerHTML = `<small>${t('tower')} ${u.tower} · ${t('floor')} ${u.floor}</small><b>${u.id}</b><span>${sqft(u.roomArea)} <i class="dot ${u.status}"></i>${t(u.status)}</span>`; }
    e.style.transform = `translate(${Math.min(x + 18, innerWidth - 210)}px, ${Math.max(70, y - 40)}px)`; e.classList.add('on');
  }

  // ------------------------------------------------------------------ drone
  fly() {
    if (this.drone.active) return; this.orbit(0); this.hover(null); if (this.a.tower() || this.a.lensOn()) { this.a.campus(); setTimeout(() => this.fly(), 2700); return; }      // take off from a clear spot, not between two balconies
    document.body.classList.add('flying'); const c = $('#cockpit'); c.classList.remove('hidden');
    const M: [DroneMode, string][] = [['cine', tx('Cine', 'સિને', 'सिने')], ['sport', tx('Sport', 'સ્પોર્ટ', 'स्पोर्ट')], ['free', tx('Freestyle', 'ફ્રીસ્ટાઇલ', 'फ़्रीस्टाइल')]];
    c.innerHTML = `<div class="cp-top"><button class="pill" id="cpX">${icon('back')}${tx('Exit drone', 'ડ્રોન બંધ', 'ड्रोन बंद')}</button><div class="glass seg">${M.map(([k, n]) => `<button data-m="${k}" class="${k === this.drone.mode ? 'on' : ''}">${n}</button>`).join('')}</div><div class="glass seg"><button id="cpP" aria-label="${tx('Take a photo', 'ફોટો પાડો', 'फ़ोटो लें')}">${icon('cam')}</button><button id="cpR" aria-label="${t('reset')}">${icon('reset')}</button></div></div>
      <div class="glass cp-hud"><span>ALT <b class="alt">0 m</b></span><span>SPD <b class="spd">0 m/s</b></span><span>HDG <b class="hdg">000°</b></span></div>
      <div class="glass cp-keys"><kbd>W A S D</kbd>${tx('move', 'ખસો', 'चलें')}<kbd>Q E</kbd>${tx('down, up', 'નીચે, ઉપર', 'नीचे, ऊपर')}<kbd>Shift</kbd>${tx('faster', 'ઝડપી', 'तेज़')}<kbd>${tx('Drag', 'ખેંચો', 'खींचें')}</kbd>${tx('look', 'જુઓ', 'देखें')}<kbd>P</kbd>${tx('photo', 'ફોટો', 'फ़ोटो')}</div>
      <div class="stick l"><i></i></div><div class="stick r"><i></i></div>`;
    c.querySelectorAll<HTMLElement>('[data-m]').forEach((b) => (b.onclick = () => { this.drone.mode = b.dataset.m as DroneMode; c.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('on', x === b)); }));
    $('#cpX').onclick = () => this.land(); $('#cpP').onclick = () => this.photo(); $('#cpR').onclick = () => { this.land(); this.a.reset(); };
    const st = this.drone.sticks; this.stick(c.querySelector('.stick.l')!, (x, y) => { st.mx = x; st.my = y; }); this.stick(c.querySelector('.stick.r')!, (x, y) => { st.r = x; st.h = -y; });
    setTimeout(() => c.querySelector('.cp-keys')?.classList.add('fade'), 9000);
    this.drone.start();
  }
  private stick(e: HTMLElement, f: (x: number, y: number) => void) {
    const k = e.querySelector('i')!; let id = -1; const mv = (v: PointerEvent) => { const b = e.getBoundingClientRect(); let x = (v.clientX - b.left - b.width / 2) / (b.width / 2), y = (v.clientY - b.top - b.height / 2) / (b.height / 2); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } f(x, y); k.style.transform = `translate(${x * 30}px, ${y * 30}px)`; };
    e.onpointerdown = (v) => { v.preventDefault(); id = v.pointerId; e.setPointerCapture(id); mv(v); }; e.onpointermove = (v) => { if (v.pointerId === id) mv(v); }; e.onpointerup = e.onpointercancel = () => { id = -1; f(0, 0); k.style.transform = ''; };
  }
  land() { if (!this.drone.active) return; this.drone.stop(); document.body.classList.remove('flying'); $('#cockpit').classList.add('hidden'); this.render(); }
  /** a still of exactly what is on screen */
  photo() {
    const w = this.a.world; w.snap((url, wd, h) => { const f = $('#flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); const l = document.createElement('a'); l.href = url; l.download = `Vraj-Platinum-${wd}x${h}.jpg`; l.click(); setTimeout(() => URL.revokeObjectURL(url), 4000); this.a.hint(tx('Photo saved', 'ફોટો સેવ થયો', 'फ़ोटो सेव हुआ') + ` · ${wd}×${h}`, 2200); });
  }

  // ------------------------------------------------------------------ the plan as a sheet of paper, rooms numbered
  planHtml(u: Unit) {
    const P = PLANS[u.type], xs = P.rooms.flatMap((r) => [r.r[0], r.r[2]]), ys = P.rooms.flatMap((r) => [r.r[1], r.r[3]]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const order = ['living', 'kitchen', 'bed2', 'bed1', 'atoilet', 'ctoilet', 'balcony'], list = order.map((k) => P.rooms.find((r) => r.id === k)).filter((r) => !!r) as typeof P.rooms;
    const W = 1000, H = Math.round(W * (y1 - y0) / (x1 - x0)), X = (v: number) => (v - x0) / (x1 - x0) * W, Y = (v: number) => (v - y0) / (y1 - y0) * H;
    const fill: Record<string, string> = { living: '#efe6d6', kitchen: '#efe6d6', bed: '#e3cfae', toilet: '#d5d3cc', wash: '#d5d3cc', balcony: '#cba47f', pass: '#efe6d6', fb: '#b9c79f' };
    const rooms = P.rooms.map((r) => `<rect data-r="${r.id}" x="${X(Math.min(r.r[0], r.r[2]))}" y="${Y(Math.min(r.r[1], r.r[3]))}" width="${Math.abs(X(r.r[2]) - X(r.r[0]))}" height="${Math.abs(Y(r.r[3]) - Y(r.r[1]))}" fill="${fill[r.kind] ?? '#eee'}" stroke="#2c2620" stroke-width="${r.kind === 'fb' ? 2 : 9}"/>`).join('');
    const F = (f: { t: string; c?: number[]; rot?: number; w?: number; len?: number; s?: number[] }) => {
      if (!f.c) return ''; const k = W / (x1 - x0) / P.mpp, S: Record<string, string> = {
        bed: `<rect x="${-0.9 * k}" y="${-1.05 * k}" width="${1.8 * k}" height="${2.1 * k}" rx="6"/><rect x="${-0.78 * k}" y="${0.55 * k}" width="${0.68 * k}" height="${0.38 * k}" rx="6"/><rect x="${0.1 * k}" y="${0.55 * k}" width="${0.68 * k}" height="${0.38 * k}" rx="6"/><path d="M${-0.9 * k} ${0.2 * k}H${0.9 * k}"/>`,
        sofa3: `<rect x="${-1.1 * k}" y="${-0.45 * k}" width="${2.2 * k}" height="${0.9 * k}" rx="10"/><path d="M${-0.85 * k} ${0.2 * k}H${0.85 * k}M0 ${-0.45 * k}V${0.2 * k}"/>`, armchair: `<rect x="${-0.4 * k}" y="${-0.4 * k}" width="${0.8 * k}" height="${0.8 * k}" rx="${0.3 * k}"/>`, coffee: `<ellipse rx="${0.55 * k}" ry="${0.36 * k}"/>`,
        dining4: `<ellipse rx="${0.6 * k}" ry="${0.38 * k}"/>${[[-0.3, -0.6], [0.3, -0.6], [-0.3, 0.6], [0.3, 0.6]].map(([a, b]) => `<rect x="${(a - 0.2) * k}" y="${(b - 0.17) * k}" width="${0.4 * k}" height="${0.34 * k}" rx="8"/>`).join('')}`,
        wardrobe: `<rect x="${-(f.len ?? 1.6) / 2 * k}" y="${-0.3 * k}" width="${(f.len ?? 1.6) * k}" height="${0.6 * k}"/><path d="M${-(f.len ?? 1.6) / 2 * k} 0H${(f.len ?? 1.6) / 2 * k}"/>`, kitchen_run: `<rect x="${-(f.len ?? 2) / 2 * k}" y="${-0.3 * k}" width="${(f.len ?? 2) * k}" height="${0.6 * k}"/>`, wc: `<ellipse rx="${0.18 * k}" ry="${0.27 * k}"/>`, basin: `<circle r="${0.18 * k}"/>` };
      return S[f.t] ? `<g transform="translate(${X(f.c[0])} ${Y(f.c[1])}) rotate(${(f.rot ?? 0) + (f.t === 'bed' ? 0 : 0)})" fill="#fbf8f2" stroke="#6b5f50" stroke-width="2.4">${S[f.t]}</g>` : '';
    };
    const pins = list.map((r, i) => `<g class="pn" data-r="${r.id}" transform="translate(${(X(r.r[0]) + X(r.r[2])) / 2} ${(Y(r.r[1]) + Y(r.r[3])) / 2})"><circle r="27"/><text y="8.5">${String(i + 1).padStart(2, '0')}</text></g>`).join('');
    const ft = (P as unknown as { furniture?: Parameters<typeof F>[0][] }).furniture ?? [];
    return `<div class="plansheet"><div class="ps-l"><header><span>${typ(u.type)}</span><span>${tx('Not to scale', 'માપ પ્રમાણે નથી', 'माप के अनुसार नहीं')}</span></header><svg viewBox="-12 -12 ${W + 24} ${H + 24}">${rooms}${ft.map(F).join('')}${pins}</svg><footer><img src="${PLAN_IMG[u.type]}" alt="" id="planImg"><span>${tx('Brochure plan', 'બ્રોશર પ્લાન', 'ब्रोशर प्लान')}</span></footer></div>
      <div class="ps-r"><small>${t('tower')} ${u.tower} · ${t('floor')} ${u.floor}</small><h2>${u.id}</h2><div class="ps-k"><div><small>${t('roomArea')}</small><b>${sqft(u.roomArea)}</b></div><div><small>${t('facing')}</small><b>${L(TAG3[u.tag])}</b></div></div>
      <div class="ps-list">${list.map((r, i) => `<button data-r="${r.id}"><i>${String(i + 1).padStart(2, '0')}</i><span>${room(r.name)}</span><small>${r.dim ?? ''}</small></button>`).join('')}</div>
      <button class="pill cream wide" id="psGo">${tx('Step inside', 'અંદર જાઓ', 'अंदर जाएँ')}${icon('go')}</button>
      <p class="note">${tx('Room sizes as printed in the brochure. Furniture shown for ideas; the agreement prevails.', 'રૂમની સાઇઝ બ્રોશર મુજબ. ફર્નિચર માત્ર કલ્પના માટે; કરાર માન્ય.', 'कमरों के माप ब्रोशर के अनुसार। फ़र्नीचर केवल कल्पना के लिए; एग्रीमेंट मान्य।')}</p></div></div>`;
  }
  bindPlan(u: Unit) {
    const root = $('.plansheet'); const hot = (id: string | null) => root.querySelectorAll<HTMLElement>('[data-r]').forEach((e) => e.classList.toggle('hot', e.dataset.r === id));
    root.querySelectorAll<HTMLElement>('[data-r]').forEach((e) => { e.onmouseenter = () => hot(e.dataset.r!); e.onmouseleave = () => hot(null); e.onclick = () => { this.a.closeModal(); this.a.walk(u, e.dataset.r); }; });
    $('#psGo').onclick = () => { this.a.closeModal(); this.a.walk(u); };
  }
}
