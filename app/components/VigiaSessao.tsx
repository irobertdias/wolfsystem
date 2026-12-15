"use client";
import { useEffect } from "react";
import { supabase } from "../lib/supabase";

// 🔐 Sessão encerrada em outro lugar (ex.: a senha foi trocada noutro aparelho):
// confere a cada minuto e ao voltar pra aba; se o servidor recusar a sessão, sai.
// Erro de rede não desloga (só 401/403 do servidor de login).
export default function VigiaSessao() {
  useEffect(() => {
    let saindo = false;
    const sair = async () => {
      if (saindo) return;
      saindo = true;
      try { sessionStorage.removeItem("wolf_sessao_validada"); } catch {}
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      await fetch("/api/session", { method: "DELETE" }).catch(() => undefined);
      window.location.href = "/login?sessao=encerrada";
    };
    const conferir = async () => {
      if (saindo || document.visibilityState === "hidden") return;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return; // saiu por conta própria: a tela de sair já redireciona
      const { error } = await supabase.auth.getUser();
      const status = (error as { status?: number } | null)?.status;
      if (error && (status === 401 || status === 403)) await sair();
    };
    const intervalo = setInterval(conferir, 60_000);
    const aoVoltar = () => { if (document.visibilityState === "visible") conferir(); };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => {
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, []);
  return null;
}
