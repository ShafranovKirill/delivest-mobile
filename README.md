# Delivest Android

Один шаблон React Native для нескольких франшиз. Профили с регистрацией открывают вход по номеру телефона и загружают меню выбранного филиала через API. Два тестовых профиля без регистрации сохраняют автономный сценарий этапа 1. [ТЗ](https://app.notion.com/p/42931ec95e448118bf6fe6c3e1c7860f)

## Собрать два профиля

Нужны Node.js 22.11+, JDK, Android SDK Platform 37.0, Build Tools 37.0.0, NDK 27.1.12297006 и `adb`. Поддерживаемый технический минимум Android из шаблона — API 24. Стенд приёмки описан в [HANDOFF.md](HANDOFF.md).

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
npm ci
source "$(scripts/prepare-demo-signing.sh)"
npm run android -- demo-a debug
npm run android -- demo-b debug
adb install -r artifacts/demo-a/debug/demo-a-debug.apk
adb install -r artifacts/demo-b/debug/demo-b-debug.apk
```

Команда `npm run android -- <профиль> <debug|release|validate>` выбирает один JSON из `profiles/`. Debug и release содержат встроенный JS-бандл. APK и `metadata.json` сохраняются в `artifacts/<профиль>/<тип>/`. Протокол содержит Git SHA и признак локальных изменений, тип сборки, окружение, UUID регистрации, origin API, Android package, версию, SHA-256 подписи и APK.

При первом запуске `scripts/prepare-demo-signing.sh` создаёт два локальных тестовых ключа и возвращает путь к файлу переменных окружения. По умолчанию файлы находятся в `~/.local/share/delivest-mobile/signing/`. Храните их для установки следующих сборок с теми же тестовыми package.

## Отладка в Android Studio на Linux

Установите зависимости (`npm ci`) и Android SDK из раздела выше. Закройте уже запущенную Android Studio, чтобы новый процесс получил переменные профиля и ключа. Откройте существующий Gradle-проект:

```bash
scripts/open-android-studio.sh             # demo-a
scripts/open-android-studio.sh demo-b
```

Скрипт подготовит локальные тестовые ключи, проверит профиль и запустит Studio с `DELIVEST_PROFILE` и `DELIVEST_BUILD_TYPE=debug`. По умолчанию SDK ищется в `$HOME/Android/Sdk`; при необходимости задайте `ANDROID_HOME` и `ANDROID_STUDIO_BIN` (путь к `bin/studio.sh`). После Gradle Sync выберите конфигурацию `app`, устройство или эмулятор и нажмите **Debug** (либо **Run**). Studio собирает и устанавливает debug-вариант из `android/`; JavaScript-бандл включён в сборку.

Для локального API запустите соответствующий сервер, передайте оба значения при открытии Studio и настройте ADB reverse для эмулятора:

```bash
adb reverse tcp:4006 tcp:4006
adb reverse tcp:8333 tcp:8333
DELIVEST_LOCAL_API_URL=http://127.0.0.1:4006 \
DELIVEST_LOCAL_REGISTRY_APP_ID='UUID из админки' \
scripts/open-android-studio.sh demo-a
```

`DELIVEST_LOCAL_REGISTRY_APP_ID` берите из публичной регистрации приложения в админке; локальные значения предназначены для тестового debug-профиля.

## Добавить профиль

Возьмите за пример `profiles/demo-a.json`. Укажите отдельные `appId` и `android.applicationId`, HTTPS API, домен ссылок, идентификатор push-проекта, название, версию, цвета и два PNG. Тестовые Android package имеют суффикс `.test`. Поле `android.signingKeyRef` указывает на переменную `DELIVEST_<ИМЯ>_KEYSTORE` с абсолютным путём к ключу. Пароли подаются через `DELIVEST_<ИМЯ>_STORE_PASSWORD` и `DELIVEST_<ИМЯ>_KEY_PASSWORD`. Храните значения в защищённом хранилище релизного контура.

Для release укажите UUID публичной регистрации в поле `registryAppId` и передайте фактически опубликованный код для того же package через `DELIVEST_PUBLISHED_VERSION_CODE`. Для первой публикации используйте `0`. Код в профиле должен быть больше этого значения.

Для проверки профиля до Gradle запустите `npm run android -- <профиль> validate`. Для проверки кода и ошибок профиля используйте `npm run typecheck` и `npm test`.

## Локальная витрина этапа 3

В тестовом профиле поле `registryAppId` связывает сборку с публичной записью из админки Delivest. Профиль хранит HTTPS API. Для эмулятора можно переопределить адрес только в тестовой debug-сборке:

```bash
adb reverse tcp:4006 tcp:4006
adb reverse tcp:8333 tcp:8333
DELIVEST_LOCAL_API_URL=http://127.0.0.1:4006 \
DELIVEST_LOCAL_REGISTRY_APP_ID='UUID из админки' \
npm run android -- demo-a debug
```

Для локальной приёмки используются demo API на 4006, веб-витрина на 3006 и хранилище изображений на 8333. Эмуляторный режим использует loopback и оставляет SDK RuStore выключенным.

## Доставка и самовывоз

Используйте тот же зарегистрированный debug-профиль. После входа откройте выбор получения над меню. Для доставки начните вводить улицу и дом, выберите сохранённый адрес или укажите точку на карте. Кнопка «Моё местоположение» запрашивает доступ к геопозиции. При отказе можно вернуться к ручному вводу.

Сверяйте веб и Android на одном филиале, адресе и сумме корзины. Серверный расчёт определяет зону, минимальную сумму, стоимость, порог бесплатной доставки и срок. Для самовывоза выберите точку и время. При смене филиала или способа получения проверьте список изменений корзины. Для проверки исчезнувшего интервала поставьте филиал на паузу в админке между выбором времени и подтверждением.

## Диагностика этапа 2

Добавьте `DELIVEST_STAGE_DIAGNOSTICS=1` перед командой сборки тестового debug-профиля. Диагностический экран проверяет capabilities, вход, корзину, сохранение исходной операции и повтор checkout. Серверный вызов провайдера проверяется локальной заглушкой, а Android-ссылку можно передать приложению через ADB. Публичный App Links, реальный банк и доставка RuStore проверяются на этапе 8.
