// קואליציית 61 — שרת + jobs. Node 22.5+ , בלי תלויות.
//   node server.mjs                 → שרת ווב (PORT, ברירת מחדל 8787)
//   node server.mjs job nightly|presence|committees|mks|votes|bills|qm
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { db, meta } from './lib/db.mjs';
import * as J from './lib/jobs.mjs';
import * as G from './lib/league.mjs';
import { GOOGLE_CLIENT_ID, verifyGoogle, upsertUser, newSession, endSession, currentUser, publicUser } from './lib/auth.mjs';

const PORT = Number(process.env.PORT || 8787);
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const PUB = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');

const [cmd, a1] = process.argv.slice(2);
if (cmd === 'job') {
  const fn = { nightly: J.jobNightly, presence: J.jobPresence, committees: J.jobCommittees, mks: J.jobMks, votes: J.jobVotes, bills: J.jobBills, qm: J.jobQueriesMotions }[a1];
  if (!fn) { console.error('jobs: nightly | presence | committees | mks | votes | bills | qm'); process.exit(1); }
  try { await fn(); } catch (e) { console.error(`job ${a1} failed:`, e.message); process.exit(1); }
  process.exit(0);
}

// ---------- HTTP helpers ----------
const json = (res, code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, bad) => { let s = ''; req.on('data', c => { s += c; if (s.length > 2e6) req.destroy(); }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } }); });
const err = (m, code = 400) => Object.assign(new Error(m), { code });
const STATIC = { '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/app.css': ['app.css', 'text/css; charset=utf-8'] };
const keyOk = b => ADMIN_KEY && b.key === ADMIN_KEY;

function needLeague(id, u, { member = true } = {}) {
  const L = G.getLeague(id); if (!L) throw err('ליגה לא נמצאה', 404);
  if (member && !u) throw err('צריך להתחבר', 401);
  if (member && !u.is_super && !db.prepare('SELECT 1 FROM teams WHERE league_id=? AND user_id=?').get(L.id, u.id)) throw err('אין לך גישה לליגה הזאת', 403);
  return L;
}

// ---------- router ----------
const routes = [];
const on = (method, pattern, fn) => routes.push([method, new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[\\w-]+)') + '$'), fn]);

on('GET', '/api/me', ({ u }) => ({ user: publicUser(u), google_client_id: GOOGLE_CLIENT_ID, leagues: u ? G.myLeagues(u) : [] }));
on('POST', '/api/auth/google', async ({ b, res }) => {
  const g = await verifyGoogle(b.credential); const u = upsertUser(g);
  if (u.blocked) throw err('המשתמש חסום', 403);
  return { __cookie: newSession(u.id), user: publicUser(u) };
});
on('POST', '/api/auth/key', ({ b }) => { // כניסת חירום למנהל העל עם ADMIN_KEY
  if (!keyOk(b)) throw err('מפתח שגוי', 403);
  const u = upsertUser({ sub: null, email: 'admin@local', name: 'מנהל מערכת', picture: '' });
  db.prepare('UPDATE users SET is_super=1 WHERE id=?').run(u.id);
  return { __cookie: newSession(u.id) };
});
on('POST', '/api/auth/logout', ({ req }) => ({ __cookie: endSession(req) }));

on('POST', '/api/leagues', ({ u, b }) => ({ id: G.createLeague(u, b) }));
on('GET', '/api/invite/:code', ({ p }) => G.inviteInfo(p.code));
on('POST', '/api/invite/:code/join', ({ u, p, b }) => ({ id: G.joinLeague(u, p.code, b.team_name) }));

on('GET', '/api/l/:id', ({ u, p }) => G.leagueView(needLeague(p.id, u), u));
on('POST', '/api/l/:id/settings', ({ u, p, b }) => G.updateSettings(u, needLeague(p.id, u), b));
on('POST', '/api/l/:id/order', ({ u, p, b }) => G.setOrder(u, needLeague(p.id, u), b.order));
on('POST', '/api/l/:id/team/:tid', ({ u, p, b }) => G.updateTeam(u, needLeague(p.id, u), Number(p.tid), b));
on('POST', '/api/l/:id/team/:tid/remove', ({ u, p }) => G.removeTeam(u, needLeague(p.id, u), Number(p.tid)));
on('GET', '/api/l/:id/team/:tid', ({ u, p }) => G.teamView(needLeague(p.id, u), Number(p.tid)));
on('GET', '/api/l/:id/players', ({ u, p }) => G.playersView(needLeague(p.id, u)));
on('GET', '/api/l/:id/mk/:mk', ({ u, p }) => G.mkCard(Number(p.mk), needLeague(p.id, u)));
on('GET', '/api/l/:id/draft', ({ u, p }) => G.draftState(needLeague(p.id, u), u));
on('POST', '/api/l/:id/draft/start', ({ u, p }) => G.startDraft(u, needLeague(p.id, u)));
on('POST', '/api/l/:id/draft/pick', ({ u, p, b }) => ({ team: G.makePick(u, needLeague(p.id, u), Number(b.mk_id)) }));
on('POST', '/api/l/:id/draft/queue', ({ u, p, b }) => G.setQueue(u, needLeague(p.id, u), b.queue || []));
on('POST', '/api/l/:id/draft/reset', ({ u, p }) => G.resetDraft(u, needLeague(p.id, u)));
on('GET', '/api/l/:id/trades', ({ u, p }) => G.tradesFor(needLeague(p.id, u), u));
on('POST', '/api/l/:id/trades', ({ u, p, b }) => ({ id: G.proposeTrade(u, needLeague(p.id, u), b) }));
on('POST', '/api/l/:id/trades/:tid', ({ u, p, b }) => G.decideTrade(u, needLeague(p.id, u), Number(p.tid), b.action));

on('GET', '/api/players', () => G.playersView(null));
on('GET', '/api/mk/:mk', ({ p }) => G.mkCard(Number(p.mk), null));

// ניהול על
const sup = u => { if (!u?.is_super) throw err('רק מנהל מערכת', 403); };
on('GET', '/api/admin/overview', ({ u }) => { sup(u); return { ...G.admin.overview(), data: dataStatus() }; });
on('GET', '/api/admin/users', ({ u }) => { sup(u); return G.admin.users(); });
on('POST', '/api/admin/users/:uid', ({ u, p, b }) => { sup(u); if (Number(p.uid) === u.id && (b.blocked || b.is_super === false)) throw err('אי אפשר לחסום או להוריד הרשאה לעצמך'); G.admin.setUser(Number(p.uid), b); });
on('GET', '/api/admin/leagues', ({ u }) => { sup(u); return G.admin.leagues(); });
on('POST', '/api/admin/leagues/:id', ({ u, p, b }) => { sup(u); if (b.action === 'delete') G.admin.deleteLeague(p.id); else if (b.status) G.admin.setLeagueStatus(p.id, b.status); });
on('POST', '/api/admin/demo', ({ u }) => { sup(u); return { id: G.demoLeague(u) }; });
on('POST', '/api/admin/run', ({ u, b }) => { if (!(u?.is_super || keyOk(b))) throw err('אין הרשאה', 403); return runJob(b.job, b); });
on('POST', '/api/admin/diag', ({ u, b }) => { if (!(u?.is_super || keyOk(b))) throw err('אין הרשאה', 403); return dataStatus(); });
on('POST', '/api/admin/presence-import', ({ b }) => { if (!keyOk(b)) throw err('מפתח שגוי', 403); return J.importPresence(b.rows || []); });
on('GET', '/api/health', () => ({ ok: true, last_nightly: meta.get('last_nightly'), last_presence: meta.get('last_presence') }));

function dataStatus() {
  return {
    meta: db.prepare('SELECT * FROM meta').all(),
    events: db.prepare('SELECT cat, count(*) n, round(sum(val),1) total, max(day) last_day FROM ev GROUP BY cat').all(),
    mks: db.prepare('SELECT count(*) n, sum(active) active, sum(site_id IS NULL AND active=1) unmapped FROM mk').get(),
    committee_docs: db.prepare("SELECT substr(status,1,8) st, count(*) n FROM committee_doc GROUP BY st").all(),
  };
}
const JOBS = { nightly: J.jobNightly, presence: J.jobPresence, committees: J.jobCommittees, 'committees-reset': () => J.jobCommittees({ reset: true }),
  'zman-clear': async () => db.exec("DELETE FROM presence WHERE source='zman'") };
function runJob(name) {
  const fn = JOBS[name]; if (!fn) throw err('job לא מוכר');
  fn().catch(e => console.error('job', name, 'failed:', e.message));
  return { started: name };
}

const server = http.createServer(async (req, res) => {
  const u0 = new URL(req.url, 'http://x'), p = u0.pathname;
  if (p === '/api/admin/presence-import') {
    res.setHeader('Access-Control-Allow-Origin', 'https://zmanknesset.co.il'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }
  try {
    if (!p.startsWith('/api/')) {
      const [f, type] = STATIC[p] || ['index.html', 'text/html; charset=utf-8'];
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(PUB, f)));
    }
    if (req.method === 'POST' && req.headers['content-type']?.includes('json') !== true && p !== '/api/admin/presence-import') throw err('Content-Type');
    for (const [m, re, fn] of routes) {
      if (m !== req.method) continue;
      const mt = p.match(re); if (!mt) continue;
      const b = req.method === 'POST' ? await body(req) : {};
      const out = await fn({ req, res, u: currentUser(req), p: mt.groups || {}, b, q: u0.searchParams });
      const cookie = out?.__cookie; if (out) delete out.__cookie;
      return json(res, 200, out ?? { ok: true }, cookie ? { 'Set-Cookie': cookie } : {});
    }
    json(res, 404, { error: 'not found' });
  } catch (e) { json(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 400, { error: e.message }); }
});
server.listen(PORT, () => console.log(`k61 on :${PORT}`));

// ---------- מתזמן פנימי. לכבות עם SCHEDULER=0 ----------
setInterval(() => { try { G.tick(); } catch (e) { console.error('tick', e.message); } }, 2000);
if (process.env.SCHEDULER !== '0') {
  const running = new Set();
  const run = async (name, fn) => {
    if (running.has(name)) return; running.add(name);
    try { await fn(); } catch (e) { console.error(new Date().toISOString(), `job ${name} failed:`, e.message); }
    finally { running.delete(name); }
  };
  const ilHM = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false });
  setInterval(() => run('presence', J.jobPresence), Number(process.env.POLL_MINUTES || 5) * 60e3);
  let lastNightly = '';
  setInterval(() => {
    const hm = ilHM(), day = J.ilDay();
    if (hm >= '05:00' && lastNightly !== day) { lastNightly = day; run('nightly', async () => { await J.jobNightly(); await J.jobCommittees(); }); }
    else if (!meta.get('last_nightly') && hm.endsWith('0')) run('nightly', J.jobNightly);
  }, 60e3);
  if (!meta.get('last_nightly')) { lastNightly = J.ilDay(); run('nightly', async () => { await J.jobNightly(); await J.jobPresence(); await J.jobCommittees(); }); }
  else { if (J.ilDay(new Date(meta.get('last_nightly'))) === J.ilDay()) lastNightly = J.ilDay(); run('presence', J.jobPresence); }
}
