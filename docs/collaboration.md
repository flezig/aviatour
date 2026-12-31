# Работа двух участников с Codex

## Общая доска

Владелец: `flezig`. Репозиторий: `flezig/aviatour`.
Название доски: `Aviatour — Tasks`.
Номер: **1**. URL: https://github.com/users/flezig/projects/1.

GitHub Issues хранят содержание задачи, комментарии — решения и точки продолжения, Project — статус, приоритет, объём и тип. На одну задачу создаётся один issue. Участники работают под собственными GitHub-аккаунтами.

## Быстрый доступ

[Мои задачи](https://github.com/flezig/aviatour/issues?q=is%3Aissue+is%3Aopen+assignee%3A%40me) / [Изменения для main](https://github.com/flezig/aviatour/pulls?q=is%3Apr+is%3Aopen+base%3Amain) / [Требуют сверки](https://github.com/flezig/aviatour/pulls?q=is%3Apr+is%3Aopen+label%3A%22Нужна+сверка%22) / [Проверки main](https://github.com/flezig/aviatour/actions/workflows/web-checks.yml?query=branch%3Amain)

Метки [Сайт](https://github.com/flezig/aviatour/labels/Сайт), [iOS](https://github.com/flezig/aviatour/labels/iOS), [API](https://github.com/flezig/aviatour/labels/API), [Рейтинг](https://github.com/flezig/aviatour/labels/Рейтинг) и [Инструменты](https://github.com/flezig/aviatour/labels/Инструменты) помогают найти связанные задачи и PR. У одной задачи может быть несколько меток.

У старых PR в промежуточные ветки метка «В main» означает, что на момент проверки все коммиты PR уже вошли в основную ветку. Если в ветку добавили коммиты, снимите метку и проверьте её заново. Публикацию на сайте сверяйте по коммиту и ссылке на сборку в задаче выпуска.

## Подключение участника

1. Владелец приглашает друга в репозиторий через Settings → Collaborators и отдельно даёт Write-доступ к Project через настройки доступа доски. Доступ к репозиторию сам по себе не даёт права редактировать личный Project.
2. Друг принимает приглашения и клонирует репозиторий:

   ```sh
   git clone https://github.com/flezig/aviatour.git
   cd aviatour
   ```

3. На каждом компьютере установить GitHub CLI и войти под своим аккаунтом:

   ```sh
   brew install gh
   gh auth login --hostname github.com --git-protocol https --web
   gh auth refresh --hostname github.com -s project
   gh auth status
   ```

   Команда установки выше предназначена для macOS с Homebrew. Для другой ОС используйте [официальную установку GitHub CLI](https://cli.github.com/).

4. Открыть локальную папку в Codex. Общие инструкции находятся в корневом `AGENTS.md` и передаются через Git вместе с проектом.

## Доска и статусы

| Status | Значение |
| --- | --- |
| Backlog | Идея или задача на будущее |
| Todo | Можно брать в работу |
| In Progress | Есть исполнитель и рабочая ветка |
| Review | Результат готов, PR ожидает проверки/слияния |
| Done | Результат принят, issue закрыт |

Поля: Priority — High / Medium / Low; Effort — Small / Medium / Large; Task Type — Feature / Bug / Research (название Type зарезервировано GitHub). Представления: Board (по Status), Quick wins (High + Small, незавершённые), Research backlog (Research + Backlog).

Для автоматического Done включить встроенный workflow Project «Item closed» → Done. Новые issues агент добавляет в Project при создании; закрытие issue с кодом происходит после слияния PR с `Closes #N`.

## Работа без конфликтов

Перед началом читать issue с комментариями и проверять исполнителя. Одна активная задача — один ответственный. Второму участнику выбирать другую задачу или явно согласованную подзадачу. Отдельная задача — отдельная ветка и PR. Основная ветка `main` содержит принятые изменения.

Не смешивать чужую работу со своей и не перезаписывать историю веток. Если оба меняют одни файлы, зафиксировать порядок работы в issue. Перед продолжением получить актуальные изменения с GitHub.

Для нового задания в чистой папке выполните `git fetch origin` и `git switch --no-track -c issue-N-topic origin/main`. Замените `N` номером задачи. Первый push — `git push -u origin HEAD`. Если предыдущая работа ещё идёт, откройте вторую папку через `git worktree add --no-track -b issue-N-topic ../issue-N-topic origin/main`.

Перед слиянием обновите `origin/main` через `git fetch origin`. Если `git merge-base --is-ancestor origin/main HEAD` вернул 1, в своей рабочей ветке выполните `git merge origin/main`, проверьте общую версию и отправьте изменения обычным push. При неясном конфликте прервите слияние командой `git merge --abort` и обсудите конкретные строки в PR. Новая ревизия требует новой проверки `web`.

Обычно вливайте по одному PR. Если две работы зависят друг от друга, соберите отдельную ветку от свежей `origin/main` и влейте в неё проверенные SHA обоих PR через `git merge --no-ff SHA`. В общем PR укажите ссылки на исходные работы. Перед слиянием повторно сверьте их SHA. Выберите **Create a merge commit**, чтобы сохранить исходные коммиты и авторство. После слияния проверьте каждый SHA командой `git merge-base --is-ancestor SHA origin/main` после свежего `git fetch origin`.

### Как читать Web checks

JavaScript и Python выполняются одновременно с четырьмя группами Playwright. Node распределяет файлы `tests/browser/*.test.cjs` по группам автоматически. Если тест упал, откройте нужную группу в Actions. В журнале будет имя теста и ошибка. Итоговый `web` проходит только при успехе всех групп.

Новый коммит в том же PR отменяет устаревший прогон. Для каждого изменения в `main` запускается отдельная проверка перед выпуском.

### Защита main

Администратор может импортировать [готовые правила](github-main-ruleset.json) в [Settings → Rules → Rulesets](https://github.com/flezig/aviatour/settings/rules) через **New ruleset → Import a ruleset**. Сначала проверьте действующие правила и доступ второго участника к ревью. После сохранения для `main` потребуются PR, одобрение второго участника, закрытые обсуждения, актуальная ветка и успешный `web` от GitHub Actions. Новые правки сбросят одобрение. Удаление `main` и force push запрещаются. Файл в Git сам по себе защиту не включает. Действующие правила показывает `gh api repos/flezig/aviatour/rules/branches/main`.

## Совместный выпуск

Один участник отмечает в issue, что берёт выпуск. Укажите там текущий ID основной версии Vercel для отката. Во время проверки другой участник может продолжать работу в своей ветке.

1. После слияния дождитесь успешного **Web checks** для push в `main`. Подготовьте чистую копию в отдельной папке. Нужны Git, Python 3.12+, авторизованные GitHub CLI и Vercel CLI. Для совместного выпуска добавьте к первой команде `prepare_release.py` по одному `--require SHA` на каждый исходный PR.

   ```sh
   git fetch origin
   work=$(mktemp -d)
   git worktree add --detach "$work/source" origin/main
   cd "$work/source"
   revision=$(python3 scripts/prepare_release.py --output "$work/site") || exit 1
   printf '%s\n' "$revision"
   ```

   Скрипт проверяет SHA в GitHub, результат проверок и присутствие указанных коммитов. Публиковать можно только содержимое новой папки `site`. В неё копируются из Git только `web`, `backend/app`, `pyproject.toml`, `vercel.json` и `.vercelignore`. Личные замеры цен остаются вне выпуска. Скрипт без `--output` только проверяет ревизию.

2. Убедитесь, что выбран проект `aviatour` в команде владельца и основной домен — `aviatour.vercel.app`. Соберите версию без переключения домена.

   ```sh
   vercel project inspect aviatour
   vercel deploy "$work/site" --project aviatour --prod --skip-domain --meta "aviatorRevision=$revision"
   ```

3. Сохраните URL сборки в переменной `candidate`. Проверьте `vercel curl /health --deployment "$candidate"`, главную на компьютере и телефоне, поиск с тестовыми данными и изменённые страницы. При ошибке остановите выпуск. Убедитесь, что текущий ID основной версии не изменился. Если кто-то уже выложил новую версию, сначала сверьте изменения.

   ```sh
   test "$(python3 scripts/prepare_release.py)" = "$revision" || exit 1
   vercel promote "$candidate"
   ```

4. Сверьте ID по основному домену, повторите проверки и запишите SHA, ссылку на сборку и итог в issue. После проверки из исходной папки удалите только свою чистую временную копию через `git worktree remove "$work/source"`.

Если после переключения сломался основной сценарий, верните сохранённую версию через **Instant Rollback** в Vercel и перепроверьте домен. В Git подготовьте отдельный PR с исправлением или отменой проблемного изменения. Не переписывайте историю общей ветки.

## Комментарий для продолжения

```text
Сделано:
Решения и причины:
Ветка / коммит / PR:
Проверки и результаты:
Осталось / препятствия:
Следующий шаг:
```

## Если нет доступа к GitHub

Проверить `gh auth status`. Если авторизация отсутствует, участник входит самостоятельно; пароль или токен в чат отправлять не нужно. Отчёт временно сохранить в `docs/handoffs/`, а после восстановления доступа перенести в issue. Локальный отчёт сам по себе не обновляет общую доску.
