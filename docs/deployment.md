# Временный стенд Graphite

На сервере в `/opt/graphite-defense` нужны основной `compose.yaml`, `compose.defense.yaml` и каталог `docker/`. Перед запуском загрузите предварительно собранные образы Linux/amd64 `graphite-defense-backend:20261211` и `graphite-defense-frontend:20261211` через `docker load`. DNS-имя стенда должно указывать на сервер, а TCP-порты 80 и 443 должны быть доступны для выпуска сертификата и HTTPS.

В `.env.defense` задайте имя хоста без `https://`, имя пользователя Basic Auth и bcrypt-хеш. У хеша есть символы `$`, поэтому в env-файле требуются одинарные кавычки. Хеш можно получить через `docker run --rm -it caddy:2-alpine caddy hash-password`. Исходный пароль храните отдельно.

```dotenv
GRAPHITE_DEMO_HOST=graphite.example.net
GRAPHITE_DEMO_USER=demo
GRAPHITE_DEMO_PASSWORD_HASH='PASTE_BCRYPT_HASH'
APP_ENV_FILE=./.env.backend
```

Файл `.env.backend` предназначен для настроек backend. В нём могут быть отдельные демонстрационные ключи провайдеров. `GRAPHITE_DEMO_IMAGE_TAG` задаёт тег обоих предварительно загруженных образов, по умолчанию `20261211`.

```sh
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml config --quiet
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml up -d --no-build
```

Caddy перенаправляет HTTP на HTTPS и защищает весь сайт, включая `/api/`. До nginx заголовок `Authorization` удаляется. Backend, PostgreSQL, SearXNG и nginx доступны внутри Compose. Состояние Caddy, в том числе сертификаты, хранится в именованных томах.
