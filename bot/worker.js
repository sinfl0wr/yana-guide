import { WorkerEntrypoint } from "cloudflare:workers";
// Бот выдачи материалов Яны Чигарьковой — Cloudflare Worker.
//
// Бесплатные темы: бот просит подписаться на канал, проверяет подписку и присылает PDF.
// Видеоурок: человек присылает номер Kaspi → заявка уходит всем админам с кнопками
// «Оплачено — выдать урок» / «Отклонить» → админ выставляет счёт в Kaspi,
// после оплаты жмёт кнопку → бот присылает видео с protect_content.
//
// Нужно: секрет BOT_TOKEN, KV-привязка STORE, бот — админ канала.
// После деплоя открыть https://<воркер>.workers.dev/setup.
//
// Команды админа: /admin — статус, /invite — код для коллеги, /stats — статистика.
// Статистика: действия админов не считаются; /stats показывает уникальных людей.
// После выдачи гайда бот присылает сообщение про видеоурок (раз в 3 дня на человека).
// Коллега: /admin КОД.

const MATERIALS = "https://chigarkova.pages.dev/materials";
const CONTACT = "YanaChigarkovaa";
const PRICE = "2 000 ₸";
// Видеоурок бесплатный (с 17.12.2026): выдаётся после подписки на канал, без оплаты.
// Платный путь (ApiPay / счёт вручную) остаётся в коде — вернуть: LESSON_FREE = false.
const LESSON_FREE = true;

// Ссылки-приглашения в канал по темам — по ним же Telegram считает вступления
const CHANNEL_LINKS = {
  dengi: "https://t.me/+NgwNiOxE7dswZjg6",
  otnosheniya: "https://t.me/+jHiXmIVKT5Q0MmMy",
  deti: "https://t.me/+6oeDLPZWJZllMThi",
  prednaznachenie: "https://t.me/+3xDpRU2dSbUwM2Ji",
  menu: "https://t.me/+NgwNiOxE7dswZjg6",
};

const TOPICS = {
  dengi: {
    title: "💰 Деньги",
    file: "dengi.pdf",
    filename: "Деньги — 8 практик.pdf",
    gift: "практику «8 практик: отношения с деньгами»",
    text: "Держи «8 практик: отношения с деньгами». Делай упражнения честно — не для меня, а для себя.",
  },
  otnosheniya: {
    title: "❤️ Отношения",
    file: "otnosheniya.pdf",
    filename: "Здоровые партнёрские отношения.pdf",
    gift: "гайд «Здоровые партнёрские отношения»",
    text: "Держи гайд «Здоровые партнёрские отношения» — о балансе, в котором каждый отдаёт и каждый получает.",
  },
  deti: {
    title: "👶 Дети",
    file: "deti.pdf",
    filename: "Здоровая психика ребёнка.pdf",
    gift: "гайд «Формирование здоровой психики ребёнка»",
    text: "Держи гайд «Формирование здоровой психики ребёнка» — карта этапов развития по Эриксону.",
  },
  prednaznachenie: {
    title: "🧭 Предназначение",
    file: "prednaznachenie.pdf",
    filename: "Предназначение и реализация.pdf",
    gift: "гайд «Предназначение и реализация»",
    text: "Держи гайд «Предназначение и реализация».",
  },
  urok: { title: LESSON_FREE ? "🎥 Видеоурок — бесплатно" : `🎥 Видеоурок — ${PRICE}`, gift: "видеоурок" },
};
const FREE = ["dengi", "otnosheniya", "deti", "prednaznachenie"];

// ---------- бот «Отношения» @YanaOtnosheniyaBot ----------
// Второй бот в этом же воркере: вебхук /rel, секрет BOT_TOKEN_REL, после деплоя открыть /setup/rel.
// Ленд /otnosheniya ведёт сюда: подписка на канал → гайд (своя версия PDF) → сообщение про урок → оплата.
// Админы и ApiPay — общие; остальные ключи KV (в т.ч. channel_id, video) у этого бота с префиксом «rel:».
// Видео урока — своё (file_id привязан к боту): админ присылает видео этому боту. Бот должен быть админом канала.
const REL = "rel";
const REL_FILE = "otnosheniya-b.pdf";
const isRel = (env) => env.BOT === REL;
const SHARED_KEYS = /^(admins$|admin_chat$|invite:|apipay:|payinv:|payqr:|payorder:)/;
function botEnv(env, bot) {
  if (bot !== REL) return env;
  const kv = env.STORE;
  const k = (key) => (SHARED_KEYS.test(key) ? key : `${REL}:${key}`);
  return {
    ...env, BOT: REL, BASE: env, BOT_TOKEN: env.BOT_TOKEN_REL,
    STORE: { get: (key, t) => kv.get(k(key), t), put: (key, v, o) => kv.put(k(key), v, o), delete: (key) => kv.delete(k(key)) },
  };
}

const BACK = [{ text: "⬅️ Все темы", callback_data: "menu" }];
const BACK_TEXT = "⬅️ Назад к темам";
const backRows = (env) => (isRel(env) ? [] : [BACK]);
const backKb = (env) => (isRel(env) ? undefined : { inline_keyboard: [BACK] });
const relHome = () => ({ inline_keyboard: [
  [{ text: "📄 Забрать гайд", callback_data: "t:otnosheniya" }],
] });
// Оформление бота B: имя, описания и аватарка — копия аватарки основного бота
async function relProfile(env) {
  const out = {};
  out.name = (await api(env, "setMyName", { name: "Яна Чигарькова | отношения" })).ok;
  out.about = (await api(env, "setMyShortDescription", {
    short_description: "Гайд «Здоровые партнёрские отношения» и видеоурок от психолога Яны Чигарьковой" })).ok;
  out.description = (await api(env, "setMyDescription", {
    description: "Психолог, кандидат психологических наук. Нажми «Старт» — пришлю гайд «Здоровые партнёрские отношения»." })).ok;
  const A = env.BASE;
  const me = await api(A, "getMe", {});
  const ph = await api(A, "getUserProfilePhotos", { user_id: me.result?.id, limit: 1 });
  const sizes = ph.result?.photos?.[0];
  if (!sizes) return { ...out, photo: "у основного бота нет аватарки" };
  const f = await api(A, "getFile", { file_id: sizes[sizes.length - 1].file_id });
  const img = await fetch(`https://api.telegram.org/file/bot${A.BOT_TOKEN}/${f.result?.file_path}`);
  const form = new FormData();
  form.append("photo", JSON.stringify({ type: "static", photo: "attach://avatar" }));
  form.append("avatar", new File([await img.arrayBuffer()], "avatar.jpg", { type: "image/jpeg" }));
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/setMyProfilePhoto`, { method: "POST", body: form });
  out.photo = (await res.json().catch(() => ({}))).ok ?? false;
  return out;
}

const REL_HOME_TEXT ="Привет! Здесь гайд Яны «Здоровые партнёрские отношения» 👇";

const UROK_TEXT =
  `Видеоурок стоит ${PRICE}, оплата через Kaspi.\n\n` +
  `Нажми кнопку ниже или напиши номер телефона, привязанный к Kaspi, — мы выставим счёт. ` +
  `Как только оплата пройдёт, урок придёт в этот чат.`;

// ---------- ApiPay (Kaspi): автоматическая оплата урока ----------
// Секреты воркера: APIPAY_API_KEY, APIPAY_WEBHOOK_SECRET. Необязательно: APIPAY_MODE = "sandbox" для теста.
// Вебхук в кабинете ApiPay: https://<воркер>.workers.dev/apipay
// Без APIPAY_API_KEY бот работает по-старому: номер телефона → счёт вручную.
const APIPAY = "https://api.apipay.kz/api/v1";
const PRICE_KZT = 2000;
const KASPI_TITLE = "Видеоурок Яны Чигарьковой"; // видно в Kaspi, до 60 символов

const payMode = (env) => (env.APIPAY_MODE === "sandbox" ? "sandbox" : "live");
// Оплата/ссылка из песочницы не действует в боевом режиме и наоборот
async function paidRecord(env, chatId) {
  const p = await env.STORE.get(`paid:${chatId}`, "json");
  if (!p) return null;
  return (p.mode || "sandbox") === payMode(env) ? p : null; // записи без mode — из песочного теста
}

const apipay = async (env, path, body) => {
  const res = await fetch(`${APIPAY}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "X-API-Key": env.APIPAY_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
};

// Организация с каталогом требует cart_items: ищем в каталоге ApiPay позицию «…урок…» за 2 000 ₸
async function catalogItemId(env) {
  const cached = await env.STORE.get(`apipay:item:${payMode(env)}`);
  if (cached) return Number(cached);
  const { status, data } = await apipay(env, "/catalog?per_page=100&search=" + encodeURIComponent("урок"));
  const items = data?.data || [];
  const item =
    items.find((i) => i.sellable && Number(i.selling_price) === PRICE_KZT && /урок/i.test(i.name)) ||
    items.find((i) => i.sellable && /урок/i.test(i.name));
  if (!item) {
    console.log("apipay: в каталоге нет продаваемой позиции «урок»", status,
      JSON.stringify(items.map((i) => [i.id, i.name, i.selling_price, i.status, i.sellable])));
    return null;
  }
  await env.STORE.put(`apipay:item:${payMode(env)}`, String(item.id), { expirationTtl: 60 * 60 * 6 });
  return item.id;
}

// Ссылка на оплату для человека: одна на человека, переиспользуется, пока не оплачена
async function paymentLink(env, chatId, from) {
  const saved = await env.STORE.get(`paylink:${chatId}`, "json");
  if (saved?.url && (saved.mode || "sandbox") === payMode(env)) return saved.url;
  const key = `tg${chatId}-${Date.now()}${isRel(env) ? "-rel" : ""}`;
  const body = { static: true, amount: PRICE_KZT, description: KASPI_TITLE, external_order_id: key, external_order_id_idempotency: key };
  let { status, data } = await apipay(env, "/invoices/qr", body);
  if (status === 422 && data?.error_code === "catalog_requires_cart_items") {
    const itemId = await catalogItemId(env);
    if (itemId) {
      delete body.amount;
      body.cart_items = [{ catalog_item_id: itemId, count: 1 }];
      body.external_order_id_idempotency = `${key}-c`;
      ({ status, data } = await apipay(env, "/invoices/qr", body));
    }
  }
  if (![201, 409].includes(status) || !data?.payment_url) {
    console.log("apipay link failed", status, JSON.stringify(data));
    return null;
  }
  const who = [from?.first_name, from?.last_name].filter(Boolean).join(" ") + (from?.username ? ` (@${from.username})` : "");
  const ttl = { expirationTtl: 60 * 60 * 24 * 60 };
  await env.STORE.put(`paylink:${chatId}`, JSON.stringify({ url: data.payment_url, qr: data.static_qr_id, mode: payMode(env) }), ttl);
  const order = JSON.stringify({ chatId, who, bot: env.BOT || "" });
  if (data.static_qr_id) await env.STORE.put(`payqr:${data.static_qr_id}`, order, ttl);
  await env.STORE.put(`payorder:${key}`, order, ttl);
  return data.payment_url;
}

async function offerLesson(env, chatId, from) {
  if (LESSON_FREE) return freeLesson(env, chatId, from?.id || chatId);
  if (await paidRecord(env, chatId)) {
    await say(env, chatId, "Ты уже оплатила урок 🙌 Отправляю ещё раз.");
    return giveLesson(env, chatId, { count: false });
  }
  const url = env.APIPAY_API_KEY ? await paymentLink(env, chatId, from) : null;
  if (!url) return say(env, chatId, UROK_TEXT, { reply_markup: PHONE_KEYBOARD }); // запасной путь — счёт вручную
  await track(env, "link:urok", chatId);
  return say(env, chatId,
    `Видеоурок — ${PRICE}.\n\nНажми кнопку и оплати в Kaspi — урок придёт сюда автоматически сразу после оплаты.`,
    { reply_markup: { inline_keyboard: [[{ text: `💳 Оплатить ${PRICE} в Kaspi`, url }], ...backRows(env)] } });
}

// Бесплатная выдача: подписка на канал → видео
async function freeLesson(env, chatId, userId) {
  if (!(await isSubscribed(env, userId))) {
    const ask = subscribeAsk(env, "urok");
    return say(env, chatId, ask.text, ask.extra);
  }
  if (await giveLesson(env, chatId)) return;
  await say(env, chatId, "Урок скоро будет здесь — загружаем видео. Загляни чуть позже 🙏", { reply_markup: backKb(env) });
  for (const a of await getAdmins(env)) await say(env, a, `⚠️ Человек запросил бесплатный урок${isRel(env) ? " в боте «Отношения»" : ""}, а видео не загружено — пришли видео боту.`);
}

async function hmacOk(secret, raw, header) {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const hex = header.slice(7).trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const sig = new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, sig, raw);
}

async function handleApipay(request, env) {
  const raw = await request.arrayBuffer();
  if (!(await hmacOk(env.APIPAY_WEBHOOK_SECRET, raw, request.headers.get("X-Webhook-Signature")))) {
    return new Response("bad signature", { status: 401 });
  }
  let ev;
  try { ev = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response("bad json", { status: 400 }); }
  const inv = ev.invoice;
  if (ev.event !== "invoice.status_changed" || !inv || inv.status !== "paid") return new Response("ok");
  if ((ev.is_sandbox || inv.is_sandbox) && env.APIPAY_MODE !== "sandbox") return new Response("ok");
  if (Number(inv.amount) < PRICE_KZT) { console.log("apipay: сумма меньше цены", JSON.stringify(inv)); return new Response("ok"); }

  const done = `payinv:${inv.id}`;
  if (await env.STORE.get(done)) return new Response("ok");
  const order =
    (inv.static_qr_id && (await env.STORE.get(`payqr:${inv.static_qr_id}`, "json"))) ||
    (inv.external_order_id && (await env.STORE.get(`payorder:${inv.external_order_id}`, "json")));
  if (!order) { console.log("apipay: оплата без заказа", JSON.stringify(inv)); return new Response("ok"); }

  const benv = botEnv(env, order.bot); // через какой бот покупали — тот и выдаёт урок
  try {
    await env.STORE.put(done, "1", { expirationTtl: 60 * 60 * 24 * 365 });
    await benv.STORE.put(`paid:${order.chatId}`, JSON.stringify({ invoice: inv.id, at: new Date().toISOString(), mode: payMode(env) }));
    await benv.STORE.delete(`paylink:${order.chatId}`);
    const ok = await giveLesson(benv, order.chatId);
    for (const a of await getAdmins(env)) {
      await say(env, a, `💰 Оплата ${PRICE} через Kaspi (ApiPay)${isRel(benv) ? " — бот «Отношения»" : ""}\n${order.who || order.chatId}\n` +
        (ok ? "✅ Урок выдан автоматически" : "⚠️ Видео не загружено — урок НЕ выдан, пришли видео боту"));
    }
    return new Response("ok");
  } catch (e) {
    console.log("apipay webhook error", e?.message || e);
    await env.STORE.delete(done);
    return new Response("retry", { status: 500 });
  }
}

// Сообщение про урок после выдачи гайда (не чаще раза в 3 дня одному человеку)
const UPSELL_TEXT =
  `🎥 Хочешь разобраться глубже?\n\n` +
  `Бывает так: люди и декорации меняются, а ситуация повторяется — те же ссоры, ` +
  `те же сложности с деньгами, то же чувство «я не на своём месте».\n\n` +
  `В видеоуроке (24 минуты) Яна разбирает, почему сценарии повторяются и откуда они берутся — ` +
  `в отношениях, деньгах, воспитании детей и реализации.\n\n` +
  `После урока ты:\n` +
  `• увидишь, какой сценарий повторяется в твоей жизни;\n` +
  `• поймёшь, откуда он взялся;\n` +
  `• узнаешь, как разорвать этот круг.\n\n` +
  (LESSON_FREE ? `Урок бесплатный — нажми кнопку, и он придёт сюда, в чат.` : `Стоимость — ${PRICE}, оплата через Kaspi. Урок придёт сюда, в чат.`);

// Бот B: то же предложение, но про отношения
const UPSELL_TEXT_REL =
  `🎥 Узнала себя в гайде?\n\n` +
  `Ты снова отдаёшь больше, чем получаешь. Снова говоришь претензиями, хотя хотела просто, чтобы услышали. ` +
  `Снова ждёшь, что он догадается сам.\n\n` +
  `И даже с другим мужчиной сценарий часто повторяется: те же ссоры, та же обида, то же одиночество вдвоём.\n\n` +
  `В видеоуроке (24 минуты) Яна разбирает, откуда берутся такие сценарии и как перестать их повторять.\n\n` +
  `После урока ты:\n` +
  `• увидишь, какой сценарий повторяется в твоих отношениях;\n` +
  `• поймёшь, откуда он взялся;\n` +
  `• узнаешь, с чего начать, чтобы баланс вернулся.\n\n` +
  (LESSON_FREE ? `Урок бесплатный — нажми кнопку, и он придёт сюда, в чат.` : `Стоимость — ${PRICE}, оплата через Kaspi. Урок придёт сюда, в чат.`);

const PHONE_KEYBOARD = {
  keyboard: [[{ text: "📱 Отправить мой номер", request_contact: true }], [{ text: BACK_TEXT }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

const menu = () => ({
  inline_keyboard: Object.entries(TOPICS).map(([key, t]) => [{ text: t.title, callback_data: `t:${key}` }]),
});

const api = async (env, method, body) => {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  try { return await res.json(); } catch { return {}; }
};

const say = (env, chatId, text, extra = {}) => api(env, "sendMessage", { chat_id: chatId, text, ...extra });

async function webhookSecret(env) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`webhook:${env.BOT_TOKEN}`));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

// ---------- админы ----------
async function getAdmins(env) {
  const list = JSON.parse((await env.STORE.get("admins")) || "[]");
  const legacy = await env.STORE.get("admin_chat");
  if (legacy && !list.includes(legacy)) list.push(legacy);
  return list;
}
const isAdmin = async (env, chatId) => (await getAdmins(env)).includes(String(chatId));
async function addAdmin(env, chatId) {
  const list = await getAdmins(env);
  if (!list.includes(String(chatId))) list.push(String(chatId));
  await env.STORE.put("admins", JSON.stringify(list));
  await setAdminCommands(env, chatId);
}
// Меню команд в чате админа: при вводе «/» видны /stats, /invite, /admin
// /testpay — только в песочнице (APIPAY_MODE=sandbox); в бою не показываем
const adminCommands = (env) => [
  { command: "stats", description: "📊 Статистика" },
  { command: "invite", description: "👤 Добавить админа" },
  { command: "admin", description: "⚙️ Статус бота" },
  ...(payMode(env) === "sandbox" ? [{ command: "testpay", description: "🧪 Тестовая оплата (песочница)" }] : []),
  { command: "start", description: isRel(env) ? "📄 Гайд и урок" : "📚 Все материалы" },
];
const setAdminCommands = (env, chatId) =>
  api(env, "setMyCommands", { commands: adminCommands(env), scope: { type: "chat", chat_id: Number(chatId) } });

// ---------- статистика ----------
const day = (offset = 0) => new Date(Date.now() + 5 * 3600e3 - offset * 864e5).toISOString().slice(0, 10); // время Астаны
async function bump(env, key) {
  for (const k of [`stat:${key}`, `stat:${key}:${day()}`]) {
    const n = Number((await env.STORE.get(k)) || 0) + 1;
    await env.STORE.put(k, String(n), k.includes(":20") ? { expirationTtl: 60 * 60 * 24 * 120 } : undefined);
  }
}
// Событие от пользователя: админов не считаем; u:<имя> — уникальные люди (каждый один раз)
async function track(env, name, userId) {
  if (await isAdmin(env, userId)) return;
  await bump(env, name);
  const seen = `seen:${name}:${userId}`;
  if (await env.STORE.get(seen)) return;
  await env.STORE.put(seen, "1", { expirationTtl: 60 * 60 * 24 * 365 });
  await bump(env, `u:${name}`);
}
// Воронка оплаты урока по данным ApiPay: только ссылки бота (external_order_id = tg…), без админов
async function apipayFunnel(env) {
  if (!env.APIPAY_API_KEY) return null;
  const admins = new Set(await getAdmins(env));
  const ours = new Map(); // static_qr_id -> {scanned}
  for (let page = 1; page <= 5; page++) {
    const { status, data } = await apipay(env, `/static-qr?per_page=100&page=${page}`);
    if (status !== 200) { console.log("apipay stats static-qr", status, JSON.stringify(data)); return null; }
    for (const q of data.data || []) {
      if (!String(q.external_order_id || "").startsWith("tg")) continue;
      if (/-rel$/.test(q.external_order_id) !== isRel(env)) continue; // ссылки бота «Отношения» — отдельно
      const chat = String(q.external_order_id).slice(2).split("-")[0];
      if (admins.has(chat)) continue;
      ours.set(q.id, { opened: q.scan_count > 0 });
    }
    if (page >= (data.last_page || 1)) break;
  }
  const dayOf = (iso) => new Date(new Date(iso).getTime() + 5 * 3600e3).toISOString().slice(0, 10);
  const sets = { tap: [new Set(), new Set(), new Set()], kaspi: [new Set(), new Set(), new Set()], paid: [new Set(), new Set(), new Set()] };
  const add = (k, d, id) => { if (d === day()) sets[k][0].add(id); if (d === day(1)) sets[k][1].add(id); sets[k][2].add(id); };
  for (let page = 1; page <= 10; page++) {
    const { status, data } = await apipay(env, `/invoices?origin=apipay&per_page=100&page=${page}`);
    if (status !== 200) { console.log("apipay stats invoices", status, JSON.stringify(data)); return null; }
    for (const inv of data.data || []) {
      if (!ours.has(inv.static_qr_id)) continue;
      const id = inv.static_qr_id;
      add("tap", dayOf(inv.created_at), id);
      if (inv.qr_scanned_at) add("kaspi", dayOf(inv.qr_scanned_at), id);
      if (["paid", "partially_refunded"].includes(inv.status)) add("paid", dayOf(inv.paid_at || inv.updated_at || inv.created_at), id);
    }
    if (page >= (data.last_page || 1)) break;
  }
  const opened = [...ours.values()].filter((v) => v.opened).length;
  return { opened, tap: sets.tap.map((x) => x.size), kaspi: sets.kaspi.map((x) => x.size), paid: sets.paid.map((x) => x.size) };
}

async function statsText(env) {
  const num = async (k) => Number((await env.STORE.get(`stat:${k}`)) || 0);
  const pad = (v, n) => String(v).padStart(n);
  const row = async (label, k) =>
    label.padEnd(13) + pad(await num(`u:${k}:${day()}`), 4) + pad(await num(`u:${k}:${day(1)}`), 5) + pad(await num(`u:${k}`), 6);
  const NAMES = { dengi: "ДЕНЬГИ", otnosheniya: "ОТНОШЕНИЯ", deti: "ДЕТИ", prednaznachenie: "ПРЕДНАЗНАЧЕНИЕ" };
  const lines = ["".padEnd(13) + pad("Сег", 4) + pad("Вчр", 5) + pad("Всего", 6)];
  for (const k of isRel(env) ? ["otnosheniya"] : FREE) {
    lines.push("", NAMES[k],
      await row(" Открыли", `start:${k}`),
      await row(" Получили PDF", `got:${k}`),
      await row("  через меню", `gotm:${k}`));
  }
  lines.push("", LESSON_FREE ? "УРОК (бесплатно)" : `УРОК ${PRICE}`,
    await row(" Открыли", "start:urok"),
    await row(" «Хочу урок»", "up:urok"),
    await row(" Ссылка Kaspi", "link:urok"));
  let funnel = null;
  if (!LESSON_FREE) try { funnel = await apipayFunnel(env); } catch (e) { console.log("apipay stats error", e?.message || e); }
  const vals = (label, [a, b, c]) => label.padEnd(13) + pad(a, 4) + pad(b, 5) + pad(c, 6);
  if (funnel) {
    lines.push(
      vals(" Открыли опл.", ["–", "–", funnel.opened]),
      vals(" «Оплатить»", funnel.tap),
      vals(" Экран Kaspi", funnel.kaspi),
      vals(" Оплатили", funnel.paid));
  } else if (env.APIPAY_API_KEY && !LESSON_FREE) {
    lines.push(" ApiPay: нет данных");
  }
  lines.push(
    await row(" Заявки руч.", "req:urok"),
    await row(" Выдано", "got:urok"));
  return `📊 <b>Статистика бота${isRel(env) ? " «Отношения»" : ""}</b> — люди, без админов\n<pre>${lines.join("\n")}</pre>\n` +
    `Сутки — с 00:00 по Астане. Каждый человек считается один раз.\n` +
    `Открыли — Start по ссылке темы. Получили PDF — любым путём; через меню — кнопкой в боте, а не по ссылке. «Хочу урок» — нажали кнопку после гайда.\n` +
    `Урок, по данным ApiPay: «Открыли опл.» — открыли страницу оплаты (только всего); «Оплатить» — нажали кнопку оплаты; «Экран Kaspi» — дошли до оплаты в Kaspi; «Оплатили» — деньги пришли. «Заявки руч.» — старый путь через номер телефона.`;
}

// ---------- подписка ----------
async function isSubscribed(env, userId) {
  const channel = await env.STORE.get("channel_id");
  if (!channel) return true; // бот ещё не админ канала — не блокируем выдачу
  const r = await api(env, "getChatMember", { chat_id: channel, user_id: userId });
  return r.ok && ["creator", "administrator", "member", "restricted"].includes(r.result?.status);
}

function subscribeAsk(env, key, via = "link") {
  const t = TOPICS[key];
  return {
    text: `Чтобы получить ${t.gift}, подпишись на канал Яны 👇\n\nПосле подписки вернись сюда и нажми «Я подписалась».`,
    extra: {
      reply_markup: { inline_keyboard: [
        [{ text: "📢 Подписаться на канал", url: CHANNEL_LINKS[key] || CHANNEL_LINKS.menu }],
        [{ text: "✅ Я подписалась", callback_data: `chk:${key}:${via === "menu" ? "m" : "l"}` }],
        ...backRows(env),
      ] },
    },
  };
}

// ---------- выдача ----------
async function sendPdf(env, chatId, key, via = "link", from = null) {
  const t = TOPICS[key];
  const pdf = await fetch(`${MATERIALS}/${isRel(env) ? REL_FILE : t.file}`);
  if (!pdf.ok) return say(env, chatId, "Не получилось отправить файл, попробуй ещё раз через минуту.", { reply_markup: backKb(env) });
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", t.text);
  if (backKb(env)) form.append("reply_markup", JSON.stringify(backKb(env)));
  form.append("document", new File([await pdf.arrayBuffer()], t.filename, { type: "application/pdf" }));
  await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
  await track(env, `got:${key}`, chatId);
  if (via === "menu") await track(env, `gotm:${key}`, chatId);
  await upsell(env, chatId, from);
}

// Админам приходит всегда (для проверки), остальным — не чаще раза в 3 дня
async function upsell(env, chatId, from = null) {
  const mark = `upsold:${chatId}`;
  const admin = await isAdmin(env, chatId);
  if (!admin && (await env.STORE.get(mark))) return;
  await api(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  await new Promise((res) => setTimeout(res, 2000)); // пауза, чтобы сообщение не слипалось с PDF
  // Кнопка сразу ведёт в Kaspi (без промежуточного сообщения). Если уже оплачено или ApiPay не дал ссылку — старый путь через callback
  const url = !LESSON_FREE && !(await paidRecord(env, chatId)) && env.APIPAY_API_KEY ? await paymentLink(env, chatId, from || { id: chatId }) : null;
  const label = LESSON_FREE ? "🎥 Получить урок бесплатно" : `🎥 Хочу урок — ${PRICE}`;
  const btn = url ? { text: label, url } : { text: label, callback_data: "up" };
  const r = await say(env, chatId, isRel(env) ? UPSELL_TEXT_REL : UPSELL_TEXT, {
    reply_markup: { inline_keyboard: [[btn], ...backRows(env)] },
  });
  if (!r.ok) return console.log("upsell failed", chatId, JSON.stringify(r));
  if (!admin) await env.STORE.put(mark, "1", { expirationTtl: 60 * 60 * 24 * 3 });
}

async function sendTopic(env, chatId, userId, key, via = "link", from = null) {
  if (isRel(env) && key !== "urok" && key !== "otnosheniya") { // бот «Отношения»: только эта тема и урок
    return say(env, chatId, REL_HOME_TEXT, { reply_markup: relHome() });
  }
  if (!TOPICS[key]) return say(env, chatId, "Привет! Выбери тему — пришлю материал 👇", { reply_markup: menu() });
  if (key === "urok") return offerLesson(env, chatId, { id: userId, ...from });
  if (await isSubscribed(env, userId)) return sendPdf(env, chatId, key, via, from);
  const ask = subscribeAsk(env, key, via);
  return say(env, chatId, ask.text, ask.extra);
}

async function giveLesson(env, buyerId, { count = true } = {}) {
  const video = await env.STORE.get("video");
  if (!video) return false;
  await api(env, "sendVideo", {
    chat_id: buyerId,
    video,
    caption: LESSON_FREE ? "Вот твой видеоурок. Приятного просмотра!" : "Оплата прошла — вот твой видеоурок. Приятного просмотра!",
    protect_content: true,
    supports_streaming: true,
    reply_markup: backKb(env),
  });
  if (count) await track(env, "got:urok", buyerId);
  return true;
}

// ---------- сообщения админов ----------
async function handleAdminMessage(env, msg) {
  const chatId = msg.chat.id;
  if (msg.text === "/invite" && isRel(env)) return say(env, chatId, "Админы общие с @YanaChigarkovaBot — добавляй коллег там через /invite. Новому админу достаточно открыть этот бот и нажать Start.");
  if (msg.text === "/invite") {
    const code = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await env.STORE.put(`invite:${code}`, "1", { expirationTtl: 60 * 60 * 24 });
    await say(env, chatId, "Перешли коллеге сообщение ниже. Код одноразовый и действует 24 часа.");
    return say(env, chatId, `Открой @YanaChigarkovaBot и отправь:\n/admin ${code}`);
  }
  if (msg.text === "/stats") return say(env, chatId, await statsText(env), { parse_mode: "HTML" });
  // Песочница ApiPay: имитировать оплату своей ссылки (только при APIPAY_MODE = "sandbox")
  if (msg.text === "/testpay") {
    if (env.APIPAY_MODE !== "sandbox") return say(env, chatId, "Тестовая оплата работает только в песочнице (APIPAY_MODE = sandbox).");
    if (!env.APIPAY_API_KEY) return say(env, chatId, "Не задан APIPAY_API_KEY.");
    await env.STORE.delete(`paid:${chatId}`);
    const url = await paymentLink(env, chatId, msg.from);
    const link = await env.STORE.get(`paylink:${chatId}`, "json");
    if (!url || !link?.qr) return say(env, chatId, "❌ ApiPay не выдал ссылку — смотри логи воркера.");
    await say(env, chatId, "🧪 Ссылка создана, имитирую оплату…", {
      reply_markup: { inline_keyboard: [[{ text: `💳 Оплатить ${PRICE} в Kaspi`, url }]] },
    });
    const r = await apipay(env, `/static-qr/${link.qr}/simulate`, { event: "paid" });
    return say(env, chatId, r.status < 300
      ? "✅ ApiPay принял тестовую оплату. Через пару секунд должен прийти урок и уведомление админам."
      : `❌ ApiPay ответил ${r.status}: ${JSON.stringify(r.data).slice(0, 300)}`);
  }

  const video = msg.video || (msg.document?.mime_type?.startsWith("video/") ? msg.document : null);
  if (video) {
    await env.STORE.put("video", video.file_id);
    return say(env, chatId, LESSON_FREE ? "✅ Видеоурок сохранён. Бот выдаёт его бесплатно после подписки на канал." : "✅ Видеоурок сохранён. Бот будет выдавать его сразу после оплаты.");
  }
  const hasVideo = await env.STORE.get("video");
  const channel = await env.STORE.get("channel_id");
  return say(env, chatId,
    `Ты админ бота${isRel(env) ? " «Отношения»" : ""}. Заявки на видеоурок приходят сюда.\n` +
    `Видеоурок: ${hasVideo ? "загружен ✅" : "не загружен — пришли видео в этот чат"}\n` +
    `Проверка подписки: ${channel ? "включена ✅" : "выключена — добавь бота админом в канал"}\n\n` +
    `/stats — статистика\n/invite — добавить коллегу`);
}

async function handlePhone(env, msg, phone) {
  const admins = await getAdmins(env);
  const who = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ") + (msg.from.username ? ` (@${msg.from.username})` : "");
  const sent = [];
  for (const admin of admins) {
    const r = await say(env, admin, `🔔 ВЫСТАВИТЬ СЧЁТ — ${PRICE}\n\n🎥 Видеоурок\n${who}\nKaspi: ${phone}\n\nПосле оплаты нажми «Оплачено».`, {
      reply_markup: { inline_keyboard: [[
        { text: "✅ Оплачено — выдать урок", callback_data: `give:${msg.chat.id}` },
        { text: "❌ Отклонить", callback_data: `deny:${msg.chat.id}` },
      ]] },
    });
    if (r.ok) sent.push([admin, r.result.message_id]);
  }
  await env.STORE.put(`req:${msg.chat.id}`, JSON.stringify(sent), { expirationTtl: 60 * 60 * 24 * 30 });
  await track(env, "req:urok", msg.chat.id);
  return say(env, msg.chat.id, `Номер получен 🙌 Мы выставим счёт в Kaspi на ${PRICE}. После оплаты урок придёт сюда.`, {
    reply_markup: { remove_keyboard: true },
  }).then(() => isRel(env) ? null : say(env, msg.chat.id, "Пока ждёшь — можешь забрать бесплатные материалы 👇", { reply_markup: menu() }));
}

// Обновить заявку у всех админов
async function markRequest(env, buyerId, cbMessage, status, by) {
  const targets = JSON.parse((await env.STORE.get(`req:${buyerId}`)) || "[]");
  if (!targets.some(([c, m]) => String(c) === String(cbMessage.chat.id) && m === cbMessage.message_id)) {
    targets.push([String(cbMessage.chat.id), cbMessage.message_id]);
  }
  for (const [chat, mid] of targets) {
    await api(env, "editMessageText", { chat_id: chat, message_id: mid, text: `${cbMessage.text}\n\n${status} (${by})` });
  }
}

async function handleCallback(env, cb) {
  await api(env, "answerCallbackQuery", { callback_query_id: cb.id });
  const [kind, value, src] = cb.data.split(":");
  const chatId = cb.message.chat.id;

  if (kind === "menu") return sendTopic(env, chatId, cb.from.id, null);
  if (kind === "t") return sendTopic(env, chatId, cb.from.id, value, "menu", cb.from);
  if (kind === "up") {
    await track(env, "up:urok", cb.from.id);
    return sendTopic(env, chatId, cb.from.id, "urok", "link", cb.from);
  }
  if (kind === "chk") {
    const via = src === "m" ? "menu" : "link";
    if (value === "urok") return freeLesson(env, chatId, cb.from.id);
    if (await isSubscribed(env, cb.from.id)) return sendPdf(env, chatId, value, via, cb.from);
    { const ask = subscribeAsk(env, value, via); return say(env, chatId, `Пока не вижу подписки 🙈\n\n${ask.text}`, ask.extra); }
  }

  if (!(await isAdmin(env, chatId))) return;
  const by = cb.from.first_name || "админ";
  if (kind === "give") {
    const ok = await giveLesson(env, value);
    if (ok) return markRequest(env, value, cb.message, "✅ Урок выдан", by);
    return say(env, chatId, "⚠️ Видео не загружено — пришли его боту и нажми «Оплачено» ещё раз.");
  }
  if (kind === "deny") {
    await say(env, value, `Оплата пока не прошла. Если это ошибка — напиши @${CONTACT}.`, { reply_markup: backKb(env) });
    return markRequest(env, value, cb.message, "❌ Отклонено", by);
  }
}

// RPC-вход для воркера эфира (yana-efir, service binding MAIN, entrypoint Sender):
// рассылка пушей эфира подписчикам основного бота и бота «Отношения» их же токенами. Снаружи недоступен.
export class Sender extends WorkerEntrypoint {
  async send(bot, method, body) {
    const token = bot === REL ? this.env.BOT_TOKEN_REL : this.env.BOT_TOKEN;
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    try { return await res.json(); } catch { return { ok: false }; }
  }
}

export default {
  async fetch(request, baseEnv) {
    const url = new URL(request.url);
    const relPath = url.pathname === "/rel" || url.pathname === "/setup/rel";
    const env = relPath ? botEnv(baseEnv, REL) : baseEnv;
    if (relPath && !env.BOT_TOKEN) return new Response("BOT_TOKEN_REL не задан", { status: 404 });

    if (request.method === "GET" && url.pathname.startsWith("/setup")) {
      const r = await api(env, "setWebhook", {
        url: `${url.origin}/${relPath ? REL : ""}`,
        secret_token: await webhookSecret(env),
        allowed_updates: ["message", "callback_query", "my_chat_member"],
      });
      await api(env, "setMyCommands", { commands: [{ command: "start", description: isRel(env) ? "📄 Гайд и урок" : "📚 Все материалы" }] });
      for (const a of await getAdmins(env)) await setAdminCommands(env, a);
      if (isRel(env)) r.profile = await relProfile(env);
      return new Response(JSON.stringify(r), { headers: { "content-type": "application/json" } });
    }
    if (request.method !== "POST") return new Response("ok");
    if (url.pathname === "/apipay") return handleApipay(request, baseEnv);
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await webhookSecret(env))) {
      return new Response("forbidden", { status: 403 });
    }

    const update = await request.json();

    // Бота добавили админом в канал — запоминаем канал
    const mcm = update.my_chat_member;
    if (mcm && mcm.chat.type === "channel") {
      if (["administrator", "creator"].includes(mcm.new_chat_member.status)) {
        await env.STORE.put("channel_id", String(mcm.chat.id));
        for (const a of await getAdmins(env)) await say(env, a, `✅ Бот подключён к каналу «${mcm.chat.title}». Проверка подписки включена.`);
      } else if (String(mcm.chat.id) === (await env.STORE.get("channel_id"))) {
        await env.STORE.delete("channel_id");
        for (const a of await getAdmins(env)) await say(env, a, "⚠️ Бот больше не админ канала — проверка подписки выключена.");
      }
      return new Response("ok");
    }

    if (update.callback_query) {
      await handleCallback(env, update.callback_query);
      return new Response("ok");
    }

    const msg = update.message;
    if (!msg || msg.chat.type !== "private") return new Response("ok");

    if (msg.text?.startsWith("/admin")) {
      const code = msg.text.split(/\s+/)[1];
      const admins = await getAdmins(env);
      if (admins.includes(String(msg.chat.id))) {
        await handleAdminMessage(env, msg);
      } else if (!admins.length || (code && (await env.STORE.get(`invite:${code}`)))) {
        if (code) await env.STORE.delete(`invite:${code}`);
        await addAdmin(env, msg.chat.id);
        for (const a of admins) await say(env, a, `👤 Новый админ: ${msg.from.first_name || ""} ${msg.from.username ? "@" + msg.from.username : ""}`);
        await handleAdminMessage(env, msg);
      } else {
        await sendTopic(env, msg.chat.id, msg.from.id, null);
      }
      return new Response("ok");
    }

    if (msg.text?.startsWith("/start")) {
      const key = msg.text.split(" ")[1];
      if (TOPICS[key]) await track(env, `start:${key}`, msg.from.id);
      await sendTopic(env, msg.chat.id, msg.from.id, key, "link", msg.from);
      return new Response("ok");
    }

    if (await isAdmin(env, msg.chat.id)) {
      await handleAdminMessage(env, msg);
      return new Response("ok");
    }

    if (msg.text === BACK_TEXT) {
      await say(env, msg.chat.id, "Ок 👌", { reply_markup: { remove_keyboard: true } });
      await sendTopic(env, msg.chat.id, msg.from.id, null);
      return new Response("ok");
    }

    const phone = msg.contact?.phone_number || (msg.text && /^\+?[\d\s()-]{10,}$/.test(msg.text.trim()) ? msg.text.trim() : null);
    if (phone) {
      await handlePhone(env, msg, phone);
      return new Response("ok");
    }

    await sendTopic(env, msg.chat.id, msg.from.id, null);
    return new Response("ok");
  },
};
