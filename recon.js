// PDF থেকে ডাটা পড়া ও মিলানোর লজিক
const ISIN = /^BD[0-9A-Z]{10}/;
const NUM = '\\d{1,3}(?:,\\d{3})*';
const toNum = s => Number(s.replace(/,/g, ''));

// একটি PDF -> লাইনের তালিকা; প্রতিটি লাইনে {x, s} অংশ
export async function readLines(pdfjs, data) {
  const task = pdfjs.getDocument({ data, isEvalSupported: false });
  const doc = await task.promise;
  const lines = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    const rows = [];
    for (const it of content.items) {
      if (!it.str.trim()) continue;
      const x = it.transform[4], y = it.transform[5];
      let row = rows.find(r => Math.abs(r.y - y) < 3);
      if (!row) rows.push(row = { y, parts: [] });
      row.parts.push({ x, s: it.str.trim() });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.parts.sort((a, b) => a.x - b.x);
      lines.push({ parts: r.parts, text: r.parts.map(p => p.s).join(' ') });
    }
  }
  await task.destroy();
  return lines;
}

export function detectType(lines) {
  const all = lines.map(l => l.text).join('\n');
  if (/Settlement Details Report/i.test(all)) return 'dpa8';
  if (/Pay Out Report/i.test(all)) return 'payout';
  if (/BO-ISIN Acknowledgement/i.test(all)) return 'cdbl';
  return null;
}

export function parseCDBL(lines) {
  const rows = [], errors = [], bo = new Set();
  const full = new RegExp(`^(BD[0-9A-Z]{10})\\s*(.*?)\\s+(${NUM})\\s+(${NUM})$`);
  let pending = '';
  const fail = () => { if (pending) errors.push('CDBL: পড়া যায়নি: ' + pending); pending = ''; };
  for (const { text } of lines) {
    const b = text.match(/BO ID\s*:?\s*(\d{16})/); if (b) bo.add(b[1]);
    if (ISIN.test(text)) { fail(); pending = text; }
    else if (/^(Page \d|Annexure|_|ISIN )/.test(text)) continue;
    else if (pending) pending += ' ' + text;
    else continue;
    const m = pending.match(full);
    if (m) { rows.push({ isin: m[1], name: m[2], current: toNum(m[3]), qty: toNum(m[4]) }); pending = ''; }
  }
  fail();
  const d = lines.map(l => l.text.match(/^(\d{2}-\w{3}-\d{4}) \d{1,2}:\d{2}/)).find(Boolean);
  return { rows, errors, bo, date: d ? d[1] : null };
}

export function parsePayout(lines) {
  const rows = [], errors = [];
  const full = new RegExp(`^(\\d+)\\s+(BD[0-9A-Z]{10})\\s*(.*?)\\s+(${NUM})\\s+\\d{2}-\\w{3}-\\d{4}(?:\\s+[A-Z])?$`);
  let date = null;
  for (const { text } of lines) {
    const d = text.match(/Report Date\s*:\s*(\d{2}-\w{3}-\d{4})/); if (d) date = d[1];
    const m = text.match(full);
    if (m) {
      if (Number(m[1]) !== rows.length + 1) errors.push(`ListOfPayOut: Sl # ক্রম মিলছে না (${m[1]})`);
      rows.push({ isin: m[2], name: m[3], qty: toNum(m[4]) });
    } else if (/BD[0-9A-Z]{10}/.test(text)) errors.push('ListOfPayOut: পড়া যায়নি: ' + text);
  }
  return { rows, errors, date };
}

export function parseDPA8(lines) {
  const rows = [], errors = [], bo = new Set(), dates = new Set();
  let cur = null, inX = null, outX = null;
  const fail = () => { if (cur) errors.push(`DPA8: ${cur.isin} এর Quantity পাওয়া যায়নি`); cur = null; };
  for (const { parts, text } of lines) {
    // কলামের অবস্থান হেডার থেকে নেওয়া হয়
    const hi = parts.find(p => /^Pay In Qty/.test(p.s));
    if (hi) {
      inX = hi.x;
      const ho = parts.find(p => p !== hi && /^Pay Out/.test(p.s));
      if (ho) outX = ho.x;
      continue;
    }
    const d = text.match(/^(\d{2}-\w{3}-\d{4}) \d{2}-\w{3}-\d{4} (\d{2}-\w{3}-\d{4})/);
    if (d) { dates.add(d[2]); continue; }
    const b = text.match(/^(\d{16})\b/); if (b) { bo.add(b[1]); continue; }
    let rest = parts;
    if (ISIN.test(text)) {
      fail();
      cur = { isin: text.match(ISIN)[0], name: '', qty: 0 };
      const words = parts.filter(p => !new RegExp(`^${NUM}$`).test(p.s));
      cur.name = words.map(p => p.s).join(' ').replace(cur.isin, '').trim();
      rest = parts.filter(p => !words.includes(p));
    }
    if (!cur || !rest.length || !rest.every(p => new RegExp(`^${NUM}$`).test(p.s))) continue;
    if (inX === null || outX === null) { errors.push('DPA8: কলাম হেডার পাওয়া যায়নি'); break; }
    const out = rest.filter(p => p.x > (inX + outX) / 2);
    if (out.length) rows.push({ ...cur, qty: toNum(out[0].s) }); // শুধু Pay In থাকলে বাদ
    cur = null;
  }
  fail();
  return { rows, errors, bo, date: dates.size === 1 ? [...dates][0] : null, dates };
}

export function reconcile(cdbl, payout, dpa8) {
  const map = new Map();
  const add = (rows, key) => {
    for (const r of rows) {
      if (!map.has(r.isin)) map.set(r.isin, { isin: r.isin, name: '', cdbl: 0, payout: 0, dpa8: 0 });
      const t = map.get(r.isin);
      t[key] += r.qty;
      if (key === 'cdbl' || !t.name) t.name = r.name;
    }
  };
  add(cdbl.rows, 'cdbl'); add(payout.rows, 'payout'); add(dpa8.rows, 'dpa8');
  return [...map.values()]
    .filter(t => t.cdbl || t.payout || t.dpa8)
    .map(t => ({ ...t, ok: t.cdbl === t.payout && t.payout === t.dpa8 }))
    .sort((a, b) => a.ok - b.ok || a.name.localeCompare(b.name));
}
