# Деплой Keri на бесплатную VM (Oracle Always Free)

Что поднимается одной командой `./update.sh`:

| Сервис | Зачем |
|---|---|
| `attendee-app`, `attendee-worker`, `attendee-scheduler` | [Attendee](https://github.com/attendee-labs/attendee) — open-source бот, который заходит в Meet/Teams/Zoom и пишет видео (замена Recall.ai) |
| `postgres`, `redis` | база и очередь Attendee |
| `rustfs` + `bucket-init` | S3-хранилище для записей внутри VM (MinIO больше не публикует образы) |
| `telegram-bot-api` | локальный Bot API: видео в Telegram до **2 ГБ** вместо 50 МБ |
| `keri` | наше приложение: Telegram-бот, конспект, задачи, отправка в канал |
| `cloudflared` (по желанию) | Cloudflare Tunnel: веб-интерфейс Keri из любого места, без открытых портов |

Наружу ничего не открыто: веб-интерфейсы Keri (`:3000`) и Attendee (`:8000`) слушают только `127.0.0.1`. Заходить через SSH-туннель или, для Keri, через Cloudflare Tunnel с входом по почте (раздел 5). Авторизации в Keri нет, поэтому не открывайте `:3000` в интернет напрямую.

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
# Репозиторий приватный: дайте VM ключ только на чтение (deploy key)
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 && cat ~/.ssh/id_ed25519.pub
#   → github.com/daldalwws/keri → Settings → Deploy keys → Add deploy key (без write access)
git clone git@github.com:daldalwws/keri.git keri && cd keri/deploy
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
2. В Attendee: **Settings → Credentials → Deepgram** — ваш ключ Deepgram (по нему идёт транскрибация с реальными именами спикеров). Там же **Credentials → OpenAI** — ключ Groq (<https://console.groq.com/keys>): это бесплатная запасная транскрибация, см. «Транскрибация».
3. **API Keys → Create** → впишите в `.env` как `ATTENDEE_API_KEY`, затем `./update.sh`. Ключи, добавленные в `.env` позже, подхватываются после перезапуска; если ключ уже задан в веб-интерфейсе Keri, действует он.
4. Пришлите боту в Telegram ссылку на Meet/Teams и примите бота из зала ожидания. После встречи (или по кнопке «Завершить») в канал придут видео, транскрипт с именами, конспект и задачи.

## 5. Доступ из любого места (Cloudflare Tunnel, бесплатно)

Туннель — исходящее соединение с VM в Cloudflare, поэтому порты на VM открывать не нужно. Cloudflare бесплатный, но нужен свой домен, подключённый к нему (обычно около $10 в год). Без домена бесплатно остаются SSH-туннель или [Tailscale](https://tailscale.com) для личного доступа с ноутбука и телефона.

1. <https://one.dash.cloudflare.com> → **Networks → Tunnels → Create a tunnel** → Cloudflared. Скопируйте токен из команды установки (длинная строка после `--token`).
2. В туннеле **Public Hostname**: `keri.ваш-домен` → Service `HTTP`, URL `keri:3000`.
3. **Обязательно** закройте вход: **Access → Applications → Add → Self-hosted**, домен `keri.ваш-домен`, политика Allow → Emails → ваша почта. Бесплатно до 50 пользователей, вход по одноразовому коду на почту. Без этого шага любой, кто узнает адрес, увидит все встречи.
4. В `.env`:
   ```
   COMPOSE_PROFILES=tunnel
   CLOUDFLARE_TUNNEL_TOKEN=<токен>
   ```
   и `./update.sh`.

Attendee через туннель не публикуется: в нём открыта регистрация, а нужен он только при первой настройке — заходите по SSH-туннелю.

## Транскрибация

- Встречи транскрибирует Attendee, по отдельному аудио каждого участника, поэтому имена спикеров настоящие с любым провайдером.
- **Deepgram** — основной: $200 бесплатного кредита один раз.
- **Groq Whisper** — запасной и бесплатный: около 8 часов звука в сутки, до 20 запросов в минуту. Attendee повторяет запрос до 5 раз с паузами, но на длинной встрече с частой сменой говорящих часть реплик может не распознаться.
- Переключение автоматическое: перед каждой встречей Keri проверяет баланс Deepgram по `DEEPGRAM_API_KEY` из `.env`. Если осталось меньше $0.5 и задан `GROQ_API_KEY`, бот пойдёт с Groq. Если ключ Deepgram не даёт читать баланс (нет прав на биллинг), Keri считает, что кредит есть. Чтобы всегда работать через Groq, поставьте `STT_PROVIDER=groq_whisper`.
- Файлы, присланные боту напрямую, Keri транскрибирует сам: сначала Deepgram, при ошибке Groq. На бесплатном Groq файл до 25 МБ, поэтому длинные видео лучше присылать, пока есть кредит Deepgram.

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
