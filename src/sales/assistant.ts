// "Ask Vraj AI": a sales assistant that answers in English, Gujarati or Hindi from the project's own data.
// DEMO: a rule-based understanding layer runs in the browser (no API key, instant). In production the same
// panel calls an LLM with two tools, search_units(filters) and book_visit(unit, slot), so it can never invent
// a price or a flat: every answer is still read from the inventory below.
import { UNITS, UNIT_BY_ID, type Unit } from '../data/units';
import { PROJECT } from '../data/project';
import { L, TAG3, DIR3, NEARBY3, AMENITIES3 } from '../data/i18nContent';
import { getLang, sqft, typ, locale } from '../ui/i18n';
import { icon } from '../ui/icons';
import { sales, getRole, meBroker, viaBroker } from './store';
import { emiFor, inr, lakhTxt } from './pricing';
import { slotChoices } from './slots';

type Lang = 'en' | 'gu' | 'hi';
interface Q { maxL?: number; minL?: number; floor?: number; minF?: number; maxF?: number; dir?: Unit['facing']; tag?: string; tower?: string; type?: Unit['type'] }
interface Hooks { show: (id: string) => void; toast: (m: string) => void }

const DIG: Record<string, string> = {};
'૦૧૨૩૪૫૬૭૮૯'.split('').forEach((c, i) => (DIG[c] = String(i)));
'०१२३४५६७८९'.split('').forEach((c, i) => (DIG[c] = String(i)));
const norm = (s: string) => s.replace(/[૦-૯०-९]/g, (c) => DIG[c]).toLowerCase();
const langOf = (s: string): Lang => (/[઀-૿]/.test(s) ? 'gu' : /[ऀ-ॿ]/.test(s) ? 'hi' : (getLang() as Lang));
const tr = (l: Lang, en: string, gu: string, hi: string) => (l === 'gu' ? gu : l === 'hi' ? hi : en);

export function parse(raw: string): Q {
  const s = norm(raw);
  const q: Q = {};
  const money = s.match(/(\d+(?:\.\d+)?)\s*(?:l\b|lac|lakh|lakhs|લાખ|लाख)/);
  if (money) {
    const v = +money[1];
    if (/(above|over|more than|thi vadhu|થી વધુ|से ज़्यादा|से ज्यादा|upar|ઉપર|ऊपर)\s*$/.test(s.slice(0, money.index).trim()) || /^\s*(?:thi vadhu|થી વધુ|से ज़्यादा|से ज्यादा|\+)/.test(s.slice(money.index! + money[0].length))) q.minL = v;
    else q.maxL = v;
  }
  const fl = s.match(/(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:floor|માળ|मंज़िल|मंजिल|माला|mal)/) || s.match(/(?:floor|માળ|मंज़िल|मंजिल)\s*(\d{1,2})/);
  if (fl) {
    const f = +fl[1];
    const after = s.slice(fl.index! + fl[0].length);
    if (/^\s*(?:\+|or above|and above|above|upar|thi upar|થી ઉપર|ઉપર|के ऊपर|से ऊपर|ऊपर|ya upar)/.test(after) || /(above|upar|ઉપર|ऊपर)\s*$/.test(s.slice(0, fl.index))) q.minF = f;
    else if (/^\s*(?:or below|below|niche|નીચે|से नीचे|नीचे)/.test(after)) q.maxF = f;
    else q.floor = f;
  }
  if (!fl) {
    if (/(high|upper|top) floor|uncha|ઊંચ|ઉંચ|ऊंच|ऊँच|upar ka|upar wala/.test(s)) q.minF = 10;
    else if (/low floor|lower floor|niche|નીચ|नीचे|ground/.test(s)) q.maxF = 5;
  }
  if (/east|purv|પૂર્વ|पूर्व/.test(s)) q.dir = 'E';
  else if (/west|paschim|પશ્ચિમ|पश्चिम/.test(s)) q.dir = 'W';
  else if (/north|uttar|ઉત્તર|उत्तर/.test(s)) q.dir = 'N';
  else if (/south|dakshin|દક્ષિણ|दक्षिण/.test(s)) q.dir = 'S';
  if (/garden|gardan|ગાર્ડન|गार्डन|bagicha|બગીચ|बगीच/.test(s)) q.tag = 'Garden';
  else if (/road|રોડ|रोड|sadak|સડક|सड़क/.test(s)) q.tag = 'Road facing';
  else if (/open side|khullu|ખુલ્લ|खुल/.test(s)) q.tag = 'Open side facing';
  const tw = s.match(/(?:tower|ટાવર|टावर)\s*-?\s*([a-f])\b/) || s.match(/\b([a-f])\s*(?:tower|ટાવર|टावर)/);
  if (tw) q.tower = tw[1].toUpperCase();
  const ty = s.match(/type\s*-?\s*([abc])\b/);
  if (ty) q.type = ty[1].toUpperCase() as Unit['type'];
  return q;
}

function matches(u: Unit, q: Q, relax = 0) {
  const p = sales.price(u.id);
  if (u.status !== 'available') return false;
  if (q.maxL && p > q.maxL + (relax >= 3 ? 1.5 : 0)) return false;
  if (q.minL && p < q.minL) return false;
  if (relax < 2) {
    if (q.floor && u.floor !== q.floor) return false;
    if (q.minF && u.floor < q.minF) return false;
    if (q.maxF && u.floor > q.maxF) return false;
  }
  if (relax < 1) {
    if (q.dir && u.facing !== q.dir) return false;
    if (q.tag && !u.tag.startsWith(q.tag)) return false;
  }
  if (q.tower && u.tower !== q.tower && relax < 3) return false;
  if (q.type && u.type !== q.type && relax < 3) return false;
  return true;
}
export function search(q: Q) {
  for (let relax = 0; relax <= 3; relax++) {
    const list = UNITS.filter((u) => matches(u, q, relax));
    if (list.length) {
      const hasF = q.floor || q.minF || q.maxF;
      list.sort((a, b) => (q.maxL ? sales.price(b.id) - sales.price(a.id) : 0) || (hasF ? 0 : b.floor - a.floor) || sales.price(a.id) - sales.price(b.id));
      return { list, relax };
    }
  }
  return { list: [] as Unit[], relax: 9 };
}

const qEmpty = (q: Q) => !Object.keys(q).length;

// ------------------------------------------------------------------ chat UI
let root: HTMLElement | null = null;
let hooks: Hooks;
let pendingVisit: { unit?: string; slot?: number } | null = null;

export function mountAssistant(h: Hooks) {
  hooks = h;
  const fab = document.createElement('button');
  fab.id = 'aiFab';
  fab.className = 'ai-fab';
  fab.onclick = () => toggle();
  document.body.appendChild(fab);
  root = document.createElement('section');
  root.id = 'ai';
  root.className = 'ai panel hidden';
  document.body.appendChild(root);
  relabel();
}

/** (re)build the panel in the current language */
export function relabel() {
  if (!root) return;
  const l = getLang() as Lang;
  const fab = document.getElementById('aiFab')!;
  fab.innerHTML = `${icon('spark')}<span class="lbl">${tr(l, 'Ask AI', 'AIને પૂછો', 'AI से पूछें')}</span>`;
  root.innerHTML = `
    <header><div><b>${tr(l, 'Ask about a flat', 'ફ્લેટ વિશે પૂછો', 'फ्लैट के बारे में पूछें')}</b><small>${tr(l, 'In Gujarati, Hindi or English', 'ગુજરાતી, હિન્દી કે અંગ્રેજીમાં', 'गुजराती, हिन्दी या अंग्रेज़ी में')}</small></div><button class="x" aria-label="${tr(l, 'Close', 'બંધ', 'बंद')}">${icon('x')}</button></header>
    <div class="ai-log" id="aiLog" aria-live="polite"></div>
    <div class="ai-sug" id="aiSug"></div>
    <form class="ai-in" id="aiForm"><button type="button" class="mic" id="aiMic" aria-label="${tr(l, 'Speak', 'બોલો', 'बोलें')}">${icon('mic')}</button><input id="aiQ" autocomplete="off" aria-label="${tr(l, 'Your question', 'તમારો પ્રશ્ન', 'आपका सवाल')}" placeholder="${tr(l, 'Garden facing, under 36 lakh', 'ગાર્ડન ફેસિંગ, 36 લાખ સુધી', 'गार्डन फेसिंग, 36 लाख तक')}"><button class="btn primary" type="submit" aria-label="${tr(l, 'Send', 'મોકલો', 'भेजें')}">${icon('send')}</button></form>
    <small class="ai-note">${tr(l, 'Demo. Answers come only from this project’s data; prices are samples.', 'ડેમો. જવાબ ફક્ત આ પ્રોજેક્ટના ડેટામાંથી; કિંમત નમૂના માટે છે.', 'डेमो। जवाब सिर्फ़ इस प्रोजेक्ट के डेटा से; कीमत नमूने के लिए है।')}</small>`;
  root.querySelector<HTMLElement>('.x')!.onclick = () => toggle(false);
  root.querySelector<HTMLFormElement>('#aiForm')!.onsubmit = (e) => { e.preventDefault(); const i = root!.querySelector<HTMLInputElement>('#aiQ')!; if (i.value.trim()) { ask(i.value.trim()); i.value = ''; } };
  setupMic();
  greet();
}

export function toggle(on?: boolean) {
  if (!root) return;
  const show = on ?? root.classList.contains('hidden');
  root.classList.toggle('hidden', !show);
  document.body.classList.toggle('ai-open', show);
  if (show && matchMedia('(pointer: fine)').matches && !document.body.classList.contains('presenting')) setTimeout(() => root!.querySelector<HTMLInputElement>('#aiQ')?.focus(), 50);
}

function greet() {
  const l = getLang() as Lang;
  bot(tr(l, 'Namaste! Tell me your budget, floor or facing and I will find the right flat, show it in 3D and book a site visit.',
    'નમસ્તે! તમારું બજેટ, માળ કે ફેસિંગ કહો. હું યોગ્ય ફ્લેટ શોધી, 3Dમાં બતાવી, સાઇટ વિઝિટ બુક કરીશ.',
    'नमस्ते! अपना बजट, मंज़िल या फेसिंग बताइए। मैं सही फ्लैट ढूँढकर 3D में दिखाऊँगा और साइट विज़िट बुक करूँगा।'));
  suggestions();
}
function suggestions(list?: string[]) {
  const el = root!.querySelector('#aiSug')!;
  const l = getLang() as Lang;
  const s = list ?? (l === 'gu' ? ['ગાર્ડન ફેસિંગ, 9 માળ ઉપર, 36 લાખ સુધી', 'પૂર્વ દિશા, 35 લાખ સુધી', '35 લાખનો હપ્તો કેટલો?', 'સાઇટ વિઝિટ બુક કરો', 'પ્રોજેક્ટ ક્યાં છે?']
    : l === 'hi' ? ['गार्डन फेसिंग, 9 मंज़िल के ऊपर, 36 लाख तक', 'पूर्व दिशा, 35 लाख तक', '35 लाख की किस्त कितनी?', 'साइट विज़िट बुक करें', 'प्रोजेक्ट कहाँ है?']
    : ['Garden facing, above 9th floor, under 36 lakh', 'East facing under 35 lakh', 'EMI for 35 lakh', 'Book a site visit', 'Where is the project?']);
  el.innerHTML = s.map((x) => `<button class="chip">${x}</button>`).join('');
  el.querySelectorAll<HTMLElement>('button').forEach((b) => (b.onclick = () => ask(b.textContent!)));
}
function add(cls: string, html: string) {
  const log = root!.querySelector('#aiLog')!;
  const d = document.createElement('div');
  d.className = 'msg ' + cls;
  d.innerHTML = html;
  log.appendChild(d);
  log.scrollTop = log.scrollHeight;
  return d;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
function bot(html: string) { return add('bot', html); }

function unitRow(u: Unit, l: Lang) {
  const p = sales.price(u.id);
  return `<div class="ai-unit" data-u="${u.id}">
    <div><b>${u.id}</b> <span class="muted">${tr(l, 'Floor', 'માળ', 'मंज़िल')} ${u.floor}, ${typ(u.type)}</span><br>
    <small>${L(TAG3[u.tag])}, ${sqft(u.roomArea)}</small><br>
    <small><b>${lakhTxt(p)}</b>, EMI ${inr(emiFor(p))}</small></div>
    <div class="ai-acts"><button class="btn sm" data-a="show">${tr(l, 'Show in 3D', '3Dમાં જુઓ', '3D में देखें')}</button><button class="btn sm primary" data-a="visit">${tr(l, 'Book visit', 'વિઝિટ બુક', 'विज़िट बुक')}</button></div>
  </div>`;
}
function bindUnits(el: HTMLElement) {
  el.querySelectorAll<HTMLElement>('.ai-unit').forEach((r) => {
    const id = r.dataset.u!;
    r.querySelector<HTMLElement>('[data-a=show]')!.onclick = () => { hooks.show(id); if (innerWidth < 860) toggle(false); };
    r.querySelector<HTMLElement>('[data-a=visit]')!.onclick = () => startVisit(id);
  });
}

export function ask(text: string) {
  add('me', esc(text));
  sales.log({ type: 'ai', who: 'ai', note: text.slice(0, 80), broker: viaBroker ?? undefined });
  const l = langOf(text);
  const s = norm(text);
  setTimeout(() => answer(s, text, l), 380);
}

function answer(s: string, raw: string, l: Lang) {
  const q = parse(raw);
  if (/^(hi|hello|hey|namaste|kem cho|કેમ છો|નમસ્તે|नमस्ते|jay shree krishna|જય શ્રી કૃષ્ણ)\b/.test(s) && qEmpty(q)) { greet(); return; }
  if (/visit|site|મુલાકાત|વિઝિટ|विज़िट|विजिट|देखने|jova|jovu|dekhna|book/.test(s) && !q.maxL && !q.tag && !q.dir) { startVisit(UNIT_BY_ID.has(raw.toUpperCase().match(/[A-F]-\d{3,4}/)?.[0] ?? '') ? raw.toUpperCase().match(/[A-F]-\d{3,4}/)![0] : undefined); return; }
  if (/emi|હપ્ત|किस्त|loan|લોન|लोन|installment/.test(s)) {
    const v = q.maxL ?? q.minL ?? 35;
    bot(tr(l, `For a ${lakhTxt(v)} flat with an 80% home loan at 8.5% for 20 years, the EMI is about <b>${inr(emiFor(v))}</b> a month. Down payment ≈ ${lakhTxt(v * 0.2)} plus stamp duty and registration.`,
      `${lakhTxt(v)}ના ફ્લેટ પર 80% હોમ લોન, 8.5% વ્યાજ, 20 વર્ષ માટે હપ્તો આશરે <b>${inr(emiFor(v))}</b> મહિને. ડાઉન પેમેન્ટ ≈ ${lakhTxt(v * 0.2)} + સ્ટેમ્પ ડ્યુટી અને રજીસ્ટ્રેશન.`,
      `${lakhTxt(v)} के फ्लैट पर 80% होम लोन, 8.5% ब्याज, 20 साल के लिए EMI लगभग <b>${inr(emiFor(v))}</b> महीना। डाउन पेमेंट ≈ ${lakhTxt(v * 0.2)} + स्टांप ड्यूटी और रजिस्ट्रेशन।`));
    return;
  }
  if (/where|location|address|kyan|ક્યાં|કયાં|સરનામ|कहाँ|कहां|पता|map|nearby|najik|નજીક|पास/.test(s) && qEmpty(q)) {
    bot(`${l === 'gu' ? PROJECT.addressGu : PROJECT.address}<br><small>${NEARBY3.slice(0, 4).map((n) => L(n.t)).join(' · ')}</small><br><a class="btn sm" href="${PROJECT.mapsUrl}" target="_blank" rel="noopener">${icon('pin')}${tr(l, 'Directions', 'રસ્તો', 'रास्ता')}</a>`);
    return;
  }
  if (/amenit|સુવિધ|सुविध|facility|facilities|parking|પાર્કિંગ|पार्किंग|lift|security|cctv/.test(s) && qEmpty(q)) {
    bot(AMENITIES3.map((a) => L(a.t)).join(' · '));
    return;
  }
  if (/how many|kitne|ketla|કેટલા|कितने|available\?|khali|ખાલી|खाली/.test(s) && qEmpty(q)) {
    const n = UNITS.filter((u) => u.status === 'available').length;
    bot(tr(l, `<b>${n}</b> of 336 homes are available right now (live).`, `અત્યારે 336માંથી <b>${n}</b> ફ્લેટ ઉપલબ્ધ છે (લાઇવ).`, `अभी 336 में से <b>${n}</b> फ्लैट उपलब्ध हैं (लाइव)।`));
    return;
  }
  if (qEmpty(q) && !/price|rate|kimat|કિંમત|कीमत|bhav|ભાવ|भाव|cost|flat|ફ્લેટ|फ्लैट|bhk/.test(s)) {
    bot(tr(l, 'I can help with budget, floor, facing (east / garden / road), EMI, location and site visits. Try one of these:',
      'હું બજેટ, માળ, ફેસિંગ (પૂર્વ / ગાર્ડન / રોડ), હપ્તો, લોકેશન અને સાઇટ વિઝિટમાં મદદ કરી શકું. આમાંથી એક અજમાવો:',
      'मैं बजट, मंज़िल, फेसिंग (पूर्व / गार्डन / रोड), EMI, लोकेशन और साइट विज़िट में मदद कर सकता हूँ। इनमें से एक आज़माइए:'));
    suggestions();
    return;
  }
  const { list, relax } = search(q);
  if (!list.length) { bot(tr(l, 'Nothing available matches that right now. Shall I book a call with the sales team?', 'અત્યારે આવો કોઈ ફ્લેટ ઉપલબ્ધ નથી. સેલ્સ ટીમ સાથે કૉલ બુક કરું?', 'अभी ऐसा कोई फ्लैट उपलब्ध नहीं है। सेल्स टीम से कॉल बुक करूँ?')); return; }
  const top = list.slice(0, 3);
  const lowest = Math.min(...list.map((u) => sales.price(u.id)));
  const head = relax === 0
    ? tr(l, `I found <b>${list.length}</b> available homes that match (from ${lakhTxt(lowest)}). Best ${top.length}:`, `તમારી જરૂરિયાત મુજબ <b>${list.length}</b> ફ્લેટ ઉપલબ્ધ છે (${lakhTxt(lowest)}થી). ટોચના ${top.length}:`, `आपकी ज़रूरत के हिसाब से <b>${list.length}</b> फ्लैट उपलब्ध हैं (${lakhTxt(lowest)} से)। सबसे अच्छे ${top.length}:`)
    : tr(l, 'No exact match right now. These are the closest available:', 'અત્યારે બરાબર મેળ નથી. સૌથી નજીકના ઉપલબ્ધ વિકલ્પ:', 'अभी बिल्कुल मेल नहीं मिला। सबसे नज़दीकी उपलब्ध विकल्प:');
  const el = bot(`${head}${top.map((u) => unitRow(u, l)).join('')}`);
  bindUnits(el);
  hooks.show(top[0].id);
  suggestions(l === 'gu' ? ['સૌથી સસ્તો બતાવો', '12 માળ ઉપર', 'વિઝિટ બુક કરો', 'હપ્તો કેટલો?'] : l === 'hi' ? ['सबसे सस्ता दिखाइए', '12 मंज़िल के ऊपर', 'विज़िट बुक करें', 'EMI कितनी?'] : ['Cheapest one', 'Above 12th floor', 'Book a site visit', 'EMI for 34 lakh']);
}

// ------------------------------------------------------------------ site visit booking inside the chat
function startVisit(unit?: string) {
  const l = getLang() as Lang;
  pendingVisit = { unit };
  const el = bot(`${tr(l, 'When would you like to visit the site', 'ક્યારે સાઇટ જોવા આવશો', 'साइट देखने कब आएँगे')}${unit ? ` (${unit})` : ''}?
    <div class="slots">${slotChoices().map((c) => `<button class="chip" data-t="${c.t}">${c.label}</button>`).join('')}</div>`);
  el.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => (b.onclick = () => {
    el.querySelectorAll('.chip').forEach((x) => x.classList.remove('on')); b.classList.add('on');
    pendingVisit!.slot = +b.dataset.t!;
    askContact();
  }));
}
function askContact() {
  const l = getLang() as Lang;
  const el = bot(`${tr(l, 'Your name and mobile number:', 'તમારું નામ અને મોબાઇલ નંબર:', 'आपका नाम और मोबाइल नंबर:')}
    <form class="ai-contact"><input name="n" placeholder="${tr(l, 'Name', 'નામ', 'नाम')}" required><input name="p" inputmode="tel" placeholder="98XXXXXXXX" required pattern="[0-9+ ]{10,15}"><button class="btn primary sm">${tr(l, 'Confirm', 'કન્ફર્મ', 'कन्फ़र्म')}</button></form>`);
  el.querySelector<HTMLFormElement>('form')!.onsubmit = (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const n = (f.elements.namedItem('n') as HTMLInputElement).value.trim(), p = (f.elements.namedItem('p') as HTMLInputElement).value.trim();
    const broker = getRole() === 'broker' ? meBroker() : viaBroker ?? undefined;
    const r = sales.bookVisit(n, p, pendingVisit?.unit, pendingVisit?.slot ?? Date.now() + 86400000, broker);
    f.querySelector('button')!.setAttribute('disabled', '');
    const when = new Date(r.visit.slot).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const msg = `${tr(l, 'Site visit booked: Vraj Platinum', 'સાઇટ વિઝિટ બુક: વ્રજ પ્લેટિનમ', 'साइट विज़िट बुक: व्रज प्लैटिनम')}${r.visit.unit ? ' ' + r.visit.unit : ''}, ${when}, ${n}. Ref ${r.visit.id}${broker ? ' · CP-' + broker.toUpperCase() : ''}`;
    bot(`${tr(l, 'Booked', 'બુક થઈ ગયું', 'बुक हो गया')}: <b>${when}</b>${r.visit.unit ? ` · ${r.visit.unit}` : ''}<br><small>${tr(l, 'The sales team can see it in the builder console.', 'સેલ્સ ટીમ બિલ્ડર કન્સોલમાં જોઈ શકે છે.', 'सेल्स टीम इसे बिल्डर कंसोल में देख सकती है।')}</small><br>
      <a class="btn sm wa" target="_blank" rel="noopener" href="https://wa.me/${PROJECT.phone.replace('+', '')}?text=${encodeURIComponent(msg)}">${icon('wa')}WhatsApp</a>`);
    hooks.toast(`${tr(l, 'Site visit booked', 'સાઇટ વિઝિટ બુક થઈ', 'साइट विज़िट बुक हुई')}, ${r.visit.id}`);
    pendingVisit = null;
  };
}

// ------------------------------------------------------------------ voice input (Web Speech API, where the browser has it)
function setupMic() {
  const SR = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }).SpeechRecognition
    || (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition;
  const mic = root!.querySelector<HTMLButtonElement>('#aiMic')!;
  if (!SR) { mic.style.display = 'none'; return; }
  mic.onclick = () => {
    const r = new SR();
    r.lang = { en: 'en-IN', gu: 'gu-IN', hi: 'hi-IN' }[getLang() as Lang];
    r.interimResults = false;
    mic.classList.add('on');
    r.onresult = (e) => { const txt = e.results[0][0].transcript; if (txt) ask(txt); };
    r.onend = () => mic.classList.remove('on');
    r.onerror = () => mic.classList.remove('on');
    r.start();
  };
}
interface SpeechRec { lang: string; interimResults: boolean; start(): void; onresult: (e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void; onend: () => void; onerror: () => void }
