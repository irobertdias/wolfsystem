"use client";

import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { percentuaisIA, type ResumoIA } from "../../lib/resumo-ia";

type Atalho = "hoje" | "7dias" | "mes" | "tudo";
type Periodo = { atalho: Atalho | null; de: string; ate: string };

const ATALHOS: Array<{ chave: Atalho; nome: string }> = [
  { chave: "hoje", nome: "Hoje" },
  { chave: "7dias", nome: "7 dias" },
  { chave: "mes", nome: "Este mês" },
  { chave: "tudo", nome: "Tudo" },
];

// Data de Brasília em AAAA-MM-DD, igual para quem abre de qualquer fuso.
const diaBrasilia = (diasAtras = 0) => new Date(Date.now() - (3 * 3600 + diasAtras * 86400) * 1000).toISOString().slice(0, 10);

function periodoDoAtalho(atalho: Atalho): Periodo {
  const hoje = diaBrasilia();
  if (atalho === "tudo") return { atalho, de: "", ate: "" };
  if (atalho === "7dias") return { atalho, de: diaBrasilia(6), ate: hoje };
  if (atalho === "mes") return { atalho, de: hoje.slice(0, 8) + "01", ate: hoje };
  return { atalho, de: hoje, ate: hoje };
}

const num = (v: number) => v.toLocaleString("pt-BR");
const parte = (v: number, total: number) => (total ? `${((v / total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : "0%");

async function buscarResumo(wsId: string, p: Periodo, sinal: AbortSignal): Promise<ResumoIA> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Entre de novo no sistema para ver o resumo.");
  const q = new URLSearchParams({ workspaceId: wsId });
  if (p.de) q.set("de", p.de);
  if (p.ate) q.set("ate", p.ate);
  const r = await fetch(`/api/workspace/resumo-ia?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: sinal });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.success) throw new Error(j?.error || "Não foi possível montar o resumo da IA.");
  return j.resumo;
}

export default function ResumoIACard({ wsId }: { wsId: string }) {
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoAtalho("mes"));
  const [tentativa, setTentativa] = useState(0);
  const pedido = `${wsId}|${periodo.de}|${periodo.ate}|${tentativa}`;
  // O resultado guarda a qual pedido pertence: trocar o período nunca mostra o número do anterior.
  const [resposta, setResposta] = useState<{ pedido: string; resumo?: ResumoIA; erro?: string } | null>(null);

  useEffect(() => {
    const controle = new AbortController();
    buscarResumo(wsId, periodo, controle.signal)
      .then((resumo) => { if (!controle.signal.aborted) setResposta({ pedido, resumo }); })
      .catch((e) => { if (!controle.signal.aborted) setResposta({ pedido, erro: e instanceof Error ? e.message : "Não foi possível montar o resumo da IA." }); });
    return () => controle.abort();
  }, [wsId, periodo, pedido]);

  const atual = resposta?.pedido === pedido ? resposta : null;
  const r = atual?.resumo;
  const p = r && percentuaisIA(r);
  const mudarData = (campo: "de" | "ate", valor: string) => setPeriodo((p) => {
    const novo = { ...p, [campo]: valor, atalho: null };
    if (novo.de && novo.ate && novo.de > novo.ate) return { ...novo, de: valor, ate: valor };
    return novo;
  });

  return (
    <section aria-label="Resumo da IA" aria-busy={!atual} style={{ background: "#FFFFFF", borderRadius: 20, boxShadow: "0 1px 2px rgba(16,24,40,.04), 0 12px 32px -14px rgba(16,24,40,.12)", padding: "22px 24px", marginTop: 22 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <div>
          <h2 style={{ color: "#0F172A", fontSize: 17, fontWeight: 800, margin: 0 }}>Resumo da IA</h2>
          <p style={{ color: "#64748B", fontSize: 13, margin: "3px 0 0" }}>Clientes que chegaram no período e onde cada um está agora.</p>
        </div>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 4, background: "#F3F6F5", padding: 4, borderRadius: 12 }}>
            {ATALHOS.map((a) => {
              const ativo = periodo.atalho === a.chave;
              return <button key={a.chave} type="button" aria-pressed={ativo} onClick={() => setPeriodo(periodoDoAtalho(a.chave))} style={{ border: 0, background: ativo ? "#FFFFFF" : "transparent", borderRadius: 9, padding: "7px 13px", fontSize: 13, fontWeight: ativo ? 700 : 600, color: ativo ? "#0F172A" : "#64748B", cursor: "pointer", boxShadow: ativo ? "0 1px 3px rgba(16,24,40,.1)" : "none" }}>{a.nome}</button>;
            })}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#64748B", fontSize: 13, fontWeight: 600 }}>
            <input type="date" aria-label="De" value={periodo.de} onChange={(e) => mudarData("de", e.target.value)} style={campoData} />
            até
            <input type="date" aria-label="Até" value={periodo.ate} onChange={(e) => mudarData("ate", e.target.value)} style={campoData} />
          </div>
        </div>
      </div>

      {atual?.erro ? (
        <div role="alert" style={{ padding: "22px 0", color: "#B91C1C", fontSize: 13.5, fontWeight: 600 }}>
          {atual.erro}{" "}
          <button type="button" onClick={() => setTentativa((t) => t + 1)} style={{ border: 0, background: "transparent", color: "var(--w-700)", fontSize: 13.5, fontWeight: 700, cursor: "pointer", padding: 0 }}>Tentar de novo</button>
        </div>
      ) : (
        <>
          <div style={grade}>
            <Numero nome="Total de leads" valor={r?.leads} cor="#0F172A" nota="clientes únicos" />
            <Numero nome="Viraram venda" valor={r?.vendas} cor="#059669" nota={r && `${parte(r.vendas, r.leads)} dos leads`} />
            <Numero nome="Sem disponibilidade" valor={r?.semDisponibilidade} cor="#dc2626" nota={r && `${parte(r.semDisponibilidade, r.leads)} dos leads`} />
            <Numero nome="Transferidos pra humano" valor={r?.humano} cor="#2563eb" nota={r && `${parte(r.humano, r.leads)} dos leads`} />
            <Numero nome="Outros" valor={r?.outros} cor="#94A3B8" nota="com a IA ou encerrados" />
          </div>
          <div style={{ ...grade, marginTop: 12 }}>
            <Numero nome="Conversão em venda" valor={p?.conversao} cor="#059669" nota="leads que viraram venda" destaque />
            <Numero nome="Conversão em contrato" valor={p?.contratoGerado} cor="#059669" nota="contrato gerado sobre os leads" destaque />
            <Numero nome="Sem viabilidade" valor={p?.semViabilidade} cor="#dc2626" nota={p && `${num(p.totalSemViabilidade)}, na conversa e no BKO`} destaque />
          </div>
          <h3 style={{ color: "#0F172A", fontSize: 14, fontWeight: 800, margin: "20px 0 10px" }}>
            Do que virou venda{r ? ` (${num(r.pedidos.total)} ${r.pedidos.total === 1 ? "pedido" : "pedidos"})` : ""}
          </h3>
          <div style={grade}>
            <Numero nome="Contrato gerado" valor={r?.pedidos.gerado} cor="#059669" nota={r && `${parte(r.pedidos.gerado, r.pedidos.total)} dos pedidos`} />
            <Numero nome="CPF aprovado" valor={r?.pedidos.aprovado} cor="#f59e0b" nota="falta gerar o contrato" />
            <Numero nome="Reprovado" valor={r?.pedidos.reprovado} cor="#dc2626" nota={r && `${parte(r.pedidos.reprovado, r.pedidos.total)} dos pedidos`} />
            <Numero nome="Sem disponibilidade" valor={r?.pedidos.semDisponibilidade} cor="#7f1d1d" nota="visto pelo BKO" />
            <Numero nome="Aguardando auditoria" valor={r?.pedidos.auditoria} cor="#64748B" nota="esperando o BKO" />
            {!!r?.pedidos.outros && <Numero nome="Outras situações" valor={r.pedidos.outros} cor="#94A3B8" nota="canceladas e demais" />}
          </div>
        </>
      )}
    </section>
  );
}

const grade: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: 12 };
const campoData: React.CSSProperties = { border: "1px solid #E2E8F0", borderRadius: 10, padding: "7px 9px", fontSize: 13, color: "#0F172A", background: "#FFFFFF", fontFamily: "inherit" };

function Numero({ nome, valor, cor, nota, destaque }: { nome: string; valor?: number | string; cor: string; nota?: string; destaque?: boolean }) {
  return (
    <div style={{ background: destaque ? "var(--w-50)" : "#F7FAF9", borderRadius: 14, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: cor, flexShrink: 0 }} />
        <span style={{ color: "#64748B", fontSize: 12.5, fontWeight: 600 }}>{nome}</span>
      </div>
      <span style={{ color: valor === undefined ? "#CBD5E1" : "#0F172A", fontSize: 24, fontWeight: 800, letterSpacing: "-.02em" }}>{valor === undefined ? "..." : typeof valor === "number" ? num(valor) : valor}</span>
      <span style={{ color: "#94A3B8", fontSize: 12, fontWeight: 500, minHeight: 16 }}>{nota || ""}</span>
    </div>
  );
}
