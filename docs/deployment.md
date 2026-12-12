# Временный стенд Graphite

**[Открыть демонстрационный профиль «Маяк»](https://graphite.177-203-49-188.sslip.io/?section=assistant)**. Введите логин `reviewer` и пароль, переданный командой.

На сервере в `/opt/graphite-defense` нужны основной `compose.yaml`, `compose.defense.yaml` и каталог `docker/`. Перед запуском загрузите предварительно собранные образы Linux/amd64 `graphite-defense-backend:20261211` и `graphite-defense-frontend:20261211` через `docker load`. DNS-имя стенда должно указывать на сервер, а TCP-порты 80 и 443 должны быть доступны для выпуска сертификата и HTTPS.

Образы можно собрать на машине с Docker Buildx из корня репозитория.

```sh
docker buildx build --platform linux/amd64 --target backend -t graphite-defense-backend:20261211 --load .
docker buildx build --platform linux/amd64 --target frontend -t graphite-defense-frontend:20261211 --load .
docker image save graphite-defense-backend:20261211 graphite-defense-frontend:20261211 | gzip > /tmp/graphite-images.tar.gz
```

Перенесите архив на сервер по SSH и загрузите командой `docker image load -i /tmp/graphite-images.tar.gz`. Для сборки на другой архитектуре укажите платформу целевого сервера.

В `.env.defense` задайте имя хоста без `https://`, имя пользователя Basic Auth и bcrypt-хеш. У хеша есть символы `$`, поэтому в env-файле требуются одинарные кавычки. Хеш можно получить через `docker run --rm -it caddy:2-alpine caddy hash-password`. Исходный пароль храните отдельно.

```dotenv
GRAPHITE_DEMO_HOST=graphite.example.net
GRAPHITE_DEMO_USER=demo
GRAPHITE_DEMO_PASSWORD_HASH='PASTE_BCRYPT_HASH'
APP_ENV_FILE=./.env.backend
```

Файл `.env.backend` предназначен для настроек backend. Для стенда задайте `LLM_PROVIDER=polza`, `POLZA_MODEL=google/gemini-3.5-flash-lite` и `HEALTH_AI_PROVIDER=polza`. В `WARDROBE_POLZA_VISION_MODEL` и `HEALTH_POLZA_MODEL` укажите `mistralai/mistral-small-3.2-24b-instruct`. Ключ и настройки финансовых моделей заполните по [конфигурации Polza](llm.md). На VPS поиск по внутренним источникам использует BM25 (`RESEARCH_EMBEDDER=none`), а внешний поиск использует SearXNG. `GRAPHITE_DEMO_IMAGE_TAG` задаёт тег обоих предварительно загруженных образов, по умолчанию `20261211`.

```sh
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml config --quiet
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml up -d --wait postgres
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml run --rm --no-deps backend node dist/backend/src/demo/defense.js --seed-default
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml up -d --no-build --wait
```

Запускайте заполнение на выделенном проекте с чистыми томами до открытия сайта. Команда печатает ссылку на «Сегодня» в общем профиле `default`. Данные проекта «Маяк» связывают расписание, расходы, дневник спорта и питания, образ из трёх синтетических изображений и отчёт по памятке. События и образ назначены на день подготовки и следующие два дня. Заполнение не обращается к внешним сервисам.

Повтор команды с теми же данными возвращает `already-seeded`. При чужих или изменённых данных команда останавливается. Если первое заполнение прервалось, создайте новый выделенный Compose-проект с чистыми томами и повторите запуск в нём. PostgreSQL и SQLite хранят данные независимо, поэтому прерванный запуск может успеть заполнить часть разделов.

Caddy перенаправляет HTTP на HTTPS и защищает весь сайт, включая `/api/`. До nginx заголовок `Authorization` удаляется. Backend, PostgreSQL, SearXNG и nginx доступны внутри Compose. Состояние Caddy, в том числе сертификаты, хранится в именованных томах.
