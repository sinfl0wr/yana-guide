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
  urok: { title: `🎥 Видеоурок — ${PRICE}` },
};
const FREE = ["dengi", "otnosheniya", "deti", "prednaznachenie"];

const BACK = [{ text: "⬅️ Все темы", callback_data: "menu" }];
const BACK_TEXT = "⬅️ Назад к темам";
const backKb = () => ({ inline_keyboard: [BACK] });

const UROK_TEXT =
  `Видеоурок стоит ${PRICE}, оплата через Kaspi.\n\n` +
  `Нажми кнопку ниже или напиши номер телефона, привязанный к Kaspi, — мы выставим счёт. ` +
  `Как только оплата пройдёт, урок придёт в этот чат.`;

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
  `Стоимость — ${PRICE}, оплата через Kaspi. Урок придёт сюда, в чат.`;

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
const ADMIN_COMMANDS = [
  { command: "stats", description: "📊 Статистика" },
  { command: "invite", description: "👤 Добавить админа" },
  { command: "admin", description: "⚙️ Статус бота" },
  { command: "start", description: "📚 Все материалы" },
];
const setAdminCommands = (env, chatId) =>
  api(env, "setMyCommands", { commands: ADMIN_COMMANDS, scope: { type: "chat", chat_id: Number(chatId) } });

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
async function statsText(env) {
  const num = async (k) => Number((await env.STORE.get(`stat:${k}`)) || 0);
  const pad = (v, n) => String(v).padStart(n);
  const row = async (label, k) =>
    label.padEnd(13) + pad(await num(`u:${k}:${day()}`), 4) + pad(await num(`u:${k}:${day(1)}`), 5) + pad(await num(`u:${k}`), 6);
  const NAMES = { dengi: "ДЕНЬГИ", otnosheniya: "ОТНОШЕНИЯ", deti: "ДЕТИ", prednaznachenie: "ПРЕДНАЗНАЧЕНИЕ" };
  const lines = ["".padEnd(13) + pad("Сег", 4) + pad("Вчр", 5) + pad("Всего", 6)];
  for (const k of FREE) {
    lines.push("", NAMES[k],
      await row(" Открыли", `start:${k}`),
      await row(" Получили PDF", `got:${k}`),
      await row("  через меню", `gotm:${k}`));
  }
  lines.push("", `УРОК ${PRICE}`,
    await row(" Открыли", "start:urok"),
    await row(" «Хочу урок»", "up:urok"),
    await row(" Заявки", "req:urok"),
    await row(" Выдано", "got:urok"));
  return `📊 <b>Статистика бота</b> — люди, без админов\n<pre>${lines.join("\n")}</pre>\n` +
    `Сутки — с 00:00 по Астане. Каждый человек считается один раз.\n` +
    `Открыли — Start по ссылке темы. Получили PDF — любым путём; через меню — кнопкой в боте, а не по ссылке. «Хочу урок» — нажали кнопку после гайда.`;
}

// ---------- подписка ----------
async function isSubscribed(env, userId) {
  const channel = await env.STORE.get("channel_id");
  if (!channel) return true; // бот ещё не админ канала — не блокируем выдачу
  const r = await api(env, "getChatMember", { chat_id: channel, user_id: userId });
  return r.ok && ["creator", "administrator", "member", "restricted"].includes(r.result?.status);
}

function subscribeAsk(key, via = "link") {
  const t = TOPICS[key];
  return {
    text: `Чтобы получить ${t.gift}, подпишись на канал Яны 👇\n\nПосле подписки вернись сюда и нажми «Я подписалась».`,
    extra: {
      reply_markup: { inline_keyboard: [
        [{ text: "📢 Подписаться на канал", url: CHANNEL_LINKS[key] || CHANNEL_LINKS.menu }],
        [{ text: "✅ Я подписалась", callback_data: `chk:${key}:${via === "menu" ? "m" : "l"}` }],
        BACK,
      ] },
    },
  };
}

// ---------- выдача ----------
async function sendPdf(env, chatId, key, via = "link") {
  const t = TOPICS[key];
  const pdf = await fetch(`${MATERIALS}/${t.file}`);
  if (!pdf.ok) return say(env, chatId, "Не получилось отправить файл, попробуй ещё раз через минуту.", { reply_markup: backKb() });
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", t.text);
  form.append("reply_markup", JSON.stringify(backKb()));
  form.append("document", new File([await pdf.arrayBuffer()], t.filename, { type: "application/pdf" }));
  await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
  await track(env, `got:${key}`, chatId);
  if (via === "menu") await track(env, `gotm:${key}`, chatId);
  await upsell(env, chatId);
}

// Админам приходит всегда (для проверки), остальным — не чаще раза в 3 дня
async function upsell(env, chatId) {
  const mark = `upsold:${chatId}`;
  const admin = await isAdmin(env, chatId);
  if (!admin && (await env.STORE.get(mark))) return;
  await api(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  await new Promise((res) => setTimeout(res, 2000)); // пауза, чтобы сообщение не слипалось с PDF
  const r = await say(env, chatId, UPSELL_TEXT, {
    reply_markup: { inline_keyboard: [[{ text: `🎥 Хочу урок — ${PRICE}`, callback_data: "up" }], BACK] },
  });
  if (!r.ok) return console.log("upsell failed", chatId, JSON.stringify(r));
  if (!admin) await env.STORE.put(mark, "1", { expirationTtl: 60 * 60 * 24 * 3 });
}

async function sendTopic(env, chatId, userId, key, via = "link") {
  if (!TOPICS[key]) return say(env, chatId, "Привет! Выбери тему — пришлю материал 👇", { reply_markup: menu() });
  if (key === "urok") return say(env, chatId, UROK_TEXT, { reply_markup: PHONE_KEYBOARD });
  if (await isSubscribed(env, userId)) return sendPdf(env, chatId, key, via);
  const ask = subscribeAsk(key, via);
  return say(env, chatId, ask.text, ask.extra);
}

async function giveLesson(env, buyerId) {
  const video = await env.STORE.get("video");
  if (!video) return false;
  await api(env, "sendVideo", {
    chat_id: buyerId,
    video,
    caption: "Оплата прошла — вот твой видеоурок. Приятного просмотра!",
    protect_content: true,
    supports_streaming: true,
    reply_markup: backKb(),
  });
  await track(env, "got:urok", buyerId);
  return true;
}

// ---------- сообщения админов ----------
async function handleAdminMessage(env, msg) {
  const chatId = msg.chat.id;
  if (msg.text === "/invite") {
    const code = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await env.STORE.put(`invite:${code}`, "1", { expirationTtl: 60 * 60 * 24 });
    await say(env, chatId, "Перешли коллеге сообщение ниже. Код одноразовый и действует 24 часа.");
    return say(env, chatId, `Открой @YanaChigarkovaBot и отправь:\n/admin ${code}`);
  }
  if (msg.text === "/stats") return say(env, chatId, await statsText(env), { parse_mode: "HTML" });

  const video = msg.video || (msg.document?.mime_type?.startsWith("video/") ? msg.document : null);
  if (video) {
    await env.STORE.put("video", video.file_id);
    return say(env, chatId, "✅ Видеоурок сохранён. Бот будет выдавать его после нажатия «Оплачено».");
  }
  const hasVideo = await env.STORE.get("video");
  const channel = await env.STORE.get("channel_id");
  return say(env, chatId,
    `Ты админ бота. Заявки на видеоурок приходят сюда.\n` +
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
  }).then(() => say(env, msg.chat.id, "Пока ждёшь — можешь забрать бесплатные материалы 👇", { reply_markup: menu() }));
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
  if (kind === "t") return sendTopic(env, chatId, cb.from.id, value, "menu");
  if (kind === "up") {
    await track(env, "up:urok", cb.from.id);
    return sendTopic(env, chatId, cb.from.id, "urok");
  }
  if (kind === "chk") {
    const via = src === "m" ? "menu" : "link";
    if (await isSubscribed(env, cb.from.id)) return sendPdf(env, chatId, value, via);
    { const ask = subscribeAsk(value, via); return say(env, chatId, `Пока не вижу подписки 🙈\n\n${ask.text}`, ask.extra); }
  }

  if (!(await isAdmin(env, chatId))) return;
  const by = cb.from.first_name || "админ";
  if (kind === "give") {
    const ok = await giveLesson(env, value);
    if (ok) return markRequest(env, value, cb.message, "✅ Урок выдан", by);
    return say(env, chatId, "⚠️ Видео не загружено — пришли его боту и нажми «Оплачено» ещё раз.");
  }
  if (kind === "deny") {
    await say(env, value, `Оплата пока не прошла. Если это ошибка — напиши @${CONTACT}.`, { reply_markup: backKb() });
    return markRequest(env, value, cb.message, "❌ Отклонено", by);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/setup") {
      const r = await api(env, "setWebhook", {
        url: `${url.origin}/`,
        secret_token: await webhookSecret(env),
        allowed_updates: ["message", "callback_query", "my_chat_member"],
      });
      await api(env, "setMyCommands", { commands: [{ command: "start", description: "📚 Все материалы" }] });
      for (const a of await getAdmins(env)) await setAdminCommands(env, a);
      return new Response(JSON.stringify(r), { headers: { "content-type": "application/json" } });
    }
    if (request.method !== "POST") return new Response("ok");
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
      await sendTopic(env, msg.chat.id, msg.from.id, key);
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
