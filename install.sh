#!/bin/sh
# התקנה על השרת (Docker כבר מותקן בשביל ההרמס). להריץ מתוך התיקייה.
set -e
[ -f .env ] || { cp .env.example .env; sed -i "s/change-me-to-a-long-random-string/$(head -c 24 /dev/urandom | base64 | tr -d '/+=')/" .env; echo "נוצר .env — לעדכן BASE_URL"; }
mkdir -p data && chown 1000:1000 data 2>/dev/null || true
docker compose up -d --build
sleep 3
echo "--- בדיקת חיבור לכנסת מהשרת ---"
docker compose exec -T fantasy-knesset node -e "fetch('https://knesset.gov.il/OdataV4/ParliamentInfo/KNS_KnessetDates?\$top=1').then(r=>console.log('OData',r.status)).catch(e=>console.log('OData FAIL',e.message));fetch('https://www.knesset.gov.il/WebSiteApi/knessetapi/MkLobby/GetMkPresent?lang=he',{headers:{'User-Agent':'Mozilla/5.0'}}).then(r=>console.log('Presence',r.status)).catch(e=>console.log('Presence FAIL',e.message))"
echo "--- לוג (המילוי הראשון לוקח כמה דקות) ---"
docker compose logs --tail=20
