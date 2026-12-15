// PinYourSite Sales OS: one live data layer for buyers, brokers (channel partners) and the builder.
//
// DEMO ADAPTER: state lives in localStorage and every tab / iframe on this origin is kept in sync through a
// BroadcastChannel, exactly like a Supabase Realtime subscription would in production. The UI only talks to
// `sales`, so going live means replacing load()/commit() with Supabase calls (tables: units, holds, events,
// leads, visits, brokers). Everything seeded here is SAMPLE data and is labelled as such in the UI.
import { UNITS, UNIT_BY_ID, type Status, type Unit } from '../data/units';
import { samplePrice } from './pricing';
import { tx } from '../ui/i18n';

export type Role = 'buyer' | 'broker' | 'builder';
export type EvType = 'open' | 'wa' | 'hold' | 'release' | 'status' | 'visit' | 'register' | 'ai' | 'share' | 'price' | 'checkin' | 'checkout' | 'lead';
export interface Broker { slug: string; name: string; firm: string; phone: string; area: string }
export interface Hold { unit: string; broker: string; client: string; phone: string; at: number; until: number; extended?: boolean }
export interface Ev { id: string; t: number; type: EvType; unit?: string; broker?: string; secs?: number; who?: Role | 'ai'; note?: string }
export type Stage = 'new' | 'visit' | 'negotiation' | 'booked' | 'lost';
export interface Lead { id: string; name: string; phone: string; unit?: string; broker?: string; source: string; at: number; lockUntil: number; stage: Stage }
export interface Visit { id: string; lead: string; name: string; unit?: string; broker?: string; slot: number; status: 'scheduled' | 'onsite' | 'done' | 'noshow'; inAt?: number; outAt?: number }
interface State {
  v: number; seededAt: number;
  status: Record<string, Status>;     // builder's own status changes (override the starting inventory)
  holds: Record<string, Hold>;        // broker holds with a timer
  events: Ev[]; leads: Lead[]; visits: Visit[];
  prices: Record<string, number>;     // builder price edits, ₹ lakh
  brokers: Broker[];
}

export const HOLD_MIN = 30;           // a broker hold lasts 30 minutes (one 15-minute extension)
export const EXTEND_MIN = 15;
export const LOCK_DAYS = 60;          // a registered client stays with the broker who registered them
const KEY = 'pys-sales-demo-v1';
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const BASE = new Map(UNITS.map((u) => [u.id, u.status]));   // starting inventory from units.ts

export const BROKERS: Broker[] = [
  { slug: 'ramesh', name: 'Ramesh Patel', firm: 'Shree Hari Realty', phone: '+91 90000 00101', area: 'Sarthana' },
  { slug: 'kiran', name: 'Kiran Desai', firm: 'Desai Properties', phone: '+91 90000 00102', area: 'Varachha' },
  { slug: 'mehul', name: 'Mehul Savani', firm: 'Savani Estate', phone: '+91 90000 00103', area: 'Kamrej' },
  { slug: 'nidhi', name: 'Nidhi Shah', firm: 'HomeKey Advisors', phone: '+91 90000 00104', area: 'Adajan' },
  { slug: 'jay', name: 'Jay Vaghasiya', firm: 'Vaghasiya Realtors', phone: '+91 90000 00105', area: 'Mota Varachha' },
  { slug: 'pooja', name: 'Pooja Joshi', firm: 'NestWay Surat', phone: '+91 90000 00106', area: 'Pal' },
];

// ------------------------------------------------------------------ helpers
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const FIRST = ['Hiren', 'Bhavna', 'Ketan', 'Dhara', 'Nilesh', 'Komal', 'Paresh', 'Jignesh', 'Hetal', 'Vipul', 'Krupa', 'Sagar', 'Rina', 'Alpesh', 'Mitesh', 'Payal', 'Darshan', 'Urvi', 'Chirag', 'Ankita'];
const LAST = ['Kakadiya', 'Gajera', 'Vekariya', 'Sutariya', 'Dholakiya', 'Ghoghari', 'Lathiya', 'Moradiya', 'Bhalala', 'Rupareliya', 'Savaliya', 'Kathiriya'];
const TAG_W: Record<string, number> = { 'Garden facing': 1.7, 'Garden & campus facing': 1.45, 'Open side facing': 0.85, 'Road facing': 1 };
export const maskPhone = (p: string) => p.replace(/\d(?=\d{2})/g, (d, i) => (i < 7 ? d : '•'));

function seed(now = Date.now()): State {
  const r = rng(20261204);
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
  const open = UNITS.filter((u) => BASE.get(u.id) !== 'sold');
  const weight = (u: Unit) => (TAG_W[u.tag] ?? 1) * (u.type === 'A' ? 1.25 : 1) * (u.floor >= 8 && u.floor <= 13 ? 1.6 : u.floor <= 3 ? 0.55 : 1);
  const tot = open.reduce((s, u) => s + weight(u), 0);
  const pickUnit = () => { let x = r() * tot; for (const u of open) { x -= weight(u); if (x <= 0) return u; } return open[0]; };
  const brokerW = ['ramesh', 'ramesh', 'ramesh', 'kiran', 'kiran', 'mehul', 'nidhi', 'nidhi', 'jay', 'pooja'];
  const events: Ev[] = [];
  for (let d = 13; d >= 0; d--) {
    const n = 55 + Math.floor(r() * 40) + (13 - d) * 3;      // interest grows as brokers start sharing links
    for (let i = 0; i < n; i++) {
      const t = now - d * DAY - Math.floor(r() * (d === 0 ? 10 * HOUR : DAY));
      const u = pickUnit();
      const broker = r() < 0.72 ? pick(brokerW) : undefined;
      events.push({ id: uid() + i, t, type: 'open', unit: u.id, broker, secs: 12 + Math.floor(r() * 200), who: 'buyer' });
      if (r() < 0.09) events.push({ id: uid() + 'w' + i, t: t + 40_000, type: 'wa', unit: u.id, broker, who: 'buyer' });
    }
  }
  const leads: Lead[] = [];
  for (let i = 0; i < 38; i++) {
    const at = now - Math.floor(r() * 13 * DAY) - HOUR;
    const broker = r() < 0.8 ? pick(brokerW) : undefined;
    const st: Stage[] = ['new', 'new', 'new', 'visit', 'visit', 'negotiation', 'booked', 'lost'];
    leads.push({
      id: 'L' + (1001 + i), name: `${pick(FIRST)} ${pick(LAST)}`, phone: `+91 9${Math.floor(r() * 9e8 + 1e8)}`,
      unit: pickUnit().id, broker, source: broker ? 'Broker link' : pick(['Website', 'WhatsApp', 'Walk-in']),
      at, lockUntil: at + LOCK_DAYS * DAY, stage: pick(st),
    });
    events.push({ id: uid() + 'L' + i, t: at, type: 'register', unit: leads[i].unit, broker, who: broker ? 'broker' : 'buyer', note: leads[i].name });
  }
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const slots = [11, 12.5, 15, 16.5, 17.5, 18.5];
  const visits: Visit[] = slots.map((h, i) => {
    const L = leads[i * 3];
    const slot = today.getTime() + h * HOUR;
    const status: Visit['status'] = slot < now - HOUR ? (i === 1 ? 'noshow' : 'done') : slot < now ? 'onsite' : 'scheduled';
    return { id: 'V' + (501 + i), lead: L.id, name: L.name, unit: L.unit, broker: L.broker, slot, status,
      inAt: status === 'done' || status === 'onsite' ? slot + 6 * MIN : undefined, outAt: status === 'done' ? slot + 52 * MIN : undefined };
  });
  const holds: Record<string, Hold> = {};
  [['kiran', 14], ['mehul', 22], ['nidhi', 9]].forEach(([b, m], i) => {
    const u = open.filter((x) => BASE.get(x.id) === 'available')[37 + i * 41];
    holds[u.id] = { unit: u.id, broker: b as string, client: `${pick(FIRST)} ${pick(LAST)}`, phone: '+91 98•••••••', at: now - (HOLD_MIN - (m as number)) * MIN, until: now + (m as number) * MIN };
  });
  events.sort((a, b) => a.t - b.t);
  return { v: 1, seededAt: now, status: {}, holds, events, leads, visits, prices: {}, brokers: BROKERS };
}

// ------------------------------------------------------------------ the store
type Listener = (why: string) => void;
class SalesStore {
  s: State;
  private ls = new Set<Listener>();
  private bc: BroadcastChannel | null = null;
  private heatCache: { at: number; map: Map<string, number>; raw: Map<string, { opens: number; secs: number; wa: number; holds: number; visits: number; brokers: Set<string> }> } | null = null;

  constructor() {
    this.s = this.load() ?? seed();
    // sample activity is relative to "today": yesterday's demo would show expired holds and zero views, so refresh it
    // (the builder's own edits — statuses, prices, added partners — are kept)
    if (new Date(this.s.seededAt).toDateString() !== new Date().toDateString()) {
      const { status, prices, brokers } = this.s;
      this.s = { ...seed(), status, prices, brokers: brokers?.length ? brokers : BROKERS };
    }
    this.save();
    try { this.bc = new BroadcastChannel('pys-sales'); this.bc.onmessage = (e) => this.remote(e.data); } catch { /* old browser */ }
    addEventListener('storage', (e) => { if (e.key === KEY) this.remote({ why: 'storage' }); });
    this.apply();
    setInterval(() => this.tick(), 1000);
  }
  private load(): State | null {
    try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); return j && j.v === 1 ? j : null; } catch { return null; }
  }
  private save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.s)); } catch { this.s.events = this.s.events.slice(-1500); try { localStorage.setItem(KEY, JSON.stringify(this.s)); } catch { /* full */ } }
  }
  private remote(msg: { why?: string }) {
    const n = this.load();
    if (!n) return;
    this.s = n; this.heatCache = null; this.apply();
    this.ls.forEach((f) => f('remote:' + (msg?.why ?? '')));
  }
  private commit(why: string) {
    if (this.s.events.length > 4000) this.s.events = this.s.events.slice(-3500);
    this.heatCache = null;
    this.save(); this.apply();
    try { this.bc?.postMessage({ why }); } catch { /* closed */ }
    this.ls.forEach((f) => f(why));
  }
  private expiredSeen = new Set<string>();
  private tick() {
    const now = Date.now();
    let changed = false;
    for (const h of Object.values(this.s.holds)) if (h.until <= now && !this.expiredSeen.has(h.unit + h.until)) { this.expiredSeen.add(h.unit + h.until); changed = true; }
    if (changed) { this.apply(); this.ls.forEach((f) => f('expire')); }
    this.ls.forEach((f) => f('tick'));
  }
  /** Write the live status into every Unit so the existing 3D, lists and labels just work. */
  apply() {
    for (const u of UNITS) u.status = this.statusOf(u.id);
  }
  statusOf(id: string): Status {
    const o = this.s.status[id];
    if (o === 'sold') return 'sold';
    if (this.activeHold(id)) return 'hold';
    return o ?? BASE.get(id) ?? 'available';
  }
  activeHold(id: string) { const h = this.s.holds[id]; return h && h.until > Date.now() ? h : null; }
  on(f: Listener) { this.ls.add(f); return () => this.ls.delete(f); }
  get state() { return this.s; }

  log(e: Omit<Ev, 'id' | 't'> & { t?: number }, commit = true) {
    this.s.events.push({ id: uid(), t: Date.now(), ...e });
    if (commit) this.commit('event:' + e.type);
  }
  broker(slug?: string | null) { return slug ? this.s.brokers.find((b) => b.slug === slug) ?? null : null; }
  price(id: string) { const u = UNIT_BY_ID.get(id)!; return this.s.prices[id] ?? samplePrice(u); }
  basePrice(id: string) { return samplePrice(UNIT_BY_ID.get(id)!); }

  // ---------------- broker actions
  hold(unit: string, broker: string, client: string, phone: string): { ok: true } | { ok: false; reason: 'taken' | 'sold' | 'limit'; until?: number } {
    const st = this.statusOf(unit);
    if (st === 'sold') return { ok: false, reason: 'sold' };
    const h = this.activeHold(unit);
    if (h && h.broker !== broker) return { ok: false, reason: 'taken', until: h.until };
    if (st === 'hold' && !h) return { ok: false, reason: 'taken' };
    const mine = Object.values(this.s.holds).filter((x) => x.broker === broker && x.until > Date.now()).length;
    if (!h && mine >= 3) return { ok: false, reason: 'limit' };
    const now = Date.now();
    this.s.holds[unit] = { unit, broker, client, phone, at: now, until: now + HOLD_MIN * MIN };
    this.registerClient(client, phone, broker, unit, false);
    this.log({ type: 'hold', unit, broker, who: 'broker', note: client }, false);
    this.commit('hold');
    return { ok: true };
  }
  extend(unit: string, broker: string) {
    const h = this.activeHold(unit);
    if (!h || h.broker !== broker || h.extended) return false;
    h.until += EXTEND_MIN * MIN; h.extended = true;
    this.log({ type: 'hold', unit, broker, who: 'broker', note: 'extended' }, false);
    this.commit('extend');
    return true;
  }
  release(unit: string, who: Role, broker?: string) {
    const h = this.s.holds[unit];
    if (!h) return;
    delete this.s.holds[unit];
    this.log({ type: 'release', unit, broker: broker ?? h.broker, who }, false);
    this.commit('release');
  }
  /** Register a client to a broker. Returns the existing lead if another broker already owns this phone number. */
  registerClient(name: string, phone: string, broker: string | undefined, unit?: string, commit = true): { lead: Lead; conflict: boolean } {
    const key = phone.replace(/\D/g, '').slice(-10);
    const now = Date.now();
    const ex = key.length >= 10 ? this.s.leads.find((l) => l.phone.replace(/\D/g, '').slice(-10) === key && l.lockUntil > now) : undefined;
    if (ex) {
      if (ex.broker && broker && ex.broker !== broker) return { lead: ex, conflict: true };
      if (unit) ex.unit = unit;
      if (commit) this.commit('register');
      return { lead: ex, conflict: false };
    }
    const lead: Lead = { id: 'L' + (1001 + this.s.leads.length), name: name || 'Client', phone, unit, broker, source: broker ? 'Broker link' : 'Website', at: now, lockUntil: now + LOCK_DAYS * DAY, stage: 'new' };
    this.s.leads.push(lead);
    this.log({ type: 'register', unit, broker, who: broker ? 'broker' : 'buyer', note: lead.name }, false);
    if (commit) this.commit('register');
    return { lead, conflict: false };
  }
  bookVisit(name: string, phone: string, unit: string | undefined, slot: number, broker?: string) {
    const r = this.registerClient(name, phone, broker, unit, false);
    const lead = r.lead;
    if (lead.stage === 'new') lead.stage = 'visit';
    const v: Visit = { id: 'V' + (501 + this.s.visits.length), lead: lead.id, name: lead.name, unit, broker: lead.broker, slot, status: 'scheduled' };
    this.s.visits.push(v);
    this.log({ type: 'visit', unit, broker: lead.broker, who: broker ? 'broker' : 'buyer', note: name }, false);
    this.commit('visit');
    return { visit: v, conflict: r.conflict, lead };
  }

  // ---------------- builder actions
  setStatus(unit: string, status: Status) {
    if (status === 'available') { delete this.s.status[unit]; if (BASE.get(unit) !== 'available') this.s.status[unit] = 'available'; delete this.s.holds[unit]; }
    else { this.s.status[unit] = status; if (status === 'sold') delete this.s.holds[unit]; }
    if (status === 'sold') this.s.leads.filter((l) => l.unit === unit && l.stage !== 'lost').slice(-1).forEach((l) => (l.stage = 'booked'));
    this.log({ type: 'status', unit, who: 'builder', note: status }, false);
    this.commit('status');
  }
  setPrice(unit: string, lakh: number) {
    this.s.prices[unit] = Math.round(lakh * 20) / 20;
    this.log({ type: 'price', unit, who: 'builder', note: String(this.s.prices[unit]) }, false);
    this.commit('price');
  }
  checkIn(id: string) { const v = this.s.visits.find((x) => x.id === id); if (!v) return; v.status = 'onsite'; v.inAt = Date.now(); this.log({ type: 'checkin', unit: v.unit, broker: v.broker, who: 'builder', note: v.name }, false); this.commit('checkin'); }
  checkOut(id: string) { const v = this.s.visits.find((x) => x.id === id); if (!v) return; v.status = 'done'; v.outAt = Date.now(); this.log({ type: 'checkout', unit: v.unit, broker: v.broker, who: 'builder', note: v.name }, false); this.commit('checkout'); }
  setStage(id: string, stage: Stage) { const l = this.s.leads.find((x) => x.id === id); if (!l) return; l.stage = stage; this.commit('stage'); }
  reset() { this.s = seed(); this.commit('reset'); }

  // ---------------- analytics
  /** Interest score per unit, 0..1 (opens + time spent + WhatsApp taps + holds + visits). */
  heat() {
    if (this.heatCache && Date.now() - this.heatCache.at < 5000) return this.heatCache;
    const raw = new Map<string, { opens: number; secs: number; wa: number; holds: number; visits: number; brokers: Set<string> }>();
    const get = (id: string) => raw.get(id) ?? (raw.set(id, { opens: 0, secs: 0, wa: 0, holds: 0, visits: 0, brokers: new Set() }), raw.get(id)!);
    for (const e of this.s.events) {
      if (!e.unit) continue;
      const g = get(e.unit);
      if (e.type === 'open') { g.opens++; g.secs += e.secs ?? 20; }
      else if (e.type === 'wa') g.wa++;
      else if (e.type === 'hold') g.holds++;
      else if (e.type === 'visit') g.visits++;
      if (e.broker) g.brokers.add(e.broker);
    }
    const score = new Map<string, number>();
    let max = 0;
    for (const [id, g] of raw) { const v = g.opens + g.secs / 90 + g.wa * 4 + g.holds * 6 + g.visits * 8; score.set(id, v); max = Math.max(max, v); }
    for (const [id, v] of score) score.set(id, max ? Math.sqrt(v / max) : 0);
    this.heatCache = { at: Date.now(), map: score, raw };
    return this.heatCache;
  }
  since(ms: number) { const t0 = Date.now() - ms; return this.s.events.filter((e) => e.t >= t0); }
  brokerStats(slug: string, ms = 7 * DAY) {
    const ev = this.since(ms).filter((e) => e.broker === slug);
    return {
      opens: ev.filter((e) => e.type === 'open').length,
      wa: ev.filter((e) => e.type === 'wa').length,
      holds: ev.filter((e) => e.type === 'hold' && e.note !== 'extended').length,
      leads: this.s.leads.filter((l) => l.broker === slug && l.at > Date.now() - ms).length,
      visits: this.s.visits.filter((v) => v.broker === slug && v.slot > Date.now() - ms).length,
      booked: this.s.leads.filter((l) => l.broker === slug && l.stage === 'booked').length,
    };
  }
}

export const sales = new SalesStore();
/** The app's own folder URL, so links and files work at a domain root and inside a sandboxed host alike. */
export const APP_BASE = location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
const ROOT_OK = /(^|\.)(vercel\.app|localhost)$|^127\.|kapadiya\.tech$/.test(location.hostname);
export const appLink = (query = '', hash = '') => `${APP_BASE}${ROOT_OK ? '' : 'index.html'}${query}${hash}`;
export const T = { MIN, HOUR, DAY };

// ------------------------------------------------------------------ who is looking (broker link attribution)
const params = new URLSearchParams(location.search);
function readCp(): string | null {
  const q = params.get('cp');
  try {
    if (q) { localStorage.setItem('pys-cp', JSON.stringify({ slug: q.toLowerCase(), at: Date.now() })); return q.toLowerCase(); }
    const j = JSON.parse(localStorage.getItem('pys-cp') || 'null');
    if (j && Date.now() - j.at < LOCK_DAYS * DAY) return j.slug;
  } catch { /* private mode */ }
  return null;
}
/** The broker whose link brought this visitor (kept for 60 days, like a cookie). */
export const viaBroker = (() => { const s = readCp(); return s && sales.broker(s) ? s : null; })();

let role: Role = (params.get('role') as Role) || (params.get('cp') ? 'broker' : 'buyer');
if (!['buyer', 'broker', 'builder'].includes(role)) role = 'buyer';
const roleLs = new Set<(r: Role) => void>();
export const getRole = () => role;
export function setRole(r: Role) { role = r; roleLs.forEach((f) => f(r)); }
export const onRole = (f: (r: Role) => void) => roleLs.add(f);
/** The broker using the app in broker mode (demo: the link's broker, else Ramesh). */
export const meBroker = () => (viaBroker ?? 'ramesh');

export function fmtLeft(ms: number) {
  if (ms <= 0) return '0:00';
  const s = Math.ceil(ms / 1000), m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
export function ago(t: number) {
  const d = Date.now() - t;
  if (d < MIN) return tx('just now', 'હમણાં', 'अभी');
  if (d < HOUR) { const n = Math.floor(d / MIN); return tx(`${n} min ago`, `${n} મિનિટ પહેલાં`, `${n} मिनट पहले`); }
  if (d < DAY) { const n = Math.floor(d / HOUR); return tx(`${n} h ago`, `${n} કલાક પહેલાં`, `${n} घंटे पहले`); }
  const n = Math.floor(d / DAY); return tx(`${n} d ago`, `${n} દિવસ પહેલાં`, `${n} दिन पहले`);
}

// ------------------------------------------------------------------ live activity simulator (demo only)
let sim = 0;
export function startSimulator(everyMs = 7000) {
  if (sim) return;
  const others = BROKERS.filter((b) => b.slug !== 'ramesh');
  sim = window.setInterval(() => {
    const avail = UNITS.filter((u) => u.status === 'available');
    const u = avail[Math.floor(Math.random() * avail.length)];
    const b = others[Math.floor(Math.random() * others.length)];
    const x = Math.random();
    if (x < 0.1 && u) {
      sales.hold(u.id, b.slug, `${FIRST[Math.floor(Math.random() * FIRST.length)]} ${LAST[Math.floor(Math.random() * LAST.length)]}`, '+91 98•••••••');
    } else if (x < 0.17) {
      sales.registerClient(`${FIRST[Math.floor(Math.random() * FIRST.length)]} ${LAST[Math.floor(Math.random() * LAST.length)]}`, `+91 9${Math.floor(Math.random() * 9e8 + 1e8)}`, b.slug, u?.id);
    } else if (u) {
      sales.log({ type: 'open', unit: u.id, broker: Math.random() < 0.7 ? b.slug : undefined, secs: 15 + Math.floor(Math.random() * 160), who: 'buyer' });
    }
  }, everyMs);
}
export function stopSimulator() { clearInterval(sim); sim = 0; }
