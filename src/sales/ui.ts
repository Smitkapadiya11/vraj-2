// Sales OS inside the 3D explorer: role bar, broker link + holds, live inventory, site-visit booking, compare,
// unit sheet, AI assistant, demand heatmap in 3D, builder console overlay and a guided demo for pitches.
import QRCode from 'qrcode';
import { UNITS, UNIT_BY_ID, unitsOf, type Unit, type Status } from '../data/units';
import { PROJECT, PLANS, PLAN_IMG } from '../data/project';
import { L, TAG3, DIR3, room, PROJECT_NAME, PLACE } from '../data/i18nContent';
import { onLang, tx as tr, sqft, typ, locale } from '../ui/i18n';
import { icon } from '../ui/icons';
import { sales, getRole, setRole, onRole, meBroker, viaBroker, fmtLeft, maskPhone, HOLD_MIN, EXTEND_MIN, LOCK_DAYS, T, startSimulator, stopSimulator, appLink, type Role } from './store';
import { lakhTxt, emiFor, inr } from './pricing';
import { heatCss, heatHex } from './heat';
import { slotChoices } from './slots';
import * as AI from './assistant';
import './sales.css';

export interface SalesApi {
  S: { mode: string; tower: string | null; floor: number | null; unit: string | null };
  selectUnit: (id: string) => void;
  selectTower: (tw: string, floor?: number | null) => void;
  goCampus: () => void;
  openModal: (html: string) => void;
  closeModal: () => void;
  toast: (m: string) => void;
  rerender: () => void;
  showHeat: (colorOf: ((u: Unit) => number) | null) => void;
  isMobile: boolean;
  act: (k: string, a?: string) => void;
  sun: (u: Unit) => [number, number, number];
  stage: {
    opening(): Promise<void>; drone(): void; stopDrone(): void; walk(at: 'door' | 'balcony'): Promise<void>; leave(): void; light(night: boolean): void;
    cost(id: string): void; frame(): void;
    lens(id: 'place' | 'amen' | 'sun', sel?: string): void; heatSun(): void; view(id: string, v?: number): Promise<void>; ar(): Promise<void>;
  };
}
let api: SalesApi;
const EMBED = new URLSearchParams(location.search).has('embed');
const $ = <E extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as E | null;
const bname = (slug?: string) => (slug ? sales.broker(slug)?.name ?? slug : '');
const STATUS_TXT: Record<Status, () => string> = { available: () => tr('Available', 'ઉપલબ્ધ', 'उपलब्ध'), hold: () => tr('On hold', 'હોલ્ડ', 'होल्ड'), sold: () => tr('Booked', 'બુક', 'बुक') };

// ------------------------------------------------------------------ hooks used by main.ts templates
/** Ref code added to every WhatsApp message so the builder knows which broker sent the buyer. */
export function waRef() {
  const b = getRole() === 'broker' ? meBroker() : viaBroker;
  return b ? ` [Ref: CP-${b.toUpperCase()}]` : '';
}
let cur: { id: string; t: number } | null = null;
/** Count how long a buyer looks at each flat (the heatmap's main signal). */
export function trackOpen(id: string | null) {
  if (cur && cur.id !== id) {
    const secs = Math.round((Date.now() - cur.t) / 1000);
    if (secs >= 3 && getRole() !== 'builder') sales.log({ type: 'open', unit: cur.id, secs: Math.min(secs, 900), broker: getRole() === 'broker' ? meBroker() : viaBroker ?? undefined, who: 'buyer' });
  }
  if (!id) cur = null;
  else if (!cur || cur.id !== id) cur = { id, t: Date.now() };
}
export function unitExtra(u: Unit) {
  const h = sales.activeHold(u.id);
  return `<b class="pr">${lakhTxt(sales.price(u.id))}</b>${h ? ` · <span class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</span>` : ''}`;
}
export function floorExtra(tower: string, f: number) {
  const us = unitsOf(tower, f).filter((u) => u.status === 'available');
  return us.length ? `<span class="fx">${lakhTxt(Math.min(...us.map((u) => sales.price(u.id))))}${tr('+', 'થી', ' से')}</span>` : `<span class="fx none">${tr('none free', 'ખાલી નથી', 'खाली नहीं')}</span>`;
}

export function cardSalesHtml(u: Unit) {
  const role = getRole();
  const p = sales.price(u.id);
  const h = sales.activeHold(u.id);
  const mine = h && role === 'broker' && h.broker === meBroker();
  const heat = sales.heat();
  const hv = heat.map.get(u.id) ?? 0;
  const raw = heat.raw.get(u.id);
  let holdHtml = '';
  if (h && mine) holdHtml = `<div class="sx-hold mine">${icon('lock')}${tr('Your hold for', 'તમારો હોલ્ડ', 'आपका होल्ड')} <b>${h.client}</b> · <b class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b> ${tr('left', 'બાકી', 'बाकी')}
      <div class="sx-row">${h.extended ? '' : `<button class="btn sm" id="sxExt">+${EXTEND_MIN} ${tr('min', 'મિનિટ', 'मिनट')}</button>`}<button class="btn sm" id="sxRel">${tr('Release', 'છોડો', 'छोड़ें')}</button></div></div>`;
  else if (h) holdHtml = `<div class="sx-hold">${icon('lock')}${role === 'builder' ? `${tr('Held by', 'હોલ્ડ:', 'होल्ड:')} <b>${bname(h.broker)}</b> ${tr('for', 'માટે', 'के लिए')} ${h.client} · ` : `${tr("On hold for another partner's client", 'બીજા પાર્ટનરના ગ્રાહક માટે હોલ્ડ', 'दूसरे पार्टनर के ग्राहक के लिए होल्ड')} · `}${tr('frees in', 'છૂટશે', 'खुलेगा')} <b class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b>${role === 'builder' ? `<div class="sx-row"><button class="btn sm" id="sxRel">${tr('Release now', 'હમણાં છોડો', 'अभी छोड़ें')}</button></div>` : ''}</div>`;
  const kv = `<div class="sx-kv"><div><small>${tr('Price', 'કિંમત', 'कीमत')} <i>${tr('sample', 'નમૂનો', 'नमूना')}</i></small><b>${lakhTxt(p)}</b></div><div><small>EMI ${tr('from', 'થી', 'से')}</small><b>${inr(emiFor(p))}</b></div>
    ${role !== 'buyer' ? `<div><small>${tr('Interest', 'રસ', 'रुचि')}</small><b style="color:${heatCss(hv)}">${Math.round(hv * 100)}<span class="muted" style="font-size:11px;font-weight:600"> · ${raw?.opens ?? 0} ${tr('views', 'વ્યૂ', 'व्यू')}</span></b></div>` : ''}</div>`;
  let acts = '';
  if (role === 'broker') acts = (u.status === 'available' && !h ? `<button class="btn primary" id="sxHold">${icon('lock')}${tr('Hold for my client', 'મારા ગ્રાહક માટે હોલ્ડ', 'मेरे ग्राहक के लिए होल्ड')} · ${HOLD_MIN} ${tr('min', 'મિનિટ', 'मिनट')}</button>` : '')
    + `<button class="btn" id="sxVisit">${icon('cal')}${tr('Book visit for client', 'ગ્રાહક માટે વિઝિટ', 'ग्राहक के लिए विज़िट')}</button><a class="btn" id="sxShare" href="${waHref(unitShareText(u))}" target="_blank" rel="noopener">${icon('send')}${tr('Send to client', 'ગ્રાહકને મોકલો', 'ग्राहक को भेजें')}</a>`;
  if (role === 'builder') acts = `<div class="sx-seg">${(['available', 'hold', 'sold'] as Status[]).map((s) => `<button class="${u.status === s ? 'on s-' + s : ''}" data-st="${s}">${STATUS_TXT[s]()}</button>`).join('')}</div><button class="btn" id="sxCon">${tr('Open in console', 'કન્સોલમાં ખોલો', 'कंसोल में खोलें')}</button>`;
  return `<div class="sx">${kv}${holdHtml}${role === 'buyer' ? '' : `<div class="sx-acts">${acts}</div>`}</div>`;
}
/** second row of actions, below the main ones */
export function cardActsHtml(u: Unit) {
  return `<div class="sx"><div class="sx-acts">${getRole() === 'buyer' ? `<button class="btn" id="sxVisit">${icon('cal')}${tr('Book a site visit', 'સાઇટ વિઝિટ બુક કરો', 'साइट विज़िट बुक करें')}</button>` : ''}<button class="btn ${compare.has(u.id) ? 'on' : ''}" id="sxCmp">${icon('swap')}${tr('Compare', 'સરખામણી', 'तुलना')}</button><button class="btn" id="sxSheet">${icon('print')}${tr('Unit sheet', 'યુનિટ શીટ', 'यूनिट शीट')}</button></div></div>`;
}
export function bindCardSales(u: Unit) {
  const on = (id: string, f: () => void) => { const e = document.getElementById(id); if (e) e.onclick = f; };
  on('sxHold', () => openHold(u.id));
  on('sxRel', () => { sales.release(u.id, getRole()); api.toast(`${u.id} ${tr('released', 'છોડ્યો', 'छोड़ा')}`); });
  on('sxExt', () => { if (sales.extend(u.id, meBroker())) api.toast(`+${EXTEND_MIN} min`); });
  on('sxVisit', () => openVisit(u.id));
  const sh = document.getElementById('sxShare'); if (sh) sh.addEventListener('click', () => logShare(u.id));
  on('sxCon', () => openConsole('inventory', u.id));
  on('sxCmp', () => toggleCompare(u.id));
  on('sxSheet', () => unitSheet(u));
  document.querySelectorAll<HTMLElement>('#card [data-st]').forEach((b) => (b.onclick = () => { sales.setStatus(u.id, b.dataset.st as Status); api.toast(`${u.id} → ${STATUS_TXT[b.dataset.st as Status]()}`); }));
  const wa = document.getElementById('aWa');
  if (wa) wa.addEventListener('click', () => sales.log({ type: 'wa', unit: u.id, broker: getRole() === 'broker' ? meBroker() : viaBroker ?? undefined, who: 'buyer' }));
}

// ------------------------------------------------------------------ hold (broker)
function openHold(id: string, preset?: { name: string; phone: string; auto?: boolean }) {
  const u = UNIT_BY_ID.get(id)!;
  api.openModal(`<div class="eyebrow">${tr('Hold for your client', 'તમારા ગ્રાહક માટે હોલ્ડ', 'अपने ग्राहक के लिए होल्ड')}</div><h2>${u.id}, ${lakhTxt(sales.price(id))}</h2>
    <p class="muted" style="margin:0 0 14px">${tr('Floor', 'માળ', 'मंज़िल')} ${u.floor}, ${typ(u.type)}, ${L(TAG3[u.tag])}</p>
    <form id="hF" class="sx-form">
      <div class="field"><label>${tr('Client name', 'ગ્રાહકનું નામ', 'ग्राहक का नाम')}</label><input name="n" required value="${preset?.name ?? ''}"></div>
      <div class="field"><label>${tr('Client mobile', 'ગ્રાહકનો મોબાઇલ', 'ग्राहक का मोबाइल')}</label><input name="p" inputmode="tel" required value="${preset?.phone ?? ''}" pattern="[0-9+ ]{10,15}"></div>
      <ul class="sx-rules"><li>${tr(`The flat turns orange on every screen for ${HOLD_MIN} minutes, then frees itself.`, `ફ્લેટ ${HOLD_MIN} મિનિટ માટે દરેક સ્ક્રીન પર નારંગી થશે, પછી આપોઆપ છૂટશે.`, `फ्लैट ${HOLD_MIN} मिनट के लिए हर स्क्रीन पर नारंगी होगा, फिर अपने आप छूटेगा।`)}</li>
        <li>${tr(`Your client is registered to you for ${LOCK_DAYS} days, with time-stamped proof.`, `તમારો ગ્રાહક ${LOCK_DAYS} દિવસ માટે તમારા નામે નોંધાશે, સમય સાથે પુરાવો.`, `आपका ग्राहक ${LOCK_DAYS} दिन के लिए आपके नाम दर्ज होगा, समय के साथ सबूत।`)}</li>
        <li>${tr('One extension of 15 minutes · max 3 active holds per partner.', '15 મિનિટનું એક એક્સ્ટેન્શન · એક પાર્ટનરના વધુમાં વધુ 3 હોલ્ડ.', '15 मिनट का एक एक्सटेंशन · एक पार्टनर के अधिकतम 3 होल्ड।')}</li></ul>
      <div id="hMsg" class="sx-msg"></div>
      <button class="btn primary big" style="width:100%">${icon('lock')}${tr('Hold now', 'હમણાં હોલ્ડ કરો', 'अभी होल्ड करें')}</button>
    </form>`);
  const f = $<HTMLFormElement>('#hF')!;
  const go = () => {
    const n = (f.elements.namedItem('n') as HTMLInputElement).value.trim(), p = (f.elements.namedItem('p') as HTMLInputElement).value.trim();
    const pre = sales.registerClient(n, p, meBroker(), id, false);
    if (pre.conflict) { $('#hMsg')!.innerHTML = `${tr('This client is already registered with another partner until', 'આ ગ્રાહક બીજા પાર્ટનર પાસે નોંધાયેલ છે, તારીખ સુધી', 'यह ग्राहक दूसरे पार्टनर के पास दर्ज है, तारीख तक')} ${new Date(pre.lead.lockUntil).toLocaleDateString(locale())}.`; return; }
    const r = sales.hold(id, meBroker(), n, p);
    if (!r.ok) { $('#hMsg')!.textContent = r.reason === 'limit' ? tr('You already have 3 active holds.', 'તમારા 3 હોલ્ડ ચાલુ છે.', 'आपके 3 होल्ड पहले से चालू हैं।') : r.reason === 'sold' ? tr('This flat is booked.', 'આ ફ્લેટ બુક છે.', 'यह फ्लैट बुक है।') : tr('Someone just held this flat.', 'કોઈએ હમણાં જ આ ફ્લેટ હોલ્ડ કર્યો.', 'किसी ने अभी यह फ्लैट होल्ड किया।'); return; }
    api.closeModal();
    api.toast(`${id} ${tr('held for', 'હોલ્ડ:', 'होल्ड:')} ${n} · ${HOLD_MIN} min`);
  };
  f.onsubmit = (e) => { e.preventDefault(); go(); };
  if (preset?.auto) setTimeout(go, 1600);
}

// ------------------------------------------------------------------ site-visit booking
function openVisit(id?: string) {
  const u = id ? UNIT_BY_ID.get(id) : undefined;
  const role = getRole();
  const choices = slotChoices();
  let slot = choices[0]?.t ?? Date.now() + T.DAY;
  api.openModal(`<h2>${tr('Book a site visit', 'સાઇટ વિઝિટ બુક કરો', 'साइट विज़िट बुक करें')}${u ? `, ${u.id}` : ''}</h2>
    <form id="vF" class="sx-form">
      <label class="sx-l">${tr('Choose a time', 'સમય પસંદ કરો', 'समय चुनें')}</label>
      <div class="slots">${choices.map((c, i) => `<button type="button" class="chip ${i === 0 ? 'on' : ''}" data-t="${c.t}">${c.label}</button>`).join('')}</div>
      <div class="field"><label>${role === 'broker' ? tr('Client name', 'ગ્રાહકનું નામ', 'ग्राहक का नाम') : tr('Your name', 'તમારું નામ', 'आपका नाम')}</label><input name="n" required></div>
      <div class="field"><label>${tr('Mobile', 'મોબાઇલ', 'मोबाइल')}</label><input name="p" inputmode="tel" required pattern="[0-9+ ]{10,15}"></div>
      ${viaBroker && role === 'buyer' ? `<p class="note">${tr('Your advisor', 'તમારા એડવાઇઝર', 'आपके एडवाइज़र')}: <b>${bname(viaBroker)}</b> (${sales.broker(viaBroker)?.firm})</p>` : ''}
      <div id="vMsg" class="sx-msg"></div>
      <button class="btn primary big" style="width:100%">${icon('cal')}${tr('Confirm visit', 'વિઝિટ કન્ફર્મ કરો', 'विज़िट कन्फ़र्म करें')}</button>
    </form>`);
  document.querySelectorAll<HTMLElement>('#vF [data-t]').forEach((b) => (b.onclick = () => { document.querySelectorAll('#vF .chip').forEach((x) => x.classList.remove('on')); b.classList.add('on'); slot = +b.dataset.t!; }));
  $<HTMLFormElement>('#vF')!.onsubmit = (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const n = (f.elements.namedItem('n') as HTMLInputElement).value.trim(), p = (f.elements.namedItem('p') as HTMLInputElement).value.trim();
    const broker = role === 'broker' ? meBroker() : viaBroker ?? undefined;
    const r = sales.bookVisit(n, p, id, slot, broker);
    const when = new Date(slot).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const msg = `${tr('Site visit confirmed', 'સાઇટ વિઝિટ કન્ફર્મ', 'साइट विज़िट कन्फ़र्म')}: ${L(PROJECT_NAME)}${id ? ' ' + id : ''}\n${when}\n${n}\nRef: ${r.visit.id}${r.lead.broker ? ' · CP-' + r.lead.broker.toUpperCase() : ''}\n${PROJECT.mapsShort}`;
    $('#sheet')!.innerHTML = `<button class="x" id="mX2" aria-label="${tr('Close', 'બંધ', 'बंद')}">${icon('x')}</button><div class="eyebrow">${tr('Visit booked', 'વિઝિટ બુક થઈ', 'विज़िट बुक हुई')}</div><h2>${when}</h2>
      <p class="muted">${n}${id ? `, ${id}` : ''}, ${r.visit.id}</p>
      ${r.conflict ? `<p class="note">${tr('This client was already registered by', 'આ ગ્રાહક પહેલેથી નોંધાયેલ છે:', 'यह ग्राहक पहले से दर्ज है:')} ${bname(r.lead.broker)}. ${tr('The visit is credited to them.', 'વિઝિટ તેમના નામે ગણાશે.', 'विज़िट उनके नाम गिनी जाएगी।')}</p>` : ''}
      <p class="note">${tr('The sales team sees this visit now, and the client is credited to', 'સેલ્સ ટીમ હવે આ વિઝિટ જુએ છે, અને ગ્રાહક આમના નામે છે:', 'सेल्स टीम अब यह विज़िट देख रही है, और ग्राहक इनके नाम है:')} <b>${r.lead.broker ? bname(r.lead.broker) : tr('direct', 'ડાયરેક્ટ', 'डायरेक्ट')}</b>.</p>
      <a class="btn wa wide" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">${tr('Send confirmation on WhatsApp', 'WhatsApp પર કન્ફર્મેશન મોકલો', 'WhatsApp पर कन्फ़र्मेशन भेजें')}</a>`;
    $('#mX2')!.onclick = () => api.closeModal();
  };
}

// ------------------------------------------------------------------ broker tools
const linkFor = (slug: string, unit?: Unit) => appLink(`?cp=${slug}`, unit ? `#/tower/${unit.tower}/${unit.floor}/${unit.id}` : '');
const waHref = (txt: string) => `https://wa.me/?text=${encodeURIComponent(txt)}`;
function inventoryText(slug: string) {
  const av = UNITS.filter((u) => u.status === 'available');
  const from = (f: (u: Unit) => boolean) => { const l = av.filter(f); return l.length ? lakhTxt(Math.min(...l.map((u) => sales.price(u.id)))) : '–'; };
  const b = sales.broker(slug)!;
  const n10 = av.filter((u) => u.floor >= 10).length, gf = from((u) => u.tag.startsWith('Garden')), rf = from((u) => u.tag === 'Road facing');
  return tr(`Vraj Platinum, Sarthana: live availability today\n• ${av.length} flats available (2 BHK, Type A, B, C)\n• Garden facing from ${gf}\n• Road facing from ${rf}\n• ${n10} on floors 10–14\nSee every flat in 3D: ${linkFor(slug)}\n${b.name}, ${b.firm}`,
    `વ્રજ પ્લેટિનમ, સરથાણા: આજની લાઇવ ઉપલબ્ધતા\n• ${av.length} ફ્લેટ ઉપલબ્ધ (2 BHK, ટાઇપ A, B, C)\n• ગાર્ડન ફેસિંગ ${gf}થી\n• રોડ ફેસિંગ ${rf}થી\n• 10થી 14 માળ પર ${n10} ફ્લેટ\nદરેક ફ્લેટ 3Dમાં જુઓ: ${linkFor(slug)}\n${b.name}, ${b.firm}`,
    `व्रज प्लैटिनम, सरथाणा: आज की लाइव उपलब्धता\n• ${av.length} फ्लैट उपलब्ध (2 BHK, टाइप A, B, C)\n• गार्डन फेसिंग ${gf} से\n• रोड फेसिंग ${rf} से\n• 10 से 14 मंज़िल पर ${n10} फ्लैट\nहर फ्लैट 3D में देखें: ${linkFor(slug)}\n${b.name}, ${b.firm}`);
}
// WhatsApp shares are plain links (opened by the browser), so they work in sandboxed viewers too
const logShare = (unit?: string) => sales.log({ type: 'share', unit, broker: meBroker(), who: 'broker' });
function unitShareText(u: Unit) {
  const slug = meBroker(), b = sales.broker(slug)!;
  const p = lakhTxt(sales.price(u.id)), e = inr(emiFor(sales.price(u.id)));
  return tr(`Vraj Platinum ${u.id} (Tower ${u.tower}, floor ${u.floor}, 2 BHK Type ${u.type})\n${p}, EMI from ${e}\nSee it in 3D: ${linkFor(slug, u)}\n${b.name}, ${b.firm}`,
    `વ્રજ પ્લેટિનમ ${u.id} (ટાવર ${u.tower}, માળ ${u.floor}, 2 BHK ટાઇપ ${u.type})\n${p}, EMI ${e}થી\n3Dમાં જુઓ: ${linkFor(slug, u)}\n${b.name}, ${b.firm}`,
    `व्रज प्लैटिनम ${u.id} (टावर ${u.tower}, मंज़िल ${u.floor}, 2 BHK टाइप ${u.type})\n${p}, EMI ${e} से\n3D में देखें: ${linkFor(slug, u)}\n${b.name}, ${b.firm}`);
}
async function openBrokerSheet() {
  const slug = meBroker(), b = sales.broker(slug)!;
  const st = sales.brokerStats(slug);
  const holds = Object.values(sales.state.holds).filter((h) => h.broker === slug && h.until > Date.now());
  const clients = sales.state.leads.filter((l) => l.broker === slug).sort((a, c) => c.at - a.at).slice(0, 8);
  const qr = await QRCode.toDataURL(linkFor(slug), { margin: 1, width: 180, color: { dark: '#0b2340', light: '#ffffff' } });
  api.openModal(`<div class="eyebrow">${tr('Partner', 'પાર્ટનર', 'पार्टनर')} · ${b.firm}</div><h2>${b.name}</h2>
    <div class="cp-top"><img src="${qr}" alt="QR code of your link"><div>
      <label class="sx-l">${tr('Your personal link', 'તમારી પર્સનલ લિંક', 'आपकी पर्सनल लिंक')}</label>
      <div class="cp-link"><input readonly value="${linkFor(slug)}" id="cpL"><button class="btn sm" id="cpC">${tr('Copy', 'કૉપિ', 'कॉपी')}</button></div>
      <p class="note">${tr('Every buyer who opens this link is credited to you for 60 days: views, WhatsApp taps, visits and bookings.', 'આ લિંક ખોલનાર દરેક ખરીદનાર 60 દિવસ સુધી તમારા નામે ગણાશે.', 'इस लिंक को खोलने वाला हर खरीदार 60 दिन तक आपके नाम गिना जाएगा।')}</p>
      <a class="btn primary" id="cpShare" href="${waHref(inventoryText(slug))}" target="_blank" rel="noopener">${icon('send')}${tr("Share today's inventory", 'આજની ઇન્વેન્ટરી શેર કરો', 'आज की इन्वेंटरी शेयर करें')}</a></div></div>
    <div class="cp-stats">${[[tr('Link views', 'લિંક વ્યૂ', 'लिंक व्यू'), st.opens], ['WhatsApp', st.wa], [tr('Holds', 'હોલ્ડ', 'होल्ड'), st.holds], [tr('Clients', 'ગ્રાહક', 'ग्राहक'), st.leads], [tr('Visits', 'વિઝિટ', 'विज़िट'), st.visits], [tr('Booked', 'બુક', 'बुक'), st.booked]].map(([k, v]) => `<div><b>${v}</b><small>${k}</small></div>`).join('')}<span class="muted">${tr('last 7 days', 'છેલ્લા 7 દિવસ', 'पिछले 7 दिन')}</span></div>
    <div class="cols"><div><div class="eyebrow" style="margin:14px 0 8px">${tr('My holds', 'મારા હોલ્ડ', 'मेरे होल्ड')} (${holds.length}/3)</div>
      ${holds.length ? holds.map((h) => `<div class="cp-row"><b>${h.unit}</b><span>${h.client}</span><b class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b><button class="btn sm" data-go="${h.unit}">${tr('Open', 'ખોલો', 'खोलें')}</button></div>`).join('') : `<p class="note">${tr('No active holds. Open a free (green) flat and tap “Hold for my client”.', 'કોઈ હોલ્ડ નથી. લીલો ફ્લેટ ખોલી “હોલ્ડ” દબાવો.', 'कोई होल्ड नहीं। हरा फ्लैट खोलकर “होल्ड” दबाइए।')}</p>`}</div>
      <div><div class="eyebrow" style="margin:14px 0 8px">${tr('My clients', 'મારા ગ્રાહકો', 'मेरे ग्राहक')}</div>
      ${clients.map((l) => `<div class="cp-row"><b>${l.name}</b><span>${maskPhone(l.phone)}</span><span class="muted">${l.unit ?? ''}</span><span class="lock">${icon('lock')}${Math.max(0, Math.ceil((l.lockUntil - Date.now()) / T.DAY))} ${tr('days', 'દિવસ', 'दिन')}</span></div>`).join('')}</div></div>`);
  $('#cpC')!.onclick = async () => { try { await navigator.clipboard.writeText(linkFor(slug)); api.toast(tr('Link copied', 'લિંક કૉપી થઈ', 'लिंक कॉपी हुआ')); } catch { ($('#cpL') as HTMLInputElement).select(); } };
  $('#cpShare')!.addEventListener('click', () => logShare());
  document.querySelectorAll<HTMLElement>('#sheet [data-go]').forEach((x) => (x.onclick = () => { api.closeModal(); api.selectUnit(x.dataset.go!); }));
}

// ------------------------------------------------------------------ compare & unit sheet (what the best selectors offer)
const compare = new Set<string>();
function toggleCompare(id: string) {
  if (compare.has(id)) compare.delete(id);
  else { if (compare.size >= 3) compare.delete([...compare][0]); compare.add(id); }
  renderTray(); api.rerender();
  if (compare.size >= 2) api.toast(tr(`${compare.size} flats in compare`, `${compare.size} ફ્લેટ સરખામણીમાં`, `${compare.size} फ्लैट तुलना में`));
}
function renderTray() {
  let t = $('#cmpTray');
  if (!t) { t = document.createElement('button'); t.id = 'cmpTray'; t.className = 'cmp-tray panel'; document.body.appendChild(t); t.onclick = openCompare; }
  t.classList.toggle('hidden', compare.size < 1);
  t.innerHTML = `${icon('swap')}${tr('Compare', 'સરખામણી', 'तुलना')} <b>${[...compare].join(' · ')}</b>${compare.size < 2 ? `<small>${tr('add one more', 'એક વધુ ઉમેરો', 'एक और जोड़ें')}</small>` : ''}`;
}
function openCompare() {
  const us = [...compare].map((id) => UNIT_BY_ID.get(id)!);
  if (us.length < 2) { api.toast(tr('Add one more flat to compare', 'સરખામણી માટે એક વધુ ફ્લેટ ઉમેરો', 'तुलना के लिए एक और फ्लैट जोड़ें')); return; }
  const rows: [string, (u: Unit) => string][] = [
    [tr('Price (sample)', 'કિંમત (નમૂનો)', 'कीमत (नमूना)'), (u) => `<b>${lakhTxt(sales.price(u.id))}</b>`],
    ['EMI', (u) => inr(emiFor(sales.price(u.id)))],
    [tr('Status', 'સ્થિતિ', 'स्थिति'), (u) => `<i class="dot ${u.status}"></i> ${STATUS_TXT[u.status]()}`],
    [tr('Floor', 'માળ', 'मंज़िल'), (u) => `${u.floor} / 14`],
    [tr('Type', 'ટાઇપ', 'टाइप'), (u) => `2 BHK, ${typ(u.type)}`],
    [tr('Room area', 'રૂમ એરિયા', 'रूम एरिया'), (u) => sqft(u.roomArea)],
    [tr('Facing', 'ફેસિંગ', 'फेसिंग'), (u) => L(TAG3[u.tag])],
  ];
  const best = (f: (u: Unit) => number) => us.reduce((a, b) => (f(b) < f(a) ? b : a)).id;
  const cheap = best((u) => sales.price(u.id)), high = best((u) => -u.floor);
  api.openModal(`<h2>${tr('Compare flats', 'ફ્લેટની સરખામણી', 'फ्लैट की तुलना')}</h2>
    <div class="cmp" style="--n:${us.length}"><div></div>${us.map((u) => `<div class="cmp-h"><img src="${PLAN_IMG[u.type]}" alt=""><b>${u.id}</b>${u.id === cheap ? `<span class="tag">${tr('Lowest price', 'સૌથી ઓછી કિંમત', 'सबसे कम कीमत')}</span>` : ''}${u.id === high ? `<span class="tag">${tr('Highest floor', 'સૌથી ઊંચો માળ', 'सबसे ऊँची मंज़िल')}</span>` : ''}</div>`).join('')}
    ${rows.map(([k, f]) => `<div class="cmp-k">${k}</div>${us.map((u) => `<div>${f(u)}</div>`).join('')}`).join('')}
    <div></div>${us.map((u) => `<div><button class="btn sm" data-go="${u.id}">${tr('Show in 3D', '3Dમાં જુઓ', '3D में देखें')}</button></div>`).join('')}</div>
    <button class="btn ghost sm" id="cmpClr" style="margin-top:12px">${tr('Clear', 'સાફ કરો', 'साफ़ करें')}</button>`);
  document.querySelectorAll<HTMLElement>('#sheet [data-go]').forEach((x) => (x.onclick = () => { api.closeModal(); api.selectUnit(x.dataset.go!); }));
  $('#cmpClr')!.onclick = () => { compare.clear(); renderTray(); api.closeModal(); api.rerender(); };
}
async function unitSheet(u: Unit) {
  const slug = getRole() === 'broker' ? meBroker() : viaBroker;
  const b = slug ? sales.broker(slug) : null;
  const link = slug ? linkFor(slug, u) : appLink('', `#/tower/${u.tower}/${u.floor}/${u.id}`);
  const qr = await QRCode.toDataURL(link, { margin: 1, width: 160 });
  const p = sales.price(u.id);
  const P = PLANS[u.type];
  const plan = new URL(PLAN_IMG[u.type], location.href).href, logo = new URL('./img/logo.png', location.href).href;
  const sheet = `<div class="usheet" id="uSheet">
    <div class="us-top"><div><small>${L(PROJECT_NAME)}, ${L(PLACE)}</small><h1>${u.id}</h1><div>${tr('Tower', 'ટાવર', 'टावर')} ${u.tower}, ${tr('Floor', 'માળ', 'मंज़िल')} ${u.floor}, 2 BHK ${typ(u.type)}</div></div><img src="${logo}" alt="Vraj Platinum"></div>
    <div class="us-grid"><img class="us-plan" src="${plan}" alt=""><div>
      <div class="us-big">${lakhTxt(p)}</div><div class="us-mut">${tr(`EMI from ${inr(emiFor(p))} a month (80% loan, 8.5%, 20 years)`, `EMI મહિને ${inr(emiFor(p))}થી (80% લોન, 8.5%, 20 વર્ષ)`, `EMI ${inr(emiFor(p))} महीना से (80% लोन, 8.5%, 20 साल)`)}</div>
      <table><tr><td>${tr('Room area', 'રૂમ એરિયા', 'रूम एरिया')}</td><td>${sqft(u.roomArea)}</td></tr><tr><td>${tr('Facing', 'દિશા', 'दिशा')}</td><td>${L(DIR3[u.facing])}, ${L(TAG3[u.tag])}</td></tr>
      <tr><td>${tr('Status', 'સ્થિતિ', 'स्थिति')}</td><td>${STATUS_TXT[u.status]()}</td></tr>
      ${P.rooms.filter((r) => r.dim).map((r) => `<tr><td>${room(r.name)}</td><td>${r.dim}</td></tr>`).join('')}</table></div></div>
    <div class="us-foot"><img src="${qr}" alt="QR"><div>${tr(`Scan to open ${u.id} in 3D.`, `${u.id} 3Dમાં જોવા સ્કેન કરો.`, `${u.id} को 3D में देखने के लिए स्कैन करें।`)}<br>${b ? `<b>${b.name}</b>, ${b.firm}, ${b.phone}` : `Vraj Group: ${PROJECT.phoneDisplay}`}<br>
    <b class="us-demo">${tr('Sample price.', 'કિંમત નમૂના માટે છે.', 'कीमत नमूने के लिए है।')}</b> ${tr('Final price, areas and specifications as per the developer’s agreement.', 'અંતિમ કિંમત, એરિયા અને સ્પેસિફિકેશન ડેવલપરના કરાર મુજબ.', 'अंतिम कीमत, एरिया और स्पेसिफिकेशन डेवलपर के एग्रीमेंट के अनुसार।')}</div></div></div>`;
  api.openModal(`${sheet}<div class="rowb"><button class="btn primary" id="usPrint">${icon('print')}${tr('Print or save as PDF', 'પ્રિન્ટ અથવા PDF સેવ કરો', 'प्रिंट या PDF सेव करें')}</button><a class="btn wa" target="_blank" rel="noopener" href="${waHref(`${L(PROJECT_NAME)} ${u.id}, ${lakhTxt(p)}: ${link}`)}">${icon('wa')}${tr('Send on WhatsApp', 'WhatsApp પર મોકલો', 'WhatsApp पर भेजें')}</a></div>`);
  $('#usPrint')!.onclick = () => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const d = f.contentDocument!;
    d.open(); d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${u.id} · Vraj Platinum</title><style>${SHEET_CSS}</style></head><body>${sheet}</body></html>`); d.close();
    setTimeout(() => { try { f.contentWindow?.print(); } catch { /* printing blocked here */ } setTimeout(() => f.remove(), 3000); }, 500);
  };
}
const SHEET_CSS = `body{font-family:'Noto Sans Gujarati','Nirmala UI','Noto Sans Devanagari',Arial,sans-serif;color:#0b2340;margin:28px} .usheet { background: #fff; color: #0b2340; } .usheet h1 { font-size: 40px; margin: 0; } .usheet small { color: #4b5f77; font-weight: 700; font-size: 13px; } .us-top { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0b4c87; padding-bottom: 12px; } .us-top img { height: 48px; } .us-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 22px; margin-top: 18px; } .us-plan { width: 100%; border: 1px solid #d5dde5; border-radius: 10px; } .usheet table { width: 100%; border-collapse: collapse; font-size: 13px; } .usheet td { padding: 7px 4px; border-bottom: 1px solid #eee; } .usheet td:first-child { color: #4b5f77; } .us-big { font-size: 28px; font-weight: 800; } .us-mut { color: #4b5f77; margin-bottom: 10px; font-size: 13px; } .us-foot { margin-top: 18px; display: flex; gap: 16px; align-items: center; font-size: 12px; color: #4b5f77; border-top: 1px solid #eee; padding-top: 12px; line-height: 1.5; } .us-foot img { width: 110px; } .us-demo { color: #0b4c87; } `;

// ------------------------------------------------------------------ builder: console overlay + heatmap in 3D
let consoleCtl: { destroy(): void; show(t: string, u?: string): void } | null = null;
async function openConsole(tab: 'overview' | 'inventory' | 'brokers' | 'leads' | 'activity' = 'overview', unit?: string) {
  const { mountConsole } = await import('./console');
  let w = $('#consoleWrap');
  if (!w) { w = document.createElement('div'); w.id = 'consoleWrap'; document.body.appendChild(w); }
  consoleCtl?.destroy();
  const c = mountConsole(w, {
    startTab: tab, embedded: true,
    onClose: closeConsole,
    onHeat3D: () => { closeConsole(); setHeat(true); api.goCampus(); },
    onShowUnit: (id) => { closeConsole(); api.selectUnit(id); },
  });
  consoleCtl = c as unknown as typeof consoleCtl;
  if (unit) c.show(tab, unit);
}
export function closeConsole() { consoleCtl?.destroy(); consoleCtl = null; $('#consoleWrap')?.remove(); }
let heatOn = false;
function setHeat(on: boolean) {
  heatOn = on;
  const m = sales.heat().map;
  api.showHeat(on ? (u) => (u.status === 'sold' ? 0x8a8a8a : heatHex(m.get(u.id) ?? 0)) : null);
  let lg = $('#heatLg');
  if (!lg) { lg = document.createElement('div'); lg.id = 'heatLg'; lg.className = 'heat-lg panel'; document.body.appendChild(lg); }
  lg.classList.toggle('hidden', !on);
  lg.innerHTML = `<div class="eyebrow">${tr('Demand heatmap', 'ડિમાન્ડ હીટમેપ', 'डिमांड हीटमैप')} · 14 ${tr('days', 'દિવસ', 'दिन')}</div>
    <div class="ramp" style="background:linear-gradient(90deg,${[0, .25, .5, .75, 1].map(heatCss).join(',')})"></div><div class="rl"><span>${tr('Cold', 'ઓછો રસ', 'कम रुचि')}</span><span>${tr('Hot', 'વધુ રસ', 'ज़्यादा रुचि')}</span></div>
    <small>${tr('Grey = booked. Based on views, time spent, WhatsApp taps, holds and visits.', 'ગ્રે = બુક. વ્યૂ, સમય, WhatsApp, હોલ્ડ અને વિઝિટ પરથી.', 'ग्रे = बुक। व्यू, समय, WhatsApp, होल्ड और विज़िट से।')}</small>
    <button class="btn sm" id="heatX">${tr('Hide heatmap', 'હીટમેપ બંધ', 'हीटमैप बंद')}</button>`;
  $('#heatX')!.onclick = () => setHeat(false);
  renderBar();
}

// ------------------------------------------------------------------ role bar
let simOn = false;
function renderBar() {
  let bar = $('#salesbar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'salesbar'; bar.className = 'salesbar panel'; $('#top')!.insertBefore(bar, $('#top .top-right')); }
  const role = getRole();
  const myHolds = Object.values(sales.state.holds).filter((h) => h.broker === meBroker() && h.until > Date.now()).length;
  const b = sales.broker(meBroker());
  const roles: [Role, string][] = [['buyer', tr('Buyer', 'ખરીદનાર', 'खरीदार')], ['broker', tr('Broker', 'બ્રોકર', 'ब्रोकर')], ['builder', tr('Builder', 'બિલ્ડર', 'बिल्डर')]];
  let acts = '';
  if (role === 'buyer' && viaBroker) acts = `<span class="sb-adv">${tr('Advisor', 'એડવાઇઝર', 'एडवाइज़र')}: <b>${bname(viaBroker)}</b></span>`;
  if (role === 'broker') acts = `<button class="sb-b" id="sbMe">${icon('user')}${b?.name.split(' ')[0]}${myHolds ? ` <em>${myHolds}</em>` : ''}</button><a class="sb-b" id="sbInv" href="${waHref(inventoryText(meBroker()))}" target="_blank" rel="noopener">${icon('send')}${tr('Share stock', 'સ્ટોક શેર', 'स्टॉक शेयर')}</a>`;
  if (role === 'builder') acts = `<button class="sb-b" id="sbCon">${icon('chart')}${tr('Console', 'કન્સોલ', 'कंसोल')}</button><button class="sb-b ${heatOn ? 'on' : ''}" id="sbHeat">${icon('fire')}${tr('Heatmap', 'હીટમેપ', 'हीटमैप')}</button><button class="sb-b ${simOn ? 'on' : ''}" id="sbSim">${icon('live')}${tr('Live', 'લાઇવ', 'लाइव')}</button>`;
  bar.innerHTML = `${EMBED ? '' : `<div class="seg3">${roles.map(([r, l]) => `<button data-role="${r}" class="${r === role ? 'on' : ''}">${l}</button>`).join('')}</div>`}
    <div class="sb-acts">${acts}</div>
    <span class="sb-demo">${tr('Demo data', 'ડેમો ડેટા', 'डेमो डेटा')}</span>
    ${EMBED ? '' : `<button class="sb-b pres" id="sbTour">${icon('present')}${tr('Present', 'પ્રેઝન્ટેશન', 'प्रेज़ेंटेशन')}</button>`}`;
  bar.classList.toggle('buyer', role === 'buyer');
  bar.querySelectorAll<HTMLElement>('[data-role]').forEach((x) => (x.onclick = () => setRole(x.dataset.role as Role)));
  const on = (id: string, f: () => void) => { const e = document.getElementById(id); if (e) e.onclick = f; };
  on('sbMe', openBrokerSheet);
  document.getElementById('sbInv')?.addEventListener('click', () => logShare());
  on('sbCon', () => openConsole());
  on('sbHeat', () => setHeat(!heatOn));
  on('sbSim', () => { simOn = !simOn; if (simOn) startSimulator(5000); else stopSimulator(); renderBar(); api.toast(simOn ? tr('Other brokers are now active (simulated)', 'બીજા બ્રોકર હવે સક્રિય (સિમ્યુલેશન)', 'दूसरे ब्रोकर अब सक्रिय (सिमुलेशन)') : tr('Simulation off', 'સિમ્યુલેશન બંધ', 'सिमुलेशन बंद')); });
  on('sbTour', () => startTour());
  document.body.dataset.role = role;
}

/** entries for the More sheet (the only way in on phones, where the role bar is hidden) */
export function demoItems(): [string, string, () => void][] {
  return [
    ['present', tr('Start the presentation', 'પ્રેઝન્ટેશન શરૂ કરો', 'प्रेज़ेंटेशन शुरू करें'), () => startTour()],
    ['send', tr('Broker view', 'બ્રોકર વ્યૂ', 'ब्रोकर व्यू'), () => { setRole('broker'); openBrokerSheet(); }],
    ['chart', tr('Builder console', 'બિલ્ડર કન્સોલ', 'बिल्डर कंसोल'), () => { setRole('builder'); openConsole(); }],
    ['two', tr('Broker phone and console, side by side', 'બ્રોકર ફોન અને કન્સોલ સાથે', 'ब्रोकर फ़ोन और कंसोल साथ-साथ'), () => window.open('./demo.html', '_blank', 'noopener')],
  ];
}

// ------------------------------------------------------------------ presentation for builder meetings
// Full screen, one caption at a time, driven by a clicker or the arrow keys (→ / PageDown next, ← / PageUp back, Esc exit).
let step = -1, holdUnit = '';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const freeOn = (tw: string, f: number) => unitsOf(tw, f).find((u) => u.status === 'available' && !sales.activeHold(u.id)) ?? UNITS.find((u) => u.status === 'available' && u.floor >= 8 && !sales.activeHold(u.id))!;
/** back to a clean 3D view, whatever the last scene left open */
function clear() { api.stage.stopDrone(); closeConsole(); if (heatOn) setHeat(false); AI.toggle(false); api.closeModal(); api.stage.leave(); $('#finale')?.remove(); }
const is = (n: number) => step === n;
interface Scene { t: () => string; d: () => string; run: (n: number) => void | Promise<void> }
const STEPS: Scene[] = [
  { t: () => tr('Every project deserves to be seen before it is built', 'પ્રોજેક્ટ બને તે પહેલાં જ, આખો જુઓ', 'प्रोजेक्ट बनने से पहले ही, पूरा देखिए'), d: () => tr('Vraj Platinum, Sarthana: 6 towers and 336 homes in one link.', 'વ્રજ પ્લેટિનમ, સરથાણા: 6 ટાવર અને 336 ઘર, એક જ લિંકમાં.', 'व्रज प्लैटिनम, सरथाणा: 6 टावर और 336 घर, एक ही लिंक में।'),
    run: async () => { clear(); setRole('buyer'); api.stage.light(false); api.goCampus(); await api.stage.opening(); } },
  { t: () => tr('Fly through the project', 'ડ્રોનની જેમ પ્રોજેક્ટમાં ફરો', 'ड्रोन की तरह प्रोजेक्ट में घूमिए'), d: () => tr('The road, the gate, the garden and the real neighbourhood.', 'રોડ, ગેટ, ગાર્ડન અને આસપાસનો સાચો વિસ્તાર.', 'रोड, गेट, गार्डन और आस-पास का असली इलाक़ा।'),
    run: () => { clear(); api.stage.drone(); } },
  { t: () => tr('The real neighbourhood, the real roads', 'સાચું લોકેશન, સાચા રસ્તા', 'असली लोकेशन, असली रास्ते'), d: () => tr('Metro, bullet train, school, hospital: the true route and time from the gate.', 'મેટ્રો, બુલેટ ટ્રેન, સ્કૂલ, હોસ્પિટલ: ગેટથી સાચો રસ્તો અને સમય.', 'मेट्रो, बुलेट ट्रेन, स्कूल, हॉस्पिटल: गेट से असली रास्ता और समय।'),
    run: async (n) => { clear(); api.stage.lens('place'); await wait(4200); if (is(n)) api.stage.lens('place', 'bullet'); } },
  { t: () => tr('Pick a tower, a floor, a flat', 'ટાવર, માળ અને ફ્લેટ પસંદ કરો', 'टावर, मंज़िल और फ्लैट चुनिए'), d: () => tr('Green is free, orange is on hold, red is sold. Every buyer sees the same live stock.', 'લીલો ખાલી, નારંગી હોલ્ડ, લાલ વેચાયેલ. દરેકને એક જ લાઇવ સ્ટોક દેખાય.', 'हरा खाली, नारंगी होल्ड, लाल बिक चुका। सबको एक ही लाइव स्टॉक दिखता है।'),
    run: () => { clear(); api.selectTower('A', 9); } },
  { t: () => tr('The view from every flat, on every floor', 'દરેક ફ્લેટમાંથી, દરેક માળેથી નજારો', 'हर फ्लैट से, हर मंज़िल से नज़ारा'), d: () => tr('Change the floor and the view changes, by day and by evening.', 'માળ બદલો એટલે નજારો બદલાય, દિવસે અને સાંજે.', 'मंज़िल बदलिए और नज़ारा बदल जाता है, दिन में और शाम को।'),
    run: async (n) => { clear(); if (is(n)) await api.stage.view('A-1102', 0); } },
  { t: () => tr('How much sun does each flat get?', 'કયા ફ્લેટમાં કેટલો તડકો?', 'किस फ्लैट में कितनी धूप?'), d: () => tr('Real sun for Surat, with the shadows of every tower around.', 'સુરતનો સાચો સૂર્ય, આજુબાજુના દરેક ટાવરના પડછાયા સાથે.', 'सूरत का असली सूर्य, आसपास के हर टावर की छाया के साथ।'),
    run: async (n) => { clear(); api.stage.lens('sun'); await wait(7500); if (is(n)) api.stage.heatSun(); } },
  { t: () => tr('Walk inside the flat', 'ફ્લેટની અંદર ફરો', 'फ्लैट के अंदर घूमिए'), d: () => tr('The sample flat, room by room, on any phone.', 'સેમ્પલ ફ્લેટ, રૂમ પછી રૂમ, કોઈપણ ફોન પર.', 'सैंपल फ्लैट, एक-एक कमरा, किसी भी फ़ोन पर।'),
    run: async () => { clear(); await api.stage.walk('door'); } },
  { t: () => tr('See the view from the 14th floor', '14મા માળેથી નજારો જુઓ', '14वीं मंज़िल से नज़ारा देखिए'), d: () => tr('Buyers step onto the balcony before they visit the site.', 'ગ્રાહક સાઇટ પર આવે તે પહેલાં બાલ્કનીમાં ઊભા રહી શકે.', 'ग्राहक साइट पर आने से पहले बालकनी में खड़ा हो सकता है।'),
    run: async (n) => { clear(); if (is(n)) await api.stage.walk('balcony'); } },
  { t: () => tr('Price and EMI in seconds', 'કિંમત અને EMI તરત', 'कीमत और EMI तुरंत'), d: () => tr('Stamp duty, registration and GST for Gujarat are already counted. Prices here are samples.', 'ગુજરાતની સ્ટેમ્પ ડ્યુટી, રજીસ્ટ્રેશન અને GST સાથે. અહીં કિંમત નમૂના માટે છે.', 'गुजरात की स्टाम्प ड्यूटी, रजिस्ट्रेशन और GST के साथ। यहाँ कीमत नमूने के लिए है।'),
    run: async (n) => { clear(); const u = freeOn('A', 9); api.selectUnit(u.id); await wait(1500); if (is(n)) api.stage.cost(u.id); } },
  { t: () => tr('Every broker gets a personal link', 'દરેક બ્રોકરને પોતાની લિંક', 'हर ब्रोकर को अपनी लिंक'), d: () => tr('Each view, WhatsApp tap and visit from the link carries the broker’s name and the time.', 'લિંકના દરેક વ્યૂ, WhatsApp અને વિઝિટ પર બ્રોકરનું નામ અને સમય નોંધાય છે.', 'लिंक के हर व्यू, WhatsApp और विज़िट पर ब्रोकर का नाम और समय दर्ज होता है।'),
    run: () => { clear(); setRole('broker'); openBrokerSheet(); } },
  { t: () => tr('Hold a flat for a client', 'ગ્રાહક માટે ફ્લેટ હોલ્ડ કરો', 'ग्राहक के लिए फ्लैट होल्ड कीजिए'), d: () => tr(`The flat turns orange on every phone for ${HOLD_MIN} minutes, then frees itself.`, `ફ્લેટ ${HOLD_MIN} મિનિટ માટે દરેક ફોન પર નારંગી થાય, પછી આપોઆપ છૂટે.`, `फ्लैट ${HOLD_MIN} मिनट के लिए हर फ़ोन पर नारंगी होता है, फिर अपने आप खुल जाता है।`),
    run: async (n) => { clear(); setRole('broker'); if (holdUnit) sales.release(holdUnit, 'builder'); const u = freeOn('D', 9); holdUnit = u.id; api.selectUnit(u.id); await wait(1600); if (is(n)) openHold(u.id, { name: 'Hiren Kakadiya', phone: '+91 98250 12345', auto: true }); } },
  { t: () => tr('The builder sees it the same second', 'બિલ્ડર એ જ સેકન્ડે જુએ છે', 'बिल्डर उसी सेकंड देखता है'), d: () => tr('All 336 flats, every hold with its timer, every enquiry.', 'બધા 336 ફ્લેટ, દરેક હોલ્ડ ટાઇમર સાથે, દરેક પૂછપરછ.', 'सभी 336 फ्लैट, हर होल्ड टाइमर के साथ, हर पूछताछ।'),
    run: () => { clear(); setRole('builder'); openConsole('inventory', holdUnit || undefined); } },
  { t: () => tr('Proof of who brought the client', 'ગ્રાહક કોણ લાવ્યું તેનો પુરાવો', 'ग्राहक कौन लाया, इसका सबूत'), d: () => tr(`Each client is registered to one broker for ${LOCK_DAYS} days, with a time stamp.`, `દરેક ગ્રાહક સમય સાથે એક બ્રોકરના નામે ${LOCK_DAYS} દિવસ નોંધાય છે.`, `हर ग्राहक समय के साथ एक ब्रोकर के नाम ${LOCK_DAYS} दिन दर्ज रहता है।`),
    run: () => { clear(); setRole('builder'); openConsole('leads'); } },
  { t: () => tr('A sales assistant that speaks Gujarati', 'ગુજરાતી બોલતો સેલ્સ આસિસ્ટન્ટ', 'गुजराती बोलने वाला सेल्स असिस्टेंट'), d: () => tr('Buyers ask in their own words. It answers only from project data and shows the flat in 3D.', 'ગ્રાહક પોતાની ભાષામાં પૂછે. જવાબ ફક્ત પ્રોજેક્ટના ડેટામાંથી, ફ્લેટ 3Dમાં.', 'ग्राहक अपनी भाषा में पूछे। जवाब सिर्फ़ प्रोजेक्ट के डेटा से, फ्लैट 3D में।'),
    run: async (n) => { clear(); setRole('buyer'); AI.toggle(true); await wait(700); if (is(n)) AI.ask('ગાર્ડન ફેસિંગ, 9 માળ ઉપર, 36 લાખ સુધી'); } },
  { t: () => tr('See which flats people want', 'કયા ફ્લેટમાં રસ છે તે જુઓ', 'किन फ्लैटों में रुचि है, देखिए'), d: () => tr('Red is the most viewed. Price the hot flats, push the cold ones.', 'લાલ એટલે સૌથી વધુ જોવાયેલ. એ મુજબ કિંમત અને ઓફર નક્કી કરો.', 'लाल यानी सबसे ज़्यादा देखा गया। उसी हिसाब से कीमत और ऑफ़र तय कीजिए।'),
    run: () => { clear(); setRole('builder'); setHeat(true); api.goCampus(); } },
  { t: () => tr('Your project, in one link', 'તમારો પ્રોજેક્ટ, એક લિંકમાં', 'आपका प्रोजेक्ट, एक लिंक में'), d: () => tr('Scan and try it on your phone.', 'સ્કેન કરો અને તમારા ફોન પર જુઓ.', 'स्कैन कीजिए और अपने फ़ोन पर देखिए।'),
    run: async (n) => { clear(); setRole('buyer'); api.stage.light(true); api.goCampus(); await finale(n); api.stage.frame(); } },
];
async function finale(n: number) {
  const url = location.origin + location.pathname.replace(/index\.html$/, '');
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 560, color: { dark: '#0b2340', light: '#ffffff' } });
  if (!is(n)) return;
  $('#finale')?.remove();
  const f = document.createElement('div');
  f.id = 'finale';
  f.innerHTML = `<img src="${qr}" alt="QR"><div><b>PinYourSite</b><span>Kapadiya &amp; Sons</span><span>kapadiya.tech</span></div>`;
  document.body.appendChild(f);
}
const onKey = (e: KeyboardEvent) => {
  if (step < 0) return;
  const k = e.key, typing = (e.target as HTMLElement)?.closest?.('input,textarea,select');
  if (typing && !['PageDown', 'PageUp', 'Escape'].includes(k)) return;      // a clicker always works, even with the cursor in a field
  if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') nextStep(1);
  else if (k === 'ArrowLeft' || k === 'PageUp') nextStep(-1);
  else if (k === 'Escape') stopPresenting();
  else return;
  e.preventDefault(); e.stopImmediatePropagation();
};
addEventListener('keydown', onKey, true);
export function startTour() {
  step = -1;
  document.body.classList.add('presenting');
  document.documentElement.requestFullscreen?.().catch(() => { /* not allowed here */ });
  nextStep(1);
}
function stopPresenting() {
  step = -1;
  $('#tourCard')?.remove();
  document.body.classList.remove('presenting', 'nopanel');
  api.stage.light(false);
  clear();
  if (holdUnit) { sales.release(holdUnit, 'builder'); holdUnit = ''; }
  setRole('buyer');
  api.goCampus();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* already out */ });
}
function renderStep() {
  let c = $('#tourCard');
  if (!c) { c = document.createElement('div'); c.id = 'tourCard'; c.className = 'tour-card'; document.body.appendChild(c); }
  const s = STEPS[step], last = step === STEPS.length - 1;
  c.innerHTML = `<div class="tc-t"><b>${s.t()}</b><p>${s.d()}</p></div>
    <div class="tc-b"><button class="fab" id="tcX" aria-label="${tr('Exit', 'બહાર', 'बाहर')}">${icon('x')}</button><span>${step + 1} / ${STEPS.length}</span>
      <button class="fab" id="tcB" aria-label="${tr('Back', 'પાછળ', 'पीछे')}" ${step ? '' : 'disabled'}>${icon('back')}</button><button class="fab next" id="tcN" aria-label="${tr('Next', 'આગળ', 'आगे')}" ${last ? 'disabled' : ''}>${icon('go')}</button></div>
    <div class="tc-p"><i style="width:${((step + 1) / STEPS.length) * 100}%"></i></div>`;
  $('#tcX')!.onclick = stopPresenting;
  $('#tcB')!.onclick = () => nextStep(-1);
  $('#tcN')!.onclick = () => nextStep(1);
}
function nextStep(d: number) {
  const n = Math.max(0, Math.min(STEPS.length - 1, step + d));
  if (n === step) return;
  step = n;
  document.body.classList.toggle('nopanel', n === 0 || n >= 14);      // whole-project scenes: nothing beside the towers
  renderStep();
  void Promise.resolve(STEPS[n].run(n)).catch(() => undefined);
}

// ------------------------------------------------------------------ boot
export function initSales(a: SalesApi) {
  api = a;
  AI.mountAssistant({ act: api.act, toast: (m) => api.toast(m), sun: api.sun, open: () => (api.S.mode === 'unit' ? api.S.unit : null) });
  renderBar();
  renderTray();
  onLang(() => { renderBar(); renderTray(); AI.relabel(); if (heatOn) setHeat(true); if (step >= 0) renderStep(); });
  onRole(() => { renderBar(); api.rerender(); if (getRole() !== 'builder' && heatOn) setHeat(false); });
  const statusy = /hold|release|status|extend|expire|reset|price|visit|register|stage|checkin|checkout/;
  let pend = 0;
  sales.on((why) => {
    if (why === 'tick') { document.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => (el.textContent = fmtLeft(+el.dataset.until! - Date.now()))); return; }
    if (why.startsWith('remote:hold') && getRole() !== 'builder') {
      const h = Object.values(sales.state.holds).sort((x, y) => y.at - x.at)[0];
      if (h && Date.now() - h.at < 5000) api.toast(`${h.unit} ${tr('just went on hold', 'હમણાં હોલ્ડ થયો', 'अभी होल्ड हुआ')}`);
    }
    if (why.startsWith('remote:status') && getRole() !== 'builder') api.toast(tr('Inventory updated by the builder', 'બિલ્ડરે ઇન્વેન્ટરી અપડેટ કરી', 'बिल्डर ने इन्वेंटरी अपडेट की'));
    if (!statusy.test(why)) return;
    cancelAnimationFrame(pend);
    pend = requestAnimationFrame(() => { api.rerender(); renderBar(); if (heatOn) setHeat(true); });
  });
  addEventListener('vp:lens', () => { if (heatOn) setHeat(false); });      // the sunlight study paints the flats itself
  if (EMBED) { document.body.classList.add('embed'); try { localStorage.setItem('vp-guided', '1'); } catch { /* private */ } }
  // deep links for pitches: #/console, ?tour=1, ?heat=1
  const qs = new URLSearchParams(location.search);
  if (location.hash.startsWith('#/console')) { setRole('builder'); openConsole(); }
  if (qs.has('tour')) setTimeout(startTour, 2500);
  (window as unknown as { pys: unknown }).pys = { sales, setRole, openConsole, setHeat, startTour, AI };
}
