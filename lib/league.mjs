// קואליציית 61 — ליגות, דראפט, טריידים, טבלה, עמודי קבוצה וח"כ
import { db, tx } from './db.mjs';
import crypto from 'node:crypto';
import { ilDay } from './jobs.mjs';

export const CATS = [
  ['hours', 'שעות במשכן', 'שעות'], ['votes', 'הצבעות במליאה', 'הצב׳'], ['committees', 'נוכחות בוועדות', 'ועדות'],
  ['billsPrimary', 'הצ״ח — יוזם ראשי', 'יוזם'], ['billsJoined', 'הצ״ח — הצטרף', 'הצטרף'], ['prelim', 'עברו טרומית', 'טרומית'],
  ['third', 'עברו קריאה שלישית', 'ק׳ 3'], ['queries', 'שאילתות', 'שאילתות'], ['motions', 'הצעות לסדר ודיונים מהירים', 'הצעות'],
];
const now = () => new Date().toISOString();
const err = (m, code = 400) => Object.assign(new Error(m), { code });
const rid = n => crypto.randomBytes(n).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, n + 2).toLowerCase();
const prevDay = d => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };
const END = L => L.season_end || '9999-12-31';

// ---------- עזר ----------
export const getLeague = id => db.prepare('SELECT * FROM leagues WHERE id=?').get(id);
const teamsOf = id => db.prepare(`SELECT t.*, u.name owner_name, u.picture owner_pic FROM teams t LEFT JOIN users u ON u.id=t.user_id WHERE t.league_id=? ORDER BY t.draft_slot, t.id`).all(id);
const myTeam = (L, u) => u && db.prepare('SELECT * FROM teams WHERE league_id=? AND user_id=?').get(L.id, u.id);
export const isCommish = (L, u) => !!u && (u.is_super || L.owner_id === u.id);
function activity(leagueId, type, teamId, text) { db.prepare('INSERT INTO activity(league_id,type,team_id,text,at) VALUES(?,?,?,?,?)').run(leagueId, type, teamId, text, now()); }
const mkName = id => db.prepare('SELECT name FROM mk WHERE id=?').get(id)?.name || `#${id}`;
const teamName = id => db.prepare('SELECT name FROM teams WHERE id=?').get(id)?.name || '';
const clean = (s, n = 40) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const currentRoster = teamId => db.prepare('SELECT mk_id FROM rosters WHERE team_id=? AND to_day IS NULL').all(teamId).map(r => r.mk_id);
function ownerMap(L) {
  return Object.fromEntries(db.prepare(`SELECT r.mk_id, r.team_id FROM rosters r JOIN teams t ON t.id=r.team_id WHERE t.league_id=? AND r.to_day IS NULL`).all(L.id).map(r => [r.mk_id, r.team_id]));
}

// ---------- סטטיסטיקה ----------
export function statsRange(from, to) {
  const out = {};
  for (const r of db.prepare('SELECT cat, mk_id, SUM(val) v FROM ev WHERE day>=? AND day<=? GROUP BY cat, mk_id').all(from, to))
    (out[r.mk_id] ||= {})[r.cat] = Math.round(r.v * 10) / 10;
  return out;
}
export const liveCats = (from, to) => new Set(db.prepare('SELECT DISTINCT cat FROM ev WHERE day>=? AND day<=?').all(from, to).map(r => r.cat));
// ציון משולב: ממוצע אחוזונים בקטגוריות הפעילות (לדירוג "שחקנים" ולבחירה אוטומטית)
export function values(from, to) {
  const S = statsRange(from, to), live = [...liveCats(from, to)];
  const mks = db.prepare('SELECT id FROM mk WHERE active=1').all().map(r => r.id);
  const val = Object.fromEntries(mks.map(id => [id, 0]));
  for (const c of live) {
    const sorted = mks.map(id => S[id]?.[c] || 0).sort((a, b) => a - b);
    for (const id of mks) { const v = S[id]?.[c] || 0; let lo = 0; while (lo < sorted.length && sorted[lo] < v) lo++; val[id] += lo / Math.max(1, sorted.length - 1); }
  }
  for (const id of mks) val[id] = Math.round(val[id] / Math.max(1, live.length) * 1000) / 10;
  return { S, live, val };
}

// ---------- יצירה, הצטרפות, הגדרות ----------
export function createLeague(user, b) {
  if (!user) throw err('צריך להתחבר', 401);
  const id = rid(6), code = rid(8);
  const L = {
    name: clean(b.name, 60) || 'ליגה חדשה', season_start: /^\d{4}-\d{2}-\d{2}$/.test(b.season_start || '') ? b.season_start : ilDay(),
    season_end: /^\d{4}-\d{2}-\d{2}$/.test(b.season_end || '') ? b.season_end : null,
    max_teams: Math.min(12, Math.max(10, Number(b.max_teams) || 12)),
    draft_type: b.draft_type === 'offline' ? 'offline' : 'live',
  };
  tx(() => {
    db.prepare(`INSERT INTO leagues(id,name,owner_id,season_start,season_end,max_teams,draft_type,invite_code,created) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(id, L.name, user.id, L.season_start, L.season_end, L.max_teams, L.draft_type, code, now());
    db.prepare('INSERT INTO teams(league_id,user_id,name,abbrev,draft_slot,created) VALUES(?,?,?,?,?,?)').run(id, user.id, clean(b.team_name) || `הקבוצה של ${user.name.split(' ')[0]}`, '', 0, now());
    activity(id, 'league', null, `${user.name} פתח/ה את הליגה`);
  });
  return id;
}
export function inviteInfo(code) {
  const L = db.prepare('SELECT id,name,status,max_teams FROM leagues WHERE invite_code=?').get(code);
  if (!L) throw err('קישור הזמנה לא תקין', 404);
  return { ...L, teams: db.prepare('SELECT count(*) n FROM teams WHERE league_id=?').get(L.id).n, owner: db.prepare('SELECT u.name FROM leagues l JOIN users u ON u.id=l.owner_id WHERE l.id=?').get(L.id)?.name };
}
export function joinLeague(user, code, name) {
  if (!user) throw err('צריך להתחבר', 401);
  const L = db.prepare('SELECT * FROM leagues WHERE invite_code=?').get(code);
  if (!L) throw err('קישור הזמנה לא תקין', 404);
  if (myTeam(L, user)) return L.id;
  if (L.status !== 'setup') throw err('הדראפט כבר התחיל — אי אפשר להצטרף');
  const n = db.prepare('SELECT count(*) n FROM teams WHERE league_id=?').get(L.id).n;
  if (n >= L.max_teams) throw err('הליגה מלאה');
  db.prepare('INSERT INTO teams(league_id,user_id,name,abbrev,draft_slot,created) VALUES(?,?,?,?,?,?)').run(L.id, user.id, clean(name) || `הקבוצה של ${user.name.split(' ')[0]}`, '', n, now());
  activity(L.id, 'join', null, `${user.name} הצטרף/ה לליגה`);
  return L.id;
}
export function updateSettings(user, L, b) {
  if (!isCommish(L, user)) throw err('רק מנהל הליגה', 403);
  const set = {};
  if (b.name != null) set.name = clean(b.name, 60) || L.name;
  if (b.season_end !== undefined) set.season_end = /^\d{4}-\d{2}-\d{2}$/.test(b.season_end || '') ? b.season_end : null;
  if (b.trade_review) set.trade_review = b.trade_review === 'none' ? 'none' : 'commish';
  if (L.status === 'setup') {
    if (b.season_start && /^\d{4}-\d{2}-\d{2}$/.test(b.season_start)) set.season_start = b.season_start;
    if (b.max_teams) set.max_teams = Math.min(12, Math.max(10, Number(b.max_teams)));
    if (b.draft_type) set.draft_type = b.draft_type === 'offline' ? 'offline' : 'live';
    if (b.draft_time !== undefined) set.draft_time = b.draft_time ? new Date(b.draft_time).toISOString() : null;
    if (b.pick_seconds != null) set.pick_seconds = Math.max(0, Math.min(7 * 86400, Number(b.pick_seconds) || 0));
    if (user.is_super && b.min_teams) set.min_teams = Math.max(2, Math.min(12, Number(b.min_teams)));
    if (user.is_super && b.roster_size) set.roster_size = Math.max(4, Math.min(16, Number(b.roster_size)));
  }
  const keys = Object.keys(set); if (!keys.length) return;
  db.prepare(`UPDATE leagues SET ${keys.map(k => k + '=?').join(',')} WHERE id=?`).run(...keys.map(k => set[k]), L.id);
}
export function updateTeam(user, L, teamId, b) {
  const t = db.prepare('SELECT * FROM teams WHERE id=? AND league_id=?').get(teamId, L.id);
  if (!t) throw err('קבוצה לא נמצאה', 404);
  if (!(isCommish(L, user) || t.user_id === user?.id)) throw err('אין הרשאה', 403);
  db.prepare('UPDATE teams SET name=COALESCE(?,name), abbrev=COALESCE(?,abbrev) WHERE id=?').run(b.name != null ? clean(b.name) || t.name : null, b.abbrev != null ? clean(b.abbrev, 4) : null, t.id);
}
export function removeTeam(user, L, teamId) {
  if (!isCommish(L, user)) throw err('רק מנהל הליגה', 403);
  if (L.status !== 'setup') throw err('אפשר להסיר קבוצה רק לפני הדראפט');
  const t = db.prepare('SELECT * FROM teams WHERE id=? AND league_id=?').get(teamId, L.id);
  if (!t || t.user_id === L.owner_id) throw err('אי אפשר להסיר את הקבוצה הזאת');
  db.prepare('DELETE FROM teams WHERE id=?').run(t.id);
}
export function setOrder(user, L, ids) {
  if (!isCommish(L, user)) throw err('רק מנהל הליגה', 403);
  if (L.status !== 'setup') throw err('הדראפט כבר התחיל');
  const T = teamsOf(L.id);
  const order = ids === 'random' ? T.map(t => t.id).sort(() => Math.random() - .5) : ids.map(Number);
  if (order.length !== T.length || !T.every(t => order.includes(t.id))) throw err('סדר לא תקין');
  tx(() => order.forEach((id, i) => db.prepare('UPDATE teams SET draft_slot=? WHERE id=?').run(i, id)));
}

// ---------- דראפט ----------
function slotForPick(n, T) { const r = Math.floor(n / T), i = n % T; return r % 2 === 0 ? i : T - 1 - i; }
export function startDraft(user, L) {
  if (user && !isCommish(L, user)) throw err('רק מנהל הליגה', 403);
  if (L.status !== 'setup') throw err('הדראפט כבר התחיל');
  const T = teamsOf(L.id);
  if (T.length < L.min_teams) throw err(`צריך לפחות ${L.min_teams} קבוצות (יש ${T.length})`);
  tx(() => {
    T.forEach((t, i) => db.prepare('UPDATE teams SET draft_slot=? WHERE id=?').run(i, t.id)); // מנרמל 0..T-1 לפי הסדר הקיים
    db.prepare("UPDATE leagues SET status='drafting', draft_pick=0, pick_deadline=? WHERE id=?").run(deadline(L), L.id);
    activity(L.id, 'draft', null, 'הדראפט התחיל');
  });
}
function deadline(L) { return L.pick_seconds > 0 ? new Date(Date.now() + L.pick_seconds * 1000).toISOString() : null; }
export function draftState(L, user) {
  const T = teamsOf(L.id), total = T.length * L.roster_size;
  const picks = db.prepare('SELECT * FROM draft_picks WHERE league_id=? ORDER BY pick_no').all(L.id);
  const bySlot = Object.fromEntries(T.map(t => [t.draft_slot, t]));
  const cur = L.status === 'drafting' ? bySlot[slotForPick(L.draft_pick, T.length)] : null;
  const me = myTeam(L, user);
  return {
    status: L.status, type: L.draft_type, total, pick: L.draft_pick, deadline: L.pick_deadline, draft_time: L.draft_time, pick_seconds: L.pick_seconds,
    on_clock: cur ? cur.id : null, my_team: me?.id || null,
    order: T.map(t => ({ id: t.id, name: t.name, owner: t.owner_name, slot: t.draft_slot })),
    picks: picks.map(p => ({ ...p, mk_name: mkName(p.mk_id), team_name: teamName(p.team_id) })),
    queue: me ? db.prepare('SELECT mk_id FROM draft_queue WHERE team_id=? ORDER BY pos').all(me.id).map(r => r.mk_id) : [],
    upcoming: L.status === 'drafting' ? Array.from({ length: Math.min(12, total - L.draft_pick) }, (_, k) => bySlot[slotForPick(L.draft_pick + k, T.length)]?.id) : [],
  };
}
export function makePick(user, L, mkId, { auto = false } = {}) {
  L = getLeague(L.id);
  if (L.status !== 'drafting') throw err('הדראפט לא פעיל');
  const T = teamsOf(L.id), total = T.length * L.roster_size;
  const team = T.find(t => t.draft_slot === slotForPick(L.draft_pick, T.length));
  if (!auto && !(team.user_id === user?.id || isCommish(L, user))) throw err('זה לא התור שלך', 403);
  if (!db.prepare('SELECT 1 FROM mk WHERE id=? AND active=1').get(mkId)) throw err('ח״כ לא קיים');
  if (db.prepare('SELECT 1 FROM draft_picks WHERE league_id=? AND mk_id=?').get(L.id, mkId)) throw err('הח״כ כבר נבחר');
  tx(() => {
    db.prepare('INSERT INTO draft_picks(league_id,pick_no,team_id,mk_id,at,auto) VALUES(?,?,?,?,?,?)').run(L.id, L.draft_pick, team.id, mkId, now(), auto ? 1 : 0);
    db.prepare('DELETE FROM draft_queue WHERE mk_id=? AND team_id IN (SELECT id FROM teams WHERE league_id=?)').run(mkId, L.id);
    const next = L.draft_pick + 1;
    if (next >= total) finishDraft(L);
    else db.prepare('UPDATE leagues SET draft_pick=?, pick_deadline=? WHERE id=?').run(next, deadline(L), L.id);
  });
  return team.id;
}
function finishDraft(L) {
  const picks = db.prepare('SELECT * FROM draft_picks WHERE league_id=?').all(L.id);
  const ins = db.prepare("INSERT INTO rosters(team_id,mk_id,from_day,how) VALUES(?,?,?,'draft')");
  picks.forEach(p => ins.run(p.team_id, p.mk_id, L.season_start));
  db.prepare("UPDATE leagues SET status='season', pick_deadline=NULL WHERE id=?").run(L.id);
  activity(L.id, 'draft', null, 'הדראפט הסתיים — העונה התחילה!');
}
export function autoPickFor(L) {
  const T = teamsOf(L.id);
  const team = T.find(t => t.draft_slot === slotForPick(L.draft_pick, T.length));
  const taken = new Set(db.prepare('SELECT mk_id FROM draft_picks WHERE league_id=?').all(L.id).map(r => r.mk_id));
  const q = db.prepare('SELECT mk_id FROM draft_queue WHERE team_id=? ORDER BY pos').all(team.id).map(r => r.mk_id).find(id => !taken.has(id));
  let pick = q;
  if (!pick) { const { val } = values(L.season_start, END(L)); pick = Object.keys(val).map(Number).filter(id => !taken.has(id)).sort((a, b) => val[b] - val[a])[0]; }
  if (!pick) { tx(() => finishDraft(L)); return; } // אין יותר ח"כים פנויים
  makePick(null, L, pick, { auto: true });
}
export function setQueue(user, L, ids) {
  const me = myTeam(L, user); if (!me) throw err('אין לך קבוצה בליגה', 403);
  tx(() => { db.prepare('DELETE FROM draft_queue WHERE team_id=?').run(me.id); ids.slice(0, 40).forEach((id, i) => db.prepare('INSERT OR IGNORE INTO draft_queue(team_id,mk_id,pos) VALUES(?,?,?)').run(me.id, Number(id), i)); });
}
export function resetDraft(user, L) {
  if (!isCommish(L, user)) throw err('רק מנהל הליגה', 403);
  tx(() => {
    db.prepare('DELETE FROM draft_picks WHERE league_id=?').run(L.id);
    db.prepare('DELETE FROM rosters WHERE team_id IN (SELECT id FROM teams WHERE league_id=?)').run(L.id);
    db.prepare("UPDATE leagues SET status='setup', draft_pick=0, pick_deadline=NULL WHERE id=?").run(L.id);
    activity(L.id, 'draft', null, 'הדראפט אופס על ידי המנהל');
  });
}
// שעון: מתחיל דראפט חי בזמנו, ובוחר אוטומטית כשהזמן נגמר
export function tick() {
  const t = now();
  for (const L of db.prepare("SELECT * FROM leagues WHERE status='setup' AND draft_type='live' AND draft_time IS NOT NULL AND draft_time<=?").all(t)) {
    try { startDraft(null, L); } catch (e) { db.prepare('UPDATE leagues SET draft_time=NULL WHERE id=?').run(L.id); activity(L.id, 'draft', null, 'הדראפט לא התחיל: ' + e.message); }
  }
  for (const L of db.prepare("SELECT * FROM leagues WHERE status='drafting' AND pick_deadline IS NOT NULL AND pick_deadline<=?").all(t)) {
    try { autoPickFor(L); } catch (e) { console.error('autopick', L.id, e.message); }
  }
}

// ---------- טריידים ----------
export function proposeTrade(user, L, b) {
  if (L.status !== 'season') throw err('טריידים אפשריים רק בזמן העונה');
  const me = myTeam(L, user); if (!me) throw err('אין לך קבוצה בליגה', 403);
  const other = db.prepare('SELECT * FROM teams WHERE id=? AND league_id=?').get(Number(b.to_team), L.id);
  if (!other || other.id === me.id) throw err('קבוצה לא תקינה');
  const give = [...new Set((b.give || []).map(Number))], get = [...new Set((b.get || []).map(Number))];
  if (!give.length || give.length !== get.length) throw err('טרייד חייב להיות שווה במספר הח״כים (1 על 1, 2 על 2...)');
  const mine = currentRoster(me.id), theirs = currentRoster(other.id);
  if (!give.every(id => mine.includes(id)) || !get.every(id => theirs.includes(id))) throw err('אחד הח״כים כבר לא בקבוצה');
  const r = db.prepare('INSERT INTO trades(league_id,from_team,to_team,give,get,note,status,created) VALUES(?,?,?,?,?,?,?,?)').run(L.id, me.id, other.id, JSON.stringify(give), JSON.stringify(get), clean(b.note, 200), 'proposed', now());
  activity(L.id, 'trade', me.id, `${me.name} הציע/ה טרייד ל${other.name}`);
  return Number(r.lastInsertRowid);
}
export function decideTrade(user, L, tradeId, action) {
  const T = db.prepare('SELECT * FROM trades WHERE id=? AND league_id=?').get(tradeId, L.id);
  if (!T) throw err('טרייד לא נמצא', 404);
  const me = myTeam(L, user);
  const desc = () => `${teamName(T.from_team)} ⇄ ${teamName(T.to_team)}: ${JSON.parse(T.give).map(mkName).join(', ')} תמורת ${JSON.parse(T.get).map(mkName).join(', ')}`;
  const set = s => db.prepare('UPDATE trades SET status=?, decided=? WHERE id=?').run(s, now(), T.id);
  if (action === 'cancel') { if (T.status !== 'proposed' || me?.id !== T.from_team) throw err('אין הרשאה', 403); set('cancelled'); return; }
  if (action === 'reject') { if (T.status !== 'proposed' || me?.id !== T.to_team) throw err('אין הרשאה', 403); set('rejected'); activity(L.id, 'trade', T.to_team, `${teamName(T.to_team)} דחה/תה טרייד מ${teamName(T.from_team)}`); return; }
  if (action === 'accept') {
    if (T.status !== 'proposed' || me?.id !== T.to_team) throw err('אין הרשאה', 403);
    if (L.trade_review === 'commish') { set('accepted'); activity(L.id, 'trade', T.to_team, `טרייד ממתין לאישור המנהל — ${desc()}`); return; }
    return executeTrade(L, T, desc);
  }
  if (action === 'approve' || action === 'veto') {
    if (!isCommish(L, user) || !['accepted', 'proposed'].includes(T.status)) throw err('אין הרשאה', 403);
    if (action === 'veto') { set('vetoed'); activity(L.id, 'trade', null, `המנהל ביטל טרייד — ${desc()}`); return; }
    if (T.status !== 'accepted') throw err('הצד השני עוד לא אישר');
    return executeTrade(L, T, desc);
  }
  throw err('פעולה לא מוכרת');
}
function executeTrade(L, T, desc) {
  const give = JSON.parse(T.give), get = JSON.parse(T.get);
  if (!give.every(id => currentRoster(T.from_team).includes(id)) || !get.every(id => currentRoster(T.to_team).includes(id))) {
    db.prepare("UPDATE trades SET status='cancelled', decided=? WHERE id=?").run(now(), T.id); throw err('הסגלים השתנו — הטרייד בוטל');
  }
  const day = ilDay();
  tx(() => {
    const move = (mk, from, to) => {
      const r = db.prepare('SELECT * FROM rosters WHERE team_id=? AND mk_id=? AND to_day IS NULL').get(from, mk);
      if (r.from_day >= day) db.prepare('DELETE FROM rosters WHERE id=?').run(r.id); else db.prepare('UPDATE rosters SET to_day=? WHERE id=?').run(prevDay(day), r.id);
      db.prepare("INSERT INTO rosters(team_id,mk_id,from_day,how) VALUES(?,?,?,'trade')").run(to, mk, day);
    };
    give.forEach(mk => move(mk, T.from_team, T.to_team)); get.forEach(mk => move(mk, T.to_team, T.from_team));
    db.prepare("UPDATE trades SET status='done', decided=? WHERE id=?").run(now(), T.id);
    activity(L.id, 'trade', null, `טרייד בוצע — ${desc()}`);
  });
}
export function tradesFor(L, user) {
  const me = myTeam(L, user), commish = isCommish(L, user);
  return db.prepare('SELECT * FROM trades WHERE league_id=? ORDER BY id DESC LIMIT 60').all(L.id)
    .filter(t => t.status === 'done' || commish || [t.from_team, t.to_team].includes(me?.id))
    .map(t => ({ ...t, give: JSON.parse(t.give).map(id => ({ id, name: mkName(id) })), get: JSON.parse(t.get).map(id => ({ id, name: mkName(id) })), from_name: teamName(t.from_team), to_name: teamName(t.to_team) }));
}

// ---------- טבלה ----------
export function standings(L) {
  const end = END(L), teams = teamsOf(L.id);
  const tot = db.prepare(`SELECT r.team_id, e.cat, SUM(e.val) v FROM rosters r JOIN teams t ON t.id=r.team_id
    JOIN ev e ON e.mk_id=r.mk_id AND e.day>=MAX(r.from_day,?) AND e.day<=MIN(COALESCE(r.to_day,'9999-12-31'),?)
    WHERE t.league_id=? GROUP BY r.team_id, e.cat`).all(L.season_start, end, L.id);
  const T = Object.fromEntries(teams.map(t => [t.id, Object.fromEntries(CATS.map(([c]) => [c, 0]))]));
  for (const r of tot) T[r.team_id][r.cat] = Math.round(r.v * 10) / 10;
  const live = L.status === 'season' || L.status === 'done' ? liveCats(L.season_start, end) : new Set();
  const pts = Object.fromEntries(teams.map(t => [t.id, {}]));
  for (const [c] of CATS) {
    if (!live.has(c)) continue;
    const o = teams.map(t => [T[t.id][c], t.id]).sort((a, b) => b[0] - a[0]);
    for (let i = 0; i < o.length;) {
      let j = i; while (j < o.length && o[j][0] === o[i][0]) j++;
      let s = 0; for (let k = i; k < j; k++) s += teams.length - k;
      for (let k = i; k < j; k++) pts[o[k][1]][c] = s / (j - i);
      i = j;
    }
  }
  const rows = teams.map(t => ({ id: t.id, name: t.name, abbrev: t.abbrev, owner: t.owner_name, owner_pic: t.owner_pic, user_id: t.user_id, totals: T[t.id], points: pts[t.id], total: Object.values(pts[t.id]).reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  rows.forEach((r, i) => r.rank = i > 0 && r.total === rows[i - 1].total ? rows[i - 1].rank : i + 1);
  return { live: [...live], rows };
}

// ---------- תצוגות ----------
export function leagueView(L, user) {
  const me = myTeam(L, user);
  return {
    league: { ...L, invite_code: me || isCommish(L, user) ? L.invite_code : undefined, owner_name: db.prepare('SELECT name FROM users WHERE id=?').get(L.owner_id)?.name },
    me: { team_id: me?.id || null, commish: isCommish(L, user), member: !!me },
    cats: CATS, standings: standings(L), teams: teamsOf(L.id).map(t => ({ id: t.id, name: t.name, abbrev: t.abbrev, owner: t.owner_name, owner_pic: t.owner_pic, slot: t.draft_slot, size: currentRoster(t.id).length })),
    activity: db.prepare('SELECT * FROM activity WHERE league_id=? ORDER BY id DESC LIMIT 25').all(L.id),
    pending_trades: me ? db.prepare("SELECT count(*) n FROM trades WHERE league_id=? AND ((status='proposed' AND to_team=?) OR (status='accepted' AND ?))").get(L.id, me.id, isCommish(L, user) ? 1 : 0).n : 0,
  };
}
export function teamView(L, teamId) {
  const t = db.prepare('SELECT t.*, u.name owner_name, u.picture owner_pic FROM teams t LEFT JOIN users u ON u.id=t.user_id WHERE t.id=? AND t.league_id=?').get(teamId, L.id);
  if (!t) throw err('קבוצה לא נמצאה', 404);
  const end = END(L);
  const { S, val } = values(L.season_start, end);
  const contrib = {};
  for (const r of db.prepare(`SELECT r.mk_id, e.cat, SUM(e.val) v FROM rosters r JOIN ev e ON e.mk_id=r.mk_id AND e.day>=MAX(r.from_day,?) AND e.day<=MIN(COALESCE(r.to_day,'9999-12-31'),?) WHERE r.team_id=? GROUP BY r.mk_id, e.cat`).all(L.season_start, end, t.id))
    (contrib[r.mk_id] ||= {})[r.cat] = Math.round(r.v * 10) / 10;
  const cur = db.prepare('SELECT r.*, m.name, m.faction, m.role FROM rosters r JOIN mk m ON m.id=r.mk_id WHERE r.team_id=? AND r.to_day IS NULL ORDER BY m.name').all(t.id);
  const past = db.prepare('SELECT r.*, m.name FROM rosters r JOIN mk m ON m.id=r.mk_id WHERE r.team_id=? AND r.to_day IS NOT NULL').all(t.id);
  const draftList = db.prepare('SELECT * FROM draft_picks WHERE team_id=? ORDER BY pick_no').all(t.id).map(p => ({ ...p, mk_name: mkName(p.mk_id) }));
  const st = standings(L).rows.find(r => r.id === t.id);
  return { team: { id: t.id, name: t.name, abbrev: t.abbrev, owner: t.owner_name, owner_pic: t.owner_pic, user_id: t.user_id }, standing: st,
    roster: cur.map(r => ({ mk_id: r.mk_id, name: r.name, faction: r.faction, role: r.role, since: r.from_day, how: r.how, season: S[r.mk_id] || {}, contrib: contrib[r.mk_id] || {}, value: val[r.mk_id] ?? 0 })),
    past: past.map(r => ({ mk_id: r.mk_id, name: r.name, from: r.from_day, to: r.to_day, contrib: contrib[r.mk_id] || {} })), draft: draftList };
}
export function playersView(L) {
  const from = L ? L.season_start : '2000-01-01', to = L ? END(L) : '9999-12-31';
  const { S, val, live } = values(from, to);
  const owners = L ? ownerMap(L) : {};
  const drafted = L && L.status === 'drafting' ? Object.fromEntries(db.prepare('SELECT mk_id, team_id FROM draft_picks WHERE league_id=?').all(L.id).map(r => [r.mk_id, r.team_id])) : {};
  const ranks = {}; Object.keys(val).sort((a, b) => val[b] - val[a]).forEach((id, i) => ranks[id] = i + 1);
  return { live, players: db.prepare('SELECT id,name,faction,role,active FROM mk WHERE active=1 ORDER BY name').all()
    .map(m => ({ ...m, stats: S[m.id] || {}, value: val[m.id] ?? 0, rank: ranks[m.id], team_id: owners[m.id] || drafted[m.id] || null })) };
}
export function mkCard(mkId, L) {
  const m = db.prepare('SELECT * FROM mk WHERE id=?').get(mkId); if (!m) throw err('ח״כ לא נמצא', 404);
  const from = L ? L.season_start : '2000-01-01', to = L ? END(L) : '9999-12-31';
  const { S, val, live } = values(from, to);
  const ids = Object.keys(val).map(Number);
  const rankIn = c => 1 + ids.filter(id => (S[id]?.[c] || 0) > (S[mkId]?.[c] || 0)).length;
  const daily = {};
  for (const r of db.prepare('SELECT day, cat, SUM(val) v FROM ev WHERE mk_id=? AND day>=? AND day<=? GROUP BY day, cat ORDER BY day DESC').all(mkId, from, to))
    (daily[r.day] ||= {})[r.cat] = Math.round(r.v * 10) / 10;
  const bills = db.prepare(`SELECT b.id, b.name, b.submitted, i.primary_init,
      (SELECT group_concat(stage||':'||day) FROM bill_event e WHERE e.bill_id=b.id) stages
    FROM bill_initiator i JOIN bill b ON b.id=i.bill_id WHERE i.mk_id=? ORDER BY i.primary_init DESC, b.submitted DESC LIMIT 80`).all(mkId);
  const owner = L ? db.prepare(`SELECT t.id, t.name FROM rosters r JOIN teams t ON t.id=r.team_id WHERE t.league_id=? AND r.mk_id=? AND r.to_day IS NULL`).get(L.id, mkId) : null;
  const history = L ? db.prepare(`SELECT t.name, r.from_day, r.to_day, r.how FROM rosters r JOIN teams t ON t.id=r.team_id WHERE t.league_id=? AND r.mk_id=? ORDER BY r.from_day`).all(L.id, mkId) : [];
  return { mk: { id: m.id, name: m.name, faction: m.faction, role: m.role, active: !!m.active }, live, season: S[mkId] || {},
    ranks: Object.fromEntries(CATS.map(([c]) => [c, rankIn(c)])), value: val[mkId] ?? 0, of: ids.length,
    daily: Object.entries(daily).slice(0, 40).map(([day, v]) => ({ day, ...v })), bills, owner, history,
    knesset_url: `https://main.knesset.gov.il/mk/apps/mk/mk-personal-details/${m.site_id || ''}` };
}
export function myLeagues(user) {
  return db.prepare(`SELECT l.id, l.name, l.status, l.draft_type, l.draft_time, t.id team_id, t.name team_name,
      (SELECT count(*) FROM teams x WHERE x.league_id=l.id) n_teams, l.max_teams
    FROM teams t JOIN leagues l ON l.id=t.league_id WHERE t.user_id=? ORDER BY l.created DESC`).all(user.id)
    .map(l => ({ ...l, rank: l.status === 'season' ? standings(getLeague(l.id)).rows.find(r => r.id === l.team_id)?.rank : null }));
}

// ---------- ליגת הדגמה: 10 קבוצות בוטים, דראפט אוטומטי ----------
export function demoLeague(owner) {
  const names = ['המורדים', 'הנורבגים', 'רוב מיוחס', 'ועדת הכספים', 'דיון מהיר', 'קריאה טרומית', 'ספסל אחורי', 'סיעת יחיד', 'חוק ההסדרים'];
  const id = createLeague(owner, { name: 'ליגת הדגמה', season_start: '2026-11-10', max_teams: 10, team_name: 'הקואליציה' });
  const L0 = getLeague(id);
  names.forEach((n, i) => {
    const email = `bot${i + 1}@demo.local`;
    db.prepare('INSERT OR IGNORE INTO users(email,name,created,last_seen) VALUES(?,?,?,?)').run(email, `בוט ${i + 1}`, now(), null);
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    joinLeague(u, L0.invite_code, n);
  });
  setOrder(owner, getLeague(id), 'random');
  startDraft(owner, getLeague(id));
  for (let k = 0; k < 200 && getLeague(id).status === 'drafting'; k++) autoPickFor(getLeague(id));
  return id;
}

// ---------- ניהול על ----------
export const admin = {
  overview: () => ({
    users: db.prepare('SELECT count(*) n FROM users').get().n, leagues: db.prepare('SELECT status, count(*) n FROM leagues GROUP BY status').all(),
    teams: db.prepare('SELECT count(*) n FROM teams').get().n, trades: db.prepare("SELECT count(*) n FROM trades WHERE status='done'").get().n,
    active_week: db.prepare('SELECT count(*) n FROM users WHERE last_seen>?').get(new Date(Date.now() - 7 * 864e5).toISOString()).n,
  }),
  users: () => db.prepare(`SELECT u.id,u.name,u.email,u.picture,u.is_super,u.blocked,u.created,u.last_seen,(SELECT count(*) FROM teams t WHERE t.user_id=u.id) leagues FROM users u ORDER BY u.id DESC`).all(),
  setUser: (id, b) => {
    if (b.blocked != null) { db.prepare('UPDATE users SET blocked=? WHERE id=?').run(b.blocked ? 1 : 0, id); if (b.blocked) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id); }
    if (b.is_super != null) db.prepare('UPDATE users SET is_super=? WHERE id=?').run(b.is_super ? 1 : 0, id);
  },
  leagues: () => db.prepare(`SELECT l.id,l.name,l.status,l.draft_type,l.created,u.name owner,(SELECT count(*) FROM teams t WHERE t.league_id=l.id) n_teams,l.max_teams,l.season_start
    FROM leagues l LEFT JOIN users u ON u.id=l.owner_id ORDER BY l.created DESC`).all(),
  deleteLeague: id => db.prepare('DELETE FROM leagues WHERE id=?').run(id),
  setLeagueStatus: (id, status) => { if (['setup', 'drafting', 'season', 'done'].includes(status)) db.prepare('UPDATE leagues SET status=? WHERE id=?').run(status, id); },
};
