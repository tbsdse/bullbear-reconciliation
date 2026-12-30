import { parseCSV } from './csv.js?v=16';
import * as pdfjs from './lib/pdf.min.mjs';
import { readLines, detectType, parseCDBL, parsePayout, parseDPA8, reconcile } from './recon.js?v=16';
pdfjs.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.mjs';

const $ = s => document.querySelector(s);
const TYPES = { cdbl: ['CDBL', parseCDBL], payout: ['ListOfPayOut', parsePayout], dpa8: ['DPA8', parseDPA8] };
let data = {}, result = [], notes = [], run = 0;
const fmt = n => n.toLocaleString('en-US');

function el(tag, text, cls) {
  const e = document.createElement(tag);
  e.textContent = text; if (cls) e.className = cls;
  return e;
}
const message = (text, cls) => $('#messages').append(el('div', text, 'msg ' + cls));

function reset() {
  run++; data = {}; result = []; notes = [];
  $('#files').value = ''; $('#status').replaceChildren(); $('#messages').replaceChildren(); $('#result').hidden = true;
}

async function load(files) {
  reset();
  // অন্য মেনুর আগের ফলাফলও মুছে ফেলা হয়
  $('#nStatus').replaceChildren(); $('#nMessages').replaceChildren(); $('#nResult').hidden = true;
  $('#search').value = ''; $('#onlyBad').checked = false;
  const mine = run;
  for (const f of files) {
    try {
      if (/\.csv$/i.test(f.name)) {
        const c = parseCSV(await f.text());
        if (mine !== run) return;
        if (!c || !TYPES[c.type]) { message(`${f.name}: CSV-এর কলাম মিলছে না`, 'err'); continue; }
        if (data[c.type]) { message(`${TYPES[c.type][0]} ফাইল দুইবার দেওয়া হয়েছে`, 'err'); return; }
        data[c.type] = c.data;
        $('#status').append(el('li', `✔ ${TYPES[c.type][0]}: ${f.name} (${c.data.rows.length} সারি)`));
        continue;
      }
      const lines = await readLines(pdfjs, new Uint8Array(await f.arrayBuffer()));
      if (mine !== run) return;
      const type = detectType(lines);
      if (!type) { message(`${f.name}: ফাইলটি চেনা যায়নি`, 'err'); continue; }
      if (data[type]) { message(`${TYPES[type][0]} ফাইল দুইবার দেওয়া হয়েছে`, 'err'); return; }
      data[type] = TYPES[type][1](lines);
      $('#status').append(el('li', `✔ ${TYPES[type][0]}: ${f.name} (${data[type].rows.length} সারি)`));
    } catch (e) { message(`${f.name}: পড়া যায়নি (${e.message})`, 'err'); }
  }
  const missing = Object.keys(TYPES).filter(k => !data[k]);
  if (missing.length) return message('বাকি আছে: ' + missing.map(k => TYPES[k][0]).join(', ') + '। তিনটি ফাইল একসাথে দিন।', 'err');
  show();
}

function show() {
  const { cdbl, payout, dpa8 } = data;
  const errors = [...cdbl.errors, ...payout.errors, ...dpa8.errors];
  for (const [k, v] of Object.entries(data)) if (!v.rows.length) errors.push(`${TYPES[k][0]}: কোনো ডাটা পাওয়া যায়নি`);
  const dates = [cdbl.date, payout.date, dpa8.date];
  if (dates.some(d => !d) || new Set(dates).size > 1)
    errors.push(`তারিখ যাচাই করুন — CDBL: ${cdbl.date ?? '?'}, ListOfPayOut: ${payout.date ?? '?'}, DPA8: ${dpa8.date ?? [...dpa8.dates].join('/')}`);
  const bos = new Set([...cdbl.bo, ...dpa8.bo]);
  if (bos.size !== 1) errors.push(`একাধিক বা অজানা BO ID (${[...bos].join(', ')}) — হিসাব ISIN অনুযায়ী যোগ করা হয়েছে`);
  notes = errors;
  result = reconcile(cdbl, payout, dpa8);
  errors.forEach(e => message(e, 'warn'));
  const bad = result.filter(r => !r.ok).length;
  if (bad) message(`${bad} টি ISIN মিলছে না`, 'err');
  else if (errors.length) message('সংখ্যা মিলেছে, তবে উপরের সতর্কতাগুলো যাচাই না করা পর্যন্ত চূড়ান্ত ধরবেন না', 'warn');
  else message(`সব ${result.length} টি ISIN মিলেছে ✔`, 'good');
  $('#cards').replaceChildren(...[
    ['CDBL Free Balance', fmt(total('cdbl'))], ['ListOfPayOut Quantity', fmt(total('payout'))],
    ['DPA8 Pay Out Qty', fmt(total('dpa8'))], ['Matched / Mismatch', `${result.length - bad} / ${bad}`]
  ].map(([t, v]) => { const c = el('div', t, 'card'); c.append(el('b', v)); return c; }));
  $('#result').hidden = false;
  table();
}
const total = k => result.reduce((s, r) => s + r[k], 0);

function table() {
  const q = $('#search').value.toLowerCase();
  const rows = result.filter(r => (!$('#onlyBad').checked || !r.ok) && (r.isin + ' ' + r.name).toLowerCase().includes(q));
  $('tbody').replaceChildren(...rows.map((r, i) => {
    const tr = el('tr', '', r.ok ? '' : 'bad');
    tr.append(el('td', i + 1), el('td', r.isin), el('td', r.name),
      ...[r.cdbl, r.payout, r.dpa8].map(n => el('td', fmt(n), 'n')), el('td', r.ok ? 'Matched' : 'Mismatch'));
    return tr;
  }));
  const tr = el('tr', ''), label = el('td', 'সর্বমোট (সব ISIN)'); label.colSpan = 3;
  tr.append(label, ...['cdbl', 'payout', 'dpa8'].map(k => el('td', fmt(total(k)), 'n')), el('td', ''));
  $('tfoot').replaceChildren(tr);
}

async function excel() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Reconciliation', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [['SL', 6], ['ISIN', 17], ['Security Name', 30], ['CDBL Free Balance', 19], ['ListOfPayOut Quantity', 22], ['DPA8 Pay Out Qty', 18], ['Status', 12]]
    .map(([header, width]) => ({ header, width }));
  result.forEach((r, i) => ws.addRow([i + 1, r.isin, r.name, r.cdbl, r.payout, r.dpa8, r.ok ? 'Matched' : 'Mismatch']));
  const last = result.length + 1;
  const t = ws.addRow(['', '', 'TOTAL']);
  ['D', 'E', 'F'].forEach((c, i) => t.getCell(c).value = { formula: `SUM(${c}2:${c}${last})`, result: total(['cdbl', 'payout', 'dpa8'][i]) });
  ['D', 'E', 'F'].forEach(c => ws.getColumn(c).numFmt = '#,##0');
  ws.getRow(1).font = t.font = { bold: true };
  if (notes.length) { const n = wb.addWorksheet('Warnings'); n.getColumn(1).width = 90; notes.forEach(x => n.addRow([x])); }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()]));
  a.download = `${data.payout.date ?? 'PayOut'} Reconciliation.xlsx`;
  a.click(); URL.revokeObjectURL(a.href);
}

$('#files').onchange = e => load([...e.target.files]);
const drop = $('#drop');
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); load([...e.dataTransfer.files]); };
$('#search').oninput = table; $('#onlyBad').onchange = table;
$('#excel').onclick = excel; $('#print').onclick = () => print(); $('#reset').onclick = reset;

const PAGES = { navOut: '#pagePayOut', navIn: '#pagePayIn', navNet: '#pageNet' };
for (const id in PAGES) $('#' + id).onclick = () => {
  for (const k in PAGES) { $(PAGES[k]).hidden = k !== id; $('#' + k).classList.toggle('on', k === id); }
};
