"use client";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { dataBR } from "../_dados";

// Busca por CPF, telefone ou nome em tudo do revisional (clientes, propostas, conversas e contratos).
const TIPO: Record<string, { icone: string; rotulo: string }> = {
  cliente: { icone: "👤", rotulo: "Cliente" }, proposta: { icone: "📨", rotulo: "Proposta" },
  conversa: { icone: "💬", rotulo: "Conversa" }, contrato: { icone: "✍️", rotulo: "Contrato" },
};

export default function BuscaGeral({ ws, ir }: { ws: string; ir: (aba: string, alvo?: any) => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ resultados: any[]; repetido: any[] } | null>(null);
  const [aberto, setAberto] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const termo = q.trim();
    const digitos = termo.replace(/\D/g, "");
    if (!ws || (digitos.length < 8 && termo.length < 3)) { setRes(null); return; }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBuscando(true);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const r = await fetch(`/api/revisional/busca?workspace=${encodeURIComponent(ws)}&q=${encodeURIComponent(termo)}`, { cache: "no-store", headers: session ? { Authorization: `Bearer ${session.access_token}` } : {} });
        const j = await r.json().catch(() => ({}));
        if (n === seq.current) { setRes({ resultados: j.resultados || [], repetido: j.repetido || [] }); setAberto(true); }
      } finally { if (n === seq.current) setBuscando(false); }
    }, 350);
    return () => clearTimeout(t);
  }, [q, ws]);

  const abrir = (x: any) => {
    setAberto(false);
    if (x.tipo === "cliente") ir("contratos", { contratoId: x.id });
    else if (x.tipo === "contrato" && x.venda) ir("vendas", { contratoId: x.venda });
    else if (x.tipo === "conversa") window.open(`/chatbot?numero=${encodeURIComponent(x.numero)}`, "_blank");
    else if (x.tipo === "proposta") window.open("/crm/propostas-revisional", "_blank");
  };

  return (
    <div style={{ position: "relative" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, background: "#FFFFFF", borderRadius: 16, padding: "0 14px", height: 46, boxShadow: "0 1px 2px rgba(16,24,40,.05), 0 10px 24px -18px rgba(16,24,40,.25)" }}>
        <span style={{ color: "#94A3B8", fontSize: 16 }}>⌕</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => res && setAberto(true)}
          placeholder="Buscar em tudo: CPF, telefone ou nome do cliente"
          style={{ flex: 1, border: 0, outline: "none", fontSize: 14, background: "transparent", color: "#0F172A", fontWeight: 600 }} />
        {buscando && <span style={{ fontSize: 12, color: "#94A3B8" }}>buscando…</span>}
        {q && <button onClick={() => { setQ(""); setRes(null); }} style={{ border: 0, background: "none", cursor: "pointer", color: "#94A3B8", fontSize: 16 }}>×</button>}
      </div>
      {aberto && res && (
        <>
          <div onClick={() => setAberto(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
          <div style={{ position: "absolute", top: 52, left: 0, right: 0, zIndex: 41, background: "#FFFFFF", borderRadius: 16, padding: 8, maxHeight: 440, overflowY: "auto", boxShadow: "0 2px 4px rgba(16,24,40,.06), 0 24px 48px -16px rgba(16,24,40,.3)" }}>
            {res.repetido.length > 0 && (
              <div style={{ margin: 4, padding: "9px 12px", borderRadius: 12, background: "#FFFBEB", color: "#92400E", fontSize: 12.5 }}>
                ⚠️ Esse cliente também está com: <b>{res.repetido.map((r) => r.vendedor).join(", ")}</b>. Combine antes de atender para não haver venda em dobro.
              </div>
            )}
            {res.resultados.length === 0 && !res.repetido.length && <div style={{ padding: 16, color: "#94A3B8", fontSize: 13, textAlign: "center" }}>Nada encontrado.</div>}
            {res.resultados.map((x) => (
              <button key={`${x.tipo}-${x.id}`} onClick={() => abrir(x)} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", border: 0, background: "none", textAlign: "left", padding: "9px 10px", borderRadius: 10, cursor: "pointer" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#F7FAF9")} onMouseLeave={(e) => (e.currentTarget.style.background = "none")}>
                <span style={{ width: 32, height: 32, borderRadius: 10, background: "var(--w-50)", display: "grid", placeItems: "center", flexShrink: 0 }}>{TIPO[x.tipo]?.icone}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13.5, fontWeight: 700, color: "#0F172A", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.titulo}</span>
                  <span style={{ display: "block", fontSize: 12, color: "#94A3B8" }}>{TIPO[x.tipo]?.rotulo} · {x.vendedor}{x.status ? ` · ${x.status}` : ""}{x.sub ? ` · ${x.sub}` : ""}</span>
                </span>
                <span style={{ fontSize: 11.5, color: "#94A3B8", whiteSpace: "nowrap" }}>{dataBR(String(x.quando || "").slice(0, 10))}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
