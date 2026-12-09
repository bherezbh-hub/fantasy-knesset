// קואליציית 61 — שרת + jobs. Node 22.5+ , בלי תלויות.
//   node server.mjs                 → שרת ווב (PORT, ברירת מחדל 8787)
//   node server.mjs job nightly     → ח"כים + הצבעות + הצעות חוק + שאילתות/הצעות לסדר (פעם בלילה)
//   node server.mjs job presence    → דגימת נוכחות במשכן (כל 5 דקות)
//   node server.mjs job committees  → פענוח פרוטוקולי ועדות (פעם בלילה, אחרי nightly)
//   node server.mjs new-league "שם" 2026-11-10 [end]   → יוצר ליגה ומדפיס קישורים
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { db, meta } from './lib/db.mjs';
import * as J from './lib/jobs.mjs';
import { CATS, createLeague, auth, mkStats, standings, assign } from './lib/league.mjs';

const PORT = Number(process.env.PORT || 8787);
const ADMIN_KEY = process.env.ADMIN_KEY || '';          // ליצירת ליגות מהדפדפן (/admin)
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const PUB = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');

const [cmd, a1, a2, a3] = process.argv.slice(2);
if (cmd === 'job') {
  const fn = { nightly: J.jobNightly, presence: J.jobPresence, committees: J.jobCommittees, mks: J.jobMks, votes: J.jobVotes, bills: J.jobBills, qm: J.jobQueriesMotions }[a1];
  if (!fn) { console.error('jobs: nightly | presence | committees | mks | votes | bills | qm'); process.exit(1); }
  try { await fn(); } catch (e) { console.error(new Date().toISOString(), `job ${a1} failed:`, e.message); process.exit(1); }
  process.exit(0);
}
if (cmd === 'new-league') {
  const L = createLeague({ name: a1 || 'ליגה', start_day: a2 || J.KNESSET_START, end_day: a3 || null });
  printLinks(L); process.exit(0);
}
function printLinks(L) {
  console.log(`ליגה: ${L.name}\nמנהל:  ${BASE_URL}/l/${L.id}?t=${L.admin}\nצפייה: ${BASE_URL}/l/${L.id}`);
  L.teams.forEach(t => console.log(`  ${t.name}: ${BASE_URL}/l/${L.id}?t=${t.token}`));
}

// ---------- HTTP ----------
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, bad) => { let s = ''; req.on('data', c => { s += c; if (s.length > 2e6) req.destroy(); }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } }); });
const getLeague = id => db.prepare('SELECT * FROM league WHERE id=?').get(id);
const clean = (s, n = 40) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

// מטמון קצר: כל הליגות קוראות את אותם נתוני כנסת, אז החישוב זול גם עם הרבה ליגות
const cache = new Map();
function cached(key, ms, fn) { const c = cache.get(key); if (c && Date.now() - c.t < ms) return c.v; const v = fn(); cache.set(key, { t: Date.now(), v }); return v; }
const bust = id => { for (const k of cache.keys()) if (k.includes(id)) cache.delete(k); };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (p === '/api/admin/presence-import') { // ייבוא שעות עבר מהדפדפן (כש-zmanknesset חוסם את השרת)
    res.setHeader('Access-Control-Allow-Origin', 'https://zmanknesset.co.il');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }
  try {
    if (req.method === 'GET' && (p === '/' || p === '/admin' || /^\/l\/[\w-]+$/.test(p))) {
      const f = p.startsWith('/l/') ? 'index.html' : 'admin.html';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(PUB, f)));
    }
    if (p === '/api/health') return json(res, 200, { ok: true, last_nightly: meta.get('last_nightly'), last_presence: meta.get('last_presence'), last_vote_id: meta.get('last_vote_id') });

    let m;
    if ((m = p.match(/^\/api\/l\/([\w-]+)$/)) && req.method === 'GET') {
      const L = getLeague(m[1]); if (!L) return json(res, 404, { error: 'ליגה לא נמצאה' });
      const a = auth(L.id, u.searchParams.get('t'));
      const data = cached('L:' + L.id, 60e3, () => ({
        league: { id: L.id, name: L.name, start_day: L.start_day, end_day: L.end_day, locked: !!L.locked },
        cats: CATS, ...standings(L),
        mks: db.prepare('SELECT id,name,faction,role,active FROM mk').all(),
        stats: mkStats(L),
        updated: { nightly: meta.get('last_nightly'), presence: meta.get('last_presence') },
      }));
      const links = a.role === 'admin' ? db.prepare('SELECT id,name,token FROM team WHERE league_id=? ORDER BY slot').all(L.id) : undefined;
      return json(res, 200, { ...data, me: a, links });
    }
    if ((m = p.match(/^\/api\/l\/([\w-]+)\/(assign|team|lock)$/)) && req.method === 'POST') {
      const L = getLeague(m[1]); if (!L) return json(res, 404, { error: 'ליגה לא נמצאה' });
      const b = await body(req); const a = auth(L.id, b.t);
      if (m[2] === 'assign') {
        // מנהל משייך לכל קבוצה. בעל קבוצה: רק לקבוצה שלו, ורק ח"כ פנוי או שלו
        const teamId = b.teamId == null ? null : Number(b.teamId), mkId = Number(b.mkId);
        if (a.role !== 'admin') {
          if (a.role !== 'owner') return json(res, 403, { error: 'אין הרשאה' });
          const holder = db.prepare(`SELECT r.team_id FROM roster r JOIN team t ON t.id=r.team_id WHERE t.league_id=? AND r.mk_id=? AND r.to_day IS NULL`).get(L.id, mkId)?.team_id;
          if (!((teamId === a.teamId && holder == null) || (teamId == null && holder === a.teamId))) return json(res, 403, { error: 'אפשר רק לבחור ח״כ פנוי לקבוצה שלך או לשחרר ח״כ שלך' });
        }
        assign(L, mkId, teamId); bust(L.id); return json(res, 200, { ok: true });
      }
      if (m[2] === 'team') {
        const t = db.prepare('SELECT id FROM team WHERE id=? AND league_id=?').get(Number(b.teamId), L.id);
        if (!t || !(a.role === 'admin' || (a.role === 'owner' && a.teamId === t.id))) return json(res, 403, { error: 'אין הרשאה' });
        db.prepare('UPDATE team SET name=COALESCE(?,name), owner=COALESCE(?,owner) WHERE id=?').run(b.name != null ? clean(b.name) : null, b.owner != null ? clean(b.owner) : null, t.id);
        bust(L.id); return json(res, 200, { ok: true });
      }
      if (m[2] === 'lock') {
        if (a.role !== 'admin') return json(res, 403, { error: 'אין הרשאה' });
        db.prepare('UPDATE league SET locked=? WHERE id=?').run(b.locked ? 1 : 0, L.id); bust(L.id); return json(res, 200, { ok: true });
      }
    }
    if (p === '/api/admin/diag' && req.method === 'POST') {
      const b = await body(req);
      if (!ADMIN_KEY || b.key !== ADMIN_KEY) return json(res, 403, { error: 'מפתח שגוי' });
      return json(res, 200, {
        meta: db.prepare('SELECT * FROM meta').all(),
        events: db.prepare('SELECT cat, count(*) n, round(sum(val),1) total FROM ev GROUP BY cat').all(),
        unmapped: db.prepare('SELECT name FROM mk WHERE active=1 AND site_id IS NULL').all(),
        committee_docs: db.prepare("SELECT substr(status,1,12) st, count(*) n FROM committee_doc GROUP BY st").all(),
        committee_samples: db.prepare('SELECT status, sample FROM committee_doc ORDER BY rowid DESC LIMIT 4').all(),
        leagues: db.prepare('SELECT id, name, start_day, locked FROM league').all(),
      });
    }
    if (p === '/api/admin/presence-import' && req.method === 'POST') {
      const b = await body(req);
      if (!ADMIN_KEY || b.key !== ADMIN_KEY) return json(res, 403, { error: 'מפתח שגוי' });
      return json(res, 200, J.importPresence(b.rows || []));
    }
    if (p === '/api/admin/run' && req.method === 'POST') {
      const b = await body(req);
      if (!ADMIN_KEY || b.key !== ADMIN_KEY) return json(res, 403, { error: 'מפתח שגוי' });
      const fn = { nightly: J.jobNightly, presence: J.jobPresence, committees: J.jobCommittees, 'committees-reset': () => J.jobCommittees({ reset: true }), 'zman-backfill': () => J.jobZmanBackfill({ from: b.from, to: b.to }), 'zman-clear': async () => db.exec("DELETE FROM presence WHERE source='zman'") }[b.job];
      if (!fn) return json(res, 400, { error: 'job?' });
      fn().then(() => cache.clear(), e => console.error('job', b.job, 'failed:', e.message));
      return json(res, 202, { started: b.job });
    }
    if (p === '/api/admin/leagues' && req.method === 'POST') {
      const b = await body(req);
      if (!ADMIN_KEY || b.key !== ADMIN_KEY) return json(res, 403, { error: 'מפתח שגוי' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.start_day || '')) return json(res, 400, { error: 'תאריך התחלה לא תקין' });
      const L = createLeague({ name: clean(b.name, 60) || 'ליגה', start_day: b.start_day, end_day: /^\d{4}-\d{2}-\d{2}$/.test(b.end_day || '') ? b.end_day : null });
      return json(res, 200, { ...L, base: BASE_URL });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) { json(res, 400, { error: e.message }); }
});
server.listen(PORT, () => console.log(`fantasy-knesset on :${PORT}`));

// ---------- מתזמן פנימי (אין צורך ב-cron או n8n). לכבות עם SCHEDULER=0 ----------
if (process.env.SCHEDULER !== '0') {
  const running = new Set();
  const run = async (name, fn) => {
    if (running.has(name)) return; running.add(name);
    try { await fn(); cache.clear(); } catch (e) { console.error(new Date().toISOString(), `job ${name} failed:`, e.message); }
    finally { running.delete(name); }
  };
  const ilHM = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false });
  const POLL = Number(process.env.POLL_MINUTES || 5) * 60e3;
  setInterval(() => run('presence', J.jobPresence), POLL);
  let lastNightly = '';
  setInterval(() => {
    const hm = ilHM(), day = J.ilDay();
    if (hm >= '05:00' && lastNightly !== day) { lastNightly = day; run('nightly', async () => { await J.jobNightly(); await J.jobCommittees(); }); }
    else if (!meta.get('last_nightly') && hm.endsWith('0')) run('nightly', J.jobNightly); // מילוי ראשון שנכשל: ניסיון חוזר כל 10 דקות
  }, 60e3);
  // בהפעלה ראשונה: ממלאים את המאגר מיד
  if (!meta.get('last_nightly')) { lastNightly = J.ilDay(); run('nightly', async () => { await J.jobNightly(); await J.jobPresence(); await J.jobCommittees(); }); }
  else { if (J.ilDay(new Date(meta.get('last_nightly'))) === J.ilDay()) lastNightly = J.ilDay(); run('presence', J.jobPresence); }
}
