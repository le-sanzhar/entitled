# Этап 2. Проверка рисков (11.12.2026)

## A. CSM Entitlements API из Forge: работает

Проба запускалась из панели заявки `CS-1` на `entitled-dev.atlassian.net`. Вызовы шли через `api.asUser().requestJira()`, путь `/jsm/csm/api/v1/...`.

| Вызов | Ответ |
|---|---|
| `GET /product` | 200, `{"results":[]}` |
| `POST /product` | 200, вернул `id` продукта |
| `POST /customer` (вымышленный `alex.demo@example.com`) | 200, `customerId` вида `qm:…` |
| `POST /customer/{id}/entitlement` | 200, вернул entitlement с `product` и `entitledEntity` |
| `GET /customer/{id}/entitlement` | 200, созданное право видно |
| `GET /customer/profile/{reporter}` | 404 «Not an eligible customer only account»: автор заявки агент, а не клиент |

**Находка:** у entitlement в CSM по умолчанию уже есть поля **Edition** (Free/Standard/Premium/Enterprise) и **Status** (Active/Expired/Trial/Suspended). Этого хватает, чтобы хранить «положено»: тариф и состояние.

**Решение:**
- Каталог «положено» ведём в своём хранилище: оно работает на любом сайте, в том числе без CSM.
- На сайтах с CSM дополнительно читаем и пишем entitlements: что положено клиенту, видно прямо в карточке клиента («Право на поддержку»).
- Клиента в CSM ищем через `customerId` (автор заявки из портала) или по email через свои данные.

Нужные scopes: `read/write:product`, `read/write:customer`, `read/write:customer:entitlement`, `read:customer.profile` (все с суффиксом `:jira-service-management`).

## B. Rovo agent: на обычном dev-сайте недоступен

- Модуль `rovo:agent` с действием `get-access-status` задеплоен без ошибок.
- На `entitled-dev.atlassian.net` нет кнопки Chat или Rovo: ни в Jira, ни на Atlassian Home, ни в переключателе приложений.
- В admin.atlassian.com раздел «ИИ и Rovo → Доступ» показывает, что Rovo разрешён для всех приложений. Раздел «Агенты» показывает «Агентов нет».
- Вероятная причина: бесплатный бандл разработчика (лицензии Standard, free) не включает Rovo.

**Чем заменяем: демо-сайт Forge. Проверено, работает.**
- Создан командой `forge site provision`: `https://one-atlas-nrfz.atlassian.net`, активен до 10.03.2027. Это enterprise-версии Jira, JSM и Rovo с тестовыми данными. Документация: https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/
- Приложение поставлено командой `forge install --demo-site`.
- Заявка `CLSD-1` → Open Rovo Chat → «Сменить агента» → **Entitled Assistant** есть в списке. Задал вопрос, агент вызвал наше действие `get-access-status` и пересказал его данные: оплачено, положено, выдано, тип расхождения, «confirm the fix in the Entitled panel».
- В `forge logs` видно, что ключ заявки приходит из контекста, а не из текста, который распознала модель: `"context":{"jira":{"issueKey":"CLSD-1", ...}}`.
- Демо и видео делаем на демо-сайте: на обычном dev-сайте нет Rovo.

## C. Установка по ссылке: путь понятен

В Developer Console, раздел Distribution, сейчас статус «Not sharing». Там написано: «To get a link, deploy your app to production, then select Edit below and change the distribution status to Sharing».

Шаги на этапе 7:
1. `forge deploy -e production`.
2. В консоли: Distribution → Edit → Sharing, отметить Jira, заполнить данные приложения (privacy policy и т. п.).
3. Скопировать ссылку.

Блок `licensing` в манифест не добавлять: приложения с лицензией нельзя раздавать по ссылке.

## Что осталось от пробы
- Вымышленные продукт «Demo Premium Plan (spike)» и клиент «Alex Demo (spike)» в CSM на dev-сайте. Удалю их при чистке пробного кода.
- Пробный код в ветке `spike/stage2`.
