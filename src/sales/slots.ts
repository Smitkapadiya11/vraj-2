import { getLang, locale } from '../ui/i18n';

/** Next few site-visit slots (sales office hours 11 AM – 7 PM). */
export function slotChoices() {
  const out: { t: number; label: string }[] = [];
  const now = new Date();
  const lang = getLang();
  const dayName = (d: Date, i: number) => i === 0 ? ({ en: 'Today', gu: 'આજે', hi: 'आज' }[lang])
    : i === 1 ? ({ en: 'Tomorrow', gu: 'કાલે', hi: 'कल' }[lang])
    : d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' });
  for (let i = 0; i < 4 && out.length < 6; i++) {
    const d = new Date(now); d.setDate(d.getDate() + i);
    for (const h of [11, 16, 18]) {
      d.setHours(h, 0, 0, 0);
      if (d.getTime() < now.getTime() + 60 * 60 * 1000) continue;
      const k = h > 12 ? h - 12 : h;
      const hh = lang === 'en' ? `${k} ${h >= 12 ? 'PM' : 'AM'}` : lang === 'gu' ? `${h < 12 ? 'સવારે' : h < 17 ? 'બપોરે' : 'સાંજે'} ${k}` : `${h < 12 ? 'सुबह' : h < 17 ? 'दोपहर' : 'शाम'} ${k}`;
      out.push({ t: d.getTime(), label: `${dayName(d, i)}, ${hh}` });
      if (out.length >= 6) break;
    }
  }
  return out;
}
