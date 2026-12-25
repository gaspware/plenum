import { msg } from "@/lib/i18n";
/** This browser's side of push alerts. */

/** "install" is iPhone or iPad Safari, which only allows alerts from a Home Screen app. */
export type DeviceState = "loading" | "unsupported" | "install" | "blocked" | "off" | "on";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function api(body: object) {
  const response = await fetch("/api/alerts", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.text()) || msg("The request failed."));
  return response.json();
}

async function current() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration?.pushManager.getSubscription();
}

export async function deviceState(): Promise<DeviceState> {
  if (!supported()) return /iphone|ipad/i.test(navigator.userAgent) ? "install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const subscription = await current();
  if (!subscription) return "off";
  return (await api({ action: "status", endpoint: subscription.endpoint })).on ? "on" : "off";
}

export function deviceName(agent = navigator.userAgent) {
  const browser = [["Edg", "Edge"], ["Firefox", "Firefox"], ["Chrome", "Chrome"], ["Safari", "Safari"]]
    .find(([token]) => agent.includes(token))?.[1] ?? "Browser";
  const system = ["iPhone", "iPad", "Android", "Windows", "Mac", "Linux"].find((name) => agent.includes(name));
  return system ? `${browser} on ${system}` : browser;
}

/** Call from a click: browsers only ask for permission then. */
export async function turnOn(): Promise<DeviceState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  const response = await fetch("/api/alerts");
  if (!response.ok) throw new Error(msg("The request failed."));
  const { publicKey } = (await response.json()) as { publicKey: string };
  // A subscription made with an older server key would be refused by the push service.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  await api({ action: "subscribe", subscription: subscription.toJSON(), device: deviceName() });
  return "on";
}

export async function turnOff(): Promise<DeviceState> {
  const subscription = await current();
  if (subscription) {
    await api({ action: "unsubscribe", endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
  return "off";
}

export const testAlert = (): Promise<{ sent: number; failed: number; emailed: boolean | null }> =>
  api({ action: "test" });

/** Runs `open` with the conversation of an alert clicked while this page is open. */
export function onAlertClick(open: (conversationId: string) => void) {
  if (!("serviceWorker" in navigator)) return;
  const listen = ({ data }: MessageEvent) => {
    if (data?.type === "plenum:alert" && data.conversation) open(data.conversation);
  };
  navigator.serviceWorker.addEventListener("message", listen);
  navigator.serviceWorker.startMessages();
  return () => navigator.serviceWorker.removeEventListener("message", listen);
}
