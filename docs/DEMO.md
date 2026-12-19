# Демо ZBench за две минуты

Откройте скачанный [ZBench.html](../report/ZBench.html) без сети. По умолчанию виден сокращённый случай на английском. Сначала покажите, почему тест обычного успешного платежа пропустил бы ошибку. Условия эксперимента должны оставаться понятны при просмотре без звука.

| Ориентир | Кадр | Пример английской озвучки |
| --- | --- | --- |
| 0–12 с | Hidden input, обе версии дают план, разрешён только Sapling | Both wallets can plan the payment. One cuts the fee in half. Would you ship it? |
| 12–24 с | Выбранный Ironwood #4 и правило пользователя | The cheaper plan uses a pool the user excluded. ZBench catches the mismatch between the request and the actual inputs. |
| 24–36 с | Original → Reduced, сохранить small.json | We ran the real Zcash planner on synthetic notes and simulated a lost setting in the caller. Ten notes shrink to two. |
| 36–49 с | Повторить выгруженный пример в CLI, включить After fix | Both programs get the same input. Restore the setting and the payment still works, this time using Sapling. |
| 49–68 с | Поиск по истории, затем два отчёта small из [запуска](../evidence/zallet-755/) | We ran the original Zallet selection function on a pinned Zcash SDK. Seven intermediate tests located the patch among 100 commits. Checking all 100 confirmed the result. |
| 68–79 с | Показать 7a5defe и 09ba188, подписи Patch и Merge | The first commit changed the code. A second search found where the fix reached the main branch. |
| 79–95 с | Модель Zallet #755, до и после, затем Positive control | Only 0.6 ZEC is eligible for a one ZEC payment. The corrected caller refuses it. Allow both pools and the payment goes through. |
| 95–107 с | 10,000 checks, переключить обе серии | In a separate simulation we deliberately dropped a setting. We saw 4,320 failures. Restoring it brought that to zero. |
| 107–120 с | [Строка uses](../examples/github-actions/zbench.yml), итог проверки и ссылка на проект | With an adapter build hook in place, one workflow step checks the next pull request. Planning only. No funds moved. |

## Данные для экрана с историей

Запустите `python3 tools/zallet/replay.py --verify-all --out out/recording` после сборки. Для монтажа возьмите [trace.json](../evidence/zallet-755/trace.json). Поля `graph.first_fixed` и `first_parent.first_fixed` содержат хеши правки и слияния. В `probes` первые две записи проверяют границы диапазона, последние две подтверждают переход. Промежуточные проверки лежат между ними. Откройте [small-before.json](../evidence/zallet-755/reports/small-before.json) и [small-after.json](../evidence/zallet-755/reports/small-after.json) через **Open JSON** и **Compare JSON**. Подпишите кадр «Функция из Zallet · SDK 0.25.0 · синтетические данные». Полная сборка кошелька учитывается отдельно после проверки Арманом.

## Точный повтор из браузера

Сохраните `small.json` в корне рабочей копии или подставьте его путь. Соберите проект по [README](../README.md#4-installation).

```bash
export ZBENCH_SDK="${CARGO_TARGET_DIR:-$PWD/adapters/zcash/target}/release/zbench-zcash-adapter"
build/zbench check small.json --baseline-adapter "$ZBENCH_SDK" --candidate-adapter ./examples/legacy-policy --out out/before.json
build/zbench check small.json --baseline-adapter "$ZBENCH_SDK" --candidate-adapter "$ZBENCH_SDK" --out out/after.json
```

Первый вызов должен завершиться кодом 1 с `FORBIDDEN_SOURCE`. Второй должен вернуть 0. В HTML откройте `before.json` через **Open JSON**, затем `after.json` через **Compare JSON**. В записи показывайте только окна проекта. Скройте личные пути, уведомления и вкладки.

Сценарий [Zallet #755](../cases/zallet-755/) моделирует историческую ошибку на границе приложения и SDK. Архивные версии кошелька не запущены. Две серии по 10 000 проверок меняют настройку одного и того же SDK. [Подробные результаты](../evidence/weekend/) доступны для повтора. Укажите синтетическую озвучку, если используете подготовленный ролик.

## Как закрыть критерии жюри

| Критерий | Подтверждение в проекте |
| --- | --- |
| Работоспособность · 30% | Из чистой копии проходят повтор сбоя, сокращение и две контрольные проверки |
| Вклад в Zcash · 25% | Сохранены параметры и фактические результаты вызова librustzcash. Показано влияние SpendPolicy |
| Польза и оригинальность · 20% | Из отчёта получается небольшой тест для pull request. Повтор не требует истории кошелька |
| Приватность и безопасность · 15% | Только синтетические данные, работа локально, явное разделение локальных сведений и публичных полей |
| Код и документация · 10% | Понятный README, закреплённые версии, проверяемые команды, границы метода и честное описание ИИ |

## Перед отправкой

- [ ] Все трое зарегистрированы на [Luma](https://luma.com/eujxqyi8). Сверены имена и роли. Одна заявка в категории VI, Developer Tools & Infrastructure.
- [ ] Проверены [актуальные правила](https://buildz.cash/#faqs) и объявления в [Telegram](https://t.me/zcashkz). Открытие 19 декабря 2026 года в 11:00 по Астане.
- [ ] Заполнены восемь разделов README. Указаны проверенные шаги установки, запуска и тестирования, результаты, ограничения, внешние компоненты, лицензии, помощь ИИ и работа до начала события.
- [ ] Другой участник повторил демо в новой копии. В кадре и истории репозитория нет секретов, личных кошельков, уведомлений и чужих данных.
- [ ] Видео не длиннее 3 минут опубликовано в [теме для заявок](https://t.me/zcashns/595). Ссылка ведёт на конкретный пост и добавлена в README. В последний коммит включены только согласованные финальные материалы.
- [ ] Зафиксирован полный хеш командой `git rev-parse HEAD` после последней правки README. Проверено, что хеш на GitHub совпадает и по нему открывается версия, которую увидит жюри.
- [ ] В [форму](https://buildz.cash/submit) переданы ссылка на видео, адрес публичного репозитория и полный хеш. Внутренняя цель команды — 21:30. Крайний срок — **20 декабря 2026 года, 23:59 по Астане (UTC+5)**. Сохранить подтверждение и не менять отправленную версию после дедлайна.

Сейчас это план. Заявка, регистрация участников, запись и отправка видео выполняются отдельно после разработки.
