"use client";
// Notificações push do Wolf (celular e computador, mesmo com o navegador fechado).
import { supabase } from "./supabase";

/** Chave pública VAPID (a privada fica só no servidor do WhatsApp). */
export const VAPID_PUBLICA = "BLJkIvTVbm4sls5-jzIWtI5A2g_UiT6ANIc1URhjASudUQIEQm11Lpry6Vtw6eCzZnfreO9-Ijn2GzusZV5QipA";

export type EstadoPush = "indisponivel" | "iphone_instalar" | "bloqueado" | "desativado" | "ativo";

const ehIphone = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
const instaladoNaTela = () => typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true);

function chaveBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function estadoPush(): Promise<EstadoPush> {
  if (typeof window === "undefined") return "indisponivel";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return ehIphone() && !instaladoNaTela() ? "iphone_instalar" : "indisponivel";
  if (Notification.permission === "denied") return "bloqueado";
  if (Notification.permission !== "granted") return "desativado";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub ? "ativo" : "desativado";
}

async function enviarInscricao(workspaceId: string, sub: PushSubscription | null, metodo: "POST" | "DELETE") {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token || !sub) return;
  await fetch("/api/push/inscrever", {
    method: metodo, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ workspaceId, inscricao: sub.toJSON(), aparelho: navigator.userAgent.slice(0, 160) }),
  });
}

/** Pede permissão, registra o service worker e grava a inscrição deste aparelho. */
export async function ativarPush(workspaceId: string): Promise<EstadoPush> {
  const atual = await estadoPush();
  if (atual === "indisponivel" || atual === "iphone_instalar") return atual;
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return perm === "denied" ? "bloqueado" : "desativado";
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBytes(VAPID_PUBLICA) }));
  await enviarInscricao(workspaceId, sub, "POST");
  return "ativo";
}

export async function desativarPush(workspaceId: string): Promise<EstadoPush> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await enviarInscricao(workspaceId, sub, "DELETE"); await sub.unsubscribe(); }
  return "desativado";
}

/** Já autorizado: renova a inscrição em silêncio (ela pode mudar com o tempo). */
export async function renovarPush(workspaceId: string) {
  try {
    if ((await estadoPush()) !== "ativo") return;
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    const sub = await reg.pushManager.getSubscription();
    await enviarInscricao(workspaceId, sub, "POST");
  } catch {}
}
