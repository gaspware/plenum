function positive(value: string | undefined, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function sandboxConfig(env: Record<string, string | undefined> = process.env) {
  return {
    dockerHost: env.DOCKER_HOST || "tcp://socket-proxy:2375",
    image: env.SANDBOX_IMAGE || "plenum-sandbox:latest",
    memoryBytes: Math.round(positive(env.SANDBOX_MEMORY_MB, 2048) * 1024 * 1024),
    nanoCpus: Math.round(positive(env.SANDBOX_CPUS, 2) * 1e9),
    // The socket proxy drops a silent connection after 10 minutes.
    commandTimeoutSeconds: Math.min(positive(env.SANDBOX_COMMAND_TIMEOUT_SECONDS, 600), 600),
  };
}

export type SandboxConfig = ReturnType<typeof sandboxConfig>;
