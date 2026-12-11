const API = (token, method) => `https://api.telegram.org/bot${token}/${method}`;
const now = () => Math.floor(Date.now() / 1000);
const esc = (s = "") => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const uid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();

async function tg(env, method, body = {}) {
  const res = await fetch(API(env.BOT_TOKEN, method), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description || `Telegram API ${method} failed`);
  return data.result;
}

async function send(env, chat_id, text, reply_markup) {
  return tg(env, "sendMessage", {
    chat_id, text, parse_mode: "HTML", disable_web_page_preview: true,
    ...(reply_markup ? { reply_markup } : {})
  });
}

const mainMenu = {
  inline_keyboard: [
    [{ text: "🎁 Создать розыгрыш", callback_data: "new" }],
    [{ text: "📋 Мои розыгрыши", callback_data: "mine" }, { text: "❔ Помощь", callback_data: "help" }]
  ]
};

async function answerCallback(env, id, text, alert = false) {
  try { await tg(env, "answerCallbackQuery", { callback_query_id: id, text, show_alert: alert }); } catch {}
}

async function editMarkup(env, chat_id, message_id, reply_markup) {
  try { await tg(env, "editMessageReplyMarkup", { chat_id, message_id, reply_markup }); } catch {}
}

async function wizardGet(env, userId) {
  return env.DB.prepare("SELECT step, payload FROM wizard_state WHERE user_id = ?").bind(userId).first();
}
async function wizardSet(env, userId, step, payload) {
  await env.DB.prepare(
    "INSERT INTO wizard_state(user_id,step,payload,updated_at) VALUES(?,?,?,?) " +
    "ON CONFLICT(user_id) DO UPDATE SET step=excluded.step,payload=excluded.payload,updated_at=excluded.updated_at"
  ).bind(userId, step, JSON.stringify(payload), now()).run();
}
async function wizardDelete(env, userId) {
  await env.DB.prepare("DELETE FROM wizard_state WHERE user_id=?").bind(userId).run();
}

async function startWizard(env, user) {
  await wizardSet(env, user.id, "prize", {});
  await send(env, user.id, "🎁 <b>Создание розыгрыша</b>\n\nШаг 1/5. Напиши название приза.\nНапример: Подарочная карта на 50 €");
}

async function handleText(env, msg) {
  const chatId = msg.chat.id;
  const user = msg.from;
  const text = (msg.text || "").trim();
  if (!text) return;

  if (text.startsWith("/start")) {
    await send(env, chatId,
      "Привет! Это <b>Giveaways YJL</b> — бот для бесплатных розыгрышей в Telegram-каналах и группах.\n\n" +
      "Создавай розыгрыши, собирай участников и выбирай победителей случайным образом.",
      mainMenu);
    return;
  }
  if (text.startsWith("/help")) {
    await send(env, chatId, helpText(), mainMenu);
    return;
  }
  if (text.startsWith("/mine")) {
    if (msg.chat.type !== "private") {
      await send(env, chatId, "Список розыгрышей доступен в личном чате с ботом.");
      return;
    }
    await listMine(env, user.id, chatId);
    return;
  }
  if (text.startsWith("/cancel")) {
    await wizardDelete(env, user.id);
    await send(env, chatId, "Создание розыгрыша отменено.", mainMenu);
    return;
  }
  if (text.startsWith("/new")) {
    if (msg.chat.type !== "private") {
      await send(env, chatId, "Создавать розыгрыши нужно в личном чате с ботом. Открой бота и отправь /new.");
      return;
    }
    await startWizard(env, user);
    return;
  }

  if (msg.chat.type !== "private") return;
  const state = await wizardGet(env, user.id);
  if (!state) return;
  const payload = JSON.parse(state.payload || "{}");

  if (state.step === "prize") {
    if (text.length < 2 || text.length > 120) return send(env, chatId, "Название должно содержать от 2 до 120 символов. Попробуй ещё раз.");
    payload.prize = text;
    await wizardSet(env, user.id, "description", payload);
    return send(env, chatId, "Шаг 2/5. Напиши описание или отправь <code>-</code>, если описание не нужно.");
  }
  if (state.step === "description") {
    payload.description = text === "-" ? "" : text.slice(0, 700);
    await wizardSet(env, user.id, "winners", payload);
    return send(env, chatId, "Шаг 3/5. Сколько победителей выбрать? Введи число от 1 до 100.");
  }
  if (state.step === "winners") {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 100) return send(env, chatId, "Введи целое число от 1 до 100.");
    payload.winner_count = n;
    await wizardSet(env, user.id, "duration", payload);
    return send(env, chatId, "Шаг 4/5. Через сколько часов завершить розыгрыш? Введи число от 1 до 720 (30 дней).");
  }
  if (state.step === "duration") {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 720) return send(env, chatId, "Введи целое число от 1 до 720 часов.");
    payload.duration_hours = n;
    await wizardSet(env, user.id, "target", payload);
    return send(env, chatId,
      "Шаг 5/5. Куда опубликовать розыгрыш?\n" +
      "Отправь @username публичного канала/группы или числовой chat_id.\n\n" +
      "Важно: добавь бота в канал администратором с правом публикации либо в группу.");
  }
  if (state.step === "target") {
    if (!/^(@[A-Za-z0-9_]{5,}|-100\d{5,}|\d{5,})$/.test(text)) {
      return send(env, chatId, "Не похоже на @username или числовой chat_id. Попробуй ещё раз.");
    }
    payload.target_chat = text;
    await wizardSet(env, user.id, "required", payload);
    return send(env, chatId,
      "Дополнительное условие: обязательная подписка на канал.\n" +
      "Отправь @username или chat_id канала, либо отправь <code>-</code>, чтобы пропустить.\n\n" +
      "Если укажешь канал, бот должен быть в нём администратором, чтобы проверять подписку.");
  }
  if (state.step === "required") {
    if (text !== "-" && !/^(@[A-Za-z0-9_]{5,}|-100\d{5,}|\d{5,})$/.test(text)) {
      return send(env, chatId, "Отправь @username, числовой chat_id или <code>-</code>.");
    }
    payload.required_channel = text === "-" ? null : text;
    await wizardDelete(env, user.id);
    await createGiveaway(env, user, payload, chatId);
  }
}

async function createGiveaway(env, user, p, privateChatId) {
  const id = uid();
  const end = now() + p.duration_hours * 3600;
  let target;
  try {
    target = await tg(env, "getChat", { chat_id: p.target_chat });
    const bot = await tg(env, "getMe", {});
    const member = await tg(env, "getChatMember", { chat_id: target.id, user_id: bot.id });
    if (target.type === "channel" && !["administrator", "creator"].includes(member.status)) {
      throw new Error("Для публикации в канале боту нужны права администратора.");
    }
    if (target.type !== "channel" && target.type !== "supergroup" && target.type !== "group") {
      throw new Error("Указанный чат не является каналом или группой.");
    }
    if (p.required_channel) {
      const req = await tg(env, "getChat", { chat_id: p.required_channel });
      const reqMember = await tg(env, "getChatMember", { chat_id: req.id, user_id: bot.id });
      if (!["administrator", "creator"].includes(reqMember.status)) {
        throw new Error("Для проверки подписки бот должен быть администратором обязательного канала.");
      }
      p.required_channel = String(req.id);
    }
    await env.DB.prepare(
      `INSERT INTO giveaways(id,creator_id,target_chat_id,target_chat_title,prize,description,winner_count,ends_at,required_channel,status,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,'active',?)`
    ).bind(id, user.id, String(target.id), target.title || target.username || String(target.id),
      p.prize, p.description || "", p.winner_count, end, p.required_channel, now()).run();

    const post = giveawayPost(id, p.prize, p.description, p.winner_count, end, 0, p.required_channel);
    const sent = await send(env, target.id, post, {
      inline_keyboard: [[{ text: "🎁 Участвовать", callback_data: `join:${id}` }]]
    });
    await env.DB.prepare("UPDATE giveaways SET message_id=? WHERE id=?").bind(sent.message_id, id).run();
    await send(env, privateChatId,
      `✅ <b>Розыгрыш опубликован!</b>\n\nID: <code>${id}</code>\nПлощадка: ${esc(target.title || target.username || target.id)}\nПобедителей: ${p.winner_count}\nЗавершение: ${new Date(end * 1000).toLocaleString("ru-RU", { timeZone: "UTC" })} UTC\n\nУправлять им можно в разделе «Мои розыгрыши».`,
      mainMenu);
  } catch (e) {
    await env.DB.prepare("DELETE FROM giveaways WHERE id=?").bind(id).run().catch(() => {});
    await send(env, privateChatId, `❌ Не удалось создать розыгрыш: ${esc(e.message)}\n\nПроверь chat_id, права бота и попробуй снова. Отправь /new для повторного создания.`, mainMenu);
  }
}

function giveawayPost(id, prize, description, winners, endsAt, count, required) {
  return `🎉 <b>РОЗЫГРЫШ — GIVEAWAYS YJL</b>\n\n` +
    `🎁 <b>Приз:</b> ${esc(prize)}\n` +
    (description ? `${esc(description)}\n\n` : "\n") +
    `🏆 Победителей: <b>${winners}</b>\n` +
    `👥 Участников: <b>${count}</b>\n` +
    `⏳ Завершение: <b>${new Date(endsAt * 1000).toISOString().replace("T", " ").slice(0, 16)} UTC</b>\n` +
    (required ? `📢 Для участия нужна подписка на обязательный канал.\n` : "") +
    `\nНажми кнопку ниже, чтобы бесплатно принять участие.\n` +
    `<i>ID розыгрыша: ${id}</i>`;
}

function helpText() {
  return "📚 <b>Помощь — Giveaways YJL</b>\n\n" +
    "/new — создать розыгрыш (в личном чате)\n" +
    "/mine — мои розыгрыши\n" +
    "/cancel — отменить текущую настройку\n" +
    "/help — помощь\n\n" +
    "Организатор должен добавить бота в канал/группу. Для канала нужны права администратора на публикацию. " +
    "Для проверки подписки на дополнительный канал боту также нужны права администратора.\n\n" +
    "Участие бесплатное. Один аккаунт может участвовать в конкретном розыгрыше только один раз.";
}

async function callback(env, q) {
  const data = q.data || "";
  const user = q.from;
  const msg = q.message;
  if (data === "new") {
    if (msg?.chat?.type !== "private") {
      await answerCallback(env, q.id, "Создание доступно в личном чате с ботом.");
      return;
    }
    await answerCallback(env, q.id);
    return startWizard(env, user);
  }
  if (data === "help") {
    await answerCallback(env, q.id);
    return send(env, msg.chat.id, helpText(), mainMenu);
  }
  if (data === "mine") {
    await answerCallback(env, q.id);
    return listMine(env, user.id, msg.chat.id);
  }
  if (data.startsWith("join:")) {
    const id = data.slice(5);
    const g = await env.DB.prepare("SELECT * FROM giveaways WHERE id=?").bind(id).first();
    if (!g || g.status !== "active" || g.ends_at <= now()) {
      await answerCallback(env, q.id, "Этот розыгрыш уже завершён.", true);
      return;
    }
    if (g.required_channel) {
      try {
        const m = await tg(env, "getChatMember", { chat_id: g.required_channel, user_id: user.id });
        if (["left", "kicked"].includes(m.status) || (m.status === "restricted" && m.is_member === false)) {
          await answerCallback(env, q.id, "Сначала подпишись на обязательный канал.", true);
          return;
        }
      } catch {
        await answerCallback(env, q.id, "Не удалось проверить подписку. Попробуй позже.", true);
        return;
      }
    }
    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO entries(giveaway_id,user_id,username,first_name,joined_at) VALUES(?,?,?,?,?)"
    ).bind(id, user.id, user.username || null, user.first_name || "", now()).run();
    if (ins.meta.changes === 0) {
      await answerCallback(env, q.id, "Ты уже участвуешь!");
    } else {
      await answerCallback(env, q.id, "Ты успешно зарегистрирован! 🎉");
      await refreshPost(env, g);
    }
    return;
  }
  if (data.startsWith("finish:") || data.startsWith("reroll:") || data.startsWith("cancel:")) {
    const [action, id] = data.split(":");
    const g = await env.DB.prepare("SELECT * FROM giveaways WHERE id=?").bind(id).first();
    if (!g || Number(g.creator_id) !== Number(user.id)) {
      await answerCallback(env, q.id, "Управлять может только создатель.", true);
      return;
    }
    if (action === "cancel") {
      if (g.status !== "active") return answerCallback(env, q.id, "Розыгрыш уже не активен.", true);
      await env.DB.prepare("UPDATE giveaways SET status='cancelled',finished_at=? WHERE id=?").bind(now(), id).run();
      await answerCallback(env, q.id, "Розыгрыш отменён.");
      await editMarkup(env, g.target_chat_id, g.message_id, { inline_keyboard: [] });
      await send(env, g.target_chat_id, `🚫 Розыгрыш «${esc(g.prize)}» отменён организатором.`);
      return;
    }
    if (action === "finish") {
      if (g.status !== "active") return answerCallback(env, q.id, "Розыгрыш уже завершён.", true);
      await answerCallback(env, q.id, "Завершаю розыгрыш…");
      await finalize(env, g, false);
      return;
    }
    if (action === "reroll") {
      if (g.status !== "finished") return answerCallback(env, q.id, "Сначала заверши розыгрыш.", true);
      await answerCallback(env, q.id, "Провожу повторный выбор…");
      await reroll(env, g);
      return;
    }
  }
}

async function refreshPost(env, g) {
  if (!g.message_id) return;
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM entries WHERE giveaway_id=?").bind(g.id).first();
  const text = giveawayPost(g.id, g.prize, g.description, g.winner_count, g.ends_at, count.n, g.required_channel);
  try {
    await tg(env, "editMessageText", {
      chat_id: g.target_chat_id, message_id: g.message_id, text, parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "🎁 Участвовать", callback_data: `join:${g.id}` }]] },
      disable_web_page_preview: true
    });
  } catch {}
}

function randomIndex(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % max;
}
function sampleWithoutReplacement(items, count) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, Math.min(count, a.length));
}

async function finalize(env, g, automatic = true) {
  const fresh = await env.DB.prepare("SELECT * FROM giveaways WHERE id=?").bind(g.id).first();
  if (!fresh || fresh.status !== "active") return;
  const entries = await env.DB.prepare(
    "SELECT user_id,username,first_name FROM entries WHERE giveaway_id=?"
  ).bind(g.id).all();
  const winners = sampleWithoutReplacement(entries.results || [], fresh.winner_count);
  const claim = await env.DB.prepare(
    "UPDATE giveaways SET status='finished',finished_at=? WHERE id=? AND status='active'"
  ).bind(now(), g.id).run();
  if (claim.meta.changes !== 1) return;
  if (winners.length) {
    await env.DB.batch(winners.map(w => env.DB.prepare(
      "INSERT INTO draws(giveaway_id,round_number,user_id,username,first_name,drawn_at) VALUES(?,1,?,?,?,?)"
    ).bind(g.id, w.user_id, w.username, w.first_name, now())));
  }
  await editMarkup(env, fresh.target_chat_id, fresh.message_id, { inline_keyboard: [] });
  const text = winners.length
    ? `🏆 <b>ИТОГИ РОЗЫГРЫША</b>\n\n🎁 Приз: ${esc(fresh.prize)}\n\n` +
      winners.map((w, i) => `${i + 1}. ${w.username ? "@" + esc(w.username) : esc(w.first_name || "Участник")} — <code>${w.user_id}</code>`).join("\n") +
      `\n\nВсего участников: ${entries.results.length}\n${automatic ? "Розыгрыш завершён автоматически." : "Розыгрыш завершён организатором."}`
    : `ℹ️ Розыгрыш «${esc(fresh.prize)}» завершён, но участников нет. Победитель не выбран.`;
  await send(env, fresh.target_chat_id, text);
  await send(env, fresh.creator_id,
    `✅ Розыгрыш <code>${fresh.id}</code> завершён.\nУчастников: ${entries.results.length}\nПобедителей выбрано: ${winners.length}`,
    { inline_keyboard: [[{ text: "🔄 Re-roll", callback_data: `reroll:${fresh.id}` }]] });
}

async function reroll(env, g) {
  const previous = await env.DB.prepare("SELECT user_id FROM draws WHERE giveaway_id=?").bind(g.id).all();
  const excluded = new Set((previous.results || []).map(x => Number(x.user_id)));
  const entries = await env.DB.prepare(
    "SELECT user_id,username,first_name FROM entries WHERE giveaway_id=?"
  ).bind(g.id).all();
  const eligible = (entries.results || []).filter(x => !excluded.has(Number(x.user_id)));
  const winners = sampleWithoutReplacement(eligible, g.winner_count);
  if (!winners.length) {
    await send(env, g.creator_id, `Больше нет новых участников для Re-roll розыгрыша ${g.id}.`);
    return;
  }
  const round = await env.DB.prepare("SELECT COALESCE(MAX(round_number),1)+1 AS n FROM draws WHERE giveaway_id=?").bind(g.id).first();
  await env.DB.batch(winners.map(w => env.DB.prepare(
    "INSERT INTO draws(giveaway_id,round_number,user_id,username,first_name,drawn_at) VALUES(?,?,?,?,?,?)"
  ).bind(g.id, round.n, w.user_id, w.username, w.first_name, now())));
  const text = `🔄 <b>RE-ROLL — НОВЫЕ ПОБЕДИТЕЛИ</b>\n\n🎁 Приз: ${esc(g.prize)}\n\n` +
    winners.map((w, i) => `${i + 1}. ${w.username ? "@" + esc(w.username) : esc(w.first_name || "Участник")} — <code>${w.user_id}</code>`).join("\n");
  await send(env, g.target_chat_id, text);
  await send(env, g.creator_id, `✅ Re-roll проведён. Новых победителей: ${winners.length}. Предыдущие победители исключены.`);
}

async function listMine(env, userId, chatId) {
  const rows = await env.DB.prepare(
    "SELECT id,prize,status,ends_at,winner_count FROM giveaways WHERE creator_id=? ORDER BY created_at DESC LIMIT 15"
  ).bind(userId).all();
  if (!rows.results.length) return send(env, chatId, "У тебя пока нет розыгрышей. Нажми «Создать розыгрыш».", mainMenu);
  for (const g of rows.results) {
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM entries WHERE giveaway_id=?").bind(g.id).first();
    const buttons = [];
    if (g.status === "active") {
      buttons.push([{ text: "🏁 Завершить сейчас", callback_data: `finish:${g.id}` }]);
      buttons.push([{ text: "🚫 Отменить", callback_data: `cancel:${g.id}` }]);
    }
    if (g.status === "finished") buttons.push([{ text: "🔄 Re-roll", callback_data: `reroll:${g.id}` }]);
    await send(env, chatId,
      `🎁 <b>${esc(g.prize)}</b>\nID: <code>${g.id}</code>\nСтатус: ${g.status}\nУчастников: ${count.n}\nПобедителей: ${g.winner_count}`,
      buttons.length ? { inline_keyboard: buttons } : undefined);
  }
}

async function processExpired(env) {
  const rows = await env.DB.prepare(
    "SELECT * FROM giveaways WHERE status='active' AND ends_at<=? ORDER BY ends_at LIMIT 50"
  ).bind(now()).all();
  for (const g of rows.results || []) {
    try { await finalize(env, g, true); }
    catch (e) { console.error("Finalize failed", g.id, e); }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ ok: true, service: "Giveaways YJL" });
    if (url.pathname !== "/telegram/webhook" || request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }
    if (env.WEBHOOK_SECRET) {
      const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
      if (supplied !== env.WEBHOOK_SECRET) return new Response("Unauthorized", { status: 401 });
    }
    let update;
    try { update = await request.json(); } catch { return new Response("Bad JSON", { status: 400 }); }
    try {
      if (update.message) await handleText(env, update.message);
      if (update.callback_query) await callback(env, update.callback_query);
      return new Response("OK");
    } catch (e) {
      console.error("Update error", e);
      return new Response("OK");
    }
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(processExpired(env));
  }
};
