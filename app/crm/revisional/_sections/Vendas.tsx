"use client";
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "../../../lib/supabase";
import { Page, PageHeader, Stats, Stat, Table, Vazio, Btn, Modal, Field, Row, Pill, Banner, Card, inputSm, tdStyle, C } from "../../financeiro/_sections/_ui";
import { ETAPAS, etapa, brl, dataBR } from "../_dados";
import { certificadoHtml } from "../../../lib/revisional-certificado";
import { msgAvaliacao, msgBoasVindas, msgIndicacao } from "../../../lib/revisional-posvenda";
import { msgAssinar, msgFaltaDocs, msgPrazoCliente, msgSemContato } from "../../../lib/revisional-lembretes";

// ═══════════════════════════════════════════════════════════════════════
// Vendas do revisional — "pasta da venda": tudo de cada cliente que fechou
// (proposta, contrato, selfie e evidências, documentos, Pré-Venda,
// honorários, andamento), como a aba Vendas do telecom.
// ═══════════════════════════════════════════════════════════════════════

async function auth() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sua sessão expirou. Entre novamente.");
  return { Authorization: `Bearer ${session.access_token}` };
}
async function api(url: string, init?: RequestInit) {
  const r = await fetch(url, { ...init, cache: "no-store", headers: { ...(init?.headers || {}), ...(await auth()) } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "Falha na consulta"); }
  return r;
}
async function blobUrl(url: string) { const r = await api(url); return URL.createObjectURL(await r.blob()); }
// Avatar com iniciais (mesma paleta suave da tela de Contatos).
const CORES = [{ bg: "#EEF2FF", fg: "#4338CA" }, { bg: "#ECFDF5", fg: "#047857" }, { bg: "#FFF7ED", fg: "#C2410C" }, { bg: "#F0F9FF", fg: "#0369A1" }, { bg: "#FDF2F8", fg: "#BE185D" }, { bg: "#F1F5F9", fg: "#334155" }];
function Avatar({ nome, tam = 38 }: { nome: string; tam?: number }) {
  let h = 0; for (const ch of String(nome || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const c = CORES[h % CORES.length];
  const ini = String(nome || "?").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
  return <span style={{ width: tam, height: tam, borderRadius: tam / 2.6, background: c.bg, color: c.fg, display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: tam * 0.36, flexShrink: 0 }}>{ini}</span>;
}
// WhatsApp do vendedor com o texto pronto (ele revisa e envia). Aceita uma janela já aberta (evita bloqueio de pop-up).
const foneWa = (tel: unknown) => { const d = String(tel || "").replace(/\D/g, ""); return d ? (d.startsWith("55") && d.length >= 12 ? d : "55" + d) : ""; };
function abrirWhats(tel: unknown, texto: string, janela?: Window | null) {
  const url = `https://wa.me/${foneWa(tel)}?text=${encodeURIComponent(texto)}`;
  if (janela && !janela.closed) janela.location.href = url; else window.open(url, "_blank");
}
const registrar = (ws: string, id: number, texto: string, contato = true) =>
  void api(`/api/revisional/vendas/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, acao: "registrar", texto, contato }) }).catch(() => {});
// 6.5: cliente parado = venda ativa sem contato há 7 dias ou mais.
const DIAS_PARADO = 7;
const diasSem = (v: any) => (v.ultimo_contato ? Math.floor((Date.now() - Date.parse(v.ultimo_contato)) / 86400000) : 0);
const parado = (v: any) => v.situacao.chave !== "cancelada" && !["GANHO", "PERDIDO"].includes(v.etapa) && diasSem(v) >= DIAS_PARADO;
const faltaAssinar = (v: any) => v.situacao.chave === "aceita" || v.situacao.chave === "assinando";
const passa = (v: any, k: string) => !k || (k === "falta_assinar" ? faltaAssinar(v) : k === "parados" ? parado(v) : v.situacao.chave === k);
const quandoPrazo = (em: string) => { const [d, h] = String(em).split("T"); return `${d.slice(8, 10)}/${d.slice(5, 7)}${h ? ` às ${h.slice(0, 5)}` : ""}`; };
const diasAte = (em: string) => Math.ceil((Date.parse(String(em).length > 10 ? em : `${em}T23:59`) - Date.now()) / 86400000);
const quando = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");

const AVISO_ETAPA: Record<string, string> = {
  DOCUMENTACAO: "Oi, {nome}! 😊 Recebemos tudo e seu processo já está na fase de documentação. Qualquer coisa, estamos por aqui.",
  CALCULO: "Oi, {nome}! Seu contrato está na fase de cálculo/perícia. Assim que terminarmos, te aviso por aqui. 🧮",
  NOTIFICADO: "Oi, {nome}! Já notificamos o banco sobre o seu contrato. Agora é aguardar a resposta — te mantenho informado. ✉️",
  AJUIZADO: "Oi, {nome}! Seu processo foi protocolado. Te aviso a cada novidade. ⚖️",
  ACORDO: "Oi, {nome}! Boa notícia: estamos negociando um acordo com o banco. Em breve te passo os detalhes. 🤝",
  GANHO: "Oi, {nome}! 🎉 Seu processo foi concluído com êxito! Obrigado pela confiança.",
};

export default function Vendas({ dados, ir, alvo }: any) {
  const ws: string = dados?.wsId || "";
  const cfg = dados?.cfg || {};
  const [vendas, setVendas] = useState<any[]>([]);
  const [gestor, setGestor] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState("");
  const [vendedor, setVendedor] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);
  const [time, setTime] = useState<{ email: string; nome: string }[]>([]);
  const [novaVenda, setNovaVenda] = useState(false);

  const carregar = useCallback(async () => {
    if (!ws) return;
    setCarregando(true);
    try { const j = await (await api(`/api/revisional/vendas?workspace=${encodeURIComponent(ws)}`)).json(); setVendas(j.vendas || []); setGestor(!!j.gestor); setTime(j.equipe || []); setErro(""); }
    catch (e: any) { setErro(e.message); }
    finally { setCarregando(false); }
  }, [ws]);
  useEffect(() => { void carregar(); }, [carregar]);
  // Vindo da busca geral: abre a pasta da venda direto.
  useEffect(() => { if (alvo?.contratoId) setAberta(Number(alvo.contratoId)); }, [alvo?.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const vendedores = useMemo(() => [...new Set(vendas.map((v) => v.vendedor))].sort(), [vendas]);
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return vendas.filter((v) => passa(v, filtro) && (!vendedor || v.vendedor === vendedor)
      && (!q || `${v.cliente} ${v.cpf} ${v.telefone} ${v.banco}`.toLowerCase().includes(q)));
  }, [vendas, busca, filtro, vendedor]);
  // Os números do topo seguem a busca e o vendedor, mas não o botão de situação (senão zeram).
  const ativas = vendas.filter((v) => v.situacao.chave !== "cancelada" && (!vendedor || v.vendedor === vendedor));
  const pct = Number(cfg.comissao_pct || 0);
  const [meuEmail, setMeuEmail] = useState("");
  useEffect(() => { void supabase.auth.getUser().then(({ data }) => setMeuEmail(String(data.user?.email || "").toLowerCase())); }, []);

  // Selfies do cliente (tiradas na assinatura) — baixadas aos poucos para a foto do cartão.
  const [fotos, setFotos] = useState<Record<number, string>>({});
  const [ampliada, setAmpliada] = useState<{ url: string; nome: string } | null>(null);
  useEffect(() => {
    let parar = false;
    const fila = vendas.filter((v) => v.selfie && !fotos[v.id]);
    const trabalhador = async () => {
      while (!parar && fila.length) {
        const v = fila.shift();
        try { const u = await blobUrl(`/api/revisional/vendas/evidencia?workspace=${encodeURIComponent(ws)}&sessao=${v.selfie.sessao}&signatario=${v.selfie.signatario}&tipo=selfie`); if (!parar) setFotos((x) => ({ ...x, [v.id]: u })); } catch {}
      }
    };
    void Promise.all([trabalhador(), trabalhador(), trabalhador(), trabalhador()]);
    return () => { parar = true; };
  }, [vendas, ws]); // eslint-disable-line react-hooks/exhaustive-deps

  const contagem = (k: string) => vendas.filter((v) => passa(v, k) && (!vendedor || v.vendedor === vendedor)).length;
  const FILTROS: [string, string][] = [["", "Todas"], ["assinada", "Assinadas"], ["falta_assinar", "Aceitou, falta assinar"], ["assinando", "Aguardando assinatura"], ["aceita", "Proposta aceita"], ["parados", `Sem contato ${DIAS_PARADO}+ dias`], ["cancelada", "Canceladas"]];
  const meuNome = time.find((u) => u.email.toLowerCase() === meuEmail)?.nome || "";

  // 6.1: link novo de assinatura → WhatsApp do vendedor com o lembrete pronto.
  const [lembrando, setLembrando] = useState<number | null>(null);
  const lembrarAssinar = async (v: any) => {
    const janela = window.open("about:blank", "_blank");
    setLembrando(v.id);
    try {
      const j = await (await api(`/api/revisional/vendas/${v.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, acao: "link_assinatura" }) })).json();
      abrirWhats(v.telefone, msgAssinar(v.cliente, j.link, meuNome), janela);
      void carregar();
    } catch (e: any) { janela?.close(); alert(e.message); }
    finally { setLembrando(null); }
  };
  const darNoticia = (v: any) => { abrirWhats(v.telefone, msgSemContato(v.cliente, v.situacao.chave, diasSem(v))); registrar(ws, v.id, "deu notícia ao cliente"); setTimeout(() => void carregar(), 1500); };
  const visiveis = vendas.filter((v) => !vendedor || v.vendedor === vendedor);
  const nFalta = visiveis.filter(faltaAssinar).length;
  const proximos = visiveis.filter((v) => v.situacao.chave !== "cancelada").flatMap((v) => (v.prazos || []).map((x: any) => ({ ...x, v }))).filter((x: any) => diasAte(x.em) >= -1 && diasAte(x.em) <= 15).sort((a: any, b: any) => String(a.em).localeCompare(String(b.em)));

  return (
    <Page>
      <PageHeader icone="💼" titulo="Vendas" subtitulo="Cada cliente que fechou, com proposta, contrato, selfie, documentos e Pré-Venda numa pasta só" acao={<div style={{ display: "flex", gap: 8 }}><Btn variante="ghost" onClick={() => void carregar()} disabled={carregando}>{carregando ? "Atualizando…" : "↻ Atualizar"}</Btn><Btn onClick={() => setNovaVenda(true)}>＋ Nova venda</Btn></div>} />
      <Stats>
        <Stat label="Contratos assinados" valor={ativas.filter((v) => v.situacao.chave === "assinada").length} icone="✍️" cor={C.green} />
        <Stat label="Aguardando assinatura" valor={ativas.filter((v) => v.situacao.chave === "assinando").length} icone="⏳" cor={C.amber} />
        <Stat label="Honorários fechados" valor={brl(ativas.reduce((s, v) => s + (v.honorarios || 0), 0))} icone="💰" cor={C.blue} />
        <Stat label={pct ? `Recebido · comissão ${pct}%` : "Honorários recebidos"} valor={brl(ativas.reduce((s, v) => s + (v.recebido || 0), 0))} icone="✅" cor={C.slate} sub={pct ? `comissão ${brl(ativas.reduce((s, v) => s + (v.recebido || 0), 0) * pct / 100)}` : undefined} />
      </Stats>
      <MetaDoMes vendas={vendas} metas={cfg.metas || {}} pct={pct} gestor={gestor} vendedor={vendedor} time={time} meuEmail={meuEmail} />
      {erro && <Banner tipo="warn">{erro}</Banner>}
      {nFalta > 0 && filtro !== "falta_assinar" && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "#FFFBEB", borderRadius: 14, padding: "11px 15px", boxShadow: "inset 0 0 0 1.5px #FDE68A", color: "#92400E", fontSize: 13.5 }}>
          <span style={{ fontSize: 18 }}>✍️</span>
          <span style={{ flex: "1 1 260px" }}><b>{nFalta} cliente{nFalta > 1 ? "s" : ""} aceit{nFalta > 1 ? "aram" : "ou"} e ainda não assin{nFalta > 1 ? "aram" : "ou"}.</b> Um lembrete hoje costuma destravar a venda.</span>
          <Btn variante="ghost" onClick={() => setFiltro("falta_assinar")}>Ver quem falta</Btn>
        </div>
      )}
      {proximos.length > 0 && (
        <Card titulo="📅 Próximos prazos e audiências" pad={14}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {proximos.slice(0, 8).map((x: any) => { const n = diasAte(x.em); return (
              <div key={`${x.v.id}-${x.id}`} onClick={() => setAberta(x.v.id)} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 10px", borderRadius: 10, background: n <= 1 ? "#FEF2F2" : "#F7FAF9", cursor: "pointer", fontSize: 13 }}>
                <b style={{ minWidth: 92, color: n <= 1 ? "#B91C1C" : "#334155" }}>{quandoPrazo(x.em)}</b>
                <span style={{ flex: 1, color: "#0F172A" }}>{x.titulo} — <span style={{ color: "#64748B" }}>{x.v.cliente}</span></span>
                <span style={{ fontSize: 12, fontWeight: 700, color: n <= 1 ? "#B91C1C" : "#64748B" }}>{n < 0 ? "passou" : n === 0 ? "hoje" : n === 1 ? "amanhã" : `em ${n} dias`}</span>
              </div>
            ); })}
          </div>
        </Card>
      )}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ position: "relative", flex: "1 1 280px" }}>
          <span style={{ position: "absolute", left: 13, top: "50%", transform: "translateY(-50%)", color: "#94A3B8", fontSize: 14 }}>⌕</span>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente, CPF, telefone ou banco" style={{ ...inputSm, width: "100%", paddingLeft: 34 }} />
        </div>
        {gestor && vendedores.length > 1 && <select value={vendedor} onChange={(e) => setVendedor(e.target.value)} style={{ ...inputSm, width: 210 }}><option value="">Todos os vendedores</option>{vendedores.map((v) => <option key={v}>{v}</option>)}</select>}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {FILTROS.map(([k, l]) => { const on = filtro === k; return (
          <button key={k} onClick={() => setFiltro(k)} style={{ border: 0, cursor: "pointer", borderRadius: 999, padding: "7px 13px", fontSize: 12.5, fontWeight: 800, background: on ? "var(--w-600)" : "#FFFFFF", color: on ? "#FFFFFF" : "#475569", boxShadow: on ? "0 6px 14px -8px rgba(5,150,105,.8)" : "0 1px 2px rgba(16,24,40,.06)", display: "inline-flex", gap: 6, alignItems: "center" }}>
            {l}<span style={{ fontSize: 11, borderRadius: 999, padding: "0 6px", background: on ? "rgba(255,255,255,.22)" : "#F1F5F4", color: on ? "#FFFFFF" : "#64748B" }}>{contagem(k)}</span>
          </button>
        ); })}
      </div>
      {carregando && !vendas.length ? <div style={{ color: "#94A3B8", padding: 30, textAlign: "center" }}>Carregando…</div>
        : lista.length === 0 ? <Vazio icone="💼" titulo={vendas.length ? "Nenhuma venda encontrada" : "Nenhuma venda ainda"} sub={vendas.length ? "Mude a busca ou os filtros." : "Quando um cliente aceitar a proposta ou assinar o contrato, a venda aparece aqui sozinha."} />
        : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 14 }}>
          {lista.map((v) => <CartaoVenda key={v.id} v={v} foto={fotos[v.id]} pct={pct} onAbrir={() => setAberta(v.id)} onFoto={() => fotos[v.id] && setAmpliada({ url: fotos[v.id], nome: v.cliente })}
            acao={v.situacao.chave === "assinando" && v.assinar && v.telefone ? <Btn variante="ghost" disabled={lembrando === v.id} onClick={() => void lembrarAssinar(v)}>{lembrando === v.id ? "Gerando link…" : "💬 Lembrar de assinar"}</Btn>
              : v.situacao.chave === "aceita" ? <Btn variante="ghost" onClick={() => ir?.("contratos", { contratoId: v.id })}>📄 Gerar contrato</Btn>
              : parado(v) && v.telefone ? <Btn variante="ghost" onClick={() => darNoticia(v)}>💬 Dar notícia</Btn> : null}
            aviso={parado(v) ? `😴 Sem contato há ${diasSem(v)} dias` : (v.prazos || []).some((x: any) => diasAte(x.em) >= 0 && diasAte(x.em) <= 3) ? `📅 Prazo ${quandoPrazo((v.prazos || []).filter((x: any) => diasAte(x.em) >= 0).sort((a: any, b: any) => String(a.em).localeCompare(String(b.em)))[0].em)}` : ""} />)}
        </div>}
      {aberta && <PastaVenda ws={ws} id={aberta} foto={fotos[aberta]} cfg={cfg} time={time} gestor={gestor} onClose={() => setAberta(null)} onMudou={carregar} ir={ir} />}
      {novaVenda && <FormVenda ws={ws} cfg={cfg} time={time} gestor={gestor} onClose={() => setNovaVenda(false)} onSalvo={(id) => { setNovaVenda(false); void carregar(); if (id) setAberta(id); }} />}
      {ampliada && (
        <div onClick={() => setAmpliada(null)} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(15,23,42,.72)", display: "grid", placeItems: "center", padding: 20, cursor: "zoom-out" }}>
          <figure style={{ margin: 0, textAlign: "center" }}>
            <img src={ampliada.url} alt={`Selfie de ${ampliada.nome}`} style={{ maxWidth: "min(92vw, 560px)", maxHeight: "80vh", borderRadius: 18, boxShadow: "0 30px 60px -20px rgba(0,0,0,.6)" }} />
            <figcaption style={{ color: "#FFFFFF", fontWeight: 700, marginTop: 10, fontSize: 14 }}>Selfie de {ampliada.nome} na assinatura do contrato</figcaption>
          </figure>
        </div>
      )}
    </Page>
  );
}

// Cartão de cada venda: a selfie do cliente em destaque, situação e os passos já cumpridos.
const PASSOS: Record<string, string> = { proposta: "Proposta", contrato: "Contrato", selfie: "Selfie", honorario: "1º honorário" };
function CartaoVenda({ v, foto, pct, onAbrir, onFoto, acao, aviso }: { v: any; foto?: string; pct: number; onAbrir: () => void; onFoto: () => void; acao?: ReactNode; aviso?: string }) {
  const e = etapa(v.etapa);
  const [hover, setHover] = useState(false);
  return (
    <div onClick={onAbrir} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{ background: "#FFFFFF", borderRadius: 18, padding: 16, cursor: "pointer", display: "flex", flexDirection: "column", gap: 12, transition: "transform .15s, box-shadow .15s", transform: hover ? "translateY(-2px)" : "none", boxShadow: hover ? "0 2px 4px rgba(16,24,40,.06), 0 18px 34px -16px rgba(16,24,40,.28)" : "0 1px 2px rgba(16,24,40,.05), 0 8px 20px -14px rgba(16,24,40,.2)", opacity: v.situacao.chave === "cancelada" ? 0.65 : 1 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        {foto
          ? <img src={foto} alt="Selfie" title="Ver a selfie da assinatura" onClick={(ev) => { ev.stopPropagation(); onFoto(); }} style={{ width: 56, height: 56, borderRadius: 16, objectFit: "cover", flexShrink: 0, cursor: "zoom-in", boxShadow: "0 0 0 2px #FFFFFF, 0 0 0 4px var(--w-200)" }} />
          : <Avatar nome={v.cliente} tam={56} />}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: 14.5, color: "#0F172A", lineHeight: 1.25, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{v.cliente}</div>
          <div style={{ fontSize: 12, color: "#94A3B8", marginTop: 2 }}>{[v.cpf, v.telefone].filter(Boolean).join(" · ") || "—"}</div>
        </div>
        <span style={{ alignSelf: "flex-start" }}><Pill texto={v.situacao.label} cor={v.situacao.cor} /></span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: pct ? "1fr 1fr 1fr" : "1.2fr 1fr 1fr", gap: 8, background: "#F7FAF9", borderRadius: 12, padding: "9px 11px" }}>
        {[["Banco", v.banco || "—"], ["Vendedor", v.vendedor], [pct ? `Comissão ${pct}%` : "Honorários", pct ? (v.recebido ? brl(v.recebido * pct / 100) : "—") : (v.honorarios ? brl(v.honorarios) : "—")]].map(([l, val]) => (
          <div key={l} style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: "#94A3B8", textTransform: "uppercase", letterSpacing: ".04em" }}>{l}</div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={String(val)}>{val}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        {(v.checklist || []).map((c: any, i: number) => (
          <Fragment key={c.chave}>
            {i > 0 && <span style={{ flex: 1, height: 2, borderRadius: 2, background: c.ok ? "var(--w-400, #34d399)" : "#E2E8F0" }} />}
            <span title={`${PASSOS[c.chave] || c.label}: ${c.ok ? "ok" : "falta"}`} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, fontWeight: 800, color: c.ok ? "var(--w-700)" : "#94A3B8", whiteSpace: "nowrap" }}>
              <span style={{ width: 16, height: 16, borderRadius: 99, display: "grid", placeItems: "center", fontSize: 9.5, background: c.ok ? "var(--w-500)" : "#E2E8F0", color: c.ok ? "#FFFFFF" : "#94A3B8" }}>{c.ok ? "✓" : ""}</span>
              {PASSOS[c.chave] || c.label}
            </span>
          </Fragment>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, borderTop: "1px solid #F1F5F4", paddingTop: 10 }}>
        <Pill texto={`${e.icone} ${e.label}`} cor={e.cor} />
        <span style={{ marginLeft: "auto", fontSize: 12, color: "#94A3B8", fontWeight: 600 }}>{dataBR(v.data)}</span>
      </div>
      {(acao || aviso) && (
        <div onClick={(ev) => ev.stopPropagation()} style={{ display: "flex", alignItems: "center", gap: 8, marginTop: -4, cursor: "default" }}>
          {aviso && <span style={{ fontSize: 12, fontWeight: 700, color: aviso.startsWith("📅") ? "#B45309" : "#64748B" }}>{aviso}</span>}
          {acao && <span style={{ marginLeft: "auto" }}>{acao}</span>}
        </div>
      )}
    </div>
  );
}

const ABAS = [["resumo", "Resumo"], ["contrato", "Contrato e evidências"], ["documentos", "Documentos"], ["proposta", "Proposta"], ["prevenda", "Pré-Venda"], ["historico", "Histórico"]] as const;

function PastaVenda({ ws, id, foto, cfg, time, gestor, onClose, onMudou, ir }: { ws: string; id: number; foto?: string; cfg: any; time: { email: string; nome: string }[]; gestor: boolean; onClose: () => void; onMudou: () => void; ir: any }) {
  const [editando, setEditando] = useState(false);
  const [p, setP] = useState<any>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<(typeof ABAS)[number][0]>("resumo");
  const [ocupado, setOcupado] = useState("");
  const [imgs, setImgs] = useState<Record<string, string>>({});
  const [docs, setDocs] = useState<Record<string, string>>({});
  const [novaEtapa, setNovaEtapa] = useState("");
  const [avisar, setAvisar] = useState(true);
  const [textoAviso, setTextoAviso] = useState("");
  const [tipoAnexo, setTipoAnexo] = useState("RG ou CNH");

  const anexar = async (f: File) => {
    setOcupado("anexo");
    try {
      const fd = new FormData(); fd.append("workspace", ws); fd.append("tipo", tipoAnexo); fd.append("arquivo", f);
      await api(`/api/revisional/vendas/${id}/documento`, { method: "POST", body: fd });
      await abrir(); onMudou();
    } catch (e: any) { alert(e.message); }
    finally { setOcupado(""); }
  };

  const abrir = useCallback(async () => {
    try { const j = await (await api(`/api/revisional/vendas/${id}?workspace=${encodeURIComponent(ws)}`)).json(); setP(j); setErro(""); }
    catch (e: any) { setErro(e.message); }
  }, [id, ws]);
  useEffect(() => { void abrir(); }, [abrir]);

  // Evidências (selfie etc.) e documentos só são baixados quando a aba é aberta.
  useEffect(() => {
    if (!p || aba !== "contrato") return;
    for (const c of p.contratos) for (const s of c.signatarios) for (const tipo of ["selfie", "documento_frente", "documento_verso", "assinatura"]) {
      const k = `${c.id}:${s.id}:${tipo}`;
      if (!s.tem[tipo] || imgs[k]) continue;
      blobUrl(`/api/revisional/vendas/evidencia?workspace=${encodeURIComponent(ws)}&sessao=${c.id}&signatario=${s.id}&tipo=${tipo}`).then((u) => setImgs((x) => ({ ...x, [k]: u }))).catch(() => setImgs((x) => ({ ...x, [k]: "erro" })));
    }
  }, [p, aba]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!p || aba !== "documentos") return;
    for (const d of p.documentos) if (d.tipo === "imagem" && !docs[d.arquivo]) blobUrl(`/api/whatsapp-media?filename=${encodeURIComponent(d.arquivo)}&workspaceId=${encodeURIComponent(ws)}`).then((u) => setDocs((x) => ({ ...x, [d.arquivo]: u }))).catch(() => {});
  }, [p, aba]); // eslint-disable-line react-hooks/exhaustive-deps

  const baixar = async (url: string, nome: string, chave: string) => {
    setOcupado(chave);
    try { const r = await api(url); const b = await r.blob(); const u = URL.createObjectURL(b); const a = document.createElement("a"); a.href = u; a.download = r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
    catch (e: any) { alert(e.message); }
    finally { setOcupado(""); }
  };
  const verArquivo = async (url: string) => { try { window.open(await blobUrl(url), "_blank"); } catch (e: any) { alert(e.message); } };

  const certificado = async (c: any) => {
    const local: Record<string, string> = {};
    for (const s of c.signatarios) for (const tipo of ["selfie", "documento_frente", "documento_verso", "assinatura"]) {
      if (!s.tem[tipo]) continue;
      try {
        const r = await api(`/api/revisional/vendas/evidencia?workspace=${encodeURIComponent(ws)}&sessao=${c.id}&signatario=${s.id}&tipo=${tipo}`);
        const b = await r.blob();
        local[`${s.id}:${tipo}`] = await new Promise<string>((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.readAsDataURL(b); });
      } catch {}
    }
    const html = certificadoHtml(p, c, (sid, tipo) => local[`${sid}:${tipo}`] || "");
    const w = window.open("", "_blank");
    if (!w) { alert("Libere as janelas (pop-up) para abrir o certificado."); return; }
    w.document.write(html.replace("</main>", `<p style="text-align:center;margin-top:18px"><button onclick="print()" style="padding:10px 18px;border-radius:10px;border:0;background:#059669;color:#fff;font-weight:700;cursor:pointer">Salvar em PDF / imprimir</button></p></main>`));
    w.document.close();
    void api(`/api/revisional/vendas/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, acao: "registrar", texto: "abriu o certificado de assinatura" }) }).catch(() => {});
  };

  // Texto do caso pronto para mandar ao banco, advogado ou parceiro.
  const copiarResumo = async () => {
    const c = p.cliente, r = p.revisional || {}, pr = p.proposta || {}, dd = pr.dados || {}, res = pr.resultado || {};
    const v = (n: any) => (Number(n) ? brl(Number(n)) : "");
    const assin = p.contratos.find((x: any) => x.status === "concluida");
    const linhas = [
      `RESUMO DO CASO — ${c.nome}`,
      `CPF: ${c.cpf || "—"}${c.rg ? ` · RG: ${c.rg}` : ""}`,
      `Telefone: ${c.telefone || "—"}${c.email ? ` · E-mail: ${c.email}` : ""}`,
      [c.endereco, c.cidade, c.estado].filter(Boolean).length ? `Endereço: ${[c.endereco, c.cidade, c.estado].filter(Boolean).join(", ")}${c.cep ? ` · CEP ${c.cep}` : ""}` : "",
      "",
      `Contrato: ${c.banco || dd.banco || "—"}${dd.modelo ? ` · ${dd.modelo}${dd.ano ? " " + dd.ano : ""}` : ""}${r.numero_contrato ? ` · nº ${r.numero_contrato}` : ""}`,
      [v(dd.valor_financiado || r.valor_financiado) && `Valor financiado: ${v(dd.valor_financiado || r.valor_financiado)}`, (dd.prazo || r.prazo) && `Prazo: ${dd.prazo || r.prazo}x`, v(dd.parcela_atual || r.parcela) && `Parcela: ${v(dd.parcela_atual || r.parcela)}`, (dd.pagas ?? r.parcelas_pagas) != null && `Pagas: ${dd.pagas ?? r.parcelas_pagas}`].filter(Boolean).join(" · "),
      res.taxa_contratada ? `Taxa contratada: ${String(res.taxa_contratada).replace(".", ",")}% a.m. · Média do Bacen: ${String(res.taxa_media_mensal || "—").replace(".", ",")}% a.m.${res.vezes_media ? ` (${String(res.vezes_media).replace(".", ",")}× a média)` : ""}` : "",
      res.economia_total ? `Economia estimada: ${v(res.economia_total)}${res.parcela_corrigida ? ` · parcela corrigida: ${v(res.parcela_corrigida)}` : ""}` : "",
      "",
      `Situação: ${p.situacao.label} · Andamento: ${etapa(c.etapa).label}`,
      pr.numero ? `Proposta nº ${pr.numero}${pr.respondida_em ? ` aceita em ${quando(pr.respondida_em)}` : ""}` : "",
      assin ? `Contrato assinado em ${quando(assin.concluida_em)}${assin.selfie_capturada ? " (com selfie)" : ""}` : "",
      `Vendedor: ${c.vendedor}`,
      r.observacoes ? `Obs.: ${r.observacoes}` : "",
    ].filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""));
    const texto = linhas.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    try { await navigator.clipboard.writeText(texto); alert("Resumo copiado! É só colar onde quiser."); }
    catch { window.prompt("Copie o resumo:", texto); }
    void api(`/api/revisional/vendas/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, acao: "registrar", texto: "copiou o resumo do caso" }) }).catch(() => {});
  };

  const acao = async (corpo: any) => {
    setOcupado(corpo.acao);
    try { await api(`/api/revisional/vendas/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, ...corpo }) }); await abrir(); onMudou(); return true; }
    catch (e: any) { alert(e.message); return false; }
    finally { setOcupado(""); }
  };

  const mudarEtapa = async () => {
    if (!novaEtapa) return;
    // Sem conversa no sistema: abre o WhatsApp do vendedor com o aviso pronto (ele revisa e envia).
    const peloCelular = avisar && textoAviso.trim() && !p.conversa?.canal_id && !!p.cliente?.telefone;
    const janela = peloCelular ? window.open("about:blank", "_blank") : null;
    const ok = await acao({ acao: "etapa", etapa: novaEtapa, nota: `Andamento: ${etapa(novaEtapa).label}` });
    if (peloCelular) {
      if (ok) { abrirWhats(p.cliente.telefone, textoAviso.trim(), janela); registrar(ws, id, `avisou o cliente: ${etapa(novaEtapa).label}`); }
      else janela?.close();
    }
    if (ok && avisar && textoAviso.trim() && p.conversa?.canal_id) {
      try { await fetch("/api/whatsapp?rota=enviar", { method: "POST", headers: { "Content-Type": "application/json", ...(await auth()) }, body: JSON.stringify({ numero: p.conversa.numero, mensagem: textoAviso.trim(), canalId: p.conversa.canal_id, workspaceId: ws }) }); }
      catch { alert("A etapa foi salva, mas o aviso no WhatsApp não foi enviado."); }
    }
    setNovaEtapa("");
  };

  if (!p) return <Modal titulo="Pasta da venda" onClose={onClose} maxWidth={980}>{erro ? <Banner tipo="warn">{erro}</Banner> : <div style={{ color: "#94A3B8", padding: 20 }}>Abrindo a pasta…</div>}</Modal>;

  const cli = p.cliente, e = etapa(cli.etapa), faltam = p.checklist.filter((c: any) => !c.ok);
  // 6.3: documentos do cliente que ainda não chegaram (pelo link da área do cliente ou anexados pela equipe).
  const nomesAnexos = (p.anexos || []).map((a: any) => String(a.nome || ""));
  const tem = (re: RegExp) => nomesAnexos.some((n: string) => re.test(n));
  const docsFaltando = [
    !tem(/cliente-identidade-frente|-RG|-CNH/i) && "Foto do RG ou CNH (frente)",
    !tem(/cliente-identidade-verso|-RG|-CNH/i) && "Foto do RG ou CNH (verso)",
    !tem(/cliente-comprovante-residencia|comprovante.{0,4}de.{0,4}endere/i) && "Comprovante de residência (conta de luz, água ou telefone)",
  ].filter(Boolean) as string[];
  const info = (l: string, v: any) => <div style={{ flex: "1 1 170px", minWidth: 0 }}><div style={{ fontSize: 12, color: "#94A3B8", fontWeight: 700 }}>{l}</div><div style={{ fontSize: 13.5, color: "#0F172A", fontWeight: 600, overflowWrap: "anywhere" }}>{v || "—"}</div></div>;

  return (
    <Modal titulo={`Pasta da venda — ${cli.nome}`} onClose={onClose} maxWidth={1020}
      footer={<>
        {p.conversa && <Btn variante="ghost" onClick={() => window.open(`/chatbot?numero=${encodeURIComponent(p.conversa.numero)}`, "_blank")}>💬 Abrir conversa</Btn>}
        <Btn variante="ghost" onClick={() => void copiarResumo()}>📋 Copiar resumo</Btn>
        <Btn variante="ghost" onClick={() => setEditando(true)}>✏️ Editar venda</Btn>
        <Btn variante="ghost" onClick={() => ir?.("contratos", { contratoId: cli.id })}>Ficha do contrato</Btn>
        <Btn onClick={() => baixar(`/api/revisional/vendas/${id}/zip?workspace=${encodeURIComponent(ws)}`, `venda-${id}.zip`, "zip")} disabled={!!ocupado}>{ocupado === "zip" ? "Montando a pasta…" : "⬇ Baixar pasta completa (ZIP)"}</Btn>
      </>}>
      {/* Cabeçalho da pasta: quem é, situação e quanto do checklist já está pronto */}
      <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", background: "linear-gradient(135deg, var(--w-50), #FFFFFF 70%)", border: "1px solid #EEF2F1", borderRadius: 18, padding: "14px 16px" }}>
        {foto
          ? <img src={foto} alt="Selfie do cliente" title="Selfie tirada na assinatura — clique para ampliar" onClick={() => window.open(foto, "_blank")} style={{ width: 72, height: 72, borderRadius: 20, objectFit: "cover", cursor: "zoom-in", boxShadow: "0 0 0 3px #FFFFFF, 0 0 0 5px var(--w-200)" }} />
          : <Avatar nome={cli.nome} tam={56} />}
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: "#0F172A", letterSpacing: "-.01em" }}>{cli.nome}</div>
          <div style={{ fontSize: 12.5, color: "#64748B" }}>{[cli.cpf, cli.telefone].filter(Boolean).join(" · ") || "—"} · Vendedor: <b style={{ color: "#334155" }}>{cli.vendedor}</b></div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}><Pill texto={p.situacao.label} cor={p.situacao.cor} /><Pill texto={`${e.icone} ${e.label}`} cor={e.cor} /></div>
        </div>
        {(() => { const ok = p.checklist.filter((c: any) => c.ok).length, tot = p.checklist.length; return (
          <div style={{ flex: "0 1 200px", minWidth: 160 }} title={faltam.length ? `Falta: ${faltam.map((f: any) => f.label).join(", ")}` : "Tudo pronto"}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700, color: "#64748B", marginBottom: 5 }}><span>Checklist</span><span style={{ color: ok === tot ? "#047857" : "#334155" }}>{ok}/{tot}</span></div>
            <div style={{ height: 8, borderRadius: 999, background: "#EEF2F1", overflow: "hidden" }}><div style={{ width: `${(ok / tot) * 100}%`, height: "100%", borderRadius: 999, background: ok === tot ? "#10B981" : "linear-gradient(90deg, var(--w-400, #34d399), var(--w-600))", transition: "width .3s" }} /></div>
          </div>
        ); })()}
      </div>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", background: "#F3F6F5", borderRadius: 14, padding: 4 }}>
        {ABAS.map(([k, l]) => {
          const n = k === "documentos" ? p.documentos.length + (p.anexos || []).length : k === "contrato" ? p.contratos.length : 0;
          return <button key={k} onClick={() => setAba(k)} style={{ border: 0, cursor: "pointer", borderRadius: 11, padding: "8px 12px", fontSize: 13, fontWeight: 800, background: aba === k ? "#FFFFFF" : "transparent", color: aba === k ? "var(--w-700)" : "#64748B", boxShadow: aba === k ? "0 1px 2px rgba(16,24,40,.08)" : "none", display: "inline-flex", alignItems: "center", gap: 6, transition: "background .15s" }}>
            {l}{n > 0 && <span style={{ fontSize: 11, fontWeight: 800, background: aba === k ? "var(--w-50)" : "#E2E8F0", color: aba === k ? "var(--w-700)" : "#475569", borderRadius: 999, padding: "1px 7px" }}>{n}</span>}
          </button>;
        })}
      </div>

      {editando && <FormVenda ws={ws} cfg={cfg} time={time} gestor={gestor} id={id} pasta={p} onClose={() => setEditando(false)} onSalvo={() => { setEditando(false); void abrir(); onMudou(); }} />}
      {aba === "resumo" && <>
        {p.contratos.some((x: any) => x.status === "concluida") && cli.telefone && (() => {
          // Pós-venda: abre o WhatsApp com o texto pronto (o vendedor revisa e envia).
          const fone = String(cli.telefone).replace(/\D/g, ""), num = fone.startsWith("55") ? fone : "55" + fone;
          const abrirWa = (texto: string, nota: string) => {
            window.open(`https://wa.me/${num}?text=${encodeURIComponent(texto)}`, "_blank");
            void api(`/api/revisional/vendas/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: ws, acao: "registrar", texto: nota, contato: true }) }).catch(() => {});
          };
          const vend = time.find((u) => u.email.toLowerCase() === String(cli.vendedor || "").toLowerCase())?.nome || cli.vendedor;
          return (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", background: "#ECFDF5", borderRadius: 14, padding: "10px 14px", color: "#047857", fontSize: 13 }}>
              <span style={{ flex: "1 1 200px", fontWeight: 700 }}>✍️ Contrato assinado — pós-venda</span>
              <Btn variante="ghost" onClick={() => abrirWa(msgBoasVindas(cfg || {}, cli.nome, vend, ""), "mandou as boas-vindas")}>👋 Boas-vindas</Btn>
              <Btn variante="ghost" onClick={() => abrirWa(msgIndicacao(cfg || {}, cli.nome), "pediu indicação")}>🎁 Pedir indicação</Btn>
              <Btn variante="ghost" onClick={() => abrirWa(msgAvaliacao(cfg || {}, cli.nome), "pediu avaliação")}>⭐ Pedir avaliação</Btn>
            </div>
          );
        })()}
        <Card titulo={faltam.length ? `Falta ${faltam.length} para ficar pronta` : "Pronta para o departamento ✅"} pad={16}
          acao={docsFaltando.length > 0 && cli.telefone ? <Btn variante="ghost" onClick={() => {
            const pr = p.proposta;
            const link = pr?.status === "aceita" && pr?.token ? `${window.location.origin}/revisional/p/${pr.token}` : "";
            abrirWhats(cli.telefone, msgFaltaDocs(cli.nome, docsFaltando, link));
            registrar(ws, id, `pediu documentos: ${docsFaltando.join(", ")}`);
          }}>💬 Pedir o que falta</Btn> : undefined}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{p.checklist.map((c: any) => <span key={c.chave} style={{ padding: "6px 10px", borderRadius: 999, fontSize: 12.5, fontWeight: 700, background: c.ok ? "#ECFDF5" : "#FEF2F2", color: c.ok ? "#047857" : "#B91C1C" }}>{c.ok ? "✓" : "✗"} {c.label}</span>)}</div>
        </Card>
        <Card titulo="Cliente" pad={16}>
          <Row>{info("CPF", cli.cpf)}{info("RG", cli.rg)}{info("Telefone", cli.telefone)}{info("E-mail", cli.email)}</Row>
          <Row>{info("Endereço", [cli.endereco, cli.cidade, cli.estado].filter(Boolean).join(", "))}{info("CEP", cli.cep)}{info("Banco", cli.banco || p.proposta?.dados?.banco)}{info("Nascimento", dataBR(cli.nascimento))}</Row>
        </Card>
        <Card titulo="Andamento" pad={16}>
          {p.revisional?.cancelamento ? <>
            <Banner tipo="warn">Venda cancelada em {quando(p.revisional.cancelamento.em)} por {p.revisional.cancelamento.por}: {p.revisional.cancelamento.motivo}</Banner>
            {p.pode_gerir && <Btn variante="ghost" disabled={!!ocupado} onClick={() => acao({ acao: "reativar" })}>Reativar venda</Btn>}
          </> : <>
            <Row>
              <Field label="Mover para" flex="1 1 220px"><select style={inputSm} value={novaEtapa} onChange={(ev) => { setNovaEtapa(ev.target.value); setTextoAviso((AVISO_ETAPA[ev.target.value] || "").replace("{nome}", String(cli.nome || "").split(" ")[0])); }}><option value="">Escolha a etapa…</option>{ETAPAS.filter((x) => x.key !== cli.etapa).map((x) => <option key={x.key} value={x.key}>{x.icone} {x.label}</option>)}</select></Field>
            </Row>
            {novaEtapa && <>
              {p.conversa?.canal_id ? <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "#334155" }}><input type="checkbox" checked={avisar} onChange={(ev) => setAvisar(ev.target.checked)} /> Avisar o cliente no WhatsApp</label>
                : cli.telefone ? <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "#334155" }}><input type="checkbox" checked={avisar} onChange={(ev) => setAvisar(ev.target.checked)} /> Abrir meu WhatsApp com o aviso para o cliente (você revisa e envia)</label>
                : <div style={{ fontSize: 12.5, color: "#94A3B8" }}>Cliente sem telefone para avisar.</div>}
              {avisar && (p.conversa?.canal_id || cli.telefone) && <textarea style={{ ...inputSm, minHeight: 70, fontFamily: "inherit" }} value={textoAviso} onChange={(ev) => setTextoAviso(ev.target.value)} />}
              <div><Btn onClick={mudarEtapa} disabled={!!ocupado}>{ocupado === "etapa" ? "Salvando…" : "Salvar andamento"}</Btn></div>
            </>}
            <PrazosCaso prazos={p.revisional?.prazos || []} ocupado={!!ocupado} acao={acao} cliente={cli} ws={ws} id={id} />
            <div style={{ borderTop: "1px solid #F1F5F4", paddingTop: 10 }}><Btn variante="danger" disabled={!!ocupado} onClick={() => { const m = prompt("Motivo do cancelamento da venda:"); if (m && m.trim().length >= 3) void acao({ acao: "cancelar", motivo: m.trim() }); }}>Cancelar venda</Btn></div>
          </>}
        </Card>
      </>}

      {aba === "contrato" && (p.contratos.length === 0 ? <Vazio icone="📄" titulo="Nenhum contrato gerado ainda" sub="Gere o contrato pela tela de Contratos ou pela conversa." /> : p.contratos.map((c: any) => (
        <Card key={c.id} titulo={`${c.contrato_nome || "Contrato"} — ${c.status === "concluida" ? "assinado" : c.status}`} pad={16}
          acao={<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {c.status === "concluida" && <Btn variante="ghost" onClick={() => verArquivo(`/api/contratos/${c.id}/arquivo?workspaceId=${encodeURIComponent(ws)}&visualizar=1`)}>Ver PDF assinado</Btn>}
            <Btn variante="ghost" onClick={() => certificado(c)}>📜 Certificado de assinatura</Btn>
          </div>}>
          <div style={{ fontSize: 12.5, color: "#64748B" }}>Criado em {quando(c.created_at)}{c.concluida_em ? ` · concluído em ${quando(c.concluida_em)}` : ""}</div>
          {c.signatarios.map((s: any) => (
            <div key={s.id} style={{ border: "1px solid #EEF2F1", borderRadius: 14, padding: 14, display: "flex", gap: 14, flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {(["selfie", "documento_frente", "documento_verso", "assinatura"] as const).filter((t) => s.tem[t]).map((t) => (
                  <figure key={t} style={{ margin: 0, width: 120 }}>
                    {imgs[`${c.id}:${s.id}:${t}`] === "erro" ? <div style={{ width: 120, height: 120, borderRadius: 10, background: "#FEF2F2", display: "grid", placeItems: "center", color: "#B91C1C", fontSize: 11.5, textAlign: "center", padding: 8 }}>Não foi possível abrir a imagem</div> : imgs[`${c.id}:${s.id}:${t}`] ? <img src={imgs[`${c.id}:${s.id}:${t}`]} alt={t} onClick={() => window.open(imgs[`${c.id}:${s.id}:${t}`], "_blank")} style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 10, border: "1px solid #E2E8F0", cursor: "zoom-in", background: "#F8FAFC" }} /> : <div style={{ width: 120, height: 120, borderRadius: 10, background: "#F1F5F4", display: "grid", placeItems: "center", color: "#94A3B8", fontSize: 12 }}>carregando…</div>}
                    <figcaption style={{ fontSize: 11, color: "#64748B", marginTop: 3 }}>{{ selfie: "Selfie", documento_frente: "Documento (frente)", documento_verso: "Documento (verso)", assinatura: "Assinatura" }[t]}</figcaption>
                  </figure>
                ))}
              </div>
              <div style={{ flex: "1 1 280px", fontSize: 12.5, color: "#334155", lineHeight: 1.7 }}>
                <b style={{ fontSize: 13.5 }}>{s.papel_label || s.papel} — {s.nome}</b><br />
                {s.status === "concluida" ? `✅ Assinou em ${quando(s.assinatura_em)}` : `⏳ ${s.status}`}<br />
                IP: <b>{s.ip || "—"}</b> · Localização: {s.latitude && s.longitude ? <a href={`https://www.google.com/maps?q=${s.latitude},${s.longitude}`} target="_blank" rel="noreferrer">ver no mapa</a> : "não informada"}<br />
                Código de verificação: {s.otp_confirmado_em ? `confirmado (${s.otp_meio || ""})` : "não exigido"} · Biometria: {s.biometria === "selfie_evidencia" ? "selfie no ato" : s.biometria || "—"}
              </div>
            </div>
          ))}
        </Card>
      )))}

      {aba === "documentos" && <Card titulo="Documentos anexados pela equipe" pad={16} acao={
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <select value={tipoAnexo} onChange={(ev) => setTipoAnexo(ev.target.value)} style={{ ...inputSm, width: 190 }}>{["RG ou CNH", "CPF", "Comprovante de endereço", "Contrato do banco", "Boleto ou carnê", "Comprovante de pagamento", "Outro"].map((t) => <option key={t}>{t}</option>)}</select>
          <label style={{ background: "var(--w-600)", color: "#fff", borderRadius: 10, padding: "9px 14px", fontSize: 13, fontWeight: 800, cursor: ocupado ? "wait" : "pointer" }}>
            {ocupado === "anexo" ? "Enviando…" : "📎 Anexar documento"}
            <input type="file" accept="image/*,application/pdf" style={{ display: "none" }} disabled={!!ocupado} onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) void anexar(f); }} />
          </label>
        </div>}>
        {!(p.anexos || []).length ? <div style={{ fontSize: 13, color: "#94A3B8" }}>Nenhum documento anexado. Use o botão para subir RG, comprovante, contrato do banco…</div> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {p.anexos.map((a: any) => (
              <div key={a.nome} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "#F7FAF9", borderRadius: 10 }}>
                <span style={{ fontSize: 18 }}>{/pdf/i.test(a.tipo) ? "📄" : "🖼️"}</span>
                <span style={{ flex: 1, fontSize: 13, color: "#334155", overflowWrap: "anywhere" }}>{a.nome.replace(/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-/, "")}</span>
                <span style={{ fontSize: 12, color: "#94A3B8" }}>{quando(a.em)}</span>
                <Btn variante="ghost" onClick={() => verArquivo(`/api/revisional/vendas/${id}/documento?workspace=${encodeURIComponent(ws)}&arquivo=${encodeURIComponent(a.nome)}`)}>Abrir</Btn>
              </div>
            ))}
          </div>
        )}
      </Card>}

      {aba === "documentos" && (p.documentos.length === 0 ? <Vazio icone="💬" titulo="O cliente ainda não mandou documentos no WhatsApp" sub="Fotos e PDFs que ele enviar na conversa aparecem aqui sozinhos." /> : (
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {p.documentos.map((d: any, i: number) => (
            <figure key={i} style={{ margin: 0, width: 150 }}>
              {d.tipo === "imagem" ? (docs[d.arquivo] ? <img src={docs[d.arquivo]} alt="" onClick={() => window.open(docs[d.arquivo], "_blank")} style={{ width: 150, height: 150, objectFit: "cover", borderRadius: 10, border: "1px solid #E2E8F0", cursor: "zoom-in" }} /> : <div style={{ width: 150, height: 150, borderRadius: 10, background: "#F1F5F4", display: "grid", placeItems: "center", color: "#94A3B8", fontSize: 12 }}>carregando…</div>)
                : <button onClick={() => verArquivo(`/api/whatsapp-media?filename=${encodeURIComponent(d.arquivo)}&workspaceId=${encodeURIComponent(ws)}`)} style={{ width: 150, height: 150, borderRadius: 10, border: "1px solid #E2E8F0", background: "#F8FAFC", cursor: "pointer", fontSize: 13, fontWeight: 700, color: "#334155" }}>{d.tipo === "pdf" ? "📄 PDF" : "📎 Arquivo"}<br /><span style={{ fontSize: 11, color: "#64748B" }}>abrir</span></button>}
              <figcaption style={{ fontSize: 11, color: "#64748B", marginTop: 3 }}>{quando(d.em)}{d.legenda ? ` · ${d.legenda}` : ""}</figcaption>
            </figure>
          ))}
        </div>
      ))}

      {aba === "proposta" && (!p.proposta ? <Vazio icone="📨" titulo="Sem proposta revisional ligada a este cliente" /> : (
        <Card titulo={`Proposta ${p.proposta.numero} — ${p.proposta.status}`} pad={16}>
          <Row>{info("Tipo", p.proposta.tipo)}{info("Banco", p.proposta.dados?.banco)}{info("Valor financiado", p.proposta.dados?.valor_financiado ? brl(p.proposta.dados.valor_financiado) : "")}{info("Prazo / pagas", `${p.proposta.dados?.prazo || "?"} / ${p.proposta.dados?.pagas || "?"}`)}</Row>
          <Row>{info("Parcela atual", p.proposta.dados?.parcela_atual ? brl(p.proposta.dados.parcela_atual) : "")}{info("Parcela corrigida", p.proposta.resultado?.parcela_corrigida ? brl(p.proposta.resultado.parcela_corrigida) : "")}{info("Economia total", p.proposta.resultado?.economia_total ? brl(p.proposta.resultado.economia_total) : "")}{info("Aceita em", quando(p.proposta.respondida_em))}</Row>
          <Row>{info("Consultor", p.proposta.consultor_nome)}{info("Visualizações", p.proposta.visualizacoes)}{info("Criada em", quando(p.proposta.created_at))}{info("Válida até", quando(p.proposta.expira_em))}</Row>
        </Card>
      ))}

      {aba === "prevenda" && (!p.pre_venda ? <Vazio icone="📋" titulo="A Pré-Venda aparece quando a proposta é aceita" /> : (
        <Card titulo={p.pre_venda.pendentes.length ? `Pré-Venda — ${p.pre_venda.pendentes.length} dado(s) faltando` : "Pré-Venda completa ✅"} pad={16}
          acao={<Btn onClick={() => baixar(`/api/pericia/${p.pre_venda.revisional_id}/arquivo?workspace=${encodeURIComponent(ws)}`, `pre-venda-${id}.xlsx`, "xlsx")} disabled={!!ocupado}>{ocupado === "xlsx" ? "Gerando…" : "⬇ Baixar Excel"}</Btn>}>
          {p.pre_venda.pendentes.length ? <div style={{ fontSize: 13, color: "#334155" }}>Falta: {p.pre_venda.pendentes.join(", ")}. <a onClick={() => ir?.("prevenda")} style={{ color: "var(--w-600)", cursor: "pointer", fontWeight: 700 }}>Completar na aba Pré-Venda</a></div> : <div style={{ fontSize: 13, color: "#047857" }}>Todos os dados principais preenchidos.</div>}
        </Card>
      ))}

      {aba === "historico" && (
        <Card titulo="Linha do tempo" pad={16}>
          {(() => {
            const ev: { em: string; txt: string; cor: string }[] = [];
            ev.push({ em: cli.criado_em, txt: "Cliente cadastrado no CRM", cor: "#94A3B8" });
            for (const r of p.propostas) ev.push({ em: r.created_at, txt: `Proposta ${r.numero} criada (${r.status})`, cor: "#2563eb" });
            if (p.proposta?.respondida_em) ev.push({ em: p.proposta.respondida_em, txt: `Cliente ${p.proposta.status === "aceita" ? "aceitou" : "respondeu"} a proposta`, cor: "#16a34a" });
            for (const c of p.contratos) { ev.push({ em: c.created_at, txt: `Contrato gerado: ${c.contrato_nome || ""}`, cor: "#7c3aed" }); for (const s of c.signatarios) if (s.assinatura_em) ev.push({ em: s.assinatura_em, txt: `${s.papel_label || s.papel} assinou (${s.nome})`, cor: "#16a34a" }); }
            for (const d of p.documentos) ev.push({ em: d.em, txt: "Cliente mandou documento no WhatsApp", cor: "#0891b2" });
            for (const h of p.revisional?.historico || []) ev.push({ em: h.em, txt: `${h.nota}${h.por ? ` · ${h.por}` : ""}`, cor: h.etapa ? etapa(h.etapa).cor : "#64748b" });
            if (p.pode_gerir) for (const a of p.revisional?.acessos || []) ev.push({ em: a.em, txt: `👁 ${a.por} ${a.acao}`, cor: "#CBD5E1" });
            return ev.filter((x) => x.em).sort((a, b) => String(b.em).localeCompare(String(a.em))).map((x, i) => (
              <div key={i} style={{ display: "flex", gap: 10, fontSize: 13, padding: "4px 0" }}>
                <span style={{ width: 8, height: 8, borderRadius: 8, background: x.cor, marginTop: 6, flexShrink: 0 }} />
                <div><div style={{ color: "#0F172A" }}>{x.txt}</div><div style={{ color: "#94A3B8", fontSize: 11.5 }}>{quando(x.em)}</div></div>
              </div>
            ));
          })()}
        </Card>
      )}
    </Modal>
  );
}

// Lançar uma venda nova ou editar a existente (cliente, contrato, honorários, vendedor e andamento).
function FormVenda({ ws, cfg, time, gestor, id, pasta, onClose, onSalvo }: { ws: string; cfg: any; time: { email: string; nome: string }[]; gestor: boolean; id?: number; pasta?: any; onClose: () => void; onSalvo: (id?: number) => void }) {
  const c = pasta?.cliente || {}, r = pasta?.revisional || {};
  const fmt = (v: any) => (v === undefined || v === null || v === 0 || v === "" ? "" : String(v).replace(".", ","));
  const [f, setF] = useState<Record<string, string>>({
    nome: c.nome || "", cpf: c.cpf || "", rg: c.rg || "", telefone1: c.telefone || "", email: c.email || "", data_nascimento: c.nascimento || "",
    endereco: c.endereco || "", cep: c.cep || "", cidade: c.cidade || "", estado: c.estado || "",
    operadora: c.banco || pasta?.proposta?.dados?.banco || "", plano: c.modalidade || (cfg?.modalidades?.[0]?.key || "veiculo"),
    numero_contrato: r.numero_contrato || "", data_contrato: r.data_contrato || "", valor_financiado: fmt(r.valor_financiado), prazo: fmt(r.prazo), parcela: fmt(r.parcela), parcelas_pagas: fmt(r.parcelas_pagas),
    honorarios_entrada: fmt(r.honorarios_entrada ?? (id ? "" : cfg?.honorarios_entrada)), honorarios_exito: fmt(r.honorarios_exito ?? (id ? "" : cfg?.honorarios_exito)), observacoes: r.observacoes || "",
    vendedor: c.vendedor_email || "", status_venda: c.etapa || "DOCUMENTACAO", motivo: "",
  });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const set = (k: string) => (e: any) => setF((x) => ({ ...x, [k]: e.target.value }));
  const assinada = pasta?.situacao?.chave === "assinada";
  const inp = (k: string, extra: any = {}) => <input style={inputSm} value={f[k]} onChange={set(k)} {...extra} />;

  const salvar = async () => {
    setSalvando(true); setErro("");
    try {
      const corpo = {
        workspace: ws, ...(id ? { acao: "editar" } : {}),
        cliente: Object.fromEntries(["nome", "cpf", "rg", "telefone1", "email", "data_nascimento", "endereco", "cep", "cidade", "estado", "operadora", "plano"].map((k) => [k, f[k]])),
        revisional: Object.fromEntries(["numero_contrato", "data_contrato", "valor_financiado", "prazo", "parcela", "parcelas_pagas", "honorarios_entrada", "honorarios_exito", "observacoes"].map((k) => [k, f[k]])),
        ...(gestor ? { vendedor: f.vendedor } : {}), status_venda: f.status_venda, motivo: f.motivo,
      };
      const r2 = await api(id ? `/api/revisional/vendas/${id}` : "/api/revisional/vendas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      const j = await r2.json();
      onSalvo(j.id);
    } catch (e: any) { setErro(e.message); }
    finally { setSalvando(false); }
  };

  return (
    <Modal titulo={id ? `Editar venda — ${c.nome}` : "Nova venda"} onClose={onClose} maxWidth={860}
      footer={<><Btn variante="ghost" onClick={onClose}>Cancelar</Btn><Btn onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : id ? "Salvar alterações" : "Lançar venda"}</Btn></>}>
      {!id && <Banner tipo="info">Use para o cliente que fechou fora do link de proposta. As vendas que vêm da proposta aceita ou do contrato assinado aparecem sozinhas.</Banner>}
      {erro && <Banner tipo="warn">{erro}</Banner>}
      <Card titulo="Cliente" pad={16}>
        <Row><Field label="Nome completo" flex="2 1 260px">{inp("nome")}</Field><Field label="CPF" flex="1 1 150px">{inp("cpf", { inputMode: "numeric" })}</Field><Field label="RG" flex="1 1 120px">{inp("rg")}</Field></Row>
        <Row><Field label="WhatsApp / telefone" flex="1 1 160px">{inp("telefone1", { inputMode: "tel" })}</Field><Field label="E-mail" flex="1 1 200px">{inp("email")}</Field><Field label="Nascimento" flex="0 1 160px">{inp("data_nascimento", { type: "date" })}</Field></Row>
        <Row><Field label="Endereço" flex="2 1 260px">{inp("endereco")}</Field><Field label="CEP" flex="0 1 120px">{inp("cep")}</Field><Field label="Cidade" flex="1 1 140px">{inp("cidade")}</Field><Field label="UF" flex="0 0 70px">{inp("estado", { maxLength: 2 })}</Field></Row>
      </Card>
      <Card titulo="Contrato do cliente" pad={16}>
        <Row><Field label="Banco / financeira" flex="1 1 200px">{inp("operadora")}</Field>
          <Field label="Modalidade" flex="1 1 180px"><select style={inputSm} value={f.plano} onChange={set("plano")}>{(cfg?.modalidades || []).map((m: any) => <option key={m.key} value={m.key}>{m.icone} {m.label}</option>)}</select></Field>
          <Field label="Nº do contrato" flex="1 1 150px">{inp("numero_contrato")}</Field><Field label="Data do contrato" flex="0 1 160px">{inp("data_contrato", { type: "date" })}</Field></Row>
        <Row><Field label="Valor financiado (R$)" flex="1 1 140px">{inp("valor_financiado", { inputMode: "decimal" })}</Field><Field label="Prazo (meses)" flex="1 1 100px">{inp("prazo", { inputMode: "numeric" })}</Field>
          <Field label="Parcela (R$)" flex="1 1 120px">{inp("parcela", { inputMode: "decimal" })}</Field><Field label="Parcelas pagas" flex="1 1 100px">{inp("parcelas_pagas", { inputMode: "numeric" })}</Field></Row>
      </Card>
      <Card titulo="Venda" pad={16}>
        <Row>
          {gestor && <Field label="Vendedor" flex="1 1 200px"><select style={inputSm} value={f.vendedor} onChange={set("vendedor")}><option value="">{id ? "— manter —" : "Eu mesmo"}</option>{time.map((u) => <option key={u.email} value={u.email}>{u.nome || u.email}</option>)}</select></Field>}
          <Field label="Andamento" flex="1 1 200px"><select style={inputSm} value={f.status_venda} onChange={set("status_venda")}>{ETAPAS.map((e) => <option key={e.key} value={e.key}>{e.icone} {e.label}</option>)}</select></Field>
          <Field label="Honorários — entrada (R$)" flex="1 1 160px">{inp("honorarios_entrada", { inputMode: "decimal" })}</Field>
          <Field label="Êxito (% do benefício)" flex="0 1 150px">{inp("honorarios_exito", { inputMode: "decimal" })}</Field>
        </Row>
        <Field label="Observações"><textarea style={{ ...inputSm, minHeight: 64, resize: "vertical", fontFamily: "inherit" }} value={f.observacoes} onChange={set("observacoes")} /></Field>
        {assinada && <Field label="Motivo da alteração (obrigatório: o contrato já está assinado)"><input style={inputSm} value={f.motivo} onChange={set("motivo")} placeholder="Ex.: cliente corrigiu o endereço" /></Field>}
      </Card>
    </Modal>
  );
}

// 5.5: meta do mês (definida na aba Equipe), quanto falta e a comissão prevista.
function MetaDoMes({ vendas, metas, pct, gestor, vendedor, time, meuEmail }: { vendas: any[]; metas: Record<string, { contratos: number; honorarios: number }>; pct: number; gestor: boolean; vendedor: string; time: { email: string; nome: string }[]; meuEmail: string }) {
  const mes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()).slice(0, 7);
  const alvo: string[] | null = gestor
    ? (vendedor ? time.filter((u) => u.nome === vendedor || u.email === vendedor).map((u) => u.email.toLowerCase()) : null)
    : (meuEmail ? [meuEmail] : []);
  const chaves = alvo || Object.keys(metas);
  const meta = chaves.reduce((s, e) => ({ contratos: s.contratos + Number(metas[e]?.contratos || 0), honorarios: s.honorarios + Number(metas[e]?.honorarios || 0) }), { contratos: 0, honorarios: 0 });
  if (!meta.contratos && !meta.honorarios) return null;
  const doMes = vendas.filter((v) => v.situacao?.chave !== "cancelada" && v.assinada_em
    && new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(v.assinada_em)).slice(0, 7) === mes
    && (!alvo || alvo.includes(String(v.vendedor_email || "").toLowerCase())));
  const feitos = doMes.length, hon = doMes.reduce((s, v) => s + (v.honorarios || 0), 0);
  const hoje = new Date(), fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate(), restam = Math.max(0, fim - hoje.getDate());
  const Barra = ({ rotulo, feito, total, fmt }: { rotulo: string; feito: number; total: number; fmt: (n: number) => string }) => {
    const p = Math.min(100, total ? (feito / total) * 100 : 0), ok = feito >= total;
    return (
      <div style={{ flex: "1 1 220px", minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#475569", marginBottom: 5 }}>
          <span>{rotulo}</span><span><b style={{ color: ok ? C.green : "#0F172A" }}>{fmt(feito)}</b> de {fmt(total)}</span>
        </div>
        <div style={{ height: 8, borderRadius: 99, background: "#EEF2F1", overflow: "hidden" }}><div style={{ width: `${p}%`, height: "100%", background: ok ? C.green : "linear-gradient(90deg, var(--w-400, #34d399), var(--w-600))" }} /></div>
        <div style={{ fontSize: 11.5, color: ok ? C.green : "#94A3B8", marginTop: 4 }}>{ok ? "Meta batida! 🎉" : `faltam ${fmt(total - feito)}`}</div>
      </div>
    );
  };
  return (
    <Card titulo={`🎯 Meta do mês${gestor ? (vendedor ? ` · ${vendedor}` : " · equipe toda") : ""}`} pad={16}>
      <div style={{ display: "flex", gap: 22, flexWrap: "wrap", alignItems: "flex-start" }}>
        {meta.contratos > 0 && <Barra rotulo="Contratos assinados" feito={feitos} total={meta.contratos} fmt={(n) => String(n)} />}
        {meta.honorarios > 0 && <Barra rotulo="Honorários fechados" feito={hon} total={meta.honorarios} fmt={brl} />}
        {pct > 0 && (
          <div style={{ flex: "0 1 200px" }}>
            <div style={{ fontSize: 12.5, color: "#475569" }}>Comissão prevista do mês ({pct}%)</div>
            <div style={{ fontSize: 20, fontWeight: 800, color: "var(--w-700)" }}>{brl(hon * pct / 100)}</div>
            <div style={{ fontSize: 11.5, color: "#94A3B8" }}>sobre os honorários fechados · {restam === 0 ? "último dia do mês" : `${restam} dia${restam === 1 ? "" : "s"} para o fim do mês`}</div>
          </div>
        )}
      </div>
    </Card>
  );
}
// 6.6: prazos e audiências do caso. O servidor avisa o vendedor e o gestor 3 dias e 1 dia antes.
const TIPOS_PRAZO = ["Audiência", "Prazo processual", "Perícia", "Reunião com o cliente", "Outro"];
function PrazosCaso({ prazos, ocupado, acao, cliente, ws, id }: { prazos: any[]; ocupado: boolean; acao: (c: any) => Promise<boolean>; cliente: any; ws: string; id: number }) {
  const [novo, setNovo] = useState<{ tipo: string; texto: string; dia: string; hora: string } | null>(null);
  const lista = [...prazos].sort((a, b) => Number(!!a.feito_em) - Number(!!b.feito_em) || String(a.em).localeCompare(String(b.em)));
  const salvar = async () => {
    if (!novo?.dia) { alert("Escolha a data."); return; }
    const titulo = [novo.tipo === "Outro" ? "" : novo.tipo, novo.texto.trim()].filter(Boolean).join(" — ");
    if (await acao({ acao: "prazo", op: "adicionar", titulo: titulo || "Prazo", em: novo.hora ? `${novo.dia}T${novo.hora}` : novo.dia })) setNovo(null);
  };
  return (
    <div style={{ borderTop: "1px solid #F1F5F4", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <b style={{ fontSize: 13.5, color: "#0F172A" }}>📅 Prazos e audiências</b>
        <span style={{ fontSize: 12, color: "#94A3B8" }}>avisamos 3 dias e 1 dia antes</span>
        {!novo && <span style={{ marginLeft: "auto" }}><Btn variante="ghost" onClick={() => setNovo({ tipo: TIPOS_PRAZO[0], texto: "", dia: "", hora: "" })}>＋ Marcar prazo</Btn></span>}
      </div>
      {novo && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", background: "#F7FAF9", borderRadius: 12, padding: 10 }}>
          <Field label="O que é" flex="0 1 170px"><select style={inputSm} value={novo.tipo} onChange={(ev) => setNovo({ ...novo, tipo: ev.target.value })}>{TIPOS_PRAZO.map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Detalhe (opcional)" flex="1 1 200px"><input style={inputSm} value={novo.texto} onChange={(ev) => setNovo({ ...novo, texto: ev.target.value })} placeholder="Ex.: conciliação, 2ª Vara Cível" /></Field>
          <Field label="Data" flex="0 1 150px"><input type="date" style={inputSm} value={novo.dia} onChange={(ev) => setNovo({ ...novo, dia: ev.target.value })} /></Field>
          <Field label="Hora" flex="0 1 110px"><input type="time" style={inputSm} value={novo.hora} onChange={(ev) => setNovo({ ...novo, hora: ev.target.value })} /></Field>
          <Btn onClick={() => void salvar()} disabled={ocupado}>Salvar</Btn>
          <Btn variante="ghost" onClick={() => setNovo(null)}>Cancelar</Btn>
        </div>
      )}
      {lista.length === 0 && !novo && <div style={{ fontSize: 12.5, color: "#94A3B8" }}>Nenhum prazo marcado.</div>}
      {lista.map((x) => { const n = diasAte(x.em); return (
        <div key={x.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "7px 10px", borderRadius: 10, background: x.feito_em ? "#F8FAFC" : n <= 1 && n >= 0 ? "#FEF2F2" : "#F7FAF9", opacity: x.feito_em ? 0.6 : 1, fontSize: 13 }}>
          <b style={{ minWidth: 92, color: "#334155" }}>{quandoPrazo(x.em)}</b>
          <span style={{ flex: "1 1 180px", color: "#0F172A", textDecoration: x.feito_em ? "line-through" : "none" }}>{x.titulo}</span>
          {!x.feito_em && <span style={{ fontSize: 12, fontWeight: 700, color: n <= 1 ? "#B91C1C" : "#64748B" }}>{n < 0 ? "já passou" : n === 0 ? "hoje" : n === 1 ? "amanhã" : `em ${n} dias`}</span>}
          {!x.feito_em && cliente.telefone && <Btn variante="ghost" onClick={() => { abrirWhats(cliente.telefone, msgPrazoCliente(cliente.nome, x.titulo, quandoPrazo(x.em))); registrar(ws, id, `avisou o cliente do prazo: ${x.titulo}`); }}>💬 Avisar cliente</Btn>}
          <Btn variante="ghost" disabled={ocupado} onClick={() => void acao({ acao: "prazo", op: "feito", id: x.id })}>{x.feito_em ? "Reabrir" : "✓ Cumprido"}</Btn>
          <Btn variante="ghost" disabled={ocupado} onClick={() => { if (confirm(`Remover "${x.titulo}"?`)) void acao({ acao: "prazo", op: "remover", id: x.id }); }}>🗑</Btn>
        </div>
      ); })}
    </div>
  );
}