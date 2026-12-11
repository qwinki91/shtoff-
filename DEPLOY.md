# Бесплатный деплой бота «Петровский Штофъ» на Render (без карты)

Проект уже настроен под бесплатный тариф **Render (Free Web Service)** с **автоматическим Telegram Webhook**:
- Когда кто-то пишет боту, Telegram сам «будит» сервер Render.
- Ничего не нужно прописывать вручную для URL — бот автоматически подхватит `RENDER_EXTERNAL_URL`.

---

## Шаг 1. Получите токен бота в Telegram (1 минута)
1. Откройте [@BotFather](https://t.me/BotFather) в Telegram.
2. Отправьте `/newbot`.
3. Введите отображаемое имя (например: `Петровский Штофъ — Гид`) и username с окончанием `bot` (например: `petrovsky_shtof_guide_bot`).
4. Скопируйте выданный **HTTP API Token**.

---

## Шаг 2. Загрузите код в приватный репозиторий GitHub (2 минуты)
1. Зайдите на [github.com/new](https://github.com/new) и создайте **Private** репозиторий (например, `petrovsky-shtof-bot`).
2. Нажмите **uploading an existing file** и перетащите из папки проекта (`C:\Users\twotw\.gemini\antigravity\scratch\tinctures-bot`) всё, **кроме `node_modules` и `.env`**:
   - папки `src` и `data` (без `data/users.json`)
   - файлы `package.json`, `package-lock.json`, `render.yaml`, `Dockerfile`, `.dockerignore`, `.gitignore`, `.env.example`, `README.md`, `DEPLOY.md`
3. Нажмите **Commit changes**.

---

## Шаг 3. Разверните на Render (бесплатно, 2 минуты)
1. Зайдите на [dashboard.render.com](https://dashboard.render.com) и войдите через GitHub.
2. Нажмите **New +** → **Blueprint** (или **Web Service**) и выберите ваш репозиторий `petrovsky-shtof-bot`.
3. Render сам прочитает `render.yaml` (`npm install` → `npm start`, тариф **Free**).
4. В полях **Environment Variables** заполните:
   - `BOT_TOKEN` = токен от `@BotFather`
   - `STAFF_ACCESS_CODE` = ваш пароль для официантов (например, `SHTOF2026`, или оставьте пустым — тогда вход только по вашему ручному одобрению кнопкой)
   - `ADMIN_IDS` = пока можно оставить пустым (узнаем на шаге 4)
5. Нажмите **Deploy** и дождитесь статуса **Live** (1–2 минуты).

---

## Шаг 4. Активируйте админ-панель и уведомления (30 секунд)
1. Откройте своего бота в Telegram и отправьте команду `/myid`.
2. Бот пришлёт ваш числовой Telegram ID (например, `512345678`).
3. В Render откройте **Environment** → добавьте/обновите `ADMIN_IDS` = ваш ID → нажмите **Save Changes** (бот перезапустится за ~30 сек).
4. Отправьте боту `/admin` — откроется админ-панель, и с этого момента при каждом входе любого пользователя вам будут приходить уведомления!

---

## Полезно знать для бесплатного тарифа Render
1. **Мгновенный отклик без «просыпания» (опционально):** Render Free засыпает через 15 минут простоя (при новом сообщении просыпается за ~15–30 сек). Чтобы бот отвечал мгновенно 24/7, добавьте бесплатный пинг раз в 10 минут на [cron-job.org](https://cron-job.org) или [uptimerobot.com](https://uptimerobot.com) по адресу `https://<ваш-сервис>.onrender.com/health`.
2. **Сохранение списка сотрудников при перезапуске:** бесплатный диск Render очищается при перезапуске контейнера.
   - Введите ID постоянных официантов в `APPROVED_STAFF_IDS` (через запятую) — их доступ не сбросится никогда.
   - А в `/admin` есть кнопка **«📥 Бэкап базы»** — она присылает файл `users-backup.json` прямо вам в чат.
3. **Альтернатива:** этот же репозиторий благодаря `Dockerfile` без изменений разворачивается на **Koyeb**, **Railway** или любом дешёвом VPS.
