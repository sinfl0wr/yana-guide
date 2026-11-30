// Бот выдачи материалов Яны Чигарьковой — Cloudflare Worker.
//
// Бесплатные темы: бот сразу присылает PDF.
// Видеоурок: человек присылает номер Kaspi → заявка уходит админу (Егору)
// с кнопками «Оплачено — выдать урок» / «Отклонить» → админ выставляет счёт в Kaspi,
// после оплаты жмёт кнопку → бот присылает видео с protect_content
// (нельзя скачать, сохранить или переслать).
//
// Нужно: секрет BOT_TOKEN и KV-хранилище с именем привязки STORE.
// После деплоя открыть https://<воркер>.workers.dev/setup — бот сам привяжет вебхук.
// Затем админ пишет боту /admin (срабатывает один раз) и присылает видеоурок.

const MATERIALS = "https://chigarkova.pages.dev/materials";
const CONTACT = "YanaChigarkovaa";
const PRICE = "2 000 ₸";

const TOPICS = {
  dengi: {
    title: "💰 Деньги",
    file: "dengi.pdf",
    filename: "Деньги — 8 практик.pdf",
    text: "Держи «8 практик: отношения с деньгами». Делай упражнения честно — не для меня, а для себя.",
  },
  otnosheniya: {
    title: "❤️ Отношения",
    file: "otnosheniya.pdf",
    filename: "Здоровые партнёрские отношения.pdf",
    text: "Держи гайд «Здоровые партнёрские отношения» — о балансе, в котором каждый отдаёт и каждый получает.",
  },
  deti: {
    title: "👶 Дети",
    file: "deti.pdf",
    filename: "Здоровая психика ребёнка.pdf",
    text: "Держи гайд «Формирование здоровой психики ребёнка» — карта этапов развития по Эриксону.",
  },
  prednaznachenie: {
    title: "🧭 Предназначение",
    file: "prednaznachenie.pdf",
    filename: "Предназначение и реализация.pdf",
    text: "Держи гайд «Предназначение и реализация».",
  },
  urok: { title: `🎥 Видеоурок — ${PRICE}` },
};

const UROK_TEXT =
  `Видеоурок стоит ${PRICE}, оплата через Kaspi.\n\n` +
  `Нажми кнопку ниже или напиши номер телефона, привязанный к Kaspi, — мы выставим счёт. ` +
  `Как только оплата пройдёт, урок придёт в этот чат.`;

const PHONE_KEYBOARD = {
  keyboard: [[{ text: "📱 Отправить мой номер", request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

const menu = () => ({
  inline_keyboard: Object.entries(TOPICS).map(([key, t]) => [{ text: t.title, callback_data: `t:${key}` }]),
});

const api = (env, method, body) =>
  fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const say = (env, chatId, text, extra = {}) => api(env, "sendMessage", { chat_id: chatId, text, ...extra });

// Секрет вебхука выводится из токена — отдельный секрет не нужен
async function webhookSecret(env) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`webhook:${env.BOT_TOKEN}`));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

const isAdmin = async (env, chatId) => String(chatId) === (await env.STORE.get("admin_chat"));

async function sendPdf(env, chatId, t) {
  const pdf = await fetch(`${MATERIALS}/${t.file}`);
  if (!pdf.ok) return say(env, chatId, "Не получилось отправить файл, попробуй ещё раз через минуту.");
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", t.text);
  form.append("document", new File([await pdf.arrayBuffer()], t.filename, { type: "application/pdf" }));
  return fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
}

async function sendTopic(env, chatId, key) {
  const t = TOPICS[key];
  if (!t) return say(env, chatId, "Привет! Выбери тему — пришлю материал 👇", { reply_markup: menu() });
  if (key === "urok") {
    await env.STORE.put(`awaiting:${chatId}`, "1", { expirationTtl: 60 * 60 * 24 * 7 });
    return say(env, chatId, UROK_TEXT, { reply_markup: PHONE_KEYBOARD });
  }
  return sendPdf(env, chatId, t);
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
  });
  return true;
}

async function handleAdminMessage(env, msg) {
  const video = msg.video || (msg.document?.mime_type?.startsWith("video/") ? msg.document : null);
  if (video) {
    await env.STORE.put("video", video.file_id);
    return say(env, msg.chat.id, "✅ Видеоурок сохранён. Бот будет выдавать его после нажатия «Оплачено».");
  }
  const has = await env.STORE.get("video");
  return say(env, msg.chat.id, `Ты админ бота. Заявки на видеоурок приходят сюда.\nВидеоурок: ${has ? "загружен ✅" : "не загружен — пришли видео в этот чат"}.`);
}

async function handlePhone(env, msg, phone) {
  const admin = await env.STORE.get("admin_chat");
  const done = { reply_markup: { remove_keyboard: true } };
  await env.STORE.delete(`awaiting:${msg.chat.id}`);
  const who = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ") + (msg.from.username ? ` (@${msg.from.username})` : "");
  if (admin) {
    await say(env, admin, `🎥 Заявка на видеоурок\n${who}\nKaspi: ${phone}\n\nВыстави счёт на ${PRICE}, после оплаты нажми «Оплачено».`, {
      reply_markup: { inline_keyboard: [[
        { text: "✅ Оплачено — выдать урок", callback_data: `give:${msg.chat.id}` },
        { text: "❌ Отклонить", callback_data: `deny:${msg.chat.id}` },
      ]] },
    });
  }
  return say(env, msg.chat.id, `Номер получен 🙌 Мы выставим счёт в Kaspi на ${PRICE}. После оплаты урок придёт сюда.`, done);
}

async function handleCallback(env, cb) {
  await api(env, "answerCallbackQuery", { callback_query_id: cb.id });
  const [kind, value] = cb.data.split(":");
  const chatId = cb.message.chat.id;

  if (kind === "t") return sendTopic(env, chatId, value);
  if (!(await isAdmin(env, chatId))) return;

  if (kind === "give") {
    const ok = await giveLesson(env, value);
    await api(env, "editMessageText", {
      chat_id: chatId, message_id: cb.message.message_id,
      text: ok ? `${cb.message.text}\n\n✅ Урок выдан` : `${cb.message.text}\n\n⚠️ Видео не загружено — пришли его боту и нажми ещё раз`,
      reply_markup: ok ? undefined : cb.message.reply_markup,
    });
  }
  if (kind === "deny") {
    await say(env, value, `Оплата пока не прошла. Если это ошибка — напиши @${CONTACT}.`);
    await api(env, "editMessageText", { chat_id: chatId, message_id: cb.message.message_id, text: `${cb.message.text}\n\n❌ Отклонено` });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Привязка вебхука: открыть /setup один раз после добавления токена
    if (request.method === "GET" && url.pathname === "/setup") {
      const res = await api(env, "setWebhook", {
        url: `${url.origin}/`,
        secret_token: await webhookSecret(env),
        allowed_updates: ["message", "callback_query"],
      });
      return new Response(await res.text(), { headers: { "content-type": "application/json" } });
    }
    if (request.method !== "POST") return new Response("ok");
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await webhookSecret(env))) {
      return new Response("forbidden", { status: 403 });
    }

    const update = await request.json();
    if (update.callback_query) {
      await handleCallback(env, update.callback_query);
      return new Response("ok");
    }

    const msg = update.message;
    if (!msg || msg.chat.type !== "private") return new Response("ok");

    // /admin — назначает админа один раз; потом команда не работает для других
    if (msg.text === "/admin") {
      const current = await env.STORE.get("admin_chat");
      if (!current) await env.STORE.put("admin_chat", String(msg.chat.id));
      if (!current || current === String(msg.chat.id)) await handleAdminMessage(env, msg);
      else await sendTopic(env, msg.chat.id, null);
      return new Response("ok");
    }

    if (msg.text?.startsWith("/start")) {
      await sendTopic(env, msg.chat.id, msg.text.split(" ")[1]);
      return new Response("ok");
    }

    if (await isAdmin(env, msg.chat.id)) {
      await handleAdminMessage(env, msg);
      return new Response("ok");
    }

    const phone = msg.contact?.phone_number || (msg.text && /^\+?[\d\s()-]{10,}$/.test(msg.text.trim()) ? msg.text.trim() : null);
    if (phone && (await env.STORE.get(`awaiting:${msg.chat.id}`))) {
      await handlePhone(env, msg, phone);
      return new Response("ok");
    }

    await sendTopic(env, msg.chat.id, null);
    return new Response("ok");
  },
};
