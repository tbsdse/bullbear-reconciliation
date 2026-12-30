// Scrip Netting: DSE Seller Net Advice বনাম ListOfPayIn (Summary ও Details)
const NUM = '\\d{1,3}(?:,\\d{3})*';
const toNum = s => Number(s.replace(/,/g, ''));
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export const normName = s => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(PUBLICLIMITEDCOMPANY|LIMITED|LTD|PLC)$/, '');

export function parseList(text) {
  const rows = [], errors = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim() || /^Sl/i.test(line)) continue;
    const m = line.match(/^\s*\d+\s*,\s*\d+\s*,\s*([^,]+?)\s*,\s*(.+?)\s*$/);
    if (m) rows.push({ code: m[1].toUpperCase(), name: m[2].replace(/^"|"$/g, '') });
    else errors.push('Netting list: পড়া যায়নি: ' + line);
  }
  return { rows, errors };
}

export function detectNettingType(lines) {
  const all = lines.map(l => l.text).join('\n');
  if (/Seller_Net_(Client|CDBL)_Advice/i.test(all)) return 'advice';
  if (/CDBL Pay IN Report/i.test(all)) return /Summery|Summary/i.test(all) ? 'summary' : 'details';
  return null;
}

export function parseAdvice(lines) {
  const rows = [], errors = [];
  let name = null, date = null, inTable = false, naming = false;
  // CDBL Advice-এ Client ID থাকে না, শুধু শেয়ার অনুযায়ী মোট থাকে
  const totalsOnly = lines.some(l => /Seller_Net_CDBL_Advice/i.test(l.text));
  for (const { parts, text } of lines) {
    const d = text.match(/Payin Date\s+(\d\d)\/(\d\d)\/(\d{4})/i);
    if (d) date = `${d[1]}-${MONTHS[d[2] - 1]}-${d[3]}`;
    if (/^Instrument\s+(Client ID\s+)?Pay Qty/i.test(text)) { inTable = true; continue; }
    // পেজের হেডার/ফুটার বাদ
    if (!inTable || /^\*|Page\s+\d+\s+of|Dhaka Stock Exchange|Net Settlement Report|^(Date:|TREC Code|Report Type|Payin Date)/.test(text)) continue;
    const q = parts.at(-1).s;
    if (totalsOnly) {
      if (parts.length >= 2 && new RegExp(`^${NUM}$`).test(q)) {
        rows.push({ name: [naming ? name : '', ...parts.slice(0, -1).map(p => p.s)].join(' ').trim(), client: '', qty: toNum(q) });
        naming = false;
      } else if (new RegExp(`^${NUM}$`).test(text) && naming) {
        rows.push({ name, client: '', qty: toNum(text) }); naming = false;
      } else { name = naming ? `${name} ${text}` : text; naming = true; }
      continue;
    }
    if (parts.length >= 2 && new RegExp(`^${NUM}$`).test(q)) {
      const client = parts.at(-2).s;
      if (parts.length > 2) name = parts.slice(0, -2).map(p => p.s).join(' ');
      if (!name) errors.push('Seller Advice: Instrument নাম পাওয়া যায়নি: ' + text);
      else rows.push({ name, client, qty: toNum(q) });
      naming = false;
    } else {
      // লম্বা নাম একাধিক লাইনে ভেঙে থাকলে জোড়া লাগানো হয়
      name = naming ? `${name} ${text}` : text;
      naming = true;
    }
  }
  return { rows, errors, date, totalsOnly };
}

export function parseSummary(lines) {
  const rows = [], errors = [];
  const re = new RegExp(`^(\\d+)\\s+(BD[0-9A-Z]{10})\\s*(\\S+)\\s+(${NUM})\\s+\\d{2}-\\w{3}-\\d{4}`);
  let date = null;
  for (const { text } of lines) {
    const d = text.match(/Report Date\s*:\s*(\d{2}-\w{3}-\d{4})/); if (d) date = d[1];
    const m = text.match(re);
    if (m) {
      if (Number(m[1]) !== rows.length + 1) errors.push(`ListOfPayIn: Sl # ক্রম মিলছে না (${m[1]})`);
      rows.push({ code: m[3].toUpperCase(), qty: toNum(m[4]) });
    } else if (/BD[0-9A-Z]{10}/.test(text)) errors.push('ListOfPayIn: পড়া যায়নি: ' + text);
  }
  return { rows, errors, date };
}

export function parseDetails(lines) {
  const rows = [], errors = [];
  const re = new RegExp(`^(\\d+)\\s+(\\d{16})\\s+(.*?)\\s*(\\S+)\\s+(\\S+)\\s+(${NUM})\\s+\\d{2}-\\w{3}-\\d{4}`);
  let date = null;
  for (const { text } of lines) {
    const d = text.match(/Report Date\s*:\s*(\d{2}-\w{3}-\d{4})/); if (d) date = d[1];
    const m = text.match(re);
    if (m) {
      if (Number(m[1]) !== rows.length + 1) errors.push(`Details: Sl # ক্রম মিলছে না (${m[1]})`);
      rows.push({ name: m[3], client: m[4], code: m[5].toUpperCase(), qty: toNum(m[6]) });
      if (/BO CHK/.test(text) === false && !/BO OK\s+ISIN OK/.test(text)) errors.push(`Details: BO/ISIN Check OK নয় (Sl ${m[1]})`);
    } else if (/\d{16}/.test(text)) errors.push('Details: পড়া যায়নি: ' + text);
  }
  return { rows, errors, date };
}

export function reconcileNetting(list, advice, summary, details) {
  const errors = [...list.errors, ...advice.errors, ...summary.errors, ...details.errors];
  const byName = new Map(list.rows.map(r => [normName(r.name), r.code]));
  const sum = (rows, test) => rows.filter(test).reduce((s, r) => s + r.qty, 0);
  const adv = [];
  for (const r of advice.rows) {
    const code = byName.get(normName(r.name));
    if (code) adv.push({ ...r, code });
    else errors.push(`Seller Advice-এর "${r.name}" Netting list-এ নেই (${r.client ? `Client ${r.client}, ` : ''}${r.qty})`);
  }
  const rows = list.rows.map(({ code, name }) => {
    const a = sum(adv, r => r.code === code), s = sum(summary.rows, r => r.code === code), d = sum(details.rows, r => r.code === code);
    return { code, name, advice: a, summary: s, details: d };
  });
  const keys = new Map();
  for (const [src, list_] of [['advice', adv], ['details', details.rows.filter(r => rows.some(x => x.code === r.code))]])
    for (const r of list_) {
      const k = r.code + '|' + r.client;
      if (!keys.has(k)) keys.set(k, { code: r.code, client: r.client, investor: '', advice: 0, details: 0 });
      const t = keys.get(k);
      t[src] += r.qty;
      if (src === 'details') t.investor = r.name;
    }
  const clients = advice.totalsOnly ? [] : [...keys.values()].map(c => ({ ...c, ok: c.advice === c.details }));
  for (const r of rows) {
    r.ok = r.advice === r.summary && r.summary === r.details && clients.every(c => c.code !== r.code || c.ok);
    r.status = !r.ok ? 'Mismatch' : r.advice ? 'Matched' : 'No Pay In';
  }
  const rank = { Mismatch: 0, Matched: 1, 'No Pay In': 2 };
  rows.sort((a, b) => rank[a.status] - rank[b.status] || a.code.localeCompare(b.code));
  return { rows, clients, errors, totalsOnly: !!advice.totalsOnly };
}
