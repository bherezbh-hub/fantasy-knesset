// SQLite אחד לכל המערכת: נתוני הכנסת (משותפים לכל הליגות) + ליגות, קבוצות וסגלים.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || './data';
fs.mkdirSync(DATA_DIR, { recursive: true });
export const db = new DatabaseSync(path.join(DATA_DIR, 'fantasy.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');

db.exec(`
-- ===== נתוני הכנסת (משותף) =====
CREATE TABLE IF NOT EXISTS mk (
  id INTEGER PRIMARY KEY,            -- PersonID ב-OData
  name TEXT NOT NULL, faction TEXT, role TEXT,
  site_id INTEGER,                   -- MkId באתר הכנסת (לנוכחות)
  active INTEGER DEFAULT 1, updated TEXT
);
CREATE TABLE IF NOT EXISTS vote (
  id INTEGER PRIMARY KEY, day TEXT, title TEXT, for_option TEXT, item_id INTEGER,
  yes INTEGER, no INTEGER, passed INTEGER
);
CREATE TABLE IF NOT EXISTS vote_result (vote_id INTEGER, mk_id INTEGER, code INTEGER, PRIMARY KEY (vote_id, mk_id));
CREATE TABLE IF NOT EXISTS bill (id INTEGER PRIMARY KEY, name TEXT, status INTEGER, submitted TEXT);
CREATE TABLE IF NOT EXISTS bill_initiator (bill_id INTEGER, mk_id INTEGER, ordinal INTEGER, primary_init INTEGER, PRIMARY KEY (bill_id, mk_id));
CREATE TABLE IF NOT EXISTS bill_event (bill_id INTEGER, stage TEXT, day TEXT, vote_id INTEGER, PRIMARY KEY (bill_id, stage));
CREATE TABLE IF NOT EXISTS query (id INTEGER PRIMARY KEY, mk_id INTEGER, day TEXT, type TEXT);
CREATE TABLE IF NOT EXISTS motion (id INTEGER PRIMARY KEY, mk_id INTEGER, day TEXT, type TEXT);
CREATE TABLE IF NOT EXISTS presence (day TEXT, mk_id INTEGER, minutes INTEGER, PRIMARY KEY (day, mk_id));
CREATE TABLE IF NOT EXISTS committee_attend (session_id INTEGER, mk_id INTEGER, day TEXT, PRIMARY KEY (session_id, mk_id));
CREATE TABLE IF NOT EXISTS committee_doc (doc_id INTEGER PRIMARY KEY, session_id INTEGER, status TEXT);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);

-- ===== ליגות =====
CREATE TABLE IF NOT EXISTS league (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  start_day TEXT NOT NULL, end_day TEXT,        -- טווח המושב שנספר
  admin_token TEXT NOT NULL, created TEXT,
  locked INTEGER DEFAULT 0                      -- 0 = דראפט: שיוכים נספרים מתחילת הטווח. 1 = עונה רצה: שיוך נספר מהיום
);
CREATE TABLE IF NOT EXISTS team (
  id INTEGER PRIMARY KEY AUTOINCREMENT, league_id TEXT REFERENCES league(id) ON DELETE CASCADE,
  slot INTEGER, name TEXT, owner TEXT, token TEXT NOT NULL
);
-- סגל עם תאריכים: טרייד או החלפה סוגרים שורה ופותחים חדשה, ונקודות נספרות רק לתקופה שבה הח"כ היה בקבוצה
CREATE TABLE IF NOT EXISTS roster (
  id INTEGER PRIMARY KEY AUTOINCREMENT, team_id INTEGER REFERENCES team(id) ON DELETE CASCADE,
  mk_id INTEGER, from_day TEXT NOT NULL, to_day TEXT
);
CREATE INDEX IF NOT EXISTS roster_team ON roster(team_id);
CREATE INDEX IF NOT EXISTS vr_mk ON vote_result(mk_id);

-- ===== כל הקטגוריות כאירועים: (קטגוריה, ח"כ, יום, ערך) =====
DROP VIEW IF EXISTS ev;
CREATE VIEW ev AS
  SELECT 'hours' cat, mk_id, day, minutes/60.0 val FROM presence
  UNION ALL SELECT 'votes', r.mk_id, v.day, 1 FROM vote_result r JOIN vote v ON v.id=r.vote_id WHERE r.code IN (7,8,9)
  UNION ALL SELECT 'committees', mk_id, day, 1 FROM committee_attend
  UNION ALL SELECT 'billsPrimary', i.mk_id, b.submitted, 1 FROM bill_initiator i JOIN bill b ON b.id=i.bill_id WHERE i.primary_init=1 AND b.submitted IS NOT NULL
  UNION ALL SELECT 'billsJoined', i.mk_id, b.submitted, 1 FROM bill_initiator i JOIN bill b ON b.id=i.bill_id WHERE i.primary_init=0 AND b.submitted IS NOT NULL
  UNION ALL SELECT 'prelim', i.mk_id, e.day, 1 FROM bill_event e JOIN bill_initiator i ON i.bill_id=e.bill_id AND i.primary_init=1 WHERE e.stage='prelim'
  UNION ALL SELECT 'third', i.mk_id, e.day, 1 FROM bill_event e JOIN bill_initiator i ON i.bill_id=e.bill_id AND i.primary_init=1 WHERE e.stage='third'
  UNION ALL SELECT 'queries', mk_id, day, 1 FROM query
  UNION ALL SELECT 'motions', mk_id, day, 1 FROM motion;
`);

try { db.exec('ALTER TABLE committee_doc ADD COLUMN sample TEXT'); } catch {}
try { db.exec('ALTER TABLE presence ADD COLUMN source TEXT'); } catch {} // NULL = דגימה שלנו, 'zman' = השלמה מזמן כנסת

export const meta = {
  get: k => db.prepare('SELECT v FROM meta WHERE k=?').get(k)?.v,
  set: (k, v) => db.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v)),
};
export function tx(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
