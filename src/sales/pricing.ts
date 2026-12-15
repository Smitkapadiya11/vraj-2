// SAMPLE price list for the demo. The builder replaces this with the real list (or edits prices in the console).
import type { Unit } from '../data/units';
import { tx } from '../ui/i18n';

const BASE: Record<Unit['type'], number> = { A: 33.4, B: 33.9, C: 33.0 };      // ₹ lakh on the 1st floor
const TAG_PREMIUM: Record<string, number> = {
  'Garden facing': 0.9, 'Garden & campus facing': 0.7, 'Open side facing': 0.3, 'Road facing': 0,
};
const FLOOR_RISE = 0.15;                                                          // ₹ lakh per floor

export function samplePrice(u: Unit) {
  const v = BASE[u.type] + (u.floor - 1) * FLOOR_RISE + (TAG_PREMIUM[u.tag] ?? 0);
  return Math.round(v * 20) / 20;
}

export const lakhTxt = (l: number) => `₹${l.toFixed(2).replace(/\.?0+$/, '')} ${tx('lakh', 'લાખ', 'लाख')}`;

/** Monthly EMI for an 80 % loan at 8.5 % over 20 years (indicative). */
export function emiFor(lakh: number, loanPct = 80, rate = 8.5, years = 20) {
  const P = lakh * 1e5 * loanPct / 100, r = rate / 1200, n = years * 12;
  return Math.round((P * r * (1 + r) ** n) / ((1 + r) ** n - 1));
}
export const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
