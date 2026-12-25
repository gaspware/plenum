#!/bin/sh
# Applies the sandbox rules (sandbox/firewall.sh) where Docker runs: on Linux this computer, with
# Docker Desktop its virtual machine. runner.mjs runs it in a container on the host's network.
set -eu
# Docker writes its chains with one of the two iptables, and rules in the other would do nothing.
for variant in nft legacy; do
  if "iptables-$variant" -n -L DOCKER-USER >/dev/null 2>&1; then
    mkdir -p /tmp/bin
    ln -sf "$(command -v "iptables-$variant")" /tmp/bin/iptables
    ln -sf "$(command -v "ip6tables-$variant")" /tmp/bin/ip6tables
    PATH="/tmp/bin:$PATH" exec sh "$(dirname "$0")/sandbox-firewall.sh"
  fi
done
echo "Docker's DOCKER-USER chain was not found. Rootless Docker and Podman are not supported." >&2
exit 1
