import * as THREE from 'three';
import gsap from 'gsap';
import { IS_MOBILE, type World } from '../scene/World';
import { toV, type Campus } from '../scene/Campus';
import type { Context } from '../scene/Context';
import type { Ground } from '../scene/Ground';
import { Region, PLACES, type Place } from '../scene/Region';
import { sunPosition, istDate } from '../scene/sun';
import { SITE, type Dir } from '../data/project';
import { UNITS, UNIT_BY_ID, DIR_VEC, type Unit } from '../data/units';
import ctxData from '../data/context.json';
import { L, DIR3, VIEW3, type T3 } from '../data/i18nContent';
import { t, tx, getLang } from './i18n';
import { icon } from './icons';

/**
 * Four ways to look at the project beyond the towers themselves:
 *   place  the real surroundings and the true driving route to each place, on a relief map of Surat
 *   amen   the amenities, flown to one by one
 *   sun    sunlight through the day and the year, and the hours of direct sun every flat gets
 *   view   standing on the balcony of any flat, on any floor
 */
export type LensId = 'place' | 'amen' | 'sun';
interface Deps {
  world: World; campus: Campus; context: Context; ground: Ground;
  narrow: () => boolean; home: (fly: boolean) => void; panel: () => void; tabs: () => void; openPanel: (v: boolean) => void;
  setHour: (h: number) => void; hint: (m: string, ms?: number) => void; frame: () => void; sync: () => void; light: (h: number) => void;
  back: (u: Unit) => void; ar: () => void; morning: number; evening: number;
}
const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as E;
const li = () => ({ en: 0, gu: 1, hi: 2 })[getLang()] as 0 | 1 | 2;
const CATS: Record<Place['cat'], { ic: string; t: T3; c: string }> = {
  transit: { ic: 'train', t: { en: 'Transport', gu: 'ટ્રાન્સપોર્ટ', hi: 'ट्रांसपोर्ट' }, c: '#0b4c87' },
  road: { ic: 'road', t: { en: 'Highways', gu: 'હાઇવે', hi: 'हाइवे' }, c: '#34465c' },
  edu: { ic: 'school', t: { en: 'School', gu: 'સ્કૂલ', hi: 'स्कूल' }, c: '#8a5a00' },
  health: { ic: 'health', t: { en: 'Hospitals', gu: 'હોસ્પિટલ', hi: 'हॉस्पिटल' }, c: '#b03631' },
  fun: { ic: 'tree', t: { en: 'Leisure', gu: 'ફરવા માટે', hi: 'घूमने के लिए' }, c: '#17733f' },
  shop: { ic: 'bag', t: { en: 'Shopping', gu: 'ખરીદી', hi: 'ख़रीदारी' }, c: '#5a3d8f' },
};
interface Amen { id: string; ic: string; t: T3; d: T3; at: [number, number, number]; cam: [number, number, number]; look: [number, number, number]; img?: string }
const G = SITE.garden, gx = (G[0] + G[1]) / 2;
const AMEN: Amen[] = [
  { id: 'gate', ic: 'gate', img: 'entrance', at: [42, 5, 0], cam: [70, 9, 17], look: [37, 4, 0], t: { en: 'Entrance gate', gu: 'એન્ટ્રન્સ ગેટ', hi: 'एंट्रेंस गेट' }, d: { en: 'Opens straight onto the 100 ft road, with a security cabin and 24×7 CCTV.', gu: 'સીધો 100 ફૂટ રોડ પર, સિક્યુરિટી કેબિન અને 24×7 CCTV સાથે.', hi: 'सीधे 100 फुट रोड पर, सिक्योरिटी केबिन और 24×7 CCTV के साथ।' } },
  { id: 'water', ic: 'water', img: 'water-feature', at: [9.3, 2, 0], cam: [23, 4.6, 3.4], look: [7, 1.4, 0], t: { en: 'Water body and fountains', gu: 'વોટર બોડી અને ફુવારા', hi: 'वॉटर बॉडी और फ़व्वारे' }, d: { en: 'The first thing you see as you walk in between towers A and B.', gu: 'ટાવર A અને B વચ્ચેથી અંદર આવતાં સૌથી પહેલાં આ દેખાય.', hi: 'टावर A और B के बीच से अंदर आते ही सबसे पहले यही दिखता है।' } },
  { id: 'garden', ic: 'tree', img: 'garden-aerial', at: [gx, 2.4, 0], cam: [7, 21, 1.2], look: [-17, 0, 0], t: { en: 'Central garden', gu: 'સેન્ટ્રલ ગાર્ડન', hi: 'सेंट्रल गार्डन' }, d: { en: 'A 45 m long lawn between the towers, kept free of cars.', gu: 'ટાવરની વચ્ચે 45 મીટર લાંબો બગીચો, ગાડીઓ વગર.', hi: 'टावरों के बीच 45 मीटर लंबा बगीचा, गाड़ियों से मुक्त।' } },
  { id: 'gazebo', ic: 'gazebo', img: 'pathway', at: [gx - 6, 3.6, -(G[3] - 2.2)], cam: [gx + 4.5, 4.4, 4.6], look: [gx - 6.5, 1.6, -3.4], t: { en: 'Gazebo and senior seating', gu: 'ગાઝેબો અને વડીલો માટે બેઠક', hi: 'गज़ेबो और बुज़ुर्गों की बैठक' }, d: { en: 'Shaded seating along the garden for the evening.', gu: 'સાંજે બેસવા માટે બગીચાની બાજુમાં છાંયડાવાળી બેઠક.', hi: 'शाम को बैठने के लिए बगीचे के किनारे छायादार बैठक।' } },
  { id: 'play', ic: 'kids', at: [-32.6, 3.4, 0], cam: [-19, 6.4, 3.8], look: [-33, 1, 0], t: { en: 'Children’s play area', gu: 'બાળકો માટે રમવાની જગ્યા', hi: 'बच्चों के खेलने की जगह' }, d: { en: 'At the quiet end of the garden, away from the gate and the road.', gu: 'બગીચાના શાંત છેડે, ગેટ અને રોડથી દૂર.', hi: 'बगीचे के शांत छोर पर, गेट और सड़क से दूर।' } },
  { id: 'lobby', ic: 'desk', img: 'lobby', at: [27, 3.4, 17], cam: [15.5, 4.2, 5.5], look: [27, 2.4, 17], t: { en: 'Foyer and reception', gu: 'ફોયર અને રિસેપ્શન', hi: 'फ़ोयर और रिसेप्शन' }, d: { en: 'Reception, waiting area and automatic-door lifts in the foyer.', gu: 'ફોયરમાં રિસેપ્શન, વેઇટિંગ એરિયા અને ઓટો ડોર લિફ્ટ.', hi: 'फ़ोयर में रिसेप्शन, वेटिंग एरिया और ऑटो-डोर लिफ़्ट।' } },
  { id: 'solar', ic: 'sun', img: 'aerial-top', at: [-13, 50.5, 20.7], cam: [30, 74, 66], look: [-10, 46, 12], t: { en: 'Rooftop solar', gu: 'ધાબા પર સોલાર', hi: 'छत पर सोलर' }, d: { en: 'Solar panels over the terraces power the common areas.', gu: 'ધાબા પરની સોલાર પેનલથી કોમન એરિયાની વીજળી.', hi: 'छत के सोलर पैनल से कॉमन एरिया की बिजली।' } },
  { id: 'park', ic: 'car', at: [-38.5, 2.6, 22], cam: [-30, 7.5, 48], look: [-38.5, 1.2, 14], t: { en: 'Parking', gu: 'પાર્કિંગ', hi: 'पार्किंग' }, d: { en: 'Ground and basement parking around the edge, so the centre stays green.', gu: 'ગ્રાઉન્ડ અને બેઝમેન્ટ પાર્કિંગ કિનારે, જેથી વચ્ચે બગીચો રહે.', hi: 'ग्राउंड और बेसमेंट पार्किंग किनारे पर, ताकि बीच में बगीचा रहे।' } },
];

// ---- hours of direct sun: rays against plain boxes (our four blocks and every tall neighbour), fast enough for all 336 flats
type Box = [number, number, number, number, number];
const BOXES: Box[] = SITE.blocks.map((b) => [b.rect[0], b.rect[1], -b.rect[3], -b.rect[2], 46.5] as Box);
for (const r of ctxData as unknown as [number[], number][]) {
  if (r[1] < 15) continue;
  const x = r[0].filter((_, i) => !(i % 2)), z = r[0].filter((_, i) => i % 2), b: Box = [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z), r[1] + 1];
  if (Math.hypot((b[0] + b[1]) / 2, (b[2] + b[3]) / 2) < 420) BOXES.push(b);
}
const BX = new Float64Array(BOXES.flat()), BN = BOXES.length;
function blocked(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) {
  const ix = 1 / (Math.abs(dx) < 1e-6 ? 1e-6 : dx), iy = 1 / (Math.abs(dy) < 1e-6 ? 1e-6 : dy), iz = 1 / (Math.abs(dz) < 1e-6 ? 1e-6 : dz);
  for (let i = 0; i < BN; i++) {
    const k = i * 5;
    let a = (BX[k] - ox) * ix, b = (BX[k + 1] - ox) * ix, t0 = a < b ? a : b, t1 = a < b ? b : a;
    if (t0 < 0) t0 = 0; if (t0 >= t1) continue;
    a = -oy * iy; b = (BX[k + 4] - oy) * iy; if (a > b) { const c = a; a = b; b = c; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 >= t1) continue;
    a = (BX[k + 2] - oz) * iz; b = (BX[k + 3] - oz) * iz; if (a > b) { const c = a; a = b; b = c; } if (a > t0) t0 = a; if (b < t1) t1 = b;
    if (t0 < t1) return true;
  }
  return false;
}
export const SEASONS = [
  { m: 11, d: 21, t: { en: 'Winter', gu: 'શિયાળો', hi: 'सर्दी' } }, { m: 2, d: 21, t: { en: 'March', gu: 'માર્ચ', hi: 'मार्च' } }, { m: 5, d: 21, t: { en: 'Summer', gu: 'ઉનાળો', hi: 'गर्मी' } },
];
const dayOf = (s: number) => new Date(Date.UTC(new Date().getFullYear(), SEASONS[s].m, SEASONS[s].d));
const sunDir = (h: number, day: Date) => { const p = sunPosition(istDate(h, day), SITE.geo.lat, SITE.geo.lng); return { alt: p.altitude, v: new THREE.Vector3(Math.sin(p.azimuth) * Math.cos(p.altitude), Math.sin(p.altitude), -Math.cos(p.azimuth) * Math.cos(p.altitude)) }; };
const PATHS = new Map<number, { alt: number; v: THREE.Vector3 }[]>();       // the sun every quarter of an hour, per season
const pathOf = (s: number) => { let p = PATHS.get(s); if (!p) { const day = dayOf(s); p = []; for (let q = 6; q <= 19; q += 0.25) { const d = sunDir(q, day); if (d.alt > 0.04) p.push(d); } PATHS.set(s, p); } return p; };
/** best-lit balcony of a flat, hours of direct sun on that day */
export function sunHours(campus: Campus, u: Unit, season: number) {
  let best = 0;
  u.flat.views.forEach((_, i) => {
    const p = campus.balconyPose(u, i), [dx, dy] = DIR_VEC[p.dir as Dir], ox = p.pos.x + dx * 0.9, oy = p.pos.y - 0.6, oz = p.pos.z - dy * 0.9;
    let h = 0;
    for (const s of pathOf(season)) if (s.v.x * dx - s.v.z * dy > 0.04 && !blocked(ox, oy, oz, s.v.x, s.v.y, s.v.z)) h += 0.25;
    best = Math.max(best, h);
  });
  return best;
}
const RAMP = ['#3c5a80', '#6d8fb0', '#e9d9a4', '#f2bd1d', '#e8861a'].map((c) => new THREE.Color(c));
function sunColor(h: number) { const x = THREE.MathUtils.clamp(h / 6, 0, 1) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)); return RAMP[i].clone().lerp(RAMP[i + 1], x - i); }
const hm = (h: number) => { const a = Math.floor(h), m = Math.round((h - a) * 60); const ap = a < 12 ? tx('am', 'સવારે', 'सुबह') : a < 16 ? tx('pm', 'બપોરે', 'दोपहर') : a < 19 ? tx('pm', 'સાંજે', 'शाम') : tx('pm', 'રાત્રે', 'रात'); const n = `${((a + 11) % 12) + 1}:${String(m).padStart(2, '0')}`; return getLang() === 'en' ? `${n} ${ap}` : `${ap} ${n}`; };
export const hoursTxt = (h: number) => { const a = Math.floor(h), m = Math.round((h - a) * 60); return h < 0.25 ? tx('No direct sun', 'સીધો તડકો નહીં', 'सीधी धूप नहीं') : `${a ? `${a} ${tx('h', 'કલાક', 'घंटे')}` : ''}${m ? ` ${m} ${tx('min', 'મિનિટ', 'मिनट')}` : ''}`.trim(); };
const kmTxt = (k: number) => (k < 1 ? `${Math.round(k * 100) * 10} ${tx('m', 'મીટર', 'मीटर')}` : `${k < 10 ? k.toFixed(1) : Math.round(k)} ${tx('km', 'કિમી', 'किमी')}`);

interface Lab { el: HTMLElement; p: THREE.Vector3; pr: number; far?: boolean }

export class Lens {
  active: LensId | null = null;
  view: Unit | null = null;
  private region: Region;
  private labs: Lab[] = [];
  private layer: HTMLElement;
  private bar: HTMLElement;
  private sel: string | null = null;
  private scale: 'near' | 'city' = 'near';
  private cat: Place['cat'] | null = null;
  private season = 0; private heat = false; private play?: gsap.core.Tween;
  private hud: HTMLElement;
  private yaw = 0; private pitch = 0; private vi = 0; private fov0 = 50; private off?: () => void;
  private cache = new Map<string, number>();

  constructor(private d: Deps) {
    this.region = new Region((t) => { d.world.renderer.initTexture(t); d.world.touch(); });
    d.world.scene.add(this.region.group);
    this.layer = document.createElement('div'); this.layer.className = 'labels'; this.layer.id = 'lensLabels'; $('#labels').after(this.layer);
    this.bar = document.createElement('nav'); this.bar.id = 'lens'; this.bar.className = 'panel'; $('#tabs').before(this.bar);
    this.hud = document.createElement('div'); this.hud.id = 'vhud'; this.hud.className = 'hidden'; document.body.appendChild(this.hud);
    d.world.onTick((dt) => this.tick(dt));
    d.world.onSunChange.push(() => this.region.setNight(d.world.night));
    this.region.setNight(d.world.night);
  }

  warm() { this.region.warm(); }

  // ------------------------------------------------------------------ the row of lenses above the tab bar
  renderBar(show: boolean) {
    const b = this.bar; b.classList.toggle('hidden', !show);
    const it: [LensId, string, string][] = [['place', 'pin', tx('Surroundings', 'આસપાસ', 'आसपास')], ['amen', 'tree', tx('Amenities', 'સુવિધાઓ', 'सुविधाएँ')], ['sun', 'sun', tx('Sunlight', 'તડકો', 'धूप')]];
    b.setAttribute('aria-label', tx('Ways to look', 'જોવાની રીત', 'देखने के तरीके'));
    b.innerHTML = it.map(([k, ic, l]) => `<button data-l="${k}" class="${this.active === k ? 'on' : ''}" aria-pressed="${this.active === k}">${icon(ic)}<span>${l}</span></button>`).join('') + `<button id="lensAR">${icon('ar')}<span>${tx('On your table', 'ટેબલ પર', 'टेबल पर')}</span></button>`;
    $('#lensAR').onclick = () => this.d.ar();
    b.querySelectorAll<HTMLElement>('[data-l]').forEach((x) => (x.onclick = () => (this.active === x.dataset.l ? this.close() : this.open(x.dataset.l as LensId))));
  }

  open(id: LensId, sel?: string) {
    if (this.view) this.leaveView(false);
    const was = this.active;
    if (was && was !== id) this.drop(was);
    this.active = id; this.sel = null; dispatchEvent(new Event('vp:lens'));
    document.body.dataset.lens = id;
    this.d.home(false);
    if (id === 'place') this.enterPlace(sel);
    if (id === 'amen') this.enterAmen(sel);
    if (id === 'sun') this.enterSun();
    if (!this.d.narrow() || id !== 'amen' || !sel) this.d.openPanel(true);
    this.d.panel(); this.d.tabs(); this.d.sync(); this.d.frame();
  }
  /** back to the plain overview */
  close(fly = true) {
    if (!this.active) return;
    const a = this.active; this.active = null; delete document.body.dataset.lens;
    this.drop(a);
    if (fly) this.d.home(true);
    if (IS_MOBILE) this.d.openPanel(false);
    this.d.panel(); this.d.tabs(); this.d.sync();
  }
  private drop(a: LensId) {
    this.clearLabs(); this.play?.kill(); this.play = undefined;
    const w = this.d.world;
    if (a === 'place') {
      this.region.each((_, l) => (l.mesh.visible = false));
      gsap.killTweensOf(this.region);
      gsap.to(this.region, { opacity: 0, duration: 0.9, onUpdate: () => this.mix(this.region.opacity), onComplete: () => { if (this.active !== 'place') { this.region.show(false); this.mix(0); w.camera.near = 0.05; w.camera.updateProjectionMatrix(); } } });
      w.controls.maxDistance = 900; w.controls.maxPolarAngle = Math.PI * 0.495; w.controls.minDistance = 8;
      this.d.context.real(false); w.shadows();
    }
    if (a === 'sun') { w.day = undefined; this.d.campus.showHeat(null); this.heat = false; this.d.context.real(false); this.d.light(w.hour > 18.4 ? this.d.evening : this.d.morning); }
  }
  relabel() { this.renderBar(!this.bar.classList.contains('hidden')); if (this.active === 'place') this.placeLabs(); if (this.active === 'amen') this.amenLabs(); if (this.view) this.renderView(); }

  // ------------------------------------------------------------------ left panel
  panel(c: HTMLElement) {
    if (!this.active) return false;
    if (this.active === 'place') this.panelPlace(c);
    if (this.active === 'amen') this.panelAmen(c);
    if (this.active === 'sun') this.panelSun(c);
    return true;
  }

  // ------------------------------------------------------------------ surroundings
  private mix(k: number) {
    const w = this.d.world; this.d.ground.island(k); w.haze = 1 - k;
    (w.scene.fog as THREE.FogExp2).density = 0.0004 * (1 - k); w.touch();
  }
  private enterPlace(sel?: string) {
    const w = this.d.world;
    w.camera.far = 60000; w.camera.near = 3; w.camera.updateProjectionMatrix();
    w.controls.maxDistance = 24000; w.controls.minDistance = 160; w.controls.maxPolarAngle = 1.2;
    this.d.context.real(true); w.shadows();
    this.region.show(true); gsap.killTweensOf(this.region);
    gsap.to(this.region, { opacity: 1, duration: 1.8, ease: 'power2.inOut', onUpdate: () => this.mix(this.region.opacity) });
    this.scale = 'near'; this.cat = null;
    this.placeLabs();
    if (sel && PLACES.some((p) => p.id === sel)) this.pick(sel); else this.fit();
  }
  private shown() { return PLACES.filter((p) => (!this.cat || p.cat === this.cat) && (this.scale === 'city' ? p.id !== 'airport' : p.km < 3)); }
  private placeLabs() {
    this.clearLabs();
    const home = document.createElement('div'); home.className = 'plab home'; home.innerHTML = `<b>${tx('Vraj Platinum', 'વ્રજ પ્લેટિનમ', 'व्रज प्लैटिनम')}</b><i></i>`;
    this.add(home, new THREE.Vector3(0, 48, 0), 1000);
    for (const p of this.shown()) {
      const e = document.createElement('button'); e.className = `plab${this.sel === p.id ? ' on' : ''}`; e.style.setProperty('--c', CATS[p.cat].c);
      e.innerHTML = `<span class="pc">${icon(CATS[p.cat].ic)}<b>${p.n[li()]}</b><small>${p.min} ${tx('min', 'મિનિટ', 'मिनट')}</small></span><i></i>`;
      e.setAttribute('aria-label', p.n[li()]);
      e.onclick = () => this.pick(p.id);
      this.add(e, new THREE.Vector3(p.x, 2, p.z), (this.sel === p.id ? 900 : 100) - p.km);
    }
  }
  /** frame a set of points with a map-like tilt, north up, in the space the panels leave free */
  private frame(pts: [number, number][], pad = 1.25, dur = 2.4) {
    const w = this.d.world, xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const sx = Math.max(700, Math.max(...xs) - Math.min(...xs)) * pad, sz = Math.max(600, Math.max(...zs) - Math.min(...zs)) * pad;
    const nar = this.d.narrow(), W = innerWidth - (nar ? 30 : 400), H = innerHeight - (nar ? innerHeight * 0.52 : 250);
    const f = Math.tan(THREE.MathUtils.degToRad(w.camera.fov / 2)) * 2 / innerHeight, tilt = 0.92;
    const dist = Math.max(sx / (f * W), (sz * Math.sin(tilt)) / (f * H)) + (sz * Math.cos(tilt)) / 2;
    const tg = new THREE.Vector3(cx, 0, cz);
    return w.flyTo(new THREE.Vector3(cx + dist * 0.02, Math.sin(tilt) * dist, cz + Math.cos(tilt) * dist), tg, dur);
  }
  private fit() { void this.frame([[0, 0], ...this.shown().map((p) => [p.x, p.z] as [number, number])], 1.2); }
  private pick(id: string) {
    const p = PLACES.find((q) => q.id === id)!;
    if (p.km > 3 && this.scale === 'near') this.scale = 'city';
    if (this.cat && this.cat !== p.cat) this.cat = null;
    this.sel = id;
    this.region.each((k, l) => {
      gsap.killTweensOf([l.u.on, l.u.rev]);
      if (k !== id) { l.mesh.visible = false; l.u.on.value = 0; return; }
      l.mesh.visible = true; l.u.on.value = 1; l.u.rev.value = 0;
      gsap.to(l.u.rev, { value: 1, duration: 1.9, delay: 0.7, ease: 'power2.inOut', onUpdate: () => this.d.world.touch() });
    });
    this.placeLabs(); this.d.panel(); this.d.sync();
    const pts: [number, number][] = []; for (let i = 0; i < p.r.length; i += 2) pts.push([p.r[i], p.r[i + 1]]);
    void this.frame(pts.filter((q) => Math.hypot(q[0], q[1]) < 11000), 1.3);
    this.d.frame();
  }
  private panelPlace(c: HTMLElement) {
    const list = PLACES.filter((p) => !this.cat || p.cat === this.cat).sort((a, b) => a.km - b.km);
    c.innerHTML = `<h2>${tx('Surroundings', 'આસપાસ', 'आसपास')}</h2>
      <div class="muted sub-m">${tx('Real places and the real driving route from the gate', 'સાચી જગ્યાઓ અને ગેટથી ત્યાં સુધીનો સાચો રસ્તો', 'असली जगहें और गेट से वहाँ तक का असली रास्ता')}</div>
      <div id="ctx-body"><div class="seg3 full">${([['near', tx('Nearby', 'નજીક', 'पास में')], ['city', tx('Whole city', 'આખું સુરત', 'पूरा सूरत')]] as const).map(([k, l]) => `<button data-s="${k}" class="${this.scale === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="lchips">${(Object.keys(CATS) as Place['cat'][]).map((k) => `<button class="chip ${this.cat === k ? 'on' : ''}" data-c="${k}">${L(CATS[k].t)}</button>`).join('')}</div>
      <div class="plist">${list.map((p) => `<button data-p="${p.id}" class="${this.sel === p.id ? 'on' : ''}" style="--c:${CATS[p.cat].c}"><span class="pi">${icon(CATS[p.cat].ic)}</span><span class="pn"><b>${p.n[li()]}</b>${p.note === 'uc' ? `<small>${tx('being built, target 2027', 'કામ ચાલુ, લક્ષ્ય 2027', 'निर्माणाधीन, लक्ष्य 2027')}</small>` : ''}</span><span class="pt"><b>${p.min} ${tx('min', 'મિનિટ', 'मिनट')}</b><small>${kmTxt(p.km)}</small></span></button>`).join('')}</div>
      <p class="note">${tx('Driving time with a clear road. Routes and map © OpenStreetMap contributors.', 'ખાલી રોડ પર ગાડીનો સમય. રસ્તા અને નકશો © OpenStreetMap contributors.', 'खाली सड़क पर गाड़ी का समय। रास्ते और नक्शा © OpenStreetMap contributors.')}</p>
      <div class="rowb"><a class="btn sm" target="_blank" rel="noopener" href="${streetView()}">${icon('eye')}${tx('Google Street View', 'Google સ્ટ્રીટ વ્યૂ', 'Google स्ट्रीट व्यू')}</a></div></div>`;
    c.querySelectorAll<HTMLElement>('[data-s]').forEach((b) => (b.onclick = () => { this.scale = b.dataset.s as 'near'; this.unpick(); this.fit(); }));
    c.querySelectorAll<HTMLElement>('[data-c]').forEach((b) => (b.onclick = () => { const k = b.dataset.c as Place['cat']; this.cat = this.cat === k ? null : k; if (this.cat && !this.shown().length) this.scale = 'city'; this.unpick(); this.fit(); }));
    c.querySelectorAll<HTMLElement>('[data-p]').forEach((b) => (b.onclick = () => this.pick(b.dataset.p!)));
    const o = c.querySelector<HTMLElement>('.plist .on'); if (o && (o.offsetTop < c.scrollTop + 60 || o.offsetTop + o.offsetHeight > c.scrollTop + c.clientHeight)) c.scrollTop = o.offsetTop - c.clientHeight / 2;
  }
  private unpick() { this.sel = null; this.region.each((_, l) => (l.mesh.visible = false)); this.placeLabs(); this.d.panel(); this.d.sync(); }

  // ------------------------------------------------------------------ amenities
  private enterAmen(sel?: string) {
    this.amenLabs();
    if (sel) this.goAmen(sel); else void this.d.world.flyTo(new THREE.Vector3(88, 78, 8), new THREE.Vector3(-6, 2, 0), 2.2);
  }
  private amenLabs() {
    this.clearLabs();
    for (const a of AMEN) {
      const e = document.createElement('button'); e.className = `plab${this.sel === a.id ? ' on' : ''}`; e.style.setProperty('--c', '#0b4c87');
      e.innerHTML = `<span class="pc">${icon(a.ic)}<b>${L(a.t)}</b></span><i></i>`; e.setAttribute('aria-label', L(a.t)); e.onclick = () => this.goAmen(a.id);
      this.add(e, new THREE.Vector3(...a.at), this.sel === a.id ? 900 : 50);
    }
  }
  goAmen(id: string) {
    const a = AMEN.find((x) => x.id === id)!; this.sel = id;
    this.amenLabs(); this.d.panel(); this.d.sync();
    void this.d.world.flyTo(new THREE.Vector3(...a.cam), new THREE.Vector3(...a.look), 2.4);
    this.d.frame();
    if (this.d.narrow()) $('#ctx').scrollTop = 0;
  }
  private panelAmen(c: HTMLElement) {
    const i = AMEN.findIndex((a) => a.id === this.sel), a = AMEN[i];
    const step = (n: number) => AMEN[(i + n + AMEN.length) % AMEN.length].id;
    c.innerHTML = a ? `<div class="crumbs"><button id="amAll">${tx('All amenities', 'બધી સુવિધાઓ', 'सभी सुविधाएँ')}</button></div><h2 class="h-s">${L(a.t)}</h2>
        <div id="ctx-body">${a.img ? `<figure class="am-img"><img src="./img/${a.img}.jpg" alt="${L(a.t)}"><figcaption>${tx('Brochure render', 'બ્રોશરનું ચિત્ર', 'ब्रोशर का चित्र')}</figcaption></figure>` : ''}<p class="am-d">${L(a.d)}</p>
        <div class="am-nav"><button class="btn" id="amP">${icon('back')}${tx('Previous', 'પાછળ', 'पिछला')}</button><button class="btn primary" id="amN">${tx('Next', 'આગળ', 'अगला')}${icon('go')}</button></div></div>`
      : `<h2>${tx('Amenities', 'સુવિધાઓ', 'सुविधाएँ')}</h2><div class="muted sub-m">${tx('Tap one to fly there', 'ત્યાં પહોંચવા કોઈ એક પર ટેપ કરો', 'वहाँ पहुँचने के लिए किसी एक पर टैप करें')}</div>
        <div id="ctx-body"><div class="plist">${AMEN.map((x) => `<button data-a="${x.id}" style="--c:#0b4c87"><span class="pi">${icon(x.ic)}</span><span class="pn"><b>${L(x.t)}</b></span>${icon('go', 'go')}</button>`).join('')}</div></div>`;
    c.querySelectorAll<HTMLElement>('[data-a]').forEach((b) => (b.onclick = () => this.goAmen(b.dataset.a!)));
    const on = (q: string, f: () => void) => { const e = c.querySelector<HTMLElement>(q); if (e) e.onclick = f; };
    on('#amAll', () => { this.sel = null; this.enterAmen(); this.d.panel(); this.d.sync(); });
    on('#amP', () => this.goAmen(step(-1))); on('#amN', () => this.goAmen(step(1)));
  }

  // ------------------------------------------------------------------ sunlight
  private enterSun() {
    const w = this.d.world; w.day = dayOf(this.season); this.heat = false;
    this.d.context.real(true);
    void w.flyTo(new THREE.Vector3(118, 128, 128), new THREE.Vector3(2, 8, 2), 2.2);
    this.d.setHour(9);
    this.runDay();
  }
  private runDay() {
    this.play?.kill(); const o = { h: 6.6 };
    this.play = gsap.to(o, { h: 18, duration: 11, ease: 'none', delay: 0.6, onUpdate: () => this.hour(o.h), onComplete: () => { this.play = undefined; this.hour(9.5); this.d.panel(); } });
  }
  private hour(h: number) {
    this.d.setHour(h);
    const r = document.getElementById('snR') as HTMLInputElement | null, x = document.getElementById('snT');
    if (r) { r.value = String(h); r.style.setProperty('--v', `${((h - 6) / 13) * 100}%`); } if (x) x.textContent = hm(h);
  }
  hoursFor(u: Unit, season = this.season) { const k = `${u.flat.tower}${u.flat.no}-${u.floor}-${season}`; if (!this.cache.has(k)) this.cache.set(k, sunHours(this.d.campus, u, season)); return this.cache.get(k)!; }
  private paintSun() { this.d.campus.showHeat(this.heat ? (u) => sunColor(this.hoursFor(u)).getHex(THREE.SRGBColorSpace) : null); }
  private panelSun(c: HTMLElement) {
    const day = dayOf(this.season); let up = 0, dn = 0;
    for (let h = 5; h < 20; h += 1 / 60) { const a = sunDir(h, day).alt; if (!up && a > -0.0145) up = h; if (up && a > -0.0145) dn = h; }
    let best = '';
    if (this.heat) { const top = UNITS.filter((u) => u.status === 'available').map((u) => ({ u, h: this.hoursFor(u) })).sort((a, b) => b.h - a.h || b.u.floor - a.u.floor).slice(0, 4); best = `<div class="step-l">${tx('Free flats with the most sun', 'સૌથી વધુ તડકાવાળા ખાલી ફ્લેટ', 'सबसे ज़्यादा धूप वाले खाली फ्लैट')}</div><div class="plist">${top.map(({ u, h }) => `<button data-u="${u.id}" style="--c:${'#' + sunColor(h).getHexString()}"><span class="pi sw"></span><span class="pn"><b>${u.id}</b><small>${u.flat.views.map((v) => L(DIR3[v.dir])).join(', ')}</small></span><span class="pt"><b>${hoursTxt(h)}</b></span></button>`).join('')}</div>`; }
    c.innerHTML = `<h2>${tx('Sunlight', 'તડકો', 'धूप')}</h2><div class="muted sub-m">${tx('Real sun for Surat, real shadows of the neighbours', 'સુરતનો સાચો સૂર્ય, આજુબાજુના ટાવરના સાચા પડછાયા', 'सूरत का असली सूर्य, आसपास के टावरों की असली छाया')}</div>
      <div id="ctx-body"><div class="seg3 full">${SEASONS.map((s, i) => `<button data-n="${i}" class="${i === this.season ? 'on' : ''}">${L(s.t)}</button>`).join('')}</div>
      <div class="sn-t"><b id="snT">${hm(this.d.world.hour)}</b><button class="btn sm" id="snP">${icon(this.play ? 'stop' : 'play')}${this.play ? tx('Stop', 'રોકો', 'रोकें') : tx('Play the day', 'આખો દિવસ જુઓ', 'पूरा दिन देखें')}</button></div>
      <input type="range" id="snR" class="range" min="6" max="19" step="0.05" value="${this.d.world.hour}" style="--v:${((this.d.world.hour - 6) / 13) * 100}%" aria-label="${tx('Time of day', 'સમય', 'समय')}">
      <div class="sn-e"><span>${tx('Sunrise', 'સૂર્યોદય', 'सूर्योदय')} ${hm(up)}</span><span>${tx('Sunset', 'સૂર્યાસ્ત', 'सूर्यास्त')} ${hm(dn)}</span></div>
      <button class="btn wide ${this.heat ? 'primary' : ''}" id="snH">${icon('building')}${this.heat ? tx('Hide the colours', 'રંગ કાઢો', 'रंग हटाएँ') : tx('Hours of sun in every flat', 'દરેક ફ્લેટમાં કેટલા કલાક તડકો', 'हर फ्लैट में कितने घंटे धूप')}</button>
      ${this.heat ? `<div class="ramp" style="background:linear-gradient(90deg,${RAMP.map((r) => '#' + r.getHexString()).join(',')})"></div><div class="sn-e"><span>0</span><span>6+ ${tx('hours', 'કલાક', 'घंटे')}</span></div>` : ''}${best}
      <p class="note">${tx('Direct sun on the best-lit balcony, counting our towers and the buildings around.', 'સૌથી વધુ તડકાવાળી બાલ્કની પર સીધો તડકો, આપણા અને આજુબાજુના ટાવર ગણીને.', 'सबसे ज़्यादा धूप वाली बालकनी पर सीधी धूप, हमारे और आसपास के टावर गिनकर।')}</p></div>`;
    const on = (q: string, f: () => void) => { const e = c.querySelector<HTMLElement>(q); if (e) e.onclick = f; };
    c.querySelectorAll<HTMLElement>('[data-n]').forEach((b) => (b.onclick = () => { this.season = +b.dataset.n!; this.d.world.day = dayOf(this.season); this.hour(this.d.world.hour); this.paintSun(); this.d.panel(); }));
    c.querySelectorAll<HTMLElement>('[data-u]').forEach((b) => (b.onclick = () => { const u = UNIT_BY_ID.get(b.dataset.u!)!; this.close(false); this.d.back(u); }));
    on('#snP', () => { if (this.play) { this.play.kill(); this.play = undefined; } else this.runDay(); this.d.panel(); });
    on('#snH', () => { this.heat = !this.heat; this.play?.kill(); this.play = undefined; if (this.heat) this.hour(10); this.paintSun(); this.d.panel(); });
    const r = c.querySelector<HTMLInputElement>('#snR')!; r.oninput = () => { if (this.play) { this.play.kill(); this.play = undefined; c.querySelector('#snP')!.innerHTML = `${icon('play')}${tx('Play the day', 'આખો દિવસ જુઓ', 'पूरा दिन देखें')}`; } this.hour(+r.value); };
  }

  // ------------------------------------------------------------------ standing on the balcony of any flat
  async openView(u: Unit, vi = 0) {
    if (this.active) { const a = this.active; this.active = null; delete document.body.dataset.lens; this.drop(a); }
    const w = this.d.world, first = !this.view;
    this.view = u; this.vi = Math.min(vi, u.flat.views.length - 1);
    document.body.classList.add('viewing');
    this.d.campus.slice(null, null); this.d.campus.showFloorUnits(null, null);
    this.d.context.real(true); this.d.context.clear.value = 0; w.shadows();
    w.controls.enabled = false;
    const p = this.pose();
    if (first) { this.fov0 = w.camera.fov; this.hud.classList.remove('hidden'); this.listen(); }
    this.renderView(); this.viewLabs(); this.d.sync();
    this.yaw = Math.atan2(p.look.x - p.pos.x, p.look.z - p.pos.z); this.pitch = -0.1;
    const dir = u.flat.views[this.vi].dir;
    if (/Garden/.test(u.flat.tag) && (dir === 'W' && p.pos.x > 12 || dir === 'S' && p.pos.z < -5 && p.pos.x < 12 || dir === 'N' && p.pos.z > 5 && p.pos.x < 12)) {   // garden flats open on the garden, not on the wall opposite
      const far = new THREE.Vector3(p.pos.x > 12 ? 2 : p.pos.x > -14 ? -33 : 6, 0, 0).sub(p.pos);
      this.yaw = Math.atan2(far.x, far.z); this.pitch = Math.max(-0.82, Math.atan2(far.y, Math.hypot(far.x, far.z)));
    }
    if (first && w.night < 0.5) this.d.light(10.8);
    const out = p.look.clone().sub(p.pos).setY(0).normalize();
    this.flying = true;
    // come down past the parapet, never through the building opposite
    const top = p.pos.clone().addScaledVector(out, 4.5).setY(first ? 56 : p.pos.y + 1.5);
    await w.flyTo(top, p.pos.clone().addScaledVector(out, 40).setY(Math.min(p.pos.y, 30)), first ? 1.9 : 0.7, 'power2.inOut');
    if (this.view !== u) return;
    const s = { k: 0 }, a = w.camera.position.clone(), q0 = w.camera.quaternion.clone();
    this.aim(); const q1 = w.camera.quaternion.clone(); w.camera.quaternion.copy(q0);
    await new Promise<void>((res) => gsap.to(s, { k: 1, duration: 1.5, ease: 'power2.inOut', onUpdate: () => { w.camera.position.lerpVectors(a, p.pos, s.k); w.camera.quaternion.slerpQuaternions(q0, q1, s.k); w.camera.fov = THREE.MathUtils.lerp(this.fov0, this.wide(), s.k); w.camera.updateProjectionMatrix(); w.touch(); }, onComplete: () => res() }));
    this.flying = false;
    if (first) this.d.hint(tx('Drag to look around. Change the floor on the right.', 'આજુબાજુ જોવા ખેંચો. જમણી બાજુ માળ બદલો.', 'चारों ओर देखने के लिए खींचें। दाईं ओर मंज़िल बदलें।'), 5000);
  }
  private flying = false;
  private wide() { return innerWidth < innerHeight ? 74 : 58; }
  private pose() { const p = this.d.campus.balconyPose(this.view!, this.vi); const [dx, dy] = DIR_VEC[p.dir as Dir]; p.pos.add(toV(dx * 1.0, dy * 1.0)); return p; }
  private aim() {
    const c = this.d.world.camera, d = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    c.up.set(0, 1, 0); c.lookAt(c.position.clone().add(d)); this.d.world.controls.target.copy(c.position).addScaledVector(d, 30); this.d.world.touch(300);
  }
  private listen() {
    const cv = this.d.world.canvas; let last: { x: number; y: number } | null = null;
    const dn = (e: PointerEvent) => { last = { x: e.clientX, y: e.clientY }; };
    const mv = (e: PointerEvent) => { if (!last || this.flying) return; const k = 0.0042 * (this.d.world.camera.fov / 58); this.yaw += (e.clientX - last.x) * k; this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - last.y) * k, -1.1, 0.7); last = { x: e.clientX, y: e.clientY }; this.aim(); };
    const up = () => (last = null);
    const ky = (e: KeyboardEvent) => { if (document.body.classList.contains('presenting')) return; if (e.key === 'Escape') { e.stopImmediatePropagation(); this.leaveView(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); this.floor(this.view!.floor + (e.key === 'ArrowUp' ? 1 : -1)); } };
    cv.addEventListener('pointerdown', dn); addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('keydown', ky, true);
    this.off = () => { cv.removeEventListener('pointerdown', dn); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('keydown', ky, true); };
  }
  private floor(f: number) {
    f = THREE.MathUtils.clamp(Math.round(f), 1, SITE.floors);
    const u = UNITS.find((x) => x.tower === this.view!.tower && x.floor === f && x.flat.no === this.view!.flat.no); if (!u || u === this.view) return;
    this.view = u; const p = this.pose(), c = this.d.world.camera;
    gsap.killTweensOf(c.position); gsap.to(c.position, { x: p.pos.x, y: p.pos.y, z: p.pos.z, duration: 0.9, ease: 'power2.out', onUpdate: () => { if (!this.flying) this.aim(); } });
    this.renderView(); this.d.sync();
  }
  private renderView() {
    const u = this.view!, v = u.flat.views[this.vi], sun = this.hoursFor(u, 0), night = this.d.world.night > 0.5;
    this.hud.innerHTML = `<div class="vh-top panel"><div><h3>${u.id}</h3><small>${tx(`Floor ${u.floor}`, `${u.floor}મો માળ`, `${u.floor}वीं मंज़िल`)}, ${L(DIR3[v.dir])}, ${L(VIEW3[v.label] ?? v.label)}</small></div><button class="btn sm" id="vhX">${icon('x')}${t('close')}</button></div>
      <div class="vh-fl panel"><button class="fab" id="vhU" aria-label="${tx('Floor up', 'ઉપરનો માળ', 'ऊपर की मंज़िल')}">+</button><b>${u.floor}</b><input type="range" min="1" max="14" step="1" value="${u.floor}" aria-label="${t('floor')}"><button class="fab" id="vhD" aria-label="${tx('Floor down', 'નીચેનો માળ', 'नीचे की मंज़िल')}">−</button></div>
      <div class="vh-bot panel">${u.flat.views.length > 1 ? `<div class="seg3">${u.flat.views.map((x, i) => `<button data-v="${i}" class="${i === this.vi ? 'on' : ''}">${L(DIR3[x.dir])}</button>`).join('')}</div>` : ''}
        <button class="btn sm" id="vhN">${icon(night ? 'sun' : 'moon')}${night ? tx('Day', 'દિવસ', 'दिन') : tx('Evening', 'સાંજ', 'शाम')}</button><span class="vh-s">${icon('sun')}${tx('Winter sun', 'શિયાળામાં તડકો', 'सर्दी में धूप')}: <b>${hoursTxt(sun)}</b></span></div>`;
    const q = <E extends HTMLElement>(s: string) => this.hud.querySelector<E>(s)!;
    q('#vhX').onclick = () => this.leaveView(); q('#vhU').onclick = () => this.floor(u.floor + 1); q('#vhD').onclick = () => this.floor(u.floor - 1);
    q<HTMLInputElement>('input').oninput = (e) => this.floor(+(e.target as HTMLInputElement).value);
    q('#vhN').onclick = () => { const o = { h: this.d.world.hour }; gsap.to(o, { h: night ? 10.8 : this.d.evening, duration: 2.2, ease: 'power2.inOut', onUpdate: () => this.d.setHour(o.h), onComplete: () => this.view && this.renderView() }); };
    this.hud.querySelectorAll<HTMLElement>('[data-v]').forEach((b) => (b.onclick = () => void this.openView(this.view!, +b.dataset.v!)));
  }
  private viewLabs() {
    this.clearLabs();
    const named: [T3, number, number, number][] = [[{ en: '100 ft road', gu: '100 ફૂટ રોડ', hi: '100 फुट रोड' }, 58, 1, 0], [{ en: 'Garden', gu: 'ગાર્ડન', hi: 'गार्डन' }, gx, 1, 0], [{ en: 'Outer Ring Road', gu: 'આઉટર રિંગ રોડ', hi: 'आउटर रिंग रोड' }, 325, 8, 40]];
    for (const [n, x, y, z] of named) { const e = document.createElement('div'); e.className = 'plab view'; e.innerHTML = `<span class="pc"><b>${L(n)}</b></span><i></i>`; this.add(e, new THREE.Vector3(x, y, z), 60); }
  }
  leaveView(back = true) {
    const u = this.view; if (!u) return;
    this.view = null; this.off?.(); this.off = undefined; this.flying = false;
    document.body.classList.remove('viewing'); this.hud.classList.add('hidden'); this.clearLabs();
    const w = this.d.world, c = w.camera; gsap.killTweensOf(c.position); w.stopFlight();
    c.fov = this.fov0; c.updateProjectionMatrix(); w.controls.enabled = true;
    this.d.context.real(false); this.d.context.clear.value = 25; w.shadows();
    if (w.night < 0.5) this.d.light(this.d.morning);
    if (back) this.d.back(u);
  }

  // ------------------------------------------------------------------ labels pinned in the 3D view
  private add(el: HTMLElement, p: THREE.Vector3, pr: number) { el.style.visibility = 'hidden'; this.layer.appendChild(el); this.labs.push({ el, p, pr }); this.labs.sort((a, b) => b.pr - a.pr); this.d.world.touch(); }
  private clearLabs() { this.labs.forEach((l) => l.el.remove()); this.labs = []; }
  private v3 = new THREE.Vector3();
  /** labels stay clear of the top bar and the floating buttons */
  private keep: { t: number; b: number[][] } = { t: 0, b: [] };
  private keepOut() {
    const now = performance.now();
    if (now - this.keep.t > 400) this.keep = { t: now, b: ['#top', '#dock'].map((q) => $(q)?.getBoundingClientRect()).filter((r) => r && r.width > 0).map((r) => [r.left, r.top, r.right, r.bottom]) };
    return this.keep.b.slice();
  }
  private tick(dt: number) {
    const w = this.d.world;
    if (this.active === 'place') { this.region.tick(dt, w.camera.position.distanceTo(w.controls.target)); if (this.sel) w.touch(120); }
    if (!this.labs.length) return;
    const W = innerWidth, H = innerHeight, boxes: number[][] = this.keepOut(), lay = document.body.classList;
    const hide = lay.contains('touring') || lay.contains('opening');
    for (const l of this.labs) {
      this.v3.copy(l.p).project(w.camera);
      const x = (this.v3.x * 0.5 + 0.5) * W, y = (-this.v3.y * 0.5 + 0.5) * H, ok = !hide && this.v3.z < 1 && this.v3.z > -1 && x > 6 && x < W - 6 && y > 70 && y < H - 20;
      if (!ok) { l.el.style.visibility = 'hidden'; continue; }
      const full = l.el.dataset.w ? +l.el.dataset.w : 0; if (!full) { l.el.classList.remove('mini'); l.el.dataset.w = String(l.el.offsetWidth || 120); }
      const ww = +l.el.dataset.w!, hh = 46; let bx = [x - ww / 2, y - hh - 12, x + ww / 2, y - 4];
      const hit = (b: number[]) => boxes.some((q) => b[0] < q[2] + 4 && b[2] > q[0] - 4 && b[1] < q[3] + 2 && b[3] > q[1] - 2);
      let mini = false;
      if (hit(bx)) { mini = true; bx = [x - 17, y - 44, x + 17, y - 4]; }
      if (mini && hit(bx)) { l.el.style.visibility = 'hidden'; continue; }
      boxes.push(bx); l.el.classList.toggle('mini', mini); l.el.style.visibility = '';
      const shift = mini ? 0 : Math.max(ww / 2 + 6 - x, 0) + Math.min(W - ww / 2 - 6 - x, 0);
      l.el.style.setProperty('--sx', `${shift.toFixed(0)}px`);
      l.el.style.transform = `translate(-50%,-100%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    }
  }
  hash() { return this.view ? `#/view/${this.view.id}/${this.vi}` : this.active ? `#/${{ place: 'surroundings', amen: 'amenities', sun: 'sunlight' }[this.active]}${this.sel ? '/' + this.sel : ''}` : ''; }
}
/** official Google Maps link: Street View standing in front of the gate */
export const streetView = () => 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=21.23184,72.91392&heading=270&pitch=12&fov=90';
