// Бот эфира Яны Чигарьковой — отдельный Cloudflare Worker «yana-efir».
//
// Путь: ленд chigarkova.pages.dev/efir → бот ?start=efir → проверка подписки на канал →
// «Ты записана» + описание эфира → пуши: за 2 дня, за день, за час, «начинаем», после эфира.
//
// Нужно: секрет BOT_TOKEN_EFIR, KV-привязка STORE (тот же namespace, что у yana-bot; ключи с префиксом efir:),
// cron «* * * * *», привязки SELF (этот же воркер) и MAIN (yana-bot, entrypoint Sender) для рассылки через все три бота, бот — админ канала Яны
// с правом «Add Subscribers» (сам создаёт ссылку-приглашение «Эфир»). После деплоя открыть /setup.
//
// Админы — общий список с @YanaChigarkovaBot (KV «admins»). Новому админу достаточно нажать Start в этом боте.
// Команды админа: /efir статус · /time 15.12 19:00 · /where Zoom · /link URL · /after текст · /post текст ·
// /test d2|d1|h1|now|after · /stats

const TZ = 5 * 3600e3; // Астана, UTC+5
const CHANNEL_FALLBACK = "https://t.me/+NgwNiOxE7dswZjg6";
const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const DEFAULT_CFG = { day: "2026-12-15", time: null, where: null, link: null, after: null };

// Пуши эфира 15.12 (20:00, Zoom). Время — Астана; можно сдвинуть командой /pushtime p1 14.12 21:00.
// Уходят ВСЕМ, кто заходил в любой из трёх ботов (эфир, основной, «Отношения»), каждому один раз —
// через тот бот, где человек есть (приоритет: эфир → «Отношения» → основной).
const PUSHES = [
  { kind: "p1", at: "2026-12-14T20:30", title: "анонс накануне" },
  { kind: "p2", at: "2026-12-15T10:00", title: "утро дня эфира" },
  { kind: "p3", at: "2026-12-15T19:00", title: "за час" },
  { kind: "p4", at: "2026-12-15T19:55", title: "за 5 минут" },
];
const POSTER_URL = "https://chigarkova.pages.dev/materials/efir-poster.jpg";
const WINDOW = 60 * 60e3; // пуш уходит, только если с его времени прошло меньше часа
const CHUNK = 35; // сообщений на одну вложенную рассылку (лимит подзапросов воркера)
const PARALLEL = 3; // одновременно — чтобы не упереться в лимит Telegram ~30 сообщений/с на бота

// ---------- KV с префиксом ----------
const SHARED = /^admins$/;
function wrap(env) {
  const kv = env.STORE;
  const k = (key) => (SHARED.test(key) ? key : `efir:${key}`);
  return {
    ...env,
    BOT_TOKEN: env.BOT_TOKEN_EFIR,
    KV: {
      get: (key, t) => kv.get(k(key), t),
      put: (key, v, o) => kv.put(k(key), v, o),
      delete: (key) => kv.delete(k(key)),
      list: (o = {}) => kv.list({ ...o, prefix: k(o.prefix || "") }),
    },
  };
}

// ---------- Telegram ----------
async function api(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  try { return await res.json(); } catch { return { ok: false }; }
}
const say = (env, chatId, text, extra = {}) => api(env, "sendMessage", { chat_id: chatId, text, disable_web_page_preview: true, ...extra });

async function webhookSecret(env) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`webhook:${env.BOT_TOKEN}`));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

// ---------- админы ----------
async function getAdmins(env) {
  return JSON.parse((await env.KV.get("admins")) || "[]").map(String);
}
const isAdmin = async (env, id) => (await getAdmins(env)).includes(String(id));
async function tellAdmins(env, text) {
  for (const a of await getAdmins(env)) await say(env, a, text);
}
const ADMIN_COMMANDS = [
  { command: "efir", description: "📅 Эфир: дата, ссылка, пуши" },
  { command: "stats", description: "📊 Статистика" },
  { command: "start", description: "Как видит человек" },
];

// ---------- настройки эфира ----------
async function getCfg(env) {
  return { ...DEFAULT_CFG, ...((await env.KV.get("cfg", "json")) || {}) };
}
const putCfg = (env, cfg) => env.KV.put("cfg", JSON.stringify(cfg));
// Момент начала (мс UTC) или null, если время ещё не задано
function startAt(cfg) {
  if (!cfg.time) return null;
  return Date.parse(`${cfg.day}T${cfg.time}:00Z`) - TZ;
}
function dayLabel(cfg) {
  const [, m, d] = cfg.day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
function whenLine(cfg) {
  const base = `📅 ${dayLabel(cfg)}, ${cfg.time ? `${cfg.time} по Астане` : "время объявлю ближе к эфиру"}`;
  return cfg.where ? `${base}\n📍 ${cfg.where}` : base;
}
const linkKb = (cfg, text = "🎥 Перейти на эфир") => (cfg.link ? { reply_markup: { inline_keyboard: [[{ text, url: cfg.link }]] } } : {});

// ---------- тексты ----------
const ABOUT = "Яна разберёт, почему одни и те же сценарии повторяются — в деньгах, в отношениях, с детьми и в реализации — и откуда они берутся.";

const zoomKb = (cfg) => (cfg.link ? { reply_markup: { inline_keyboard: [[{ text: "🎥 Зайти в Zoom", url: cfg.link }]] } } : {});
function pushMessage(kind, cfg) {
  switch (kind) {
    case "p1":
      return { photo: POSTER_URL, text:
`Завтра мой бесплатный эфир 🔥

📅 15 декабря, 20:00 по Астане
📍 Zoom

Разберу, почему одни и те же сценарии повторяются снова и снова:

💸 Деньги — зарабатываешь, а они утекают сквозь пальцы. Или упираешься в один и тот же потолок дохода, сколько ни стараешься.

❤️ Отношения — меняются партнёры, а ссоры, обиды и одиночество вдвоём остаются прежними.

👶 Дети — обещала себе не повторять ошибок родителей, а ловишь себя на их же словах и интонациях.

🧭 Реализация — чувствуешь, что способна на большее, но годами топчешься на месте.

Покажу, откуда эти сценарии берутся и почему их не получается просто «взять и изменить».

Ссылку на Zoom пришлю сюда перед началом.` };
    case "p2":
      return { text:
`Уже сегодня в 20:00 мой эфир ⏰

Подумай до вечера, какой сценарий повторяется у тебя: деньги, которые не задерживаются, одни и те же ссоры, крик на ребёнка, за который потом стыдно, или ощущение, что живёшь не своей жизнью.

С этим вопросом и приходи — разберём, откуда это берётся.

📍 Zoom, ссылку пришлю за час до начала.` };
    case "p3":
      return { text:
`Через час начинаем 🎥

Жду тебя в Zoom в 20:00 по Астане. Зайди заранее — если Zoom не установлен, он попросит скачать приложение.`, extra: zoomKb(cfg) };
    case "p4":
      return { text: "Через 5 минут начинаю! Заходи 👇", extra: zoomKb(cfg) };
  }
  return null;
}
const pushAt = (cfg, p) => Date.parse(`${(cfg.pushAt || {})[p.kind] || p.at}:00Z`) - TZ;

// ---------- статистика ----------
const day = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
async function bump(env, key) {
  for (const k of [`stat:${key}`, `stat:${key}:${day()}`]) {
    const n = Number((await env.KV.get(k)) || 0) + 1;
    await env.KV.put(k, String(n), k.includes(":20") ? { expirationTtl: 60 * 60 * 24 * 120 } : undefined);
  }
}
async function track(env, name, userId) {
  if (await isAdmin(env, userId)) return;
  const seen = `seen:${name}:${userId}`;
  if (await env.KV.get(seen)) return;
  await env.KV.put(seen, "1", { expirationTtl: 60 * 60 * 24 * 365 });
  await bump(env, name);
}
async function statsText(env) {
  const g = async (k) => Number((await env.KV.get(k)) || 0);
  const t = day();
  const y = new Date(Date.now() + TZ - 864e5).toISOString().slice(0, 10);
  const row = async (label, k) => `${label.padEnd(12)}${String(await g(`stat:${k}:${t}`)).padStart(4)}${String(await g(`stat:${k}:${y}`)).padStart(5)}${String(await g(`stat:${k}`)).padStart(6)}`;
  const lines = [
    "            Сег  Вчр Всего",
    await row("Открыли", "start"),
    await row("Записались", "reg"),
  ];
  const sent = [];
  for (const p of PUSHES) {
    const log = await env.KV.get(`pushlog:${p.kind}`, "json");
    if (log) sent.push(`${p.title}: ${log.sent} доставлено${log.fail ? `, ${log.fail} не дошло` : ""}`);
  }
  const srcs = JSON.parse((await env.KV.get("srcs")) || "[]");
  const bySrc = [];
  for (const s of srcs) bySrc.push([s, await g(`stat:start@${s}`), await g(`stat:reg@${s}`)]);
  bySrc.sort((a, b) => b[2] - a[2] || b[1] - a[1]);
  const srcBlock = bySrc.length
    ? `\nПо объявлениям (id · открыли · записались):\n<pre>${bySrc.slice(0, 30).map(([s, o, r]) => `${s.slice(0, 22).padEnd(22)}${String(o).padStart(5)}${String(r).padStart(5)}`).join("\n")}</pre>`
    : "";
  return `📊 <b>Эфир</b>\n<pre>${lines.join("\n")}</pre>` + srcBlock +
    (sent.length ? `\nПуши:\n${sent.join("\n")}` : "") +
    `\n\nОткрыли — нажали Start. Записались — подписаны на канал и получили «Ты записана». Админы не считаются.`;
}

// ---------- подписка ----------
async function isSubscribed(env, userId) {
  const channel = await env.KV.get("channel_id");
  if (!channel) return true; // бот ещё не админ канала — не блокируем запись
  const r = await api(env, "getChatMember", { chat_id: channel, user_id: userId });
  return r.ok && ["creator", "administrator", "member", "restricted"].includes(r.result?.status);
}
async function askSubscribe(env, chatId, again = false) {
  const invite = (await env.KV.get("invite")) || CHANNEL_FALLBACK;
  return say(env, chatId,
    (again ? "Пока не вижу подписки 🙈\n\n" : "") +
    "Привет! Чтобы записаться на бесплатный эфир Яны Чигарьковой, подпишись на её канал — там анонсы и материалы.\n\nПотом нажми «✅ Я подписалась».",
    { reply_markup: { inline_keyboard: [[{ text: "📢 Подписаться", url: invite }], [{ text: "✅ Я подписалась", callback_data: "chk" }]] } });
}
async function register(env, chatId, userId) {
  const cfg = await getCfg(env);
  await env.KV.put(`u:${chatId}`, "1");
  await track(env, "reg", userId);
  await trackSrc(env, "reg", chatId, userId);
  return say(env, chatId,
    `Ты записана на бесплатный эфир ✅\n\n${whenLine(cfg)}\n\n${ABOUT}\n\nНапомню здесь за 2 дня, за день и за час до начала. Ссылку на эфир пришлю сюда же.`);
}
// Источник (id объявления из utm_content) — для статистики по объявлениям
async function trackSrc(env, name, chatId, userId) {
  const src = await env.KV.get(`src:${chatId}`);
  if (!src || (await isAdmin(env, userId))) return;
  const list = JSON.parse((await env.KV.get("srcs")) || "[]");
  if (!list.includes(src) && list.length < 200) { list.push(src); await env.KV.put("srcs", JSON.stringify(list)); }
  await track(env, `${name}@${src}`, userId);
}
async function start(env, chatId, userId) {
  await track(env, "start", userId);
  await trackSrc(env, "start", chatId, userId);
  if (await isSubscribed(env, userId)) return register(env, chatId, userId);
  return askSubscribe(env, chatId);
}

// ---------- рассылки ----------
// Получатели: бот эфира (efir:u:*), «Отношения» (rel:seen:*), основной (seen:*) — без повторов.
async function recipients(env) {
  const out = [], seen = new Set();
  const add = (bot, id) => { if (/^\d+$/.test(id) && !seen.has(id)) { seen.add(id); out.push([bot, id]); } };
  for (const [bot, prefix] of [["efir", "efir:u:"], ["rel", "rel:seen:"], ["main", "seen:"]]) {
    let cursor;
    do {
      const page = await env.STORE.list({ prefix, cursor, limit: 1000 });
      for (const k of page.keys) add(bot, k.name.split(":").pop());
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
  }
  for (const a of await getAdmins(env)) add("efir", a); // админы получают через бот эфира — видят, что ушло
  return out;
}
async function startJob(env, kind, title, msg) {
  if (await env.KV.get("job")) return false;
  await env.KV.put("job", JSON.stringify({ kind, title, msg, created: Date.now() }));
  return true;
}
const internalKey = async (env) => (await webhookSecret(env)) + "-send";
// Вложенная рассылка (отдельный запуск воркера через привязку SELF — свой лимит подзапросов)
async function sendChunk(env, items, msg) {
  let sent = 0, fail = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const [bot, id] of items) {
    const method = msg.photo ? "sendPhoto" : "sendMessage";
    const body = msg.photo
      ? { chat_id: id, photo: msg.photo, caption: msg.text, ...(msg.extra || {}) }
      : { chat_id: id, text: msg.text, disable_web_page_preview: true, ...(msg.extra || {}) };
    const call = (m, b) => (bot === "efir" ? api(env, m, b) : env.MAIN.send(bot === "rel" ? "rel" : "main", m, b));
    let r = await call(method, body).catch(() => ({ ok: false }));
    if (!r.ok && r.error_code === 429) { await sleep(((r.parameters?.retry_after || 3) + 1) * 1000); r = await call(method, body).catch(() => ({ ok: false })); }
    if (!r.ok && msg.photo && r.error_code === 400) // картинка не загрузилась — шлём текстом
      r = await call("sendMessage", { chat_id: id, text: msg.text, disable_web_page_preview: true, ...(msg.extra || {}) }).catch(() => ({ ok: false }));
    if (r.ok) sent++; else fail++;
  }
  return { sent, fail };
}
async function runJob(env) {
  const job = await env.KV.get("job", "json");
  if (!job) return false;
  if (job.started && Date.now() - job.started < 10 * 60e3) return true; // уже идёт
  job.started = Date.now();
  await env.KV.put("job", JSON.stringify(job));
  const list = await recipients(env);
  const chunks = [];
  for (let i = 0; i < list.length; i += CHUNK) chunks.push(list.slice(i, i + CHUNK));
  const key = await internalKey(env);
  let sent = 0, fail = 0, next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const c = chunks[next++];
      try {
        const res = await env.SELF.fetch("https://self/_send", { method: "POST", headers: { "x-key": key, "content-type": "application/json" }, body: JSON.stringify({ items: c, msg: job.msg }) });
        const j = await res.json();
        sent += j.sent; fail += j.fail;
      } catch (e) { fail += c.length; console.log("chunk error", String(e)); }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  const by = { efir: 0, rel: 0, main: 0 };
  for (const [b] of list) by[b]++;
  await env.KV.delete("job");
  await env.KV.put(`pushlog:${job.kind}`, JSON.stringify({ sent, fail, at: Date.now() }));
  await tellAdmins(env, `📨 Пуш «${job.title}» ушёл: доставлено ${sent} из ${list.length}${fail ? ` (не дошло ${fail} — заблокировали бота и т.п.)` : ""}.\nЧерез бота эфира: ${by.efir}, «Отношения»: ${by.rel}, основного: ${by.main}.`);
  return true;
}
async function tick(env) {
  if (await runJob(env)) return;
  const cfg = await getCfg(env);
  const now = Date.now();
  const p3 = pushAt(cfg, PUSHES[2]);
  if (!cfg.link && now >= p3 - 2 * 3600e3 && now < p3 && !(await env.KV.get(`warned:${p3}`))) {
    await env.KV.put(`warned:${p3}`, "1", { expirationTtl: 60 * 60 * 24 * 7 });
    await tellAdmins(env, "⚠️ Через 2 часа пуш «за час» со ссылкой на Zoom, а ссылки нет. Пришли её командой /link https://…");
  }
  for (const p of PUSHES) {
    const t = pushAt(cfg, p);
    if (now < t || now >= t + WINDOW) continue;
    const mark = `done:${p.kind}:${t}`;
    if (await env.KV.get(mark)) continue;
    await env.KV.put(mark, "1", { expirationTtl: 60 * 60 * 24 * 30 });
    await startJob(env, p.kind, p.title, pushMessage(p.kind, cfg));
    await runJob(env);
    return;
  }
}

// ---------- команды админа ----------
async function statusText(env) {
  const cfg = await getCfg(env);
  const at = startAt(cfg);
  const fmt = (ms) => new Date(ms + TZ).toISOString().slice(5, 16).replace("T", " ").replace(/^(\d\d)-(\d\d)/, "$2.$1");
  let regs = 0, cursor;
  do { const p = await env.KV.list({ prefix: "u:", cursor, limit: 1000 }); regs += p.keys.length; cursor = p.list_complete ? null : p.cursor; } while (cursor);
  const pushes = [];
  for (const p of PUSHES) {
    const log = await env.KV.get(`pushlog:${p.kind}`, "json");
    pushes.push(`• ${p.kind} ${p.title}: ${fmt(pushAt(cfg, p))}${log ? ` — ушёл, доставлено ${log.sent}` : ""}`);
  }
  const job = await env.KV.get("job", "json");
  return `📅 Эфир\n${whenLine(cfg)}\n` +
    `🔗 Ссылка: ${cfg.link || "нет — /link https://…"}\n` +
    `Канал: ${(await env.KV.get("channel_id")) ? "проверка подписки включена ✅" : "бот не админ канала — подписку не проверяю"}\n` +
    `Записаны сейчас: ${regs}\n\nПуши (время Астаны):\n${pushes.join("\n")}` +
    (job ? `\n\n⏳ Идёт рассылка «${job.title}»` : "") +
    `\n\nПуши уходят всем из трёх ботов (эфир, основной, «Отношения»), каждому один раз.\n/link https://… — ссылка на Zoom (уйдёт в p3 и p4)\n/pushtime p1 14.12 21:00 — сдвинуть пуш\n/test p1 — прислать пуш себе (p1–p4)\n/post текст — разослать всем сейчас\n/stats — статистика`;
}

async function handleAdmin(env, msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();
  const [cmd] = text.split(/\s+/);
  const arg = text.slice(cmd.length).trim();
  const cfg = await getCfg(env);

  if (cmd === "/efir") return say(env, chatId, await statusText(env));
  if (cmd === "/stats") return say(env, chatId, await statsText(env), { parse_mode: "HTML" });
  if (cmd === "/time") {
    const m = arg.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+(\d{1,2}):(\d{2})$/);
    if (!m) return say(env, chatId, "Формат: /time 15.12 19:00 (время Астаны)");
    const year = m[3] || String(new Date(Date.now() + TZ).getUTCFullYear());
    cfg.day = `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    cfg.time = `${m[4].padStart(2, "0")}:${m[5]}`;
    if (Number.isNaN(startAt(cfg))) return say(env, chatId, "Не понял дату. Формат: /time 15.12 19:00");
    await putCfg(env, cfg);
    return say(env, chatId, `✅ Эфир: ${whenLine(cfg)}\n\nПуши, время которых уже прошло больше часа назад, не уйдут.\n\n` + (await statusText(env)));
  }
  if (cmd === "/where") {
    cfg.where = arg || null;
    await putCfg(env, cfg);
    return say(env, chatId, cfg.where ? `✅ Где: ${cfg.where}` : "✅ Место убрано из текстов");
  }
  if (cmd === "/link") {
    if (!/^https?:\/\/\S+$/.test(arg)) return say(env, chatId, "Формат: /link https://zoom.us/j/…");
    cfg.link = arg;
    await putCfg(env, cfg);
    return say(env, chatId, `✅ Ссылка сохранена. Она уйдёт кнопкой в пушах «за час» и «за 5 минут».`);
  }
  if (cmd === "/pushtime") {
    const m = arg.match(/^(p[1-4])\s+(\d{1,2})\.(\d{1,2})\s+(\d{1,2}):(\d{2})$/);
    if (!m) return say(env, chatId, "Формат: /pushtime p1 14.12 21:00 (время Астаны)");
    const year = new Date(Date.now() + TZ).getUTCFullYear();
    cfg.pushAt = { ...(cfg.pushAt || {}), [m[1]]: `${year}-${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}T${m[4].padStart(2, "0")}:${m[5]}` };
    await putCfg(env, cfg);
    return say(env, chatId, "✅ Время пуша изменено.\n\n" + (await statusText(env)));
  }
  if (cmd === "/post") {
    if (!arg) return say(env, chatId, "Формат: /post текст — уйдёт всем из трёх ботов");
    const ok = await startJob(env, "post", "сообщение всем", { text: arg });
    return say(env, chatId, ok ? "⏳ Рассылка уйдёт в течение минуты, пришлю итог." : "Сейчас уже идёт рассылка — подожди, пока закончится.");
  }
  if (cmd === "/test") {
    // /test p1 — себе через бота эфира; /test p1 all — себе через все три бота (проверка связки)
    const [kind, all] = arg.split(/\s+/);
    const m = pushMessage(kind || "p1", cfg);
    if (!m) return say(env, chatId, "Варианты: /test p1, p2, p3, p4 (добавь all — через все три бота)");
    const bots = all === "all" ? ["efir", "rel", "main"] : ["efir"];
    const r = await sendChunk(env, bots.map((b) => [b, String(chatId)]), m);
    if (all === "all") return say(env, chatId, `Тест через ${bots.join(", ")}: дошло ${r.sent}, ошибок ${r.fail}`);
    return r;
  }
  return null;
}

// ---------- вебхук ----------
async function handleUpdate(env, update) {
  const mcm = update.my_chat_member;
  if (mcm && mcm.chat.type === "channel") {
    if (["administrator", "creator"].includes(mcm.new_chat_member.status)) {
      await env.KV.put("channel_id", String(mcm.chat.id));
      const inv = await api(env, "createChatInviteLink", { chat_id: mcm.chat.id, name: "Эфир" });
      if (inv.ok) await env.KV.put("invite", inv.result.invite_link);
      await tellAdmins(env, `✅ Бот эфира подключён к каналу «${mcm.chat.title}». Проверка подписки включена.` +
        (inv.ok ? "" : "\n⚠️ Не смог создать ссылку-приглашение — дай боту право «Add Subscribers» и переключи любое право, чтобы он попробовал снова."));
    } else if (String(mcm.chat.id) === (await env.KV.get("channel_id"))) {
      await env.KV.delete("channel_id");
      await tellAdmins(env, "⚠️ Бот эфира больше не админ канала — проверка подписки выключена.");
    }
    return;
  }

  const cb = update.callback_query;
  if (cb) {
    await api(env, "answerCallbackQuery", { callback_query_id: cb.id });
    if (cb.data === "chk") {
      if (await isSubscribed(env, cb.from.id)) return register(env, cb.message.chat.id, cb.from.id);
      return askSubscribe(env, cb.message.chat.id, true);
    }
    return;
  }

  const msg = update.message;
  if (!msg || msg.chat.type !== "private") return;
  const chatId = msg.chat.id;
  const admin = await isAdmin(env, msg.from.id);
  if (admin && msg.text?.startsWith("/") && !msg.text.startsWith("/start")) {
    if ((await handleAdmin(env, msg)) !== null) return;
  }
  if (msg.text?.startsWith("/start")) {
    if (admin) await api(env, "setMyCommands", { commands: ADMIN_COMMANDS, scope: { type: "chat", chat_id: chatId } });
    const src = (msg.text.split(/\s+/)[1] || "").match(/^efir-([A-Za-z0-9_-]{1,50})$/)?.[1];
    if (src) await env.KV.put(`src:${chatId}`, src, { expirationTtl: 60 * 60 * 24 * 60 });
    return start(env, chatId, msg.from.id);
  }
  if (admin) return say(env, chatId, await statusText(env));
  // Обычному человеку на любое сообщение — статус записи
  if (await env.KV.get(`u:${chatId}`)) {
    const cfg = await getCfg(env);
    return say(env, chatId, `Ты записана на эфир ✅\n\n${whenLine(cfg)}\n\nНапоминания и ссылка придут сюда.`);
  }
  return start(env, chatId, msg.from.id);
}

export default {
  async fetch(request, baseEnv) {
    const env = wrap(baseEnv);
    const url = new URL(request.url);
    if (!env.BOT_TOKEN) return new Response("BOT_TOKEN_EFIR не задан", { status: 503 });

    if (request.method === "GET" && url.pathname === "/setup") {
      const r = await api(env, "setWebhook", {
        url: `${url.origin}/`,
        secret_token: await webhookSecret(env),
        allowed_updates: ["message", "callback_query", "my_chat_member"],
      });
      r.commands = (await api(env, "setMyCommands", { commands: [{ command: "start", description: "📅 Записаться на эфир" }] })).ok;
      for (const a of await getAdmins(env)) await api(env, "setMyCommands", { commands: ADMIN_COMMANDS, scope: { type: "chat", chat_id: Number(a) } });
      r.name = (await api(env, "setMyName", { name: "Яна Чигарькова | эфир" })).ok;
      r.about = (await api(env, "setMyShortDescription", { short_description: "Бесплатный эфир психолога Яны Чигарьковой — запись и напоминания" })).ok;
      // Аватарка — та же, что у @YanaChigarkovaBot (берём с публичной страницы t.me); запасной вариант — фото с лендов
      let img = null;
      try {
        const page = await (await fetch("https://t.me/YanaChigarkovaBot")).text();
        const src = page.match(/<meta property="og:image" content="(https:\/\/cdn\d*\.(?:telesco\.pe|cdn-telegram\.org)\/[^"]+)"/)?.[1];
        if (src) img = await fetch(src);
      } catch {}
      if (!img?.ok) img = await fetch("https://chigarkova.pages.dev/materials/efir-avatar.jpg");
      if (img.ok) {
        const form = new FormData();
        form.append("photo", JSON.stringify({ type: "static", photo: "attach://avatar" }));
        form.append("avatar", new File([await img.arrayBuffer()], "avatar.jpg", { type: "image/jpeg" }));
        const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/setMyProfilePhoto`, { method: "POST", body: form });
        r.photo = (await res.json().catch(() => ({}))).ok ?? false;
      }
      // Канал: берём id канала основного бота (KV «channel_id» без префикса) и проверяем, что этот бот там админ
      const mainChannel = await env.STORE.get("channel_id");
      if (mainChannel) {
        const me = await api(env, "getMe", {});
        const cm = await api(env, "getChatMember", { chat_id: mainChannel, user_id: me.result?.id });
        if (["administrator", "creator"].includes(cm.result?.status)) {
          await env.KV.put("channel_id", mainChannel);
          if (!(await env.KV.get("invite"))) {
            const inv = await api(env, "createChatInviteLink", { chat_id: mainChannel, name: "Эфир" });
            if (inv.ok) await env.KV.put("invite", inv.result.invite_link);
          }
          r.channel = (await env.KV.get("invite")) ? "ok" : "admin, но нет права Add Subscribers";
        } else r.channel = "бот не админ канала";
      }
      r.description = (await api(env, "setMyDescription", { description: "Психолог, кандидат психологических наук. Нажми «Старт» — запишу на бесплатный эфир и напомню о нём." })).ok;
      return new Response(JSON.stringify(r), { headers: { "content-type": "application/json" } });
    }
    if (request.method !== "POST") return new Response("ok");
    if (url.pathname === "/_send") {
      if (request.headers.get("x-key") !== (await internalKey(env))) return new Response("forbidden", { status: 403 });
      const { items, msg } = await request.json();
      return Response.json(await sendChunk(env, items, msg));
    }
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await webhookSecret(env))) {
      return new Response("forbidden", { status: 403 });
    }
    try { await handleUpdate(env, await request.json()); } catch (e) { console.log("efir error", e?.stack || String(e)); }
    return new Response("ok");
  },
  async scheduled(event, baseEnv, ctx) {
    const env = wrap(baseEnv);
    if (!env.BOT_TOKEN) return;
    ctx.waitUntil(tick(env).catch((e) => console.log("efir tick error", e?.stack || String(e))));
  },
};
