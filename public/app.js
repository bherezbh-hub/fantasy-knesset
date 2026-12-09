// קואליציית 61 — אפליקציה בעמוד אחד (hash routing)
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => (+n || 0).toLocaleString('he-IL', { maximumFractionDigits: 1 });
const f1 = n => Number.isInteger(+n) ? +n : (+n).toFixed(1);
const short = f => (f || '').replace(/ בהנהגת.*| בראשות.*| עם איזנקוט.*| - רע"מ/, '').replace('התאחדות הספרדים העולמית שומרי תורה', 'ש״ס').replace('הרשימה הערבית המאוחדת', 'רע״מ');
const initials = n => (n || '?').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('');
const av = (name, pic) => pic ? `<img src="${esc(pic)}" alt="" referrerpolicy="no-referrer">` : `<span class="av">${esc(initials(name))}</span>`;
const dt = s => s ? new Date(s).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const dd = s => s ? new Date(s + (s.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '';
const STATUS = { setup: 'לפני דראפט', drafting: 'דראפט', season: 'עונה', done: 'הסתיימה' };
const STAGE = { prelim: 'טרומית', first: 'ראשונה', third: 'שלישית' };
const app = $('#app');
let ME = null, GCID = '', timer = null, CATS = [];

function toast(m) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', 3000); }
async function api(path, body) {
  const r = await fetch('/api' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401) { ME = null; } throw new Error(j.error || 'שגיאה'); }
  return j;
}
const act = async (path, body, msg) => { try { const r = await api(path, body || {}); if (msg) toast(msg); return r; } catch (e) { toast(e.message); throw e; } };

// ---------- auth ----------
async function loadMe() { const m = await api('/me'); ME = m.user; GCID = m.google_client_id; renderWho(); return m; }
function renderWho() {
  $('#who').innerHTML = ME ? `${ME.is_super ? '<a href="#/admin" style="color:#fff">ניהול מערכת</a>' : ''}<span class="hide-sm">${esc(ME.name)}</span>${av(ME.name, ME.picture)}<button id="logout">יציאה</button>` : '';
  $('#logout')?.addEventListener('click', async () => { await api('/auth/logout', {}); ME = null; location.hash = '#/'; route(); });
}
function googleButton(el) {
  if (!GCID) { el.innerHTML = `<p class="small">התחברות Google עוד לא הוגדרה בשרת.</p>`; return; }
  const go = () => {
    google.accounts.id.initialize({ client_id: GCID, callback: async r => { try { await api('/auth/google', { credential: r.credential }); await loadMe(); route(); } catch (e) { toast(e.message); } } });
    google.accounts.id.renderButton(el, { theme: 'filled_blue', size: 'large', text: 'signin_with', shape: 'pill', locale: 'he' });
  };
  window.google?.accounts ? go() : setTimeout(() => googleButton(el), 300);
}

// ---------- router ----------
async function route() {
  clearInterval(timer); timer = null;
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  try {
    if (!parts.length) return home();
    if (parts[0] === 'join') return join(parts[1]);
    if (parts[0] === 'admin') return admin(parts[1] || 'overview');
    if (parts[0] === 'login-key') return keyLogin();
    if (parts[0] === 'l') return league(parts[1], parts[2] || 'home', parts[3], parts[4]);
    home();
  } catch (e) { app.innerHTML = `<div class="card"><div class="bd">${esc(e.message)}</div></div>`; }
}
addEventListener('hashchange', route);
function setNav(items) {
  const n = $('#lnav'); n.hidden = !items;
  if (items) n.innerHTML = items.map(i => `<a href="${i.href}" class="${i.cls || ''}${i.on ? ' on' : ''}">${i.html}</a>`).join('');
}
const needLogin = () => { app.innerHTML = `<div class="card"><div class="hd"><h2>צריך להתחבר</h2></div><div class="bd"><div id="gbtn"></div></div></div>`; googleButton($('#gbtn')); };

// ---------- בית ----------
async function home() {
  setNav(null);
  const m = await loadMe();
  const board = Array.from({ length: 120 }, (_, i) => `<i class="${i < 61 ? 'y' : (i < 102 ? 'n' : '')}"></i>`).join('');
  app.innerHTML = `
  <section class="hero"><div>
    <h1>קואליציית 61</h1>
    <p>פנטזי פוליטיקה ישראלית. בוחרים 12 חברי כנסת בדראפט, ומתחרים לפי מה שהם באמת עושים: הצבעות, שעות במשכן, ועדות, הצעות חוק ושאילתות. כל הנתונים מהכנסת.</p>
    <div id="gbtn" style="margin-top:14px"></div>
  </div><div class="board" aria-hidden="true">${board}</div></section>
  <div id="mine" style="margin-top:18px"></div>`;
  if (!ME) { googleButton($('#gbtn')); $('#mine').innerHTML = '<p class="small muted" style="text-align:center"><a href="#/login-key">כניסת מנהל מערכת</a></p>'; return; }
  $('#gbtn').innerHTML = `<button class="btn" style="background:#fff;color:var(--blue)" id="newBtn">+ ליגה חדשה</button>`;
  $('#mine').innerHTML = `
  <div class="grid g2">
    <div class="card"><div class="hd"><h2>הליגות שלי</h2></div><div class="bd">
      ${m.leagues.length ? `<div class="lgcards">${m.leagues.map(l => `<a class="lgcard" href="#/l/${l.id}"><b>${esc(l.name)}</b><div class="small muted">${esc(l.team_name)}</div>
        <div class="row small" style="margin-top:8px"><span class="pill ${l.status === 'season' ? 'g' : l.status === 'drafting' ? 'r' : 'b'}">${STATUS[l.status]}</span>
        <span class="muted">${l.n_teams}/${l.max_teams} קבוצות</span>${l.rank ? `<span class="sp"></span><b>מקום ${l.rank}</b>` : ''}</div></a>`).join('')}</div>`
        : '<p class="muted">עוד אין לך ליגות. פתח/י ליגה חדשה או הצטרף/י עם קישור הזמנה מחבר.</p>'}
    </div></div>
    <div class="card" id="create"><div class="hd"><h2>ליגה חדשה</h2></div><div class="bd">
      <form id="cf" class="grid">
        <label class="fld">שם הליגה<input name="name" required maxlength="60" placeholder="למשל: ליגת החבר׳ה"></label>
        <label class="fld">שם הקבוצה שלך<input name="team_name" maxlength="40"></label>
        <div class="form">
          <label class="fld">תחילת העונה<input name="season_start" type="date" value="2026-11-10" required></label>
          <label class="fld">מספר קבוצות<select name="max_teams"><option>10</option><option>11</option><option selected>12</option></select></label>
          <label class="fld">סוג דראפט<select name="draft_type"><option value="live">חי (עם שעון)</option><option value="offline">אופליין (כל אחד בזמנו)</option></select></label>
        </div>
        <button class="btn">לפתוח ליגה</button>
        <p class="small muted">אחרי הפתיחה תקבל/י קישור הזמנה לשלוח לחברים. 10–12 משתתפים.</p>
      </form>
    </div></div>
  </div>`;
  $('#newBtn').addEventListener('click', () => { $('#create').scrollIntoView({ behavior: 'smooth' }); $('#cf [name=name]').focus(); });
  $('#cf').addEventListener('submit', async e => { e.preventDefault(); const r = await act('/leagues', Object.fromEntries(new FormData(e.target))); location.hash = `#/l/${r.id}/settings`; });
}

// ---------- הצטרפות ----------
async function join(code) {
  setNav(null); await loadMe();
  let info; try { info = await api('/invite/' + code); } catch (e) { app.innerHTML = `<div class="card"><div class="bd">${esc(e.message)}</div></div>`; return; }
  app.innerHTML = `<div class="card" style="max-width:520px;margin:auto"><div class="hd"><h2>הזמנה ל${esc(info.name)}</h2></div><div class="bd grid">
    <p>${esc(info.owner)} מזמין/ה אותך לליגת קואליציית 61. ${info.teams}/${info.max_teams} קבוצות כבר בפנים.</p>
    ${info.status !== 'setup' ? '<p class="pill r">הדראפט כבר התחיל — אי אפשר להצטרף</p>' : ME ? `<form id="jf" class="grid"><label class="fld">שם הקבוצה שלך<input name="team_name" maxlength="40" required></label><button class="btn">להצטרף</button></form>` : '<div id="gbtn"></div><p class="small muted">התחבר/י כדי להצטרף.</p>'}
  </div></div>`;
  if (!ME && info.status === 'setup') googleButton($('#gbtn'));
  $('#jf')?.addEventListener('submit', async e => { e.preventDefault(); const r = await act(`/invite/${code}/join`, Object.fromEntries(new FormData(e.target))); location.hash = `#/l/${r.id}`; });
}

// ---------- ליגה ----------
async function league(id, tab, arg, arg2) {
  if (!ME) { await loadMe(); if (!ME) return needLogin(); }
  const V = await api('/l/' + id); CATS = V.cats;
  const L = V.league, base = `#/l/${id}`;
  const tabs = [['home', 'ליגה'], ['team', 'הקבוצה שלי'], ['players', 'ח״כים'], ['draft', 'דראפט'], ['trades', 'טריידים'], ...(V.me.commish ? [['settings', 'הגדרות']] : [])];
  setNav([{ href: base, html: esc(L.name), cls: 'lname' }, ...tabs.map(([k, n]) => ({
    href: k === 'team' ? (V.me.team_id ? `${base}/team/${V.me.team_id}` : base) : `${base}/${k}`,
    html: esc(n) + (k === 'trades' && V.pending_trades ? `<span class="badge">${V.pending_trades}</span>` : '') + (k === 'draft' && L.status === 'drafting' ? ' <span class="badge" style="background:var(--green)">חי</span>' : ''),
    on: tab === k || (k === 'team' && tab === 'team' && +arg === V.me.team_id) }))]);
  const P = { home: leagueHome, team: teamPage, players: playersPage, mk: mkPage, draft: draftPage, trades: tradesPage, settings: settingsPage }[tab] || leagueHome;
  return P(V, arg, arg2);
}
const catHead = (live, key = 'short') => CATS.map(([c, n, s]) => `<th class="n${live.includes(c) ? '' : ' wait'}" title="${esc(n)}">${esc(key === 'short' ? s : n)}</th>`).join('');

function leagueHome(V) {
  const L = V.league, S = V.standings, live = S.live;
  const banner = L.status === 'setup' ? `<div class="card"><div class="bd row"><span class="pill b">לפני דראפט</span><span>${V.teams.length}/${L.max_teams} קבוצות. ${L.draft_type === 'live' ? (L.draft_time ? `דראפט חי ב-${dt(L.draft_time)}` : 'מועד הדראפט עוד לא נקבע') : 'דראפט אופליין'}</span><span class="sp"></span>
      ${V.me.commish ? `<a class="btn sm" href="#/l/${L.id}/settings">הזמנה והגדרות</a>` : ''}</div></div>`
    : L.status === 'drafting' ? `<div class="card"><div class="bd row"><span class="pill r">הדראפט רץ</span><span class="sp"></span><a class="btn sm g" href="#/l/${L.id}/draft">לחדר הדראפט</a></div></div>` : '';
  app.innerHTML = `<div class="grid">${banner}
  <div class="grid g2">
    <div class="card"><div class="hd"><h2>טבלה</h2><span class="small muted">רוטו · ${live.length} קטגוריות פעילות · מקס׳ ${live.length * V.teams.length}</span></div>
      <div class="bd flush tw"><table><thead><tr><th>#</th><th>קבוצה</th>${catHead(live)}<th class="n">נק׳</th></tr></thead><tbody>
      ${S.rows.map(r => `<tr class="${r.id === V.me.team_id ? 'me' : ''}"><td class="rk">${L.status === 'season' || L.status === 'done' ? r.rank : '–'}</td>
        <td><a class="tm" href="#/l/${L.id}/team/${r.id}">${av(r.owner, r.owner_pic)}<span><b>${esc(r.name)}</b><span class="sub">${esc(r.owner || '')}</span></span></a></td>
        ${CATS.map(([c]) => live.includes(c) ? `<td class="n">${f1(r.points[c] || 0)}<span class="sub">${fmt(r.totals[c])}</span></td>` : '<td class="n wait">—</td>').join('')}
        <td class="n pts">${f1(r.total)}</td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="card"><div class="hd"><h2>מה קורה בליגה</h2></div><div class="bd">
      ${V.activity.length ? `<ul class="q">${V.activity.map(a => `<li><span class="small muted num">${dt(a.at)}</span><span>${esc(a.text)}</span></li>`).join('')}</ul>` : '<p class="muted">עוד שקט.</p>'}
    </div></div>
  </div>
  <p class="small muted">בכל קטגוריה: נקודות רוטו (מקום ראשון = ${V.teams.length}), ומתחת הסכום של הקבוצה. "—" = אין עדיין נתונים בקטגוריה.</p></div>`;
}

async function teamPage(V, tid) {
  const L = V.league; tid = Number(tid || V.me.team_id);
  if (!tid) { app.innerHTML = '<div class="card"><div class="bd">אין לך קבוצה בליגה הזאת.</div></div>'; return; }
  const T = await api(`/l/${L.id}/team/${tid}`), live = V.standings.live, mine = tid === V.me.team_id;
  const st = T.standing;
  app.innerHTML = `<div class="grid">
  <div class="mkhead"><div class="big">${esc(T.team.abbrev || initials(T.team.name))}</div><div class="sp"><h1>${esc(T.team.name)}</h1><div class="muted">${esc(T.team.owner || '')}</div></div>
    ${st && (L.status === 'season' || L.status === 'done') ? `<div class="tile"><span class="small muted">מקום</span><b>${st.rank}</b></div><div class="tile"><span class="small muted">נקודות</span><b>${f1(st.total)}</b></div>` : ''}
    ${mine ? `<button class="btn ghost sm" id="rn">שינוי שם</button>` : (L.status === 'season' && V.me.team_id ? `<a class="btn sm" href="#/l/${L.id}/trades/${tid}">הצעת טרייד</a>` : '')}</div>
  ${st && live.length ? `<div class="tiles">${CATS.map(([c, n]) => `<div class="tile${live.includes(c) ? '' : ' off'}"><span class="small muted">${esc(n)}</span><b>${live.includes(c) ? fmt(st.totals[c]) : '—'}</b><span class="small">${live.includes(c) ? f1(st.points[c] || 0) + ' נק׳' : ''}</span></div>`).join('')}</div>` : ''}
  <div class="card"><div class="hd"><h2>סגל</h2><span class="small muted">${T.roster.length} ח״כים · המספרים = מה שהח״כ הביא לקבוצה</span></div>
    <div class="bd flush tw"><table><thead><tr><th>ח״כ</th>${catHead(live)}<th class="n hide-sm">ציון</th></tr></thead><tbody>
    ${T.roster.map(r => `<tr><td><a href="#/l/${L.id}/mk/${r.mk_id}"><b>${esc(r.name)}</b></a><span class="sub">${esc(short(r.faction))}${r.role ? ' · ' + esc(r.role) : ''}${r.how === 'trade' ? ' · מטרייד ' + dd(r.since) : ''}</span></td>
      ${CATS.map(([c]) => live.includes(c) ? `<td class="n">${fmt(r.contrib[c])}</td>` : '<td class="n wait">—</td>').join('')}<td class="n hide-sm">${f1(r.value)}</td></tr>`).join('') || `<tr><td colspan="11" class="muted">${L.status === 'setup' ? 'הסגל ייבנה בדראפט.' : 'אין ח״כים.'}</td></tr>`}
    </tbody></table></div></div>
  ${T.past.length ? `<div class="card"><div class="hd"><h3>עזבו את הקבוצה</h3></div><div class="bd small">${T.past.map(p => `<a href="#/l/${L.id}/mk/${p.mk_id}">${esc(p.name)}</a> (${dd(p.from)}–${dd(p.to)})`).join(' · ')}</div></div>` : ''}
  ${T.draft.length ? `<div class="card"><div class="hd"><h3>הדראפט של הקבוצה</h3></div><div class="bd small">${T.draft.map(p => `${p.pick_no + 1}. ${esc(p.mk_name)}${p.auto ? ' <span class="pill">אוטו׳</span>' : ''}`).join(' · ')}</div></div>` : ''}
  </div>`;
  $('#rn')?.addEventListener('click', async () => { const name = await ask('שם חדש לקבוצה', T.team.name); if (name) { await act(`/l/${L.id}/team/${tid}`, { name }, 'עודכן'); route(); } });
}
// דיאלוג קטן במקום prompt
function ask(label, val = '') {
  return new Promise(res => {
    const d = document.createElement('div');
    d.innerHTML = `<div style="position:fixed;inset:0;background:rgba(0,0,0,.45);display:grid;place-items:center;z-index:60"><form class="card" style="width:min(92vw,380px)"><div class="bd grid"><label class="fld">${esc(label)}<input value="${esc(val)}" maxlength="40" required></label><div class="row"><button class="btn">שמירה</button><button type="button" class="btn ghost">ביטול</button></div></div></form></div>`;
    document.body.append(d); const f = d.querySelector('form'); f.querySelector('input').focus();
    f.addEventListener('submit', e => { e.preventDefault(); res(f.querySelector('input').value.trim()); d.remove(); });
    f.querySelector('.ghost').addEventListener('click', () => { res(null); d.remove(); });
  });
}

let pSort = 'value', pDir = -1;
async function playersPage(V) {
  const L = V.league, D = await api(`/l/${L.id}/players`), live = D.live;
  const teamName = Object.fromEntries(V.teams.map(t => [t.id, t.name]));
  const facs = [...new Set(D.players.map(p => p.faction))].sort();
  app.innerHTML = `<div class="card"><div class="hd"><h2>ח״כים</h2><span class="small muted">נתוני העונה מ-${dd(L.season_start)}</span></div><div class="bd">
    <div class="tools"><input id="q" type="search" placeholder="חיפוש ח״כ או סיעה"><select id="ff"><option value="">כל הסיעות</option>${facs.map(f => `<option value="${esc(f)}">${esc(short(f))}</option>`).join('')}</select>
    <select id="fa"><option value="">כולם</option><option value="free">פנויים</option><option value="taken">בקבוצות</option><option value="role">שרים ובעלי תפקיד</option></select></div>
    <div class="tw" id="pt"></div></div></div>`;
  const draw = () => {
    const q = $('#q').value.trim(), ff = $('#ff').value, fa = $('#fa').value;
    let rows = D.players.filter(p => (!q || p.name.includes(q) || (p.faction || '').includes(q)) && (!ff || p.faction === ff) && (!fa || (fa === 'free' ? !p.team_id : fa === 'taken' ? p.team_id : p.role)));
    const k = pSort; rows.sort((a, b) => k === 'name' ? a.name.localeCompare(b.name, 'he') * -pDir : ((k === 'value' ? a.value - b.value : (a.stats[k] || 0) - (b.stats[k] || 0)) * pDir) || a.name.localeCompare(b.name, 'he'));
    const H = (k, label, cls = 'n') => `<th class="${cls}"><button data-s="${k}">${label}${pSort === k ? (pDir < 0 ? ' ▼' : ' ▲') : ''}</button></th>`;
    $('#pt').innerHTML = `<table><thead><tr>${H('value', 'דירוג')}${H('name', 'ח״כ', '')}${CATS.map(([c, n, s]) => live.includes(c) ? H(c, s) : `<th class="n wait">${s}</th>`).join('')}<th>בעלות</th></tr></thead><tbody>
      ${rows.map(p => `<tr><td class="n">${p.rank}</td><td><a href="#/l/${L.id}/mk/${p.id}"><b>${esc(p.name)}</b></a><span class="sub">${esc(short(p.faction))}${p.role ? ' · ' + esc(p.role) : ''}</span></td>
        ${CATS.map(([c]) => live.includes(c) ? `<td class="n">${fmt(p.stats[c])}</td>` : '<td class="n wait">—</td>').join('')}
        <td>${p.team_id ? `<a href="#/l/${L.id}/team/${p.team_id}" class="small">${esc(teamName[p.team_id] || '')}</a>` : '<span class="pill g">פנוי</span>'}</td></tr>`).join('')}</tbody></table>`;
  };
  draw();
  ['#q', '#ff', '#fa'].forEach(s => $(s).addEventListener('input', draw));
  $('#pt').addEventListener('click', e => { const b = e.target.closest('button[data-s]'); if (!b) return; if (pSort === b.dataset.s) pDir *= -1; else { pSort = b.dataset.s; pDir = pSort === 'name' ? 1 : -1; } draw(); });
}

async function mkPage(V, mk) {
  const L = V.league, C = await api(`/l/${L.id}/mk/${mk}`), live = C.live;
  const mine = C.owner && C.owner.id === V.me.team_id;
  app.innerHTML = `<div class="grid">
  <div class="mkhead"><div class="big">${esc(initials(C.mk.name))}</div><div class="sp"><h1>${esc(C.mk.name)}</h1>
    <div class="muted">${esc(C.mk.faction)}${C.mk.role ? ' · ' + esc(C.mk.role) : ''}${C.mk.active ? '' : ' · לא מכהן'}</div></div>
    <div class="tile"><span class="small muted">ציון</span><b>${f1(C.value)}</b></div>
    <div class="tile"><span class="small muted">בעלות</span><b style="font-size:16px">${C.owner ? `<a href="#/l/${L.id}/team/${C.owner.id}">${esc(C.owner.name)}</a>` : 'פנוי'}</b></div>
    ${C.owner && !mine && L.status === 'season' && V.me.team_id ? `<a class="btn" href="#/l/${L.id}/trades/${C.owner.id}/${C.mk.id}">הצעת טרייד</a>` : ''}</div>
  <div class="tiles">${CATS.map(([c, n]) => `<div class="tile${live.includes(c) ? '' : ' off'}"><span class="small muted">${esc(n)}</span><b>${live.includes(c) ? fmt(C.season[c]) : '—'}</b><span class="small">${live.includes(c) && C.season[c] ? `מקום ${C.ranks[c]} מתוך ${C.of}` : ''}</span></div>`).join('')}</div>
  <div class="grid g2">
    <div class="card"><div class="hd"><h3>יומן יומי</h3><span class="small muted">ימים עם פעילות</span></div><div class="bd flush tw"><table><thead><tr><th>יום</th>${catHead(live)}</tr></thead><tbody>
      ${C.daily.map(d => `<tr><td class="num">${dd(d.day)}</td>${CATS.map(([c]) => live.includes(c) ? `<td class="n">${d[c] ? fmt(d[c]) : ''}</td>` : '<td class="n wait"></td>').join('')}</tr>`).join('') || '<tr><td colspan="10" class="muted">אין עדיין פעילות.</td></tr>'}
    </tbody></table></div></div>
    <div class="grid" style="align-content:start">
      <div class="card"><div class="hd"><h3>הצעות חוק</h3><span class="small muted">${C.bills.filter(b => b.primary_init).length} כיוזם ראשי</span></div><div class="bd small">
        ${C.bills.length ? `<ul class="q">${C.bills.slice(0, 30).map(b => `<li><span class="pill ${b.primary_init ? 'b' : ''}">${b.primary_init ? 'יוזם' : 'הצטרף'}</span><span>${esc(b.name)}${b.stages ? ' ' + b.stages.split(',').map(s => `<span class="pill g">${STAGE[s.split(':')[0]] || ''}</span>`).join(' ') : ''}</span></li>`).join('')}</ul>` : '<p class="muted">אין.</p>'}</div></div>
      ${C.history.length ? `<div class="card"><div class="hd"><h3>היסטוריה בליגה</h3></div><div class="bd small">${C.history.map(h => `${esc(h.name)}: ${dd(h.from_day)}–${h.to_day ? dd(h.to_day) : 'היום'} (${h.how === 'draft' ? 'דראפט' : 'טרייד'})`).join('<br>')}</div></div>` : ''}
    </div>
  </div></div>`;
}

// ---------- דראפט ----------
async function draftPage(V) {
  const L = V.league;
  const P = await api(`/l/${L.id}/players`);
  const byId = Object.fromEntries(P.players.map(p => [p.id, p]));
  let D, q = '', sortK = 'value';
  const tn = id => V.teams.find(t => t.id === id)?.name || '';
  const draw = async () => {
    D = await api(`/l/${L.id}/draft`);
    if (D.status === 'season' || D.status === 'done') { clearInterval(timer); }
    const T = D.order.length, taken = new Set(D.picks.map(p => p.mk_id));
    const myTurn = D.on_clock && D.on_clock === D.my_team;
    const avail = P.players.filter(p => !taken.has(p.id) && (!q || p.name.includes(q) || (p.faction || '').includes(q)))
      .sort((a, b) => sortK === 'value' ? b.value - a.value : (b.stats[sortK] || 0) - (a.stats[sortK] || 0)).slice(0, 80);
    const rounds = Math.ceil(D.total / Math.max(1, T));
    const cell = n => { const p = D.picks.find(x => x.pick_no === n); return p ? `<b>${esc(p.mk_name)}</b>${p.auto ? '<span class="small muted">אוטו׳</span>' : ''}` : ''; };
    const orderBySlot = [...D.order].sort((a, b) => a.slot - b.slot);
    app.innerHTML = `<div class="grid">
    ${D.status === 'setup' ? `<div class="card"><div class="bd row"><span class="pill b">הדראפט עוד לא התחיל</span><span>${D.type === 'live' ? (D.draft_time ? `מתחיל אוטומטית ב-${dt(D.draft_time)}` : 'המנהל עוד לא קבע מועד') : 'דראפט אופליין — המנהל יפתח אותו'}</span>
      <span class="sp"></span>${V.me.commish ? '<button class="btn g" id="startD">להתחיל עכשיו</button>' : ''}</div></div>` : ''}
    ${D.status === 'drafting' ? `<div class="clock ${myTurn ? 'mine' : ''}"><div><div class="small">בחירה ${D.pick + 1} מתוך ${D.total} · סיבוב ${Math.floor(D.pick / T) + 1}</div>
      <h2 style="color:#fff">${myTurn ? 'תורך לבחור!' : 'על השעון: ' + esc(tn(D.on_clock))}</h2></div>
      <div class="t" id="cd">${D.deadline ? '' : '∞'}</div><div class="sp"></div>
      <div class="upnext">${D.upcoming.slice(1, 10).map(id => `<span>${esc(tn(id))}</span>`).join('')}</div></div>` : ''}
    ${D.status === 'season' ? `<div class="card"><div class="bd row"><span class="pill g">הדראפט הסתיים</span><a href="#/l/${L.id}">לטבלה</a></div></div>` : ''}
    <div class="grid g2">
      <div class="card"><div class="hd"><h3>ח״כים זמינים</h3><div class="row"><input id="dq" type="search" placeholder="חיפוש" value="${esc(q)}" style="border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:var(--panel)">
        <select id="ds" style="border:1px solid var(--line);border-radius:8px;padding:6px;background:var(--panel)"><option value="value">לפי ציון</option>${CATS.filter(([c]) => P.live.includes(c)).map(([c, n]) => `<option value="${c}"${sortK === c ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div></div>
        <div class="bd flush tw" style="max-height:560px;overflow:auto"><table><thead><tr><th>ח״כ</th><th class="n">ציון</th>${CATS.filter(([c]) => P.live.includes(c)).map(([, , s]) => `<th class="n hide-sm">${s}</th>`).join('')}<th></th></tr></thead><tbody>
        ${avail.map(p => `<tr><td><a href="#/l/${L.id}/mk/${p.id}"><b>${esc(p.name)}</b></a><span class="sub">${esc(short(p.faction))}${p.role ? ' · ' + esc(p.role) : ''}</span></td><td class="n">${f1(p.value)}</td>
          ${CATS.filter(([c]) => P.live.includes(c)).map(([c]) => `<td class="n hide-sm">${fmt(p.stats[c])}</td>`).join('')}
          <td class="row" style="flex-wrap:nowrap">${D.status === 'drafting' && (myTurn || V.me.commish) ? `<button class="btn sm g" data-pick="${p.id}">בחירה</button>` : ''}${D.my_team && !D.queue.includes(p.id) && D.status !== 'season' ? `<button class="btn sm ghost" data-q="${p.id}" title="לתור">+</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div></div>
      <div class="grid" style="align-content:start">
        ${D.my_team && D.status !== 'season' ? `<div class="card"><div class="hd"><h3>התור שלי</h3><span class="small muted">אם הזמן נגמר — נבחר הראשון בתור</span></div><div class="bd">
          ${D.queue.length ? `<ol class="q">${D.queue.filter(id => !taken.has(id)).map(id => `<li><span class="sp">${esc(byId[id]?.name || id)}</span><button class="btn sm ghost" data-up="${id}">▲</button><button class="btn sm ghost" data-rm="${id}">✕</button></li>`).join('')}</ol>` : '<p class="small muted">ריק. הוסיפו ח״כים עם +</p>'}</div></div>` : ''}
        <div class="card"><div class="hd"><h3>הבחירות שלי</h3></div><div class="bd small">${D.picks.filter(p => p.team_id === D.my_team).map(p => esc(p.mk_name)).join(' · ') || '—'}</div></div>
      </div>
    </div>
    <div class="card"><div class="hd"><h3>לוח הדראפט</h3></div><div class="bd tw"><div class="boardg" style="grid-template-columns:repeat(${T},minmax(96px,1fr))">
      ${orderBySlot.map(t => `<div class="h">${esc(t.name)}</div>`).join('')}
      ${Array.from({ length: rounds }, (_, r) => orderBySlot.map((t, i) => { const n = r * T + (r % 2 === 0 ? i : T - 1 - i); return `<div class="${n === D.pick && D.status === 'drafting' ? 'cur' : ''}"><span class="small muted">${n + 1}</span>${cell(n)}</div>`; }).join('')).join('')}
    </div></div></div></div>`;
    tickClock();
  };
  const tickClock = () => { const el = $('#cd'); if (!el || !D?.deadline) return; const s = Math.max(0, Math.round((Date.parse(D.deadline) - Date.now()) / 1000)); el.textContent = s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')} ש׳` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  app.addEventListener('click', onDraftClick);
  async function onDraftClick(e) {
    if (!location.hash.endsWith('/draft')) return app.removeEventListener('click', onDraftClick);
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'startD') { await act(`/l/${L.id}/draft/start`, {}, 'הדראפט התחיל'); }
    else if (b.dataset.pick) { b.disabled = true; await act(`/l/${L.id}/draft/pick`, { mk_id: +b.dataset.pick }, 'נבחר!').catch(() => {}); }
    else if (b.dataset.q) await act(`/l/${L.id}/draft/queue`, { queue: [...D.queue, +b.dataset.q] });
    else if (b.dataset.rm) await act(`/l/${L.id}/draft/queue`, { queue: D.queue.filter(x => x !== +b.dataset.rm) });
    else if (b.dataset.up) { const qq = [...D.queue], i = qq.indexOf(+b.dataset.up); if (i > 0) [qq[i - 1], qq[i]] = [qq[i], qq[i - 1]]; await act(`/l/${L.id}/draft/queue`, { queue: qq }); }
    else return;
    draw();
  }
  app.addEventListener('input', e => { if (e.target.id === 'dq') { q = e.target.value; clearTimeout(app._dq); app._dq = setTimeout(draw, 300); } });
  app.addEventListener('change', e => { if (e.target.id === 'ds') { sortK = e.target.value; draw(); } });
  await draw();
  let n = 0; timer = setInterval(() => { tickClock(); if (++n % 3 === 0 && D.status !== 'season' && !document.activeElement?.matches('#dq')) draw(); }, 1000);
}

// ---------- טריידים ----------
async function tradesPage(V, toTeam, wantMk) {
  const L = V.league, list = await api(`/l/${L.id}/trades`), me = V.me.team_id;
  const others = V.teams.filter(t => t.id !== me);
  const ST = { proposed: ['ממתין לתשובה', 'b'], accepted: ['ממתין למנהל', 'b'], done: ['בוצע', 'g'], rejected: ['נדחה', 'r'], cancelled: ['בוטל', ''], vetoed: ['נפסל', 'r'] };
  app.innerHTML = `<div class="grid g2">
  <div class="card"><div class="hd"><h2>טריידים</h2></div><div class="bd flush">
    ${list.length ? `<table><tbody>${list.map(t => `<tr><td><b>${esc(t.from_name)}</b> נותנת ${t.give.map(m => `<a href="#/l/${L.id}/mk/${m.id}">${esc(m.name)}</a>`).join(', ')}<br><b>${esc(t.to_name)}</b> נותנת ${t.get.map(m => `<a href="#/l/${L.id}/mk/${m.id}">${esc(m.name)}</a>`).join(', ')}
      ${t.note ? `<div class="small muted">"${esc(t.note)}"</div>` : ''}<div class="small muted">${dt(t.created)}</div></td>
      <td><span class="pill ${ST[t.status][1]}">${ST[t.status][0]}</span><div class="row" style="margin-top:6px">
      ${t.status === 'proposed' && t.to_team === me ? `<button class="btn sm g" data-t="${t.id}" data-a="accept">לאשר</button><button class="btn sm r" data-t="${t.id}" data-a="reject">לדחות</button>` : ''}
      ${t.status === 'proposed' && t.from_team === me ? `<button class="btn sm ghost" data-t="${t.id}" data-a="cancel">לבטל</button>` : ''}
      ${V.me.commish && t.status === 'accepted' ? `<button class="btn sm g" data-t="${t.id}" data-a="approve">אישור מנהל</button>` : ''}
      ${V.me.commish && ['proposed', 'accepted'].includes(t.status) ? `<button class="btn sm r" data-t="${t.id}" data-a="veto">פסילה</button>` : ''}
      </div></td></tr>`).join('')}</tbody></table>` : '<p class="bd muted">אין טריידים עדיין.</p>'}
  </div></div>
  <div class="card"><div class="hd"><h2>הצעה חדשה</h2></div><div class="bd" id="tp">
    ${L.status !== 'season' ? '<p class="muted">טריידים נפתחים אחרי הדראפט.</p>' : !me ? '<p class="muted">אין לך קבוצה בליגה.</p>' :
      `<label class="fld">עם מי<select id="tt"><option value="">בחירת קבוצה</option>${others.map(t => `<option value="${t.id}"${+toTeam === t.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label><div id="tsel"></div>`}
  </div></div></div>`;
  app.querySelectorAll('button[data-t]').forEach(b => b.addEventListener('click', async () => { await act(`/l/${L.id}/trades/${b.dataset.t}`, { action: b.dataset.a }, 'עודכן'); route(); }));
  const tt = $('#tt'); if (!tt) return;
  const showSel = async () => {
    const other = +tt.value; if (!other) { $('#tsel').innerHTML = ''; return; }
    const [A, B] = await Promise.all([api(`/l/${L.id}/team/${me}`), api(`/l/${L.id}/team/${other}`)]);
    const box = (R, name) => R.roster.map(r => `<label class="row small" style="padding:3px 0"><input type="checkbox" name="${name}" value="${r.mk_id}"${+wantMk === r.mk_id ? ' checked' : ''}> ${esc(r.name)} <span class="muted">${esc(short(r.faction))} · ${f1(r.value)}</span></label>`).join('');
    $('#tsel').innerHTML = `<form id="tf" class="grid" style="margin-top:10px"><div class="form"><div><h3>אני נותן/ת</h3>${box(A, 'give')}</div><div><h3>אני מקבל/ת</h3>${box(B, 'get')}</div></div>
      <label class="fld">הודעה (לא חובה)<input name="note" maxlength="200"></label><button class="btn">לשלוח הצעה</button><p class="small muted">מספר שווה של ח״כים בכל צד.</p></form>`;
    $('#tf').addEventListener('submit', async e => { e.preventDefault(); const f = new FormData(e.target);
      await act(`/l/${L.id}/trades`, { to_team: other, give: f.getAll('give').map(Number), get: f.getAll('get').map(Number), note: f.get('note') }, 'ההצעה נשלחה'); location.hash = `#/l/${L.id}/trades`; route(); });
  };
  tt.addEventListener('change', showSel); if (toTeam) showSel();
}

// ---------- הגדרות (מנהל ליגה) ----------
function settingsPage(V) {
  const L = V.league; if (!V.me.commish) { app.innerHTML = '<div class="card"><div class="bd">רק מנהל הליגה.</div></div>'; return; }
  const invite = `${location.origin}/#/join/${L.invite_code}`, pre = L.status === 'setup';
  const loc = s => s ? new Date(new Date(s).getTime() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16) : '';
  app.innerHTML = `<div class="grid g2">
  <div class="grid" style="align-content:start">
    <div class="card"><div class="hd"><h2>הזמנת חברים</h2><span class="pill b">${V.teams.length}/${L.max_teams}</span></div><div class="bd grid">
      <div class="row"><input readonly value="${esc(invite)}" style="flex:1;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--panel2)" id="inv"><button class="btn" id="cp">העתקה</button>
      <a class="btn g" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`הצטרפו לליגת קואליציית 61 "${L.name}": ${invite}`)}">וואטסאפ</a></div>
      <p class="small muted">צריך ${L.min_teams}–${L.max_teams} קבוצות כדי להתחיל דראפט.</p></div></div>
    <div class="card"><div class="hd"><h2>קבוצות וסדר דראפט</h2>${pre ? '<button class="btn sm ghost" id="rnd">ערבוב סדר</button>' : ''}</div><div class="bd flush"><table><tbody>
      ${V.teams.map((t, i) => `<tr><td class="rk">${i + 1}</td><td class="tm">${av(t.owner, t.owner_pic)}<span><b>${esc(t.name)}</b><span class="sub">${esc(t.owner || '')}</span></span></td>
      <td>${pre ? `<button class="btn sm ghost" data-up="${t.id}">▲</button>${t.id !== V.me.team_id ? ` <button class="btn sm r" data-rm="${t.id}">הסרה</button>` : ''}` : ''}</td></tr>`).join('')}
    </tbody></table></div></div>
  </div>
  <div class="card"><div class="hd"><h2>הגדרות ליגה</h2><span class="pill">${STATUS[L.status]}</span></div><div class="bd">
    <form id="sf" class="grid">
      <label class="fld">שם<input name="name" value="${esc(L.name)}" maxlength="60"></label>
      <div class="form">
        <label class="fld">תחילת עונה<input name="season_start" type="date" value="${esc(L.season_start)}" ${pre ? '' : 'disabled'}></label>
        <label class="fld">סוף עונה (ריק = פתוח)<input name="season_end" type="date" value="${esc(L.season_end || '')}"></label>
        <label class="fld">מספר קבוצות<select name="max_teams" ${pre ? '' : 'disabled'}>${[10, 11, 12].map(n => `<option${L.max_teams === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        <label class="fld">אישור טריידים<select name="trade_review"><option value="commish"${L.trade_review === 'commish' ? ' selected' : ''}>המנהל מאשר</option><option value="none"${L.trade_review === 'none' ? ' selected' : ''}>מיידי</option></select></label>
      </div>
      <h3>דראפט</h3>
      <div class="form">
        <label class="fld">סוג<select name="draft_type" ${pre ? '' : 'disabled'}><option value="live"${L.draft_type === 'live' ? ' selected' : ''}>חי</option><option value="offline"${L.draft_type === 'offline' ? ' selected' : ''}>אופליין</option></select></label>
        <label class="fld">מועד (לחי — מתחיל לבד)<input name="draft_time" type="datetime-local" value="${loc(L.draft_time)}" ${pre ? '' : 'disabled'}></label>
        <label class="fld">זמן לבחירה<select name="pick_seconds" ${pre ? '' : 'disabled'}>${[[30, '30 שניות'], [60, 'דקה'], [90, '90 שניות'], [120, '2 דקות'], [3600, 'שעה'], [4 * 3600, '4 שעות'], [12 * 3600, '12 שעות'], [24 * 3600, '24 שעות'], [0, 'בלי הגבלה']].map(([v, n]) => `<option value="${v}"${L.pick_seconds === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <div class="row"><button class="btn">שמירה</button><span class="sp"></span>
        ${pre ? '<button type="button" class="btn g" id="startD">להתחיל דראפט עכשיו</button>' : ''}
        ${L.status !== 'setup' ? '<button type="button" class="btn r" id="resetD">איפוס דראפט</button>' : ''}</div>
      <p class="small muted">${L.roster_size} ח״כים לקבוצה. בדראפט אופליין בוחרים לבד כשמגיע התור; אם נקבעה הגבלת זמן — בחירה אוטומטית כשהיא נגמרת.</p>
    </form></div></div></div>`;
  $('#cp').addEventListener('click', () => navigator.clipboard.writeText(invite).then(() => toast('הועתק'), () => { $('#inv').select(); }));
  $('#sf').addEventListener('submit', async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); if (f.draft_time) f.draft_time = new Date(f.draft_time).toISOString(); await act(`/l/${L.id}/settings`, f, 'נשמר'); route(); });
  $('#rnd')?.addEventListener('click', async () => { await act(`/l/${L.id}/order`, { order: 'random' }, 'הסדר עורבב'); route(); });
  $('#startD')?.addEventListener('click', async () => { await act(`/l/${L.id}/draft/start`, {}, 'הדראפט התחיל'); location.hash = `#/l/${L.id}/draft`; });
  $('#resetD')?.addEventListener('click', async e => { if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'בטוח? כל הבחירות יימחקו'; return; } await act(`/l/${L.id}/draft/reset`, {}, 'הדראפט אופס'); route(); });
  app.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', async () => { const ids = V.teams.map(t => t.id), i = ids.indexOf(+b.dataset.up); if (i > 0) [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]]; await act(`/l/${L.id}/order`, { order: ids }); route(); }));
  app.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', async () => { await act(`/l/${L.id}/team/${b.dataset.rm}/remove`, {}, 'הוסרה'); route(); }));
}

// ---------- ניהול על ----------
async function admin(tab) {
  if (!ME) await loadMe();
  if (!ME?.is_super) { app.innerHTML = '<div class="card"><div class="bd">רק מנהל מערכת.</div></div>'; return; }
  setNav([{ href: '#/admin', html: 'ניהול מערכת', cls: 'lname' }, ...[['overview', 'סקירה'], ['users', 'משתמשים'], ['leagues', 'ליגות'], ['data', 'נתונים']].map(([k, n]) => ({ href: `#/admin/${k}`, html: n, on: tab === k }))]);
  if (tab === 'users') {
    const U = await api('/admin/users');
    app.innerHTML = `<div class="card"><div class="hd"><h2>משתמשים</h2><span class="muted small">${U.length}</span></div><div class="bd flush tw"><table><thead><tr><th>משתמש</th><th>אימייל</th><th class="n">ליגות</th><th>נראה לאחרונה</th><th></th></tr></thead><tbody>
      ${U.map(u => `<tr><td class="tm">${av(u.name, u.picture)}<b>${esc(u.name)}</b>${u.is_super ? ' <span class="pill b">מנהל</span>' : ''}${u.blocked ? ' <span class="pill r">חסום</span>' : ''}</td><td class="small">${esc(u.email)}</td><td class="n">${u.leagues}</td><td class="small num">${dt(u.last_seen)}</td>
      <td class="row"><button class="btn sm ghost" data-u="${u.id}" data-k="is_super" data-v="${u.is_super ? 0 : 1}">${u.is_super ? 'הורדת מנהל' : 'הפוך למנהל'}</button><button class="btn sm ${u.blocked ? 'g' : 'r'}" data-u="${u.id}" data-k="blocked" data-v="${u.blocked ? 0 : 1}">${u.blocked ? 'שחרור' : 'חסימה'}</button></td></tr>`).join('')}
    </tbody></table></div></div>`;
    app.querySelectorAll('[data-u]').forEach(b => b.addEventListener('click', async () => { await act(`/admin/users/${b.dataset.u}`, { [b.dataset.k]: !!+b.dataset.v }, 'עודכן'); route(); }));
  } else if (tab === 'leagues') {
    const Ls = await api('/admin/leagues');
    app.innerHTML = `<div class="card"><div class="hd"><h2>ליגות</h2><span class="muted small">${Ls.length}</span></div><div class="bd flush tw"><table><thead><tr><th>ליגה</th><th>מנהל</th><th>סטטוס</th><th class="n">קבוצות</th><th>נוצרה</th><th></th></tr></thead><tbody>
      ${Ls.map(l => `<tr><td><a href="#/l/${l.id}"><b>${esc(l.name)}</b></a><span class="sub">${l.draft_type === 'live' ? 'חי' : 'אופליין'} · מ-${dd(l.season_start)}</span></td><td>${esc(l.owner || '')}</td>
      <td><select data-st="${l.id}">${Object.entries(STATUS).map(([k, n]) => `<option value="${k}"${l.status === k ? ' selected' : ''}>${n}</option>`).join('')}</select></td><td class="n">${l.n_teams}/${l.max_teams}</td><td class="small num">${dt(l.created)}</td>
      <td class="row"><a class="btn sm ghost" href="#/l/${l.id}/settings">הגדרות</a><button class="btn sm r" data-del="${l.id}">מחיקה</button></td></tr>`).join('')}
    </tbody></table></div></div>`;
    app.querySelectorAll('[data-st]').forEach(s => s.addEventListener('change', async () => { await act(`/admin/leagues/${s.dataset.st}`, { status: s.value }, 'עודכן'); }));
    app.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'בטוח?'; return; } await act(`/admin/leagues/${b.dataset.del}`, { action: 'delete' }, 'נמחקה'); route(); }));
  } else if (tab === 'data') {
    const D = await api('/admin/diag', {});
    const CN = Object.fromEntries((CATS.length ? CATS : [['hours', 'שעות'], ['votes', 'הצבעות'], ['committees', 'ועדות'], ['billsPrimary', 'יוזם'], ['billsJoined', 'הצטרף'], ['prelim', 'טרומית'], ['third', 'שלישית'], ['queries', 'שאילתות'], ['motions', 'הצעות']]).map(c => [c[0], c[1]]));
    app.innerHTML = `<div class="grid g2"><div class="card"><div class="hd"><h2>נתוני הכנסת</h2></div><div class="bd flush"><table><thead><tr><th>קטגוריה</th><th class="n">רשומות</th><th class="n">סה״כ</th><th>יום אחרון</th></tr></thead><tbody>
      ${D.events.map(e => `<tr><td>${esc(CN[e.cat] || e.cat)}</td><td class="n">${fmt(e.n)}</td><td class="n">${fmt(e.total)}</td><td class="num">${dd(e.last_day)}</td></tr>`).join('')}</tbody></table></div></div>
      <div class="card"><div class="hd"><h2>משימות</h2></div><div class="bd grid">
        ${D.meta.map(m => `<div class="small"><b>${esc(m.k)}</b>: <span class="num">${esc(/T\d/.test(m.v) ? dt(m.v) : m.v)}</span></div>`).join('')}
        <div class="small">ח״כים פעילים: ${D.mks.active} · בלי מיפוי נוכחות: ${D.mks.unmapped}</div>
        <div class="small">פרוטוקולי ועדות: ${D.committee_docs.map(c => `${esc(c.st)} ${c.n}`).join(' · ')}</div>
        <div class="row">${['nightly', 'presence', 'committees'].map(j => `<button class="btn sm ghost" data-job="${j}">הרצת ${j}</button>`).join('')}</div>
      </div></div></div>`;
    app.querySelectorAll('[data-job]').forEach(b => b.addEventListener('click', () => act('/admin/run', { job: b.dataset.job }, 'הופעל')));
  } else {
    const O = await api('/admin/overview');
    const st = Object.fromEntries(O.leagues.map(l => [l.status, l.n]));
    app.innerHTML = `<div class="grid"><h1>ניהול מערכת</h1><div class="tiles">
      <div class="tile"><span class="small muted">משתמשים</span><b>${O.users}</b></div><div class="tile"><span class="small muted">פעילים השבוע</span><b>${O.active_week}</b></div>
      <div class="tile"><span class="small muted">ליגות</span><b>${O.leagues.reduce((a, l) => a + l.n, 0)}</b></div><div class="tile"><span class="small muted">בדראפט</span><b>${st.drafting || 0}</b></div>
      <div class="tile"><span class="small muted">בעונה</span><b>${st.season || 0}</b></div><div class="tile"><span class="small muted">קבוצות</span><b>${O.teams}</b></div><div class="tile"><span class="small muted">טריידים</span><b>${O.trades}</b></div></div>
      <div class="row"><button class="btn" id="demo">יצירת ליגת הדגמה (10 בוטים, דראפט אוטומטי)</button></div>
      <p class="small muted">עדכון נתונים אחרון: ${dt(O.data.meta.find(m => m.k === 'last_nightly')?.v)} · נוכחות: ${dt(O.data.meta.find(m => m.k === 'last_presence')?.v)}</p></div>`;
    $('#demo').addEventListener('click', async e => { e.target.disabled = true; const r = await act('/admin/demo', {}, 'ליגת הדגמה נוצרה'); location.hash = `#/l/${r.id}`; });
  }
}
async function keyLogin() {
  setNav(null);
  app.innerHTML = `<form class="card" id="kf" style="max-width:420px;margin:auto"><div class="hd"><h2>כניסת מנהל מערכת</h2></div><div class="bd grid"><label class="fld">ADMIN_KEY<input type="password" name="key" required autocomplete="off"></label><button class="btn">כניסה</button></div></form>`;
  $('#kf').addEventListener('submit', async e => { e.preventDefault(); await act('/auth/key', Object.fromEntries(new FormData(e.target))); await loadMe(); location.hash = '#/admin'; });
}

loadMe().catch(() => {}).finally(route);
}
