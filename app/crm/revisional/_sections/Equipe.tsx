"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { Page, PageHeader, Stats, Stat, Table, Vazio, Btn, Modal, Field, Row, Pill, Banner, Card, inputSm, tdStyle, C } from "../../financeiro/_sections/_ui";
import { etapa, dataBR, brl } from "../_dados";

// ═══════════════════════════════════════════════════════════════════════
// Equipe (só dono, administrador e supervisor): vendas de hoje ao vivo por
// vendedor, a carteira de cada um ("ver como o vendedor") e transferir carteira.
// ═══════════════════════════════════════════════════════════════════════
async function api(url: string, init?: RequestInit) {
  const { data: { session } } = await supabase.auth.getSession();
  const r = await fetch(url, { ...init, cache: "no-store", headers: { ...(init?.headers || {}), ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Falha na consulta");
  return j;
}
const STATUS_PROP: Record<string, { l: string; c: string }> = {
  enviada: { l: "Enviada", c: C.slate }, visualizada: { l: "Cliente abriu", c: C.blue }, aceita: { l: "Aceita", c: C.green },
  recusada: { l: "Recusada", c: C.red }, expirada: { l: "Vencida", c: C.amber }, cancelada: { l: "Cancelada", c: C.slate },
};

export default function Equipe({ dados }: any) {
  const ws: string = dados?.wsId || "";
  const [d, setD] = useState<any>(null);
  const [erro, setErro] = useState("");
  const [ver, setVer] = useState<string | null>(null);
  const [transferir, setTransferir] = useState<string | null>(null);
  const [metas, setMetas] = useState(false);

  const carregar = useCallback(async () => {
    if (!ws) return;
    try { setD(await api(`/api/revisional/equipe?workspace=${encodeURIComponent(ws)}`)); setErro(""); } catch (e: any) { setErro(e.message); }
  }, [ws]);
  useEffect(() => { void carregar(); const t = setInterval(() => void carregar(), 60_000); return () => clearInterval(t); }, [carregar]);

  const tot = d?.total || { enviadas: 0, abertas: 0, aceitas: 0, assinados: 0 };
  const max = Math.max(1, ...(d?.vendedores || []).map((v: any) => v.enviadas));
  return (
    <Page>
      <PageHeader icone="👥" titulo="Equipe" subtitulo={`Vendas de hoje ao vivo, carteira de cada vendedor e transferência${d?.atualizado ? ` · atualizado às ${new Date(d.atualizado).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}`}
        acao={<div style={{ display: "flex", gap: 8 }}><Btn variante="ghost" onClick={() => setMetas(true)}>🎯 Metas do mês</Btn><Btn variante="ghost" onClick={() => void carregar()}>↻ Atualizar</Btn></div>} />
      {erro && <Banner tipo="warn">{erro}</Banner>}
      <Stats>
        <Stat label="Propostas enviadas hoje" valor={tot.enviadas} icone="📨" cor={C.blue} />
        <Stat label="Clientes que abriram hoje" valor={tot.abertas} icone="👀" cor={C.slate} />
        <Stat label="Aceites hoje" valor={tot.aceitas} icone="✅" cor={C.green} />
        <Stat label="Contratos assinados hoje" valor={tot.assinados} icone="✍️" cor={C.purple} />
      </Stats>
      <Table cols={[{ label: "Vendedor" }, { label: "Hoje" }, { label: "Aceites", align: "center" }, { label: "Assinados", align: "center" }, { label: "Mês × meta", align: "center" }, { label: "Clientes", align: "center" }, { label: "Conversas abertas", align: "center" }, { label: "", align: "right" }]}
        empty={!d ? <span style={{ color: "#94A3B8" }}>Carregando…</span> : !d.vendedores?.length ? <Vazio icone="👥" titulo="Nenhum usuário na equipe" sub="Cadastre os vendedores em Ajustes → Usuários." /> : undefined}>
        {(d?.vendedores || []).map((v: any, i: number) => (
          <tr key={v.email}>
            <td style={tdStyle}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 26, height: 26, borderRadius: 8, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 800, background: i < 3 && (v.aceitas + v.assinados) > 0 ? "#FEF3C7" : "#F1F5F4", color: i < 3 && (v.aceitas + v.assinados) > 0 ? "#92400E" : "#64748B" }}>{i < 3 && (v.aceitas + v.assinados) > 0 ? ["🥇", "🥈", "🥉"][i] : i + 1}</span>
                <div><div style={{ fontWeight: 700 }}>{v.nome || v.email}</div><div style={{ fontSize: 12, color: "#94A3B8" }}>{v.email}</div></div>
              </div>
            </td>
            <td style={{ ...tdStyle, minWidth: 170 }}>
              <div style={{ fontSize: 12.5, color: "#334155", marginBottom: 4 }}><b>{v.enviadas}</b> enviada{v.enviadas === 1 ? "" : "s"} · <b>{v.abertas}</b> aberta{v.abertas === 1 ? "" : "s"}</div>
              <div style={{ height: 6, borderRadius: 99, background: "#EEF2F1", overflow: "hidden" }}><div style={{ width: `${(v.enviadas / max) * 100}%`, height: "100%", background: "linear-gradient(90deg, var(--w-400, #34d399), var(--w-600))" }} /></div>
            </td>
            <td style={{ ...tdStyle, textAlign: "center", fontWeight: 800, color: v.aceitas ? C.green : "#CBD5E1" }}>{v.aceitas}</td>
            <td style={{ ...tdStyle, textAlign: "center", fontWeight: 800, color: v.assinados ? C.purple : "#CBD5E1" }}>{v.assinados}</td>
            <td style={{ ...tdStyle, textAlign: "center", whiteSpace: "nowrap" }}>{v.meta?.contratos ? <span title="Contratos assinados no mês × meta" style={{ fontWeight: 800, color: v.mes_assinados >= v.meta.contratos ? C.green : "#334155" }}>{v.mes_assinados}/{v.meta.contratos}{v.mes_assinados >= v.meta.contratos ? " 🎯" : ""}</span> : <span style={{ color: "#94A3B8" }}>{v.mes_assinados || 0}</span>}</td>
            <td style={{ ...tdStyle, textAlign: "center" }}>{v.clientes}</td>
            <td style={{ ...tdStyle, textAlign: "center" }}>{v.conversas}</td>
            <td style={{ ...tdStyle, textAlign: "right", whiteSpace: "nowrap" }}>
              <Btn variante="ghost" onClick={() => setVer(v.email)}>👁 Ver carteira</Btn>{" "}
              <Btn variante="ghost" onClick={() => setTransferir(v.email)}>⇄ Transferir</Btn>
            </td>
          </tr>
        ))}
      </Table>
      {metas && <Metas ws={ws} time={d?.vendedores || []} onClose={() => setMetas(false)} onFeito={() => { setMetas(false); void carregar(); }} />}
      {ver && <Carteira ws={ws} email={ver} onClose={() => setVer(null)} onTransferir={() => { setTransferir(ver); setVer(null); }} />}
      {transferir && <Transferir ws={ws} de={transferir} time={d?.vendedores || []} onClose={() => setTransferir(null)} onFeito={() => { setTransferir(null); void carregar(); }} />}
    </Page>
  );
}

function Carteira({ ws, email, onClose, onTransferir }: { ws: string; email: string; onClose: () => void; onTransferir: () => void }) {
  const [d, setD] = useState<any>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<"clientes" | "propostas" | "conversas">("clientes");
  useEffect(() => { api(`/api/revisional/equipe?workspace=${encodeURIComponent(ws)}&vendedor=${encodeURIComponent(email)}`).then(setD).catch((e) => setErro(e.message)); }, [ws, email]);
  const n = { clientes: d?.clientes?.length || 0, propostas: d?.propostas?.length || 0, conversas: d?.conversas?.length || 0 };
  return (
    <Modal titulo={`Carteira de ${d?.vendedor?.nome || email}`} onClose={onClose} maxWidth={900} footer={<><Btn variante="ghost" onClick={onClose}>Fechar</Btn><Btn onClick={onTransferir}>⇄ Transferir esta carteira</Btn></>}>
      <div style={{ fontSize: 12.5, color: "#64748B" }}>É o que este vendedor enxerga no sistema: os clientes dele, as propostas que ele mandou e as conversas abertas com ele.</div>
      {erro && <Banner tipo="warn">{erro}</Banner>}
      <div style={{ display: "flex", gap: 4, background: "#F3F6F5", borderRadius: 14, padding: 4 }}>
        {(["clientes", "propostas", "conversas"] as const).map((k) => (
          <button key={k} onClick={() => setAba(k)} style={{ border: 0, cursor: "pointer", borderRadius: 11, padding: "8px 12px", fontSize: 13, fontWeight: 800, background: aba === k ? "#FFFFFF" : "transparent", color: aba === k ? "var(--w-700)" : "#64748B" }}>
            {{ clientes: "Clientes", propostas: "Propostas", conversas: "Conversas abertas" }[k]} <span style={{ fontSize: 11, opacity: 0.7 }}>{n[k]}</span>
          </button>
        ))}
      </div>
      {!d ? <div style={{ color: "#94A3B8", padding: 16 }}>Carregando…</div> : aba === "clientes" ? (
        <Table cols={[{ label: "Cliente" }, { label: "Banco" }, { label: "Andamento" }, { label: "Atualizado" }]} empty={!n.clientes ? <Vazio icone="👤" titulo="Nenhum cliente" /> : undefined}>
          {d.clientes.map((c: any) => { const e = etapa(c.status_venda); return <tr key={c.id}><td style={tdStyle}><b>{c.nome}</b><div style={{ fontSize: 12, color: "#94A3B8" }}>{[c.cpf, c.telefone1].filter(Boolean).join(" · ")}</div></td><td style={tdStyle}>{c.operadora || "—"}</td><td style={tdStyle}><Pill texto={`${e.icone} ${e.label}`} cor={e.cor} /></td><td style={tdStyle}>{dataBR(String(c.updated_at || "").slice(0, 10))}</td></tr>; })}
        </Table>
      ) : aba === "propostas" ? (
        <Table cols={[{ label: "Proposta" }, { label: "Situação" }, { label: "Criada" }]} empty={!n.propostas ? <Vazio icone="📨" titulo="Nenhuma proposta" /> : undefined}>
          {d.propostas.map((p: any) => <tr key={p.id}><td style={tdStyle}><b>nº {p.numero} — {p.cliente_nome}</b><div style={{ fontSize: 12, color: "#94A3B8" }}>{p.cliente_telefone}</div></td><td style={tdStyle}><Pill texto={STATUS_PROP[p.status]?.l || p.status} cor={STATUS_PROP[p.status]?.c || C.slate} /></td><td style={tdStyle}>{dataBR(String(p.created_at).slice(0, 10))}</td></tr>)}
        </Table>
      ) : (
        <Table cols={[{ label: "Conversa" }, { label: "Situação" }, { label: "" }]} empty={!n.conversas ? <Vazio icone="💬" titulo="Nenhuma conversa aberta" /> : undefined}>
          {d.conversas.map((a: any) => <tr key={a.id}><td style={tdStyle}><b>{a.nome || a.numero}</b><div style={{ fontSize: 12, color: "#94A3B8" }}>{a.numero}</div></td><td style={tdStyle}>{a.status}</td><td style={{ ...tdStyle, textAlign: "right" }}><Btn variante="ghost" onClick={() => window.open(`/chatbot?numero=${encodeURIComponent(a.numero)}`, "_blank")}>Abrir</Btn></td></tr>)}
        </Table>
      )}
    </Modal>
  );
}

function Transferir({ ws, de, time, onClose, onFeito }: { ws: string; de: string; time: any[]; onClose: () => void; onFeito: () => void }) {
  const [para, setPara] = useState<string[]>([]);
  const [prev, setPrev] = useState<any>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [feito, setFeito] = useState<any>(null);
  const origem = time.find((v) => v.email === de);
  const corpo = (simular: boolean) => JSON.stringify({ workspace: ws, acao: "transferir", de, para, simular });
  useEffect(() => { api("/api/revisional/equipe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, acao: "transferir", de, para: [time.find((v) => v.email !== de)?.email], simular: true }) }).then(setPrev).catch(() => {}); }, [ws, de]); // eslint-disable-line react-hooks/exhaustive-deps
  const confirmar = async () => {
    if (!para.length) { setErro("Escolha pelo menos um vendedor para receber."); return; }
    setOcupado(true); setErro("");
    try { setFeito(await api("/api/revisional/equipe", { method: "POST", headers: { "Content-Type": "application/json" }, body: corpo(false) })); }
    catch (e: any) { setErro(e.message); }
    finally { setOcupado(false); }
  };
  return (
    <Modal titulo={`Transferir carteira de ${origem?.nome || de}`} onClose={feito ? onFeito : onClose} maxWidth={620}
      footer={feito ? <Btn onClick={onFeito}>Concluir</Btn> : <><Btn variante="ghost" onClick={onClose}>Cancelar</Btn><Btn onClick={confirmar} disabled={ocupado || !para.length}>{ocupado ? "Transferindo…" : "Transferir agora"}</Btn></>}>
      {feito ? <Banner tipo="ok">Pronto! {feito.clientes} cliente(s), {feito.propostas} proposta(s) e {feito.conversas} conversa(s) foram para {para.length > 1 ? "os vendedores escolhidos, divididos igualmente" : time.find((v) => v.email === para[0])?.nome || para[0]}.</Banner> : <>
        {prev && <Card titulo="O que vai ser transferido" pad={14}>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 13.5 }}>
            <span>👤 <b>{prev.clientes}</b> clientes do CRM</span><span>📨 <b>{prev.propostas}</b> propostas em aberto ou aceitas</span><span>💬 <b>{prev.conversas}</b> conversas abertas</span>
          </div>
          <div style={{ fontSize: 12, color: "#94A3B8", marginTop: 6 }}>Propostas recusadas e canceladas ficam no histórico de quem fez. Cada cliente ganha uma linha no histórico dizendo da transferência.</div>
        </Card>}
        {erro && <Banner tipo="warn">{erro}</Banner>}
        <Field label="Para quem vai? (escolhendo mais de um, divide igualmente)">
          <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 260, overflowY: "auto" }}>
            {time.filter((v) => v.email !== de).map((v) => (
              <label key={v.email} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 10, background: para.includes(v.email) ? "var(--w-50)" : "#F7FAF9", cursor: "pointer", fontSize: 13.5 }}>
                <input type="checkbox" checked={para.includes(v.email)} onChange={(e) => setPara((x) => e.target.checked ? [...x, v.email] : x.filter((y) => y !== v.email))} />
                <b>{v.nome || v.email}</b><span style={{ color: "#94A3B8", fontSize: 12 }}>{v.clientes} clientes</span>
              </label>
            ))}
          </div>
        </Field>
        <Row><span /></Row>
      </>}
    </Modal>
  );
}

function Metas({ ws, time, onClose, onFeito }: { ws: string; time: any[]; onClose: () => void; onFeito: () => void }) {
  const [m, setM] = useState<Record<string, { contratos: string; honorarios: string }>>(() => Object.fromEntries(time.map((v) => [v.email.toLowerCase(), { contratos: v.meta?.contratos ? String(v.meta.contratos) : "", honorarios: v.meta?.honorarios ? String(v.meta.honorarios).replace(".", ",") : "" }])));
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const num = (s: string) => Number(String(s || "").replace(/\./g, "").replace(",", ".")) || 0;
  const set = (email: string, campo: "contratos" | "honorarios", valor: string) => setM((x) => ({ ...x, [email]: { ...x[email], [campo]: valor } }));
  const salvar = async () => {
    setOcupado(true); setErro("");
    try {
      const metas = Object.fromEntries(Object.entries(m).map(([e, v]) => [e, { contratos: num(v.contratos), honorarios: num(v.honorarios) }]));
      await api("/api/revisional/equipe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, acao: "metas", metas }) });
      onFeito();
    } catch (e: any) { setErro(e.message); } finally { setOcupado(false); }
  };
  const totC = Object.values(m).reduce((s, v) => s + num(v.contratos), 0), totH = Object.values(m).reduce((s, v) => s + num(v.honorarios), 0);
  return (
    <Modal titulo="🎯 Metas do mês" onClose={onClose} maxWidth={640} footer={<><Btn variante="ghost" onClick={onClose}>Cancelar</Btn><Btn onClick={salvar} disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar metas"}</Btn></>}>
      <div style={{ fontSize: 12.5, color: "#64748B" }}>Cada vendedor vê na aba Vendas quanto já fez, quanto falta e a comissão prevista. Deixe em branco quem não tem meta. A meta vale todo mês até você mudar.</div>
      {erro && <Banner tipo="warn">{erro}</Banner>}
      <Table cols={[{ label: "Vendedor" }, { label: "Contratos assinados", align: "center" }, { label: "Honorários (R$)", align: "center" }]}>
        {time.map((v) => { const k = v.email.toLowerCase(); return (
          <tr key={k}>
            <td style={tdStyle}><b>{v.nome || v.email}</b><div style={{ fontSize: 12, color: "#94A3B8" }}>{v.mes_assinados || 0} assinado(s) este mês</div></td>
            <td style={{ ...tdStyle, textAlign: "center" }}><input inputMode="numeric" value={m[k]?.contratos || ""} onChange={(e) => set(k, "contratos", e.target.value.replace(/\D/g, ""))} placeholder="—" style={{ ...inputSm, width: 90, textAlign: "center" }} /></td>
            <td style={{ ...tdStyle, textAlign: "center" }}><input inputMode="decimal" value={m[k]?.honorarios || ""} onChange={(e) => set(k, "honorarios", e.target.value.replace(/[^\d.,]/g, ""))} placeholder="—" style={{ ...inputSm, width: 130, textAlign: "center" }} /></td>
          </tr>
        ); })}
      </Table>
      <div style={{ fontSize: 12.5, color: "#334155" }}>Meta da equipe: <b>{totC}</b> contratos · <b>{brl(totH)}</b> em honorários</div>
    </Modal>
  );
}