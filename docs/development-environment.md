# Окружение разработки Delivest Android

Проверено 2 декабря 2026 года на Fedora 45 x86_64 с мобильной веткой `codex/mobile-stage-seven` (`c120a6c`). Порядок сборки и описание профилей в [README](../README.md), версии серверных репозиториев и демоданные этапа 7 в [HANDOFF](../HANDOFF.md).

## Что установить на втором компьютере

| Компонент | Версия или назначение |
| --- | --- |
| Git, Node.js и npm | Node.js от 22.11, проверены 22.23.1 и npm 10.9.8. Зависимости приложения устанавливаются через `npm ci`. |
| Android Studio и JDK | Studio Rabbit 2, сборка `AI-262.10968.63.2622.17032966`. CLI-сборка проверена с OpenJDK 25.0.5. Открывать каталог `android/`. |
| Android SDK | Через SDK Manager установить Platform 37.0, Build Tools 37.0.0, Platform-Tools, Emulator, NDK 27.1.12297006 и CMake 3.22.1. Проверены Platform-Tools 37.0.3 и Emulator 37.3.10.0. |
| Gradle и React Native | Gradle 9.4.1 через `android/gradlew`, React Native 0.88.1 из lockfile. |
| Эмулятор | AVD `Medium_Phone_API_37.0` с Android 17, Google Play и образом x86_64. На этой Fedora запустился с программной графикой и отключённым Vulkan. |
| Серверный демостенд | Docker и Docker Compose. Проверены Docker 29.10.0 и Compose 5.8.0. Для серверного репозитория проверить `server/.tool-versions` (Erlang 28.4.2 и Elixir 1.19.5 на этой версии). Для веб-сравнений используется pnpm 11.25.0. |
| Инструменты Codex | Codebase Memory для навигации по репозиториям, Yaak для локального API, Context7 для документации, `gh` для GitHub, RTK для компактного вывода команд. На второй машине подключить их под своим профилем. |

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$HOME/.local/bin:$ANDROID_HOME/platform-tools:$PATH"
npm ci
```

Для старта уже созданного AVD с графическими параметрами, проверенными на Fedora:

```bash
"$ANDROID_HOME/emulator/emulator" -avd Medium_Phone_API_37.0 -gpu software -feature -Vulkan
```

## Инструменты, добавленные 2 декабря

Скачаны официальные архивы. Установка в домашний каталог подходит для Linux x86_64 и выполняется от обычного пользователя. Инструменты запускаются по запросу.

| Инструмент | Файл и версия | SHA-256 архива |
| --- | --- | --- |
| scrcpy для управления экраном Android и записи приёмки | [scrcpy 5.0.1 для Linux x86_64](https://github.com/Genymobile/scrcpy/releases/tag/v5.0.1), архив `scrcpy-linux-x86_64-v5.0.1.tar.gz` | `9f969d30cc574816077edecda65719c1c70b0aee1df1ba5fa00779ac07b8fd6e` |
| Maestro CLI для сценариев интерфейса | [Maestro CLI 2.13.0](https://github.com/mobile-dev-inc/Maestro/releases/tag/cli-2.13.0), архив `maestro.zip` | `ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff` |

После сверки архивов через `sha256sum` распаковать их в отдельном каталоге загрузок, затем выполнить:

```bash
mkdir -p "$HOME/.local/bin" "$HOME/.local/opt"
tar -xzf scrcpy-linux-x86_64-v5.0.1.tar.gz
unzip maestro.zip
mv scrcpy-linux-x86_64-v5.0.1 "$HOME/.local/opt/scrcpy-5.0.1"
mv maestro "$HOME/.local/opt/maestro-2.13.0"
ln -s "$HOME/.local/opt/scrcpy-5.0.1/scrcpy" "$HOME/.local/bin/scrcpy"
ln -s "$HOME/.local/opt/maestro-2.13.0/bin/maestro" "$HOME/.local/bin/maestro"
scrcpy --version
MAESTRO_CLI_NO_ANALYTICS=1 maestro --version
adb devices -l
```

Для телефона включить USB-отладку, подтвердить подключение и взять его серийный номер из `adb devices -l`. Для скринкаста использовать `scrcpy --serial <серийный-номер> --no-audio`. Maestro запускает локальные сценарии через `maestro --device <серийный-номер> test <файл.yaml>`.

На эмуляторе API 37 `scrcpy --list-displays` обнаружил дисплей 1080 × 2400. Там же прошла проверка Maestro 2.13.0 с `appId: ru.delivest.demoa.test` и шагом `assertVisible: "Меню"` при открытой витрине. Подключение физического телефона ещё предстоит проверить.

## Сборка для локального API

Нужен демостенд с Android API этапа 7 и тестовой регистрацией `ru.delivest.demoa.test`. Версии сервера указаны в [HANDOFF](../HANDOFF.md). На этой машине API слушает `127.0.0.1:4007`, а хранилище изображений — `127.0.0.1:8333`. В APK используется порт 4006 внутри эмулятора. Значение `registry_app_id` взять из Android-регистрации на своём стенде.

```bash
serial="emulator-5554"  # Сверить через adb devices -l
registry_app_id="<UUID тестовой регистрации>"
source "$(scripts/prepare-demo-signing.sh)"
adb -s "$serial" reverse tcp:4006 tcp:4007
adb -s "$serial" reverse tcp:8333 tcp:8333
DELIVEST_LOCAL_API_URL=http://127.0.0.1:4006 \
DELIVEST_LOCAL_REGISTRY_APP_ID="$registry_app_id" \
npm run android -- demo-a debug
adb -s "$serial" install -r artifacts/demo-a/debug/demo-a-debug.apk
adb -s "$serial" shell am start -n ru.delivest.demoa.test/ru.delivest.mobile.MainActivity
```

На другом компьютере тестовые ключи генерируются локально. Для установки поверх ранее подписанной сборки нужен исходный тестовый ключ и его пароль из защищённого хранилища. Хранить ключи и пароли вне репозитория. При проверке интерфейса использовать локальный тестовый аккаунт. Для релизной приёмки руководствоваться [этапом 8 в ТЗ](https://app.notion.com/p/42931ec95e448118bf6fe6c3e1c7860f).
