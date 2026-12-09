# Graphite · личный ассистент

Командный проект курса «LLM-агенты» (ВШЭ). Одно веб-приложение с четырьмя разделами: дела и календарь, финансы, спорт и питание, гардероб со стилистом. Общий инструмент `research` отвечает на вопросы и ищет тренды по RSS. Стилист использует тот же расчёт сигналов роста.

Главный принцип — сначала обычный код, потом модель. Хранение, расчёты, даты, проверки и запись данных выполняет приложение. Модель подключается там, где нужно понять свободный текст или фото, выбрать инструмент или объяснить результат. Изменения данных, которые предлагает модель, пользователь сначала видит как черновик и подтверждает.

## Команда

| Участник | GitHub |
| --- | --- |
| Толмачев Никита | [Assirisss](https://github.com/Assirisss) |
| Зимин Михаил | [Mehanix1](https://github.com/Mehanix1) |
| Баранцов Данил | [baranczov](https://github.com/baranczov) |
| Яшенков Михаил | [m1zhgan133](https://github.com/m1zhgan133) |

## Что работает

| Раздел | Без модели | С моделью |
| --- | --- | --- |
| Дела и календарь | События, задачи, правила дат («завтра в 15», «до 25-го»), план на день, синхронизация с Google и Яндексом, напоминания в Telegram | Разбор сложных фраз и выбор действий планирования |
| Финансы | Ручной учёт, переводы, статистика, котировки MOEX, ежедневная сводка в Telegram | Черновик операции из текста и фото чека; запись только после подтверждения |
| Спорт и питание | Дневник тренировок, шаблоны, КБЖУ, самочувствие, статистика | Разбор тренировки, распознавание еды по фото, объяснение прогресса |
| Гардероб | Каталог с фото, образы, журнал носки, список покупок | Карточка вещи по фото, стилист в чате с инструментами гардероба и исследователя |
| [Общий ассистент](docs/orchestrator.md) | Сводка выбранных разделов, подсказки по фактам дня, команда /brief и утренняя доставка в Telegram | Делегирование составных вопросов агентам разделов, ответ с шагами и черновиками для подтверждения |
| Исследователь (API) | Поиск по документам и памяти, цитаты, RSS и расчёт сигналов роста для `mode=trends` | Подвопросы, чтение источников и синтез по проверенным основаниям |

Backend покрыт тестами, включая интеграционные проверки с Postgres. Подробности по каждому разделу — в [документации](#документация).

## Модели

| Компонент | Провайдер и модель по умолчанию | Задача модели |
| --- | --- | --- |
| Общий ассистент | Общий Runpod при настройке, затем OpenRouter (переопределение `ORCHESTRATOR_OPENROUTER_MODEL`) или локальный планировщик Ollama | Выбирает разделы для составных вопросов и объединяет ответы |
| Исследователь | OpenRouter, `openrouter/free` (можно зафиксировать через `TREND_OPENROUTER_MODEL`) | Выбирает поиск и чтение источников, пишет выводы |
| Стилист гардероба | OpenRouter, `openrouter/free` (`WARDROBE_OPENROUTER_MODEL`) | Подбирает вещи, вызывает инструменты гардероба и исследователя |
| Фото одежды | OpenRouter, `dots-studio/dots-3-note-preview:free`; резерв `nvidia/nemotron-3.5-super-vl:free`. Фон удаляет BiRefNet на Runpod | Заполняет поля карточки вещи по фото |
| Календарь | OpenRouter, `openrouter/free`, или локальная модель Ollama | Разбирает сложный текст, выбирает действия |
| Финансы | OpenAI-совместимый API; в примере OpenRouter: `openrouter/free` для текста, `nvidia/nemotron-3.5-super-vl:free` для чеков | Выбирает финансовые инструменты, распознаёт позиции чека |
| Спорт и питание | Свой endpoint на Runpod, `Qwen/Qwen3-VL-8B-Instruct` | Разбирает тренировку, распознаёт еду, объясняет прогресс |

`openrouter/free` — маршрут OpenRouter, который сам выбирает доступную бесплатную модель. Фактические модели каждого прогона записываются в результаты экспериментов. Платных API проект не требует. Без ключей работают все функции из колонки «Без модели». [Настройка провайдеров](docs/llm.md).

## Запуск через Docker

Нужны Docker Desktop или Docker Engine с Compose 2.24+. Команды выполняются из корня репозитория.

1. Создайте `.env` из шаблона и при желании впишите ключи (`OPENROUTER_API_KEY`, `FINANCE_TEXT_API_KEY`, `FINANCE_VISION_API_KEY` — для OpenRouter можно один и тот же ключ):

   ```sh
   cp .env.example .env
   ```

2. Соберите и запустите сайт, API и Postgres:

   ```sh
   docker compose up -d --build --wait
   ```

3. Откройте **http://localhost:5173**. Проверка API: `curl http://localhost:5173/api/health`.

Если порт 5173 или 5432 занят (например, локальным Postgres), поменяйте в `.env` `APP_PORT`, `POSTGRES_PORT` и `PLANNING_PUBLIC_URL`, например `APP_PORT=5174`, `POSTGRES_PORT=5434`, `PLANNING_PUBLIC_URL=http://localhost:5174`.

Демонстрационные финансовые данные:

```sh
docker compose exec backend node dist/backend/src/finance/manage.js --seed-demo
```

После этого откройте `http://localhost:5173/?financeProfile=demo`.

Telegram-сводки по котировкам: задайте `TELEGRAM_BOT_TOKEN` и `TELEGRAM_BOT_USERNAME`, привяжите профиль на сайте и запустите worker:

```sh
docker compose --profile notifications up -d --build
```

Логи и остановка:

```sh
docker compose logs -f backend frontend
docker compose --profile notifications down
```

Данные (Postgres, SQLite, ключ шифрования, чеки) хранятся в именованных томах и переживают перезапуск. После изменения `.env` пересоздайте backend: `docker compose up -d --force-recreate backend`.

## Деплой

Публичного адреса пока нет: приложение запускается локально через Docker. Чтобы развернуть его на сервере, выполните шаги выше в отдельном клоне, задайте в `PLANNING_PUBLIC_URL` HTTPS-адрес сайта и поставьте перед `127.0.0.1:APP_PORT` reverse proxy с HTTPS и ограничением доступа. Профили в приложении общие, поэтому для демо нужны синтетические данные и отдельные ключи с лимитами.

## Разработка без Docker

Node.js 24 LTS. Backend и frontend запускаются в двух терминалах:

```sh
cd backend && cp .env.example .env && npm ci && npm run dev
```

```sh
cd frontend && npm ci && npm run dev
```

Для финансов нужен Postgres: `docker compose up -d postgres` из корня и `DATABASE_URL` в `backend/.env`. Проверки:

```sh
cd backend && npm test
```

```sh
cd frontend && npm run lint && npm run build
```

## Структура репозитория

| Путь | Что там |
| --- | --- |
| `backend/src/` | API на Fastify: `planning`, `finance`, `health`, `wardrobe`, `trends`, общий `llm`, `telegram`, тесты в `tests/`, замеры в `evals/` |
| `frontend/src/modules/` | Интерфейс разделов на React + TypeScript + Vite |
| `shared/` | Общие типы и расчёты для backend и frontend |
| `services/` | Конфигурации Runpod: BiRefNet, LLM, модель спортивного раздела |
| `docs/` | Документация разделов, эксперименты, журнал решений, материалы пропозала |
| `design/` | Правила оформления и [интерактивный шаблон интерфейса](design/prototype/README.md) |
| `Dockerfile`, `compose.yaml`, `docker/` | Сборка и запуск |

## Документация

**Эксперименты и защита**

- [Эксперименты: исследователь и стилист](docs/experiments/trends-comparison.md) — алгоритм против цикла с моделью на фиксированных задачах.
- [Подготовка к защите](docs/defense-checklist.md) — сверка с требованиями курса и приоритеты.
- [Журнал решений](docs/decisions.md) — что и почему решили.

**Разделы**

- [Дела и календарь](docs/planning.md)
- [Финансы](docs/finance.md)
- [Спорт и питание](docs/health.md) и [AI-тренер на Runpod](docs/health-runpod.md)
- [Гардероб](docs/wardrobe.md), [стилист](docs/wardrobe-agent.md), [фото в чате стилиста](docs/wardrobe-chat-photos.md)
- [Универсальный research-агент и внутренний RAG](docs/research-agent.md)
- [Поиск трендов](docs/trends.md), [чат трендов](docs/trend-chat.md), [практики исследователя](docs/trends-agent-practices.md)
- [Провайдеры моделей](docs/llm.md)
- [Backend](backend/README.md) и [frontend](frontend/README.md)
- [Оформление Graphite](design/BRAND.md)

**Пропозал (октябрь 2026)**

- [Идея](docs/vision.md), [карта функций](docs/product-map.md), [варианты архитектуры](docs/architecture.md), [вопросы для обсуждения](docs/discovery.md), [план презентации](docs/presentation-outline.md).
