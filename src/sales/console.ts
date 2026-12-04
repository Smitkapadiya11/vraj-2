// Builder's sales console: live inventory (stacking plan), broker network, leads with 60-day client lock,
// today's site visits with check-in timers, demand heatmap and a live activity feed.
import QRCode from 'qrcode';
import { UNITS, UNIT_BY_ID, TOWERS, type Status } from '../data/units';
import { L, TAG3 } from '../data/i18nContent';
import { sales, maskPhone, fmtLeft, ago, T, LOCK_DAYS, appLink, type Ev, type Stage } from './store';
import { lakhTxt, emiFor, inr } from './pricing';
import { heatCss } from './heat';
import './console.css';

type Tab = 'overview' | 'inventory' | 'brokers' | 'leads' | 'activity';
interface Opts { embedded?: boolean; onClose?: () => void; onHeat3D?: () => void; startTab?: Tab; onShowUnit?: (id: string) => void }

const STATUS_LABEL: Record<Status, string> = { available: 'Available', hold: 'On hold', sold: 'Booked' };
const bname = (slug?: string) => (slug ? sales.broker(slug)?.name ?? slug : 'Direct');
const short = (n?: string) => (n ? n.split(' ').map((p, i) => (i ? p[0] + '.' : p)).join(' ') : '');
export const brokerLink = (slug: string) => appLink(`?cp=${slug}`);

export function evText(e: Ev) {
  const via = e.broker ? ` <span class="via">via ${bname(e.broker)}</span>` : '';
  switch (e.type) {
    case 'open': return `Buyer opened <b>${e.unit}</b> for ${Math.floor((e.secs ?? 0) / 60)}m ${(e.secs ?? 0) % 60}s${via}`;
    case 'wa': return `WhatsApp enquiry on <b>${e.unit}</b>${via}`;
    case 'hold': return e.note === 'extended' ? `${bname(e.broker)} extended the hold on <b>${e.unit}</b>` : `<b>${bname(e.broker)}</b> held <b>${e.unit}</b> for ${short(e.note)}`;
    case 'release': return `<b>${e.unit}</b> released${e.who === 'builder' ? ' by the builder' : ''}`;
    case 'status': return `Builder marked <b>${e.unit}</b> ${STATUS_LABEL[e.note as Status] ?? e.note}`;
    case 'register': return `New client ${short(e.note)} registered${e.broker ? ` by <b>${bname(e.broker)}</b> · locked ${LOCK_DAYS} days` : ''}`;
    case 'visit': return `Site visit booked: ${short(e.note)}${e.unit ? ` · <b>${e.unit}</b>` : ''}${via}`;
    case 'checkin': return `${short(e.note)} arrived on site${e.unit ? ` for <b>${e.unit}</b>` : ''}`;
    case 'checkout': return `${short(e.note)} left the site`;
    case 'ai': return `AI question: “${(e.note ?? '').replace(/</g, '&lt;')}”${via}`;
    case 'price': return `Price of <b>${e.unit}</b> set to ${lakhTxt(+(e.note ?? 0))}`;
    case 'share': return e.note === 'joined' ? `<b>${bname(e.broker)}</b> joined the broker network` : `${bname(e.broker)} shared ${e.unit ? `<b>${e.unit}</b> with a client` : "today's inventory"}`;
    default: return e.type;
  }
}
const EV_ICON: Record<string, string> = { open: '👁', wa: '💬', hold: '🔒', release: '🔓', status: '🏷', register: '🪪', visit: '📅', checkin: '📍', checkout: '🚗', ai: '✦', price: '₹', share: '📤', lead: '🪪' };

export function mountConsole(root: HTMLElement, opts: Opts = {}) {
  let tab: Tab = opts.startTab ?? 'overview';
  let mode: 'status' | 'heat' = 'status';
  let sel: string | null = null;
  let feedFilter = 'all';
  let resetArmed = false;
  root.classList.add('pys-console');

  function frame(body: string) {
    const holds = Object.values(sales.state.holds).filter((h) => h.until > Date.now()).length;
    root.innerHTML = `
      <header class="c-top">
        <div class="c-brand"><img src="./img/logo.png" alt=""><div><b>Vraj Platinum</b><small>Sales console · PinYourSite</small></div></div>
        <span class="c-live"><i></i>Live</span>
        <span class="c-demo">DEMO · sample data</span>
        <nav class="c-tabs">${([['overview', 'Overview'], ['inventory', 'Inventory'], ['brokers', 'Brokers'], ['leads', 'Leads & visits'], ['activity', 'Activity']] as [Tab, string][])
          .map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}${k === 'inventory' && holds ? ` <em>${holds}</em>` : ''}</button>`).join('')}</nav>
        <div class="c-right">${opts.onHeat3D ? '<button class="c-btn" id="cHeat3d">Heatmap in 3D</button>' : ''}<button class="c-btn ghost" id="cReset" title="Reset demo data">${resetArmed ? 'Tap again to reset' : 'Reset demo'}</button>${opts.onClose ? '<button class="c-x" id="cClose" aria-label="Close">×</button>' : ''}</div>
      </header>
      <main class="c-main">${body}</main>`;
    root.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab as Tab; sel = null; render(); }));
    const x = root.querySelector<HTMLElement>('#cClose'); if (x) x.onclick = () => opts.onClose?.();
    const h = root.querySelector<HTMLElement>('#cHeat3d'); if (h) h.onclick = () => opts.onHeat3D?.();
    root.querySelector<HTMLElement>('#cReset')!.onclick = () => { if (resetArmed) { resetArmed = false; sales.reset(); } else { resetArmed = true; render(); setTimeout(() => { resetArmed = false; }, 4000); } };
  }

  // ---------------------------------------------------------------- overview
  function overview() {
    const now = Date.now();
    const day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const today = sales.state.events.filter((e) => e.t >= day0.getTime());
    const count = (s: Status) => UNITS.filter((u) => u.status === s).length;
    const brokerHolds = Object.values(sales.state.holds).filter((h) => h.until > now);
    const visitsToday = sales.state.visits.filter((v) => v.slot >= day0.getTime() && v.slot < day0.getTime() + T.DAY);
    // 14-day interest bars
    const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(day0); d.setDate(d.getDate() - 13 + i); return d.getTime(); });
    const perDay = days.map((d) => sales.state.events.filter((e) => e.type === 'open' && e.t >= d && e.t < d + T.DAY).length);
    const max = Math.max(...perDay, 1);
    const bars = perDay.map((v, i) => `<g><rect x="${i * 22 + 4}" y="${90 - (v / max) * 80}" width="16" height="${(v / max) * 80}" rx="3" class="${i === 13 ? 'today' : ''}"><title>${new Date(days[i]).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}: ${v} buyer views</title></rect></g>`).join('');
    // funnel, last 7 days
    const wk = now - 7 * T.DAY;
    const f = [
      ['Flat views', sales.state.events.filter((e) => e.type === 'open' && e.t > wk).length],
      ['Enquiries', sales.state.events.filter((e) => (e.type === 'wa' || e.type === 'register') && e.t > wk).length],
      ['Site visits', sales.state.visits.filter((v) => v.slot > wk && v.slot < now + 7 * T.DAY).length],
      ['Booked via system', sales.state.leads.filter((l) => l.stage === 'booked').length],
    ] as [string, number][];
    const fmax = Math.max(f[0][1], 1);
    // hottest available flats + price suggestions
    const heat = sales.heat();
    const hot = UNITS.filter((u) => u.status === 'available').map((u) => ({ u, v: heat.map.get(u.id) ?? 0 })).sort((a, b) => b.v - a.v).slice(0, 6);
    const cold = UNITS.filter((u) => u.status === 'available').map((u) => ({ u, v: heat.map.get(u.id) ?? 0 })).sort((a, b) => a.v - b.v).slice(0, 3);
    const feed = sales.state.events.slice(-9).reverse();
    return `
      <section class="c-kpis">
        <div class="kpi"><small>Available</small><b class="ok">${count('available')}</b><span>of 336 homes</span></div>
        <div class="kpi"><small>On hold</small><b class="hold">${count('hold')}</b><span>${brokerHolds.length} by brokers, live timers</span></div>
        <div class="kpi"><small>Booked</small><b class="sold">${count('sold')}</b><span>${Math.round(count('sold') / 3.36)}% sold</span></div>
        <div class="kpi"><small>Buyer views today</small><b>${today.filter((e) => e.type === 'open').length}</b><span>${today.filter((e) => e.type === 'open' && e.broker).length} from broker links</span></div>
        <div class="kpi"><small>New clients today</small><b>${today.filter((e) => e.type === 'register').length}</b><span>${today.filter((e) => e.type === 'wa').length} WhatsApp taps</span></div>
        <div class="kpi"><small>Site visits today</small><b>${visitsToday.length}</b><span>${visitsToday.filter((v) => v.status === 'onsite').length} on site now · ${visitsToday.filter((v) => v.status === 'done').length} done</span></div>
      </section>
      <section class="c-grid2">
        <div class="c-card"><h4>Buyer interest, last 14 days</h4><svg viewBox="0 0 312 96" class="bars">${bars}</svg><p class="c-note">Every flat a buyer opens is counted, with time spent and the broker link it came from.</p></div>
        <div class="c-card"><h4>Funnel, last 7 days</h4>${f.map(([k, v]) => `<div class="fun"><span>${k}</span><i style="width:${Math.max(4, (v / fmax) * 100)}%"></i><b>${v}</b></div>`).join('')}</div>
      </section>
      <section class="c-grid2">
        <div class="c-card"><h4>Hottest available flats <small>→ consider a price rise</small></h4>
          <table class="c-t"><thead><tr><th>Flat</th><th>Interest</th><th>Views</th><th>Brokers</th><th>Price</th><th></th></tr></thead><tbody>
          ${hot.map(({ u, v }) => { const r = heat.raw.get(u.id); return `<tr><td><b>${u.id}</b><small>${L(TAG3[u.tag])}</small></td><td><span class="hbar"><i style="width:${v * 100}%;background:${heatCss(v)}"></i></span></td><td>${r?.opens ?? 0}</td><td>${r?.brokers.size ?? 0}</td><td>${lakhTxt(sales.price(u.id))}</td><td><button class="c-btn sm" data-raise="${u.id}">+₹0.5 L</button></td></tr>`; }).join('')}
          </tbody></table></div>
        <div class="c-card"><h4>Live activity</h4><ul class="feed">${feed.map(feedLi).join('')}</ul>
          <h4 style="margin-top:14px">Cold flats <small>→ push with an offer</small></h4>
          <p class="c-note">${cold.map(({ u }) => `<b>${u.id}</b> (floor ${u.floor}, ${L(TAG3[u.tag]).toLowerCase()})`).join(' · ')}</p></div>
      </section>`;
  }
  const feedLi = (e: Ev) => `<li class="ev-${e.type}"><span class="ic">${EV_ICON[e.type] ?? '•'}</span><span>${evText(e)}</span><time>${ago(e.t)}</time></li>`;

  // ---------------------------------------------------------------- inventory (stacking plan)
  function inventory() {
    const heat = sales.heat();
    const floors = Array.from({ length: 14 }, (_, i) => 14 - i);
    const cols = TOWERS.map((tw) => {
      const us = UNITS.filter((u) => u.tower === tw);
      return `<div class="stack"><div class="sh"><b>${tw}</b><small>${us.filter((u) => u.status === 'available').length} free</small></div>
        ${floors.map((f) => `<div class="srow"><i>${f}</i>${us.filter((u) => u.floor === f).sort((a, b) => a.no.localeCompare(b.no)).map((u) => {
          const h = sales.activeHold(u.id);
          const bg = mode === 'heat' ? `style="background:${heatCss(heat.map.get(u.id) ?? 0)}"` : '';
          return `<button class="cell s-${u.status}${sel === u.id ? ' sel' : ''}${mode === 'heat' ? ' heat' : ''}" data-u="${u.id}" ${bg} title="${u.id} · ${STATUS_LABEL[u.status]}${h ? ' · ' + bname(h.broker) : ''}">${u.id.split('-')[1]}${h ? `<em data-until="${h.until}">${fmtLeft(h.until - Date.now())}</em>` : ''}</button>`;
        }).join('')}</div>`).join('')}</div>`;
    }).join('');
    return `<section class="c-inv">
      <div class="c-card c-stackwrap">
        <div class="c-bar"><h4>Stacking plan · 6 towers × 14 floors</h4>
          <div class="seg"><button data-mode="status" class="${mode === 'status' ? 'on' : ''}">Status</button><button data-mode="heat" class="${mode === 'heat' ? 'on' : ''}">Demand heat</button></div></div>
        <div class="stacks">${cols}</div>
        <div class="legend">${mode === 'status' ? '<span><i class="s-available"></i>Available</span><span><i class="s-hold"></i>On hold (timer = broker hold)</span><span><i class="s-sold"></i>Booked</span>' : `<span>Cold</span><span class="ramp" style="background:linear-gradient(90deg,${[0, .25, .5, .75, 1].map(heatCss).join(',')})"></span><span>Hot</span>`}</div>
      </div>
      <aside class="c-card c-drawer">${sel ? drawer(sel) : '<h4>Tap any flat</h4><p class="c-note">Change its status in one tap, edit its price, release a broker hold, and see who is interested. Every broker link and buyer screen updates within a second.</p>'}</aside>
    </section>`;
  }
  function drawer(id: string) {
    const u = UNIT_BY_ID.get(id)!;
    const h = sales.activeHold(id);
    const r = sales.heat().raw.get(id);
    const v = sales.heat().map.get(id) ?? 0;
    const leads = sales.state.leads.filter((l) => l.unit === id).slice(-4).reverse();
    const p = sales.price(id);
    return `<div class="dr-h"><div><small>Tower ${u.tower} · Floor ${u.floor} · Type ${u.type}</small><h3>${id}</h3><span class="pill s-${u.status}">${STATUS_LABEL[u.status]}</span></div>${opts.onShowUnit ? `<button class="c-btn sm" id="dShow">Show in 3D</button>` : ''}</div>
      <p class="c-note">${L(TAG3[u.tag])} · ${u.roomArea} sq ft room area</p>
      <div class="dr-st">${(['available', 'hold', 'sold'] as Status[]).map((s) => `<button class="c-btn ${u.status === s ? 'on' : ''}" data-st="${s}">${STATUS_LABEL[s]}</button>`).join('')}</div>
      ${h ? `<div class="dr-hold">🔒 Held by <b>${bname(h.broker)}</b> for ${h.client}<br><small>Frees in <b data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b>${h.extended ? ' · extended once' : ''}</small><button class="c-btn sm" id="dRel">Release now</button></div>` : ''}
      <div class="dr-price"><label>Price (₹ lakh) <small>sample list ${lakhTxt(sales.basePrice(id))}</small></label><div><input id="dPrice" type="number" step="0.05" value="${p}"><button class="c-btn" id="dPriceGo">Save</button></div><small>EMI ≈ ${inr(emiFor(p))}/month</small></div>
      <h4>Interest</h4>
      <div class="dr-kv"><div><small>Heat</small><b style="color:${heatCss(v)}">${Math.round(v * 100)}</b></div><div><small>Views</small><b>${r?.opens ?? 0}</b></div><div><small>Avg time</small><b>${r && r.opens ? Math.round(r.secs / r.opens) + 's' : '–'}</b></div><div><small>Brokers</small><b>${r?.brokers.size ?? 0}</b></div></div>
      <h4>Clients on this flat</h4>
      ${leads.length ? `<ul class="mini">${leads.map((l) => `<li><b>${l.name}</b> · ${maskPhone(l.phone)}<br><small>${bname(l.broker)} · ${l.stage} · ${ago(l.at)}</small></li>`).join('')}</ul>` : '<p class="c-note">None yet.</p>'}`;
  }

  // ---------------------------------------------------------------- brokers
  function brokers() {
    const rows = sales.state.brokers.map((b) => ({ b, s: sales.brokerStats(b.slug) })).sort((a, b) => b.s.opens - a.s.opens);
    return `<section class="c-card">
      <div class="c-bar"><h4>Broker network · last 7 days</h4><form id="bAdd" class="b-add"><input name="n" placeholder="New broker name" required><input name="f" placeholder="Firm"><button class="c-btn">+ Add broker</button></form></div>
      <p class="c-note">Every broker shares their own link. Each view, WhatsApp tap, hold and visit is stamped with their name and time: no more “who brought this client” fights.</p>
      <table class="c-t"><thead><tr><th>#</th><th>Broker</th><th>Link views</th><th>WhatsApp</th><th>Holds</th><th>Clients</th><th>Visits</th><th>Booked</th><th>Link</th></tr></thead><tbody>
      ${rows.map(({ b, s }, i) => `<tr><td>${i + 1}</td><td><b>${b.name}</b><small>${b.firm} · ${b.area}</small></td><td>${s.opens}</td><td>${s.wa}</td><td>${s.holds}</td><td>${s.leads}</td><td>${s.visits}</td><td>${s.booked}</td>
        <td class="lk"><button class="c-btn sm" data-copy="${b.slug}">Copy link</button><button class="c-btn sm" data-qr="${b.slug}">QR</button></td></tr>`).join('')}
      </tbody></table>
      <div id="qrBox"></div></section>`;
  }

  // ---------------------------------------------------------------- leads & visits
  function leads() {
    const day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const vis = sales.state.visits.filter((v) => v.slot >= day0.getTime() - T.DAY).sort((a, b) => a.slot - b.slot);
    const ls = [...sales.state.leads].sort((a, b) => b.at - a.at).slice(0, 60);
    return `<section class="c-grid2 wide-left">
      <div class="c-card"><h4>Site visits · today & upcoming</h4>
        <table class="c-t"><thead><tr><th>Time</th><th>Client</th><th>Flat</th><th>Broker</th><th>Status</th><th></th></tr></thead><tbody>
        ${vis.map((v) => `<tr><td>${new Date(v.slot).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</td><td><b>${v.name}</b></td><td>${v.unit ?? '–'}</td><td>${bname(v.broker)}</td>
          <td><span class="pill v-${v.status}">${v.status === 'onsite' ? `On site <b data-since="${v.inAt}">${fmtLeft(Date.now() - (v.inAt ?? Date.now()))}</b>` : v.status === 'noshow' ? 'No-show' : v.status === 'done' ? `Done · ${Math.round(((v.outAt ?? 0) - (v.inAt ?? 0)) / T.MIN)} min` : 'Scheduled'}</span></td>
          <td>${v.status === 'scheduled' ? `<button class="c-btn sm" data-in="${v.id}">Check in</button>` : v.status === 'onsite' ? `<button class="c-btn sm" data-out="${v.id}">Check out</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>
      <div class="c-card"><h4>Client registrations <small>each client stays with the broker who registered them for ${LOCK_DAYS} days</small></h4>
        <div class="tscroll"><table class="c-t"><thead><tr><th>Client</th><th>Flat</th><th>Broker</th><th>Registered</th><th>Lock left</th><th>Stage</th></tr></thead><tbody>
        ${ls.map((l) => `<tr><td><b>${l.name}</b><small>${maskPhone(l.phone)} · ${l.source}</small></td><td>${l.unit ?? '–'}</td><td>${bname(l.broker)}</td><td>${ago(l.at)}</td><td>${l.broker ? Math.max(0, Math.ceil((l.lockUntil - Date.now()) / T.DAY)) + ' d' : '–'}</td>
          <td><select data-stage="${l.id}">${(['new', 'visit', 'negotiation', 'booked', 'lost'] as Stage[]).map((s) => `<option ${s === l.stage ? 'selected' : ''}>${s}</option>`).join('')}</select></td></tr>`).join('')}
        </tbody></table></div></div>
    </section>`;
  }

  // ---------------------------------------------------------------- activity
  function activity() {
    const types = ['all', 'open', 'wa', 'hold', 'register', 'visit', 'status', 'ai'];
    const ev = sales.state.events.filter((e) => feedFilter === 'all' || e.type === feedFilter).slice(-120).reverse();
    return `<section class="c-card"><div class="c-bar"><h4>Live activity</h4><div class="seg">${types.map((t) => `<button data-ff="${t}" class="${t === feedFilter ? 'on' : ''}">${t === 'all' ? 'All' : EV_ICON[t] + ' ' + t}</button>`).join('')}</div></div>
      <ul class="feed big">${ev.map(feedLi).join('')}</ul></section>`;
  }

  // ---------------------------------------------------------------- render + bind
  function render() {
    const body = tab === 'overview' ? overview() : tab === 'inventory' ? inventory() : tab === 'brokers' ? brokers() : tab === 'leads' ? leads() : activity();
    frame(body);
    const q = <T extends HTMLElement>(s: string) => root.querySelectorAll<T>(s);
    q('[data-mode]').forEach((b) => (b.onclick = () => { mode = b.dataset.mode as 'status' | 'heat'; render(); }));
    q('.cell').forEach((b) => (b.onclick = () => { sel = b.dataset.u!; render(); }));
    q('[data-st]').forEach((b) => (b.onclick = () => sel && sales.setStatus(sel, b.dataset.st as Status)));
    const rel = root.querySelector<HTMLElement>('#dRel'); if (rel && sel) rel.onclick = () => sales.release(sel!, 'builder');
    const pg = root.querySelector<HTMLElement>('#dPriceGo'); if (pg && sel) pg.onclick = () => sales.setPrice(sel!, +root.querySelector<HTMLInputElement>('#dPrice')!.value);
    const ds = root.querySelector<HTMLElement>('#dShow'); if (ds && sel) ds.onclick = () => opts.onShowUnit?.(sel!);
    q('[data-raise]').forEach((b) => (b.onclick = () => { const id = b.dataset.raise!; sales.setPrice(id, sales.price(id) + 0.5); }));
    q('[data-copy]').forEach((b) => (b.onclick = async () => { try { await navigator.clipboard.writeText(brokerLink(b.dataset.copy!)); b.textContent = 'Copied ✓'; } catch { b.textContent = brokerLink(b.dataset.copy!); } }));
    q('[data-qr]').forEach((b) => (b.onclick = async () => {
      const slug = b.dataset.qr!, br = sales.broker(slug)!;
      const url = await QRCode.toDataURL(brokerLink(slug), { margin: 1, width: 220, color: { dark: '#1b1410', light: '#ffffff' } });
      root.querySelector('#qrBox')!.innerHTML = `<div class="qr"><img src="${url}" alt="QR"><div><b>${br.name}</b><small>${br.firm}</small><code>${brokerLink(slug)}</code><p class="c-note">Print on visiting cards and site boards. Every scan is credited to ${br.name.split(' ')[0]}.</p></div></div>`;
    }));
    const add = root.querySelector<HTMLFormElement>('#bAdd');
    if (add) add.onsubmit = (e) => {
      e.preventDefault();
      const name = (add.elements.namedItem('n') as HTMLInputElement).value.trim(); if (!name) return;
      const firm = (add.elements.namedItem('f') as HTMLInputElement).value.trim() || 'New partner';
      let slug = name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 12) || 'cp' + (Date.now() % 1000);
      if (sales.broker(slug)) slug += Date.now() % 100;
      sales.state.brokers.push({ slug, name, firm, phone: '+91 90000 00199', area: 'Surat' });
      (document.activeElement as HTMLElement | null)?.blur();
      sales.log({ type: 'share', broker: slug, who: 'builder', note: 'joined' });
    };
    q('[data-in]').forEach((b) => (b.onclick = () => sales.checkIn(b.dataset.in!)));
    q('[data-out]').forEach((b) => (b.onclick = () => sales.checkOut(b.dataset.out!)));
    q<HTMLSelectElement>('[data-stage]').forEach((s) => (s.onchange = () => sales.setStage(s.dataset.stage!, s.value as Stage)));
    q('[data-ff]').forEach((b) => (b.onclick = () => { feedFilter = b.dataset.ff!; render(); }));
  }
  function tickTimers() {
    root.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => (el.textContent = fmtLeft(+el.dataset.until! - Date.now())));
    root.querySelectorAll<HTMLElement>('[data-since]').forEach((el) => (el.textContent = fmtLeft(Date.now() - +el.dataset.since!)));
  }
  let pend = 0;
  const off = sales.on((why) => {
    if (why === 'tick') { tickTimers(); return; }
    if (root.querySelector('input:focus, select:focus')) return;  // don't wipe what the builder is typing
    cancelAnimationFrame(pend);
    pend = requestAnimationFrame(render);
  });
  render();
  return {
    destroy() { off(); root.innerHTML = ''; },
    show(t: Tab, unit?: string) { tab = t; sel = unit ?? sel; render(); },
  };
}
