/** The whole project as a model on the visitor's own table.
 *  Every device gets the live model; phones that can do augmented reality get the button that places it in the room. */
import './net';
import './ar.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomView, hasCamera } from './ar-camera';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

type Lang = 'gu' | 'hi' | 'en';
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
const q = new URLSearchParams(location.search);
const isLang = (l: string | null): l is Lang => l === 'gu' || l === 'hi' || l === 'en';
let lang: Lang = 'gu';
try { const s = localStorage.getItem('vp-lang'); if (isLang(s)) lang = s; } catch { /* private mode */ }
if (isLang(q.get('l'))) lang = q.get('l') as Lang;
const tx = (en: string, gu: string, hi: string) => ({ en, gu, hi })[lang];

// ------------------------------------------------------------------ what can this device do?
const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);
const inApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|Twitter|LinkedInApp|; wv\)/.test(ua);
const quickLook = ios && document.createElement('a').relList.supports('ar');
const canPlace = quickLook || hasCamera();
let failed: '' | 'denied' | 'nocamera' = '';
let room: RoomView | undefined, wanted = false;
const HERE = new URL('ar.html', document.baseURI).href;

const ICON = {
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/></svg>',
  shot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13" r="3.4"/></svg>',
};
const CUBE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 7.2 17 10v5.4l-5 2.8-5-2.8V10z M12 18.2v-5.6 M12 12.6 7 10 M12 12.6l5-2.6"/><path stroke-linecap="round" d="M3 7V4.5A1.5 1.5 0 0 1 4.5 3H7 M17 3h2.5A1.5 1.5 0 0 1 21 4.5V7 M21 17v2.5a1.5 1.5 0 0 1-1.5 1.5H17 M7 21H4.5A1.5 1.5 0 0 1 3 19.5V17"/></svg>';
let eve = false, qr = '';
function place() {
  if (quickLook) {
    const a = document.createElement('a'); a.rel = 'ar'; a.href = new URL('ar/vraj-platinum.usdz', document.baseURI).href + '#allowsContentScaling=1';
    a.appendChild(document.createElement('img')); a.style.display = 'none'; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 4000);
    return;
  }
  failed = '';
  if (room) { void room.open(); return; }
  wanted = true;      // the model is still arriving: open the moment it is here
  const b = document.getElementById('go'); if (b) b.lastChild!.textContent = tx('One moment…', 'એક ક્ષણ…', 'एक क्षण…');
}
async function copy(b: HTMLElement) {
  const url = `${HERE}?l=${lang}`;
  try { await navigator.clipboard.writeText(url); } catch { const t = document.createElement('textarea'); t.value = url; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
  b.textContent = tx('Link copied', 'લિંક કોપી થઈ', 'लिंक कॉपी हुआ');
}

function render() {
  document.documentElement.lang = lang;
  $('#langs').innerHTML = ([['gu', 'ગુ'], ['hi', 'हि'], ['en', 'EN']] as const).map(([l, n]) => `<button data-l="${l}" class="${l === lang ? 'on' : ''}" aria-pressed="${l === lang}">${n}</button>`).join('');
  document.querySelectorAll<HTMLElement>('#langs button').forEach((b) => (b.onclick = () => { lang = b.dataset.l as Lang; try { localStorage.setItem('vp-lang', lang); } catch { /* private */ } render(); }));
  const phone = ios || android, warn = phone && (!!failed || !canPlace), retry = warn && canPlace && !inApp;
  const browser = ios ? 'Safari' : 'Chrome';
  const note = !warn ? '' : failed === 'denied' && !inApp
    ? tx('The camera is blocked for this site. Tap the icon at the left of the web address, allow the camera, then try again.', 'આ સાઇટ માટે કેમેરા બંધ છે. વેબ એડ્રેસની ડાબી બાજુના આઇકન પર ટેપ કરી કેમેરાની મંજૂરી આપો, પછી ફરી પ્રયત્ન કરો.', 'इस साइट के लिए कैमरा बंद है। वेब एड्रेस के बाईं ओर के आइकन पर टैप करके कैमरे की अनुमति दें, फिर कोशिश करें।')
    : failed === 'nocamera' && !inApp ? tx('The camera did not open. Close other apps that are using it and try again.', 'કેમેરા ખૂલ્યો નહીં. કેમેરા વાપરતી બીજી એપ બંધ કરી ફરી પ્રયત્ન કરો.', 'कैमरा नहीं खुला। कैमरा इस्तेमाल करने वाला दूसरा ऐप बंद करके फिर कोशिश करें।')
    : tx(`The camera cannot open inside this app. Copy the link and open it in ${browser}.`, `આ એપની અંદર કેમેરા ખૂલતો નથી. લિંક કોપી કરી ${browser}માં ખોલો.`, `इस ऐप के अंदर कैमरा नहीं खुलता। लिंक कॉपी करके ${browser} में खोलें।`);
  $('#card').innerHTML = `<h1>${tx('Vraj Platinum, on your table', 'વ્રજ પ્લેટિનમ, તમારા ટેબલ પર', 'व्रज प्लैटिनम, आपकी टेबल पर')}</h1>
    ${warn ? '' : `<p>${phone ? tx('Open the camera and point it at a table. The whole project stands there.', 'કેમેરા ખોલી ટેબલ તરફ રાખો. આખો પ્રોજેક્ટ ત્યાં ઊભો દેખાશે.', 'कैमरा खोलकर टेबल की ओर रखें। पूरा प्रोजेक्ट वहाँ खड़ा दिखेगा।')
      : tx('Drag to turn the model here. Scan the code with a phone to stand it on your own table.', 'અહીં મોડેલ ફેરવીને જુઓ. તમારા ટેબલ પર ઊભું જોવા ફોનથી કોડ સ્કેન કરો.', 'यहाँ मॉडल घुमाकर देखें। अपनी टेबल पर खड़ा देखने के लिए फ़ोन से कोड स्कैन करें।')}</p>`}
    ${note ? `<p class="n">${note}</p>` : ''}
    ${phone ? (warn && !retry ? (inApp || ios ? `<button class="b" id="cp">${tx('Copy the link', 'લિંક કોપી કરો', 'लिंक कॉपी करें')}</button>` : '') : `<button class="b" id="go">${CUBE}${tx('Open the camera', 'કેમેરા ખોલો', 'कैमरा खोलें')}</button>`)
      : `<img class="q" id="qr" width="190" height="190" alt="QR" ${qr ? `src="${qr}"` : ''}>`}
    <div class="r"><button id="dn">${eve ? tx('Daylight', 'દિવસ', 'दिन') : tx('Evening lights', 'સાંજની લાઇટ', 'शाम की रोशनी')}</button><a href="${new URL('./', document.baseURI).href}">${tx('Full 3D website', 'આખી 3D વેબસાઇટ', 'पूरी 3D वेबसाइट')}</a></div>`;
  document.getElementById('go')?.addEventListener('click', place);
  const cp = document.getElementById('cp'); cp?.addEventListener('click', () => void copy(cp));
  $('#dn').onclick = () => { eve = !eve; document.body.classList.toggle('eve', eve); light?.(); render(); };
  if (!phone) void (async () => {
    const QR = (await import('qrcode')).default;
    qr = await QR.toDataURL(`${HERE}?l=${lang}`, { margin: 1, width: 440, color: { dark: '#0b2340', light: '#ffffff' } });
    const i = document.getElementById('qr') as HTMLImageElement | null; if (i) i.src = qr;
  })().catch(() => undefined);
  frame?.();
}

// ------------------------------------------------------------------ the model itself
let light: (() => void) | undefined, frame: (() => void) | undefined;
async function model() {
  const cv = $<HTMLCanvasElement>('#v');
  const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: 'high-performance' });
  r.toneMapping = THREE.ACESFilmicToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(28, 1, 0.05, 12);
  const pm = new THREE.PMREMGenerator(r); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
  const sun = new THREE.DirectionalLight(0xfff0dc, 3.1); sun.position.set(0.7, 0.95, 0.55); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = sun.shadow.camera.bottom = -0.42; sun.shadow.camera.right = sun.shadow.camera.top = 0.42; sun.shadow.camera.near = 0.2; sun.shadow.camera.far = 2.6; sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.0008; sun.shadow.radius = 3;
  const stage = new THREE.Group(); scene.add(stage); stage.add(sun, sun.target);
  const gl = new GLTFLoader(); gl.setMeshoptDecoder(MeshoptDecoder);
  const m = (await gl.loadAsync(new URL('ar/vraj-view.glb', document.baseURI).href)).scene;
  const glass: THREE.MeshStandardMaterial[] = [];
  m.traverse((o) => { const k = o as THREE.Mesh; if (!k.isMesh) return; k.castShadow = k.receiveShadow = true; const t = k.material as THREE.MeshStandardMaterial; if (/glass/.test(t.name) && !/rail/.test(t.name)) glass.push(t); });
  // evening: homes are lit one by one, not as a single glowing sheet
  for (const k of glass) { k.emissive.setRGB(1, 0.7, 0.36); k.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <project_vertex>', '#include <project_vertex>\nvP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <emissivemap_fragment>', 'vec3 cell = floor(vec3(vP.x * 46.0, vP.y * 76.0, vP.z * 46.0)); float hs = fract(sin(dot(cell, vec3(12.9, 78.2, 37.7))) * 43758.5); totalEmissiveRadiance *= hs < 0.46 ? 0.03 : 0.55 + hs * 0.7;');
  }; }
  stage.add(m);
  // the table: a soft shadow that fades out, so the model never floats
  const s = document.createElement('canvas'); s.width = s.height = 256; const g = s.getContext('2d')!; const gr = g.createRadialGradient(128, 128, 40, 128, 128, 128); gr.addColorStop(0, 'rgba(8,22,42,.5)'); gr.addColorStop(0.6, 'rgba(8,22,42,.2)'); gr.addColorStop(1, 'rgba(8,22,42,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const st = new THREE.CanvasTexture(s); const pad = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.64), new THREE.MeshBasicMaterial({ map: st, transparent: true, depthWrite: false })); pad.rotation.x = -Math.PI / 2; pad.position.y = -0.004; stage.add(pad);

  const c = new OrbitControls(cam, cv); c.enableDamping = true; c.dampingFactor = 0.07; c.enablePan = false; c.minDistance = 0.45; c.maxDistance = 2.6; c.maxPolarAngle = 1.5; c.minPolarAngle = 0.25; c.target.set(0, 0.075, 0);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches; c.autoRotate = !still; c.autoRotateSpeed = 0.9;
  let idle = 0; c.addEventListener('start', () => { c.autoRotate = false; clearTimeout(idle); }); c.addEventListener('end', () => { idle = window.setTimeout(() => (c.autoRotate = !still), 5000); });
  let first = true;
  frame = () => {
    if (document.body.classList.contains('room')) return;
    const w = innerWidth, h = innerHeight, card = $('#card').getBoundingClientRect(), side = card.height > h * 0.55 && card.left > w * 0.4 || card.left > w * 0.45;
    r.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(3.2e6 / (w * h)))); r.setSize(w, h, false); cam.aspect = w / h;
    const fw = side ? card.left : w, fh = side ? h : card.top - 60;      // the part of the screen the card leaves free
    cam.setViewOffset(w, h, side ? (w - fw) / 2 : 0, side ? -10 : (h - fh) / 2 - 60, w, h); cam.updateProjectionMatrix();
    if (first) { first = false; const need = Math.max(0.72 / (fw / h), 0.46 / (fh / h)); cam.position.set(0.62, 0.42, 0.78).setLength(THREE.MathUtils.clamp(need / (2 * Math.tan(THREE.MathUtils.degToRad(14))), 0.9, 2.6)).add(c.target); }
  };
  let mix = 0;
  light = () => undefined;
  addEventListener('resize', () => frame!()); frame(); c.update();
  const tick = (dt: number) => {
    mix += ((eve ? 1 : 0) - mix) * (1 - Math.exp(-dt * 4));
    scene.environmentIntensity = 0.78 - mix * 0.6; sun.intensity = 3.1 - mix * 2.75; sun.color.setRGB(1, 0.94 - mix * 0.22, 0.86 - mix * 0.2); r.toneMappingExposure = 1.02 + mix * 0.25;
    for (const k of glass) k.emissiveIntensity = mix * 0.95;
    (pad.material as THREE.MeshBasicMaterial).opacity = 1 - mix * 0.3;
  };
  const turntable = () => { let last = 0; c.enabled = true; r.setAnimationLoop((t) => { if (document.hidden) return; const dt = Math.min(0.05, (t - last) / 1000); last = t; tick(dt); c.update(dt); r.render(scene, cam); }); };
  turntable();
  room = new RoomView({ r, scene, cam, model: stage, sun, tick, pause: () => { c.enabled = false; }, resume: () => { frame!(); turntable(); } }, {
    tx, icons: { x: ICON.x, moon: ICON.moon, shot: ICON.shot }, evening: () => eve, toggleEvening: () => { eve = !eve; document.body.classList.toggle('eve', eve); },
    closed: (why) => { failed = why ?? ''; render(); },
  });
  if (wanted) { wanted = false; render(); void room.open(); }
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); r.setAnimationLoop(null); cv.classList.remove('on'); $('#poster').classList.remove('off'); });
  cv.classList.add('on'); $('#poster').classList.add('off');
}
render();
void model().catch(() => undefined);      // without 3D support the picture and the buttons still work
addEventListener('pageshow', (e) => { if (e.persisted) render(); });
