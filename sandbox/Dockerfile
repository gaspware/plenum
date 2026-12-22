FROM node:22-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential ca-certificates chromium-headless-shell curl fonts-liberation git python3 python3-pip python3-venv ripgrep unzip \
  # The browser draws without a GPU, so Mesa's drivers and LLVM (about 160 MB) can go.
  && dpkg --purge --force-depends libgl1-mesa-dri libllvm15 libz3-4 \
  && rm -rf /var/lib/apt/lists/*
COPY fsop.mjs browser.mjs /usr/local/lib/plenum/
# A new volume copies this ownership.
RUN mkdir /workspace && chown node:node /workspace
USER node
WORKDIR /workspace
CMD ["sleep", "infinity"]

# Optional editor (code-server), built only with SANDBOX_TARGET=ide.
FROM base AS ide
ARG CODE_SERVER_VERSION=4.151.0
USER root
RUN set -eu; arch="$(dpkg --print-architecture)"; \
  case "$arch" in \
    amd64) sum=91df6a8166151ff511b353a9e6b55eb07ac510c72f22d1ec2b6283e97a3bdd1a ;; \
    arm64) sum=c63a93feaf4f902ca3af7a0ce784777d0a0abbcfcf29376a722406696b75b4ef ;; \
    *) echo "No code-server for $arch" >&2; exit 1 ;; \
  esac; \
  curl -fsSL --retry 3 -o /tmp/code-server.tgz \
    "https://github.com/coder/code-server/releases/download/v${CODE_SERVER_VERSION}/code-server-${CODE_SERVER_VERSION}-linux-${arch}.tar.gz"; \
  echo "$sum  /tmp/code-server.tgz" | sha256sum -c -; \
  mkdir /usr/local/lib/code-server; \
  tar -xzf /tmp/code-server.tgz -C /usr/local/lib/code-server --strip-components=1 --no-same-owner; \
  rm /tmp/code-server.tgz; \
  ln -s /usr/local/lib/code-server/bin/code-server /usr/local/bin/code-server
USER node

# The default target: a build that names none gets the sandbox without the editor.
FROM base
