"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { Page, PageHeader, Stats, Stat, Table, Vazio, Btn, Modal, Field, Row, Pill, Banner, inputSm, tdStyle, C } from "../../financeiro/_sections/_ui";
import { temPericia, type FichaPericia } from "../../../lib/pericia/model";

// ═══════════════════════════════════════════════════════════════════════
// Pré-Venda — ficha cadastral (Excel do depto. comercial) de cada cliente
// com proposta aceita. O sistema preenche sozinho com o CRM, a proposta
// revisional e o contrato gerado; o vendedor só completa o que faltar.
// Cada vendedor vê só os clientes dele; dono, admin e supervisor veem todos.
// ═══════════════════════════════════════════════════════════════════════

async function cabecalho() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sua sessão expirou. Entre novamente.");
  return { Authorization: `Bearer ${session.access_token}` };
}

export default function PreVenda({ dados }: any) {
  const ws: string = dados?.wsId || "";
  const [fichas, setFichas] = useState<FichaPericia[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState("");
  const [baixando, setBaixando] = useState("");
  const [editando, setEditando] = useState<FichaPericia | null>(null);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [erroFicha, setErroFicha] = useState("");

  const carregar = useCallback(async () => {
    if (!ws || !temPericia(ws)) { setCarregando(false); return; }
    setCarregando(true);
    try {
      const r = await fetch(`/api/pericia?workspace=${encodeURIComponent(ws)}`, { headers: await cabecalho(), cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Não foi possível carregar as fichas.");
      setFichas(j.fichas || []); setErro("");
    } catch (e: any) { setErro(e.message || "Não foi possível carregar as fichas."); }
    finally { setCarregando(false); }
  }, [ws]);
  useEffect(() => { void carregar(); }, [carregar]);

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return fichas.filter((f) => {
      if (filtro === "assinados" && f.contrato !== "Assinado") return false;
      if (filtro === "completas" && f.camposPendentes.length) return false;
      if (filtro === "faltando" && !f.camposPendentes.length) return false;
      return !q || `${f.cliente} ${f.numero} ${f.vendedor}`.toLowerCase().includes(q);
    });
  }, [fichas, busca, filtro]);

  async function baixar(f: FichaPericia) {
    setBaixando(f.id); setErro("");
    try {
      const r = await fetch(`/api/pericia/${f.id}/arquivo?workspace=${encodeURIComponent(ws)}`, { headers: await cabecalho(), cache: "no-store" });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "Não foi possível gerar a planilha."); }
      const blob = await r.blob(), url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || `ficha-${f.clienteId}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e: any) { setErro(e.message); }
    finally { setBaixando(""); }
  }

  async function salvar() {
    if (!editando) return;
    const preenchidos = Object.fromEntries(Object.entries(valores).filter(([, v]) => String(v).trim()));
    if (!Object.keys(preenchidos).length) { setErroFicha("Preencha pelo menos um campo."); return; }
    setSalvando(true); setErroFicha("");
    try {
      const r = await fetch(`/api/pericia/${editando.id}?workspace=${encodeURIComponent(ws)}`, { method: "PATCH", headers: { ...(await cabecalho()), "Content-Type": "application/json" }, body: JSON.stringify(preenchidos) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Não foi possível salvar.");
      setFichas((l) => l.map((x) => (x.id === editando.id ? j.ficha : x)));
      setEditando(null);
    } catch (e: any) { setErroFicha(e.message); }
    finally { setSalvando(false); }
  }

  if (ws && !temPericia(ws)) return <Page><Vazio icone="📋" titulo="Pré-Venda não está disponível neste workspace" /></Page>;

  const completas = fichas.filter((f) => !f.camposPendentes.length).length;
  return (
    <Page>
      <PageHeader icone="📋" titulo="Pré-Venda" subtitulo="Ficha cadastral preenchida sozinha para cada cliente com proposta aceita — baixe o Excel pronto" acao={<Btn variante="ghost" onClick={() => void carregar()} disabled={carregando}>{carregando ? "Atualizando…" : "↻ Atualizar"}</Btn>} />

      <Stats>
        <Stat label="Propostas aceitas" valor={fichas.length} icone="✅" cor={C.blue} />
        <Stat label="Contratos assinados" valor={fichas.filter((f) => f.contrato === "Assinado").length} icone="✍️" cor={C.green} />
        <Stat label="Fichas completas" valor={completas} icone="📋" cor={C.slate} sub={fichas.length ? `${fichas.length - completas} com dado faltando` : undefined} />
      </Stats>

      {erro && <Banner tipo="warn">{erro}</Banner>}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente, proposta ou vendedor" style={{ ...inputSm, flex: "1 1 280px", width: "auto" }} />
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)} style={{ ...inputSm, width: 220 }}>
          <option value="">Todas as fichas</option>
          <option value="assinados">Contrato assinado</option>
          <option value="faltando">Com dado faltando</option>
          <option value="completas">Completas</option>
        </select>
      </div>

      <Table
        cols={[{ label: "Cliente" }, { label: "Vendedor" }, { label: "Aceite" }, { label: "Contrato" }, { label: "Ficha" }, { label: "", align: "right" }]}
        empty={carregando && !fichas.length ? <span style={{ color: "#94A3B8" }}>Carregando…</span> : lista.length === 0 ? (
          <Vazio icone="📋" titulo={fichas.length ? "Nenhuma ficha encontrada" : "Nenhuma proposta aceita ainda"} sub={fichas.length ? "Mude a busca ou o filtro." : "Quando um cliente seu aceitar a proposta, a ficha aparece aqui já preenchida."} />
        ) : undefined}
      >
        {lista.map((f) => (
          <tr key={f.id}>
            <td style={tdStyle}><div style={{ fontWeight: 700 }}>{f.cliente}</div><div style={{ fontSize: 12, color: "#94A3B8" }}>{f.numero}</div></td>
            <td style={tdStyle}>{f.vendedor || "—"}</td>
            <td style={tdStyle}>{f.aceitaEm ? new Date(f.aceitaEm).toLocaleDateString("pt-BR") : "—"}</td>
            <td style={tdStyle}><Pill texto={f.contrato} cor={f.contrato === "Assinado" ? C.green : f.contrato.startsWith("Sem") ? C.slate : C.amber} /></td>
            <td style={tdStyle}>
              {f.camposPendentes.length
                ? <button onClick={() => { setValores({}); setErroFicha(""); setEditando(f); }} style={{ border: 0, background: "none", padding: 0, cursor: "pointer", color: C.amber, fontWeight: 800, fontSize: 13 }}>⚠️ {f.camposPendentes.length} {f.camposPendentes.length === 1 ? "dado faltando" : "dados faltando"} · completar</button>
                : <span style={{ color: C.green, fontWeight: 800, fontSize: 13 }}>✓ Completa</span>}
            </td>
            <td style={{ ...tdStyle, textAlign: "right", whiteSpace: "nowrap" }}>
              <Btn onClick={() => void baixar(f)} disabled={!!baixando}>{baixando === f.id ? "Gerando…" : "⬇ Baixar Excel"}</Btn>
            </td>
          </tr>
        ))}
      </Table>

      {editando && (
        <Modal titulo={`Completar ficha — ${editando.cliente}`} onClose={() => !salvando && setEditando(null)} maxWidth={720}
          footer={<><Btn variante="ghost" onClick={() => setEditando(null)} disabled={salvando}>Cancelar</Btn><Btn onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar na ficha"}</Btn></>}>
          <p style={{ margin: "0 0 12px", color: "#64748B", fontSize: 13.5 }}>O resto da ficha já veio do CRM, da proposta e do contrato. Preencha só o que souber.</p>
          {erroFicha && <Banner tipo="warn">{erroFicha}</Banner>}
          <Row>
            {editando.camposPendentes.map((c) => (
              <Field key={c.id} label={c.label} flex="1 1 200px">
                <input style={inputSm} type={c.tipo === "number" ? "text" : c.tipo} inputMode={c.tipo === "number" ? "decimal" : undefined}
                  placeholder={c.tipo === "date" ? "" : c.tipo === "number" ? "0,00" : ""} maxLength={c.id === "B26" ? 1000 : 200}
                  value={valores[c.id] || ""} onChange={(e) => setValores((v) => ({ ...v, [c.id]: e.target.value }))} />
              </Field>
            ))}
          </Row>
        </Modal>
      )}
    </Page>
  );
}
