FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl git python3 python3-pip python3-venv ripgrep unzip \
  && rm -rf /var/lib/apt/lists/*
COPY fsop.mjs /usr/local/lib/plenum/fsop.mjs
# A new volume copies this ownership.
RUN mkdir /workspace && chown node:node /workspace
USER node
WORKDIR /workspace
CMD ["sleep", "infinity"]
