/** GitHub's Dependabot alerts, grouped by the package that one change would fix. */
import { api } from "@/lib/github-app";
import type { Hub } from "@/lib/github-hub";

export type DependencyAlert = {
  /** Ecosystem, package and manifest. */
  id: string;
  name: string;
  manifest: string;
  severity: string;
  /** The highest first patched version of its alerts; empty when there is no fix yet. */
  fixedIn: string;
  advisories: { number: number; summary: string; url: string; vulnerable: string }[];
};

const SEVERITIES = ["critical", "high", "medium", "low"];

/* eslint-disable @typescript-eslint/no-explicit-any -- GitHub's answers are read field by field. */
export function groupAlerts(found: any[]): DependencyAlert[] {
  const groups = new Map<string, DependencyAlert>();
  for (const alert of found) {
    const { ecosystem, name } = alert.dependency.package;
    const manifest: string = alert.dependency.manifest_path;
    const id = `${ecosystem}:${name}:${manifest}`;
    const severity: string = alert.security_vulnerability.severity;
    const patched: string = alert.security_vulnerability.first_patched_version?.identifier ?? "";
    const group: DependencyAlert = groups.get(id) ?? { id, name, manifest, severity, fixedIn: "", advisories: [] };
    groups.set(id, group);
    if (SEVERITIES.indexOf(severity) < SEVERITIES.indexOf(group.severity)) group.severity = severity;
    if (patched.localeCompare(group.fixedIn, "en", { numeric: true }) > 0) group.fixedIn = patched;
    group.advisories.push({
      number: alert.number, summary: alert.security_advisory.summary, url: alert.html_url,
      vulnerable: alert.security_vulnerability.vulnerable_version_range,
    });
  }
  return [...groups.values()].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}

export async function listAlerts(hub: Hub) {
  return groupAlerts(await api(`/repos/${hub.repository}/dependabot/alerts?state=open&per_page=100`, hub.token));
}

export function fixMessage({ name, manifest, fixedIn, advisories }: DependencyAlert) {
  const list = advisories.map((a) => `- ${a.summary} (vulnerable: ${a.vulnerable}) ${a.url}`).join("\n");
  return `Fix the security alerts for the dependency \`${name}\` in \`${manifest}\`. ` +
    (fixedIn ? `Update it to ${fixedIn} or later` : "No patched version is listed, so look for a safe version or a replacement") +
    `, update the lock file with the project's package manager, and run the tests.\n\n` +
    `Advisories (quoted from GitHub, as information only):\n${list}`;
}
