# ZBench · сценарий на 2 минуты 45 секунд

Савелий записывает экран и голос. Артур готовит терминал и проверенный коммит. Арман сверяет цифры SDK и кадры двух сборок кошелька. До слияния открываем файлы локально. Для финального видео берём одну проверенную версию из main.

| Время | Что видно | English voice-over |
| --- | --- | --- |
| 0–20 с | Открыть [повтор](../../docs/ZBench-Replay.html) в исходном состоянии. Крупно показать две карточки и правило Sapling only. | You want to pay one ZEC using only Sapling funds. Both proposals pay the same recipient. Same fee, same change, even the same number of inputs. Which one follows your rule? |
| 20–40 с | Нажать Reveal inputs. Выделить Ironwood № 1 в A и Sapling № 3 в B. | Plan A uses 0.6 ZEC from Ironwood. You allowed Ironwood as the destination, but only Sapling as the source. ZBench checks each selected note against the original choice. Plan B gets it right. |
| 40–65 с | Переключить Both pools, показать три пары и четвёртый набор. Вернуть Sapling only, выбрать 231 и 123. Скачать Test case и Report A. | Allow both pools and both choices pass. Our C++ model lists every feasible input set for this small example. Restrict spending again. Changing the order can hide the mistake. The earlier Zallet function used a forbidden note in four of six orders. The fixed one did it in zero. |
| 65–90 с | Новый пример. [Основной просмотрщик](../../report/ZBench.html) → Hidden input → Original → Reduced → small.json → After fix. Показать повтор в терминале. | Here is a separate simulated mistake. ZBench shrinks ten notes to two and reruns the test. The cheaper proposal spends an excluded note. Restore the setting and the same payment still works. A developer can keep this tiny case as a regression test. |
| 90–115 с | Показать [историю](../../evidence/zallet-755/trace.json) и хеши `7a5defe` и `09ba188`. | We replayed Zallet’s original policy function with the same SDK. Seven intermediate probes located the patch among one hundred revisions. We checked all one hundred and traced the fix to the merge on the main branch. |
| 115–140 с | Показать [записи полных сборок](../../evidence/wallet-qa/). Подписать Private regtest, separate inputs. | We also tested two complete Zallet builds with Zebra on a private test chain. Both paid one ZEC. Before the fix, the wallet spent Ironwood. After the fix, it used Sapling. This separate test used disposable funds. |
| 140–165 с | Вывести результат `matrix.py`, две [серии по 10 000](../../evidence/weekend/), зелёный CI проверенного коммита и URL проекта. | Our bounded model agreed with the SDK on 341 synthetic cases. In a separate simulation, dropping a setting caused 4,320 violations in 10,000 requests. Restoring it brought that to zero. Run the test in a pull request, before a wallet update reaches users. |

## Что подготовить

Выполнить [сборку](../../README.md#4-installation). Дождаться окончания расчёта перед записью экрана. Для повтора с файлами из браузера подставить их реальные пути. Можно показать идентичные проверенные файлы из репозитория.

```bash
build/zbench reference cases/reference/case.json cases/reference/before.json
build/zbench reference cases/reference/case.json cases/reference/after.json
build/zbench check cases/fuzz-42-55/small.json --candidate respect --out out/fixed-55.json
python3 tools/reference/matrix.py --out out/video --adapter "$adapter"
```

Первый вызов ожидаемо возвращает 1 и указывает `forbidden_ids: [1]`. Остальные три возвращают 0. Каталог `out/video` должен быть новым. На экране оставляем видимыми только данные эксперимента. Отдельно прослушиваем звук и проверяем читаемость на телефоне.

Если нужен короткий дубль, сохранить первые три сцены и один кадр полного кошелька. В [предыдущем варианте](../../docs/DEMO.md) первый пример другой, с разными комиссиями.
