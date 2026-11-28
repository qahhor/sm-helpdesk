# 0182. typescript переведён на ветку 6; typescript 7 и eslint 10 остаются отложенными

Дата: 28.11.2026. Волна 8, поручение координатора: владелец продукта 28.11.2026 разрешил перейти на новые мажорные версии `typescript` и `eslint`. Продолжает решение 0166.

1. **Что проверено по реестру npm на 28.11.2026.** Последние выпуски: `typescript` 7.0.2 (ветка 6: 6.0.3), `eslint` 10.16.0 (ветка 9: 9.39.5), `typescript-eslint` 8.74.0, `eslint-config-next` 16.4.6.

   | Пакет | Поле | Значение | Вывод |
   |---|---|---|---|
   | `typescript-eslint` 8.72.2, 8.73.0, 8.74.0 и предварительная 8.74.1-alpha.7 | `peerDependencies.typescript` | `>=4.8.4 <6.1.0` | ветка 6 поддержана, 7.0 нет |
   | `@typescript-eslint/parser`, `eslint-plugin`, `utils`, `type-utils`, `typescript-estree` 8.74.0 | `peerDependencies.typescript` | `>=4.8.4 <6.1.0` | то же |
   | `typescript-eslint` 8.72.2 - 8.74.0 | `peerDependencies.eslint` | `^8.57.0 \|\| ^9.0.0 \|\| ^10.0.0` | eslint 10 поддержан |
   | `eslint-config-next` 16.4.6 | `peerDependencies` | `eslint >=9.0.0`, `typescript >=3.3.1` | ограничений нет |
   | `eslint-config-next` 16.4.6 | `dependencies` | `eslint-plugin-react ^7.37.0`, `eslint-plugin-import ^2.32.0`, `eslint-plugin-jsx-a11y ^6.10.0`, `eslint-plugin-react-hooks ^7.1.0`, `typescript-eslint ^8.56.0` | плагины приходят отсюда |
   | `eslint-plugin-react` 7.37.5 (последний) | `peerDependencies.eslint` | до `^9.7` | eslint 10 не заявлен |
   | `eslint-plugin-import` 2.32.0 (последний) | `peerDependencies.eslint` | до `^9` | eslint 10 не заявлен |
   | `eslint-plugin-jsx-a11y` 6.10.2 (последний) | `peerDependencies.eslint` | до `^9` | eslint 10 не заявлен |
   | `eslint-plugin-react-hooks` 7.1.1 | `peerDependencies.eslint` | до `^10.0.0` | eslint 10 поддержан |
   | `next` 16.4.6 | `peerDependencies` | `typescript` не назван | см. пункт 3 |

2. **Решение.**
   - `typescript` 5.9.3 заменён на 6.0.3: последний выпуск последней мажорной ветки, которую заявляет вся цепочка линтера. Правок кода и `tsconfig.json` не потребовалось.
   - `typescript` 7.0.2 отложен. Причина: `typescript-eslint` до 8.74.0 включительно объявляет `typescript <6.1.0`. У `@typescript-eslint/typescript-estree` 8.73.0 и 8.74.0 появилась необязательная зависимость `@typescript/native` для предварительных сборок 7.1 (`>=7.1.0-beta`), стабильной 7.0 в ней нет.
   - `eslint` остаётся 9.39.5. Причина: три плагина из `eslint-config-next` 16.4.6 (`eslint-plugin-react` 7.37.5, `eslint-plugin-import` 2.32.0, `eslint-plugin-jsx-a11y` 6.10.2) не заявляют eslint 10, новее выпусков у них нет. В предварительной `eslint-config-next` 16.5.0-canary.71 те же зависимости.
   - Версия `typescript-eslint` в файле блокировки не менялась (8.72.2): она уже заявляет ветку 6.
3. **Next.js и компилятор.** Next.js 16.4.6 при сборке запускает `tsc` проекта, а не программный интерфейс компилятора (`node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/useTypeScriptCli.md`), и документация называет ветки 6 и 7. Сборку `typescript` 7 держит не Next.js, а только линтер.
4. **Пробная установка eslint 10.15.0** (в рабочем дереве, затем возвращено). Установка проходит, `pnpm peers check` называет три несовпадения из пункта 1, линтер отрабатывает без замечаний. Заявленной поддержки нет, поэтому версия не взята: поведение правил этих плагинов на eslint 10 их авторы не обещают.
5. **Что надо знать владельцу.** Реестр npm помечает выпуски `eslint` ветки 9 как неподдерживаемые ("This version is no longer supported"). Пункт 6 решения 0166 про "поддерживаемые ветки обоих пакетов" для `eslint` больше не верен. Линтер работает только при разработке и в CI, в образ приложения не попадает. **Вопрос владельцу:** ждать выпусков плагинов с заявленной поддержкой eslint 10 или перейти на 10 с тремя несовпадениями по `peerDependencies` (пробный прогон чистый).
6. **Dependabot.** Запрет мажорных обновлений `typescript` и `eslint` остаётся: следующие мажорные версии (7 и 10) цепочка не заявляет. Модульный тест `tests/unit/project-config.test.ts` закрепляет обе версии и запрет: снимать вместе с переходом.
7. **Когда вернуться.** `typescript` 7: когда `typescript-eslint` объявит `typescript` 7 в `peerDependencies`. `eslint` 10: когда три плагина объявят `^10` либо `eslint-config-next` заменит их.
8. **Цена ошибки.** Ветка 6 последняя с компилятором на JavaScript, её поведение близко к 5.9: проверка типов (0 ошибок, 3626 файлов, 43-47 с против 41-50 с на 5.9.3), линтер (0 замечаний до и после), модульные тесты (1693), сборка и шесть файлов интеграционных тестов (56 тестов) прошли без правок кода. Риск в другом: линтер на ветке без поддержки дольше, чем хотелось бы.
