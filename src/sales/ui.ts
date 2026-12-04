// Sales OS inside the 3D explorer: role bar, broker link + holds, live inventory, site-visit booking, compare,
// unit sheet, AI assistant, demand heatmap in 3D, builder console overlay and a guided demo for pitches.
import QRCode from 'qrcode';
import { UNITS, UNIT_BY_ID, unitsOf, type Unit, type Status } from '../data/units';
import { PROJECT, PLANS, PLAN_IMG } from '../data/project';
import { L, TAG3, DIR3 } from '../data/i18nContent';
import { getLang } from '../ui/i18n';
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
}
let api: SalesApi;
const EMBED = new URLSearchParams(location.search).has('embed');
const tr = (en: string, gu: string, hi: string) => ({ en, gu, hi }[getLang()] ?? en);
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
  return ` · ${lakhTxt(sales.price(u.id))}${h ? ` · <span class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</span>` : ''}`;
}
export function floorExtra(tower: string, f: number) {
  const us = unitsOf(tower, f).filter((u) => u.status === 'available');
  return us.length ? `<small class="fx">${us.length} ${tr('free', 'ખાલી', 'खाली')} · ${tr('from', 'થી', 'से')} ${lakhTxt(Math.min(...us.map((u) => sales.price(u.id))))}</small>` : `<small class="fx none">${tr('none free', 'કોઈ ખાલી નથી', 'कोई खाली नहीं')}</small>`;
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
  if (h && mine) holdHtml = `<div class="sx-hold mine">🔒 ${tr('Your hold for', 'તમારો હોલ્ડ', 'आपका होल्ड')} <b>${h.client}</b> · <b class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b> ${tr('left', 'બાકી', 'बाकी')}
      <div class="sx-row">${h.extended ? '' : `<button class="btn sm" id="sxExt">+${EXTEND_MIN} min</button>`}<button class="btn sm" id="sxRel">${tr('Release', 'છોડો', 'छोड़ें')}</button></div></div>`;
  else if (h) holdHtml = `<div class="sx-hold">🔒 ${role === 'builder' ? `${tr('Held by', 'હોલ્ડ:', 'होल्ड:')} <b>${bname(h.broker)}</b> ${tr('for', 'માટે', 'के लिए')} ${h.client} · ` : `${tr("On hold for another partner's client", 'બીજા પાર્ટનરના ગ્રાહક માટે હોલ્ડ', 'दूसरे पार्टनर के ग्राहक के लिए होल्ड')} · `}${tr('frees in', 'છૂટશે', 'खुलेगा')} <b class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b>${role === 'builder' ? `<div class="sx-row"><button class="btn sm" id="sxRel">${tr('Release now', 'હમણાં છોડો', 'अभी छोड़ें')}</button></div>` : ''}</div>`;
  const kv = `<div class="sx-kv"><div><small>${tr('Price', 'કિંમત', 'कीमत')} <i>${tr('sample', 'નમૂનો', 'नमूना')}</i></small><b>${lakhTxt(p)}</b></div><div><small>EMI ${tr('from', 'થી', 'से')}</small><b>${inr(emiFor(p))}</b></div>
    ${role !== 'buyer' ? `<div><small>${tr('Interest', 'રસ', 'रुचि')}</small><b style="color:${heatCss(hv)}">${Math.round(hv * 100)}<span class="muted" style="font-size:11px;font-weight:600"> · ${raw?.opens ?? 0} ${tr('views', 'વ્યૂ', 'व्यू')}</span></b></div>` : ''}</div>`;
  let acts = '';
  if (role === 'buyer') acts = `<button class="btn primary" id="sxVisit">📅 ${tr('Book site visit', 'સાઇટ વિઝિટ બુક', 'साइट विज़िट बुक')}</button>`;
  if (role === 'broker') acts = (u.status === 'available' && !h ? `<button class="btn primary" id="sxHold">🔒 ${tr('Hold for my client', 'મારા ગ્રાહક માટે હોલ્ડ', 'मेरे ग्राहक के लिए होल्ड')} · ${HOLD_MIN} min</button>` : '')
    + `<button class="btn" id="sxVisit">📅 ${tr('Book visit for client', 'ગ્રાહક માટે વિઝિટ', 'ग्राहक के लिए विज़िट')}</button><a class="btn" id="sxShare" href="${waHref(unitShareText(u))}" target="_blank" rel="noopener">📤 ${tr('Send to client', 'ગ્રાહકને મોકલો', 'ग्राहक को भेजें')}</a>`;
  if (role === 'builder') acts = `<div class="sx-seg">${(['available', 'hold', 'sold'] as Status[]).map((s) => `<button class="${u.status === s ? 'on s-' + s : ''}" data-st="${s}">${STATUS_TXT[s]()}</button>`).join('')}</div><button class="btn" id="sxCon">${tr('Open in console', 'કન્સોલમાં ખોલો', 'कंसोल में खोलें')}</button>`;
  return `<div class="sx">${kv}${holdHtml}<div class="sx-acts">${acts}<button class="btn sm" id="sxCmp">${compare.has(u.id) ? '✓ ' : '⇄ '}${tr('Compare', 'સરખામણી', 'तुलना')}</button><button class="btn sm" id="sxSheet">⎙ ${tr('Unit sheet', 'યુનિટ શીટ', 'यूनिट शीट')}</button></div></div>`;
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
  api.openModal(`<div class="eyebrow">${tr('Hold for your client', 'તમારા ગ્રાહક માટે હોલ્ડ', 'अपने ग्राहक के लिए होल्ड')}</div><h2>${u.id} · ${lakhTxt(sales.price(id))}</h2>
    <p class="muted" style="margin:6px 0 14px">${tr('Floor', 'માળ', 'मंज़िल')} ${u.floor} · Type ${u.type} · ${L(TAG3[u.tag])}</p>
    <form id="hF" class="sx-form">
      <div class="field"><label>${tr('Client name', 'ગ્રાહકનું નામ', 'ग्राहक का नाम')}</label><input name="n" required value="${preset?.name ?? ''}"></div>
      <div class="field"><label>${tr('Client mobile', 'ગ્રાહકનો મોબાઇલ', 'ग्राहक का मोबाइल')}</label><input name="p" inputmode="tel" required value="${preset?.phone ?? ''}" pattern="[0-9+ ]{10,15}"></div>
      <ul class="sx-rules"><li>${tr(`The flat turns orange on every screen for ${HOLD_MIN} minutes, then frees itself.`, `ફ્લેટ ${HOLD_MIN} મિનિટ માટે દરેક સ્ક્રીન પર નારંગી થશે, પછી આપોઆપ છૂટશે.`, `फ्लैट ${HOLD_MIN} मिनट के लिए हर स्क्रीन पर नारंगी होगा, फिर अपने आप छूटेगा।`)}</li>
        <li>${tr(`Your client is registered to you for ${LOCK_DAYS} days, with time-stamped proof.`, `તમારો ગ્રાહક ${LOCK_DAYS} દિવસ માટે તમારા નામે નોંધાશે, સમય સાથે પુરાવો.`, `आपका ग्राहक ${LOCK_DAYS} दिन के लिए आपके नाम दर्ज होगा, समय के साथ सबूत।`)}</li>
        <li>${tr('One extension of 15 minutes · max 3 active holds per partner.', '15 મિનિટનું એક એક્સ્ટેન્શન · એક પાર્ટનરના વધુમાં વધુ 3 હોલ્ડ.', '15 मिनट का एक एक्सटेंशन · एक पार्टनर के अधिकतम 3 होल्ड।')}</li></ul>
      <div id="hMsg" class="sx-msg"></div>
      <button class="btn primary big" style="width:100%">🔒 ${tr('Hold now', 'હમણાં હોલ્ડ કરો', 'अभी होल्ड करें')}</button>
    </form>`);
  const f = $<HTMLFormElement>('#hF')!;
  const go = () => {
    const n = (f.elements.namedItem('n') as HTMLInputElement).value.trim(), p = (f.elements.namedItem('p') as HTMLInputElement).value.trim();
    const pre = sales.registerClient(n, p, meBroker(), id, false);
    if (pre.conflict) { $('#hMsg')!.innerHTML = `⚠️ ${tr('This client is already registered with another partner until', 'આ ગ્રાહક બીજા પાર્ટનર પાસે નોંધાયેલ છે, તારીખ સુધી', 'यह ग्राहक दूसरे पार्टनर के पास दर्ज है, तारीख तक')} ${new Date(pre.lead.lockUntil).toLocaleDateString('en-IN')}.`; return; }
    const r = sales.hold(id, meBroker(), n, p);
    if (!r.ok) { $('#hMsg')!.textContent = r.reason === 'limit' ? tr('You already have 3 active holds.', 'તમારા 3 હોલ્ડ ચાલુ છે.', 'आपके 3 होल्ड पहले से चालू हैं।') : r.reason === 'sold' ? tr('This flat is booked.', 'આ ફ્લેટ બુક છે.', 'यह फ्लैट बुक है।') : tr('Someone just held this flat.', 'કોઈએ હમણાં જ આ ફ્લેટ હોલ્ડ કર્યો.', 'किसी ने अभी यह फ्लैट होल्ड किया।'); return; }
    api.closeModal();
    api.toast(`🔒 ${id} ${tr('held for', 'હોલ્ડ:', 'होल्ड:')} ${n} · ${HOLD_MIN} min`);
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
  api.openModal(`<div class="eyebrow">${tr('Site visit', 'સાઇટ વિઝિટ', 'साइट विज़िट')} · Vraj Platinum</div><h2>${u ? u.id : tr('Book a visit', 'વિઝિટ બુક કરો', 'विज़िट बुक करें')}</h2>
    <form id="vF" class="sx-form">
      <label class="sx-l">${tr('Choose a time', 'સમય પસંદ કરો', 'समय चुनें')}</label>
      <div class="slots">${choices.map((c, i) => `<button type="button" class="chip ${i === 0 ? 'on' : ''}" data-t="${c.t}">${c.label}</button>`).join('')}</div>
      <div class="field"><label>${role === 'broker' ? tr('Client name', 'ગ્રાહકનું નામ', 'ग्राहक का नाम') : tr('Your name', 'તમારું નામ', 'आपका नाम')}</label><input name="n" required></div>
      <div class="field"><label>${tr('Mobile', 'મોબાઇલ', 'मोबाइल')}</label><input name="p" inputmode="tel" required pattern="[0-9+ ]{10,15}"></div>
      ${viaBroker && role === 'buyer' ? `<p class="note">${tr('Your advisor', 'તમારા એડવાઇઝર', 'आपके एडवाइज़र')}: <b>${bname(viaBroker)}</b> (${sales.broker(viaBroker)?.firm})</p>` : ''}
      <div id="vMsg" class="sx-msg"></div>
      <button class="btn primary big" style="width:100%">📅 ${tr('Confirm visit', 'વિઝિટ કન્ફર્મ કરો', 'विज़िट कन्फ़र्म करें')}</button>
    </form>`);
  document.querySelectorAll<HTMLElement>('#vF [data-t]').forEach((b) => (b.onclick = () => { document.querySelectorAll('#vF .chip').forEach((x) => x.classList.remove('on')); b.classList.add('on'); slot = +b.dataset.t!; }));
  $<HTMLFormElement>('#vF')!.onsubmit = (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const n = (f.elements.namedItem('n') as HTMLInputElement).value.trim(), p = (f.elements.namedItem('p') as HTMLInputElement).value.trim();
    const broker = role === 'broker' ? meBroker() : viaBroker ?? undefined;
    const r = sales.bookVisit(n, p, id, slot, broker);
    const when = new Date(slot).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const msg = `Site visit confirmed · Vraj Platinum${id ? ' · flat ' + id : ''}\n${when}\nName: ${n}\nRef: ${r.visit.id}${r.lead.broker ? ' · CP-' + r.lead.broker.toUpperCase() : ''}\n📍 ${PROJECT.mapsShort}`;
    $('#sheet')!.innerHTML = `<button class="x" id="mX2">×</button><div class="eyebrow">✅ ${tr('Visit booked', 'વિઝિટ બુક થઈ', 'विज़िट बुक हुई')}</div><h2>${when}</h2>
      <p class="muted">${n}${id ? ` · ${id}` : ''} · Ref ${r.visit.id}</p>
      ${r.conflict ? `<p class="note">⚠️ ${tr('This client was already registered by', 'આ ગ્રાહક પહેલેથી નોંધાયેલ છે:', 'यह ग्राहक पहले से दर्ज है:')} ${bname(r.lead.broker)}. ${tr('The visit is credited to them.', 'વિઝિટ તેમના નામે ગણાશે.', 'विज़िट उनके नाम गिनी जाएगी।')}</p>` : ''}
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
  return `🏢 Vraj Platinum, Sarthana · live availability today\n✅ ${av.length} flats available (2 BHK · Type A, B, C)\n🌳 Garden facing from ${from((u) => u.tag.startsWith('Garden'))}\n🛣 Road facing from ${from((u) => u.tag === 'Road facing')}\n⬆️ ${av.filter((u) => u.floor >= 10).length} on floors 10–14\n👉 See every flat in 3D with live status: ${linkFor(slug)}\n— ${b.name}, ${b.firm}`;
}
// WhatsApp shares are plain links (opened by the browser), so they work in sandboxed viewers too
const logShare = (unit?: string) => sales.log({ type: 'share', unit, broker: meBroker(), who: 'broker' });
function unitShareText(u: Unit) {
  const slug = meBroker(), b = sales.broker(slug)!;
  return `Vraj Platinum · ${u.id} (Tower ${u.tower}, floor ${u.floor}, 2 BHK Type ${u.type}, ${u.tag.toLowerCase()})\n${lakhTxt(sales.price(u.id))} · EMI from ${inr(emiFor(sales.price(u.id)))}\nSee it in 3D: ${linkFor(slug, u)}\n— ${b.name}, ${b.firm}`;
}
async function openBrokerSheet() {
  const slug = meBroker(), b = sales.broker(slug)!;
  const st = sales.brokerStats(slug);
  const holds = Object.values(sales.state.holds).filter((h) => h.broker === slug && h.until > Date.now());
  const clients = sales.state.leads.filter((l) => l.broker === slug).sort((a, c) => c.at - a.at).slice(0, 8);
  const qr = await QRCode.toDataURL(linkFor(slug), { margin: 1, width: 180, color: { dark: '#1b1410', light: '#ffffff' } });
  api.openModal(`<div class="eyebrow">${tr('Partner', 'પાર્ટનર', 'पार्टनर')} · ${b.firm}</div><h2>${b.name}</h2>
    <div class="cp-top"><img src="${qr}" alt="QR code of your link"><div>
      <label class="sx-l">${tr('Your personal link', 'તમારી પર્સનલ લિંક', 'आपकी पर्सनल लिंक')}</label>
      <div class="cp-link"><input readonly value="${linkFor(slug)}" id="cpL"><button class="btn sm" id="cpC">${tr('Copy', 'કૉપિ', 'कॉपी')}</button></div>
      <p class="note">${tr('Every buyer who opens this link is credited to you for 60 days: views, WhatsApp taps, visits and bookings.', 'આ લિંક ખોલનાર દરેક ખરીદનાર 60 દિવસ સુધી તમારા નામે ગણાશે.', 'इस लिंक को खोलने वाला हर खरीदार 60 दिन तक आपके नाम गिना जाएगा।')}</p>
      <a class="btn primary" id="cpShare" href="${waHref(inventoryText(slug))}" target="_blank" rel="noopener">📤 ${tr("Share today's inventory", 'આજની ઇન્વેન્ટરી શેર કરો', 'आज की इन्वेंटरी शेयर करें')}</a></div></div>
    <div class="cp-stats">${[['Link views', st.opens], ['WhatsApp', st.wa], ['Holds', st.holds], ['Clients', st.leads], ['Visits', st.visits], ['Booked', st.booked]].map(([k, v]) => `<div><b>${v}</b><small>${k}</small></div>`).join('')}<span class="muted">${tr('last 7 days', 'છેલ્લા 7 દિવસ', 'पिछले 7 दिन')}</span></div>
    <div class="cols"><div><div class="eyebrow" style="margin:14px 0 8px">${tr('My holds', 'મારા હોલ્ડ', 'मेरे होल्ड')} (${holds.length}/3)</div>
      ${holds.length ? holds.map((h) => `<div class="cp-row"><b>${h.unit}</b><span>${h.client}</span><b class="sx-t" data-until="${h.until}">${fmtLeft(h.until - Date.now())}</b><button class="btn sm" data-go="${h.unit}">${tr('Open', 'ખોલો', 'खोलें')}</button></div>`).join('') : `<p class="note">${tr('No active holds. Open a free (green) flat and tap “Hold for my client”.', 'કોઈ હોલ્ડ નથી. લીલો ફ્લેટ ખોલી “હોલ્ડ” દબાવો.', 'कोई होल्ड नहीं। हरा फ्लैट खोलकर “होल्ड” दबाइए।')}</p>`}</div>
      <div><div class="eyebrow" style="margin:14px 0 8px">${tr('My clients', 'મારા ગ્રાહકો', 'मेरे ग्राहक')}</div>
      ${clients.map((l) => `<div class="cp-row"><b>${l.name}</b><span>${maskPhone(l.phone)}</span><span class="muted">${l.unit ?? ''}</span><span class="lock">🔐 ${Math.max(0, Math.ceil((l.lockUntil - Date.now()) / T.DAY))} d</span></div>`).join('')}</div></div>`);
  $('#cpC')!.onclick = async () => { try { await navigator.clipboard.writeText(linkFor(slug)); api.toast('Link copied'); } catch { ($('#cpL') as HTMLInputElement).select(); } };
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
  t.innerHTML = `⇄ ${tr('Compare', 'સરખામણી', 'तुलना')} <b>${[...compare].join(' · ')}</b>${compare.size < 2 ? `<small>${tr('add one more', 'એક વધુ ઉમેરો', 'एक और जोड़ें')}</small>` : ''}`;
}
function openCompare() {
  const us = [...compare].map((id) => UNIT_BY_ID.get(id)!);
  if (us.length < 2) { api.toast(tr('Add one more flat to compare', 'સરખામણી માટે એક વધુ ફ્લેટ ઉમેરો', 'तुलना के लिए एक और फ्लैट जोड़ें')); return; }
  const rows: [string, (u: Unit) => string][] = [
    [tr('Price (sample)', 'કિંમત (નમૂનો)', 'कीमत (नमूना)'), (u) => `<b>${lakhTxt(sales.price(u.id))}</b>`],
    ['EMI', (u) => inr(emiFor(sales.price(u.id)))],
    [tr('Status', 'સ્થિતિ', 'स्थिति'), (u) => `<i class="dot ${u.status}"></i> ${STATUS_TXT[u.status]()}`],
    [tr('Floor', 'માળ', 'मंज़िल'), (u) => `${u.floor} / 14 · ${u.heightM.toFixed(0)} m`],
    [tr('Type', 'ટાઇપ', 'टाइप'), (u) => `2 BHK · ${PLANS[u.type].label}`],
    [tr('Room area', 'રૂમ એરિયા', 'रूम एरिया'), (u) => `${u.roomArea} sq ft`],
    [tr('Facing', 'ફેસિંગ', 'फेसिंग'), (u) => `${L(DIR3[u.facing])} · ${L(TAG3[u.tag])}`],
  ];
  const best = (f: (u: Unit) => number) => us.reduce((a, b) => (f(b) < f(a) ? b : a)).id;
  const cheap = best((u) => sales.price(u.id)), high = best((u) => -u.floor);
  api.openModal(`<div class="eyebrow">${tr('Side by side', 'સાથે સાથે', 'साथ-साथ')}</div><h2>${tr('Compare flats', 'ફ્લેટની સરખામણી', 'फ्लैट की तुलना')}</h2>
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
    <div class="us-top"><div><small>VRAJ PLATINUM · SARTHANA, SURAT</small><h1>${u.id}</h1><div>Tower ${u.tower} · Floor ${u.floor} · 2 BHK ${P.label}</div></div><img src="${logo}" alt="Vraj Platinum"></div>
    <div class="us-grid"><img class="us-plan" src="${plan}" alt="Plan"><div>
      <div class="us-big">${lakhTxt(p)}</div><div class="us-mut">EMI from ${inr(emiFor(p))}/month (80% loan, 8.5%, 20 yrs)</div>
      <table><tr><td>Room area</td><td>${u.roomArea} sq ft (${u.roomAreaM2} m²)</td></tr><tr><td>Facing</td><td>${DIR3[u.facing].en} · ${u.tag}</td></tr>
      <tr><td>Height</td><td>${u.heightM.toFixed(1)} m · floor ${u.floor} of 14</td></tr><tr><td>Status</td><td>${u.status} (live when printed)</td></tr>
      ${P.rooms.filter((r) => r.dim).map((r) => `<tr><td>${r.name}</td><td>${r.dim}</td></tr>`).join('')}</table></div></div>
    <div class="us-foot"><img src="${qr}" alt="QR"><div>Scan to open ${u.id} in 3D with live availability.<br>${b ? `Your advisor: <b>${b.name}</b>, ${b.firm} · ${b.phone}` : `Vraj Group sales: ${PROJECT.phoneDisplay}`}<br>
    <b class="us-demo">Demo sheet: price from a sample list.</b> Final price, areas and specifications as per the developer's agreement.</div></div></div>`;
  api.openModal(`${sheet}<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn primary" id="usPrint">⎙ Print / save as PDF</button><a class="btn wa" target="_blank" rel="noopener" href="${waHref(`Vraj Platinum ${u.id} · ${lakhTxt(p)} · see it in 3D: ${link}`)}">Send on WhatsApp</a></div>`);
  $('#usPrint')!.onclick = () => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const d = f.contentDocument!;
    d.open(); d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${u.id} · Vraj Platinum</title><style>${SHEET_CSS}</style></head><body>${sheet}</body></html>`); d.close();
    setTimeout(() => { try { f.contentWindow?.print(); } catch { /* printing blocked here */ } setTimeout(() => f.remove(), 3000); }, 500);
  };
}
const SHEET_CSS = `body{font-family:Manrope,Arial,sans-serif;color:#1b1712;margin:28px} .usheet { background: #fff; color: #1b1712; border-radius: 14px; padding: 22px; font-family: Manrope, Arial, sans-serif; } .usheet h1 { font-family: Georgia, serif; font-size: 40px; margin: 0; color: #1b1712; } .usheet small { letter-spacing: .14em; color: #8a7d70; font-weight: 700; font-size: 11px; } .us-top { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #b97a49; padding-bottom: 12px; } .us-top img { height: 48px; } .us-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 22px; margin-top: 18px; } .us-plan { width: 100%; border: 1px solid #e7e0d6; border-radius: 10px; } .usheet table { width: 100%; border-collapse: collapse; font-size: 13px; } .usheet td { padding: 7px 4px; border-bottom: 1px solid #eee; } .usheet td:first-child { color: #6f665c; } .us-big { font-size: 28px; font-weight: 800; } .us-mut { color: #6f665c; margin-bottom: 10px; font-size: 13px; } .us-foot { margin-top: 18px; display: flex; gap: 16px; align-items: center; font-size: 12px; color: #6f665c; border-top: 1px solid #eee; padding-top: 12px; line-height: 1.5; } .us-foot img { width: 110px; } .us-demo { color: #8a5a2e; } `;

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
function closeConsole() { consoleCtl?.destroy(); consoleCtl = null; $('#consoleWrap')?.remove(); }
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
  if (!bar) { bar = document.createElement('div'); bar.id = 'salesbar'; bar.className = 'salesbar panel'; document.body.appendChild(bar); }
  const role = getRole();
  const myHolds = Object.values(sales.state.holds).filter((h) => h.broker === meBroker() && h.until > Date.now()).length;
  const b = sales.broker(meBroker());
  const roles: [Role, string][] = [['buyer', tr('Buyer', 'ખરીદનાર', 'खरीदार')], ['broker', tr('Broker', 'બ્રોકર', 'ब्रोकर')], ['builder', tr('Builder', 'બિલ્ડર', 'बिल्डर')]];
  let acts = '';
  if (role === 'buyer') acts = viaBroker ? `<span class="sb-adv">${tr('Advisor', 'એડવાઇઝર', 'एडवाइज़र')}: <b>${bname(viaBroker)}</b></span>` : `<button class="sb-b" id="sbVisit">📅 ${tr('Book visit', 'વિઝિટ બુક', 'विज़िट बुक')}</button>`;
  if (role === 'broker') acts = `<button class="sb-b" id="sbMe">👤 ${b?.name.split(' ')[0]}${myHolds ? ` <em>${myHolds}</em>` : ''}</button><a class="sb-b" id="sbInv" href="${waHref(inventoryText(meBroker()))}" target="_blank" rel="noopener">📤 ${tr('Share stock', 'સ્ટોક શેર', 'स्टॉक शेयर')}</a>`;
  if (role === 'builder') acts = `<button class="sb-b" id="sbCon">📊 ${tr('Console', 'કન્સોલ', 'कंसोल')}</button><button class="sb-b ${heatOn ? 'on' : ''}" id="sbHeat">🔥 ${tr('Heatmap', 'હીટમેપ', 'हीटमैप')}</button><button class="sb-b ${simOn ? 'on' : ''}" id="sbSim" title="Simulate other brokers working">⚡ ${tr('Live', 'લાઇવ', 'लाइव')}</button>`;
  bar.innerHTML = `<span class="sb-demo" title="Sample data for demonstration">DEMO</span>
    ${EMBED ? '' : `<div class="sb-seg">${roles.map(([r, l]) => `<button data-role="${r}" class="${r === role ? 'on' : ''}">${l}</button>`).join('')}</div>`}
    <div class="sb-acts">${acts}</div>
    ${EMBED ? '' : `<button class="sb-b ghost" id="sbTour" title="Guided demo">▶ ${tr('Demo tour', 'ડેમો ટૂર', 'डेमो टूर')}</button><a class="sb-b ghost hide-m${role === 'builder' ? ' hidden' : ''}" href="./demo.html" target="_blank" rel="noopener" title="Broker phone + builder console side by side">${tr('2 phones', '2 ફોન', '2 फ़ोन')} ↗</a>`}`;
  bar.querySelectorAll<HTMLElement>('[data-role]').forEach((x) => (x.onclick = () => setRole(x.dataset.role as Role)));
  const on = (id: string, f: () => void) => { const e = document.getElementById(id); if (e) e.onclick = f; };
  on('sbVisit', () => openVisit(api.S.unit ?? undefined));
  on('sbMe', openBrokerSheet);
  document.getElementById('sbInv')?.addEventListener('click', () => logShare());
  on('sbCon', () => openConsole());
  on('sbHeat', () => setHeat(!heatOn));
  on('sbSim', () => { simOn = !simOn; if (simOn) startSimulator(5000); else stopSimulator(); renderBar(); api.toast(simOn ? tr('Other brokers are now active (simulated)', 'બીજા બ્રોકર હવે સક્રિય (સિમ્યુલેશન)', 'दूसरे ब्रोकर अब सक्रिय (सिमुलेशन)') : 'Off'); });
  on('sbTour', () => startTour());
  document.body.dataset.role = role;
}

// ------------------------------------------------------------------ guided demo for builder meetings
let step = -1;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function freeOn(tw: string, f: number) { return unitsOf(tw, f).find((u) => u.status === 'available' && !sales.activeHold(u.id)) ?? UNITS.find((u) => u.status === 'available' && u.floor >= 8)!; }
const STEPS: { t: () => string; d: () => string; run: () => void | Promise<void> }[] = [
  { t: () => tr('PinYourSite Sales OS', 'PinYourSite સેલ્સ OS', 'PinYourSite सेल्स OS'), d: () => tr('One live link for buyers, brokers and the builder, shown on Vraj Platinum with sample data. Tap Next.', 'ખરીદનાર, બ્રોકર અને બિલ્ડર માટે એક જ લાઇવ લિંક. Vraj Platinum પર નમૂના ડેટા સાથે. Next દબાવો.', 'खरीदार, ब्रोकर और बिल्डर के लिए एक ही लाइव लिंक। Vraj Platinum पर नमूना डेटा के साथ। Next दबाइए।'),
    run: () => { closeConsole(); setHeat(false); AI.toggle(false); setRole('buyer'); api.closeModal(); api.goCampus(); } },
  { t: () => tr('Every broker gets a personal link', 'દરેક બ્રોકરને પોતાની લિંક', 'हर ब्रोकर को अपनी लिंक'), d: () => tr('Ramesh shares his link and QR. Every view, WhatsApp tap and visit from it is stamped with his name and the time.', 'રમેશ પોતાની લિંક અને QR શેર કરે છે. દરેક વ્યૂ, WhatsApp અને વિઝિટ પર તેમનું નામ અને સમય લાગે છે.', 'रमेश अपनी लिंक और QR शेयर करते हैं। हर व्यू, WhatsApp और विज़िट पर उनका नाम और समय लगता है।'),
    run: () => { setRole('broker'); openBrokerSheet(); } },
  { t: () => tr('Live inventory, no more PDF lists', 'લાઇવ ઇન્વેન્ટરી, PDF લિસ્ટ નહીં', 'लाइव इन्वेंटरी, PDF लिस्ट नहीं'), d: () => tr('Green is free, orange is on hold, red is booked. Each floor shows how many are free and the starting price. Every broker sees the same live colours.', 'લીલો = ખાલી, નારંગી = હોલ્ડ, લાલ = બુક. દરેક માળ પર કેટલા ખાલી અને શરૂઆતની કિંમત.', 'हरा = खाली, नारंगी = होल्ड, लाल = बुक। हर मंज़िल पर कितने खाली और शुरुआती कीमत।'),
    run: () => { api.closeModal(); api.selectTower('D', 9); } },
  { t: () => tr('Hold a flat for a client', 'ગ્રાહક માટે ફ્લેટ હોલ્ડ', 'ग्राहक के लिए फ्लैट होल्ड'), d: () => tr(`Ramesh taps Hold. The flat turns orange on every phone with a ${HOLD_MIN}-minute timer and frees itself. His client is locked to him for ${LOCK_DAYS} days.`, `રમેશ હોલ્ડ દબાવે છે. ફ્લેટ ${HOLD_MIN} મિનિટ માટે દરેક ફોન પર નારંગી થાય છે. ગ્રાહક ${LOCK_DAYS} દિવસ તેમના નામે.`, `रमेश होल्ड दबाते हैं। फ्लैट ${HOLD_MIN} मिनट के लिए हर फ़ोन पर नारंगी हो जाता है। ग्राहक ${LOCK_DAYS} दिन उनके नाम।`),
    run: async () => { const u = freeOn('D', 9); api.selectUnit(u.id); await wait(1300); if (step === 3) openHold(u.id, { name: 'Hiren Kakadiya', phone: '+91 98250 12345', auto: true }); } },
  { t: () => tr('The builder sees it the same second', 'બિલ્ડર તે જ સેકન્ડે જુએ છે', 'बिल्डर उसी सेकंड देखता है'), d: () => tr('The console shows the hold, the broker, the client and the live timer, plus every buyer view and WhatsApp tap.', 'કન્સોલમાં હોલ્ડ, બ્રોકર, ગ્રાહક અને લાઇવ ટાઇમર દેખાય છે.', 'कंसोल में होल्ड, ब्रोकर, ग्राहक और लाइव टाइमर दिखता है।'),
    run: () => { api.closeModal(); setRole('builder'); openConsole('activity'); } },
  { t: () => tr('Proof of who brought the client', 'ગ્રાહક કોણ લાવ્યું તેનો પુરાવો', 'ग्राहक कौन लाया इसका सबूत'), d: () => tr('Each client is registered to one broker with a time stamp and a lock period. Commission disputes end here.', 'દરેક ગ્રાહક એક બ્રોકરના નામે સમય સાથે નોંધાય છે. કમિશનના ઝઘડા અહીં પૂરા.', 'हर ग्राहक एक ब्रोकर के नाम समय के साथ दर्ज होता है। कमीशन के झगड़े यहीं खत्म।'),
    run: () => { if (consoleCtl) consoleCtl.show('leads'); else openConsole('leads'); } },
  { t: () => tr('AI salesperson in Gujarati', 'ગુજરાતીમાં AI સેલ્સપર્સન', 'गुजराती में AI सेल्सपर्सन'), d: () => tr('A buyer asks at 11 pm in Gujarati. It answers only from project data, shows the flat in 3D and books the visit.', 'ખરીદનાર રાત્રે 11 વાગ્યે ગુજરાતીમાં પૂછે છે. જવાબ ફક્ત પ્રોજેક્ટ ડેટામાંથી, ફ્લેટ 3Dમાં અને વિઝિટ બુક.', 'खरीदार रात 11 बजे गुजराती में पूछता है। जवाब सिर्फ़ प्रोजेक्ट डेटा से, फ्लैट 3D में और विज़िट बुक।'),
    run: async () => { closeConsole(); setRole('buyer'); AI.toggle(true); await wait(500); AI.ask('ગાર્ડન ફેસિંગ, 9 માળ ઉપર, 36 લાખ સુધી'); } },
  { t: () => tr('Demand heatmap', 'ડિમાન્ડ હીટમેપ', 'डिमांड हीटमैप'), d: () => tr('See which flats buyers look at most. Raise prices on hot flats, push offers on cold ones. No builder in Surat has this data today.', 'ખરીદનાર કયા ફ્લેટ વધુ જુએ છે તે જુઓ. હોટ ફ્લેટની કિંમત વધારો, ઠંડા પર ઓફર.', 'खरीदार कौन से फ्लैट ज़्यादा देखते हैं, देखिए। हॉट फ्लैट की कीमत बढ़ाइए, ठंडे पर ऑफ़र।'),
    run: () => { AI.toggle(false); setRole('builder'); setHeat(true); api.goCampus(); } },
  { t: () => tr('That is the system', 'આ છે સિસ્ટમ', 'यही है सिस्टम'), d: () => tr('Next: open the two-phone demo. Hold a flat on the broker phone and watch the builder console change live.', 'હવે બે-ફોન ડેમો ખોલો: બ્રોકર ફોન પર હોલ્ડ કરો અને બિલ્ડર કન્સોલ લાઇવ બદલાય તે જુઓ.', 'अब दो-फ़ोन डेमो खोलिए: ब्रोकर फ़ोन पर होल्ड कीजिए और बिल्डर कंसोल लाइव बदलते देखिए।'),
    run: () => { setHeat(false); setRole('buyer'); } },
];
function startTour() { step = -1; nextStep(1); }
function nextStep(d: number) {
  step = Math.max(0, Math.min(STEPS.length - 1, step + d));
  let c = $('#tourCard');
  if (!c) { c = document.createElement('div'); c.id = 'tourCard'; c.className = 'tour-card panel'; document.body.appendChild(c); }
  const s = STEPS[step];
  const last = step === STEPS.length - 1;
  c.innerHTML = `<div class="tc-n">${step + 1} / ${STEPS.length}</div><b>${s.t()}</b><p>${s.d()}</p>
    <div class="tc-b"><button class="btn sm ghost" id="tcX">${tr('Exit', 'બહાર', 'बाहर')}</button>${step ? `<button class="btn sm" id="tcB">‹ ${tr('Back', 'પાછળ', 'पीछे')}</button>` : ''}
    ${last ? `<a class="btn sm primary" href="./demo.html" target="_blank" rel="noopener">${tr('Open two-phone demo', 'બે-ફોન ડેમો ખોલો', 'दो-फ़ोन डेमो खोलें')} ↗</a>` : `<button class="btn sm primary" id="tcN">${tr('Next', 'આગળ', 'आगे')} ›</button>`}</div>
    <div class="tc-p"><i style="width:${((step + 1) / STEPS.length) * 100}%"></i></div>`;
  c.classList.remove('hidden');
  $('#tcX')!.onclick = () => { c!.classList.add('hidden'); step = -1; };
  const b = $('#tcB'); if (b) b.onclick = () => nextStep(-1);
  const n = $('#tcN'); if (n) n.onclick = () => nextStep(1);
  void s.run();
}

// ------------------------------------------------------------------ boot
export function initSales(a: SalesApi) {
  api = a;
  AI.mountAssistant({ show: (id) => api.selectUnit(id), toast: (m) => api.toast(m) });
  renderBar();
  renderTray();
  onRole(() => { renderBar(); api.rerender(); if (getRole() !== 'builder' && heatOn) setHeat(false); });
  const statusy = /hold|release|status|extend|expire|reset|price|visit|register|stage|checkin|checkout/;
  let pend = 0;
  sales.on((why) => {
    if (why === 'tick') { document.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => (el.textContent = fmtLeft(+el.dataset.until! - Date.now()))); return; }
    if (why.startsWith('remote:hold') && getRole() !== 'builder') {
      const h = Object.values(sales.state.holds).sort((x, y) => y.at - x.at)[0];
      if (h && Date.now() - h.at < 5000) api.toast(`🔒 ${h.unit} ${tr('just went on hold', 'હમણાં હોલ્ડ થયો', 'अभी होल्ड हुआ')}`);
    }
    if (why.startsWith('remote:status') && getRole() !== 'builder') api.toast(tr('Inventory updated by the builder', 'બિલ્ડરે ઇન્વેન્ટરી અપડેટ કરી', 'बिल्डर ने इन्वेंटरी अपडेट की'));
    if (!statusy.test(why)) return;
    cancelAnimationFrame(pend);
    pend = requestAnimationFrame(() => { api.rerender(); renderBar(); if (heatOn) setHeat(true); });
  });
  if (EMBED) { document.body.classList.add('embed'); try { localStorage.setItem('vp-guided', '1'); } catch { /* private */ } }
  // deep links for pitches: #/console, ?tour=1, ?heat=1
  const qs = new URLSearchParams(location.search);
  if (location.hash.startsWith('#/console')) { setRole('builder'); openConsole(); }
  if (qs.has('tour')) setTimeout(startTour, 4500);
  (window as unknown as { pys: unknown }).pys = { sales, setRole, openConsole, setHeat, startTour, AI };
}
