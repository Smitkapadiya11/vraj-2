import './net';
import './styles.css';
import './lens.css';
import './signature.css';
import * as THREE from 'three';
import gsap from 'gsap';
import { Q, TIER, RECOVERED, stepDown } from './quality';
import { release } from './scene/tex';
import { World, IS_MOBILE } from './scene/World';
import { PhotoWalk } from './scene/PhotoWalk';
import { Campus, toV, STATUS_COLOR } from './scene/Campus';
import { Ground } from './scene/Ground';
import { Context } from './scene/Context';
import { Trees } from './scene/Trees';
import { loadSkyVis, skyLit } from './scene/SkyLight';
import { Interior } from './scene/Interior';
import { Walkthrough } from './scene/Walkthrough';
import { RealView, type TourNode } from './scene/RealView';
import { buildLandmarks } from './scene/Landmarks';
import { PhotoOrbit, type Kind as PhotoKind } from './scene/PhotoOrbit';
import { SITE, PROJECT, PLANS, GALLERY, SAMPLE_FLAT, PLAN_IMG } from './data/project';
import { UNITS, UNIT_BY_ID, TOWERS, DIR_NAME, unitsOf, type Unit } from './data/units';
import { t, tx, sqft, typ, setLang, getLang, onLang, type Lang } from './ui/i18n';
import { L, DIR3, TAG3, room, viewBit, PROJECT_NAME, PLACE, ADDRESS, CAT3, GAL3, ROLE3, ABOUT, HIGHLIGHTS3, AMENITIES3, SPECS_EXT3, SPECS_INT3, NEARBY3, TOUR3 } from './data/i18nContent';
import { SITE_PHOTOS, SET_INFO, photoSrc, type SitePhoto } from './data/sitePhotos';
import { icon } from './ui/icons';
import { sales } from './sales/store';
import { initSales, closeConsole as sales_closeConsole, cardSalesHtml, cardActsHtml, bindCardSales, unitExtra, floorExtra, waRef, trackOpen, demoItems, startTour } from './sales/ui';
import { lakhTxt } from './sales/pricing';
import { saveOffline, offlineReady } from './offline';
import { Lens, streetView, hoursTxt, sunHours } from './ui/lens';
import { ver } from './ver';
import { Shell } from './ui/shell';

// ------------------------------------------------------------------ setup
// Where .glb models are stored as hosted blobs (e.g. a sandboxed demo host), index.html maps their paths to blob urls.
const ASSET_MAP = (window as unknown as { __ASSET_MAP?: Record<string, string> }).__ASSET_MAP;
if (ASSET_MAP) THREE.DefaultLoadingManager.setURLModifier((u) => { const k = Object.keys(ASSET_MAP).find((x) => u.includes(x)); return k ? ASSET_MAP[k] : u; });
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const canvas = $<HTMLCanvasElement>('#c');
const world = new World(canvas);
const campus = new Campus(world);
const ground = new Ground(Math.min(Q.aniso, world.renderer.capabilities.getMaxAnisotropy()), IS_MOBILE, () => world.touch());
world.scene.add(ground.group);
const context = new Context();
world.scene.add(context.group);
world.onTick(() => context.look(world.controls.target));
const trees = new Trees();
world.scene.add(trees.group);
world.scene.add(buildLandmarks());
const interior = new Interior(world, $('#roomLabels'));
interior.onRoom = (id) => document.querySelectorAll<HTMLElement>('#chips .chip').forEach((c) => { const on = c.dataset.r === id; c.classList.toggle('on', on); if (on) c.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); });
const walk = new Walkthrough(world);
walk.hooks = {
  label: (n) => room(n),
  onExit: () => closeOverlayMode(),
  unitName: (u) => `${u.id} · ${typ(u.type)}`,
  onPhotos: () => openSampleFlat(),
  enquireHref: () => waLink(undefined, tx(' I just walked through the sample flat in 3D.', ' મેં હમણાં જ સેમ્પલ ફ્લેટ 3Dમાં જોયો.', ' मैंने अभी सैंपल फ्लैट 3D में देखा।')),
  t: (k) => ({ realNote: t('wRealNote'), back3d: t('wBack3d'), loadFail: t('wLoadFail'), retry: t('wRetry'), clickLook: t('wClickLook'), rooms: t('wRooms'), balcony: t('wBalcony'), entrance: t('wEntrance'), exit: t('close'), enquire: t('enquire'), photo: t('wPhoto'),
    loading: t('walkLoading'), hintDesk: t('wHintDesk'), hintTouch: t('wHintTouch'), title: t('sampleFlat') }[k]),
};
// Photoreal HD walk-in: the 19 sample-flat photographs, stepped through like a game; the 3D model stays one tap away
const photoWalk = new PhotoWalk();
photoWalk.hooks = {
  onExit: () => closeOverlayMode(),
  on3D: () => { photoWalk.close(); world.paused = false; void openWalk(); },
  enquireHref: () => waLink(undefined, tx(' I just walked through the sample flat online.', ' મેં હમણાં જ સેમ્પલ ફ્લેટ ઓનલાઇન જોયો.', ' मैंने अभी सैंपल फ्लैट ऑनलाइन देखा।')),
  roomName: room,
  viewName: viewBit,
};
const realView = new RealView(world);
// photoreal orbit (pre-rendered Cycles frames); falls back to live 3D when the renders aren't deployed
const orbit = new PhotoOrbit(document.body);
let photoPref = false;
orbit.statusOf = (id) => UNIT_BY_ID.get(id)?.status ?? 'available';

orbit.onPick = (id) => {
  if (id) { selectUnit(id); return; }
  if (S.unit) { S.unit = null; S.mode = S.tower ? 'tower' : 'campus'; orbit.focus(null); syncPhoto(); renderCtx(); renderCard(); syncHash(); }
};
const ptip = document.createElement('div');
ptip.className = 'ptip hidden';
document.body.appendChild(ptip);
orbit.onHover = (id, x, y) => {
  if (!id) { ptip.classList.add('hidden'); return; }
  const u = UNIT_BY_ID.get(id);
  if (!u) return;
  ptip.innerHTML = `<b>${u.id}</b>, ${t('floor')} ${u.floor} <span class="dot ${u.status}"></span> ${t(u.status)}`;
  ptip.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
  ptip.classList.remove('hidden');
};
function photoActive() { return photoPref && orbit.ready && ['campus', 'tower', 'unit'].includes(S.mode) && !touring; }
function syncPhoto() {
  const on = photoActive();
  if (on && !orbit.active) orbit.open();
  if (!on && orbit.active) orbit.close();
  world.paused = on;
  document.body.classList.toggle('photo', on);
  if (on) {
    orbit.tintAll = !S.tower;
    orbit.tintTower = S.tower;
    orbit.tintFloor = S.floor;
    orbit.selected = S.unit;
  }
}

type Mode = 'campus' | 'tower' | 'unit' | 'balcony' | 'interior';
let homesPicked = false;   // the visitor chose the Flats tab (desktop shows the panel either way)
const S = { mode: 'campus' as Mode, tower: null as string | null, floor: null as number | null, unit: null as string | null, view: 0, hover: null as string | null };
const shortlist = new Set<string>(JSON.parse(safeGet('vp-short') || '[]'));
function safeGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

const MORNING = World.morningHour(10), EVENING = 19.6;      // first light rakes across the road and garden faces; dusk lights the windows
const narrow = () => innerWidth <= 900;
const CAMPUS_TARGET = new THREE.Vector3(6, 25, 2);
const CAMPUS_POS = IS_MOBILE && innerWidth < innerHeight ? new THREE.Vector3(192, 34, 118) : new THREE.Vector3(156, 15, 62);
const CLEAR = 30;      // metres around the camera kept free of neighbouring buildings while a tower is open (those in the way sink by themselves)
const GH = SITE.groundH, FH = SITE.floorH, NF = SITE.floors;
const fmtINR = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const lakh = (n: number) => lakhTxt(n / 1e5);
const fmtHour = (h: number) => { const H = Math.floor(h), m = Math.round((h - H) * 60); const hh = ((H + 11) % 12) + 1; return `${hh}:${String(m).padStart(2, '0')} ${H < 12 ? 'AM' : 'PM'}`; };

// ------------------------------------------------------------------ loader / intro
const ldText = $('#ldText'), enterBtn = $('#enterBtn');
const elev = (window as unknown as { __elev?: (p: number) => void }).__elev ?? (() => undefined);
const HOLD = new URLSearchParams(location.search).has('present');   // presenter link: wait on the title screen until the speaker is ready
world.camera.position.copy(CAMPUS_POS);
world.controls.target.copy(CAMPUS_TARGET);
let loaded = false, failed = false;
function ldLine() {
  ldText.textContent = failed ? tx('The 3D model did not load. Check the connection and reload.', '3D મોડેલ લોડ ન થયું. ઇન્ટરનેટ તપાસી પેજ ફરી ખોલો.', '3D मॉडल लोड नहीं हुआ। इंटरनेट जाँचकर पेज फिर खोलें।')
    : loaded ? tx('6 towers, 336 homes, Sarthana, Surat', '6 ટાવર, 336 ઘર, સરથાણા, સુરત', '6 टावर, 336 घर, सरथाणा, सूरत') : t('loading');
  enterBtn.textContent = failed ? t('wRetry') : t('enter');
}
loadSkyVis(() => world.touch());
campus.load((p) => elev(p * 0.94)).then(async () => {
  skyLit(world.scene);
  campus.setNight(world.night); campus.setLight(world.sun.color, world.sun.intensity, world.night);
  await world.prepare();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));      // two real frames behind the loader: shapes and shadows are on the graphics card
  loaded = true;
  elev(1);
  buildTowerLabels();
  setTimeout(() => { lens.warm(); void world.prepareRest(); }, 1200);
  enterBtn.classList.add('on');
  ldLine();
  const startFromHash = location.hash.length > 2 || RECOVERED;
  enterBtn.onclick = () => { if (!HOLD) { enter(startFromHash); return; } entered = true; $('#loader').classList.add('done'); startTour(); };
  // straight in: nobody should wait on a finished loader (before, the visitor waited 4.5 s here unless they found the button)
  if (!HOLD) setTimeout(() => { if (!entered) enter(startFromHash); }, RECOVERED ? 300 : 120);
}).catch((e) => {
  console.error(e);
  failed = true; ldLine();
  enterBtn.classList.add('on');
  enterBtn.onclick = () => location.reload();
});

let entered = false;
async function enter(fromHash: boolean) {
  if (entered) return;
  entered = true;
  if (fromHash) { $('#loader').classList.add('done'); document.body.classList.remove('opening'); route(); return; }
  await opening();
  warmFeatures();
  if (S.mode !== 'campus' || S.tower || touring) return;
  hint(t('tapTower'));
}

/** After the visitor is in: quietly fetch what the next taps will need (sample-flat photos, the real balcony view, the 3D flat),
 *  one after another at low priority, so those features open at once instead of showing a loader. Skipped on data-saver / 2G. */
let warmed = false;
function warmFeatures() {
  if (warmed) return;
  warmed = true;
  const net = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (net?.saveData || /2g/.test(net?.effectiveType ?? '')) return;
  const idle = (f: () => void, ms: number) => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 3000 }) : f()), ms);
  const img = (u: string) => new Promise<void>((r) => { const i = new Image(); i.decoding = 'async'; i.onload = i.onerror = () => r(); i.src = u; });
  const get = (u: string) => fetch(u).then((r) => r.blob()).then(() => undefined, () => undefined);
  idle(async () => {
    await campus.warm('A'); await campus.warm('C'); await campus.warm('B');
    await img(BALCONY.src); void get;
  }, 2500);
}

/** The opening: an empty plot at first light, then six towers build themselves floor by floor while the camera rises to meet them. */
let opener: gsap.core.Timeline | null = null;
function opening(force = false) {
  const ttl = $('#title');
  ttl.querySelector('b')!.textContent = L(PROJECT_NAME);
  ttl.querySelector('span')!.textContent = tx('6 towers, 14 floors, 336 homes in Sarthana, Surat', '6 ટાવર, 14 માળ, 336 ઘર, સરથાણા, સુરત', '6 टावर, 14 मंज़िलें, 336 घर, सरथाणा, सूरत');
  document.body.classList.add('opening');
  world.stopFlight();
  opener?.kill();
  const from = new THREE.Vector3(60, 6.5, 112), fromT = new THREE.Vector3(8, 19, 4);      // standing on the 100 ft road
  world.camera.position.copy(from); world.controls.target.copy(fromT);
  world.controls.enabled = false;
  frameView(true);
  return new Promise<void>((res) => {
    const end = () => {
      clearTimeout(cap);
      removeEventListener('pointerdown', skip); removeEventListener('keydown', skip);
      opener = null;
      campus.settle();
      world.camera.position.copy(CAMPUS_POS); world.controls.target.copy(CAMPUS_TARGET);
      world.controls.enabled = !touring;
      gsap.set(ttl, { opacity: 0 });
      document.body.classList.remove('opening');
      lastInteract = Date.now();
      frameView();
      res();
    };
    const cap = setTimeout(() => { if (opener) { opener.kill(); end(); } }, 5500);      // a slow device never waits longer than this for the film
    const skip = () => { if (opener && opener.time() > 0.25) { opener.kill(); end(); } };
    $('#loader').classList.add('done');
    // the film plays on the first visit; after that the visitor lands on the project at once
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { end(); return; }
    if (!force) {      // the project simply stands there on the horizon; the camera leans in and then drifts round it
      campus.settle(); document.body.classList.remove('opening');
      const far = CAMPUS_POS.clone().sub(CAMPUS_TARGET).multiplyScalar(1.22).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.10).add(CAMPUS_TARGET), q = { k: 0 };
      world.controls.target.copy(CAMPUS_TARGET); world.camera.position.copy(far); world.camera.lookAt(CAMPUS_TARGET);
      opener = gsap.timeline({ onComplete: () => { end(); if (!touring) shell.orbit(-0.022); } }).to(q, { k: 1, duration: 3.2, ease: 'power2.out', onUpdate: () => { world.camera.position.lerpVectors(far, CAMPUS_POS, q.k); world.camera.lookAt(CAMPUS_TARGET); world.touch(400); } });
      addEventListener('pointerdown', skip); addEventListener('keydown', skip);
      return;
    }
    const k = { r: 0, c: 0 };
    campus.rise(0);
    opener = gsap.timeline({ onComplete: end })      // 3.6 s in all (was 6.7 s)
      .to(k, { r: 1, duration: 2.6, ease: 'none', onUpdate: () => campus.rise(k.r) }, 0.2)
      .to(k, { c: 1, duration: 3.6, ease: 'power2.inOut', onUpdate: () => {
        // rise in an arc around the corner of the site
        const a = k.c;
        world.camera.position.lerpVectors(from, CAMPUS_POS, a);
        world.camera.position.y += Math.sin(a * Math.PI) * 12;
        world.controls.target.lerpVectors(fromT, CAMPUS_TARGET, a);
        world.camera.lookAt(world.controls.target);
      } }, 0.2)
      .fromTo(ttl, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.8, ease: 'power3.out' }, 1.0)
      .to(ttl, { opacity: 0, duration: 0.5 }, 3.1);
    addEventListener('pointerdown', skip); addEventListener('keydown', skip);
  });
}

/** keep the towers in the middle of the space that the panels leave free */
function frameView(center = false) {
  let dx = 0, dy = 0, zoom = 1;
  if (!center && !touring && !opener && !lens.view && (S.mode === 'campus' || S.mode === 'tower' || S.mode === 'unit')) {
    const open = (q: string) => { const e = $(q); if (q === '#ctx' && document.body.classList.contains('nopanel')) return null; return !e.classList.contains('hidden') && !e.classList.contains('min') ? e : null; };
    const c = open('#ctx'), k = open('#card');
    const show = document.body.classList.contains('presenting');
    if (innerHeight <= 520 && innerWidth <= 1000) { if (c || k) dx = -Math.min(330, innerWidth * 0.44) / 2; }
    else if (narrow()) { const h = (k ?? c)?.offsetHeight ?? 0; if (h) dy = -(h + 10) / 2; if (h && S.mode === 'campus') { zoom = 0.78; dy += 46; } }
    else dx = ((c ? 360 : 0) - (document.body.classList.contains('ai-open') ? 420 : k ? 388 : 0)) / 2;
    if (show) { dy = Math.min(dy, 0) - innerHeight * 0.08; if (document.getElementById('finale') && !narrow()) dx = -innerWidth * 0.12; }
  }
  world.shift(dx, dy, zoom);
}
addEventListener('resize', () => frameView());
addEventListener('vp:chat', () => frameView());

// ------------------------------------------------------------------ chrome (mobile-first: one bottom tab bar)
function activeTab() {
  if (touring) return 'explore';
  if (S.mode === 'balcony' || S.mode === 'interior') return 'balcony';
  if ($('#modal').classList.contains('on')) return modalTab;
  // desktop keeps the panel open as part of exploring: Flats lights up only once the visitor picks homes
  if (lens.active === 'place') return 'place';
  if (lens.active) return 'explore';
  if (narrow() && S.unit && !$('#card').classList.contains('hidden')) return 'homes';      // a flat picked from Flats keeps Flats lit
  return ctxOpen && (IS_MOBILE || homesPicked || !!S.tower) ? 'homes' : 'explore';
}
let modalTab = '';
function renderTabs() {
  const tabs: [string, string, string, () => void][] = [
    ['explore', 'cube', t('tabExplore'), () => { closeModal(); stopTour(); homesPicked = false; goCampus(); if (IS_MOBILE && ctxOpen) setCtxOpen(false); else renderTabs(); }],
    ['homes', 'building', t('tabHomes'), () => { stopTour(); if ($('#modal').classList.contains('on')) closeModal(); if (S.mode === 'balcony' || S.mode === 'interior') closeOverlayMode(); if (lens.active) goCampus(); if (narrow() && S.unit && !$('#card').classList.contains('hidden')) { document.getElementById('cardX')?.click(); homesPicked = true; setCtxOpen(true); return; } const lit = activeTab() === 'homes'; homesPicked = !lit; setCtxOpen(!lit); }],
    ['balcony', 'door', t('tabBalcony'), () => { closeModal(); openWalk('door'); }],
    ['place', 'pin', tx('Location', 'લોકેશન', 'लोकेशन'), () => { closeModal(); stopTour(); lens.open('place'); }],
    ['more', 'menu', t('tabMore'), () => { stopTour(); openMore(); }],
  ];
  const el = $('#tabs');
  const on = activeTab();
  el.innerHTML = tabs.map(([k, ic, lb]) => `<button data-k="${k}" class="${k === on ? 'on' : ''}" ${k === on ? 'aria-current="true"' : ''}>${icon(ic)}<span>${lb}</span></button>`).join('');
  el.querySelectorAll<HTMLElement>('button').forEach((b, i) => (b.onclick = () => { $('#guide').classList.add('hidden'); tabs[i][3](); }));
  $('#enqTop').innerHTML = `${icon('wa')}<span>${t('enquire')}</span>`;
  $('#enqTop').setAttribute('aria-label', t('enquire'));
  $('#tourSkip').innerHTML = `${icon('stop')}${t('stopTour')}`;
  lens.renderBar(S.mode === 'campus' || S.mode === 'tower');
}
$('#enqTop').onclick = () => openEnquiry();
function renderBrand() {
  $('.brand b').textContent = L(PROJECT_NAME);
  $('.brand small').textContent = L(PLACE);
  $('#lang').querySelectorAll<HTMLElement>('button').forEach((b) => { const on = b.dataset.l === getLang(); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
}
$('#lang').querySelectorAll<HTMLElement>('button').forEach((b) => (b.onclick = () => setLang(b.dataset.l as Lang)));
onLang(() => { if (TOUR) for (const id in TOUR) TOUR[id].label = t(`room_${id}` as Parameters<typeof t>[0]); if ($('#modal').classList.contains('on')) closeModal(); if (!$('#guide').classList.contains('hidden')) showGuide(); renderAll(); lens.relabel(); });

// ------------------------------------------------------------------ surroundings, amenities, sunlight, and the view from any flat
const lens = new Lens({
  world, campus, context, ground, narrow, morning: MORNING, evening: EVENING,
  home: (fly) => { if (S.mode === 'balcony') exitBalcony(); if (S.mode === 'interior') closeInside(); resetCampus(fly); }, panel: () => { if (entered) renderCtx(); }, tabs: () => renderTabs(), openPanel: (v) => setCtxOpen(v),
  setHour: (h) => setHour(h), hint, frame: () => frameView(), sync: () => syncHash(),
  light: (h) => glideHour(h, 1.4),
  ar: () => void openAR(),
  back: (u) => { S.tower = null; S.floor = null; selectUnit(u.id); },
});
/** the overview with nothing selected, with or without moving the camera */
function resetCampus(fly: boolean) {
  stopTour();
  trackOpen(null); orbit.focus(null); realView.close();
  context.clear.value = 25;
  if (S.mode === 'balcony') exitBalcony();
  if (S.mode === 'interior') closeInside();
  Object.assign(S, { mode: 'campus', tower: null, floor: null, unit: null });
  campus.slice(null, null); campus.showFloorUnits(null, null);
  if (fly && !photoActive()) world.flyTo(CAMPUS_POS, CAMPUS_TARGET, 2.2);
  renderAll();
}

// two small floating controls: day/night and reset
function renderDock() {
  const d = $('#dock');
  d.innerHTML = `<button class="fab" id="dayNight" title="${t('dayNight')}" aria-label="${t('dayNight')}">${icon(world.night > 0.5 ? 'sun' : 'moon')}</button>
    <button class="fab" id="resetCam" title="${t('reset')}" aria-label="${t('reset')}">${icon('reset')}</button>
    <button class="fab hide-m" id="helpBtn" title="${t('howTo')}" aria-label="${t('howTo')}">${icon('help')}</button>`;
  if (photoActive()) {
    const ic: Record<PhotoKind, string> = { day: 'sun', sunset: 'sun', night: 'moon' };
    $('#dayNight').innerHTML = icon(ic[orbit.kind]) + (orbit.kind === 'sunset' ? '<i class="sunsetdot"></i>' : '');
    $('#dayNight').onclick = () => {
      const order: PhotoKind[] = ['day', 'sunset', 'night'];
      orbit.setKind(order[(order.indexOf(orbit.kind) + 1) % 3]);
      renderDock();
    };
    $('#resetCam').onclick = () => { stopTour(); goCampus(); orbit.spinTo(0); };
    $('#helpBtn').onclick = () => showGuide();
    d.classList.toggle('hidden', S.mode === 'balcony');
    return;
  }
  $('#dayNight').onclick = () => {
    glideHour((hourTo ?? world.hour) > 18.4 ? MORNING : EVENING, 2.6);
  };
  $('#resetCam').onclick = () => { stopTour(); if (S.mode === 'interior') { if (walk.active) walk.place('door'); else interior.overview(); } else if (S.mode === 'balcony') closeOverlayMode(); else if (lens.active) lens.open(lens.active); else goCampus(); };
  $('#helpBtn').onclick = () => { closeModal(); showGuide(); };
  d.classList.toggle('hidden', S.mode === 'balcony');
}
/** one clock: a new time of day always replaces the one still on its way, so day and night never fight */
let hourTo: number | null = null;
const hourTw = { h: 0 };
function glideHour(h: number, dur = 2.6) {
  gsap.killTweensOf(hourTw);
  hourTo = h; hourTw.h = world.hour;
  if (Math.abs(world.hour - h) < 0.02) { hourTo = null; return; }
  gsap.to(hourTw, { h, duration: dur, ease: 'power2.inOut', onUpdate: () => setHour(hourTw.h), onComplete: () => { hourTo = null; renderDock(); } });
}
function setHour(h: number, rerender = true) {
  world.setHour(h);
  campus.setNight(world.night); campus.setLight(world.sun.color, world.sun.intensity, world.night);
  context.setNight(world.night);
  const ht = document.getElementById('hourTxt');
  if (ht) ht.textContent = fmtHour(h);
  const hr = document.getElementById('hour') as HTMLInputElement | null;
  if (hr && Math.abs(+hr.value - h) > 0.01) hr.value = String(h);
  if (rerender && (world.night > 0.5) !== nightShown) renderDock();
  nightShown = world.night > 0.5;
  shell?.tick();
  document.body.classList.toggle('night', nightShown);   // the interface follows the light: platinum by day, ink after dark
}
let nightShown = false;

let hintTimer = 0;
function hint(msg: string, ms = 5000) {
  const h = $('#hint');
  h.textContent = msg;
  h.style.opacity = '1';
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => (h.style.opacity = '0'), ms);
}
function toast(msg: string) {
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = msg;
  document.body.appendChild(d);
  gsap.fromTo(d, { y: -10, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3 });
  setTimeout(() => gsap.to(d, { opacity: 0, duration: 0.4, onComplete: () => d.remove() }), 1800);
}

// ------------------------------------------------------------------ context panel
const towerInfo = (tw: string) => {
  const us = unitsOf(tw);
  const types = [...new Set(us.map((u) => u.type))].join(', ');
  return { avail: us.filter((u) => u.status === 'available').length, total: us.length, types };
};
let ctxOpen = false;
function setCtxOpen(v: boolean) {
  ctxOpen = v;
  const c = $('#ctx');
  c.style.transform = ''; c.style.opacity = '';   // CSS transition only: inline styles would pin the panel open
  c.classList.toggle('min', !v);
  renderTabs();
  frameView();
}
function ctxHandle() {
  const c = $('#ctx');
  c.querySelectorAll('.ctx-min').forEach((x) => x.remove());
  const h = document.createElement('button');
  h.className = 'ctx-min'; h.setAttribute('aria-label', t('close'));
  h.innerHTML = icon('back');
  h.onclick = () => setCtxOpen(false);
  c.prepend(h);
  c.classList.toggle('min', !ctxOpen);
}
for (const id of ['#ctx', '#card']) {
  const el = $(id);
  let y0 = 0, x0 = 0;
  el.addEventListener('touchstart', (e) => { y0 = el.scrollTop <= 0 ? e.touches[0].clientY : 0; x0 = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    const p = e.changedTouches[0];
    if (!y0 || !narrow() || p.clientY - y0 < 70 || Math.abs(p.clientX - x0) > 60) return;
    if (id === '#ctx') setCtxOpen(false); else document.getElementById('cardX')?.click();
  }, { passive: true });
}
function renderCtx() {
  queueMicrotask(() => { ctxHandle(); frameView(); });
  const c = $('#ctx');
  c.classList.remove('hidden');
  if (S.mode === 'balcony' || S.mode === 'interior') { c.classList.add('hidden'); return; }
  if (lens.panel(c)) return;
  if (!S.tower) {
    const av = UNITS.filter((u) => u.status === 'available').length;
    c.innerHTML = `
      <h2>${L(PROJECT_NAME)}</h2>
      <div class="muted sub-m">${tx('2 BHK homes on the 100 ft Sarthana–Gadhpur Road', 'સરથાણા-ગઢપુર 100 ફૂટ રોડ પર 2 BHK ઘર', 'सरथाणा-गढ़पुर 100 फुट रोड पर 2 BHK घर')}</div>
      <div class="facts"><div><b>6</b><span>${t('towersW')}</span></div><div><b>14</b><span>${tx('floors', 'માળ', 'मंज़िलें')}</span></div><div><b>336</b><span>${t('homesW')}</span></div><div><b>${av}</b><span>${t('available')}</span></div></div>
      <div id="ctx-body">
        <div class="step-l">${t('chooseTower')}</div>
        <div class="tower-grid">${TOWERS.map((tw) => { const i = towerInfo(tw); return `<button class="tower-card" data-t="${tw}" aria-label="${t('tower')} ${tw}"><b>${tw}</b><i class="fillbar" style="--v:${(i.avail / i.total) * 100}%"></i><span>${i.avail} ${tx('free', 'ખાલી', 'खाली')}</span><span class="ty">${t('type')} ${i.types}</span></button>`; }).join('')}</div>
        ${PROJECT.commercial.demoInventory ? `<div class="legend">${tx('Availability shown is sample data', 'ઉપલબ્ધતા નમૂના માટે છે', 'उपलब्धता नमूने के लिए है')}</div>` : ''}
      </div>`;
    c.querySelectorAll<HTMLElement>('.tower-card').forEach((b) => (b.onclick = () => selectTower(b.dataset.t!)));
    return;
  }
  const tw = S.tower;
  const i = towerInfo(tw);
  const floors = Array.from({ length: NF }, (_, k) => NF - k);
  const legend = `<div class="legend"><span><i class="dot available"></i>${t('available')}</span><span><i class="dot hold"></i>${t('hold')}</span><span><i class="dot sold"></i>${t('sold')}</span></div>`;
  c.innerHTML = `
    <div class="crumbs"><button id="crCampus">${tx('All towers', 'બધા ટાવર', 'सभी टावर')}</button>${S.floor ? ` › <button id="crTower">${t('tower')} ${tw}</button>` : ''}</div>
    <h2>${t('tower')} ${tw}${S.floor ? `, ${t('floor')} ${S.floor}` : ''}</h2>
    <div class="stat-row"><span>${t('type')} <b>${i.types}</b></span><span><b>${i.avail}</b> / ${i.total} ${t('available')}</span></div>
    <div id="ctx-body">
    ${S.floor ? `<div class="step-l">${t('chooseFlat')}</div>
      <div class="unit-list">${unitsOf(tw, S.floor).map((u) => `
        <button class="unit-item ${u.id === S.unit ? 'on' : ''}" data-u="${u.id}">
          <b>${u.id}</b><span class="st"><i class="dot ${u.status}"></i>${t(u.status)}</span>
          <small>${unitExtra(u)} · ${sqft(u.roomArea)}<br>${L(TAG3[u.tag])}</small>
        </button>`).join('')}</div>` : ''}
    <div class="step-l">${S.floor ? t('floorsRange') : t('chooseFloor')}</div>
    <div class="floor-list">${floors.map((f) => `<button class="floor-row ${f === S.floor ? 'on' : ''}" data-f="${f}" aria-label="${t('floor')} ${f}"><span class="n">${f}</span><span class="u">${unitsOf(tw, f).map((u) => `<i class="dot ${u.status}"></i>`).join('')}</span>${floorExtra(tw, f)}</button>`).join('')}</div>
    ${legend}
    </div>`;
  const ct = document.getElementById('crTower'); if (ct) ct.onclick = () => selectTower(tw);
  $('#crCampus').onclick = () => goCampus();
  c.querySelectorAll<HTMLElement>('.floor-row').forEach((b) => (b.onclick = () => selectFloor(+b.dataset.f!)));
  c.querySelectorAll<HTMLElement>('.unit-item').forEach((b) => (b.onclick = () => selectUnit(b.dataset.u!)));
  const on = c.querySelector('.unit-item.on') || c.querySelector('.floor-row.on');
  if (on) {
    if (narrow()) c.querySelectorAll<HTMLElement>('.unit-item.on, .floor-row.on').forEach((e) => { const p = e.parentElement!; p.scrollLeft = e.offsetLeft - p.offsetLeft - (p.clientWidth - e.offsetWidth) / 2; });
  }
}

// ------------------------------------------------------------------ unit card
function renderCard() {
  queueMicrotask(renderTabs);      // the lit tab depends on whether the flat card is open
  const c = $('#card');
  const u = S.unit ? UNIT_BY_ID.get(S.unit) : null;
  if (!u || S.mode === 'balcony' || S.mode === 'interior') { c.classList.add('hidden'); return; }
  c.classList.remove('hidden');
  if (narrow()) $('#ctx').classList.add('hidden');
  const P = PLANS[u.type], baths = P.rooms.filter((r) => r.kind === 'toilet').length, balc = P.rooms.some((r) => r.kind === 'balcony');
  c.scrollTop = 0;
  c.innerHTML = `
    <div class="cd-top"><small>${t('tower')} ${u.tower} · ${t('floor')} ${u.floor}</small><button id="cdFav" class="${shortlist.has(u.id) ? 'on' : ''}" aria-label="${tx('Shortlist', 'પસંદ કરો', 'पसंद करें')}">${icon('heart')}</button><button id="cardX" aria-label="${t('close')}">${icon('x')}</button></div>
    <div class="cd-h"><h3>${u.id}</h3><span><i class="dot ${u.status}"></i>${t(u.status)}</span></div>
    <p class="cd-s">2 BHK · ${typ(u.type)} · ${L(TAG3[u.tag])}</p>
    <button class="cd-plan" id="aPlan" style="background-image:url(${PLAN_IMG[u.type]})"><span class="pill">${t('floorPlan')}${icon('expand')}</span></button>
    <div class="cd-k"><div><small>${t('roomArea')}</small><b>${sqft(u.roomArea)}</b></div><div><small>${t('height')}</small><b>${u.heightM.toFixed(0)} ${tx('m', 'મીટર', 'मीटर')}</b></div></div>
    <div class="cd-go"><button class="pill cream" id="aTour">${tx('Step inside', 'અંદર જાઓ', 'अंदर जाएँ')}${icon('go')}</button><button class="pill round" id="aUp" aria-label="${tx('Floor up', 'ઉપરનો માળ', 'ऊपर की मंज़िल')}" ${u.floor >= NF ? 'disabled' : ''}>${icon('down')}</button><button class="pill round" id="aDn" aria-label="${tx('Floor down', 'નીચેનો માળ', 'नीचे की मंज़िल')}" ${u.floor <= 1 ? 'disabled' : ''}>${icon('down')}</button></div>
    <div class="cd-l"><button id="aView">${icon('eye')}${tx('Balcony view', 'બાલ્કનીનો નજારો', 'बालकनी का नज़ारा')}</button><button id="aCost">${icon('calc')}${t('costSheet')}</button><button id="aShare">${icon('share')}${t('share')}</button></div>
    <details class="cd-m"><summary>${tx('Price, visit and details', 'કિંમત, વિઝિટ અને વિગતો', 'कीमत, विज़िट और विवरण')}${icon('down')}</summary>
      ${cardSalesHtml(u)}${cardActsHtml(u)}
      <a class="btn wide wa" id="aWa" href="${waLink(u)}" target="_blank" rel="noopener">${icon('wa')}${t('whatsapp')}</a>
      ${u.tower === 'A' || u.tower === 'B' ? `<button class="btn wide" id="aBal">${icon('cam')}${t('balcony14')}</button>` : ''}
      <div class="kv">
        <div><small>${t('facing')}</small><b>${L(DIR3[u.facing])}</b></div>
        <div><small>${t('type')}</small><b>2 BHK, ${u.type}</b><small>${baths} ${tx('toilets', 'ટોઇલેટ', 'टॉयलेट')}${balc ? `, ${tx('balcony', 'બાલ્કની', 'बालकनी')}` : ''}</small></div>
        <div><small>${tx('Direct sun, winter', 'સીધો તડકો, શિયાળો', 'सीधी धूप, सर्दी')}</small><b>${hoursTxt(lens.hoursFor(u, 0))}</b></div>
        <div><small>${tx('Direct sun, summer', 'સીધો તડકો, ઉનાળો', 'सीधी धूप, गर्मी')}</small><b>${hoursTxt(lens.hoursFor(u, 2))}</b></div>
      </div>
    </details>`;
  const go = (d: number) => { const v = unitsOf(u.tower, u.floor + d).find((x) => x.no === u.no); if (v) selectUnit(v.id); };
  $('#aUp').onclick = () => go(1); $('#aDn').onclick = () => go(-1);
  $('#cdFav').onclick = () => { if (shortlist.has(u.id)) shortlist.delete(u.id); else shortlist.add(u.id); safeSet('vp-short', JSON.stringify([...shortlist])); $('#cdFav').classList.toggle('on', shortlist.has(u.id)); };
  bindCardSales(u);
  $('#cardX').onclick = () => { trackOpen(null); if (S.tower) selectTower(S.tower, S.floor, IS_MOBILE); };
  const ab = document.getElementById('aBal');
  if (ab) ab.onclick = () => void openBalconyView();
  $('#aTour').onclick = () => openWalk('door', u);
  $('#aView').onclick = () => void openWalk('balcony', u);      // out on the very balcony of this home
  $('#aPlan').onclick = () => openPlan(u);
  $('#aCost').onclick = () => openCost(u);
  $('#aShare').onclick = async () => {
    const url = location.href;
    try { if (navigator.share) await navigator.share({ title: `${L(PROJECT_NAME)} ${u.id}`, url }); else { await navigator.clipboard.writeText(url); toast(t('copied')); } } catch { /* cancelled */ }
  };
}
function waLink(u?: Unit, extra = '') {
  const msg = u
    ? tx(`Hello, I am interested in Vraj Platinum flat ${u.id} (Tower ${u.tower}, Floor ${u.floor}, 2 BHK Type ${u.type}). Please share price and availability.`,
      `નમસ્તે, મને વ્રજ પ્લેટિનમના ફ્લેટ ${u.id} (ટાવર ${u.tower}, માળ ${u.floor}, 2 BHK ટાઇપ ${u.type})માં રસ છે. કિંમત અને ઉપલબ્ધતા જણાવશો.`,
      `नमस्ते, मुझे व्रज प्लैटिनम के फ्लैट ${u.id} (टावर ${u.tower}, मंज़िल ${u.floor}, 2 BHK टाइप ${u.type}) में रुचि है। कृपया कीमत और उपलब्धता बताएँ।`) + extra
    : tx('Hello, I would like details of Vraj Platinum, Sarthana (2 BHK).', 'નમસ્તે, મને વ્રજ પ્લેટિનમ, સરથાણા (2 BHK)ની વિગતો જોઈએ છે.', 'नमस्ते, मुझे व्रज प्लैटिनम, सरथाणा (2 BHK) की जानकारी चाहिए।') + extra;
  const ref = waRef();
  return `https://wa.me/${PROJECT.phone.replace('+', '')}?text=${encodeURIComponent(msg + ref)}`;
}

// ------------------------------------------------------------------ navigation in 3D
function towerCam(tw: string, floor?: number | null) {
  const c = campus.towerCenter(tw);
  const out = new THREE.Vector3(c.x, 0, c.z).normalize();
  if (out.lengthSq() < 0.01) out.set(1, 0, 0);
  const side = new THREE.Vector3(-out.z, 0, out.x);
  const fy = floor ? GH + floor * FH : 26;
  const dist = floor ? (IS_MOBILE ? 46 : 33) : (IS_MOBILE ? 118 : 82);
  const pos = new THREE.Vector3(c.x, 0, c.z).addScaledVector(out, dist).addScaledVector(side, dist * 0.45);
  pos.y = floor ? fy + (IS_MOBILE ? 32 : 24) : 46;
  const target = new THREE.Vector3(c.x, floor ? fy - 2 : 22, c.z);
  return { pos, target };
}
function goCampus() {
  if (S.mode === 'balcony') exitBalcony();
  quitLens();
  resetCampus(true);
  if (ctxOpen && !homesPicked && !IS_MOBILE) setCtxOpen(false);      // back at the overview the picture is free of panels
  syncHash();
}
/** leave whichever way of looking is open, without moving the camera */
function quitLens() { if (S.mode === 'interior') { closeInside(); S.mode = 'campus'; renderHud(); } if (lens.view) lens.leaveView(false); if (lens.active) lens.close(false); }
function selectTower(tw: string, floor: number | null = null, panel = true) {
  stopTour();
  quitLens();
  if (!ctxOpen && panel) setCtxOpen(true);
  $('#ctx').scrollTop = 0;
  realView.close();
  context.clear.value = 25;
  if (S.mode === 'balcony') exitBalcony();
  if (S.mode === 'interior') closeInside();
  Object.assign(S, { mode: 'tower', tower: tw, floor, unit: null });
  context.clear.value = CLEAR;
  const best = floor ?? null;
  campus.slice(best ? tw : null, best);
  refreshFloor();
  if (photoActive()) { const bf = orbit.best[tw]; if (bf != null) orbit.spinTo(bf); orbit.focus(null); }
  else { const { pos, target } = towerCam(tw, floor); world.flyTo(pos, target, 2.0); }
  renderAll();
  syncHash();
}
function selectFloor(f: number) {
  if (!S.tower) return;
  S.floor = f; S.unit = null; S.mode = 'tower';
  $('#ctx').scrollTop = 0;
  campus.slice(S.tower, f);
  refreshFloor();
  if (!photoActive()) { const { pos, target } = towerCam(S.tower, f); world.flyTo(pos, target, 1.4, 'power2.inOut'); }
  syncPhoto();
  renderCtx(); renderCard(); rebuildUnitLabels(); syncHash();
}
function selectUnit(id: string) {
  stopTour();
  quitLens();
  realView.close();
  const u = UNIT_BY_ID.get(id);
  if (!u) return;
  if (S.tower !== u.tower || S.floor !== u.floor) {
    S.tower = u.tower; S.floor = u.floor;
    campus.slice(u.tower, u.floor);
  }
  S.unit = id; S.mode = 'unit';
  context.clear.value = CLEAR;
  trackOpen(id);
  refreshFloor();
  if (photoActive()) {
    syncPhoto();
    const bf = orbit.best[id];
    if (bf != null) orbit.spinTo(bf);
    orbit.focus(id);
    renderCtx(); renderCard(); syncHash();
    return;
  }
  const [x0, x1, y0, y1] = u.flat.rect, d = ({ N: [0, 1], S: [0, -1], E: [1, 0], W: [-1, 0] } as const)[u.facing], sd = u.flat.views[1] ? ({ N: [0, 1], S: [0, -1], E: [1, 0], W: [-1, 0] } as const)[u.flat.views[1].dir] : [d[1] * 0.4, -d[0] * 0.4];
  // look down into the open home from its balcony side, a little from the corner
  const c = toV((x0 + x1) / 2, (y0 + y1) / 2, GH + (u.floor - 1) * FH + 1), R = narrow() ? 27 : 23.5;
  const p = c.clone().add(new THREE.Vector3(d[0] * 0.72 + sd[0] * 0.42, 1.02, -(d[1] * 0.72 + sd[1] * 0.42)).normalize().multiplyScalar(R));
  world.flyTo(p, c, 2.2);
  renderHud(); renderCtx(); renderCard(); rebuildUnitLabels(); syncHash();
}
function refreshFloor() {
  campus.showFloorUnits(S.tower, S.floor, S.unit ?? undefined, S.hover ?? undefined);
}

// ------------------------------------------------------------------ the one real balcony view (14th floor, Tower A/B, road side)
const BALCONY = { src: IS_MOBILE ? './site/pano/vp360_A14_m.jpg' : './site/pano/vp360_A14.jpg', tower: 'A', floor: 14 };
const BAL_UNIT = UNITS.find((u) => u.tower === BALCONY.tower && u.floor === BALCONY.floor && u.flat.views.some((v) => v.dir === 'E'))!;
let balReturn: { unit: string | null; tower: string | null; floor: number | null } | null = null;
let TOUR: Record<string, TourNode> | null = null;
let tourJob: Promise<Record<string, TourNode> | null> | undefined;
const tourReady = () => (tourJob ??= fetch(ver(`./site/tour/tour.json`)).then((r) => (r.ok ? r.json() : null)).then((j) => {
  if (!j) return null;
  const rel = (x: string) => (x && x.startsWith('/') ? '.' + x : x);   // relative, so it also works inside a sandboxed host
  const base = rel(IS_MOBILE ? j.mobileBase : j.base);
  j.thumbBase = rel(j.thumbBase);
  TOUR = {};
  for (const [id, n] of Object.entries<{ label: string; hs: TourNode['hs'] }>(j.nodes)) {
    TOUR[id] = { id, label: t(`room_${id}` as Parameters<typeof t>[0]) || n.label, hs: n.hs, src: `${base}/${id}.jpg?v=${j.v}`, thumb: `${j.thumbBase}/${id}.jpg?v=${j.v}` };
  }
  // warm the first image so the balcony opens instantly
  new Image().src = TOUR.balcony?.thumb ?? '';
  return TOUR;
}).catch(() => null));
let tourAt = 'balcony';
realView.onNode = (id) => { tourAt = id; if (S.mode === 'balcony') { renderHud(); syncHash(); } };
async function openBalconyView(start = 'balcony') {
  stopTour();
  quitLens();
  if (S.mode === 'balcony') { if (TOUR) realView.goNode(start); return; }
  if (S.mode === 'interior') closeInside();
  balReturn = { unit: S.unit, tower: S.tower, floor: S.floor };
  S.mode = 'balcony';
  campus.slice(null, null);
  campus.showFloorUnits(null, null);
  renderAll();
  syncHash();
  // drone glides up to the 14th-floor road-side balcony, then the real photo takes over
  const vi = Math.max(0, BAL_UNIT.flat.views.findIndex((v) => v.dir === 'E'));
  const pose = campus.balconyPose(BAL_UNIT, vi);
  const out = pose.look.clone().sub(pose.pos).setY(0).normalize();
  const approach = pose.pos.clone().addScaledVector(out, 26).setY(pose.pos.y + 6);
  $('#balFade').classList.add('on');
  if (start === 'balcony' && !photoActive()) {
    await world.flyTo(approach, pose.pos, 2.0, 'power2.inOut');
    if (S.mode !== 'balcony') { $('#balFade').classList.remove('on'); return; }
    await world.flyTo(pose.pos, pose.look, 0.9, 'power1.in');
    if (S.mode !== 'balcony') { $('#balFade').classList.remove('on'); return; }
  }
  $('#balFade').classList.add('white');
  await new Promise((r) => setTimeout(r, 250));
  const tour = await tourReady();
  orbit.close();
  if (tour && tour[start]) await realView.openTour(tour, start);
  else await realView.open(BALCONY.src, 'sphere');
  $('#balFade').classList.remove('white', 'on');
  if (S.mode !== 'balcony') { realView.close(); return; }
  renderHud();
  hint(start === 'balcony' ? (IS_MOBILE ? `${t('lookAround')} · ${t('turnInside')}` : `${t('lookAround')} · ${t('turnInside')}`) : t('tapToWalk'), 5000);
}
function exitBalcony() {
  realView.close();
  world.controls.enabled = true;
  $('#balFade').classList.remove('white', 'on');
}
function closeInside() {
  if (photoWalk.active) { photoWalk.close(); walk.leaveImmersive(); }
  if (world.paused && !document.getElementById('notice')) { world.paused = false; world.touch(); }
  if (walk.active) walk.close();
  interior.close();
}
/** the flat the visitor walks through when none is picked: a high, road-facing home whose morning sun comes straight in */
const SHOW = UNITS.find((u) => u.tower === 'A' && u.floor === 12 && u.facing === 'E' && u.status === 'available') ?? UNITS.find((u) => u.tower === 'A' && u.floor === 12 && u.facing === 'E')!;
let walkBack: string | null = null;
async function openWalk(at: 'door' | 'balcony' = 'door', unit?: Unit, roomId?: string) {
  const u = unit ?? (S.unit ? UNIT_BY_ID.get(S.unit)! : SHOW);
  walk.enterImmersive();                       // must run inside the tap: fullscreen + landscape lock on phones
  stopTour(); shell.land(); shell.orbit(0); shell.hover(null);
  quitLens();
  if (S.mode === 'balcony') exitBalcony();
  if (S.mode === 'interior' && !walk.active) interior.close();
  closeModal();
  walkBack = S.unit;
  if (world.hour > 11.5 && world.hour < 15 || world.night > 0.02 && world.night < 0.4) setHour(9.2);      // flat noon light and half-dark are kind to no room
  S.mode = 'interior';
  renderAll();
  world.paused = false;
  syncHash();
  await walk.open(u, undefined, at);
  if (roomId && walk.ready) walk.goRoom(roomId === 'balcony' && at === 'door' ? 'balcony' : roomId);
  syncHash();
}
/** the real sample flat, in photographs */
async function openPhotoWalk() {
  walk.enterImmersive(); stopTour(); quitLens(); if (walk.active) walk.close(); closeModal();
  S.mode = 'interior'; renderAll(); world.paused = true;
  const opening = photoWalk.open('door'); renderHud(); await opening;
  if (S.mode !== 'interior') { photoWalk.close(); world.paused = false; world.touch(); }
}
async function openInterior(type: 'A' | 'B' | 'C') {
  stopTour();
  quitLens();
  if (S.mode === 'balcony') exitBalcony();
  S.mode = 'interior';
  renderAll();
  renderHud(type);
  hint(tx('Opening the 3D plan…', '3D પ્લાન ખુલી રહ્યો છે…', '3D प्लान खुल रहा है…'), 20000);
  try { await interior.open(type); } catch { hint(t('wLoadFail')); setTimeout(() => closeOverlayMode(), 1600); return; }
  if (S.mode !== 'interior') return;
  hint(t('dragHint'));
}
function closeOverlayMode() {
  world.paused = false;
  world.touch();
  if (photoWalk.active) {
    photoWalk.close();
    if (!walk.active) {
      walk.leaveImmersive();      // phones: give back portrait and leave full screen
      closeInside();
      S.mode = S.unit ? 'unit' : S.tower ? 'tower' : 'campus';
      renderAll(); syncHash();
      setTimeout(() => { world.resize(); frameView(); }, 350);
      return;
    }
  }
  if (walk.active) {
    closeInside();
    S.mode = 'campus';
    if (walkBack && UNIT_BY_ID.has(walkBack)) { const b = walkBack; walkBack = null; S.tower = null; S.floor = null; setTimeout(() => { world.resize(); selectUnit(b); }, IS_MOBILE ? 140 : 0); return; }
    if (IS_MOBILE) { S.unit = null; S.tower = null; S.floor = null; balReturn = null; homesPicked = false; if (ctxOpen) setCtxOpen(false); setTimeout(() => { world.resize(); goCampus(); renderTabs(); }, 120); return; }
  }
  const wasBalcony = S.mode === 'balcony';
  if (wasBalcony) exitBalcony();
  if (S.mode === 'interior') closeInside();
  context.clear.value = 25;
  if (wasBalcony && balReturn) { S.unit = balReturn.unit; S.tower = balReturn.tower; S.floor = balReturn.floor; }
  balReturn = null;
  S.mode = S.unit ? 'unit' : S.tower ? 'tower' : 'campus';
  if (S.mode === 'unit' && S.unit) { selectUnit(S.unit); return; }
  if (S.mode === 'tower' && S.tower) { selectTower(S.tower, S.floor); return; }
  goCampus();
}

function renderHud(type?: string, progress?: number) {
  const h = $('#hud'), chips = $('#chips');
  document.body.classList.toggle('bal', S.mode === 'balcony');
  document.body.classList.toggle('interior', S.mode === 'interior');
  if (S.mode === 'balcony') {
    h.classList.remove('hidden');
    chips.classList.toggle('hidden', !IS_MOBILE || !realView.active);
    const tn = realView.tour ? realView.tour.nodes : null;
    const cur = realView.tour?.cur ?? 'balcony';
    const rooms = tn ? Object.values(tn).map((n) => `<button class="rchip${n.id === cur ? ' on' : ''}" data-node="${n.id}">${n.label}</button>`).join('') : '';
    h.innerHTML = `<div><div class="eyebrow">${cur === 'balcony' ? t('balcony14') : t('demoFlat')}</div><h3>${cur === 'balcony' ? t('balconyAB') : tn?.[cur]?.label ?? ''}</h3>
      <small>${cur === 'balcony' ? t('balconyNote') : t('demoNote')}</small>
      ${rooms ? `<div class="rchips">${rooms}</div>` : ''}</div>
      <button class="btn sm exitb" id="hudX" aria-label="${t('exitView')}">${icon('x')}${t('close')}</button>`;
    h.querySelectorAll<HTMLElement>('[data-node]').forEach((b) => (b.onclick = () => realView.goNode(b.dataset.node!)));
    chips.innerHTML = `<button class="chip" id="gyro">${t('movePhone')}</button>`;
    const gy = document.getElementById('gyro');
    if (gy) gy.onclick = async () => { const ok = await realView.enableGyro(); gy.classList.toggle('on', ok); toast(ok ? t('movePhone') : t('gyroNo')); };
    $('#hudX').onclick = () => closeOverlayMode();
    return;
  }
  if (S.mode === 'interior' && (walk.active || photoWalk.active)) {    // the walkthrough draws its own full-screen UI
    h.classList.add('hidden');
    chips.classList.add('hidden');
    return;
  }
  if (S.mode === 'interior') {
    const ty = (type || UNIT_BY_ID.get(S.unit || '')?.type || 'A') as 'A' | 'B' | 'C';
    const P = PLANS[ty];
    h.classList.remove('hidden');
    chips.classList.remove('hidden');
    h.innerHTML = `<div><div class="eyebrow">${t('interior3d')}, ${typ(ty)}</div><h3>2 BHK, ${sqft(Math.round(P.rooms.reduce((s, r) => s + (r.ft ? r.ft[0] * r.ft[1] : 0), 0)))}</h3></div>
      <button class="btn sm exitb" id="hudX">${icon('x')}${t('close')}</button>`;
    chips.innerHTML = `<button class="chip on" id="ov">${t('overview')}</button>` + P.rooms.filter((r) => r.dim).map((r) => `<button class="chip" data-r="${r.id}">${room(r.name)}</button>`).join('');
    chips.querySelectorAll<HTMLElement>('[data-r]').forEach((b) => (b.onclick = () => {
      chips.querySelectorAll('.chip').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      interior.focusRoom(b.dataset.r!);
    }));
    $('#ov').onclick = () => interior.overview();
    $('#hudX').onclick = () => closeOverlayMode();
    return;
  }
  h.classList.add('hidden');
  chips.classList.add('hidden');
}

// ------------------------------------------------------------------ drone tour: one continuous cinematic spline
// (x = East, y = up, z = South; road on the east at x 43–73, the A|B gap and the garden both lie on z ≈ 0)
let touring = false;
type Key = { p: [number, number, number]; t: [number, number, number]; c: number };
const TOUR_KEYS: Key[] = [
  { p: [CAMPUS_POS.x, CAMPUS_POS.y, CAMPUS_POS.z], t: [CAMPUS_TARGET.x, CAMPUS_TARGET.y, CAMPUS_TARGET.z], c: 0 },   // straight from what the visitor is looking at
  { p: [138, 52, 84], t: [12, 22, 0], c: 0 },
  { p: [110, 34, 46], t: [40, 10, 0], c: 1 },          // descend to the 100 ft road
  { p: [82, 11, 12], t: [42, 6, 0], c: 1 },            // entrance gate & signage
  { p: [64, 12, 0], t: [10, 12, 0], c: 2 },            // line up with the gap between towers A and B
  { p: [30, 13, 0], t: [-20, 11, 0], c: 2 },           // fly through between A and B
  { p: [0, 14, 0], t: [-40, 9, 0], c: 3 },             // over the central garden
  { p: [-26, 30, 2], t: [-40, 6, 0], c: 3 },
  { p: [-30, 78, 8], t: [0, 30, 0], c: 4 },            // climb above the solar roofs
  { p: [-60, 135, 90], t: [0, 30, 0], c: 4 },
  { p: [-240, 150, 40], t: [0, 20, 0], c: 5 },         // wide orbit: creek, neighbourhood, skyline
  { p: [-200, 160, -220], t: [0, 18, 0], c: 5 },
  { p: [40, 170, -330], t: [0, 18, 0], c: 5 },
  { p: [190, 120, -120], t: [4, 20, 0], c: 0 },
  { p: [CAMPUS_POS.x, CAMPUS_POS.y, CAMPUS_POS.z], t: [CAMPUS_TARGET.x, CAMPUS_TARGET.y, CAMPUS_TARGET.z], c: 0 },   // settle on the overview
];
let tourTween: gsap.core.Tween | null = null;
// constant cruising speed with gentle acceleration over the first/last 6 %
const R_ = 0.06;
const rampEase = (x: number) => x < R_ ? (x * x) / (2 * R_ * (1 - R_)) : x > 1 - R_ ? 1 - ((1 - x) * (1 - x)) / (2 * R_ * (1 - R_)) : (x - R_ / 2) / (1 - R_);
async function droneTour() {
  if (touring) { stopTour(); return; }
  quitLens();
  if (S.mode === 'balcony' || S.mode === 'interior') closeOverlayMode();
  Object.assign(S, { mode: 'campus', tower: null, floor: null, unit: null });
  campus.slice(null, null);
  campus.showFloorUnits(null, null);
  renderAll();
  syncHash();
  touring = true;
  opener?.progress(1);
  frameView();
  syncPhoto();
  document.body.classList.add('touring');
  world.controls.enabled = false;
  world.controls.autoRotate = false;
  renderTabs();
  const P = new THREE.CatmullRomCurve3(TOUR_KEYS.map((k) => new THREE.Vector3(...k.p)), false, 'centripetal');
  const T = new THREE.CatmullRomCurve3(TOUR_KEYS.map((k) => new THREE.Vector3(...k.t)), false, 'centripetal');
  // segment durations proportional to length (near-constant speed), slower near the buildings
  const n = TOUR_KEYS.length - 1;
  const seg: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = new THREE.Vector3(...TOUR_KEYS[i].p), b = new THREE.Vector3(...TOUR_KEYS[i + 1].p);
    const speed = THREE.MathUtils.clamp((a.y + b.y) / 2 / 2.6, 8, 50); // m/s: slow between the towers, fast up high
    seg.push(Math.max(2.4, a.distanceTo(b) / speed));
  }
  const total = seg.reduce((x, y) => x + y, 0);
  const cum = [0]; seg.forEach((d) => cum.push(cum[cum.length - 1] + d));
  // bring the camera onto the start of the path first
  await world.flyTo(P.getPoint(0), T.getPoint(0), world.camera.position.distanceTo(P.getPoint(0)) < 4 ? 0.2 : 2.2, 'power2.inOut');
  if (!touring) return;
  const cap = $('#tourCap'), bar = $('#tourBar');
  cap.classList.remove('hidden'); $('.tourui').classList.remove('hidden');
  let lastC = -1;
  const st = { k: 0 };
  await new Promise<void>((res) => {
    tourTween = gsap.to(st, {
      k: 1, duration: total, ease: rampEase,
      onUpdate: () => {
        const time = st.k * total;
        let i = 0; while (i < n - 1 && time > cum[i + 1]) i++;
        const u = (i + (time - cum[i]) / seg[i]) / n;
        world.camera.position.copy(P.getPoint(u));
        world.controls.target.copy(T.getPoint(u));
        world.camera.lookAt(world.controls.target);
        const c = TOUR_KEYS[Math.min(n, Math.round(u * n))].c;
        if (c !== lastC) { lastC = c; cap.classList.remove('show'); void cap.offsetWidth; cap.textContent = L(TOUR3[c]); cap.classList.add('show'); }
        bar.style.width = `${(st.k * 100).toFixed(1)}%`;
      },
      onComplete: () => res(),
      onInterrupt: () => res(),
    });
  });
  stopTour();
}
function stopTour() {
  if (!touring) return;
  touring = false;
  tourTween?.kill(); tourTween = null;
  world.stopFlight();
  world.controls.enabled = true;
  document.body.classList.remove('touring');
  syncPhoto();
  $('#tourCap').classList.add('hidden');
  $('.tourui').classList.add('hidden');
  lastInteract = Date.now();
  renderTabs();
  frameView();
  if (!document.body.classList.contains('presenting')) hint(t('tapTower'));
}
canvas.addEventListener('pointerdown', () => { if (touring) stopTour(); });
canvas.addEventListener('pointerleave', () => shell.hover(null));
$('#tourSkip').onclick = () => stopTour();

// ------------------------------------------------------------------ 3D labels & picking
const labelLayer = $('#labels');
const towerLabels: { el: HTMLElement; tw: string; pos: THREE.Vector3 }[] = [];
function buildTowerLabels() {
  for (const tw of TOWERS) {
    const el = document.createElement('button');
    el.className = 'tlabel';
    el.innerHTML = `<span class="pin">${tw}</span><small></small>`;
    el.onclick = () => selectTower(tw);
    labelLayer.appendChild(el);
    const p = campus.towerCenter(tw);
    towerLabels.push({ el, tw, pos: new THREE.Vector3(p.x, GH + NF * FH + 3.5, p.z) });
  }
  updateTowerLabelText();
}
function updateTowerLabelText() {
  for (const l of towerLabels) {
    const i = towerInfo(l.tw);
    (l.el.querySelector('small') as HTMLElement).textContent = `${i.avail} ${tx('flats free', 'ફ્લેટ ખાલી', 'फ्लैट खाली')}`;
  }
}
const unitLabelEls: { el: HTMLElement; pos: THREE.Vector3 }[] = [];
function rebuildUnitLabels() {
  unitLabelEls.forEach((u) => u.el.remove());
  unitLabelEls.length = 0;
  if (!S.tower || !S.floor || S.mode === 'balcony' || S.mode === 'interior') return;
  for (const u of unitsOf(S.tower, S.floor)) {
    const el = document.createElement('button');
    el.className = 'ulabel';
    el.className = `ulabel s-${u.status}${u.id === S.unit ? ' on' : ''}`;
    el.innerHTML = `<b>${u.id.split('-')[1]}</b><span>${t(u.status)}</span>`;
    el.onclick = () => selectUnit(u.id);
    labelLayer.appendChild(el);
    const [x0, x1, y0, y1] = u.flat.rect;
    unitLabelEls.push({ el, pos: toV((x0 + x1) / 2, (y0 + y1) / 2, GH + u.floor * FH + 1.2) });
  }
}
const pv = new THREE.Vector3();
// Tower labels stay pinned to their own roof: never pushed sideways. When the towers are close on screen,
// labels drop to the letter only and stack upward on a longer stem that still ends on the roof.
function placeTowers(show: boolean) {
  const w = innerWidth, h = innerHeight;
  const pts: { el: HTMLElement; x: number; y: number }[] = [];
  for (const l of towerLabels) {
    pv.copy(l.pos).project(world.camera);
    const x = (pv.x * 0.5 + 0.5) * w, y = (-pv.y * 0.5 + 0.5) * h;
    const on = show && pv.z < 1 && x > -40 && x < w + 40 && y > 60 && y < h - 60;
    l.el.style.display = on ? '' : 'none';
    if (on) pts.push({ el: l.el, x, y });
  }
  const FULL_W = 160, FULL_H = 64, MINI_W = 48, MINI_H = 46, STEM = 26, GAP = 6;
  const crowded = IS_MOBILE || pts.some((a, i) => pts.some((b, j) => j > i && Math.abs(a.x - b.x) < FULL_W && Math.abs(a.y - b.y) < FULL_H + 10));
  labelLayer.classList.toggle('crowd', crowded);
  const W = crowded ? MINI_W : FULL_W, H = crowded ? MINI_H : FULL_H;
  pts.sort((a, b) => b.y - a.y);
  const boxes: { x: number; top: number; bot: number }[] = [];
  const roof = document.body.classList.contains('presenting') ? 2 : 112;      // the top bar is away while presenting
  for (const p of pts) {
    let lift = 0;
    const clash = () => boxes.some((q) => Math.abs(q.x - p.x) < W + GAP && p.y - STEM - lift > q.top - GAP && p.y - STEM - lift - H < q.bot + GAP);
    for (let k = 0; k < 6 && clash(); k++) lift += H + GAP;
    boxes.push({ x: p.x, top: p.y - STEM - lift - H, bot: p.y - STEM - lift });
    if (p.y - STEM - lift - H < roof) { p.el.style.display = 'none'; continue; }      // would slide under the top bar
    p.el.style.setProperty('--stem', `${STEM + lift}px`);
    p.el.style.transform = `translate(-50%,-100%) translate(${p.x}px, ${p.y}px)`;
  }
}
world.onTick(() => {
  const w = innerWidth, h = innerHeight;
  // labels never sit on top of each other: project, then push overlapping ones apart vertically
  const place = (ls: { el: HTMLElement; pos: THREE.Vector3; w?: number; h?: number }[], show: boolean, ax: number, ay: number) => {
    const pts: { el: HTMLElement; x: number; y: number; z: number; w: number; h: number }[] = [];
    for (const l of ls) {
      pv.copy(l.pos).project(world.camera);
      const on = show && pv.z < 1;
      l.el.style.display = on ? '' : 'none';
      if (on) pts.push({ el: l.el, x: (pv.x * 0.5 + 0.5) * w, y: (-pv.y * 0.5 + 0.5) * h, z: pv.z, w: (l.w ||= l.el.offsetWidth) || 40, h: (l.h ||= l.el.offsetHeight) || 30 });
    }
    pts.sort((a, b) => b.y - a.y);
    const done: typeof pts = [];
    const hits = (x: number, y: number, p: (typeof pts)[0]) => done.some((q) => Math.abs(q.x - x) < (q.w + p.w) / 2 + 2 && Math.abs(q.y - y) < (q.h + p.h) / 2 + 2);
    for (const p of pts) {
      const dx = p.w + 4, dy = p.h + 4;
      const slot = [[0, 0], [0, -dy], [dx, 0], [-dx, 0], [dx, -dy], [-dx, -dy], [0, -2 * dy], [2 * dx, 0], [-2 * dx, 0]].find(([ox, oy]) => !hits(p.x + ox, p.y + oy, p)) || [0, 0];
      p.x += slot[0]; p.y += slot[1];
      p.x = Math.min(Math.max(p.x, p.w / 2 + 4), w - p.w / 2 - 4);
      p.y = Math.min(Math.max(p.y, 70), h - 90);
      done.push(p);
      p.el.style.transform = `translate(${ax}%,${ay}%) translate(${p.x}px, ${p.y}px)`;
    }
  };
  placeTowers(S.mode === 'campus' && entered && !opener && !lens.active && !lens.view);
  place(unitLabelEls, !(IS_MOBILE && S.unit) && !lens.view, -50, -50);
  if (S.mode !== 'balcony') {
    const cmp = document.getElementById('cmpN')?.parentElement;
    if (cmp) {
      const off = world.camera.position.clone().sub(world.controls.target);
      const az = Math.atan2(off.x, off.z); // 0 when camera is south of target (looking north)
      cmp.style.transform = `rotate(${THREE.MathUtils.radToDeg(az)}deg)`;
    }
  }
  // gentle idle drift on campus overview
  if (!IS_MOBILE && S.mode === 'campus' && !lens.active && !lens.view && entered && Date.now() - lastInteract > 9000 && !opener && !touring && Date.now() - lastInteract < 180000) {
    world.controls.autoRotate = true;
    world.controls.autoRotateSpeed = 0.35;
  } else world.controls.autoRotate = false;
});
let lastInteract = Date.now();
document.body.classList.toggle('touch', IS_MOBILE);
// the keyboard must not cover the question being typed
visualViewport?.addEventListener('resize', () => { const v = visualViewport!; document.documentElement.style.setProperty('--kb', `${Math.max(0, innerHeight - v.height - v.offsetTop).toFixed(0)}px`); });
setInterval(() => { world.covered = $('#modal').classList.contains('on') || (IS_MOBILE && document.body.classList.contains('ai-open')) || !!document.getElementById('consoleWrap'); world.ambient = entered && !world.covered && !document.hidden && lens.active !== 'place' && (S.mode === 'campus' || S.mode === 'tower' || S.mode === 'unit') && Date.now() - lastInteract < (IS_MOBILE ? 12000 : 600000); }, 400);
['pointerdown', 'wheel', 'keydown'].forEach((e) => addEventListener(e, () => (lastInteract = Date.now()), { passive: true }));

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downAt: { x: number; y: number; t: number } | null = null;
const fingers = new Set<number>();
canvas.addEventListener('pointerdown', (e) => {
  fingers.add(e.pointerId);
  downAt = fingers.size > 1 ? null : { x: e.clientX, y: e.clientY, t: e.timeStamp };      // the finger's own clock, so a busy moment never eats a tap; a pinch is never a tap
  if (fingers.size > 1) world.stopFlight();
});
/** the visitor's hand always wins: a drag takes over from a camera move still in progress */
canvas.addEventListener('pointermove', (e) => { if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 8 && world.controls.enabled) { world.stopFlight(); lastInteract = Date.now(); } });
for (const k of ['pointerup', 'pointercancel']) addEventListener(k, (e) => setTimeout(() => fingers.delete((e as PointerEvent).pointerId), 0));
/** on touch screens the labels let drags through to the 3D view, so taps on them are found here, with room for a thumb */
function tapLabel(x: number, y: number) {
  let best: HTMLElement | null = null, d = 1e9;
  document.querySelectorAll<HTMLElement>('#labels > *, #lensLabels > *, #roomLabels > *').forEach((el) => {
    if (!el.onclick || el.style.display === 'none' || el.style.visibility === 'hidden' || el.style.opacity === '0') return;
    const b = (el.querySelector('.pin, .pc') ?? el).getBoundingClientRect(), m = 10;
    if (!b.width || x < b.left - m || x > b.right + m || y < b.top - m || y > b.bottom + m) return;
    const q = Math.hypot(x - (b.left + b.right) / 2, y - (b.top + b.bottom) / 2);
    if (q < d) { d = q; best = el; }
  });
  (best as HTMLElement | null)?.click();
  return !!best;
}
canvas.addEventListener('pointerup', (e) => {
  const at = downAt, touch = e.pointerType !== 'mouse';
  if (IS_MOBILE && at && Math.hypot(e.clientX - at.x, e.clientY - at.y) <= 14 && e.timeStamp - at.t < 700 && S.mode !== 'balcony' && !lens.view && !touring && tapLabel(e.clientX, e.clientY)) return;
  if (!downAt || shell.drone.active || S.mode === 'balcony' || S.mode === 'interior' || lens.view || lens.active === 'place') return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  if (moved > (touch ? 14 : 6) || e.timeStamp - downAt.t > 700) return;
  const hit = pick(e.clientX, e.clientY);
  if (hit?.unit) selectUnit(hit.unit);
  else if (hit?.home) selectUnit(hit.home);
  else if (hit?.tower && hit.tower !== S.tower) selectTower(hit.tower);
  else if (hit?.tower && !S.floor) selectFloor(8);
});
canvas.addEventListener('pointermove', (e) => {
  if (IS_MOBILE || S.mode === 'balcony' || S.mode === 'interior' || lens.view || lens.active === 'place' || e.buttons || shell.drone.active) { shell.hover(null); return; }
  const hit = pick(e.clientX, e.clientY);
  canvas.style.cursor = hit ? 'pointer' : 'grab';
  const hv = hit?.unit ?? null;
  if (hv !== S.hover) { S.hover = hv; refreshFloor(); }
  towerLabels.forEach((l) => l.el.classList.toggle('on', hit?.tower === l.tw));
  const hu = hit?.unit ?? hit?.home; shell.hover(hu && hu !== S.unit && !shell.drone.active ? UNIT_BY_ID.get(hu)! : null, e.clientX, e.clientY);
});
function pick(x: number, y: number): { unit?: string; tower?: string; home?: string } | null {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, world.camera);
  if (campus.unitPick.length) {
    const h = ray.intersectObjects(campus.unitPick, false)[0];
    if (h) return { unit: h.object.userData.unit };
  }
  const h = ray.intersectObjects(campus.towerPick, false)[0];
  if (!h) return null;
  const tower = h.object.userData.tower as string, f = Math.floor((h.point.y - GH) / FH) + 1, n = h.face!.normal, px = h.point.x - n.x * 1.5, pn = -(h.point.z - n.z * 1.5);
  if (f < 1 || f > NF || S.floor) return { tower };
  let best: Unit | undefined, bd = 1e9; for (const u of unitsOf(tower, f)) { const [a, b, c, d] = u.flat.rect, q = Math.hypot(Math.max(a - px, 0, px - b), Math.max(c - pn, 0, pn - d)); if (q < bd) { bd = q; best = u; } }
  return { tower, home: best?.id };
}
/** is anything open that Back (or Esc) should close before leaving the page? */
const guideOpen = () => !$('#guide').classList.contains('hidden');
const deep = () => entered && (!!document.querySelector('.lightbox, #consoleWrap, #tourCard, #ai:not(.hidden)') || $('#modal').classList.contains('on') || guideOpen() || S.mode !== 'campus' || !!S.tower || !!lens.active || !!lens.view || touring || (IS_MOBILE && ctxOpen));
/** undo the last thing that was opened; false when there is nothing left to undo */
function stepBack() {
  const lb = document.querySelector('.lightbox');
  if (lb) lb.remove();
  else if (document.getElementById('consoleWrap')) sales_closeConsole();
  else if (document.querySelector('#ai:not(.hidden)')) document.querySelector<HTMLElement>('#ai:not(.hidden) .x')?.click();
  else if ($('#modal').classList.contains('on')) closeModal();
  else if (guideOpen()) { $('#guide').classList.add('hidden'); safeSet('vp-guided', '1'); }
  else if (document.getElementById('tourCard')) document.getElementById('tcX')?.click();
  else if (touring) stopTour();
  else if (lens.view) lens.leaveView();
  else if (S.mode === 'balcony' || S.mode === 'interior') closeOverlayMode();
  else if (lens.active) goCampus();
  else if (S.unit && S.tower) selectTower(S.tower, S.floor);
  else if (S.tower) goCampus();
  else if (IS_MOBILE && ctxOpen) setCtxOpen(false);
  else return false;
  return true;
}
// The phone's Back button closes what is open, one step at a time, instead of throwing the visitor out of the site.
let quietPop = false;
setInterval(() => {
  if (quietPop) return;      // a step back is already on its way
  const inside = !!(history.state as { vp?: number } | null)?.vp;
  if (deep() && !inside) history.pushState({ vp: 1 }, '', location.href);
  else if (!deep() && inside && entered && !opener) { quietPop = true; history.back(); }
}, 350);
addEventListener('popstate', () => {
  if (quietPop) { quietPop = false; syncHash(); return; }
  if (!entered || opener) return;
  if (stepBack()) syncHash(); else if (location.hash.length > 2) route();
});

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !photoWalk.active && (!walk.active || !walk.ready)) stepBack();      // the walkthroughs handle their own keys
  if (S.tower && S.floor && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && (S.mode === 'tower' || S.mode === 'unit') && !(e.target as HTMLElement)?.closest?.('input,select,textarea') && !$('#modal').classList.contains('on')) {
    e.preventDefault();
    selectFloor(THREE.MathUtils.clamp(S.floor + (e.key === 'ArrowUp' ? 1 : -1), 1, NF));
  }
});

// ------------------------------------------------------------------ modals
function openModal(html: string) {
  $('#sheet').innerHTML = `<button class="x" id="mX" aria-label="${t('close')}">${icon('x')}</button>` + html;
  $('#modal').classList.add('on');
  $('#mX').onclick = closeModal;
  $('#sheet').scrollTop = 0;
  renderTabs();
  gsap.fromTo('#sheet', { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, ease: 'power3.out' });
}
function closeModal() {
  $('#modal').classList.remove('on');
  modalTab = '';
  renderTabs();
  $('#sheet').querySelectorAll('video').forEach((v) => v.pause());
}
$('#modal').addEventListener('click', (e) => { if (e.target === $('#modal')) closeModal(); });
function lightbox(src: string, cap = '') {
  const d = document.createElement('div');
  d.className = 'lightbox';
  d.innerHTML = src.endsWith('.mp4')
    ? `<video src="${src}" autoplay muted loop playsinline controls></video><p>${cap}</p>`
    : `<img src="${src}" alt=""><p>${cap}</p>`;
  d.onclick = (e) => { if ((e.target as HTMLElement).tagName !== 'VIDEO') d.remove(); };
  document.body.appendChild(d);
}
function photoCaption(p: SitePhoto) { return `${L(SET_INFO[p.set])}, ${tx('23 Nov 2026', '23 નવેમ્બર 2026', '23 नवंबर 2026')}`; }

function openGallery(cat = 'site') {
  const siteLbl = t('siteToday');
  const cats = ['site', 'All', ...new Set(GALLERY.map((g) => g.cat))];
  const items = cat === 'site'
    ? SITE_PHOTOS.map((p) => ({ src: photoSrc(p), thumb: photoSrc(p, true), title: photoCaption(p), video: !!p.video }))
    : GALLERY.filter((g) => cat === 'All' || g.cat === cat).map((g) => ({ src: g.src, thumb: g.src, title: L(GAL3[g.title] ?? g.title), video: false }));
  openModal(`<h2>${t('gallery')}</h2>
    <div class="tabs">${cats.map((c) => `<button class="chip ${c === cat ? 'on' : ''}" data-c="${c}">${c === 'site' ? siteLbl : L(CAT3[c] ?? c)}</button>`).join('')}</div>
    <div class="grid-g">${items.map((g) => `<figure data-s="${g.src}" data-t="${g.title}"><img loading="lazy" src="${g.thumb}" alt="${g.title}">${g.video ? `<span class="play">${icon('play')}</span>` : ''}<figcaption><span>${g.title}</span></figcaption></figure>`).join('')}</div>
    <p class="note">${cat === 'site' ? tx('Photographs and clips taken on site on 23 November 2026.', '23 નવેમ્બર 2026ના રોજ સાઇટ પર લીધેલા ફોટા અને વીડિયો.', '23 नवंबर 2026 को साइट पर लिए गए फ़ोटो और वीडियो।') : tx('Artist’s impressions from the Vraj Platinum brochure.', 'વ્રજ પ્લેટિનમ બ્રોશરનાં કલાકારની કલ્પનાનાં ચિત્રો.', 'व्रज प्लैटिनम ब्रोशर के कलाकार की कल्पना के चित्र।')}</p>`);
  $('#sheet').querySelectorAll<HTMLElement>('[data-c]').forEach((b) => (b.onclick = () => openGallery(b.dataset.c!)));
  $('#sheet').querySelectorAll<HTMLElement>('figure').forEach((f) => (f.onclick = () => lightbox(f.dataset.s!, f.dataset.t)));
}

function openSampleFlat() {
  openModal(`<h2>${t('sampleFlat')}</h2>
    <div class="sf">
      <video src="${SAMPLE_FLAT.video}" poster="${SAMPLE_FLAT.poster}" controls playsinline autoplay muted loop preload="metadata"></video>
      <div class="thumbs">${SAMPLE_FLAT.stills.map((s) => `<img loading="lazy" src="${s}" alt="Sample flat">`).join('')}</div>
    </div>
    <div class="rowb">
      <button class="btn primary" id="sf3d">${icon('door')}${t('walkthrough')}</button><button class="btn" id="sfPh">${icon('cam')}${tx('Photo walk', 'ફોટો વૉક', 'फ़ोटो वॉक')}</button>
      ${['A', 'B', 'C'].map((k) => `<button class="btn" data-ty="${k}">${icon('cube')}${t('interior3d')} ${k}</button>`).join('')}
      <a class="btn" href="${waLink(undefined, tx(' I would like to visit the sample flat.', ' મારે સેમ્પલ ફ્લેટ જોવા આવવું છે.', ' मैं सैंपल फ्लैट देखने आना चाहता हूँ।'))}" target="_blank" rel="noopener">${icon('wa')}${tx('Book a site visit', 'સાઇટ વિઝિટ બુક કરો', 'साइट विज़िट बुक करें')}</a>
    </div>
    <p class="note">${tx('Video recorded in the Vraj Platinum sample flat, Sarthana. The 3D interiors use the same finishes.', 'સરથાણા ખાતે વ્રજ પ્લેટિનમના સેમ્પલ ફ્લેટમાં ઉતારેલો વીડિયો. 3D ઇન્ટિરિયરમાં એ જ ફિનિશ છે.', 'सरथाणा में व्रज प्लैटिनम के सैंपल फ्लैट में बना वीडियो। 3D इंटीरियर में वही फ़िनिश है।')}</p>`);
  $('#sheet').querySelectorAll<HTMLImageElement>('.thumbs img').forEach((i) => (i.onclick = () => lightbox(i.src, t('sampleFlat'))));
  $('#sf3d').onclick = () => { closeModal(); openWalk(); }; $('#sfPh').onclick = () => { closeModal(); void openPhotoWalk(); };
  $('#sheet').querySelectorAll<HTMLElement>('[data-ty]').forEach((b) => (b.onclick = () => { closeModal(); openInterior(b.dataset.ty as 'A' | 'B' | 'C'); }));
}

function openLocation() {
  openModal(`<h2>${L(PLACE)}</h2>
    <div class="loc">
      <div><img src="./img/location-map.jpg" alt="Location map" style="cursor:zoom-in" id="locImg">
        <p style="margin:12px 0 0">${L(ADDRESS)}</p>
        <div class="rowb">
          <a class="btn primary" href="${PROJECT.mapsUrl}" target="_blank" rel="noopener">${icon('pin')}${t('directions')}</a>
          <a class="btn" href="tel:${PROJECT.phone}">${icon('phone')}${PROJECT.phoneDisplay}</a>
          <button class="btn" id="locAerial">${icon('road')}${tx('Places and routes in 3D', '3Dમાં જગ્યાઓ અને રસ્તા', '3D में जगहें और रास्ते')}</button>
          <a class="btn" href="${streetView()}" target="_blank" rel="noopener">${icon('eye')}${tx('Street View', 'સ્ટ્રીટ વ્યૂ', 'स्ट्रीट व्यू')}</a>
          <button class="btn" id="locGps">${icon('pin')}${tx('How far am I?', 'હું કેટલો દૂર છું?', 'मैं कितनी दूर हूँ?')}</button>
        </div><p class="note" id="gpsOut"></p></div>
      <div><div class="sub-h" style="margin-top:0">${t('nearby')}</div>
        <div class="nearby">${NEARBY3.map((n) => `<div><span>${L(n.t)}</span><small>${L(n.note)}</small></div>`).join('')}</div>
        <p class="note">${tx('Landmarks as marked on the brochure’s location map.', 'બ્રોશરના લોકેશન મેપ મુજબનાં સ્થળો.', 'ब्रोशर के लोकेशन मैप के अनुसार स्थान।')}</p></div>
    </div>`);
  $('#locImg').onclick = () => lightbox('./img/location-map.jpg', t('location'));
  $('#locGps').onclick = () => {
    const out = $('#gpsOut');
    if (!navigator.geolocation) { out.textContent = tx('This browser cannot share your location.', 'આ બ્રાઉઝર લોકેશન આપી શકતું નથી.', 'यह ब्राउज़र लोकेशन नहीं दे सकता।'); return; }
    out.textContent = tx('Finding you…', 'તમારું લોકેશન શોધી રહ્યા છીએ…', 'आपकी लोकेशन खोज रहे हैं…');
    navigator.geolocation.getCurrentPosition((p) => {
      const R = 6371, toR = Math.PI / 180, la1 = p.coords.latitude * toR, la2 = SITE.geo.lat * toR;
      const dla = la2 - la1, dlo = (SITE.geo.lng - p.coords.longitude) * toR;
      const a = Math.sin(dla / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) ** 2;
      const km = 2 * R * Math.asin(Math.sqrt(a));
      const d = km < 1 ? `${Math.round(km * 1000)} ${tx('m', 'મીટર', 'मीटर')}` : `${km.toFixed(1)} ${tx('km', 'કિમી', 'किमी')}`;
      out.innerHTML = `${tx(`Vraj Platinum is <b>${d}</b> from you in a straight line.`, `વ્રજ પ્લેટિનમ તમારાથી સીધી લીટીમાં <b>${d}</b> દૂર છે.`, `व्रज प्लैटिनम आपसे सीधी रेखा में <b>${d}</b> दूर है।`)} <a href="https://www.google.com/maps/dir/?api=1&origin=${p.coords.latitude},${p.coords.longitude}&destination=${SITE.geo.lat},${SITE.geo.lng}" target="_blank" rel="noopener">${t('directions')}</a>`;
    }, () => { out.textContent = tx('Allow location access to see the distance.', 'અંતર જોવા લોકેશનની મંજૂરી આપો.', 'दूरी देखने के लिए लोकेशन की अनुमति दें।'); }, { enableHighAccuracy: true, timeout: 10000 });
  };
  $('#locAerial').onclick = () => { closeModal(); lens.open('place'); };
}

const reraHtml = () => `<div class="rera">${icon('shield')}<div><small>${tx('GujRERA registration', 'GujRERA નોંધણી', 'GujRERA पंजीकरण')}</small><b>${PROJECT.rera.no}</b></div><a class="btn sm" href="${PROJECT.rera.url}" target="_blank" rel="noopener">${tx('Check on GujRERA', 'GujRERA પર ચકાસો', 'GujRERA पर जाँचें')}</a></div>`;
/** the project as a model on your own table: the phone opens it in augmented reality */
async function openAR() {
  const url = new URL('ar.html', location.href.replace(/[?#].*/, '')).href + `?l=${getLang()}`;
  if (IS_MOBILE) { if (location.hash.startsWith('#/ar')) history.replaceState(history.state, '', '#/'); location.href = url; return; }
  const QR = (await import('qrcode')).default;
  const qr = await QR.toDataURL(url, { margin: 1, width: 440, color: { dark: '#0b2340', light: '#ffffff' } });
  openModal(`<h2>${tx('On your own table', 'તમારા ટેબલ પર', 'आपकी अपनी टेबल पर')}</h2>
    <div class="ar-m"><a class="ar-p" href="${url}" aria-label="${tx('Turn the model here', 'અહીં મોડેલ ફેરવો', 'यहाँ मॉडल घुमाएँ')}"><img src="./ar/poster.webp" alt="${L(PROJECT_NAME)}"><span class="btn primary">${tx('Turn the model here', 'અહીં મોડેલ ફેરવો', 'यहाँ मॉडल घुमाएँ')}</span></a><div class="ar-q"><img src="${qr}" width="220" height="220" alt="QR"><b>${tx('Scan with your phone', 'ફોનથી સ્કેન કરો', 'फ़ोन से स्कैन करें')}</b>
    <p>${tx('Point the phone at a table. The whole project stands there and you can walk around it.', 'ફોન ટેબલ તરફ રાખો. આખો પ્રોજેક્ટ ત્યાં ઊભો દેખાશે, ચારે બાજુ ફરીને જુઓ.', 'फ़ोन को टेबल की ओर रखें। पूरा प्रोजेक्ट वहाँ खड़ा दिखेगा, चारों ओर घूमकर देखें।')}</p></div></div>
    <p class="note">${tx('Works in Chrome on most Android phones and Safari on iPhone.', 'મોટા ભાગના Android ફોનમાં Chrome અને iPhone માં Safari પર ચાલે છે.', 'ज़्यादातर Android फ़ोन में Chrome और iPhone में Safari पर चलता है।')}</p>`);
}

function openSpecs() {
  openModal(`<h2>${t('specs')}</h2>
    <p style="max-width:68ch;font-size:16.5px;line-height:1.6;margin:0 0 14px">${L(ABOUT)}</p>
    ${reraHtml()}
    <div class="sub-h">${t('highlights')}</div>
    <div class="amen">${HIGHLIGHTS3.map((h) => `<div>${icon('building')}${L(h)}</div>`).join('')}</div>
    <div class="sub-h">${t('amenities')}</div>
    <div class="amen">${AMENITIES3.map((a) => `<div>${icon(a.icon)}${L(a.t)}</div>`).join('')}</div>
    <div class="cols">
      <div><div class="sub-h">${t('external')}</div>${SPECS_EXT3.map(([k, v]) => `<div class="spec"><b>${L(k)}</b><span>${L(v)}</span></div>`).join('')}</div>
      <div><div class="sub-h">${t('internal')}</div>${SPECS_INT3.map(([k, v]) => `<div class="spec"><b>${L(k)}</b><span>${L(v)}</span></div>`).join('')}</div>
    </div>
    <div class="sub-h">${tx('Team', 'ટીમ', 'टीम')}</div>
    <div class="amen">${PROJECT.team.map((m) => `<div><span><small class="muted">${L(ROLE3[m.role] ?? m.role)}</small><br><b>${m.name}</b></span></div>`).join('')}</div>
    <p class="note">${tx('As per the Vraj Platinum brochure. The developer may change specifications, plans and amenities; the final agreement prevails.', 'વ્રજ પ્લેટિનમ બ્રોશર મુજબ. ડેવલપર સ્પેસિફિકેશન, પ્લાન અને સુવિધાઓમાં ફેરફાર કરી શકે છે; અંતિમ કરાર માન્ય ગણાશે.', 'व्रज प्लैटिनम ब्रोशर के अनुसार। डेवलपर स्पेसिफिकेशन, प्लान और सुविधाओं में बदलाव कर सकता है; अंतिम एग्रीमेंट मान्य होगा।')}</p>`);
}

function openPlan(u: Unit) {
  openModal(shell.planHtml(u)); shell.bindPlan(u);
  const pi = document.getElementById('planImg'); if (pi) pi.parentElement!.onclick = () => lightbox(PLAN_IMG[u.type], `${typ(u.type)}, ${t('floorPlan')}`);
}

function openCost(u: Unit) {
  // the exact flat price (prices move in ₹5,000 steps), so the cost sheet, the flat card and the EMI always agree
  const st = { val: Math.round(sales.price(u.id) * 20) * 5000, woman: false, ready: !PROJECT.commercial.underConstruction, loanPct: 80, rate: 8.5, yrs: 20 };
  openModal(`<h2>${t('costSheet')}, ${u.id}</h2>
    <div class="cols calc"><div>
      <label>${t('agreement')} <span class="val" id="vVal"></span></label><input type="range" id="iVal" min="${Math.min(2000000, st.val)}" max="${Math.max(7000000, st.val)}" step="5000" value="${st.val}">
      <div class="toggle"><input type="checkbox" id="iWoman"><label for="iWoman" style="margin:0">${t('womanBuyer')} (${tx('no registration fee', 'રજીસ્ટ્રેશન ફી નહીં', 'रजिस्ट्रेशन फ़ीस नहीं')})</label></div>
      <div class="toggle"><input type="checkbox" id="iReady"><label for="iReady" style="margin:0">${t('ready')} (${tx('no GST', 'GST નહીં', 'GST नहीं')})</label></div>
      <div id="rows" style="margin-top:14px"></div>
    </div><div>
      <label>${t('loan')} <span class="val" id="vLoan"></span></label><input type="range" id="iLoan" min="0" max="90" step="5" value="${st.loanPct}">
      <label>${t('rate')} <span class="val" id="vRate"></span></label><input type="range" id="iRate" min="6.5" max="12" step="0.05" value="${st.rate}">
      <label>${t('tenure')} <span class="val" id="vYrs"></span></label><input type="range" id="iYrs" min="5" max="30" step="1" value="${st.yrs}">
      <div id="emi" style="margin-top:16px"></div>
      <a class="btn primary" id="cWa" target="_blank" rel="noopener" style="margin-top:14px;width:100%">${icon('wa')}${tx('Ask for the official price', 'સત્તાવાર કિંમત પૂછો', 'आधिकारिक कीमत पूछें')}</a>
    </div></div>
    <p class="note">${tx('An estimate from a sample price; the developer sets the final price. Gujarat stamp duty 4.9%, registration 1% (waived for a sole woman buyer). GST 1% for homes up to ₹45 lakh and 90 sq m carpet, otherwise 5%; none on ready possession. Not legal or financial advice.', 'નમૂનાની કિંમત પરથી અંદાજ; અંતિમ કિંમત ડેવલપર નક્કી કરે છે. ગુજરાત સ્ટેમ્પ ડ્યુટી 4.9%, રજીસ્ટ્રેશન 1% (એકમાત્ર મહિલા ખરીદનાર માટે માફ). ₹45 લાખ અને 90 ચો. મીટર કાર્પેટ સુધી GST 1%, નહીં તો 5%; રેડી પઝેશન પર GST નહીં. આ કાનૂની કે નાણાકીય સલાહ નથી.', 'नमूना कीमत पर आधारित अनुमान; अंतिम कीमत डेवलपर तय करता है। गुजरात स्टाम्प ड्यूटी 4.9%, रजिस्ट्रेशन 1% (एकमात्र महिला खरीदार के लिए माफ़)। ₹45 लाख और 90 वर्ग मीटर कार्पेट तक GST 1%, वरना 5%; रेडी पज़ेशन पर GST नहीं। यह कानूनी या वित्तीय सलाह नहीं है।')}</p>`);
  const q = (id: string) => document.getElementById(id) as HTMLInputElement;
  const upd = () => {
    st.val = +q('iVal').value; st.woman = q('iWoman').checked; st.ready = q('iReady').checked;
    st.loanPct = +q('iLoan').value; st.rate = +q('iRate').value; st.yrs = +q('iYrs').value;
    const affordable = u.roomAreaM2 <= 90 && st.val <= 4500000;
    const gstPct = st.ready ? 0 : affordable ? 1 : 5;
    const gst = st.val * gstPct / 100, stamp = st.val * 0.049, reg = st.woman ? 0 : st.val * 0.01;
    const total = st.val + gst + stamp + reg;
    q('vVal').textContent = lakh(st.val);
    document.getElementById('rows')!.innerHTML = `
      <div class="row"><span>${t('agreement')}</span><b>${fmtINR(st.val)}</b></div>
      <div class="row"><span>${t('gst')} (${gstPct}%)</span><b>${fmtINR(gst)}</b></div>
      <div class="row"><span>${t('stamp')}</span><b>${fmtINR(stamp)}</b></div>
      <div class="row"><span>${t('registration')}</span><b>${fmtINR(reg)}</b></div>
      <div class="row total"><span>${t('total')}</span><span>${lakh(total)}</span></div>`;
    const P = st.val * st.loanPct / 100, r = st.rate / 1200, n = st.yrs * 12;
    const emi = r ? (P * r * (1 + r) ** n) / ((1 + r) ** n - 1) : P / n;
    q('vLoan').textContent = `${st.loanPct}%, ${lakh(P)}`;
    q('vRate').textContent = `${st.rate.toFixed(2)}%`;
    q('vYrs').textContent = `${st.yrs} ${t('years')}`;
    document.getElementById('emi')!.innerHTML = `
      <div class="row total"><span>${t('emi')}</span><span>${fmtINR(emi)}</span></div>
      <div class="row"><span>${tx('Down payment and charges', 'ડાઉન પેમેન્ટ અને ચાર્જ', 'डाउन पेमेंट और शुल्क')}</span><b>${lakh(total - P)}</b></div>
      <div class="row"><span>${tx('Total interest', 'કુલ વ્યાજ', 'कुल ब्याज')}</span><b>${lakh(emi * n - P)}</b></div>`;
    (document.getElementById('cWa') as HTMLAnchorElement).href = waLink(u, tx(` My budget is around ${lakh(st.val)}.`, ` મારું બજેટ આશરે ${lakh(st.val)} છે.`, ` मेरा बजट लगभग ${lakh(st.val)} है।`));
  };
  ['iVal', 'iWoman', 'iReady', 'iLoan', 'iRate', 'iYrs'].forEach((i) => q(i).addEventListener('input', upd));
  q('iReady').checked = st.ready;
  upd();
}

function openResidences() {
  modalTab = 'homes';
  const f = { tower: 'all', type: 'all', facing: 'all', avail: true, minF: 1, maxF: 14 };
  const tags = [...new Set(UNITS.map((u) => u.tag))];
  openModal(`<h2>${t('filters')}</h2>
    <div class="res-filters">
      <select id="fT"><option value="all">${t('allTowers')}</option>${TOWERS.map((x) => `<option value="${x}">${t('tower')} ${x}</option>`).join('')}</select>
      <select id="fY"><option value="all">${t('anyType')}</option>${['A', 'B', 'C'].map((k) => `<option value="${k}">${typ(k)}</option>`).join('')}</select>
      <select id="fV"><option value="all">${t('anyFacing')}</option>${tags.map((x) => `<option value="${x}">${L(TAG3[x] || x)}</option>`).join('')}</select>
      <select id="fF"><option value="1-14">${t('floorsRange')} 1–14</option>${['1-5', '6-10', '11-14'].map((k) => `<option value="${k}">${t('floorsRange')} ${k.replace('-', '–')}</option>`).join('')}</select>
      <label class="toggle" style="margin:0"><input type="checkbox" id="fA" checked>${t('onlyAvailable')}</label>
      <span class="muted" id="fCount"></span>
    </div>
    <div class="res-scroll"><table class="res-table"><thead><tr><th>${t('tabHomes')}</th><th>${t('floor')}</th><th class="hide-m">${t('type')}</th><th>${tx('Price', 'કિંમત', 'कीमत')}</th><th class="hide-m">${t('roomArea')}</th><th class="hide-m">${t('facing')}</th><th class="hide-m">${tx('Status', 'સ્થિતિ', 'स्थिति')}</th><th></th></tr></thead><tbody id="fBody"></tbody></table></div>
`);
  const q = (id: string) => document.getElementById(id) as HTMLInputElement & HTMLSelectElement;
  const upd = () => {
    f.tower = q('fT').value; f.type = q('fY').value; f.facing = q('fV').value; f.avail = q('fA').checked;
    [f.minF, f.maxF] = q('fF').value.split('-').map(Number);
    const list = UNITS.filter((u) => (f.tower === 'all' || u.tower === f.tower) && (f.type === 'all' || u.type === f.type) &&
      (f.facing === 'all' || u.tag === f.facing) && (!f.avail || u.status === 'available') && u.floor >= f.minF && u.floor <= f.maxF)
      .sort((a, b) => a.tower.localeCompare(b.tower) || b.floor - a.floor || a.no.localeCompare(b.no));
    q('fCount').textContent = `${list.length} ${t('results')}`;
    document.getElementById('fBody')!.innerHTML = list.map((u) => `<tr>
      <td><i class="dot ${u.status}"></i> <b>${u.id}</b></td><td>${u.floor}</td><td class="hide-m">${u.type}</td><td>${lakhTxt(sales.price(u.id))}</td><td class="hide-m">${sqft(u.roomArea)}</td><td class="hide-m">${L(TAG3[u.tag])}</td>
      <td class="hide-m">${t(u.status)}</td><td><button class="btn sm" data-u="${u.id}">${t('view')}</button></td></tr>`).join('');
    document.querySelectorAll<HTMLElement>('#fBody [data-u]').forEach((b) => (b.onclick = () => { closeModal(); if (S.mode === 'balcony' || S.mode === 'interior') closeOverlayMode(); selectUnit(b.dataset.u!); }));
  };
  ['fT', 'fY', 'fV', 'fF', 'fA'].forEach((i) => q(i).addEventListener('input', upd));
  upd();
}

function openEnquiry() {
  const u = S.unit ? UNIT_BY_ID.get(S.unit) : undefined;
  openModal(`<h2>${t('enquire')}</h2>
    <div class="cols"><div>
      <div class="field"><label for="eN">${t('name')}</label><input id="eN" autocomplete="name"></div>
      <div class="field"><label for="eP">${t('phone')}</label><input id="eP" type="tel" inputmode="tel" autocomplete="tel"></div>
      <div class="field"><label for="eU">${tx('Interested in', 'શેમાં રસ છે', 'किसमें रुचि है')}</label><select id="eU">${u ? `<option>${u.id}</option>` : ''}<option>${tx('Any 2 BHK', 'કોઈપણ 2 BHK', 'कोई भी 2 BHK')}</option><option>${tx('Site visit', 'સાઇટ વિઝિટ', 'साइट विज़िट')}</option></select></div>
      <button class="btn wa big wide" id="eGo">${icon('wa')}${t('send')}</button>
      <p class="note">${tx('Opens WhatsApp with your message to the Vraj Platinum sales desk.', 'વ્રજ પ્લેટિનમ સેલ્સ ડેસ્કને તમારા મેસેજ સાથે WhatsApp ખૂલશે.', 'व्रज प्लैटिनम सेल्स डेस्क के लिए आपके मैसेज के साथ WhatsApp खुलेगा।')}</p>
    </div><div>
      <img src="./img/entrance.jpg" style="width:100%;border-radius:14px" alt="">
      <p style="margin:12px 0 0">${L(ADDRESS)}</p>
      <div class="rowb"><a class="btn" href="tel:${PROJECT.phone}">${icon('phone')}${PROJECT.phoneDisplay}</a><a class="btn" href="${PROJECT.mapsUrl}" target="_blank" rel="noopener">${icon('pin')}${t('directions')}</a></div>
    </div></div>`);
  $('#eGo').onclick = () => {
    const n = (document.getElementById('eN') as HTMLInputElement).value.trim();
    const p = (document.getElementById('eP') as HTMLInputElement).value.trim();
    const which = (document.getElementById('eU') as HTMLSelectElement).value;
    const who = [n, p].filter(Boolean).join(', ');
    const msg = tx(`Hello${who ? `, I am ${who}` : ''}. I am interested in Vraj Platinum: ${which}. Please share details.`, `નમસ્તે${who ? `, હું ${who}` : ''}. મને વ્રજ પ્લેટિનમમાં રસ છે: ${which}. વિગતો મોકલશો.`, `नमस्ते${who ? `, मैं ${who}` : ''}। मुझे व्रज प्लैटिनम में रुचि है: ${which}। जानकारी भेजें।`) + waRef();
    window.open(`https://wa.me/${PROJECT.phone.replace('+', '')}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  };
}

// ------------------------------------------------------------------ "More" sheet & the 4-step customer guide
function openMore() {
  modalTab = 'more';
  const items: [string, string, () => void][] = [
    ['building', t('allHomes'), () => openResidences()],
    ['door', t('sampleFlat'), () => openSampleFlat()],
    ['img', t('gallery'), () => openGallery()],
    ['pin', t('location'), () => openLocation()],
    ['doc', t('specs'), () => openSpecs()],
    ['ar', tx('On your own table (AR)', 'તમારા ટેબલ પર જુઓ (AR)', 'अपनी टेबल पर देखें (AR)'), () => void openAR()],
    ['help', t('howTo'), () => { closeModal(); showGuide(); }],
  ];
  const demo = demoItems();
  openModal(`<h2>${t('tabMore')}</h2>
    <div class="more-list">${items.map(([ic, lb], i) => `<button data-i="${i}">${icon(ic)}<span>${lb}</span>${icon('go', 'go')}</button>`).join('')}
      <a href="${PROJECT.brochure}" target="_blank" rel="noopener">${icon('doc')}<span>${t('brochure')}</span><small>PDF, 5.6 MB</small></a></div>
    <div class="more-cta">
      <a class="btn wa" href="${waLink()}" target="_blank" rel="noopener">${icon('wa')}${t('enquire')}</a>
      <a class="btn" href="tel:${PROJECT.phone}">${icon('phone')}${t('call')}</a>
    </div>
    <div class="sub-h">${tx('For builders and brokers (demo)', 'બિલ્ડર અને બ્રોકર માટે (ડેમો)', 'बिल्डर और ब्रोकर के लिए (डेमो)')}</div>
    <div class="more-list">${demo.map(([ic, lb], i) => `<button data-d="${i}">${icon(ic)}<span>${lb}</span>${icon('go', 'go')}</button>`).join('')}
      <button id="offBtn">${icon('down')}<span>${tx('Save for offline use', 'ઇન્ટરનેટ વગર ચલાવવા સેવ કરો', 'बिना इंटरनेट चलाने के लिए सेव करें')}</span><small id="offTxt"></small></button></div>
    <div class="more-foot">
      <a class="ks-credit" href="https://www.kapadiya.tech/" target="_blank" rel="noopener"><span class="ks-mark" aria-hidden="true">KTL</span><span>PinYourSite by <b>Kapadiya Tech Labs</b></span></a>
      <span>Map data © OpenStreetMap contributors. Land cover derived from Esri World Imagery (© Esri, Maxar, Earthstar Geographics). Renders and plans © Vraj Group.</span>
    </div>`);
  $('#sheet').querySelectorAll<HTMLElement>('[data-i]').forEach((b) => (b.onclick = () => items[+b.dataset.i!][2]()));
  $('#sheet').querySelectorAll<HTMLElement>('[data-d]').forEach((b) => (b.onclick = () => { closeModal(); demo[+b.dataset.d!][2](); }));
  const ot = $('#offTxt'), done = () => (ot.textContent = tx('Saved', 'સેવ થઈ ગયું', 'सेव हो गया'));
  offlineReady().then((ok) => ok && ot.isConnected && done());
  $('#offBtn').onclick = async () => {
    try { await saveOffline((p) => (ot.textContent = `${Math.round(p * 100)}%`)); done(); }
    catch { ot.textContent = tx('Failed, try again', 'ન થયું, ફરી પ્રયત્ન કરો', 'नहीं हुआ, फिर कोशिश करें'); }
  };
  renderTabs();
}
function showGuide() {
  const g = $('#guide');
  const steps: [string, string, string][] = [
    ['drone', t('step1t'), t('step1d')],
    ['building', t('step2t'), t('step2d')],
    ['door', t('step3t'), t('step3d')],
    ['wa', t('step4t'), t('step4d')],
  ];
  g.innerHTML = `<div class="guide-card panel" role="dialog" aria-modal="true">
    <h2>${t('howTo')}</h2>
    <ol>${steps.map(([ic, ti, d]) => `<li><span class="n">${icon(ic)}</span><div><b>${ti}</b><small>${d}</small></div></li>`).join('')}</ol>
    <button class="btn primary big" id="gTour">${icon('play')}${t('startTour')}</button>
    <button class="btn ghost" id="gSelf">${t('exploreSelf')}</button>
  </div>`;
  g.classList.remove('hidden');
  gsap.fromTo(g.firstElementChild, { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'power3.out' });
  const close = () => { g.classList.add('hidden'); safeSet('vp-guided', '1'); };
  $('#gTour').onclick = () => { close(); droneTour(); };
  $('#gSelf').onclick = () => { close(); hint(t('tapTower')); };
  g.onclick = (e) => { if (e.target === g) close(); };
}

// ------------------------------------------------------------------ routing (#/tower/D/7/D-703/balcony/0)
function syncHash() {
  let h = '#/';
  if (S.tower) h += `tower/${S.tower}`;
  if (S.floor) h += `/${S.floor}`;
  if (S.unit) h += `/${S.unit}`;
  if (S.mode === 'balcony') h = tourAt === 'balcony' ? '#/balcony' : `#/balcony/${tourAt}`;
  h = lens.hash() || h;
  if (S.mode === 'interior') h = (walk.active || photoWalk.active || !S.unit) ? '#/walk' : h + '/interior';
  if (location.hash !== h) history.replaceState(history.state, '', h);
}
function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (p[0] === 'balcony') { openWalk('balcony'); return; }
  if (p[0] === 'fly') { goCampus(); shell.fly(); return; }
  if (p[0] === 'tour') { droneTour(); return; }
  const lz = ({ surroundings: 'place', amenities: 'amen', sunlight: 'sun' } as const)[p[0] as 'amenities'];
  if (p[0] === 'ar') { goCampus(); void openAR(); return; }
  if (lz) { lens.open(lz, p[1]); return; }
  if (p[0] === 'view' && UNIT_BY_ID.has(p[1])) { void lens.openView(UNIT_BY_ID.get(p[1])!, +p[2] || 0); return; }
  if (p[0] === 'walk') { openWalk(p[1] === 'balcony' ? 'balcony' : 'door'); return; }
  if (p[0] === 'tower' && p[1] && TOWERS.includes(p[1])) {
    const f = p[2] ? +p[2] : null;
    if (p[3] && UNIT_BY_ID.has(p[3])) {
      selectUnit(p[3]);
      if (p[4] === 'interior') openInterior(UNIT_BY_ID.get(p[3])!.type);
    } else selectTower(p[1], f && f >= 1 && f <= NF ? f : null);
  } else goCampus();
}

// ------------------------------------------------------------------ the glass interface
const shell = new Shell({
  world, narrow, mode: () => S.mode, tower: () => S.tower, lensOn: () => !!lens.active, setHour: (h) => { gsap.killTweensOf(hourTw); hourTo = null; setHour(h); }, glide: glideHour, hour: () => world.hour,
  campus: () => { goCampus(); if (ctxOpen) setCtxOpen(false); }, tour: () => { shell.orbit(0); void droneTour(); }, gallery: () => openGallery(), floors: () => { homesPicked = !ctxOpen; setCtxOpen(!ctxOpen); },
  facade: () => { goCampus(); const p = campus.balconyPose(SHOW, 0); world.flyTo(p.pos.clone().add(new THREE.Vector3(30, -9, 15)), p.pos.clone().add(new THREE.Vector3(-4, -7, 6)), 2.6); },
  places: () => lens.open('place'), reset: () => { stopTour(); if (S.unit) selectUnit(S.unit); else goCampus(); }, walk: (u, r) => void openWalk('door', u, r), closeModal, touch: () => { stopTour(); world.stopFlight(); lastInteract = Date.now(); }, hint,
});
// ------------------------------------------------------------------ boot
function renderAll() {
  syncPhoto();
  renderBrand(); renderTabs(); renderCtx(); renderCard(); renderDock(); renderHud();
  rebuildUnitLabels(); updateTowerLabelText();
  shell.render();
  if (!entered) ldLine();
  document.documentElement.lang = getLang();
}
document.documentElement.lang = getLang();
setHour(MORNING);
renderAll();
const SUN = new Map<string, number>();
/** what the assistant can do on the site while it answers */
function assistantAct(k: string, a?: string) {
  const u = a ? UNIT_BY_ID.get(a) : undefined;
  stopTour();
  if (!['plan', 'cost', 'specs', 'gallery', 'homes', 'ar'].includes(k)) closeModal();
  if (S.mode === 'balcony' || S.mode === 'interior') closeOverlayMode();
  if (k === 'show' && u) { quitLens(); selectUnit(u.id); }
  else if (k === 'view' && u) void lens.openView(u, 0);
  else if (k === 'cost') openCost(u ?? UNITS.find((x) => x.status === 'available')!);
  else if (k === 'place') lens.open('place', a);
  else if (k === 'amen') lens.open('amen', a);
  else if (k === 'sun') lens.open('sun');
  else if (k === 'walk') void openWalk('door');
  else if (k === 'photo14') void openBalconyView();
  else if (k === 'plan') openPlan(UNITS.find((x) => x.type === a)!);
  else if (k === 'plan3d') void openInterior(a as 'A');
  else if (k === 'gallery') openGallery();
  else if (k === 'specs') openSpecs();
  else if (k === 'homes') openResidences();
  else if (k === 'ar') void openAR();
  else if (k === 'drone') { quitLens(); void droneTour(); }
  else if (k === 'night' || k === 'day') glideHour(k === 'night' ? EVENING : MORNING, 2.6);
  else if (k === 'call') location.href = `tel:${PROJECT.phone}`;
  else if (k === 'wa') window.open(`https://wa.me/${PROJECT.phone.replace('+', '')}?text=${encodeURIComponent(a ?? '')}`, '_blank', 'noopener');
  else if (k === 'bro') window.open(PROJECT.brochure, '_blank', 'noopener');
  else if (k === 'url' && a) window.open(a, '_blank', 'noopener');
}
// ------------------------------------------------------------------ PinYourSite Sales OS (demo mode)
initSales({
  S, selectUnit, selectTower: (tw, f) => selectTower(tw, f ?? null), goCampus, openModal, closeModal, toast,
  rerender: () => { refreshFloor(); renderCtx(); renderCard(); rebuildUnitLabels(); updateTowerLabelText(); if (orbit.active) syncPhoto(); },
  showHeat: (f) => campus.showHeat(f),
  isMobile: IS_MOBILE,
  sun: (u) => [0, 1, 2].map((k) => { const id = u.id + k; let h = SUN.get(id); if (h === undefined) SUN.set(id, (h = sunHours(campus, u, k))); return h; }) as [number, number, number],
  act: assistantAct,
  stage: {
    opening: () => { entered = true; return opening(true); }, drone: () => { if (!touring) void droneTour(); }, stopDrone: stopTour,
    walk: (at) => openWalk(at), leave: () => { quitLens(); if (S.mode === 'interior' || S.mode === 'balcony') closeOverlayMode(); },
    light: (night) => glideHour(night ? EVENING : MORNING, 3),
    lens: (id, sel) => lens.open(id, sel), heatSun: () => document.getElementById('snH')?.click(), view: (id, v) => lens.openView(UNIT_BY_ID.get(id)!, v), ar: () => openAR(),
    cost: (id) => openCost(UNIT_BY_ID.get(id)!), frame: () => frameView(),
  },
});
void sales;

// ------------------------------------------------------------------ when something goes wrong, the visitor keeps going
function notice(title: string, text: string, button?: string, act?: () => void) {
  let n = document.getElementById('notice'); if (!n) { n = document.createElement('div'); n.id = 'notice'; document.body.appendChild(n); }
  n.innerHTML = `<div class="panel"><img src="./img/logo.png" alt=""><b>${title}</b><p>${text}</p>${button ? `<button class="btn primary big">${button}</button>` : '<i></i>'}</div>`;
  n.querySelector('button')?.addEventListener('click', () => act?.());
}
/** the graphics card dropped the picture (too little memory, a driver restart, the laptop waking up): return to the same place, one step lighter */
world.renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  world.paused = true;
  if (document.hidden) { document.addEventListener('visibilitychange', () => { if (!document.hidden) location.reload(); }); return; }
  if (stepDown()) { notice(tx('One moment', 'એક ક્ષણ', 'एक क्षण'), tx('Tuning the 3D view for this device.', 'આ ડિવાઇસ માટે 3D વ્યૂ ગોઠવાય છે.', 'इस डिवाइस के लिए 3D व्यू तैयार हो रहा है।')); setTimeout(() => location.reload(), 900); }
  else notice(tx('The 3D view stopped', '3D વ્યૂ અટકી ગયો', '3D व्यू रुक गया'), tx('Close other heavy apps or tabs, then open it again.', 'બીજી ભારે એપ કે ટેબ બંધ કરી ફરી ખોલો.', 'दूसरे भारी ऐप या टैब बंद करके फिर खोलें।'), tx('Open again', 'ફરી ખોલો', 'फिर खोलें'), () => location.reload());
});
/** a page left open while a newer version went live asks for files that no longer exist: fetch the new version, once */
addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  if (safeGet('vp-fresh') === __BUILD__) { toast(tx('Could not load. Check the connection.', 'લોડ ન થયું. ઇન્ટરનેટ તપાસો.', 'लोड नहीं हुआ। इंटरनेट जाँचें।')); return; }
  safeSet('vp-fresh', __BUILD__); location.reload();
});
(window as unknown as { vp: unknown }).vp = { gsap, lens, units: UNIT_BY_ID, walk, openWalk, world, campus, ground, context, trees, S, droneTour, stopTour, selectUnit, openBalconyView, openInterior, showGuide, goCampus, setHour, selectTower, selectFloor, photoWalk, shell, interior };
