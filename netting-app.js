import { parseCSV } from './csv.js?v=16';
import * as pdfjs from './lib/pdf.min.mjs';
import { readLines } from './recon.js?v=16';
import { parseList, detectNettingType, parseAdvice, parseSummary, parseDetails, reconcileNetting } from './netting.js?v=16';
pdfjs.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.mjs';

const $ = s => document.querySelector(s);
const TYPES = { advice: ['Seller Net Advice', parseAdvice], summary: ['ListOfPayIn', parseSummary], details: ['Details ListOfPayIn', parseDetails] };
let out = null, run = 0;
const fmt = n => n.toLocaleString('en-US');
function el(tag, text, cls) { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; }
const message = (t, c) => $('#nMessages').append(el('div', t, 'msg ' + c));
const row = (values, cls) => { const tr = el('tr', '', cls); values.forEach(v => tr.append(typeof v === 'number' ? el('td', fmt(v), 'n') : el('td', v))); return tr; };

// আগের সংস্করণে সংরক্ষিত তালিকা মুছে ফেলা হয়; এখন কোনো ডাটা রাখা হয় না
try { localStorage.removeItem('nettingList'); } catch {}

async function load(files) {
  const mine = ++run; out = null;
  $('#reset').click(); // Pay Out মেনুর আগের ফলাফল মুছে ফেলা
  $('#nStatus').replaceChildren(); $('#nMessages').replaceChildren(); $('#nResult').hidden = true;
  const data = {}; let csv = null, csvName = '';
  for (const f of files) {
    try {
      if (/\.(csv|txt)$/i.test(f.name)) {
        const t = await f.text(), c = parseCSV(t);
        if (!c) { csv = t; csvName = f.name; continue; }
        if (!TYPES[c.type] || data[c.type]) { message(`${f.name}: এই ফাইলটি এখানে চলবে না বা দুইবার দেওয়া হয়েছে`, 'err'); return; }
        data[c.type] = c.data;
        $('#nStatus').append(el('li', `✔ ${TYPES[c.type][0]}: ${f.name} (${c.data.rows.length} সারি)`));
        continue;
      }
      const lines = await readLines(pdfjs, new Uint8Array(await f.arrayBuffer()));
      const type = detectNettingType(lines);
      if (!type) { message(`${f.name}: ফাইলটি চেনা যায়নি`, 'err'); return; }
      if (data[type]) { message(`${TYPES[type][0]} ফাইল দুইবার দেওয়া হয়েছে`, 'err'); return; }
      data[type] = TYPES[type][1](lines);
      $('#nStatus').append(el('li', `✔ ${TYPES[type][0]}: ${f.name} (${data[type].rows.length} সারি)`));
    } catch (e) { message(`${f.name}: পড়া যায়নি (${e.message})`, 'err'); return; }
  }
  if (mine !== run) return;
  const text = csv;
  const missing = Object.keys(TYPES).filter(k => !data[k]).map(k => TYPES[k][0]);
  if (!text) missing.unshift('Netting share list (CSV)');
  if (missing.length) return message('বাকি আছে: ' + missing.join(', ') + '। সব ফাইল একসাথে দিন।', 'err');
  const list = parseList(text);
  if (!list.rows.length) return message('Netting share list-এ কোনো শেয়ার পাওয়া যায়নি', 'err');
  $('#nStatus').append(el('li', `✔ Netting list: ${csvName} (${list.rows.length} শেয়ার)`));

  out = reconcileNetting(list, data.advice, data.summary, data.details);
  const dates = [data.advice.date, data.summary.date, data.details.date];
  if (dates.some(d => !d) || new Set(dates).size > 1) out.errors.push('তিনটি ফাইলের তারিখ যাচাই করুন: ' + dates.map(d => d ?? '?').join(' / '));
  for (const k in data) if (!data[k].rows.length) out.errors.push(`${TYPES[k][0]}: কোনো ডাটা পাওয়া যায়নি`);
  out.date = data.advice.date;
  out.errors.forEach(e => message(e, 'warn'));
  if (out.totalsOnly) message('এই Advice-এ Client ID নেই, তাই শুধু শেয়ার অনুযায়ী মিলানো হয়েছে। Client অনুযায়ী যাচাইয়ের জন্য Seller Net Client Advice দিন।', 'warn');
  $('#nClientBox').hidden = out.totalsOnly;
  const count = s => out.rows.filter(r => r.status === s).length;
  if (count('Mismatch')) message(`${count('Mismatch')} টি Netting শেয়ার মিলছে না`, 'err');
  else if (out.errors.length) message('উপরের সতর্কতাগুলো যাচাই না করা পর্যন্ত চূড়ান্ত ধরবেন না', 'warn');
  else message('সব Netting শেয়ার মিলেছে ✔', 'good');
  const total = k => out.rows.reduce((s, r) => s + r[k], 0);
  $('#nCards').replaceChildren(...[['Advice Pay Qty', fmt(total('advice'))], ['ListOfPayIn Qty', fmt(total('summary'))], ['Details Qty', fmt(total('details'))],
    ['Matched / Mismatch / No Pay In', `${count('Matched')} / ${count('Mismatch')} / ${count('No Pay In')}`]]
    .map(([t, v]) => { const c = el('div', t, 'card'); c.append(el('b', v)); return c; }));
  $('#nShares tbody').replaceChildren(...out.rows.map((r, i) => row([String(i + 1), r.code, r.name, r.advice, r.summary, r.details, r.status], r.ok ? '' : 'bad')));
  $('#nClients tbody').replaceChildren(...out.clients.map(c => row([c.client, c.investor, c.code, c.advice, c.details, c.ok ? 'Matched' : 'Mismatch'], c.ok ? '' : 'bad')));
  $('#nResult').hidden = false;
}

async function excel() {
  const wb = new ExcelJS.Workbook();
  const sheet = (title, cols, rows) => {
    const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map(([header, width]) => ({ header, width, style: { numFmt: '#,##0' } }));
    ws.addRows(rows); ws.getRow(1).font = { bold: true };
  };
  sheet('Netting Shares', [['Code', 16], ['Name', 46], ['Advice Pay Qty', 16], ['ListOfPayIn Qty', 17], ['Details Qty', 14], ['Status', 12]],
    out.rows.map(r => [r.code, r.name, r.advice, r.summary, r.details, r.status]));
  if (!out.totalsOnly) sheet('Client Wise', [['Client ID', 11], ['Name', 34], ['Instrument', 16], ['Advice Pay Qty', 16], ['Details Qty', 14], ['Status', 12]],
    out.clients.map(c => [c.client, c.investor, c.code, c.advice, c.details, c.ok ? 'Matched' : 'Mismatch']));
  const warnings = out.totalsOnly ? [...out.errors, 'Client অনুযায়ী যাচাই হয়নি (Advice-এ Client ID নেই)'] : out.errors;
  if (warnings.length) sheet('Warnings', [['Warning', 100]], warnings.map(e => [e]));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()]));
  a.download = `${out.date ?? ''} Scrip Netting Reconciliation.xlsx`;
  a.click(); URL.revokeObjectURL(a.href);
}

$('#nFiles').onchange = e => { load([...e.target.files]); e.target.value = ''; };
const drop = $('#nDrop');
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); load([...e.dataTransfer.files]); };
$('#nExcel').onclick = excel; $('#nPrint').onclick = () => print();
