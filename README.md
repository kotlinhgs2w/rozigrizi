# Giveaways YJL

Telegram-бот для бесплатных розыгрышей в каналах и группах на Cloudflare Workers + D1.

## Возможности

- Создание розыгрыша в личном чате с ботом.
- Публикация в канале, супергруппе или группе.
- Бесплатное участие через inline-кнопку.
- Защита от повторного участия (один Telegram user ID — одна запись).
- Необязательная проверка подписки на канал.
- От 1 до 100 победителей, случайный выбор без повторов.
- Автоматическое завершение каждую минуту.
- Ручное завершение, отмена и Re-roll.
- Re-roll исключает всех победителей из предыдущих раундов.
- Хранение данных в Cloudflare D1.

## Требования

- Аккаунт Cloudflare.
- Node.js 20+ и npm для локальной разработки.
- Telegram-бот, созданный через официальный @BotFather.
- Бот должен быть добавлен в целевой канал/группу. Для канала нужны права администратора и публикации.
- Для проверки подписки бот должен быть администратором обязательного канала.

## Cloudflare configuration

Открой wrangler.jsonc и замени PASTE_D1_DATABASE_ID_HERE на Database ID своей D1-базы. Не добавляй BOT_TOKEN или WEBHOOK_SECRET в этот файл.

## Установка и публикация

1. Установи зависимости: npm install
2. Авторизуй Wrangler: npx wrangler login
3. Примени миграцию к существующей D1: npm run db:migrate:remote
4. Добавь секреты:
   - npx wrangler secret put BOT_TOKEN
   - npx wrangler secret put WEBHOOK_SECRET
5. Опубликуй: npm run deploy

После публикации проверь https://<WORKER-URL>/health — должен вернуться JSON с ok: true.

## Telegram webhook

Установи webhook на адрес https://<WORKER-URL>/telegram/webhook. Передай тот же WEBHOOK_SECRET в параметре secret_token. Разрешённые обновления: message и callback_query.

Пример запроса:

curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://<WORKER-URL>/telegram/webhook",
    "secret_token": "<WEBHOOK_SECRET>",
    "allowed_updates": ["message", "callback_query"]
  }'

## Команды

- /start — главное меню.
- /new — создание розыгрыша (только личный чат).
- /mine — список своих розыгрышей.
- /cancel — отмена текущего мастера создания.
- /help — справка.

## Важные детали

- Cron настроен на каждую минуту; Cloudflare Cron Triggers используют UTC.
- Для обязательного канала бот должен быть администратором.
- Для публичных каналов/групп используй @username; для приватных чатов — числовой chat_id.
- Розыгрыши бесплатные, без покупки или оплаты для участия.
- Re-roll выбирает только тех участников, которые ещё не выигрывали в предыдущих раундах.

## Безопасность

- Токен хранится только в Cloudflare Worker Secrets.
- Webhook проверяет X-Telegram-Bot-Api-Secret-Token.
- Не добавляй токены и секреты в GitHub, исходный код или скриншоты.

First Cloudflare deployment trigger.
