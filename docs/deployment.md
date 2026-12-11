# Временный стенд Graphite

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

Файл `.env.backend` предназначен для настроек backend. В нём могут быть отдельные демонстрационные ключи провайдеров. `GRAPHITE_DEMO_IMAGE_TAG` задаёт тег обоих предварительно загруженных образов, по умолчанию `20261211`.

```sh
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml config --quiet
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml up -d --wait postgres
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml run --rm --no-deps backend node dist/backend/src/demo/defense.js --seed-default
docker compose --env-file .env.defense -p graphite-defense -f compose.yaml -f compose.defense.yaml up -d --no-build
```

Запускайте заполнение на выделенном проекте с чистыми томами до открытия сайта. Команда печатает ссылку на «Сегодня» в общем профиле `default`. Данные проекта «Маяк» связывают расписание, расходы, дневник спорта и питания, образ из трёх синтетических изображений и отчёт по памятке. События и образ назначены на день подготовки и следующие два дня. Заполнение не обращается к внешним сервисам.

Повтор команды с теми же данными возвращает `already-seeded`. При чужих или изменённых данных команда останавливается. Если первое заполнение прервалось, создайте новый выделенный Compose-проект с чистыми томами и повторите запуск в нём. PostgreSQL и SQLite хранят данные независимо, поэтому прерванный запуск может успеть заполнить часть разделов.

Caddy перенаправляет HTTP на HTTPS и защищает весь сайт, включая `/api/`. До nginx заголовок `Authorization` удаляется. Backend, PostgreSQL, SearXNG и nginx доступны внутри Compose. Состояние Caddy, в том числе сертификаты, хранится в именованных томах.
