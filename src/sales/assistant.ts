// "Ask Vraj": answers in Gujarati, Hindi or English, from the project's own data, and works the 3D site while it talks.
// The understanding lives in brain.ts; this file is the chat panel, the visit booking and the microphone.
import { type Unit } from '../data/units';
import { PROJECT, PLAN_IMG } from '../data/project';
import { L, TAG3 } from '../data/i18nContent';
import { getLang, withLang, sqft, locale, tx, type Lang } from '../ui/i18n';
import { hoursTxt } from '../ui/lens';
import { icon } from '../ui/icons';
import { sales, getRole, meBroker, viaBroker } from './store';
import { emiFor, inr, lakhTxt } from './pricing';
import { slotChoices } from './slots';
import { think, starters, type Act, type Ctx } from './brain';

interface Hooks { act: (k: string, a?: string) => void; toast: (m: string) => void; sun: (u: Unit) => [number, number, number]; open: () => string | null }
const tr = (l: Lang, en: string, gu: string, hi: string) => (l === 'gu' ? gu : l === 'hi' ? hi : en);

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
  document.body.classList.toggle('ai-open', show); dispatchEvent(new Event('vp:chat'));
  if (show && matchMedia('(pointer: fine)').matches && !document.body.classList.contains('presenting')) setTimeout(() => root!.querySelector<HTMLInputElement>('#aiQ')?.focus(), 50);
}

function greet() {
  const l = getLang() as Lang;
  ctx.q = {}; ctx.list = []; ctx.unit = undefined;
  bot(tr(l, 'Namaste! Ask in your own words: a budget, a floor, the metro, sunlight, the EMI. I will show it in 3D.',
    'નમસ્તે! તમારી ભાષામાં પૂછો: બજેટ, માળ, મેટ્રો, તડકો કે હપ્તો. હું 3Dમાં બતાવીશ.',
    'नमस्ते! अपनी भाषा में पूछिए: बजट, मंज़िल, मेट्रो, धूप या किस्त। मैं 3D में दिखाऊँगा।'));
  suggestions();
}
function suggestions(list?: string[]) {
  const el = root!.querySelector('#aiSug')!;
  const s = list ?? starters();
  el.classList.toggle('first', !list && !root!.querySelector('.msg.me'));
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
  return withLang(l, () => {
    const p = sales.price(u.id), sun = hooks.sun(u)[0];
    return `<div class="ai-unit" data-u="${u.id}"><img src="${PLAN_IMG[u.type]}" alt="" loading="lazy">
    <div><b>${u.id}</b> <span>${tx('floor', 'માળ', 'मंज़िल')} ${u.floor}</span><strong>${lakhTxt(p)}</strong>
    <small>${L(TAG3[u.tag])}, ${sqft(u.roomArea)}</small><small>EMI ${inr(emiFor(p))}, ${tx('winter sun', 'શિયાળુ તડકો', 'सर्दी की धूप')} ${hoursTxt(sun)}</small></div>
    <div class="ai-acts"><button class="btn sm primary" data-a="show">${tx('Show in 3D', '3Dમાં જુઓ', '3D में देखें')}</button><button class="btn sm" data-a="view">${tx('Balcony view', 'બાલ્કની વ્યૂ', 'बालकनी व्यू')}</button><button class="btn sm" data-a="visit">${tx('Visit', 'વિઝિટ', 'विज़िट')}</button></div>
  </div>`; });
}

const ctx: Ctx = { q: {}, list: [], at: 0 };
let busy = 0;
/** run something on the 3D site; on a phone the chat steps aside so the visitor can see it */
function run(a: Act) {
  if (a.k === 'visit') { startVisit(a.a); return; }
  if (innerWidth < 900 && !['call', 'wa', 'url', 'bro'].includes(a.k)) toggle(false);
  hooks.act(a.k, a.a);
}
export function ask(text: string) {
  add('me', esc(text));
  sales.log({ type: 'ai', who: 'ai', note: text.slice(0, 80), broker: viaBroker ?? undefined });
  const id = ++busy, wait = add('bot think', '<i></i><i></i><i></i>');
  setTimeout(() => {
    wait.remove();
    if (!root) return;
    ctx.sun = hooks.sun; ctx.open = hooks.open();
    const r = think(text, ctx);
    if (r.visit) { startVisit(r.visit.unit, r.lang); return; }
    const acts = (r.acts ?? []).map((a, i) => `<button class="btn sm${a.main ? ' primary' : ''}" data-x="${i}">${icon(a.ic)}${a.label}</button>`).join('');
    const el = bot(`${r.html}${(r.units ?? []).map((u) => unitRow(u, r.lang)).join('')}${acts ? `<div class="ai-acts">${acts}</div>` : ''}`);
    el.lang = r.lang;
    el.querySelectorAll<HTMLElement>('[data-x]').forEach((b) => (b.onclick = () => run(r.acts![+b.dataset.x!])));
    el.querySelectorAll<HTMLElement>('.ai-unit').forEach((row) => row.querySelectorAll<HTMLElement>('[data-a]').forEach((b) => (b.onclick = () => run({ k: b.dataset.a!, a: row.dataset.u!, ic: '', label: '' }))));
    // long answers start at their first line, not their last
    const log = root.querySelector<HTMLElement>('#aiLog')!; log.scrollTop = Math.min(log.scrollHeight, el.offsetTop - log.offsetTop - 60);
    suggestions(r.sug ?? withLang(r.lang, starters));
    // on a wide screen the 3D scene follows the conversation by itself
    if (id === busy && innerWidth >= 900) { if (r.run) hooks.act(r.run.k, r.run.a); else if (r.units?.length && r.say) hooks.act('show', r.units[0].id); }
    else if (r.run && ['drone', 'night', 'day'].includes(r.run.k)) run(r.run);
  }, 420);
}

// ------------------------------------------------------------------ site visit booking inside the chat
let visitLang: Lang = 'gu';
function startVisit(unit?: string, lang?: Lang) {
  const l = visitLang = lang ?? (getLang() as Lang);
  pendingVisit = { unit };
  const el = bot(`${tr(l, 'When would you like to visit the site', 'ક્યારે સાઇટ જોવા આવશો', 'साइट देखने कब आएँगे')}${unit ? ` (${unit})` : ''}?
    <div class="slots">${withLang(l, slotChoices).map((c) => `<button class="chip" data-t="${c.t}">${c.label}</button>`).join('')}</div>`);
  el.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => (b.onclick = () => {
    el.querySelectorAll('.chip').forEach((x) => x.classList.remove('on')); b.classList.add('on');
    pendingVisit!.slot = +b.dataset.t!;
    askContact();
  }));
}
function askContact() {
  const l = visitLang;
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
