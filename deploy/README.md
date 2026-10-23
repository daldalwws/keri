# Деплой Keri на бесплатную VM (Oracle Always Free)

Что поднимается одной командой `./update.sh`:

| Сервис | Зачем |
|---|---|
| `attendee-app`, `attendee-worker`, `attendee-scheduler` | [Attendee](https://github.com/attendee-labs/attendee) — open-source бот, который заходит в Meet/Teams/Zoom и пишет видео (замена Recall.ai) |
| `postgres`, `redis` | база и очередь Attendee |
| `rustfs` + `bucket-init` | S3-хранилище для записей внутри VM (MinIO больше не публикует образы) |
| `telegram-bot-api` | локальный Bot API: видео в Telegram до **2 ГБ** вместо 50 МБ |
| `keri` | наше приложение: Telegram-бот, конспект, задачи, отправка в канал |

Наружу ничего не открыто: веб-интерфейсы Keri (`:3000`) и Attendee (`:8000`) слушают только `127.0.0.1`, заходить через SSH-туннель. Авторизации в Keri нет, поэтому не открывайте `:3000` в интернет.

## 1. VM в Oracle Cloud

1. Зарегистрируйтесь на <https://www.oracle.com/cloud/free/>. Карта нужна для проверки, списаний на Always Free нет. Регион выбирается один раз: Always Free работает только в домашнем регионе.
2. Compute → Instances → Create:
   - Image: **Canonical Ubuntu 22.04 (aarch64)**
   - Shape: **VM.Standard.A1.Flex**, 2 OCPU, 12 GB (весь бесплатный лимит)
   - Boot volume: 100 GB (из 200 GB бесплатных)
   - Добавьте свой SSH-ключ.
3. Если пишет «Out of capacity», попробуйте другой Availability Domain или повторите позже.

## 2. Docker и код

```bash
ssh ubuntu@<IP>
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && exit   # перелогиньтесь, чтобы группа применилась
ssh ubuntu@<IP>
git clone <URL вашего репозитория Keri> keri && cd keri/deploy
cp .env.example .env
./update.sh keys >> .env   # секреты Attendee
nano .env                  # S3_ACCESS_KEY/S3_SECRET_KEY: любые случайные строки
```

## 3. Telegram

1. Создайте бота у [@BotFather](https://t.me/BotFather) → `TELEGRAM_BOT_TOKEN`.
2. Создайте приватный канал, добавьте бота администратором. `TELEGRAM_CHAT_ID` — id вида `-100…` (можно оставить пустым: бот запомнит первый чат, где ему напишут).
3. <https://my.telegram.org> → API development tools → `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`.
4. **Один раз** отвяжите бота от облачного Bot API, иначе локальный сервер его не примет:
   ```bash
   curl https://api.telegram.org/bot<TOKEN>/logOut
   ```
   Вернуться на облачный API можно не раньше чем через 10 минут после этого.

## 4. Первый запуск

```bash
./update.sh   # первая сборка образа Attendee на ARM — 20–40 минут
```

Откройте туннель со своего компьютера:

```bash
ssh -L 8000:localhost:8000 -L 3000:localhost:3000 ubuntu@<IP>
```

1. <http://localhost:8000> → Sign up. Ссылка подтверждения почты появится в логах: `docker compose logs attendee-app | grep -i confirm`.
2. В Attendee: **Settings → Credentials → Deepgram** — ваш ключ Deepgram (по нему идёт транскрибация с реальными именами спикеров).
3. **API Keys → Create** → впишите в `.env` как `ATTENDEE_API_KEY`, затем `./update.sh`.
4. Пришлите боту в Telegram ссылку на Meet/Teams и примите бота из зала ожидания. После встречи (или по кнопке «Завершить») в канал придут видео, транскрипт с именами, конспект и задачи.

## Zoom

- Образ собран под ARM, а нативный Zoom SDK бывает только под x86, поэтому бот заходит через Zoom **web SDK** (`zoom_settings.sdk = "web"`).
- В Attendee нужны данные Zoom-приложения: Zoom Marketplace → General App → Embed → Meeting SDK, затем Client ID/Secret → Attendee **Settings → Credentials → Zoom**.
- Встречи **своего** Zoom-аккаунта работают с этими данными.
- Для **чужих** встреч Zoom с 2 марта 2026 требует OBF-токен: пользователь авторизует ваше Zoom-приложение через OAuth и должен сам быть во встрече. Когда он выходит, бота отключает. В Keri это пока не подключено (нужен OAuth-флоу и `zoom_settings.onbehalf_token`), см. `attendee-src/docs/zoom_oauth.md`.

## Обновления без присмотра

Meet и Teams периодически меняют интерфейс, и исправления выходят в Attendee. Еженедельное обновление через cron (`crontab -e`):

```
0 4 * * 1 cd /home/ubuntu/keri/deploy && ./update.sh >> update.log 2>&1
```

Версия Attendee закреплена в `update.sh` (`ATTENDEE_REF`), потому что ARM-сборка своя. Чтобы получить свежие фиксы, поменяйте коммит и запустите `./update.sh`. Если сборка упала, откатите `ATTENDEE_REF`.

## Ограничения и риски

- **Одна встреча за раз.** 2 OCPU — это одна запись 720p (`--concurrency 1` у воркера). Вторая ссылка встанет в очередь.
- **Oracle может забрать «простаивающую» VM**: если за 7 дней 95-й перцентиль CPU, сети и памяти ниже 20%. При редких встречах это реальный риск. Следите за письмами Oracle. Частый совет — апгрейд аккаунта до Pay As You Go: ресурсы Always Free остаются бесплатными, а по отзывам пользователей простаивающие VM у таких аккаунтов не забирают (официально не проверено).
- **Chromium вместо Google Chrome 134.** Upstream закрепляет конкретную версию Chrome; на ARM ставится актуальный Chromium из `ppa:xtradeb/apps`. Если Meet/Teams-бот начнёт падать после обновления Chromium, смотрите `docker compose logs attendee-worker`.
- **Запись хранится в rustfs** внутри VM. Keri скачивает её, загружает в Telegram и удаляет временный файл. Сама запись в rustfs остаётся; почистить: `delete_data` в API Attendee или вручную.
