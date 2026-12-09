// משיכת נתונים מהכנסת. כל ה-jobs בטוחים להרצה חוזרת (idempotent).
import { db, meta, tx } from './db.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const KNESSET = Number(process.env.KNESSET || 26);
export const KNESSET_START = process.env.KNESSET_START || '2026-11-10';
const ODATA = 'https://knesset.gov.il/OdataV4/ParliamentInfo/';
const SITE = 'https://www.knesset.gov.il/WebSiteApi/knessetapi/';
const UA = { 'User-Agent': 'Mozilla/5.0 (fantasy-knesset; +https://github.com/)' };
const POLL_MINUTES = Number(process.env.POLL_MINUTES || 5);
const DAILY_CAP_MIN = 14 * 60;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { if (i >= tries - 1) throw new Error(`${e.message} ${url}`); await sleep(1500 * (i + 1)); }
  }
}
async function all(q) {
  let out = [], url = ODATA + q;
  while (url) { const d = await get(url); out = out.concat(d.value); url = d['@odata.nextLink'] || null; }
  return out;
}
async function pool(items, n, fn) {
  const res = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; res[k] = await fn(items[k]); } }));
  return res;
}
const chunk = (a, n = 15) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n)); // ה-API מגביל ל-100 צמתים בפילטר
const anyOf = (field, ids) => ids.map(i => `${field} eq ${i}`).join(' or ');
// יום ישראלי. לנוכחות: היום מתחיל ב-05:00
export function ilDay(d = new Date(), cutoffHour = 0) {
  const s = new Date(d).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }); // "2026-12-09 17:14:00"
  const t = new Date(s.replace(' ', 'T') + 'Z'); t.setUTCHours(t.getUTCHours() - cutoffHour);
  return t.toISOString().slice(0, 10);
}
const norm = s => (s || '').normalize('NFKD').replace(/[֑-ׇ]/g, '').replace(/["'״׳]/g, '').replace(/\s+/g, ' ').trim();

// ---------- ח"כים ----------
const ROLE = { 45: 'ראש הממשלה', 51: 'מ"מ רה"מ', 50: 'סגן רה"מ', 39: 'שר', 57: 'שרה', 40: 'סגן שר', 59: 'סגנית שר', 285079: 'סגנית שר', 122: 'יו"ר הכנסת', 123: 'יו"ר הכנסת', 41: 'יו"ר ועדה' };
const ROLE_PRIO = [45, 51, 50, 39, 57, 40, 59, 285079, 122, 123, 41];
export async function jobMks() {
  const pos = await all(`KNS_PersonToPosition?$filter=KnessetNum eq ${KNESSET}`);
  const cur = [...new Set(pos.filter(p => (p.PositionID === 43 || p.PositionID === 61) && p.IsCurrent).map(p => p.PersonID))];
  const ever = [...new Set(pos.filter(p => p.PositionID === 43 || p.PositionID === 61).map(p => p.PersonID))];
  const people = (await pool(chunk(ever), 4, ids => all(`KNS_Person?$filter=${anyOf('Id', ids)}&$select=Id,FirstName,LastName`))).flat();
  const fac = {}, role = {};
  pos.filter(p => p.PositionID === 54).sort((a, b) => (a.StartDate || '').localeCompare(b.StartDate || '')).forEach(p => fac[p.PersonID] = p.FactionName);
  pos.filter(p => p.IsCurrent && ROLE_PRIO.includes(p.PositionID)).sort((a, b) => ROLE_PRIO.indexOf(a.PositionID) - ROLE_PRIO.indexOf(b.PositionID))
    .forEach(p => { if (!role[p.PersonID]) role[p.PersonID] = ROLE[p.PositionID]; });
  const up = db.prepare(`INSERT INTO mk(id,name,faction,role,active,updated) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,faction=excluded.faction,role=excluded.role,active=excluded.active,updated=excluded.updated`);
  const now = new Date().toISOString();
  tx(() => people.forEach(p => up.run(p.Id, norm(`${p.FirstName} ${p.LastName}`), fac[p.Id] || '', role[p.Id] || '', cur.includes(p.Id) ? 1 : 0, now)));
  log(`mks: ${cur.length} active, ${people.length} total`);
}

// ---------- הצבעות (מצטבר: רק הצבעות חדשות) + שלבי חקיקה ----------
const STAGE = [[/להכנה לקריאה ראשונה/, 'prelim'], [/להכנה לקריאה שני?יה ושלישית/, 'first'], [/בקריאה שלישית/, 'third']];
export async function jobVotes() {
  const last = Number(meta.get('last_vote_id') || 0);
  const votes = await all(`KNS_PlenumVote?$filter=Id gt ${last} and VoteDateTime ge ${KNESSET_START}T00:00:00Z&$select=Id,VoteDateTime,VoteTitle,ForOptionDesc,ItemID&$orderby=Id`);
  if (!votes.length) return log('votes: nothing new');
  const results = await pool(votes, 6, v => all(`KNS_PlenumVoteResult?$filter=VoteID eq ${v.Id}&$select=MkId,ResultCode`));
  const insV = db.prepare('INSERT OR REPLACE INTO vote(id,day,title,for_option,item_id,yes,no,passed) VALUES(?,?,?,?,?,?,?,?)');
  const insR = db.prepare('INSERT OR REPLACE INTO vote_result(vote_id,mk_id,code) VALUES(?,?,?)');
  const insE = db.prepare('INSERT OR IGNORE INTO bill_event(bill_id,stage,day,vote_id) VALUES(?,?,?,?)');
  tx(() => votes.forEach((v, i) => {
    const r = results[i], yes = r.filter(x => x.ResultCode === 7).length, no = r.filter(x => x.ResultCode === 8).length;
    const day = ilDay(v.VoteDateTime), passed = yes > no ? 1 : 0;
    insV.run(v.Id, day, v.VoteTitle, v.ForOptionDesc, v.ItemID, yes, no, passed);
    r.forEach(x => insR.run(v.Id, x.MkId, x.ResultCode));
    if (passed) for (const [re, st] of STAGE) if (re.test(v.ForOptionDesc || '')) insE.run(v.ItemID, st, day, v.Id);
  }));
  meta.set('last_vote_id', votes[votes.length - 1].Id);
  log(`votes: +${votes.length} (up to ${votes[votes.length - 1].VoteDateTime})`);
}

// ---------- הצעות חוק פרטיות + יוזמים + תאריך הגשה ----------
export async function jobBills() {
  const bills = (await all(`KNS_Bill?$filter=KnessetNum eq ${KNESSET}&$select=Id,Name,StatusID,SubTypeDesc`)).filter(b => b.SubTypeDesc === 'פרטית');
  const known = new Set(db.prepare('SELECT id FROM bill WHERE submitted IS NOT NULL').all().map(r => r.id));
  const fresh = bills.filter(b => !known.has(b.Id)).map(b => b.Id);
  // תאריך הגשה = המסמך "הצעת חוק לדיון מוקדם" הראשון
  const docs = (await pool(chunk(fresh), 4, ids => all(`KNS_DocumentBill?$filter=${anyOf('BillID', ids)}&$select=BillID,GroupTypeDesc,LastUpdatedDate`))).flat();
  const sub = {};
  for (const d of docs) if ((d.GroupTypeDesc || '').trim().startsWith('הצעת חוק לדיון מוקדם')) {
    const day = ilDay(d.LastUpdatedDate); if (!sub[d.BillID] || day < sub[d.BillID]) sub[d.BillID] = day;
  }
  const init = await all(`KNS_BillInitiator?$filter=KNS_Bill/KnessetNum eq ${KNESSET}&$select=BillID,PersonID,IsInitiator,Ordinal`);
  const upB = db.prepare(`INSERT INTO bill(id,name,status,submitted) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,status=excluded.status,submitted=COALESCE(bill.submitted,excluded.submitted)`);
  const upI = db.prepare('INSERT OR REPLACE INTO bill_initiator(bill_id,mk_id,ordinal,primary_init) VALUES(?,?,?,?)');
  const priv = new Set(bills.map(b => b.Id));
  tx(() => {
    bills.forEach(b => upB.run(b.Id, b.Name, b.StatusID, sub[b.Id] || null));
    init.filter(x => priv.has(x.BillID)).forEach(x => upI.run(x.BillID, x.PersonID, x.Ordinal, x.IsInitiator && x.Ordinal === 1 ? 1 : 0));
  });
  const missing = db.prepare('SELECT count(*) n FROM bill WHERE submitted IS NULL').get().n;
  log(`bills: ${bills.length} private, ${fresh.length} new, ${missing} without submit date`);
}

// ---------- שאילתות + הצעות לסדר ----------
export async function jobQueriesMotions() {
  const qs = await all(`KNS_Query?$filter=KnessetNum eq ${KNESSET}&$select=Id,PersonID,SubmitDate,TypeDesc`);
  const insQ = db.prepare('INSERT OR REPLACE INTO query(id,mk_id,day,type) VALUES(?,?,?,?)');
  tx(() => qs.forEach(q => q.PersonID && q.SubmitDate && insQ.run(q.Id, q.PersonID, ilDay(q.SubmitDate), q.TypeDesc)));
  // הצעות לסדר שנדונו במליאה: פריטי ישיבה מסוג 4 → יוזם מ-KNS_Agenda
  const sessions = await all(`KNS_PlenumSession?$filter=KnessetNum eq ${KNESSET}&$select=Id,StartDate`);
  const sDay = Object.fromEntries(sessions.map(s => [s.Id, ilDay(s.StartDate)]));
  const items = (await pool(chunk(sessions.map(s => s.Id), 12), 4, ids =>
    all(`KNS_PlmSessionItem?$filter=ItemTypeID eq 4 and IsDiscussion eq 1 and (${anyOf('PlenumSessionID', ids)})&$select=ItemID,PlenumSessionID`))).flat();
  const first = {};
  for (const it of items) { const d = sDay[it.PlenumSessionID]; if (d && (!first[it.ItemID] || d < first[it.ItemID])) first[it.ItemID] = d; }
  const ags = (await pool(chunk(Object.keys(first)), 4, ids => all(`KNS_Agenda?$filter=${anyOf('Id', ids)}&$select=Id,InitiatorPersonID,SubTypeDesc`))).flat();
  const insM = db.prepare('INSERT OR REPLACE INTO motion(id,mk_id,day,type) VALUES(?,?,?,?)');
  tx(() => ags.forEach(a => a.InitiatorPersonID && insM.run(a.Id, a.InitiatorPersonID, first[a.Id], a.SubTypeDesc)));
  log(`queries: ${qs.length}; motions discussed: ${ags.length} (${ags.filter(a => a.InitiatorPersonID).length} with initiator)`);
}

// ---------- נוכחות במשכן (כל 5 דקות) ----------
export async function jobPresence() {
  const now = await get(SITE + 'MkLobby/GetMkPresent?lang=he');
  let unmapped = db.prepare('SELECT count(*) n FROM mk WHERE active=1 AND site_id IS NULL').get().n;
  if (unmapped) {
    const lobby = await get(SITE + 'MkLobby/GetMkLobbyData120?lang=he');
    const byName = Object.fromEntries(db.prepare('SELECT id,name FROM mk WHERE active=1').all().map(m => [norm(m.name), m.id]));
    const set = db.prepare('UPDATE mk SET site_id=? WHERE id=?');
    const names = Object.keys(byName);
    for (const m of lobby.mks) {
      const full = norm(`${m.Firstname} ${m.Lastname}`);
      const key = byName[full] ? full : names.find(n => full.startsWith(n + ' ') || n.startsWith(full + ' '));
      if (key) set.run(m.MkId, byName[key]);
    }
    const left = db.prepare('SELECT name FROM mk WHERE active=1 AND site_id IS NULL').all().map(r => r.name);
    if (left.length) log('presence: unmapped MKs (set mk.site_id manually):', left.join(', '));
  }
  const map = Object.fromEntries(db.prepare('SELECT site_id,id FROM mk WHERE site_id IS NOT NULL').all().map(r => [r.site_id, r.id]));
  const day = ilDay(new Date(), 5);
  const up = db.prepare(`INSERT INTO presence(day,mk_id,minutes) VALUES(?,?,?)
    ON CONFLICT(day,mk_id) DO UPDATE SET minutes=MIN(${DAILY_CAP_MIN}, presence.minutes+excluded.minutes)`);
  let n = 0;
  tx(() => now.forEach(x => { if (x.IsPresent && map[x.MkId]) { up.run(day, map[x.MkId], POLL_MINUTES); n++; } }));
  meta.set('last_presence', new Date().toISOString());
  log(`presence ${day}: ${n} in the building`);
}

// ---------- נוכחות בוועדות מתוך פרוטוקולים (ניסיוני) ----------
// מוריד פרוטוקולים חדשים, ממיר לטקסט (antiword לקבצי .doc, unzip ל-.docx) ושולף את רשימת "חברי הוועדה" / "חברי הכנסת".
export async function jobCommittees({ reset = false } = {}) {
  if (reset) db.exec('DELETE FROM committee_doc; DELETE FROM committee_attend;');
  db.prepare("DELETE FROM committee_doc WHERE status NOT LIKE 'ok:%' AND status <> 'no-block'").run(); // ניסיון חוזר לשגיאות
  const sessions = await all(`KNS_CommitteeSession?$filter=KnessetNum eq ${KNESSET} and StartDate lt ${new Date().toISOString().slice(0, 10)}T23:59:59Z&$select=Id,StartDate`);
  const sDay = Object.fromEntries(sessions.map(s => [s.Id, ilDay(s.StartDate)]));
  const seen = new Set(db.prepare('SELECT DISTINCT session_id FROM committee_doc').all().map(r => r.session_id));
  const open = sessions.map(s => s.Id).filter(id => !seen.has(id));
  const docs = (await pool(chunk(open), 4, ids => all(`KNS_DocumentCommitteeSession?$filter=${anyOf('CommitteeSessionID', ids)}&$select=Id,CommitteeSessionID,GroupTypeDesc,FilePath`))).flat();
  const todo = docs.filter(d => (d.GroupTypeDesc || '').includes('פרוטוקול'));
  if (!todo.length) return log('committees: nothing new');
  const mks = db.prepare('SELECT id,name FROM mk').all().map(m => ({ id: m.id, n: norm(m.name), last: norm(m.name).split(' ').slice(-1)[0] }));
  const insA = db.prepare('INSERT OR IGNORE INTO committee_attend(session_id,mk_id,day) VALUES(?,?,?)');
  const mark = db.prepare('INSERT OR REPLACE INTO committee_doc(doc_id,session_id,status,sample) VALUES(?,?,?,?)');
  let ok = 0, fail = 0;
  for (const d of todo) {
    try {
      const buf = Buffer.from(await (await fetch(d.FilePath, { headers: UA })).arrayBuffer());
      const text = docToText(buf, d.FilePath);
      const block = attendeesBlock(text);
      if (!block) { mark.run(d.Id, d.CommitteeSessionID, 'no-block', norm(text).slice(0, 600)); fail++; continue; }
      const found = mks.filter(m => nameIn(block, m.n));
      tx(() => { found.forEach(m => insA.run(d.CommitteeSessionID, m.id, sDay[d.CommitteeSessionID])); mark.run(d.Id, d.CommitteeSessionID, `ok:${found.length}`, block.slice(0, 300)); });
      ok++;
    } catch (e) { mark.run(d.Id, d.CommitteeSessionID, 'err:' + e.message.slice(0, 80), null); fail++; }
  }
  log(`committees: ${ok} protocols parsed, ${fail} failed`);
}
function docToText(buf, name) {
  const tmp = path.join(os.tmpdir(), `fk-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, buf);
  try {
    if (buf.slice(0, 2).toString() === 'PK') { // docx (גם כשהסיומת .doc)
      const xml = execFileSync('unzip', ['-p', tmp, 'word/document.xml'], { maxBuffer: 64e6 }).toString('utf8');
      return xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
    }
    return execFileSync('antiword', ['-m', 'UTF-8.txt', tmp], { maxBuffer: 64e6 }).toString('utf8');
  } finally { fs.rmSync(tmp, { force: true }); }
}
// התאמת שם עם סובלנות לשגיאת כתיב אחת (גולדשמיט/גולדשמידט, מידן/מדן)
function lev1(a, b) {
  if (a === b) return true; if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
export function nameIn(block, name) {
  if (block.includes(name)) return true;
  const parts = name.split(' ');
  if (parts.length >= 3 && nameIn(block, `${parts[0]} ${parts[parts.length - 1]}`)) return true; // שם אמצעי
  const w = block.split(/[\s,–-]+/).filter(Boolean), k = name.split(' ').length;
  if (name.length < 7) return false;
  for (let i = 0; i + k <= w.length; i++) if (lev1(w.slice(i, i + k).join(' '), name)) return true;
  return false;
}
function attendeesBlock(text) {
  const t = norm(text.slice(0, 20000));
  const m = t.match(/(חברי הוועדה|חברי הכנסת)\s*:?(.*?)(מוזמנים|ייעוץ משפטי|מנהל[ת]? הוועדה|רישום פרלמנטרי|סדר היום)/);
  return m ? m[2] : null;
}

export async function jobNightly() {
  await jobMks(); await jobVotes(); await jobBills(); await jobQueriesMotions();
  meta.set('last_nightly', new Date().toISOString());
}

// ---------- השלמת שעות עבר מ"זמן כנסת" (zmanknesset.co.il) ----------
// הכנסת מפרסמת רק "מי בפנים עכשיו". זמן כנסת שומר כניסות/יציאות היסטוריות; מושכים מהם רק ימים שלפני שהדגימה שלנו התחילה.
const ZMAN = 'https://zmanknesset.co.il';
export async function jobZmanBackfill({ from = KNESSET_START, to } = {}) {
  to ||= db.prepare('SELECT MIN(day) d FROM presence WHERE source IS NULL').get()?.d || ilDay();
  to = prevIso(to); // עד היום שלפני תחילת הדגימה שלנו
  if (to < from) return log('zman: nothing to backfill');
  const H = { 'User-Agent': UA['User-Agent'], 'Content-Type': 'application/x-www-form-urlencoded' };
  const lr = await fetch(`${ZMAN}/presence/mks`, { headers: { ...H, Accept: 'text/html', 'Accept-Language': 'he-IL,he;q=0.9' } });
  const list = await lr.text();
  log(`zman: list HTTP ${lr.status}, ${list.length} bytes`);
  const members = [...list.matchAll(/href="\/member\/(\d+)"><span>([^<]+)<\/span>/g)].map(m => ({ zid: m[1], name: norm(m[2]) }));
  const byName = Object.fromEntries(db.prepare('SELECT id,name FROM mk').all().map(m => [norm(m.name), m.id]));
  const names = Object.keys(byName);
  const up = db.prepare(`INSERT INTO presence(day,mk_id,minutes,source) VALUES(?,?,?,'zman')
    ON CONFLICT(day,mk_id) DO UPDATE SET minutes=excluded.minutes WHERE presence.source='zman'`);
  let ok = 0, miss = [];
  for (const m of [...new Map(members.map(x => [x.zid, x])).values()]) {
    const key = byName[m.name] ? m.name : names.find(n => lev1(n, m.name) || m.name.startsWith(n + ' ') || n.startsWith(m.name + ' '));
    if (!key) { miss.push(m.name); continue; }
    const html = await (await fetch(`${ZMAN}/member/${m.zid}/module/module_results_mk_presence_detailed/?css=0&naked=1&js=0&pop=0`,
      { method: 'POST', headers: H, body: `from_date=${from}&to_date=${to}` })).text();
    const perDay = {};
    for (const r of html.matchAll(/entrance_mishkan"><span>(\d\d):(\d\d) (\d\d)\/(\d\d)\/(\d{4})<\/span>.*?exit_mishkan"><span>(\d\d):(\d\d) (\d\d)\/(\d\d)\/(\d{4})<\/span>/gs)) {
      const a = Date.UTC(r[5], r[4] - 1, r[3], r[1], r[2]), b = Date.UTC(r[10], r[9] - 1, r[8], r[6], r[7]);
      splitByDay(a, b, perDay);
    }
    tx(() => Object.entries(perDay).forEach(([day, min]) => { if (day >= from && day <= to) up.run(day, byName[key], Math.min(DAILY_CAP_MIN, Math.round(min))); }));
    ok++; await sleep(700); // בנימוס
  }
  meta.set('zman_backfill', `${from}..${to}`);
  log(`zman: backfilled ${ok} MKs ${from}..${to}` + (miss.length ? `; unmatched: ${miss.join(', ')}` : ''));
}
// מפצל קטע זמן (שעון ישראל, כ-UTC "נאיבי") לימים שמתחילים ב-05:00
function splitByDay(a, b, acc) {
  const CUT = 5 * 3600e3;
  while (a < b) {
    const dayStart = Math.floor((a - CUT) / 86400e3) * 86400e3 + CUT;
    const end = Math.min(b, dayStart + 86400e3);
    const day = new Date(dayStart).toISOString().slice(0, 10);
    acc[day] = (acc[day] || 0) + (end - a) / 60e3;
    a = end;
  }
}
const prevIso = d => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };

// rows: [{name, intervals:[[entry 'HH:MM DD/MM/YYYY', exit ...], ...]}] — מגיע מהדפדפן
export function importPresence(rows) {
  const byName = Object.fromEntries(db.prepare('SELECT id,name FROM mk').all().map(m => [norm(m.name), m.id]));
  const names = Object.keys(byName);
  const own = db.prepare('SELECT MIN(day) d FROM presence WHERE source IS NULL').get()?.d || '9999-12-31';
  const up = db.prepare(`INSERT INTO presence(day,mk_id,minutes,source) VALUES(?,?,?,'zman')
    ON CONFLICT(day,mk_id) DO UPDATE SET minutes=excluded.minutes WHERE presence.source='zman'`);
  const P = s => { const m = s.match(/(\d\d):(\d\d) (\d\d)\/(\d\d)\/(\d{4})/); return m && Date.UTC(m[5], m[4] - 1, m[3], m[1], m[2]); };
  let n = 0; const miss = [];
  tx(() => rows.forEach(r => {
    const nm = norm(String(r.name).replace(/&#0?39;/g, "'").replace(/&quot;/g, '"'));
    const key = byName[nm] ? nm : names.find(x => lev1(x, nm) || nm.startsWith(x + ' ') || x.startsWith(nm + ' '));
    if (!key) return miss.push(r.name);
    const perDay = {};
    for (const [a, b] of r.intervals || []) { const A = P(a), B = P(b); if (A && B && B > A) splitByDay(A, B, perDay); }
    for (const [day, min] of Object.entries(perDay)) if (day >= KNESSET_START && day < own) { up.run(day, byName[key], Math.min(DAILY_CAP_MIN, Math.round(min))); n++; }
  }));
  meta.set('zman_import', new Date().toISOString());
  return { days: n, unmatched: miss };
}
