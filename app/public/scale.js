// Scales the amount at the start of an ingredient line ("310 g flour", "1½ tsp", "2-3 eggs").
// Same rules as the demo and the Lewis family site. Used by family-recipe.js and the tests.
const FR = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅕': 0.2 };
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?\s*[½⅓⅔¼¾⅛⅕]?|[½⅓⅔¼¾⅛⅕])`;
const RE = new RegExp(String.raw`^(${NUM})(\s*(?:-|–|to)\s*(${NUM}))?`);

export function parseAmount(s) {
  s = s.trim();
  let m;
  if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + +m[2] / +m[3];
  if ((m = s.match(/^(\d+)\/(\d+)$/))) return +m[1] / +m[2];
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*([½⅓⅔¼¾⅛⅕])$/))) return +m[1] + FR[m[2]];
  if (FR[s] !== undefined) return FR[s];
  return parseFloat(s);
}

export function formatAmount(n) {
  if (n >= 10) return String(Math.round(n));
  const w = Math.floor(n), f = n - w;
  const opts = [[0, ''], [0.125, '⅛'], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾'], [1, '']];
  const [v, ch] = opts.reduce((a, b) => (Math.abs(b[0] - f) < Math.abs(a[0] - f) ? b : a));
  if (Math.abs(v - f) > 0.06) return String(Math.round(n * 10) / 10);
  const whole = v === 1 ? w + 1 : w;
  return whole ? `${whole}${ch}` : ch || '0';
}

export function scaleLine(text, k) {
  const m = text.match(RE);
  if (!m || k === 1) return text;
  const a = formatAmount(parseAmount(m[1]) * k);
  const b = m[3] ? formatAmount(parseAmount(m[3]) * k) : '';
  const gap = m[0].match(/\s*$/)[0]; // keep the space after the number ("2 eggs", not "2eggs")
  return (b ? `${a}–${b}` : a) + gap + text.slice(m[0].length);
}
