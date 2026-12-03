(() => {
const C = window.HABIT_CONFIG;
const sb = supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true } });
const $ = id => document.getElementById(id);
const WD = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
let cats = [], habits = [], checks = new Map(); // key habitId|date -> bool
let sel = null, view = 'today';

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse = s => { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate()+n); return ymd(d); };
const today = () => ymd(new Date());
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

const isSched = (h, date) => h.active && h.start_date <= date && h.days.includes(parse(date).getDay());
const isDone = (h, date) => checks.get(h.id + '|' + date) === true;
function stat(date, catId) {
  let t = 0, d = 0;
  for (const h of habits) if ((!catId || h.category_id === catId) && isSched(h, date)) { t++; if (isDone(h, date)) d++; }
  return { t, d, p: t ? d / t : 0 };
}

async function load() {
  const [c, h, k] = await Promise.all([
    sb.from('categories').select('*').order('sort'),
    sb.from('habits').select('*').order('sort'),
    sb.from('checkins').select('habit_id,date,done').limit(20000)
  ]);
  const err = c.error || h.error || k.error;
  if (err) throw err;
  cats = c.data; habits = h.data;
  checks = new Map(k.data.map(r => [r.habit_id + '|' + r.date, r.done]));
}

/* ---------- Today view ---------- */
function renderStrip() {
  const t = today(), el = $('strip');
  let html = '';
  for (let i = -60; i <= 2; i++) {
    const d = addDays(t, i), s = stat(d);
    html += `<button class="day ${d===sel?'sel':''} ${d===t?'today':''}" data-d="${d}"><div class="w">${WD[parse(d).getDay()]}</div><div class="n">${parse(d).getDate()}</div><div class="dot"><i style="width:${Math.round(s.p*100)}%"></i></div></button>`;
  }
  el.innerHTML = html;
  const cur = el.querySelector('.sel'); if (cur) cur.scrollIntoView({ inline: 'center', block: 'nearest' });
}
function ring(r, color, p) {
  const c = 2 * Math.PI * r;
  return `<circle cx="110" cy="110" r="${r}" stroke="${color}" stroke-opacity=".2" stroke-width="12"/>` +
    `<circle class="arc" cx="110" cy="110" r="${r}" stroke="${color}" stroke-width="12" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.min(p, 1))}" ${p<=0?'opacity="0"':''}/>`;
}
function renderToday() {
  const t = today(), s = stat(sel);
  $('title').textContent = sel === t ? 'Today' : sel === addDays(t,-1) ? 'Yesterday' : WD[parse(sel).getDay()];
  $('sub').textContent = parse(sel).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  $('bigpct').textContent = Math.round(s.p * 100) + '%';
  $('bigsub').textContent = s.t ? `${s.d} of ${s.t} done` : 'nothing scheduled';
  let svg = ring(100, '#30d158', s.p);
  const shown = cats.filter(c => habits.some(h => h.category_id === c.id && h.active));
  shown.forEach((c, i) => { svg += ring(84 - i * 14, c.color, stat(sel, c.id).p); });
  $('rings').innerHTML = svg;
  $('legend').innerHTML = `<span><i style="background:#30d158"></i>Overall ${Math.round(s.p*100)}%</span>` +
    shown.map(c => `<span><i style="background:${c.color}"></i>${esc(c.name.split(' and ')[0])} ${Math.round(stat(sel, c.id).p*100)}%</span>`).join('');
  $('cats').innerHTML = shown.map(c => {
    const hs = habits.filter(h => h.category_id === c.id && isSched(h, sel));
    const cs = stat(sel, c.id);
    if (!hs.length) return `<div class="cat"><h3><span>${c.emoji} ${esc(c.name)}</span><span class="muted">rest day</span></h3></div>`;
    return `<div class="cat" style="--c:${c.color}"><h3><span>${c.emoji} ${esc(c.name)}</span><span class="muted">${cs.d}/${cs.t}</span></h3>` +
      hs.map(h => `<div class="habit ${isDone(h, sel)?'done':''}" data-h="${h.id}" role="checkbox" aria-checked="${isDone(h, sel)}"><div class="box">${isDone(h, sel)?'✓':''}</div><div class="name">${h.emoji||''} ${esc(h.name)}</div></div>`).join('') + '</div>';
  }).join('');
}
async function toggle(hid) {
  const key = hid + '|' + sel, nv = !(checks.get(key) === true);
  checks.set(key, nv); renderAll();
  const { error } = await sb.from('checkins').upsert({ habit_id: hid, date: sel, done: nv, updated_at: new Date().toISOString() }, { onConflict: 'habit_id,date' });
  if (error) { checks.set(key, !nv); renderAll(); alert('Could not save: ' + error.message); }
}

/* ---------- History view ---------- */
function streaks(h) {
  const t = today(); let cur = 0, best = 0, run = 0;
  const start = h.start_date;
  for (let d = start; d <= t; d = addDays(d, 1)) {
    if (!isSched(h, d)) continue;
    if (isDone(h, d)) { run++; best = Math.max(best, run); }
    else if (d !== t) run = 0;
  }
  // current: walk back from today
  for (let d = t, n = 0; d >= start && n < 800; d = addDays(d, -1), n++) {
    if (!isSched(h, d)) continue;
    if (isDone(h, d)) cur++; else if (d !== t) break;
  }
  return { cur, best };
}
function overallStreaks() {
  const t = today(); let cur = 0, best = 0, run = 0;
  const first = habits.reduce((m, h) => h.start_date < m ? h.start_date : m, t);
  for (let d = first; d <= t; d = addDays(d, 1)) {
    const s = stat(d);
    if (!s.t) continue;
    if (s.p >= C.goodDay) { run++; best = Math.max(best, run); } else if (d !== t) run = 0;
  }
  for (let d = t, n = 0; d >= first && n < 800; d = addDays(d, -1), n++) {
    const s = stat(d); if (!s.t) continue;
    if (s.p >= C.goodDay) cur++; else if (d !== t) break;
  }
  return { cur, best };
}
function renderHist() {
  const t = today(), days = Array.from({ length: 30 }, (_, i) => addDays(t, i - 29));
  const st = days.map(d => stat(d)), tot = st.reduce((a, s) => a + s.t, 0), dn = st.reduce((a, s) => a + s.d, 0);
  const os = overallStreaks();
  $('histStats').innerHTML = `<div class="card"><b>${tot ? Math.round(dn/tot*100) : 0}%</b><span class="muted">30-day avg</span></div><div class="card"><b>${os.cur}🔥</b><span class="muted">streak (≥${Math.round(C.goodDay*100)}% days)</span></div><div class="card"><b>${os.best}</b><span class="muted">best streak</span></div>`;
  $('bars').innerHTML = days.map((d, i) => { const h = st[i].p * 100; return `<rect x="${i*11+1}" y="${110-h}" width="9" height="${Math.max(h,1)}" rx="2" fill="${st[i].t?'#30d158':'#3a3a3c'}" opacity="${st[i].t?0.35+0.65*st[i].p:1}"/>`; }).join('') +
    `<line x1="0" x2="330" y1="${110-C.goodDay*100}" y2="${110-C.goodDay*100}" stroke="#8e8e93" stroke-dasharray="3 3" stroke-width=".7"/>`;
  const catRows = cats.map(c => { let T = 0, D = 0; days.forEach(d => { const s = stat(d, c.id); T += s.t; D += s.d; }); const p = T ? Math.round(D/T*100) : 0;
    return `<div class="hrow"><div class="top"><span>${c.emoji} ${esc(c.name)}</span><b>${p}%</b></div><div class="pbar"><i style="width:${p}%;background:${c.color}"></i></div></div>`; });
  $('histCats').innerHTML = catRows.join('');
  const ord = h => cats.findIndex(c => c.id === h.category_id) * 1000 + h.sort;
  $('histHabits').innerHTML = habits.filter(h => h.active).sort((x, y) => ord(x) - ord(y)).map(h => {
    let T = 0, D = 0; const cells = days.map(d => { if (!isSched(h, d)) return '<i></i>'; T++; if (isDone(h, d)) { D++; return '<i class="on"></i>'; } return '<i class="miss"></i>'; }).join('');
    const sk = streaks(h), c = cats.find(c => c.id === h.category_id);
    return `<div class="hrow"><div class="top"><span>${h.emoji||''} ${esc(h.name)}</span><b>${T ? Math.round(D/T*100) : 0}%</b></div><div class="meta">${esc(c?.name||'')} · streak ${sk.cur} · best ${sk.best} · ${D}/${T} in 30 days</div><div class="mini">${cells}</div></div>`;
  }).join('');
}

/* ---------- Settings ---------- */
let newDays = [0,1,2,3,4,5,6];
function renderSheet() {
  $('manageList').innerHTML = habits.map(h => `<div class="mrow"><span>${h.emoji||''} ${esc(h.name)} <span class="muted">${h.days.length===7?'daily':h.days.map(d=>WD[d][0]+WD[d][1]).join(' ')}</span>${h.active?'':' <span class="muted">(archived)</span>'}</span><button class="ghost" data-arch="${h.id}">${h.active?'Archive':'Restore'}</button></div>`).join('');
  $('newCat').innerHTML = cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  $('newDays').innerHTML = WD.map((w, i) => `<button type="button" data-wd="${i}" class="${newDays.includes(i)?'on':''}">${w[0]}${w[1]}</button>`).join('');
}
async function csv() {
  const t = today(), rows = [['date','category','habit','done']];
  for (const h of habits) { const c = cats.find(c => c.id === h.category_id);
    for (let d = h.start_date; d <= t; d = addDays(d, 1)) if (isSched(h, d)) rows.push([d, c.name, h.name, isDone(h, d) ? 1 : 0]); }
  rows.sort((a, b) => a[0] === 'date' ? -1 : b[0] === 'date' ? 1 : a[0].localeCompare(b[0]));
  const blob = new Blob([rows.map(r => r.map(x => `"${String(x).replace(/"/g,'""')}"`).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'habit-data.csv'; a.click();
}

function renderAll() { renderStrip(); renderToday(); if (view === 'hist') renderHist(); }
function setView(v) {
  view = v; $('viewToday').hidden = v !== 'today'; $('viewHist').hidden = v !== 'hist';
  $('tabToday').classList.toggle('on', v === 'today'); $('tabHist').classList.toggle('on', v === 'hist');
  if (v === 'hist') renderHist();
}
async function start() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { $('login').hidden = false; $('main').hidden = true; return; }
  $('login').hidden = true;
  try { await load(); } catch (e) { $('main').hidden = false; $('sub').textContent = 'Could not load: ' + e.message; return; }
  sel = sel || today(); $('main').hidden = false; renderAll();
}

$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: C.email, password: $('pass').value.trim() });
  if (error) { $('loginErr').textContent = 'That passphrase did not work.'; return; }
  $('pass').value = ''; start();
};
$('strip').onclick = e => { const b = e.target.closest('.day'); if (b) { sel = b.dataset.d; renderAll(); } };
$('cats').onclick = e => { const h = e.target.closest('.habit'); if (h) toggle(h.dataset.h); };
$('tabToday').onclick = () => setView('today');
$('tabHist').onclick = () => setView('hist');
$('btnMenu').onclick = () => { renderSheet(); $('sheetMsg').textContent = ''; $('sheet').hidden = false; };
$('closeSheet').onclick = () => { $('sheet').hidden = true; renderAll(); };
$('newDays').onclick = e => { const b = e.target.closest('[data-wd]'); if (!b) return; const i = +b.dataset.wd; newDays = newDays.includes(i) ? newDays.filter(x => x !== i) : [...newDays, i].sort(); renderSheet(); };
$('manageList').onclick = async e => { const b = e.target.closest('[data-arch]'); if (!b) return; const h = habits.find(h => h.id === b.dataset.arch);
  const { error } = await sb.from('habits').update({ active: !h.active }).eq('id', h.id); if (error) return alert(error.message); h.active = !h.active; renderSheet(); };
$('addForm').onsubmit = async e => { e.preventDefault(); if (!newDays.length) return alert('Pick at least one day');
  const cid = $('newCat').value, sort = Math.max(0, ...habits.filter(h => h.category_id === cid).map(h => h.sort)) + 1;
  const { data, error } = await sb.from('habits').insert({ category_id: cid, name: $('newName').value.trim(), emoji: $('newEmoji').value.trim(), days: newDays, sort, start_date: today() }).select().single();
  if (error) return alert(error.message); habits.push(data); $('newName').value = ''; $('newEmoji').value = ''; renderSheet(); $('sheetMsg').textContent = 'Added.'; };
$('btnCsv').onclick = csv;
$('pwForm').onsubmit = async e => { e.preventDefault(); const { error } = await sb.auth.updateUser({ password: $('newPass').value.trim() });
  $('sheetMsg').textContent = error ? error.message : 'Passphrase changed. Other devices will ask for the new one.'; $('newPass').value = ''; };
$('btnOut').onclick = async () => { await sb.auth.signOut(); location.reload(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('main').hidden) load().then(() => { if (sel === null) sel = today(); renderAll(); }).catch(() => {}); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
start();
})();
