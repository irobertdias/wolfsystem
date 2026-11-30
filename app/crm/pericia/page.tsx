"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

// A Pré-Venda agora é uma aba do CRM Revisional. Este endereço antigo só redireciona.
export default function PericiaRedireciona() {
  const router = useRouter();
  useEffect(() => {
    try { localStorage.setItem("wolf_revisional_aba", "prevenda"); } catch {}
    router.replace("/crm/revisional");
  }, [router]);
  return <div style={{ padding: 48, textAlign: "center", color: "#94A3B8" }}>Abrindo a Pré-Venda…</div>;
}
