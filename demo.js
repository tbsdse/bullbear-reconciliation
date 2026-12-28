const SETS = {
  demoOut: ['#files', ['payout-cdbl.csv', 'payout-list.csv', 'payout-dpa8.csv']],
  demoNet: ['#nFiles', ['netting-list.csv', 'netting-advice.csv', 'netting-payin.csv', 'netting-details.csv']]
};
for (const [id, [input, names]] of Object.entries(SETS)) document.getElementById(id).onclick = async () => {
  const dt = new DataTransfer();
  for (const n of names) dt.items.add(new File([await (await fetch('./sample/' + n)).text()], n));
  const el = document.querySelector(input);
  el.files = dt.files; el.dispatchEvent(new Event('change'));
};
