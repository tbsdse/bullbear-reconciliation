// CSV পড়া (ডেমো ডাটার জন্য); Excel থেকে "CSV UTF-8" হিসেবে সেভ করা ফাইলও চলবে
function split(line) {
  const out = ['']; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (q && line[i + 1] === '"') { out[out.length - 1] += '"'; i++; } else q = !q; }
    else if (c === ',' && !q) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map(s => s.trim());
}
const HEADERS = {
  cdbl: ['isin', 'name', 'free balance'],
  payout: ['isin', 'instrument', 'quantity'],
  dpa8: ['isin', 'name', 'pay out qty'],
  advice: ['instrument', 'client id', 'pay qty'],
  summary: ['code', 'quantity'],
  details: ['client id', 'name', 'code', 'quantity']
};
export function parseCSV(text) {
  const [head, ...lines] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  const h = split(head ?? '').map(s => s.toLowerCase());
  const type = Object.keys(HEADERS).find(k => HEADERS[k].join() === h.join());
  if (!type) return null;
  const rows = [], errors = [];
  lines.forEach((line, i) => {
    const v = split(line), r = Object.fromEntries(h.map((k, j) => [k, v[j] ?? '']));
    const raw = String(r['free balance'] ?? r['pay out qty'] ?? r['pay qty'] ?? r.quantity).replace(/,/g, '');
    if (v.length !== h.length || !/^\d+$/.test(raw)) return errors.push(`${type} CSV: সারি ${i + 2} পড়া যায়নি`);
    rows.push({
      isin: r.isin, code: r.code?.toUpperCase(), client: r['client id'],
      name: type === 'advice' ? r.instrument : r.name ?? r.instrument, qty: Number(raw)
    });
  });
  return { type, data: { rows, errors, date: 'DEMO', bo: new Set(['DEMO']), dates: new Set() } };
}
