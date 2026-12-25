#!/bin/sh
# Run as root on the Docker host, after Docker has started. Safe to run again.
# Sandbox bridges are named plnm*. They may reach the public internet only.
set -eu

iptables -N PLENUM-SANDBOX 2>/dev/null || true
iptables -F PLENUM-SANDBOX
# Between containers on one sandbox network: a sandbox and the egress proxy, where a project asks first.
# A host without the module must still get the rules below.
iptables -A PLENUM-SANDBOX -m physdev --physdev-is-bridged -j RETURN ||
  echo "No physdev match: projects that ask before new websites may not reach the egress service." >&2
# Private, carrier-grade NAT, link-local (cloud metadata), and reserved ranges.
for range in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 \
  192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4; do
  iptables -A PLENUM-SANDBOX -d "$range" -j DROP
done

# Forwarded traffic: other containers and private networks.
iptables -C DOCKER-USER -i plnm+ -j PLENUM-SANDBOX 2>/dev/null ||
  iptables -I DOCKER-USER -i plnm+ -j PLENUM-SANDBOX
# Traffic to the host itself, on any of its addresses.
iptables -C INPUT -i plnm+ -j DROP 2>/dev/null || iptables -I INPUT -i plnm+ -j DROP

# Sandboxes are IPv4 only.
if command -v ip6tables >/dev/null; then
  for chain in INPUT FORWARD; do
    ip6tables -C "$chain" -i plnm+ -j DROP 2>/dev/null || ip6tables -I "$chain" -i plnm+ -j DROP
  done
fi
