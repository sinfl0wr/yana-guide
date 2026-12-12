// Бот эфира Яны Чигарьковой — отдельный Cloudflare Worker «yana-efir».
//
// Путь: ленд chigarkova.pages.dev/efir → бот ?start=efir → проверка подписки на канал →
// «Ты записана» + описание эфира → пуши: за 2 дня, за день, за час, «начинаем», после эфира.
//
// Нужно: секрет BOT_TOKEN_EFIR, KV-привязка STORE (тот же namespace, что у yana-bot; ключи с префиксом efir:),
// cron «* * * * *» (рассылки идут порциями по 40 сообщений в минуту), бот — админ канала Яны
// с правом «Add Subscribers» (сам создаёт ссылку-приглашение «Эфир»). После деплоя открыть /setup.
//
// Админы — общий список с @YanaChigarkovaBot (KV «admins»). Новому админу достаточно нажать Start в этом боте.
// Команды админа: /efir статус · /time 15.12 19:00 · /where Zoom · /link URL · /after текст · /post текст ·
// /test d2|d1|h1|now|after · /stats

const TZ = 5 * 3600e3; // Астана, UTC+5
const BATCH = 40; // сообщений за один запуск cron (лимит подзапросов воркера)
const CHANNEL_FALLBACK = "https://t.me/+NgwNiOxE7dswZjg6";
const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const DEFAULT_CFG = { day: "2026-12-15", time: null, where: null, link: null, after: null };

const PUSHES = [
  { kind: "d2", offset: -48 * 3600e3, title: "за 2 дня" },
  { kind: "d1", offset: -24 * 3600e3, title: "за день" },
  { kind: "h1", offset: -1 * 3600e3, title: "за час" },
  { kind: "now", offset: 0, title: "начинаем" },
  { kind: "after", offset: 2 * 3600e3, title: "после эфира" },
];
const WINDOW = 60 * 60e3; // пуш уходит, только если с его времени прошло меньше часа (поздно выставили время — пропускаем)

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

function pushMessage(kind, cfg) {
  switch (kind) {
    case "d2":
      return { text: `Через 2 дня — бесплатный эфир Яны Чигарьковой 🔥\n\n${whenLine(cfg)}\n\n${ABOUT}\n\nЗапиши в календарь, чтобы не пропустить.` };
    case "d1":
      return { text: `Эфир уже завтра ⏰\n\n${whenLine(cfg)}\n\nСсылку пришлю сюда за час до начала.` };
    case "h1":
      return {
        text: `Через час начинаем 🎥\n\n${whenLine(cfg)}\n\n${cfg.link ? "Ссылка на эфир — по кнопке ниже." : "Ссылку пришлю сюда к началу."}`,
        extra: linkKb(cfg),
      };
    case "now":
      return { text: "Мы в эфире! Заходи 👇", extra: linkKb(cfg, "🎥 Зайти на эфир") };
    case "after":
      return cfg.after ? { text: cfg.after } : null;
  }
  return null;
}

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
// Одна рассылка за раз: KV «job» = {kind, title, text, extra, cursor, idx, sent, fail}
async function startJob(env, kind, title, msg) {
  if (await env.KV.get("job")) return false;
  await env.KV.put("job", JSON.stringify({ kind, title, text: msg.text, extra: msg.extra || {}, cursor: null, idx: 0, sent: 0, fail: 0 }));
  return true;
}
async function runJob(env) {
  const job = await env.KV.get("job", "json");
  if (!job) return false;
  let budget = BATCH;
  while (budget > 0) {
    const page = await env.KV.list({ prefix: "u:", cursor: job.cursor || undefined, limit: 100 });
    const keys = page.keys.slice(job.idx);
    for (const k of keys) {
      if (budget <= 0) break;
      const chatId = k.name.slice("efir:u:".length);
      const r = await say(env, chatId, job.text, job.extra);
      budget--;
      if (r.ok) job.sent++;
      else if (r.error_code === 429) { // Telegram просит подождать — продолжим со следующего запуска
        await env.KV.put("job", JSON.stringify(job));
        return true;
      } else {
        job.fail++; // например, человек заблокировал бота
      }
      job.idx++;
    }
    if (job.idx >= page.keys.length) {
      if (page.list_complete) {
        await env.KV.delete("job");
        await env.KV.put(`pushlog:${job.kind}`, JSON.stringify({ sent: job.sent, fail: job.fail, at: Date.now() }));
        await tellAdmins(env, `📨 Рассылка «${job.title}» ушла: доставлено ${job.sent}${job.fail ? `, не дошло ${job.fail}` : ""}.`);
        return true;
      }
      job.cursor = page.cursor;
      job.idx = 0;
    }
  }
  await env.KV.put("job", JSON.stringify(job));
  return true;
}
async function tick(env) {
  if (await runJob(env)) return;
  const cfg = await getCfg(env);
  const at = startAt(cfg);
  if (!at) return;
  const now = Date.now();
  // Ссылки нет за 3 часа до эфира — напомнить админам один раз
  if (!cfg.link && now >= at - 3 * 3600e3 && now < at && !(await env.KV.get(`warned:${at}`))) {
    await env.KV.put(`warned:${at}`, "1", { expirationTtl: 60 * 60 * 24 * 7 });
    await tellAdmins(env, "⚠️ До эфира меньше 3 часов, а ссылки нет. Пришли её командой /link https://…");
  }
  for (const p of PUSHES) {
    const t = at + p.offset;
    if (now < t || now >= t + WINDOW) continue;
    const mark = `done:${p.kind}:${at}`;
    if (await env.KV.get(mark)) continue;
    const msg = pushMessage(p.kind, cfg);
    await env.KV.put(mark, "1", { expirationTtl: 60 * 60 * 24 * 30 });
    if (!msg) continue; // «после эфира» без текста — пропускаем
    await startJob(env, p.kind, p.title, msg);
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
  const pushes = PUSHES.map((p) => {
    if (!at) return `• ${p.title}: ждёт времени эфира`;
    if (p.kind === "after" && !cfg.after) return `• ${p.title}: текст не задан (/after)`;
    return `• ${p.title}: ${fmt(at + p.offset)}`;
  });
  const job = await env.KV.get("job", "json");
  return `📅 Эфир\n${whenLine(cfg)}\n` +
    `🔗 Ссылка: ${cfg.link || "нет — /link https://…"}\n` +
    `Канал: ${(await env.KV.get("channel_id")) ? "проверка подписки включена ✅" : "бот не админ канала — подписку не проверяю"}\n` +
    `Записаны сейчас: ${regs}\n\nПуши (время Астаны):\n${pushes.join("\n")}` +
    (job ? `\n\n⏳ Идёт рассылка «${job.title}»: ${job.sent} отправлено` : "") +
    `\n\n/time 15.12 19:00 — дата и время\n/where Zoom — где проходит\n/link https://… — ссылка\n/after текст — пуш после эфира (через 2 ч после начала)\n/post текст — разослать всем сейчас\n/test h1 — прислать пуш себе (d2, d1, h1, now, after)\n/stats — статистика`;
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
    return say(env, chatId, `✅ Ссылка сохранена. Она уйдёт в пушах «за час» и «начинаем».`);
  }
  if (cmd === "/after") {
    cfg.after = arg && arg !== "off" ? arg : null;
    await putCfg(env, cfg);
    return say(env, chatId, cfg.after ? "✅ Текст пуша после эфира сохранён. Проверь: /test after" : "✅ Пуш после эфира выключен");
  }
  if (cmd === "/post") {
    if (!arg) return say(env, chatId, "Формат: /post текст — уйдёт всем записавшимся");
    const ok = await startJob(env, "post", "сообщение всем", { text: arg });
    return say(env, chatId, ok ? "⏳ Рассылка запущена, пришлю итог." : "Сейчас уже идёт рассылка — подожди, пока закончится.");
  }
  if (cmd === "/test") {
    const m = pushMessage(arg || "h1", cfg);
    if (!m) return say(env, chatId, arg === "after" ? "Текст пуша после эфира не задан: /after текст" : "Варианты: /test d2, d1, h1, now, after");
    return say(env, chatId, m.text, m.extra || {});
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
