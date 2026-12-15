// Builder's sales console: live inventory (stacking plan), broker network, leads with 60-day client lock,
// today's site visits with check-in timers, demand heatmap and a live activity feed.
import QRCode from 'qrcode';
import { UNITS, UNIT_BY_ID, TOWERS, type Status } from '../data/units';
import { L, TAG3 } from '../data/i18nContent';
import { sales, maskPhone, fmtLeft, ago, T, LOCK_DAYS, appLink, type Ev, type Stage } from './store';
import { lakhTxt, emiFor, inr } from './pricing';
import { heatCss } from './heat';
import { onLang, tx as tr, typ, sqft, locale } from '../ui/i18n';
import { icon } from '../ui/icons';
import './console.css';

type Tab = 'overview' | 'inventory' | 'brokers' | 'leads' | 'activity';
interface Opts { embedded?: boolean; onClose?: () => void; onHeat3D?: () => void; startTab?: Tab; onShowUnit?: (id: string) => void }

const STATUS_LABEL = { get available() { return tr('Available', 'ઉપલબ્ધ', 'उपलब्ध'); }, get hold() { return tr('On hold', 'હોલ્ડ', 'होल्ड'); }, get sold() { return tr('Booked', 'બુક', 'बुक'); } } as Record<Status, string>;
const STAGE = (s: Stage) => ({ new: tr('New', 'નવા', 'नया'), visit: tr('Visit', 'વિઝિટ', 'विज़िट'), negotiation: tr('Negotiation', 'વાતચીત', 'बातचीत'), booked: tr('Booked', 'બુક', 'बुक'), lost: tr('Lost', 'ગુમાવ્યા', 'खोया') })[s];
const SOURCE = (s: string) => ({ 'Broker link': tr('Broker link', 'બ્રોકર લિંક', 'ब्रोकर लिंक'), Website: tr('Website', 'વેબસાઇટ', 'वेबसाइट'), 'Walk-in': tr('Walk-in', 'સીધા આવેલ', 'सीधे आए') } as Record<string, string>)[s] ?? s;
const bname = (slug?: string) => (slug ? sales.broker(slug)?.name ?? slug : tr('Direct', 'ડાયરેક્ટ', 'डायरेक्ट'));
const short = (n?: string) => (n ? n.split(' ').map((p, i) => (i ? p[0] + '.' : p)).join(' ') : '');
export const brokerLink = (slug: string) => appLink(`?cp=${slug}`);

export function evText(e: Ev) {
  const b = `<b>${bname(e.broker)}</b>`, u = `<b>${e.unit}</b>`, n = short(e.note);
  const via = e.broker ? ` <span class="via">${bname(e.broker)}</span>` : '';
  const m = Math.floor((e.secs ?? 0) / 60), sec = (e.secs ?? 0) % 60;
  switch (e.type) {
    case 'open': return `${tr(`Buyer opened ${u} for ${m}m ${sec}s`, `ગ્રાહકે ${u} ${m}મિ ${sec}સે જોયો`, `ग्राहक ने ${u} ${m}मि ${sec}से देखा`)}${via}`;
    case 'wa': return `${tr(`WhatsApp enquiry on ${u}`, `${u} માટે WhatsApp પૂછપરછ`, `${u} के लिए WhatsApp पूछताछ`)}${via}`;
    case 'hold': return e.note === 'extended' ? tr(`${b} extended the hold on ${u}`, `${b}એ ${u}નો હોલ્ડ લંબાવ્યો`, `${b} ने ${u} का होल्ड बढ़ाया`) : tr(`${b} held ${u} for ${n}`, `${b}એ ${n} માટે ${u} હોલ્ડ કર્યો`, `${b} ने ${n} के लिए ${u} होल्ड किया`);
    case 'release': return tr(`${u} released`, `${u} છૂટો થયો`, `${u} खुल गया`);
    case 'status': { const st = STATUS_LABEL[e.note as Status] ?? e.note; return tr(`Builder marked ${u} ${st}`, `બિલ્ડરે ${u} "${st}" કર્યો`, `बिल्डर ने ${u} "${st}" किया`); }
    case 'register': return e.broker ? tr(`${b} registered ${n} for ${LOCK_DAYS} days`, `${b}એ ${n}ને ${LOCK_DAYS} દિવસ માટે નોંધ્યા`, `${b} ने ${n} को ${LOCK_DAYS} दिन के लिए दर्ज किया`) : tr(`New client ${n}`, `નવા ગ્રાહક ${n}`, `नया ग्राहक ${n}`);
    case 'visit': return `${tr(`Site visit booked: ${n}`, `સાઇટ વિઝિટ બુક: ${n}`, `साइट विज़िट बुक: ${n}`)}${e.unit ? `, ${u}` : ''}${via}`;
    case 'checkin': return tr(`${n} arrived on site`, `${n} સાઇટ પર આવ્યા`, `${n} साइट पर आए`);
    case 'checkout': return tr(`${n} left the site`, `${n} સાઇટ પરથી ગયા`, `${n} साइट से गए`);
    case 'ai': return `${tr('Asked the AI', 'AIને પૂછ્યું', 'AI से पूछा')}: “${(e.note ?? '').replace(/</g, '&lt;')}”${via}`;
    case 'price': return tr(`Price of ${u} set to ${lakhTxt(+(e.note ?? 0))}`, `${u}ની કિંમત ${lakhTxt(+(e.note ?? 0))} કરી`, `${u} की कीमत ${lakhTxt(+(e.note ?? 0))} की`);
    case 'share': return e.note === 'joined' ? tr(`${b} joined the broker network`, `${b} બ્રોકર નેટવર્કમાં જોડાયા`, `${b} ब्रोकर नेटवर्क में जुड़े`) : e.unit ? tr(`${b} shared ${u} with a client`, `${b}એ ગ્રાહકને ${u} મોકલ્યો`, `${b} ने ग्राहक को ${u} भेजा`) : tr(`${b} shared today’s stock`, `${b}એ આજનો સ્ટોક શેર કર્યો`, `${b} ने आज का स्टॉक शेयर किया`);
    default: return e.type;
  }
}
const EV_ICON: Record<string, string> = { open: 'eye', wa: 'wa', hold: 'lock', release: 'unlock', status: 'building', register: 'user', visit: 'cal', checkin: 'pin', checkout: 'car', ai: 'spark', price: 'calc', share: 'send', lead: 'user' };
const EV_NAME = (t: string) => ({ all: tr('All', 'બધું', 'सभी'), open: tr('Views', 'વ્યૂ', 'व्यू'), wa: 'WhatsApp', hold: tr('Holds', 'હોલ્ડ', 'होल्ड'), register: tr('Clients', 'ગ્રાહક', 'ग्राहक'), visit: tr('Visits', 'વિઝિટ', 'विज़िट'), status: tr('Status', 'સ્થિતિ', 'स्थिति'), ai: 'AI' } as Record<string, string>)[t];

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
        <div class="c-brand"><img src="./img/logo.png" alt=""><div><b>${tr('Sales console', 'સેલ્સ કન્સોલ', 'सेल्स कंसोल')}</b><small>PinYourSite</small></div></div>
        <span class="c-demo">${tr('Demo data', 'ડેમો ડેટા', 'डेमो डेटा')}</span>
        <nav class="c-tabs">${([['overview', tr('Overview', 'ઓવરવ્યૂ', 'ओवरव्यू')], ['inventory', tr('Stock', 'સ્ટોક', 'स्टॉक')], ['brokers', tr('Brokers', 'બ્રોકર', 'ब्रोकर')], ['leads', tr('Clients and visits', 'ગ્રાહક અને વિઝિટ', 'ग्राहक और विज़िट')], ['activity', tr('Activity', 'પ્રવૃત્તિ', 'गतिविधि')]] as [Tab, string][])
          .map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}${k === 'inventory' && holds ? ` <em>${holds}</em>` : ''}</button>`).join('')}</nav>
        <div class="c-right">${opts.onHeat3D ? `<button class="c-btn" id="cHeat3d">${tr('Heatmap in 3D', '3Dમાં હીટમેપ', '3D में हीटमैप')}</button>` : ''}<button class="c-btn ghost" id="cReset">${resetArmed ? tr('Tap again to reset', 'રીસેટ કરવા ફરી દબાવો', 'रीसेट के लिए फिर दबाएँ') : tr('Reset demo', 'ડેમો રીસેટ', 'डेमो रीसेट')}</button>${opts.onClose ? `<button class="c-x" id="cClose" aria-label="${tr('Close', 'બંધ', 'बंद')}">${icon('x')}</button>` : ''}</div>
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
    const bars = perDay.map((v, i) => `<g><rect x="${i * 22 + 4}" y="${90 - (v / max) * 80}" width="16" height="${(v / max) * 80}" rx="3" class="${i === 13 ? 'today' : ''}"><title>${new Date(days[i]).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}: ${v}</title></rect></g>`).join('');
    // funnel, last 7 days
    const wk = now - 7 * T.DAY;
    const f = [
      [tr('Flat views', 'ફ્લેટ વ્યૂ', 'फ्लैट व्यू'), sales.state.events.filter((e) => e.type === 'open' && e.t > wk).length],
      [tr('Enquiries', 'પૂછપરછ', 'पूछताछ'), sales.state.events.filter((e) => (e.type === 'wa' || e.type === 'register') && e.t > wk).length],
      [tr('Site visits', 'સાઇટ વિઝિટ', 'साइट विज़िट'), sales.state.visits.filter((v) => v.slot > wk && v.slot < now + 7 * T.DAY).length],
      [tr('Booked', 'બુકિંગ', 'बुकिंग'), sales.state.leads.filter((l) => l.stage === 'booked').length],
    ] as [string, number][];
    const fmax = Math.max(f[0][1], 1);
    // hottest available flats + price suggestions
    const heat = sales.heat();
    const hot = UNITS.filter((u) => u.status === 'available').map((u) => ({ u, v: heat.map.get(u.id) ?? 0 })).sort((a, b) => b.v - a.v).slice(0, 6);
    const cold = UNITS.filter((u) => u.status === 'available').map((u) => ({ u, v: heat.map.get(u.id) ?? 0 })).sort((a, b) => a.v - b.v).slice(0, 3);
    const feed = sales.state.events.slice(-9).reverse();
    return `
      <section class="c-kpis">
        <div class="kpi"><small>${STATUS_LABEL.available}</small><b class="ok">${count('available')}</b><span>${tr('of 336 homes', '336 ઘરમાંથી', '336 घरों में से')}</span></div>
        <div class="kpi"><small>${STATUS_LABEL.hold}</small><b class="hold">${count('hold')}</b><span>${brokerHolds.length} ${tr('by brokers', 'બ્રોકર દ્વારા', 'ब्रोकर द्वारा')}</span></div>
        <div class="kpi"><small>${STATUS_LABEL.sold}</small><b class="sold">${count('sold')}</b><span>${Math.round(count('sold') / 3.36)}% ${tr('sold', 'વેચાયેલ', 'बिक चुका')}</span></div>
        <div class="kpi"><small>${tr('Views today', 'આજના વ્યૂ', 'आज के व्यू')}</small><b>${today.filter((e) => e.type === 'open').length}</b><span>${today.filter((e) => e.type === 'open' && e.broker).length} ${tr('from broker links', 'બ્રોકર લિંકથી', 'ब्रोकर लिंक से')}</span></div>
        <div class="kpi"><small>${tr('New clients today', 'આજના નવા ગ્રાહક', 'आज के नए ग्राहक')}</small><b>${today.filter((e) => e.type === 'register').length}</b><span>${today.filter((e) => e.type === 'wa').length} WhatsApp</span></div>
        <div class="kpi"><small>${tr('Site visits today', 'આજની સાઇટ વિઝિટ', 'आज की साइट विज़िट')}</small><b>${visitsToday.length}</b><span>${visitsToday.filter((v) => v.status === 'onsite').length} ${tr('on site now', 'હમણાં સાઇટ પર', 'अभी साइट पर')}, ${visitsToday.filter((v) => v.status === 'done').length} ${tr('done', 'પૂર્ણ', 'पूरी')}</span></div>
      </section>
      <section class="c-grid2">
        <div class="c-card"><h4>${tr('Buyer interest, last 14 days', 'ગ્રાહકનો રસ, છેલ્લા 14 દિવસ', 'ग्राहकों की रुचि, पिछले 14 दिन')}</h4><svg viewBox="0 0 312 96" class="bars">${bars}</svg><p class="c-note">${tr('Every flat a buyer opens is counted, with the time spent and the broker link it came from.', 'ગ્રાહક જે ફ્લેટ ખોલે તે સમય અને બ્રોકર લિંક સાથે ગણાય છે.', 'ग्राहक जो फ्लैट खोलता है, वह समय और ब्रोकर लिंक के साथ गिना जाता है।')}</p></div>
        <div class="c-card"><h4>${tr('From view to booking, last 7 days', 'વ્યૂથી બુકિંગ સુધી, છેલ્લા 7 દિવસ', 'व्यू से बुकिंग तक, पिछले 7 दिन')}</h4>${f.map(([k, v]) => `<div class="fun"><span>${k}</span><i style="width:${Math.max(4, (v / fmax) * 100)}%"></i><b>${v}</b></div>`).join('')}</div>
      </section>
      <section class="c-grid2">
        <div class="c-card"><h4>${tr('Most wanted flats', 'સૌથી વધુ રસવાળા ફ્લેટ', 'सबसे ज़्यादा रुचि वाले फ्लैट')} <small>${tr('consider a price rise', 'કિંમત વધારવાનું વિચારો', 'कीमत बढ़ाने पर विचार करें')}</small></h4>
          <table class="c-t"><thead><tr><th>${tr('Flat', 'ફ્લેટ', 'फ्लैट')}</th><th>${tr('Interest', 'રસ', 'रुचि')}</th><th>${tr('Views', 'વ્યૂ', 'व्यू')}</th><th>${tr('Brokers', 'બ્રોકર', 'ब्रोकर')}</th><th>${tr('Price', 'કિંમત', 'कीमत')}</th><th></th></tr></thead><tbody>
          ${hot.map(({ u, v }) => { const r = heat.raw.get(u.id); return `<tr><td><b>${u.id}</b><small>${L(TAG3[u.tag])}</small></td><td><span class="hbar"><i style="width:${v * 100}%;background:${heatCss(v)}"></i></span></td><td>${r?.opens ?? 0}</td><td>${r?.brokers.size ?? 0}</td><td>${lakhTxt(sales.price(u.id))}</td><td><button class="c-btn sm" data-raise="${u.id}">+${lakhTxt(0.5)}</button></td></tr>`; }).join('')}
          </tbody></table></div>
        <div class="c-card"><h4>${tr('Latest activity', 'તાજી પ્રવૃત્તિ', 'ताज़ा गतिविधि')}</h4><ul class="feed">${feed.map(feedLi).join('')}</ul>
          <h4 style="margin-top:14px">${tr('Least viewed', 'સૌથી ઓછા જોવાયેલ', 'सबसे कम देखे गए')} <small>${tr('push with an offer', 'ઓફર આપો', 'ऑफ़र दें')}</small></h4>
          <p class="c-note">${cold.map(({ u }) => `<b>${u.id}</b> (${tr('floor', 'માળ', 'मंज़िल')} ${u.floor})`).join(', ')}</p></div>
      </section>`;
  }
  const feedLi = (e: Ev) => `<li class="ev-${e.type}"><span class="ic">${icon(EV_ICON[e.type] ?? 'eye')}</span><span>${evText(e)}</span><time>${ago(e.t)}</time></li>`;

  // ---------------------------------------------------------------- inventory (stacking plan)
  function inventory() {
    const heat = sales.heat();
    const floors = Array.from({ length: 14 }, (_, i) => 14 - i);
    const cols = TOWERS.map((tw) => {
      const us = UNITS.filter((u) => u.tower === tw);
      return `<div class="stack"><div class="sh"><b>${tw}</b><small>${us.filter((u) => u.status === 'available').length} ${tr('free', 'ખાલી', 'खाली')}</small></div>
        ${floors.map((f) => `<div class="srow"><i>${f}</i>${us.filter((u) => u.floor === f).sort((a, b) => a.no.localeCompare(b.no)).map((u) => {
          const h = sales.activeHold(u.id);
          const bg = mode === 'heat' ? `style="background:${heatCss(heat.map.get(u.id) ?? 0)}"` : '';
          return `<button class="cell s-${u.status}${sel === u.id ? ' sel' : ''}${mode === 'heat' ? ' heat' : ''}" data-u="${u.id}" ${bg} title="${u.id} · ${STATUS_LABEL[u.status]}${h ? ' · ' + bname(h.broker) : ''}">${u.id.split('-')[1]}${h ? `<em data-until="${h.until}">${fmtLeft(h.until - Date.now())}</em>` : ''}</button>`;
        }).join('')}</div>`).join('')}</div>`;
    }).join('');
    return `<section class="c-inv">
      <div class="c-card c-stackwrap">
        <div class="c-bar"><h4>${tr('6 towers, 14 floors', '6 ટાવર, 14 માળ', '6 टावर, 14 मंज़िलें')}</h4>
          <div class="seg"><button data-mode="status" class="${mode === 'status' ? 'on' : ''}">${tr('Status', 'સ્થિતિ', 'स्थिति')}</button><button data-mode="heat" class="${mode === 'heat' ? 'on' : ''}">${tr('Demand', 'ડિમાન્ડ', 'डिमांड')}</button></div></div>
        <div class="stacks">${cols}</div>
        <div class="legend">${mode === 'status' ? `<span><i class="s-available"></i>${STATUS_LABEL.available}</span><span><i class="s-hold"></i>${STATUS_LABEL.hold}</span><span><i class="s-sold"></i>${STATUS_LABEL.sold}</span>` : `<span>${tr('Less', 'ઓછો રસ', 'कम रुचि')}</span><span class="ramp" style="background:linear-gradient(90deg,${[0, .25, .5, .75, 1].map(heatCss).join(',')})"></span><span>${tr('More', 'વધુ રસ', 'ज़्यादा रुचि')}</span>`}</div>
      </div>
      <aside class="c-card c-drawer">${sel ? drawer(sel) : `<h4>${tr('Tap any flat', 'કોઈપણ ફ્લેટ પર ટેપ કરો', 'किसी भी फ्लैट पर टैप करें')}</h4><p class="c-note">${tr('Change its status, edit the price, release a hold and see who is interested.', 'સ્થિતિ બદલો, કિંમત સુધારો, હોલ્ડ છોડો અને કોને રસ છે તે જુઓ.', 'स्थिति बदलें, कीमत सुधारें, होल्ड खोलें और देखें किसे रुचि है।')}</p>`}</aside>
    </section>`;
  }
  function drawer(id: string) {
    const u = UNIT_BY_ID.get(id)!;
    const h = sales.activeHold(id);
    const r = sales.heat().raw.get(id);
    const v = sales.heat().map.get(id) ?? 0;
    const leads = sales.state.leads.filter((l) => l.unit === id).slice(-4).reverse();
    const p = sales.price(id);
    return `<div class="dr-h"><div><small>${tr('Tower', 'ટાવર', 'टावर')} ${u.tower}, ${tr('Floor', 'માળ', 'मंज़िल')} ${u.floor}, ${typ(u.type)}</small><h3>${id}</h3><span class="pill s-${u.status}">${STATUS_LABEL[u.status]}</span></div>${opts.onShowUnit ? `<button class="c-btn sm" id="dShow">${tr('Show in 3D', '3Dમાં જુઓ', '3D में देखें')}</button>` : ''}</div>
      <p class="c-note">${L(TAG3[u.tag])}, ${sqft(u.roomArea)}</p>
      <div class="dr-st">${(['available', 'hold', 'sold'] as Status[]).map((s) => `<button class="c-btn ${u.status === s ? 'on' : ''}" data-st="${s}">${STATUS_LABEL[s]}</button>`).join('')}</div>
      ${h ? `<div class="dr-hold"><b>${bname(h.broker)}</b>, ${h.client}<br><small>${tr('Frees in', 'છૂટશે', 'खुलेगा')} <b data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b>${h.extended ? '' : ''}</small><button class="c-btn sm" id="dRel">${tr('Release now', 'હમણાં છોડો', 'अभी छोड़ें')}</button></div>` : ''}
      <div class="dr-price"><label>${tr('Price, ₹ lakh', 'કિંમત, ₹ લાખ', 'कीमत, ₹ लाख')}</label><div><input id="dPrice" type="number" step="0.05" value="${p}"><button class="c-btn" id="dPriceGo">${tr('Save', 'સેવ', 'सेव')}</button></div><small>EMI ${inr(emiFor(p))}</small></div>
      <h4>${tr('Interest', 'રસ', 'रुचि')}</h4>
      <div class="dr-kv"><div><small>${tr('Demand', 'ડિમાન્ડ', 'डिमांड')}</small><b style="color:${heatCss(v)}">${Math.round(v * 100)}</b></div><div><small>${tr('Views', 'વ્યૂ', 'व्यू')}</small><b>${r?.opens ?? 0}</b></div><div><small>${tr('Time', 'સમય', 'समय')}</small><b>${r && r.opens ? Math.round(r.secs / r.opens) + tr('s', ' સે', ' से') : '–'}</b></div><div><small>${tr('Brokers', 'બ્રોકર', 'ब्रोकर')}</small><b>${r?.brokers.size ?? 0}</b></div></div>
      <h4>${tr('Clients for this flat', 'આ ફ્લેટના ગ્રાહક', 'इस फ्लैट के ग्राहक')}</h4>
      ${leads.length ? `<ul class="mini">${leads.map((l) => `<li><b>${l.name}</b> ${maskPhone(l.phone)}<br><small>${bname(l.broker)}, ${STAGE(l.stage)}, ${ago(l.at)}</small></li>`).join('')}</ul>` : `<p class="c-note">${tr('None yet.', 'હજી કોઈ નથી.', 'अभी कोई नहीं।')}</p>`}`;
  }

  // ---------------------------------------------------------------- brokers
  function brokers() {
    const rows = sales.state.brokers.map((b) => ({ b, s: sales.brokerStats(b.slug) })).sort((a, b) => b.s.opens - a.s.opens);
    return `<section class="c-card">
      <div class="c-bar"><h4>${tr('Broker network, last 7 days', 'બ્રોકર નેટવર્ક, છેલ્લા 7 દિવસ', 'ब्रोकर नेटवर्क, पिछले 7 दिन')}</h4><form id="bAdd" class="b-add"><input name="n" placeholder="${tr('New broker', 'નવા બ્રોકર', 'नया ब्रोकर')}" required><input name="f" placeholder="${tr('Firm', 'ફર્મ', 'फ़र्म')}"><button class="c-btn">${tr('Add', 'ઉમેરો', 'जोड़ें')}</button></form></div>
      <p class="c-note">${tr('Each broker shares their own link. Every view, WhatsApp tap, hold and visit carries their name and the time.', 'દરેક બ્રોકર પોતાની લિંક શેર કરે છે. દરેક વ્યૂ, WhatsApp, હોલ્ડ અને વિઝિટ પર તેમનું નામ અને સમય હોય છે.', 'हर ब्रोकर अपनी लिंक शेयर करता है। हर व्यू, WhatsApp, होल्ड और विज़िट पर उसका नाम और समय होता है।')}</p>
      <table class="c-t"><thead><tr><th>#</th><th>${tr('Broker', 'બ્રોકર', 'ब्रोकर')}</th><th>${tr('Views', 'વ્યૂ', 'व्यू')}</th><th>WhatsApp</th><th>${tr('Holds', 'હોલ્ડ', 'होल्ड')}</th><th>${tr('Clients', 'ગ્રાહક', 'ग्राहक')}</th><th>${tr('Visits', 'વિઝિટ', 'विज़िट')}</th><th>${tr('Booked', 'બુક', 'बुक')}</th><th></th></tr></thead><tbody>
      ${rows.map(({ b, s }, i) => `<tr><td>${i + 1}</td><td><b>${b.name}</b><small>${b.firm}, ${b.area}</small></td><td>${s.opens}</td><td>${s.wa}</td><td>${s.holds}</td><td>${s.leads}</td><td>${s.visits}</td><td>${s.booked}</td>
        <td class="lk"><button class="c-btn sm" data-copy="${b.slug}">${tr('Copy link', 'લિંક કૉપી', 'लिंक कॉपी')}</button><button class="c-btn sm" data-qr="${b.slug}">QR</button></td></tr>`).join('')}
      </tbody></table>
      <div id="qrBox"></div></section>`;
  }

  // ---------------------------------------------------------------- leads & visits
  function leads() {
    const day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const vis = sales.state.visits.filter((v) => v.slot >= day0.getTime() - T.DAY).sort((a, b) => a.slot - b.slot);
    const ls = [...sales.state.leads].sort((a, b) => b.at - a.at).slice(0, 60);
    return `<section class="c-grid2 wide-left">
      <div class="c-card"><h4>${tr('Site visits', 'સાઇટ વિઝિટ', 'साइट विज़िट')}</h4>
        <table class="c-t"><thead><tr><th>${tr('Time', 'સમય', 'समय')}</th><th>${tr('Client', 'ગ્રાહક', 'ग्राहक')}</th><th>${tr('Flat', 'ફ્લેટ', 'फ्लैट')}</th><th>${tr('Broker', 'બ્રોકર', 'ब्रोकर')}</th><th>${tr('Status', 'સ્થિતિ', 'स्थिति')}</th><th></th></tr></thead><tbody>
        ${vis.map((v) => `<tr><td>${new Date(v.slot).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</td><td><b>${v.name}</b></td><td>${v.unit ?? '–'}</td><td>${bname(v.broker)}</td>
          <td><span class="pill v-${v.status}">${v.status === 'onsite' ? `${tr('On site', 'સાઇટ પર', 'साइट पर')} <b data-since="${v.inAt}">${fmtLeft(Date.now() - (v.inAt ?? Date.now()))}</b>` : v.status === 'noshow' ? tr('No-show', 'ન આવ્યા', 'नहीं आए') : v.status === 'done' ? `${tr('Done', 'પૂર્ણ', 'पूरी')}, ${Math.round(((v.outAt ?? 0) - (v.inAt ?? 0)) / T.MIN)} ${tr('min', 'મિનિટ', 'मिनट')}` : tr('Scheduled', 'નક્કી', 'तय')}</span></td>
          <td>${v.status === 'scheduled' ? `<button class="c-btn sm" data-in="${v.id}">${tr('Arrived', 'આવ્યા', 'आ गए')}</button>` : v.status === 'onsite' ? `<button class="c-btn sm" data-out="${v.id}">${tr('Left', 'ગયા', 'चले गए')}</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>
      <div class="c-card"><h4>${tr('Registered clients', 'નોંધાયેલા ગ્રાહક', 'दर्ज ग्राहक')} <small>${tr(`each stays with their broker for ${LOCK_DAYS} days`, `દરેક ${LOCK_DAYS} દિવસ પોતાના બ્રોકરના નામે`, `हर एक ${LOCK_DAYS} दिन अपने ब्रोकर के नाम`)}</small></h4>
        <div class="tscroll"><table class="c-t"><thead><tr><th>${tr('Client', 'ગ્રાહક', 'ग्राहक')}</th><th>${tr('Flat', 'ફ્લેટ', 'फ्लैट')}</th><th>${tr('Broker', 'બ્રોકર', 'ब्रोकर')}</th><th>${tr('Registered', 'નોંધણી', 'दर्ज')}</th><th>${tr('Days left', 'બાકી દિવસ', 'बाकी दिन')}</th><th>${tr('Stage', 'તબક્કો', 'चरण')}</th></tr></thead><tbody>
        ${ls.map((l) => `<tr><td><b>${l.name}</b><small>${maskPhone(l.phone)}, ${SOURCE(l.source)}</small></td><td>${l.unit ?? '–'}</td><td>${bname(l.broker)}</td><td>${ago(l.at)}</td><td>${l.broker ? Math.max(0, Math.ceil((l.lockUntil - Date.now()) / T.DAY)) : '–'}</td>
          <td><select data-stage="${l.id}">${(['new', 'visit', 'negotiation', 'booked', 'lost'] as Stage[]).map((s) => `<option value="${s}" ${s === l.stage ? 'selected' : ''}>${STAGE(s)}</option>`).join('')}</select></td></tr>`).join('')}
        </tbody></table></div></div>
    </section>`;
  }

  // ---------------------------------------------------------------- activity
  function activity() {
    const types = ['all', 'open', 'wa', 'hold', 'register', 'visit', 'status', 'ai'];
    const ev = sales.state.events.filter((e) => feedFilter === 'all' || e.type === feedFilter).slice(-120).reverse();
    return `<section class="c-card"><div class="c-bar"><h4>${tr('Activity', 'પ્રવૃત્તિ', 'गतिविधि')}</h4><div class="seg">${types.map((t) => `<button data-ff="${t}" class="${t === feedFilter ? 'on' : ''}">${EV_NAME(t)}</button>`).join('')}</div></div>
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
    q('[data-copy]').forEach((b) => (b.onclick = async () => { try { await navigator.clipboard.writeText(brokerLink(b.dataset.copy!)); b.textContent = tr('Copied', 'કૉપી થઈ', 'कॉपी हुआ'); } catch { b.textContent = brokerLink(b.dataset.copy!); } }));
    q('[data-qr]').forEach((b) => (b.onclick = async () => {
      const slug = b.dataset.qr!, br = sales.broker(slug)!;
      const url = await QRCode.toDataURL(brokerLink(slug), { margin: 1, width: 220, color: { dark: '#0b2340', light: '#ffffff' } });
      root.querySelector('#qrBox')!.innerHTML = `<div class="qr"><img src="${url}" alt="QR"><div><b>${br.name}</b><small>${br.firm}</small><code>${brokerLink(slug)}</code><p class="c-note">${tr('Print it on visiting cards and site boards.', 'વિઝિટિંગ કાર્ડ અને સાઇટ બોર્ડ પર છાપો.', 'विज़िटिंग कार्ड और साइट बोर्ड पर छापें।')}</p></div></div>`;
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
  onLang(() => { if (root.isConnected) render(); });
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
