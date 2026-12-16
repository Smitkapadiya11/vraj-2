// How the assistant understands a buyer. It runs in the browser, answers at once, works without internet, and can only
// say what this project's own data says: a question the data cannot answer is passed to the sales desk, never guessed.
import { UNITS, UNIT_BY_ID, TOWERS, type Unit } from '../data/units';
import { PROJECT, PLANS } from '../data/project';
import { PLACES, type Place } from '../scene/Region';
import { L, TAG3, ADDRESS, AMENITIES3, SPECS_EXT3, SPECS_INT3, room } from '../data/i18nContent';
import { getLang, sqft, typ, tx, withLang, type Lang } from '../ui/i18n';
import { sales } from './store';
import { emiFor, inr, lakhTxt } from './pricing';

export interface Act { k: string; a?: string; ic: string; label: string; main?: boolean }
export interface Answer { html: string; units?: Unit[]; acts?: Act[]; sug?: string[]; run?: Act; visit?: { unit?: string }; say?: boolean }
export interface Q { maxL?: number; minL?: number; floor?: number; minF?: number; maxF?: number; dir?: Unit['facing']; tag?: string; tower?: string; type?: Unit['type']; sort?: 'cheap' | 'dear' | 'high' | 'low' | 'sun' }
/** what the conversation is about right now, so "the cheaper one" or "its EMI" needs no repeating */
export interface Ctx { q: Q; unit?: string; list: string[]; at: number; sun?: (u: Unit) => [number, number, number]; open?: string | null }

// ------------------------------------------------------------------ reading the message
const DIG: Record<string, string> = {};
['૦૧૨૩૪૫૬૭૮૯', '०१२३४५६७८९'].forEach((d) => d.split('').forEach((c, i) => (DIG[c] = String(i))));
const flat = (s: string) => s.normalize('NFD').replace(/[़઼̀-ͯ‌‍]/g, '').normalize('NFC').replace(/ँ/g, 'ं');
export const norm = (s: string) => flat(s).replace(/[૦-૯०-९]/g, (c) => DIG[c]).toLowerCase().replace(/[“”"'’?!।]/g, ' ').replace(/(\d),(?=\d{2,3}\b)/g, '$1').replace(/\s+/g, ' ').trim();
/** word patterns: spelled the same way the message is normalised; latin words match whole words only */
const R = (s: string) => new RegExp(flat(s).split('|').map((w) => (/^[a-z]/.test(w) ? `(?<![a-z])${w}` : `(?<![\\u0900-\\u0aff])${w}`)).map((w) => (/[a-z]$/.test(w) ? `${w}(?![a-z])` : w)).join('|'), 'i');
const has = (s: string, r: RegExp) => r.test(s);

const GU_ROMAN = R('kem cho|joie|joiye|che|chhe|chu|batavo|batavjo|ketla|ketlo|ketli|ketlu|kyan|kya che|sasto|sastu|mane|maru|tamaru|nathi|vado|vadu|male|malse|hoy|ane|najik|bhav|hapto|jova|jovu|kyare|shu|su che|aapo|apo');
const HI_ROMAN = R('kitna|kitne|kitni|chahiye|batao|dikhao|dikhaiye|hai|hain|kahan|kaha|sasta|sabse|mujhe|mera|aapka|nahi|wala|wali|kab|kya|kaun|milega|se kam|se jyada|kist|paas|dekhna|karna|do');
const EN_WORD = R('the|is|are|what|where|how|show|me|which|who|when|can|i|want|need|under|above|below|with|for|of|book|find|near|from|flats?|price|floor|cheapest|facing|distance|number|and|available|there|any|best|view|tell|open|compare|area|date|ones?|cheaper|cheap|distance');
export function langOf(raw: string): Lang {
  if (/[઀-૿]/.test(raw)) return 'gu';
  if (/[ऀ-ॿ]/.test(raw)) return 'hi';
  const s = norm(raw), n = (r: RegExp) => (s.match(new RegExp(r.source, 'gi')) ?? []).length, g = n(GU_ROMAN), h = n(HI_ROMAN), e = n(EN_WORD);
  if (g > h && g > 0) return 'gu';
  if (h > 0 && h >= e) return 'hi';
  return e > 0 ? 'en' : getLang();
}

const ORD: [RegExp, number][] = ([
  ['પહેલા|પહેલો|પ્રથમ|पहली|पहला|first|pehla|pehli', 1], ['બીજા માળ|બીજો માળ|दूसरी|दूसरा|second|bija mal', 2], ['ત્રીજા|ત્રીજો|तीसरी|third|trija', 3], ['ચોથા|ચોથો|चौथी|fourth|chotha|chauthi', 4],
  ['પાંચમા|પાંચમો|पांचवी|fifth|panchma', 5], ['છઠ્ઠા|છઠ્ઠો|छठी|sixth|chhattha', 6], ['સાતમા|સાતમો|सातवी|seventh|satma', 7], ['આઠમા|આઠમો|आठवी|eighth|aathma', 8], ['નવમા|નવમો|नौवी|ninth|navma', 9], ['દસમા|દસમો|દશમા|दसवी|tenth|dasma', 10],
  ['અગિયારમા|ग्यारहवी|eleventh|agiyarma', 11], ['બારમા|बारहवी|twelfth|barma', 12], ['તેરમા|तेरहवी|thirteenth|terma', 13], ['ચૌદમા|चौदहवी|fourteenth|chaudma', 14],
] as [string, number][]).map(([w, n]) => [R(w), n]);
const FLOOR = flat('floors?|flr|માળ|મા માળ|मंजिल|मंजील|माला|फ्लोर|ફ્લોર|maal|mal|mala|manzil|manjil');
const OVER = flat('above|over|more than|higher than|upar|uper|thi vadhu|se zyada|se jyada|se upar|થી ઉપર|ની ઉપર|ઉપર|થી વધુ|થી વધારે|से ऊपर|के ऊपर|ऊपर|से ज्यादा|से अधिक|and up|or above|or higher|\\+');
const UNDER = flat('under|below|within|less than|upto|up to|max|maximum|tak|sudhi|niche|neeche|andar|thi ochha|થી નીચે|નીચે|સુધી|અંદર|થી ઓછા|થી ઓછી|सुधी|तक|से कम|के अंदर|के नीचे|से नीचे|नीचे|अंदर|or below|or less');

export function parse(raw: string): Q {
  let s = norm(raw);
  const q: Q = {};
  // money: "36 લાખ સુધી", "35-37 lakh", "₹35,50,000", "35.5L"
  const LK = flat('l|lac|lacs|lakhs?|laakh|lk|લાખ|लाख');
  const rupee = s.match(/(?<![\d.])(\d{7})(?!\d)/); if (rupee) s = s.replace(rupee[1], `${+rupee[1] / 1e5} lakh`);
  const span = s.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${LK})?\\s*(?:-|–|to|thi|se|થી|से)\\s*(\\d+(?:\\.\\d+)?)\\s*(?:${LK})(?![a-z])`));
  const one = s.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${LK})(?![a-z])`));
  if (span && +span[1] > 14) { q.minL = Math.min(+span[1], +span[2]); q.maxL = Math.max(+span[1], +span[2]); s = s.replace(span[0], ' '); }
  else if (one) {
    const after = s.slice(one.index! + one[0].length).slice(0, 14), before = s.slice(0, one.index).trim().slice(-12), v = +one[1];
    if (new RegExp(`^\\s*(?:ની |ના |નું |થી )?(?:${OVER})`).test(after) || new RegExp(`(?:above|over|more than|minimum|min)$`).test(before)) q.minL = v; else q.maxL = v;
    s = s.replace(one[0], ' ');
  }
  // floors: a number, a range or a spoken ordinal
  const fr = s.match(new RegExp(`(\\d{1,2})\\s*(?:-|–|to|thi|se|થી|से)\\s*(\\d{1,2})\\s*(?:st|nd|rd|th|મા|મો|वीं|वी)?\\s*(?:${FLOOR})`));
  const fl = s.match(new RegExp(`(\\d{1,2})\\s*(?:st|nd|rd|th|મા|મો|માં|मी|वीं|वी)?\\s*(?:${FLOOR})`)) || s.match(new RegExp(`(?:${FLOOR})\\s*(?:no|number|નંબર|नंबर)?\\s*(\\d{1,2})(?!\\d)`));
  let n: number | undefined, at = 0, len = 0;
  if (fr) { q.minF = Math.min(+fr[1], +fr[2]); q.maxF = Math.max(+fr[1], +fr[2]); }
  else if (fl) { n = +fl[1]; at = fl.index!; len = fl[0].length; }
  else if (has(s, new RegExp(FLOOR))) for (const [r, k] of ORD) { const m = s.match(r); if (m) { n = k; at = m.index!; const f = s.match(new RegExp(FLOOR))!; len = Math.max(m[0].length, f.index! + f[0].length - at); break; } }
  if (n !== undefined) {
    const after = s.slice(at + len), before = s.slice(0, at).trim();
    if (new RegExp(`^\\s*(?:થી |ની |ના |से |के |ya |or |and )?(?:${OVER})`).test(after) || new RegExp(`(?:above|over|higher than)(?: the)?$`).test(before)) q.minF = n;
    else if (new RegExp(`^\\s*(?:થી |ની |ના |से |के |ya |or |and )?(?:${UNDER})`).test(after) || new RegExp(`(?:below|under|lower than)(?: the)?$`).test(before)) q.maxF = n;
    else q.floor = n;
  }
  if (!fr && n === undefined) {
    if (has(s, R('high floors?|higher floors?|upper floors?|uncha|unche|uparna|upar ka|upar wala|ઊંચા|ઉંચા|ઊંચે|ઉપરના|ઉપલા|ऊंचे|ऊंची|ऊपर वाला|ऊपर की'))) q.minF = 10;
    else if (has(s, R('low floors?|lower floors?|nichena|niche ka|niche wala|નીચેના|નીચલા|नीचे वाला|नीचे की|निचली'))) q.maxF = 4;
  }
  if (has(s, R('east|purv|purva|પૂર્વ|पूर्व'))) q.dir = 'E';
  else if (has(s, R('west|pashchim|paschim|પશ્ચિમ|पश्चिम'))) q.dir = 'W';
  else if (has(s, R('north|uttar|ઉત્તર|उत्तर'))) q.dir = 'N';
  else if (has(s, R('south|dakshin|દક્ષિણ|दक्षिण'))) q.dir = 'S';
  if (has(s, R('garden|gardan|ગાર્ડન|गार्डन|bagicha|બગીચ|बगीच'))) q.tag = 'Garden';
  else if (has(s, R('road facing|road side|roadside|road view|rod side|રોડ ફેસિંગ|રોડ સાઇડ|રોડ તરફ|રોડ બાજુ|रोड फेसिंग|रोड साइड|रोड की तरफ|सड़क की तरफ'))) q.tag = 'Road facing';
  else if (has(s, R('open side|khulli|khullu|ખુલ્લ|खुल'))) q.tag = 'Open side facing';
  const tw = s.match(new RegExp(`(?:tower|towar|wing|block|ટાવર|टावर|વિંગ|बिल्डिंग|બિલ્ડિંગ)\\s*-?\\s*([a-f])(?![a-z0-9])`)) || s.match(new RegExp(`(?<![a-z0-9])([a-f])\\s*-?\\s*(?:tower|towar|wing|block|ટાવર|टावर|વિંગ|બિલ્ડિંગ)`));
  if (tw) q.tower = tw[1].toUpperCase();
  const ty = s.match(new RegExp(`(?:type|${flat('ટાઇપ|ટાઈપ|टाइप')})\\s*-?\\s*([abc])(?![a-z0-9])`)); if (ty) q.type = ty[1].toUpperCase() as Unit['type'];
  if (has(s, R('cheapest|cheap|cheaper|lowest price|least|sasto|sastu|sasta|sasti|budget flat|સસ્ત|ઓછી કિંમત|ઓછા ભાવ|सस्त|कम कीमत|कम दाम'))) q.sort = 'cheap';
  else if (has(s, R('costliest|most expensive|expensive|premium|mongho|mehnga|મોંઘ|પ્રીમિયમ|महंग|प्रीमियम'))) q.sort = 'dear';
  else if (has(s, R('highest|top floor|topmost|sauthi upar|sabse upar|સૌથી ઉપર|ટોપ|છેલ્લા માળ|सबसे ऊपर|टॉप'))) q.sort = 'high';
  else if (has(s, R('lowest floor|sauthi niche|સૌથી નીચે|सबसे नीचे'))) q.sort = 'low';
  else if (has(s, R('sunny|most sun|sunlight|sauthi vadhu tadko|તડકાવાળ|સૌથી વધુ તડકો|વધુ તડકો|धूप वाला|सबसे ज्यादा धूप|ज्यादा धूप'))) q.sort = 'sun';
  return q;
}
const empty = (q: Q) => !Object.keys(q).length;

function matches(u: Unit, q: Q, relax = 0) {
  const p = sales.price(u.id);
  if (u.status !== 'available') return false;
  if (q.maxL && p > q.maxL + (relax >= 3 ? 1.5 : 0.001)) return false;
  if (q.minL && p < q.minL && relax < 3) return false;
  if (relax < 2 && ((q.floor && u.floor !== q.floor) || (q.minF && u.floor < q.minF) || (q.maxF && u.floor > q.maxF))) return false;
  if (relax < 1 && ((q.dir && u.facing !== q.dir) || (q.tag && !u.tag.startsWith(q.tag)))) return false;
  return !(relax < 3 && ((q.tower && u.tower !== q.tower) || (q.type && u.type !== q.type)));
}
export function search(q: Q, sun?: Ctx['sun']) {
  for (let relax = 0; relax <= 3; relax++) {
    const list = UNITS.filter((u) => matches(u, q, relax));
    if (!list.length) continue;
    const pr = (u: Unit) => sales.price(u.id), S = new Map<string, number>();
    if (q.sort === 'sun' && sun) list.forEach((u) => S.set(u.id, sun(u)[0]));
    const by = { cheap: (a: Unit, b: Unit) => pr(a) - pr(b), dear: (a: Unit, b: Unit) => pr(b) - pr(a), high: (a: Unit, b: Unit) => b.floor - a.floor || pr(a) - pr(b), low: (a: Unit, b: Unit) => a.floor - b.floor || pr(a) - pr(b), sun: (a: Unit, b: Unit) => (S.get(b.id) ?? 0) - (S.get(a.id) ?? 0) || pr(a) - pr(b) };
    list.sort(q.sort ? by[q.sort] : (a, b) => (q.maxL ? pr(b) - pr(a) : 0) || b.floor - a.floor || pr(a) - pr(b));
    // the first few should be a real choice, not the same flat in three towers
    const seen = new Set<string>(), first: Unit[] = [], rest: Unit[] = [];
    for (const u of list) { const k = q.sort ? u.tower + u.floor : u.tower; if (first.length < 3 && !seen.has(k)) { seen.add(k); first.push(u); } else rest.push(u); }
    return { list: q.tower ? list : [...first, ...rest], relax };
  }
  return { list: [] as Unit[], relax: 9 };
}

// ------------------------------------------------------------------ phrases reused by several answers
const btn = {
  show: (id: string, main = true): Act => ({ k: 'show', a: id, ic: 'cube', label: tx('Show in 3D', '3Dમાં જુઓ', '3D में देखें'), main }),
  view: (id: string): Act => ({ k: 'view', a: id, ic: 'eye', label: tx('Stand on its balcony', 'બાલ્કનીમાંથી જુઓ', 'बालकनी से देखें') }),
  cost: (id: string): Act => ({ k: 'cost', a: id, ic: 'calc', label: tx('Cost and EMI', 'કિંમત અને હપ્તો', 'कीमत और किस्त') }),
  visit: (id?: string): Act => ({ k: 'visit', a: id, ic: 'cal', label: tx('Book a site visit', 'સાઇટ વિઝિટ બુક કરો', 'साइट विज़िट बुक करें') }),
  call: (): Act => ({ k: 'call', ic: 'phone', label: PROJECT.phoneDisplay }),
  wa: (msg: string): Act => ({ k: 'wa', a: msg, ic: 'wa', label: tx('Ask on WhatsApp', 'WhatsApp પર પૂછો', 'WhatsApp पर पूछें') }),
  place: (id?: string): Act => ({ k: 'place', a: id, ic: 'pin', label: tx('Show the way on the map', 'નકશામાં રસ્તો બતાવો', 'नक्शे पर रास्ता दिखाएँ'), main: true }),
  amen: (id?: string): Act => ({ k: 'amen', a: id, ic: 'tree', label: tx('Show it in 3D', '3Dમાં બતાવો', '3D में दिखाएँ'), main: true }),
  sun: (): Act => ({ k: 'sun', ic: 'sun', label: tx('Open the sunlight study', 'તડકાનો અભ્યાસ ખોલો', 'धूप का अध्ययन खोलें'), main: true }),
  walk: (): Act => ({ k: 'walk', ic: 'door', label: tx('Walk through the sample flat', 'સેમ્પલ ફ્લેટમાં ચાલો', 'सैंपल फ्लैट में चलें'), main: true }),
  plan: (id: string): Act => ({ k: 'plan', a: id, ic: 'doc', label: tx('Floor plan', 'ફ્લોર પ્લાન', 'फ्लोर प्लान') }),
};
const bf = (s: string) => `<b>${s}</b>`;
const hrs = (h: number) => { const a = Math.floor(h), m = Math.round((h - a) * 60); return h < 0.25 ? tx('no direct sun', 'સીધો તડકો નહીં', 'सीधी धूप नहीं') : [a ? `${a} ${tx(a > 1 ? 'hours' : 'hour', 'કલાક', 'घंटे')}` : '', m ? `${m} ${tx('min', 'મિનિટ', 'मिनट')}` : ''].filter(Boolean).join(' '); };
const kmT = (k: number) => (k < 1 ? `${Math.round(k * 10) * 100} ${tx('m', 'મીટર', 'मीटर')}` : `${k} ${tx('km', 'કિમી', 'किमी')}`);
const li = () => ({ en: 0, gu: 1, hi: 2 })[getLang()] as 0 | 1 | 2;
const placeLine = (p: Place) => `${bf(p.n[li()])}: ${kmT(p.km)}, ${tx(`about ${p.min} min by car`, `ગાડીમાં આશરે ${p.min} મિનિટ`, `गाड़ी से लगभग ${p.min} मिनट`)}${p.note === 'uc' ? ` <small>(${tx('being built, target 2027', 'કામ ચાલુ, લક્ષ્ય 2027', 'निर्माणाधीन, लक्ष्य 2027')})</small>` : ''}`;
const statusT = (u: Unit) => ({ available: tx('available', 'ઉપલબ્ધ', 'उपलब्ध'), hold: tx('on hold', 'હોલ્ડ પર', 'होल्ड पर'), sold: tx('booked', 'બુક થયેલ', 'बुक') })[u.status];
const filterT = (q: Q) => [
  q.tower && `${tx('Tower', 'ટાવર', 'टावर')} ${q.tower}`, q.type && typ(q.type),
  q.floor && `${tx('floor', 'માળ', 'मंज़िल')} ${q.floor}`, q.minF && q.maxF ? `${tx('floors', 'માળ', 'मंज़िल')} ${q.minF}–${q.maxF}` : q.minF ? `${tx('floor', 'માળ', 'मंज़िल')} ${q.minF}+` : q.maxF && tx(`up to floor ${q.maxF}`, `માળ ${q.maxF} સુધી`, `मंज़िल ${q.maxF} तक`),
  q.dir && ({ E: tx('east facing', 'પૂર્વ દિશા', 'पूर्व दिशा'), W: tx('west facing', 'પશ્ચિમ દિશા', 'पश्चिम दिशा'), N: tx('north facing', 'ઉત્તર દિશા', 'उत्तर दिशा'), S: tx('south facing', 'દક્ષિણ દિશા', 'दक्षिण दिशा') })[q.dir],
  q.tag && L(TAG3[q.tag === 'Garden' ? 'Garden facing' : q.tag]),
  q.minL && q.maxL ? `₹${q.minL}–${lakhTxt(q.maxL).slice(1)}` : q.maxL ? tx(`up to ${lakhTxt(q.maxL)}`, `${lakhTxt(q.maxL)} સુધી`, `${lakhTxt(q.maxL)} तक`) : q.minL && tx(`above ${lakhTxt(q.minL)}`, `${lakhTxt(q.minL)}થી ઉપર`, `${lakhTxt(q.minL)} से ऊपर`),
].filter(Boolean).join(', ');
const desk = (what: string) => `${what} ${tx('The sales desk can tell you exactly.', 'સેલ્સ ડેસ્ક તમને ચોક્કસ જણાવશે.', 'सेल्स डेस्क आपको सही-सही बताएगा।')}`;
const deskActs = (msg: string): Act[] => [btn.wa(msg), btn.call()];
export const starters = () => [
  tx('Garden facing, above 9th floor, under 36 lakh', 'ગાર્ડન ફેસિંગ, 9 માળ ઉપર, 36 લાખ સુધી', 'गार्डन फेसिंग, 9 मंज़िल के ऊपर, 36 लाख तक'),
  tx('Show the cheapest flat', 'સૌથી સસ્તો ફ્લેટ બતાવો', 'सबसे सस्ता फ्लैट दिखाओ'), tx('How far is the metro?', 'મેટ્રો કેટલી દૂર છે?', 'मेट्रो कितनी दूर है?'),
  tx('Which flats get the most sun?', 'સૌથી વધુ તડકો કયા ફ્લેટમાં?', 'सबसे ज़्यादा धूप किस फ्लैट में?'), tx('EMI for 35 lakh?', '35 લાખનો હપ્તો કેટલો?', '35 लाख की किस्त कितनी?'),
  tx('Book a site visit', 'સાઇટ વિઝિટ બુક કરો', 'साइट विज़िट बुक करें'),
];
const unitLine = (u: Unit) => `${bf(u.id)}: ${tx('floor', 'માળ', 'मंज़िल')} ${u.floor}, ${typ(u.type)}, ${L(TAG3[u.tag])}, ${sqft(u.roomArea)}`;
const ids = (s: string) => [...s.matchAll(/(?<![a-z])([a-f])\s*(?:-|–|tower|ટાવર|टावर)?\s*-?\s*(\d{3,4})(?!\d)/g)].map((m) => `${m[1].toUpperCase()}-${m[2]}`);

// ------------------------------------------------------------------ the answer
export function think(raw: string, c: Ctx): Answer & { lang: Lang } {
  const lang = langOf(raw);
  return { ...withLang(lang, () => reply(norm(raw), raw, c)), lang };
}
function homes(q: Q, c: Ctx, head?: string): Answer {
  c.q = q; c.at = Date.now();
  const { list, relax } = search(q, c.sun);
  c.list = list.map((u) => u.id); c.unit = list[0]?.id;
  const f = filterT(q);
  if (!list.length) return { html: `${tx('Nothing is available for', 'આ માટે અત્યારે કંઈ ઉપલબ્ધ નથી:', 'इसके लिए अभी कुछ उपलब्ध नहीं:')} ${bf(f)}.`, acts: deskActs(raw36(f)), sug: starters() };
  const low = Math.min(...list.map((u) => sales.price(u.id))), n = list.length, top = list.slice(0, 3);
  const lead = head ?? (relax
    ? `${tx('No flat is free for', 'આ માટે કોઈ ફ્લેટ ખાલી નથી:', 'इसके लिए कोई फ्लैट खाली नहीं:')} ${bf(f)}. ${tx('The closest ones are:', 'સૌથી નજીકના આ રહ્યા:', 'सबसे नज़दीकी ये रहे:')}`
    : q.sort === 'cheap' ? tx(`The lowest price right now is ${bf(lakhTxt(low))}${f ? ` for ${f}` : ''}.`, `અત્યારે સૌથી ઓછી કિંમત ${bf(lakhTxt(low))} છે${f ? ` (${f})` : ''}.`, `अभी सबसे कम कीमत ${bf(lakhTxt(low))} है${f ? ` (${f})` : ''}।`)
    : q.sort === 'high' ? tx(`The highest free floor is ${bf(String(top[0].floor))}${f ? `, ${f}` : ''}.`, `સૌથી ઊંચો ખાલી માળ ${bf(String(top[0].floor))} છે${f ? ` (${f})` : ''}.`, `सबसे ऊँची खाली मंज़िल ${bf(String(top[0].floor))} है${f ? ` (${f})` : ''}।`)
    : q.sort === 'sun' && c.sun ? tx(`Up to ${bf(hrs(c.sun(top[0])[0]))} of direct winter sun on the balcony${f ? ` (${f})` : ''}. The sunniest:`, `શિયાળામાં બાલ્કનીમાં ${bf(hrs(c.sun(top[0])[0]))} સુધી સીધો તડકો${f ? ` (${f})` : ''}. સૌથી વધુ તડકાવાળા:`, `सर्दी में बालकनी में ${bf(hrs(c.sun(top[0])[0]))} तक सीधी धूप${f ? ` (${f})` : ''}। सबसे ज़्यादा धूप वाले:`)
    : `${tx(`${bf(String(n))} flats are free`, `${bf(String(n))} ફ્લેટ ખાલી છે`, `${bf(String(n))} फ्लैट खाली हैं`)}${f ? `: ${f}` : ''}. ${tx(`From ${lakhTxt(low)}.`, `${lakhTxt(low)}થી શરૂ.`, `${lakhTxt(low)} से शुरू।`)}`);
  return { html: lead, units: top, say: true, sug: [
    ...(n > 3 ? [tx('Show more', 'બીજા બતાવો', 'और दिखाओ')] : []), ...(q.sort !== 'cheap' ? [tx('Cheaper ones', 'આનાથી સસ્તા', 'इससे सस्ते')] : []), tx('On a higher floor', 'વધુ ઊંચા માળે', 'और ऊँची मंज़िल पर'),
    ...(!q.tag ? [tx('Only garden facing', 'ફક્ત ગાર્ડન ફેસિંગ', 'सिर्फ़ गार्डन फेसिंग')] : []), tx(`Balcony view of ${top[0].id}`, `${top[0].id}ની બાલ્કનીનો વ્યૂ`, `${top[0].id} की बालकनी का व्यू`), tx('Book a site visit', 'સાઇટ વિઝિટ બુક કરો', 'साइट विज़िट बुक करें')] };
}
const raw36 = (f: string) => tx(`I am looking for a flat: ${f}.`, `મારે આવો ફ્લેટ જોઈએ છે: ${f}.`, `मुझे ऐसा फ्लैट चाहिए: ${f}।`);

const W = {
  hi: R('hi|hello|hey|namaste|namaskar|kem cho|jay shree krishna|jsk|good morning|good evening|કેમ છો|નમસ્તે|નમસ્કાર|જય શ્રી કૃષ્ણ|नमस्ते|नमस्कार|कैसे हो'),
  thanks: R('thanks|thank you|thx|dhanyavad|aabhar|shukriya|ok|okay|ઓકે|ઓકેય|ओके|saru|badhiya|આભાર|ધન્યવાદ|સરસ|સારું|धन्यवाद|शुक्रिया|बढ़िया|अच्छा'),
  visit: R('visit|visits|book|booking|appointment|mulakat|jova aavvu|jova avvu|dekhne aana|મુલાકાત|વિઝિટ|જોવા આવ|જોવા આવવું|બુક કર|વિઝીટ|विजिट|देखने आ|बुक कर|मुलाकात'),
  emi: R('emi|emis|hapto|hapta|kist|kisht|loan|home loan|installments?|down ?payment|હપ્ત|હપ્તા|લોન|ડાઉન|किस्त|लोन|ईएमआई|ઈએમઆઈ|डाउन'),
  cost: R('stamp duty|registration|gst|total cost|all inclusive|extra charges|charges|final price|kharcho|kharcha|dastavej|સ્ટેમ્પ|રજીસ્ટ્રેશન|દસ્તાવેજ|જીએસટી|કુલ ખર્ચ|ખર્ચ|स्टाम्प|रजिस्ट्रेशन|जीएसटी|कुल खर्च|खर्च|रजिस्ट्री'),
  price: R('price|prices|rate|rates|cost|kimat|kimmat|bhav|daam|ketlana|ketla no|kitne ka|કિંમત|ભાવ|કેટલાનો|કેટલાના|कीमत|दाम|भाव|कितने का|रेट|રેટ'),
  far: R('far|distance|near|nearby|nearest|close|around|najik|nazdik|paas|dur|door|kitna dur|how long|minutes?|kilometers?|km|reach|નજીક|દૂર|આસપાસ|પાસે|કેટલા કિમી|નજીકમાં|पास|नजदीक|दूर|आसपास|कितनी दूर'),
  where: R('where|location|address|kyan|kya aavyu|kahan|kaha|directions?|map|route|ક્યાં|કયાં|સરનામ|લોકેશન|નકશ|રસ્તો|एड्रेस|कहां|पता|लोकेशन|नक्शा|रास्ता'),
  amen: R('amenity|amenities|facility|facilities|features|suvidha|સુવિધ|એમેનિટી|सुविध|एमेनिटी'),
  count: R('how many|ketla flat|ketla ghar|kitne flat|total flats|availability|khali|કેટલા ફ્લેટ|કેટલા ઘર|કેટલા ખાલી|ખાલી|कितने फ्लैट|कितने घर|कितने खाली|खाली'),
  sun: R('sun|sunlight|tadko|dhoop|dhup|surya|ventilation|hava ujas|તડક|સૂર્ય|હવા ઉજાસ|હવા-ઉજાસ|धूप|सूरज|रोशनी'),
  view: R('balcony|balcony view|view|views|balkani|બાલ્કની|વ્યૂ|બહારનું દ્રશ્ય|बालकनी|व्यू|नजारा'),
  walk: R('walk ?through|sample flat|sample house|inside|andar thi|andar se|interior|video|videos|tour|સેમ્પલ|અંદરથી|અંદર|વિડિયો|વીડિયો|सैंपल|अंदर से|वीडियो'),
  plan: R('plan|floor plan|layout|naksho|rooms?|bedrooms?|kitchen size|hall size|પ્લાન|રૂમની|બેડરૂમ|હોલ|प्लान|कमरे|बेडरूम|हॉल'),
  size: R('size|sizes|area|carpet|sq ?ft|square feet|super built ?up|saiz|સાઇઝ|સાઈઝ|કાર્પેટ|એરિયા|ચો ફૂટ|ચોરસ ફૂટ|કેટલા ફૂટ|साइज|कार्पेट|एरिया|वर्ग फुट|कितने फुट'),
  rera: R('rera|gujrera|legal|approved|approval|title clear|રેરા|મંજૂરી|ટાઇટલ|रेरा|मंजूरी|कानूनी'),
  who: R('builder|developer|who is building|who made|architect|company|contractor|બિલ્ડર|ડેવલપર|કોણ બનાવ|આર્કિટેક્ટ|કોનો પ્રોજેક્ટ|बिल्डर|डेवलपर|कौन बना|आर्किटेक्ट'),
  when: R('possession|ready|completion|handover|when ready|kabjo|kabja|kab milega|kyare malse|taiyar|કબજો|કબજા|ક્યારે મળશે|ક્યારે તૈયાર|તૈયાર|પઝેશન|कब्जा|कब मिलेगा|कब तैयार|तैयार|पजेशन'),
  deal: R('discount|offers?|negotiate|negotiable|last price|best price|ochhu|kam karo|scheme|ડિસ્કાઉન્ટ|ઓફર|ઓછું કર|છેલ્લો ભાવ|સ્કીમ|डिस्काउंट|ऑफर|कम करो|आखिरी दाम|स्कीम'),
  invest: R('invest|investment|rent|rental|resale|appreciation|return|roi|bhadu|kiraya|રોકાણ|ભાડ|રીસેલ|વળતર|निवेश|किराय|रीसेल'),
  vastu: R('vastu|vaastu|વાસ્તુ|वास्तु'),
  human: R('call|phone|contact|number|whatsapp|agent|human|talk|sales team|વાત કર|ફોન|કોલ|નંબર|સંપર્ક|વોટ્સએપ|फोन|कॉल|नंबर|संपर्क|बात कर|व्हाट्सएप'),
  bro: R('brochure|pdf|catalogue|બ્રોશર|કેટલોગ|ब्रोशर|कैटलॉग'),
  photo: R('photos?|images?|pictures?|gallery|photo batavo|ફોટ|ગેલેરી|फोटो|गैलरी|तस्वीर'),
  ar: R('ar|augmented|on my table|table par|ટેબલ પર|એઆર|टेबल पर|एआर'),
  drone: R('drone|aerial|fly|ડ્રોન|ड्रोन'),
  night: R('night|evening|raat|sanj|રાત|સાંજ|रात|शाम'), day: R('day light|daylight|morning|savar|સવાર|દિવસનો|सुबह|दिन का'),
  comp: R('compare|comparison|vs|versus|difference|better|sarkhamni|સરખામ|સરખાવ|તફાવત|तुलना|फर्क|बेहतर'),
  more: R('more|show more|next|others?|bija|bijo|aur|dusra|બીજા બતાવ|બીજા|બીજો|વધુ બતાવ|और दिखा|और|दूसरे|अगला'),
  cheaper: R('cheaper|less price|ethi sasta|એનાથી સસ્ત|આનાથી સસ્ત|હજુ સસ્ત|इससे सस्त|और सस्त'),
  higher: R('higher|higher floor|upar no|વધુ ઊંચ|હજુ ઊંચ|ઉપરનો|ઉપરના માળે|और ऊंच|इससे ऊपर'),
  lower: R('lower floor|lower|નીચેનો|નીચેના માળે|और नीचे|इससे नीचे'),
  this: R('this|this flat|it|its|same|aa flat|eno|eni|iska|iski|yeh|આ ફ્લેટ|આનો|આની|આનું|એનો|એની|એનું|તેનો|તેની|इसका|इसकी|इसके|यह फ्लैट|ये फ्लैट|इस फ्लैट'),
  flat: R('flats?|home|homes|house|ghar|makan|units?|apartments?|2 ?bhk|bhk|ફ્લેટ|ઘર|મકાન|બીએચકે|फ्लैट|घर|मकान|बीएचके'),
  floorsN: R('how many floors?|how many towers?|ketla mal|ketla tower|kitni manzil|kitne tower|કેટલા માળ|કેટલા ટાવર|कितनी मंजिल|कितने टावर|कितने माला'),
  best: R('suggest|recommend|which flat|which one|best|advice|help me choose|kayo flat|konsa|kaunsa|કયો ફ્લેટ|સારો ફ્લેટ|સૌથી સારો|સલાહ|कौन सा|कौनसा|सबसे अच्छा|सलाह|सुझाव'),
  income: R('salary|income|pagar|aavak|kamai|tankhwah|પગાર|આવક|सैलरी|तनख्वाह|आय|कमाई'),
};
const AM: [RegExp, string | null, number[]][] = [   // question word, stop of the amenity tour, rows of the brochure's list
  [R('parking|cars?|bikes?|પાર્કિંગ|ગાડી|કાર|पार्किंग|गाड़ी|कार'), 'park', [14]], [R('lifts?|elevators?|લિફ્ટ|लिफ्ट'), 'lobby', [10]], [R('security|cctv|camera|safe|guard|સિક્યુરિટી|સીસીટીવી|સલામત|सिक्योरिटी|सुरक्षा|सीसीटीवी'), 'gate', [1, 2]],
  [R('kids|children|play area|playground|balako|bachche|બાળક|રમવા|રમત|बच्च|खेल'), 'play', [5]], [R('generator|power cut|backup|light jay|જનરેટર|પાવર|લાઇટ જાય|जनरेटर|पावर|बिजली'), null, [12]], [R('solar|સોલાર|सोलर'), 'solar', [13]],
  [R('fire|આગ|ફાયર|आग|फायर'), null, [11]], [R('gazebo|senior|seating|old people|વડીલ|ગાઝેબો|સિનિયર|बुजुर्ग|गजेबो|सीनियर'), 'gazebo', [6, 7]], [R('water body|fountain|ફુવાર|વોટર બોડી|फव्वार|वॉटर बॉडी'), 'water', [3]],
  [R('reception|lobby|foyer|waiting|રિસેપ્શન|ફોયર|લોબી|रिसेप्शन|लॉबी|फोयर'), 'lobby', [8, 9]], [R('gate|entrance|ગેટ|પ્રવેશ|गेट|प्रवेश'), 'gate', [0]],
];
const NOAM: [RegExp, [string, string, string]][] = [
  [R('gym|fitness|જીમ|જિમ|जिम'), ['A gym', 'જીમ', 'जिम']], [R('swimming|pool|સ્વિમિંગ|પૂલ|स्विमिंग|पूल'), ['A swimming pool', 'સ્વિમિંગ પૂલ', 'स्विमिंग पूल']], [R('club ?house|ક્લબ|क्लब'), ['A clubhouse', 'ક્લબહાઉસ', 'क्लबहाउस']],
  [R('temple|mandir|મંદિર|मंदिर'), ['A temple inside the campus', 'કેમ્પસમાં મંદિર', 'कैंपस में मंदिर']], [R('shops?|dukan|દુકાન|दुकान'), ['Shops in the campus', 'કેમ્પસમાં દુકાનો', 'कैंपस में दुकानें']], [R('theatre|theater|થિયેટર|थिएटर'), ['A home theatre', 'હોમ થિયેટર', 'होम थिएटर']],
  [R('ev|charging|ચાર્જિંગ|चार्जिंग'), ['EV charging', 'EV ચાર્જિંગ', 'EV चार्जिंग']],
];
const PL: [RegExp, string[]][] = [
  [R('dhiraj|ધીરજ|धीरज'), ['dhiraj']], [R('savani|સવાણી|सवाणी'), ['savani']], [R('dhyey|ધ્યેય|ध्येय'), ['hospital']], [R('shyamdham|શ્યામધામ|श्यामधाम'), ['brts']], [R('thakar|thakkar|ઠાકર|ठाकर'), ['ncthakar']],
  [R('metro|મેટ્રો|मेट्रो'), ['metro']], [R('bullet|બુલેટ|बुलेट'), ['bullet']], [R('airport|flight|એરપોર્ટ|एयरपोर्ट|हवाई'), ['airport']], [R('railway|train|રેલવે|રેલ્વે|ટ્રેન|रेलवे|ट्रेन|स्टेशन'), ['rail', 'bullet', 'metro']],
  [R('brts|bus|બસ|બીઆરટીએસ|बस|बीआरटीएस'), ['brts']], [R('school|schools|college|nishal|શાળા|સ્કૂલ|સ્કુલ|કોલેજ|स्कूल|कॉलेज'), ['ncthakar']], [R('hospital|hospitals|doctor|davakhanu|હોસ્પિટલ|દવાખાન|ડોક્ટર|हॉस्पिटल|अस्पताल|डॉक्टर'), ['hospital', 'savani']],
  [R('highway|nh ?48|kamrej|હાઇવે|કામરેજ|हाईवे|हाइवे|कामरेज'), ['kamrej', 'orr']], [R('ring road|રિંગ રોડ|रिंग रोड'), ['orr']], [R('mall|shopping|supermarket|grocery|market|bazaar|d ?mart|મોલ|ખરીદી|બજાર|ડીમાર્ટ|माल|मॉल|बाजार|खरीदारी|डीमार्ट'), ['dhiraj']],
  [R('nature park|zoo|નેચર પાર્ક|ઝૂ|પ્રાણી|नेचर पार्क|चिड़ियाघर'), ['zoo']], [R('water ?park|amazia|વોટર પાર્ક|वॉटर पार्क'), ['amazia']], [R('transport|ટ્રાન્સપોર્ટ|કનેક્ટિવિટી|connectivity|ट्रांसपोर्ट|कनेक्टिविटी'), ['brts', 'metro', 'rail', 'airport']],
];
const SP: [RegExp, 'i' | 'e', number][] = [
  [R('flooring|tiles?|ટાઇલ|ફ્લોરિંગ|टाइल|फ्लोरिंग'), 'i', 0], [R('electric|electrical|wiring|switch|ઇલેક્ટ્રિક|વાયરિંગ|સ્વિચ|इलेक्ट्रिक|वायरिंग'), 'i', 1], [R('doors?|દરવાજ|दरवाज'), 'i', 2], [R('kitchen|રસોડ|કિચન|किचन|रसोई'), 'i', 3],
  [R('windows?|બારી|खिड़की|खिड़किय'), 'i', 4], [R('plumbing|pipes?|પ્લમ્બિંગ|प्लंबिंग'), 'i', 5], [R('stairs?|staircase|દાદર|सीढ़'), 'i', 6], [R('earthquake|construction|structure|quality|rcc|ભૂકંપ|બાંધકામ|કન્સ્ટ્રક્શન|ક્વોલિટી|भूकंप|निर्माण|क्वालिटी'), 'e', 0], [R('paint|colour|color|કલર|રંગ|रंग|पेंट'), 'e', 5],
];

function reply(s: string, raw: string, c: Ctx): Answer {
  const q = parse(raw), asked = ids(s), here = c.open ?? c.unit, recent = Date.now() - c.at < 10 * 60e3, short = s.split(' ').length <= 5;
  const money = s.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(k|hajar|hazar|hazaar|thousand|${flat('હજાર|हजार')})(?![a-z])`)) ?? s.match(/(?<!\d)(\d{5,6})()(?!\d)/);
  const month = money ? +money[1] * (money[2] ? 1000 : 1) : 0;
  const about = [W.sun, W.view, W.emi, W.cost, W.price, W.plan, W.size, W.visit].some((r) => has(s, r));
  const unit = asked.length ? UNIT_BY_ID.get(asked[0]) : here && about && (has(s, W.this) || (c.open && short && empty(q))) && !PL.some(([r]) => has(s, r)) ? UNIT_BY_ID.get(here) : undefined;

  if (has(s, W.hi) && empty(q) && short && !has(s, W.flat)) return { html: tx('Namaste! Ask me about a budget, a floor, the metro, sunlight or a site visit. I will show it in 3D.', 'નમસ્તે! બજેટ, માળ, મેટ્રો, તડકો કે સાઇટ વિઝિટ, જે પૂછવું હોય તે પૂછો. હું 3Dમાં બતાવીશ.', 'नमस्ते! बजट, मंज़िल, मेट्रो, धूप या साइट विज़िट, जो पूछना हो पूछिए। मैं 3D में दिखाऊँगा।'), sug: starters() };

  // two flats side by side
  if (asked.length >= 2 || (has(s, W.comp) && c.list.length >= 2 && recent && !asked.length)) {
    const us = (asked.length >= 2 ? asked : c.list).slice(0, 3).map((i) => UNIT_BY_ID.get(i)).filter((u): u is Unit => !!u);
    if (us.length >= 2) {
      const pr = us.map((u) => sales.price(u.id)), ch = us[pr.indexOf(Math.min(...pr))], hi = us.reduce((a, b) => (b.floor > a.floor ? b : a)), sn = c.sun ? us.map((u) => c.sun!(u)[0]) : null;
      const rows: [string, string[]][] = [[tx('Price', 'કિંમત', 'कीमत'), pr.map((p) => bf(lakhTxt(p)))], ['EMI', pr.map((p) => inr(emiFor(p)))], [tx('Floor', 'માળ', 'मंज़िल'), us.map((u) => String(u.floor))], [tx('Rooms', 'રૂમ એરિયા', 'कमरे'), us.map((u) => sqft(u.roomArea))], [tx('Facing', 'ફેસિંગ', 'फेसिंग'), us.map((u) => L(TAG3[u.tag]))], ...(sn ? [[tx('Winter sun', 'શિયાળુ તડકો', 'सर्दी की धूप'), sn.map(hrs)] as [string, string[]]] : []), [tx('Status', 'સ્થિતિ', 'स्थिति'), us.map(statusT)]];
      c.unit = ch.id; c.at = Date.now();
      const less = new Set(pr).size > 1, up = new Set(us.map((u) => u.floor)).size > 1;
      const verdict = less && up && ch === hi ? tx(`${bf(ch.id)} costs less and is also higher up.`, `${bf(ch.id)} સસ્તો પણ છે અને વધુ ઊંચા માળે પણ.`, `${bf(ch.id)} सस्ता भी है और ज़्यादा ऊँचाई पर भी।`)
        : [less ? tx(`${bf(ch.id)} costs less.`, `${bf(ch.id)} સસ્તો છે.`, `${bf(ch.id)} सस्ता है।`) : tx('The price is the same.', 'કિંમત સરખી છે.', 'कीमत बराबर है।'), up ? tx(`${bf(hi.id)} is higher up.`, `${bf(hi.id)} વધુ ઊંચા માળે છે.`, `${bf(hi.id)} ज़्यादा ऊँचाई पर है।`) : ''].join(' ');
      return { html: `<table class="ai-cmp"><tr><th></th>${us.map((u) => `<th>${u.id}</th>`).join('')}</tr>${rows.map(([k, v]) => `<tr><td>${k}</td>${v.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</table><p>${verdict}</p>`,
        acts: us.map((u) => ({ k: 'show', a: u.id, ic: 'cube', label: u.id })) };
    }
  }
  const odd = s.match(/(?<![a-z0-9])([g-z])\s*-\s*(\d{3,4})(?!\d)/); if (odd && !asked.length) asked.push(`${odd[1].toUpperCase()}-${odd[2]}`);
  if (asked.length && !unit) return { html: tx(`There is no flat ${bf(asked[0])}. Numbers run from 101 to 1404 in towers A to F, four flats on a floor.`, `${bf(asked[0])} નામનો ફ્લેટ નથી. ટાવર A થી F માં નંબર 101 થી 1404 છે, એક માળે ચાર ફ્લેટ.`, `${bf(asked[0])} नाम का फ्लैट नहीं है। टावर A से F में नंबर 101 से 1404 हैं, हर मंज़िल पर चार फ्लैट।`), sug: starters() };

  // booking
  if (has(s, W.visit) && !has(s, W.count)) return { html: '', visit: { unit: unit?.id ?? c.open ?? undefined } };

  // one flat
  if (unit) {
    c.unit = unit.id; c.at = Date.now();
    const p = sales.price(unit.id), free = unit.status === 'available', tail = free ? '' : `<br>${tx(`It is ${statusT(unit)} now.`, `અત્યારે ${statusT(unit)} છે.`, `अभी ${statusT(unit)} है।`)}`;
    if (has(s, W.sun) && c.sun) { const [w, m, u] = c.sun(unit); return { html: `${bf(unit.id)}: ${tx('direct sun on the best balcony', 'સૌથી સારી બાલ્કનીમાં સીધો તડકો', 'सबसे अच्छी बालकनी में सीधी धूप')}<br>${tx('Winter', 'શિયાળો', 'सर्दी')} ${bf(hrs(w))}, ${tx('March', 'માર્ચ', 'मार्च')} ${bf(hrs(m))}, ${tx('summer', 'ઉનાળો', 'गर्मी')} ${bf(hrs(u))}.${tail}`, acts: [btn.show(unit.id), btn.view(unit.id), btn.sun()] }; }
    if (has(s, W.view)) return { html: `${unitLine(unit)}. ${tx('Opening its balcony.', 'એની બાલ્કની ખોલું છું.', 'उसकी बालकनी खोल रहा हूँ।')}${tail}`, run: btn.view(unit.id), acts: [btn.view(unit.id), btn.show(unit.id, false), btn.cost(unit.id)] };
    if (has(s, W.emi) || has(s, W.cost)) return cost(unit, p);
    if (has(s, W.plan) || has(s, W.size)) return plans(unit.type, unit);
    const alt = free ? null : search({ floor: unit.floor, tag: unit.tag }, c.sun).list.slice(0, 2);
    return { html: `${unitLine(unit)}.<br>${bf(lakhTxt(p))}, EMI ${inr(emiFor(p))}. ${free ? tx('It is free.', 'ખાલી છે.', 'खाली है।') : ''}${tail}${alt?.length ? `<br>${tx('Similar flats that are free:', 'આવા જ ખાલી ફ્લેટ:', 'ऐसे ही खाली फ्लैट:')}` : ''}`, units: alt ?? undefined, run: btn.show(unit.id),
      acts: free ? [btn.show(unit.id), btn.view(unit.id), btn.cost(unit.id), btn.visit(unit.id)] : [btn.show(unit.id)], sug: [tx('How much sun does it get?', 'એની બાલ્કનીમાં તડકો કેટલો?', 'इसकी बालकनी में धूप कितनी?'), tx('Its floor plan', 'એનો ફ્લોર પ્લાન', 'इसका फ्लोर प्लान'), tx('Show similar flats', 'આવા બીજા ફ્લેટ બતાવો', 'ऐसे और फ्लैट दिखाओ')] };
  }

  // going on with the last search
  if (recent && !empty(c.q) || (recent && c.list.length)) {
    const cur = c.unit ? UNIT_BY_ID.get(c.unit) : undefined;
    if (has(s, W.cheaper) && cur) { const max = sales.price(cur.id) - 0.05, n = { ...c.q, maxL: max, minL: undefined, sort: 'dear' as const }; const r = search(n, c.sun); if (r.list.length && !r.relax) return { ...homes(n, c, tx(`${bf(String(r.list.length))} flats cost less than ${cur.id}:`, `${cur.id}થી સસ્તા ${bf(String(r.list.length))} ફ્લેટ છે:`, `${cur.id} से सस्ते ${bf(String(r.list.length))} फ्लैट हैं:`)) }; return { html: tx(`${bf(cur.id)} is already the lowest price in this choice.`, `આ પસંદગીમાં ${bf(cur.id)} જ સૌથી સસ્તો છે.`, `इस चुनाव में ${bf(cur.id)} ही सबसे सस्ता है।`), sug: [tx('Show the cheapest flat', 'સૌથી સસ્તો ફ્લેટ બતાવો', 'सबसे सस्ता फ्लैट दिखाओ')] }; }
    if ((has(s, W.higher) || has(s, W.lower)) && cur && !q.floor && !q.minL && !q.maxL && !q.sort && !q.tag && !q.tower && short) { const up = has(s, W.higher), n: Q = { ...c.q, floor: undefined, minF: up ? Math.min(14, cur.floor + 1) : undefined, maxF: up ? undefined : Math.max(1, cur.floor - 1), sort: up ? 'high' : 'low' }; return homes(clean(n), c); }
    if (has(s, W.more) && short && empty(q)) { const rest = c.list.slice(3); if (rest.length) { c.list = [...rest, ...c.list.slice(0, 3)]; c.unit = rest[0]; return { html: tx('More from the same search:', 'એ જ શોધમાંથી બીજા:', 'उसी खोज से और:'), units: rest.slice(0, 3).map((i) => UNIT_BY_ID.get(i)!), say: true, sug: [tx('Show more', 'બીજા બતાવો', 'और दिखाओ'), tx('Compare them', 'સરખામણી કરો', 'तुलना करो'), tx('Book a site visit', 'સાઇટ વિઝિટ બુક કરો', 'साइट विज़िट बुक करें')] }; } }
  }

  if (has(s, W.ar)) return { html: tx('The whole project stands on your own table, as a model you can walk around.', 'આખો પ્રોજેક્ટ તમારા ટેબલ પર મોડેલ રૂપે ઊભો દેખાશે.', 'पूरा प्रोजेक्ट आपकी टेबल पर मॉडल की तरह खड़ा दिखेगा।'), acts: [{ k: 'ar', ic: 'ar', label: tx('Open it', 'ખોલો', 'खोलें'), main: true }] };
  if (/(?<!\d)([1345]|one|three|four)\s*-?\s*bhk|(?<!\d)[1345]\s*(બીએચકે|बीएचके)/.test(s)) return { html: tx('Every home here is a 2 BHK, in three plans: A, B and C. There is no other size.', 'અહીં બધા ઘર 2 BHK છે, ત્રણ પ્લાનમાં: A, B અને C. બીજી સાઇઝ નથી.', 'यहाँ सभी घर 2 BHK हैं, तीन प्लान में: A, B और C। दूसरा साइज़ नहीं है।'), acts: [btn.plan('A'), btn.walk()], sug: starters() };
  if (has(s, W.floorsN)) return { html: tx('Six towers, A to F. Ground floor plus 14, four flats on each floor: 336 homes.', 'છ ટાવર, A થી F. ગ્રાઉન્ડ ઉપર 14 માળ, દરેક માળે ચાર ફ્લેટ: કુલ 336 ઘર.', 'छह टावर, A से F। ग्राउंड के ऊपर 14 मंज़िल, हर मंज़िल पर चार फ्लैट: कुल 336 घर।'), sug: starters() };

  // money
  if (has(s, W.income) && month) { const emi = month * 0.4, P = maxPrice(emi), fit = Math.floor(P * 10) / 10; const r = search({ maxL: fit }, c.sun); const head = tx(`With ${inr(month)} a month, banks usually allow an EMI near 40% of income: ${bf(inr(emi))}. That fits a flat up to about ${bf(lakhTxt(fit))}.`, `મહિને ${inr(month)} આવક પર બેંક સામાન્ય રીતે 40% સુધીનો હપ્તો ગણે છે: ${bf(inr(emi))}. એમાં આશરે ${bf(lakhTxt(fit))} સુધીનો ફ્લેટ બેસે.`, `महीने की ${inr(month)} आय पर बैंक आम तौर पर 40% तक की किस्त मानते हैं: ${bf(inr(emi))}। इसमें लगभग ${bf(lakhTxt(fit))} तक का फ्लैट आता है।`);
    return r.list.length && !r.relax ? homes({ maxL: fit }, c, head) : { html: `${head} ${tx('Homes here start higher, so a bigger down payment would be needed.', 'અહીંના ઘર એનાથી વધુ કિંમતથી શરૂ થાય છે, એટલે ડાઉન પેમેન્ટ વધારવું પડે.', 'यहाँ के घर इससे ऊपर से शुरू हैं, इसलिए डाउन पेमेंट बढ़ाना होगा।')}`, acts: deskActs(raw), sug: starters() }; }
  if (has(s, W.emi) && month && month < 2e5) { const P = maxPrice(month), fit = Math.floor(P * 10) / 10, r = search({ maxL: fit }, c.sun); const head = tx(`An EMI of ${bf(inr(month))} covers a flat up to about ${bf(lakhTxt(fit))} (80% loan, 8.5%, 20 years).`, `${bf(inr(month))}ના હપ્તામાં આશરે ${bf(lakhTxt(fit))} સુધીનો ફ્લેટ આવે (80% લોન, 8.5%, 20 વર્ષ).`, `${bf(inr(month))} की किस्त में लगभग ${bf(lakhTxt(fit))} तक का फ्लैट आता है (80% लोन, 8.5%, 20 साल)।`);
    return r.list.length && !r.relax ? homes({ maxL: fit }, c, head) : { html: `${head} ${tx('Homes here start higher; a larger down payment or a longer loan brings the EMI down.', 'અહીંના ઘર એનાથી ઉપર શરૂ થાય છે; ડાઉન પેમેન્ટ કે લોનના વર્ષ વધારો તો હપ્તો ઘટે.', 'यहाँ के घर इससे ऊपर से शुरू हैं; डाउन पेमेंट या लोन के साल बढ़ाएँ तो किस्त घटेगी।')}`, acts: deskActs(raw), sug: starters() }; }
  if (has(s, W.emi) || has(s, W.cost)) { const v = q.maxL ?? q.minL; const u = v ? undefined : here ? UNIT_BY_ID.get(here) : search({ sort: 'cheap' }).list[0]; return cost(u, v ?? sales.price(u!.id)); }
  if (has(s, W.deal)) return { html: desk(tx('Offers are not listed here and I will not guess one.', 'ઓફરની વિગત અહીં નથી, અને હું અંદાજ નહીં લગાવું.', 'ऑफ़र की जानकारी यहाँ नहीं है, और मैं अंदाज़ा नहीं लगाऊँगा।')), acts: deskActs(raw) };
  if (has(s, W.invest)) return { html: desk(tx('I have no rent or resale figures for this area, so I will not guess.', 'આ વિસ્તારના ભાડા કે રીસેલના આંકડા મારી પાસે નથી, એટલે અંદાજ નહીં લગાવું.', 'इस इलाके के किराये या रीसेल के आँकड़े मेरे पास नहीं हैं, इसलिए अंदाज़ा नहीं लगाऊँगा।')), acts: [btn.place('metro'), ...deskActs(raw)] };

  // places around
  const pl = PL.filter(([r]) => has(s, r));
  if (pl.length && !(q.tag && !has(s, W.far))) {
    const ps = [...new Set(pl.length > 1 ? pl.map((x) => x[1][0]) : pl[0][1])].map((i) => PLACES.find((p) => p.id === i)!).filter(Boolean);
    return { html: `${ps.map(placeLine).join('<br>')}<br><small>${tx('Driving time with a clear road.', 'ખાલી રોડ પર ગાડીનો સમય.', 'खाली सड़क पर गाड़ी का समय।')}</small>`, acts: [btn.place(ps[0].id)], run: btn.place(ps[0].id), sug: [tx('Nearest hospital?', 'નજીકની હોસ્પિટલ?', 'नज़दीकी हॉस्पिटल?'), tx('How far is the airport?', 'એરપોર્ટ કેટલું દૂર?', 'एयरपोर्ट कितनी दूर?'), tx('School nearby?', 'નજીકમાં સ્કૂલ?', 'पास में स्कूल?'), tx('Where is the project?', 'પ્રોજેક્ટ ક્યાં છે?', 'प्रोजेक्ट कहाँ है?')] };
  }
  const no = NOAM.find(([r]) => has(s, r));
  if (no && /mandir|મંદિર|मंदिर|temple/.test(s) && has(s, W.far)) { const p = PLACES.find((x) => x.id === 'brts')!; return { html: `${tx('Shyamdham temple is by this stop.', 'શ્યામધામ મંદિર આ સ્ટોપ પાસે છે.', 'श्यामधाम मंदिर इस स्टॉप के पास है।')}<br>${placeLine(p)}`, acts: [btn.place('brts')], run: btn.place('brts') }; }
  if (no) return { html: tx(`${no[1][0]} is not in the brochure’s list. What is there:`, `${no[1][1]} બ્રોશરની યાદીમાં નથી. જે છે તે:`, `${no[1][2]} ब्रोशर की सूची में नहीं है। जो है वह:`) + `<br>${[4, 5, 6, 3, 2, 14].map((i) => L(AMENITIES3[i].t)).join(', ')}.`, acts: [btn.amen(), btn.call()] };
  const am = AM.find(([r]) => has(s, r));
  if (am && !q.maxL && !q.floor) return { html: `${tx('Yes', 'હા', 'हाँ')}: ${am[2].map((i) => bf(L(AMENITIES3[i].t))).join(', ')}.`, acts: am[1] ? [btn.amen(am[1])] : [], run: am[1] ? btn.amen(am[1]) : undefined, sug: [tx('All amenities', 'બધી સુવિધાઓ', 'सभी सुविधाएँ'), ...starters().slice(0, 3)] };
  if (has(s, W.amen) || (q.tag === 'Garden' && !has(s, W.flat) && s.split(' ').length <= 3 && !has(s, R('facing|ફેસિંગ|फेसिंग|only|ફક્ત|सिर्फ')) && empty({ ...q, tag: undefined } as Q))) return { html: `${AMENITIES3.map((a) => L(a.t)).join(', ')}.`, acts: [btn.amen(q.tag ? 'garden' : undefined)] };

  if (has(s, W.rera)) return { html: `${tx('GujRERA number', 'GujRERA નંબર', 'GujRERA नंबर')}:<br>${bf(PROJECT.rera.no)}<br><small>${tx('As published on property sites. Check it on the official GujRERA site before you pay.', 'પ્રોપર્ટી સાઇટ પર પ્રકાશિત મુજબ. પૈસા ભરતા પહેલાં GujRERA ની સત્તાવાર સાઇટ પર ચકાસો.', 'प्रॉपर्टी साइट पर प्रकाशित अनुसार। पैसे देने से पहले GujRERA की आधिकारिक साइट पर जाँचें।')}</small>`, acts: [{ k: 'url', a: PROJECT.rera.url, ic: 'shield', label: tx('Open GujRERA', 'GujRERA ખોલો', 'GujRERA खोलें') }] };
  if (has(s, W.when)) return { html: desk(tx('The project is being built. The possession date is not in the material I have.', 'પ્રોજેક્ટનું કામ ચાલુ છે. કબજાની તારીખ મારી પાસેની માહિતીમાં નથી.', 'प्रोजेक्ट का काम चालू है। कब्ज़े की तारीख मेरे पास की जानकारी में नहीं है।')), acts: [...deskActs(raw), { k: 'gallery', ic: 'img', label: tx('Site photos', 'સાઇટના ફોટા', 'साइट की तस्वीरें') }] };
  if (has(s, W.who)) return { html: tx(`${bf('Vraj Group')} is building it. Architect: Aayojan Architect. Structure: Altitude Associates.`, `${bf('વ્રજ ગ્રુપ')} બનાવે છે. આર્કિટેક્ટ: Aayojan Architect. સ્ટ્રક્ચર: Altitude Associates.`, `${bf('व्रज ग्रुप')} बना रहा है। आर्किटेक्ट: Aayojan Architect। स्ट्रक्चर: Altitude Associates।`), acts: [btn.call(), { k: 'bro', ic: 'doc', label: tx('Brochure', 'બ્રોશર', 'ब्रोशर') }] };
  if (has(s, W.bro)) return { html: tx('Here is the brochure (PDF, 5.6 MB).', 'આ રહ્યું બ્રોશર (PDF, 5.6 MB).', 'यह रहा ब्रोशर (PDF, 5.6 MB)।'), acts: [{ k: 'bro', ic: 'doc', label: tx('Open the brochure', 'બ્રોશર ખોલો', 'ब्रोशर खोलें'), main: true }] };
  if (has(s, W.photo)) { const a: Act = { k: 'gallery', ic: 'img', label: tx('Open the gallery', 'ગેલેરી ખોલો', 'गैलरी खोलें'), main: true }; return { html: tx('Real photos of the site and the designs.', 'સાઇટના અસલ ફોટા અને ડિઝાઇન.', 'साइट की असली तस्वीरें और डिज़ाइन।'), acts: [a] }; }
  if (has(s, W.vastu)) return { html: `${tx('By the plan, the balcony side faces:', 'પ્લાન મુજબ બાલ્કનીની દિશા:', 'प्लान के अनुसार बालकनी की दिशा:')}<br>${tx(`East: ${count({ dir: 'E' })} free, West: ${count({ dir: 'W' })}, North: ${count({ dir: 'N' })}, South: ${count({ dir: 'S' })}.`, `પૂર્વ: ${count({ dir: 'E' })} ખાલી, પશ્ચિમ: ${count({ dir: 'W' })}, ઉત્તર: ${count({ dir: 'N' })}, દક્ષિણ: ${count({ dir: 'S' })}.`, `पूर्व: ${count({ dir: 'E' })} खाली, पश्चिम: ${count({ dir: 'W' })}, उत्तर: ${count({ dir: 'N' })}, दक्षिण: ${count({ dir: 'S' })}।`)} ${tx('Ask your own consultant about the rest.', 'બાકીનું તમારા વાસ્તુ સલાહકારને પૂછો.', 'बाकी अपने वास्तु सलाहकार से पूछें।')}`, sug: [tx('East facing flats', 'પૂર્વ દિશાના ફ્લેટ', 'पूर्व दिशा के फ्लैट'), tx('North facing flats', 'ઉત્તર દિશાના ફ્લેટ', 'उत्तर दिशा के फ्लैट')] };

  const sp = SP.find(([r]) => has(s, r));
  if (sp && !has(s, W.size)) { const r = (sp[1] === 'i' ? SPECS_INT3 : SPECS_EXT3)[sp[2]]; return { html: `${bf(L(r[0]))}: ${L(r[1])}`, acts: [{ k: 'specs', ic: 'doc', label: tx('All specifications', 'બધી સ્પેસિફિકેશન', 'सभी स्पेसिफिकेशन') }] }; }
  if (has(s, W.drone)) return { html: tx('Flying around the project.', 'પ્રોજેક્ટ ઉપર ઉડાન શરૂ.', 'प्रोजेक्ट के ऊपर उड़ान शुरू।'), run: { k: 'drone', ic: 'drone', label: '' } };
  if (has(s, W.sun)) return q.sort === 'sun' || !empty(q) || has(s, W.flat) ? homes({ ...q, sort: 'sun' }, c) : { html: tx('I can work out the direct sun for every flat, for winter, March and summer.', 'દરેક ફ્લેટમાં શિયાળો, માર્ચ અને ઉનાળામાં સીધો તડકો કેટલો આવે તે બતાવી શકું.', 'हर फ्लैट में सर्दी, मार्च और गर्मी में सीधी धूप कितनी आती है, बता सकता हूँ।'), acts: [btn.sun()], sug: [tx('Which flats get the most sun?', 'સૌથી વધુ તડકો કયા ફ્લેટમાં?', 'सबसे ज़्यादा धूप किस फ्लैट में?'), tx('Sun in A-1102', 'A-1102માં તડકો કેટલો?', 'A-1102 में धूप कितनी?')] };
  if (has(s, W.walk)) return { html: tx('The furnished sample flat, room by room.', 'ફર્નિચર સાથેનો સેમ્પલ ફ્લેટ, એક પછી એક રૂમ.', 'फ़र्नीचर वाला सैंपल फ्लैट, एक-एक कमरा।'), acts: [btn.walk(), { k: 'drone', ic: 'drone', label: tx('Drone tour', 'ડ્રોન ટૂર', 'ड्रोन टूर') }] };
  if (has(s, W.night) && empty(q)) return { html: tx('Evening, with the lights coming on.', 'સાંજ, લાઇટ ચાલુ થાય છે.', 'शाम, रोशनी जल रही है।'), run: { k: 'night', ic: 'moon', label: '' } };
  if (has(s, W.day) && empty(q)) return { html: tx('Morning light.', 'સવારનો પ્રકાશ.', 'सुबह की रोशनी।'), run: { k: 'day', ic: 'sun', label: '' } };
  if (has(s, W.plan) || has(s, W.size)) return plans(q.type);
  if (has(s, W.view) && q.floor && Object.keys(q).length === 1) { const u = search(q).list[0]; c.unit = u.id; return { html: tx(`This is the view from ${bf(u.id)}, floor ${u.floor}.`, `આ છે ${bf(u.id)}, માળ ${u.floor}નો વ્યૂ.`, `यह है ${bf(u.id)}, मंज़िल ${u.floor} का व्यू।`), run: btn.view(u.id), acts: [{ ...btn.view(u.id), main: true }, btn.show(u.id, false)] }; }
  if (has(s, W.view) && empty(q)) { const u = here ? UNIT_BY_ID.get(here)! : search({ sort: 'high' }).list[0]; return { html: tx(`Stand on the balcony of any flat. This is ${bf(u.id)}, floor ${u.floor}.`, `કોઈ પણ ફ્લેટની બાલ્કનીમાં ઊભા રહો. આ છે ${bf(u.id)}, માળ ${u.floor}.`, `किसी भी फ्लैट की बालकनी में खड़े हों। यह है ${bf(u.id)}, मंज़िल ${u.floor}।`), acts: [{ ...btn.view(u.id), main: true }, { k: 'photo14', ic: 'img', label: tx('Real photo, floor 14', 'અસલ ફોટો, માળ 14', 'असली फ़ोटो, मंज़िल 14') }] }; }
  if (has(s, W.where) && empty(q)) return { html: `${L(ADDRESS)}<br>${placeLine(PLACES.find((p) => p.id === 'orr')!)}`, acts: [btn.place(), { k: 'url', a: PROJECT.mapsUrl, ic: 'pin', label: tx('Directions', 'રસ્તો', 'रास्ता') }] };
  if (has(s, W.far) && empty(q)) return { html: `${['ncthakar', 'hospital', 'brts', 'metro', 'dhiraj'].map((i) => placeLine(PLACES.find((p) => p.id === i)!)).join('<br>')}`, acts: [btn.place()] };
  if (has(s, W.human)) return { html: tx('Talk to the sales desk:', 'સેલ્સ ડેસ્ક સાથે વાત કરો:', 'सेल्स डेस्क से बात करें:'), acts: [{ ...btn.call(), main: true }, btn.wa(tx('I would like to know more about Vraj Platinum.', 'મારે વ્રજ પ્લેટિનમ વિશે જાણવું છે.', 'मुझे व्रज प्लैटिनम के बारे में जानना है।'))] };
  if (has(s, W.count)) { const n = count(q), f = filterT(q); return { html: `${tx(`${bf(String(n))} of ${total(q)} homes are free right now`, `અત્યારે ${total(q)}માંથી ${bf(String(n))} ઘર ખાલી છે`, `अभी ${total(q)} में से ${bf(String(n))} घर खाली हैं`)}${f ? ` (${f})` : ''}.${!q.tower ? '<br>' + TOWERS.map((tw) => `${tw}: ${bf(String(count({ ...q, tower: tw })))}`).join(', ') : ''}`, acts: [{ k: 'homes', ic: 'building', label: tx('See all homes', 'બધા ઘર જુઓ', 'सभी घर देखें') }], sug: starters() }; }
  if (has(s, W.best) && empty(q)) return { html: tx('Tell me two things and I will narrow 336 homes down to three: your budget, and what matters most.', 'બે વાત કહો, 336માંથી ત્રણ ઘર શોધી આપું: તમારું બજેટ, અને તમારા માટે શું મહત્વનું છે.', 'दो बातें बताइए, 336 में से तीन घर चुन दूँगा: आपका बजट, और आपके लिए सबसे ज़रूरी क्या है।'), sug: [tx('Under 35 lakh, garden facing', '35 લાખ સુધી, ગાર્ડન ફેસિંગ', '35 लाख तक, गार्डन फेसिंग'), tx('High floor, most sun', 'ઊંચા માળે, વધુ તડકો', 'ऊँची मंज़िल, ज़्यादा धूप'), tx('Show the cheapest flat', 'સૌથી સસ્તો ફ્લેટ બતાવો', 'सबसे सस्ता फ्लैट दिखाओ'), tx('Up to 25,000 EMI', '25,000 સુધીનો હપ્તો', '25,000 तक की किस्त')] };

  if (!empty(q)) {
    // "only in tower C", "and under 35 lakh": add to the last search; a full sentence starts a new one
    const add = recent && !empty(c.q) && (has(s, R('only|also|and|fakt|ane|aur|bhi|ફક્ત|પણ|અને|सिर्फ|भी|और')) || (short && !has(s, W.flat) && !q.sort && Object.keys(q).length === 1 && !/,/.test(raw)));
    return homes(clean(add ? { ...c.q, ...(q.floor || q.minF || q.maxF ? { floor: undefined, minF: undefined, maxF: undefined } : {}), ...q } : q), c);
  }
  if (has(s, W.price)) { const A = (ty: 'A' | 'B' | 'C') => UNITS.filter((u) => u.type === ty && u.status === 'available').map((u) => sales.price(u.id)); return { html: `${(['A', 'B', 'C'] as const).map((ty) => `${typ(ty)}: ${bf(`${lakhTxt(Math.min(...A(ty)))} – ${lakhTxt(Math.max(...A(ty)))}`)}`).join('<br>')}<br><small>${tx('Sample prices. Higher floors and the garden side cost a little more.', 'નમૂનાની કિંમત. ઊંચા માળ અને ગાર્ડન બાજુ થોડું વધુ.', 'नमूने की कीमत। ऊँची मंज़िल और गार्डन की तरफ़ थोड़ा ज़्यादा।')}</small>`, sug: [tx('Show the cheapest flat', 'સૌથી સસ્તો ફ્લેટ બતાવો', 'सबसे सस्ता फ्लैट दिखाओ'), tx('Under 35 lakh', '35 લાખ સુધી', '35 लाख तक'), tx('EMI for 35 lakh?', '35 લાખનો હપ્તો કેટલો?', '35 लाख की किस्त कितनी?')] }; }
  if (has(s, W.thanks) && short) return { html: tx('Glad to help. Shall I book a site visit for you?', 'આનંદ થયો. તમારા માટે સાઇટ વિઝિટ બુક કરું?', 'खुशी हुई। आपके लिए साइट विज़िट बुक करूँ?'), acts: [btn.visit(c.unit)] };
  if (has(s, W.flat)) return homes({}, c);
  return { html: tx('I only know this project, and that one is not in its data. I can find a flat by budget, floor or sunlight, show the way to any place nearby, work out an EMI or book a visit.', 'હું ફક્ત આ પ્રોજેક્ટ વિશે જાણું છું અને એ વાત એની માહિતીમાં નથી. બજેટ, માળ કે તડકા પરથી ફ્લેટ શોધી આપું, નજીકની જગ્યાનો રસ્તો બતાવું, હપ્તો ગણું કે વિઝિટ બુક કરું.', 'मैं सिर्फ़ इस प्रोजेक्ट के बारे में जानता हूँ और यह बात इसकी जानकारी में नहीं है। बजट, मंज़िल या धूप से फ्लैट ढूँढ दूँ, पास की जगह का रास्ता दिखाऊँ, किस्त गिनूँ या विज़िट बुक करूँ।'), acts: deskActs(raw), sug: starters() };
}
const clean = (q: Q) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined)) as Q;
const inQ = (u: Unit, q: Q) => (!q.tower || u.tower === q.tower) && (!q.type || u.type === q.type) && (!q.floor || u.floor === q.floor) && (!q.minF || u.floor >= q.minF) && (!q.maxF || u.floor <= q.maxF) && (!q.dir || u.facing === q.dir) && (!q.tag || u.tag.startsWith(q.tag)) && (!q.maxL || sales.price(u.id) <= q.maxL) && (!q.minL || sales.price(u.id) >= q.minL);
const total = (q: Q) => UNITS.filter((u) => inQ(u, q)).length;
const count = (q: Q) => UNITS.filter((u) => u.status === 'available' && inQ(u, q)).length;
/** the price whose 80% loan has this monthly instalment */
const maxPrice = (emi: number) => emi / (emiFor(10) / 10);
function cost(u: Unit | undefined, v: number): Answer {
  const gst = v <= 45 ? 0.01 : 0.05, extra = v * (0.049 + 0.01 + gst);
  return { html: `${u ? bf(u.id) : tx('A flat', 'ફ્લેટ', 'फ्लैट')}: ${bf(lakhTxt(v))}<br>${tx('80% loan at 8.5% for 20 years: EMI', '80% લોન, 8.5%, 20 વર્ષ: હપ્તો', '80% लोन, 8.5%, 20 साल: किस्त')} ${bf(inr(emiFor(v)))}<br>${tx('Down payment', 'ડાઉન પેમેન્ટ', 'डाउन पेमेंट')} ${bf(lakhTxt(Math.round(v * 20) / 100))}<br>${tx('Stamp duty, registration and GST: about', 'સ્ટેમ્પ ડ્યુટી, રજીસ્ટ્રેશન અને GST: આશરે', 'स्टाम्प ड्यूटी, रजिस्ट्रेशन और GST: लगभग')} ${bf(lakhTxt(Math.round(extra * 100) / 100))}<br><small>${tx('An estimate from a sample price. Your bank decides the loan.', 'નમૂનાની કિંમત પરથી અંદાજ. લોન બેંક નક્કી કરે છે.', 'नमूने की कीमत से अनुमान। लोन बैंक तय करता है।')}</small>`,
    acts: u ? [{ ...btn.cost(u.id), main: true }, btn.show(u.id, false)] : [{ k: 'cost', ic: 'calc', label: tx('Change the numbers', 'આંકડા બદલો', 'आँकड़े बदलें'), main: true }], sug: [tx('Up to 25,000 EMI', '25,000 સુધીનો હપ્તો', '25,000 तक की किस्त'), tx('Show the cheapest flat', 'સૌથી સસ્તો ફ્લેટ બતાવો', 'सबसे सस्ता फ्लैट दिखाओ')] };
}
function plans(ty?: Unit['type'], u?: Unit): Answer {
  if (!ty) return { html: `${(['A', 'B', 'C'] as const).map((k) => `${typ(k)}: ${bf(sqft(UNITS.find((x) => x.type === k)!.roomArea))}`).join('<br>')}<br><small>${tx('Total of the room sizes printed in the brochure. RERA carpet area: as per the agreement.', 'બ્રોશરમાં છાપેલી રૂમ સાઇઝનો સરવાળો. RERA કાર્પેટ એરિયા કરાર મુજબ.', 'ब्रोशर में छपे कमरों के माप का जोड़। RERA कार्पेट एरिया एग्रीमेंट के अनुसार।')}</small>`, acts: (['A', 'B', 'C'] as const).map((k) => ({ ...btn.plan(k), label: typ(k) })) };
  const id = u?.id ?? UNITS.find((x) => x.type === ty)!.id;
  return { html: `${u ? bf(u.id) + ', ' : ''}${typ(ty)}, ${bf(sqft(UNIT_BY_ID.get(id)!.roomArea))}<br>${PLANS[ty].rooms.filter((r) => r.dim && /living|kitchen|bed/.test(r.id)).map((r) => `${room(r.name)}: ${r.dim}`).join('<br>')}`, acts: [{ ...btn.plan(ty), main: true }, { k: 'plan3d', a: ty, ic: 'cube', label: tx('3D plan', '3D પ્લાન', '3D प्लान') }, btn.walk()] };
}
