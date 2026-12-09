# קואליציית 61

שרת אחד קטן: אוסף נתונים מהכנסת, שומר אותם ב-SQLite, ומגיש עמוד ליגה לכמה ליגות שרוצים.

## התקנה (על שרת ההרמס)

```sh
scp -r fantasy-knesset user@server:~/      # או git clone
ssh user@server
cd ~/fantasy-knesset && ./install.sh
```

`install.sh` יוצר `.env` עם מפתח מנהל אקראי, מרים את הקונטיינר ובודק שהשרת מגיע ל-API של הכנסת ולעמוד הנוכחות.
לעדכן ב-`.env` את `BASE_URL` לכתובת הציבורית, ואז `docker compose up -d`.

הפורט פתוח רק מקומית (127.0.0.1:8787). לחשוף דרך ה-reverse proxy שכבר קיים (nginx / Caddy / Cloudflare Tunnel), למשל:

```
knesset.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

## משתמשים וליגות

- התחברות עם Google. צריך `GOOGLE_CLIENT_ID` (OAuth client מסוג Web, עם Authorized JavaScript origin = הכתובת של האתר).
- כל משתמש יכול לפתוח ליגה (10–12 קבוצות), לשלוח קישור הזמנה, ולנהל אותה: הגדרות, סדר דראפט, דראפט חי או אופליין, אישור טריידים.
- מנהלי מערכת: האימיילים ב-`SUPERADMIN_EMAILS` (מופרדים בפסיק), או כניסת חירום ב-`#/login-key` עם `ADMIN_KEY`. ממשק: `#/admin`.

## מה רץ ומתי (מתזמן פנימי, בלי cron או n8n)

| משימה | מתי | מה |
|---|---|---|
| presence | כל 5 דקות | מי במשכן עכשיו → דקות לכל ח״כ (יום מ-05:00, תקרה 14 שעות) |
| nightly | 05:00 | ח״כים, הצבעות חדשות בלבד, הצעות חוק, שאילתות, הצעות לסדר |
| committees | אחרי nightly | פרוטוקולי ועדות חדשים → רשימת נוכחים (ניסיוני) |

הרצה ידנית: `docker compose exec fantasy-knesset node server.mjs job nightly` (או `presence`, `committees`, `votes`...).
מצב: `curl localhost:8787/api/health`

## איפה הנתונים

הכול בקובץ אחד: `./data/fantasy.db` (SQLite). גיבוי = להעתיק את הקובץ.

- **נתוני הכנסת** (משותפים לכל הליגות): `mk`, `vote`, `vote_result`, `bill`, `bill_initiator`, `bill_event`, `query`, `motion`, `presence`, `committee_attend`
- **משתמשים וליגות**: `users`, `sessions`, `leagues`, `teams`, `rosters`, `draft_picks`, `draft_queue`, `trades`, `activity`
- `rosters` שומר תאריכים: בזמן דראפט שיוך נספר מתחילת הטווח. אחרי נעילה, טרייד נספר מיום השינוי, והח״כ מביא לקבוצה הקודמת את מה שצבר עד אז.

## הגדרות (`.env` / compose)

`ADMIN_KEY` · `BASE_URL` · `KNESSET` (26) · `KNESSET_START` (2026-11-10) · `POLL_MINUTES` (5) · `SCHEDULER=0` לכיבוי המתזמן.

## הערות על המקורות

- הצבעות, הצעות חוק ושלבי חקיקה: OData הרשמי של הכנסת. שלב (טרומית/שלישית) = הצבעה שעברה במליאה, עם תאריך.
- תאריך הגשת הצעת חוק = המסמך הראשון "הצעת חוק לדיון מוקדם".
- שעות: הכנסת מפרסמת רק "מי בפנים עכשיו", לכן הדגימה מתחילה מיום ההתקנה.
- ועדות: מפענח הפרוטוקולים לא נבדק על קבצים אמיתיים. אחרי ההרצה הראשונה לבדוק: `SELECT status, count(*) FROM committee_doc GROUP BY 1`.
- הצעות לסדר: רק כאלה שנדונו במליאה ויש להן יוזם רשום (בהצעות דחופות ה-API לרוב לא רושם יוזם).
