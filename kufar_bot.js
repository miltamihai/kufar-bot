/**
 * Kufar.by Parser — мгновенные уведомления о новых объявлениях в Telegram
 * Запуск: node kufar_bot.js
 * Зависимости: node-fetch  →  npm install node-fetch
 */

// ─────────────────────────────────────────────
//  НАСТРОЙКИ — заполни перед запуском
// ─────────────────────────────────────────────
const TELEGRAM_BOT_TOKEN = "8264230411:AAE8aacWEZRcYn_J3PqFt-MD_zko7oGxTZA";
const TELEGRAM_CHAT_IDS  = ["1961850381", "8521281678"];

// Как часто проверять новые объявления (в минутах)
const CHECK_INTERVAL_MIN = 2;

// Файл для хранения уже виденных объявлений
const SEEN_FILE = "seen_ads.json";

// ─────────────────────────────────────────────
//  URL API Kufar
// ─────────────────────────────────────────────
const KUFAR_API_URL =
  "https://api.kufar.by/search-api/v2/search/rendered-paginated" +
  "?lang=ru&cat=1020" +   // аренда домов и коттеджей
  "&rgn=5" +              // Минская область
  "&cur=USD" +
  "&prc=r%3A200%2C450" +  // цена 200–450 USD
  "&oph=1" +              // без посредников
  "&size=20" +            // берём 20 последних чтобы не пропустить
  "&sort=lst.d";          // сначала новые

// ─────────────────────────────────────────────

import fetch from "node-fetch";
import fs from "fs";

function log(level, msg) {
  const ts = new Date().toISOString().replace("T", " ").slice(0, 19);
  console.log(`${ts}  ${level}  ${msg}`);
}

// ---------- работа с файлом виденных ----------

function loadSeen() {
  if (fs.existsSync(SEEN_FILE)) {
    return new Set(JSON.parse(fs.readFileSync(SEEN_FILE, "utf8")));
  }
  return new Set();
}

function saveSeen(seen) {
  fs.writeFileSync(SEEN_FILE, JSON.stringify([...seen]), "utf8");
}

// ---------- парсинг Kufar ----------

async function fetchAds() {
  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    Accept: "application/json",
  };
  try {
    const resp = await fetch(KUFAR_API_URL, { headers, signal: AbortSignal.timeout(15000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return data.ads || [];
  } catch (e) {
    log("ERROR", `Ошибка при запросе к Kufar: ${e.message}`);
    return [];
  }
}

function parseAd(ad) {
  const adId = String(ad.ad_id || "");
  const title = ad.subject || "Без названия";
  let price = "";
  for (const tag of ad.ad_parameters || []) {
    if (tag.p === "price_usd") {
      price = `${tag.vl || ""} USD`;
      break;
    }
  }
  const link = `https://re.kufar.by/vi/${ad.account_id || ""}/${ad.ad_id || ""}`;
  return { id: adId, title, price, link };
}

// ---------- Telegram ----------

async function sendTelegram(text) {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  for (const chat_id of TELEGRAM_CHAT_IDS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id, text, parse_mode: "HTML", disable_web_page_preview: false }),
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) {
        const body = await r.text();
        throw new Error(`HTTP ${r.status}: ${body}`);
      }
    } catch (e) {
      log("ERROR", `Ошибка отправки в Telegram (${chat_id}): ${e.message}`);
    }
  }
}

// каждое новое объявление — отдельное сообщение
async function notifyNewAds(newAds) {
  for (const ad of newAds) {
    const text =
      `🏠 <b>Новое объявление на Kufar</b>\n\n` +
      `📌 <b>${ad.title}</b>\n` +
      `💰 ${ad.price}\n` +
      `🔗 ${ad.link}`;
    await sendTelegram(text);
    log("INFO", `Отправлено: ${ad.title} — ${ad.price}`);
  }
}

// ---------- главная логика ----------

async function checkNewAds() {
  log("INFO", "Проверяю новые объявления…");
  const seen = loadSeen();
  const ads  = await fetchAds();

  if (!ads.length) {
    log("WARN", "Объявления не получены (API недоступен или пусто)");
    return;
  }

  const newAds = [];
  for (const ad of ads) {
    const parsed = parseAd(ad);
    if (parsed.id && !seen.has(parsed.id)) {
      newAds.push(parsed);
      seen.add(parsed.id);
    }
  }

  if (newAds.length) {
    log("INFO", `Найдено новых: ${newAds.length}`);
    await notifyNewAds(newAds);
  } else {
    log("INFO", "Новых объявлений нет");
  }

  saveSeen(seen);
}

// ---------- запуск ----------

log("INFO", `Бот запущен. Проверка каждые ${CHECK_INTERVAL_MIN} мин.`);

checkNewAds();
setInterval(checkNewAds, CHECK_INTERVAL_MIN * 60 * 1000);
