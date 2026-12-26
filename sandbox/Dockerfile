# PHP, built from the official image with the extensions applications usually need.
FROM php:8.4-cli-bookworm@sha256:eec8e51a94704052a2f2bee0eac0338b2b7c232428c0a6cc5f7d3374165de4bf AS php
COPY php-build.sh /tmp/
RUN sh /tmp/php-build.sh

# The other PHP versions that tests can run on, each with the same extensions.
FROM php:8.2-cli-bookworm@sha256:363158ab5813a7890dee5c8bacf43f2fba10d96fccf0237f7c25ad18b8a815c4 AS php82-build
COPY php-build.sh /tmp/
RUN sh /tmp/php-build.sh 8.2

FROM php:8.3-cli-bookworm@sha256:ce9d5d5e168cd2cc8348ae9d784e075bfe2a106f1755f0bb91064a22dd98db0a AS php83-build
COPY php-build.sh /tmp/
RUN sh /tmp/php-build.sh 8.3

FROM php:8.5-cli-bookworm@sha256:a46a30aa1caf32c10565e24aba8c311842c48befea929bfe8881f4aaa6dd056d AS php85-build
COPY php-build.sh /tmp/
RUN sh /tmp/php-build.sh 8.5

# The Docker client, for projects with Docker turned on. The daemon runs beside the sandbox.
FROM docker:29-cli@sha256:cc8dfc3346c62e18fef4a763004e6a4a09edbe23c2796b5a531bc416fea27439 AS docker

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
# Android builds are optional, see below. Its JDK comes now: the purge further down leaves apt unable to install.
ARG ANDROID
# The second half of the list is what PHP loads, and clients for the services a project can add.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential ca-certificates chromium-headless-shell curl fonts-liberation git python3 python3-pip python3-venv ripgrep unzip \
    libargon2-1 libcurl4 libfreetype6 libicu72 libjpeg62-turbo libonig5 libpng16-16 libpq5 libreadline8 libsodium23 libsqlite3-0 libwebp7 libxml2 libzip4 \
    mariadb-client postgresql-client redis-tools \
    $([ "$ANDROID" = "1" ] && echo openjdk-17-jdk-headless zip) \
  # The browser draws without a GPU, so Mesa's drivers and LLVM (about 160 MB) can go.
  && dpkg --purge --force-depends libgl1-mesa-dri libllvm15 libz3-4 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=php /usr/local/bin/php /usr/local/bin/
COPY --from=php /usr/local/lib/php /usr/local/lib/php
COPY --from=php /usr/local/etc/php /usr/local/etc/php
# Their extension folders differ by version, so they sit beside 8.4's. `php-each` picks one.
COPY --from=php82-build /out/ /
COPY --from=php83-build /out/ /
COPY --from=php85-build /out/ /
RUN mkdir -p /opt/php/8.4/bin && ln -s /usr/local/bin/php /opt/php/8.4/bin/php
COPY --chmod=755 php-each.sh /usr/local/bin/php-each
COPY --from=composer:2.9@sha256:b09bccd91a78fe8a9ab4b33d707b862e8fe54fec17782e32683ad2a69c46867d /usr/bin/composer /usr/local/bin/composer
COPY --from=docker /usr/local/bin/docker /usr/local/bin/
COPY --from=docker /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins
# A project with its own image takes Plenum's tools from here, so ripgrep is among them.
RUN cp /usr/bin/rg /usr/local/bin/rg
COPY fsop.mjs browser.mjs claude-chat.mjs /usr/local/lib/plenum/
# The editor's code intelligence for TypeScript and Python, and axe-core for the accessibility check.
RUN npm install --prefix /usr/local/lib/plenum/ts --no-audit --no-fund typescript@7.1.2 pyright@1.1.414 axe-core@4.14.1 && npm cache clean --force
# Office Scripts: Microsoft's ExcelScript types (MIT), pinned, for `office-check`.
COPY office-globals.dts /usr/local/lib/plenum/office-globals.d.ts
COPY office-check.sh /usr/local/bin/office-check
RUN curl -fsSL -o /usr/local/lib/plenum/office-scripts.d.ts https://raw.githubusercontent.com/OfficeDev/office-scripts-docs-reference/62ece5e91853e28c8266f1c0ab307032ddceef8f/generate-docs/script-inputs/office-scripts-docs.d.ts \
  && echo "76e9d9bb7bed539185ef8e92f91000c042fb1731f7f6d449f5d207b5d2542eaf  /usr/local/lib/plenum/office-scripts.d.ts" | sha256sum -c - \
  && chmod 644 /usr/local/lib/plenum/office-scripts.d.ts
# Claude Code, only when the operator asks for it. The published package, unmodified.
ARG CLAUDE_CODE
RUN if [ "$CLAUDE_CODE" = "1" ]; then npm install -g --no-audit --no-fund @anthropic-ai/claude-code@2.1.356 && npm cache clean --force; fi
# Other terminal agents, only those the operator names: codex, vibe, lumo, opencode, copilot. Published releases, unmodified.
ARG TERMINAL_AGENTS
RUN set -e; agents=" $(echo "$TERMINAL_AGENTS" | tr 'A-Z,' 'a-z ') "; \
  case "$agents" in *" codex "*) npm install -g --no-audit --no-fund @openai/codex@0.180.0 ;; esac; \
  case "$agents" in *" opencode "*) npm install -g --no-audit --no-fund opencode-ai@1.19.6 ;; esac; \
  case "$agents" in *" copilot "*) npm install -g --no-audit --no-fund @github/copilot@1.0.129 ;; esac; \
  case "$agents" in *" lumo "*) \
    case "$(dpkg --print-architecture)" in \
      amd64) arch=x86_64; sum=cd028831e78d2b9b7989f31078fe43cd9a105c22c0589266bccf1afccc02ba45 ;; \
      arm64) arch=aarch64; sum=aa122b0b75180e68f39d624b440e87f2009a49e67c3c064a412fa5c02cc1eac1 ;; \
      *) echo "Lumo Code has no build for this processor" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/lumo.tar.gz "https://lumo.protondownload.com/code/0.6.10/lumo-$arch-unknown-linux-musl.tar.gz"; \
    echo "$sum  /tmp/lumo.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/lumo.tar.gz -C /usr/local/bin lumo; rm /tmp/lumo.tar.gz ;; esac; \
  case "$agents" in *" vibe "*) \
    pip install --break-system-packages --no-cache-dir uv==0.14.0; \
    UV_TOOL_DIR=/opt/uv/tools UV_PYTHON_INSTALL_DIR=/opt/uv/python UV_TOOL_BIN_DIR=/usr/local/bin \
      uv tool install --no-cache --python 3.13 mistral-vibe==3.2.9 ;; esac; \
  npm cache clean --force
# The Android SDK and a JDK, only when the operator asks for them: several gigabytes, x86-64 only.
# Building with it accepts Google's Android SDK License. Gradle fetches whatever else a project asks for.
ENV ANDROID_HOME=/opt/android-sdk
RUN set -e; [ "$ANDROID" = "1" ] || exit 0; \
  curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip; \
  echo "c71a5ad028f8cd0ed744b0876beb0007f93d082a7ba3e215685bb2b6420da9d3  /tmp/tools.zip" | sha256sum -c -; \
  mkdir -p $ANDROID_HOME/cmdline-tools; unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools; \
  mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest; rm /tmp/tools.zip; \
  yes | $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager --licenses > /dev/null; \
  $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0" "ndk;27.1.12297006" "cmake;3.22.1" > /dev/null; \
  ln -s $ANDROID_HOME/build-tools/36.0.0/apksigner $ANDROID_HOME/build-tools/36.0.0/zipalign /usr/local/bin/; \
  mkdir -p /home/node/.gradle; \
  printf '%s\n' org.gradle.jvmargs='-Xmx2g -XX:MaxMetaspaceSize=512m' org.gradle.daemon=false org.gradle.workers.max=2 \
    kotlin.compiler.execution.strategy=in-process reactNativeArchitectures=arm64-v8a > /home/node/.gradle/gradle.properties; \
  chown -R node:node /home/node/.gradle $ANDROID_HOME
COPY android-build.sh /usr/local/bin/android-build
COPY store-kit.mjs /usr/local/bin/store-kit
# Desktop programs and games, only when the operator asks for them: a virtual screen that the preview
# shows (noVNC), input and screenshots for the playtest agent, software OpenGL, and Godot.
COPY --chmod=755 window.sh /usr/local/bin/plenum-window
ARG GAMES
RUN set -e; if [ "$GAMES" = "1" ]; then \
    apt-get update; \
    apt-get install -y --no-install-recommends --fix-broken; \
    apt-get install -y --no-install-recommends xvfb xauth x11vnc novnc websockify xdotool imagemagick \
      libgl1 libgl1-mesa-dri libllvm15 libz3-4 libx11-6 libxcursor1 libxext6 libxi6 libxinerama1 libxrandr2 libxrender1 libfontconfig1; \
    rm -rf /var/lib/apt/lists/*; \
    printf '<meta http-equiv="refresh" content="0;url=vnc.html?autoconnect=1&resize=scale">' > /usr/share/novnc/index.html; \
    curl -fsSL -o /tmp/godot.zip https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_linux.x86_64.zip; \
    echo "df6cc1aa1dab73ae61bfe9607a4cbcd8e9d8312f1c2792bc7234c2c3bb3b8893  /tmp/godot.zip" | sha256sum -c -; \
    mkdir /opt/godot; unzip -q /tmp/godot.zip -d /opt/godot; rm /tmp/godot.zip; \
    ln -s /opt/godot/Godot_v4.8-stable_linux.x86_64 /usr/bin/godot; \
  fi
# Arduino and ESP32 firmware, only when the operator asks for it: several GB of compilers.
ARG HARDWARE
RUN set -e; if [ "$HARDWARE" = "1" ]; then \
    case "$(dpkg --print-architecture)" in \
      amd64) arch=64bit; sum=dfc19ec8da960ac5ab8b527a8964ce1ba9252b29bf025971c496efc3294f24c4 ;; \
      arm64) arch=ARM64; sum=99d1399218d0ff6979356c922a90758829537ca69835dc0cd85244cf6bb985c6 ;; \
      *) echo "arduino-cli has no build for this processor" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/arduino.tar.gz "https://github.com/arduino/arduino-cli/releases/download/v1.6.1/arduino-cli_1.6.1_Linux_$arch.tar.gz"; \
    echo "$sum  /tmp/arduino.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/arduino.tar.gz -C /usr/local/bin arduino-cli; \
    export ARDUINO_DIRECTORIES_DATA=/opt/arduino ARDUINO_DIRECTORIES_DOWNLOADS=/tmp/arduino \
      ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS=https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json; \
    arduino-cli core update-index; \
    arduino-cli core install arduino:avr@1.8.8 esp32:esp32@3.3.13; \
    rm -rf /tmp/arduino /tmp/arduino.tar.gz; \
    chown -R node:node /opt/arduino; \
  fi
ENV ARDUINO_DIRECTORIES_DATA=/opt/arduino ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS=https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
# Notebooks and charts, only when the operator asks for them.
ARG NOTEBOOKS
RUN if [ "$NOTEBOOKS" = "1" ]; then \
    pip install --break-system-packages --no-cache-dir \
      pandas==3.0.6 numpy==2.4.6 matplotlib==3.11.2 nbconvert==7.18.0 ipykernel==7.4.0; \
  fi
# A new volume copies this ownership.
RUN mkdir /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot \
  && chown node:node /workspace /home/node/.claude /home/node/.codex /home/node/.vibe /home/node/.opencode /home/node/.copilot
USER node
WORKDIR /workspace
CMD ["sleep", "infinity"]
# Lets automatic cleanup remove old builds of Plenum's images, and no one else's.
LABEL plenum.image=1
