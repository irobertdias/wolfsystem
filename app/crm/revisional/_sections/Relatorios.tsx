"use client";
import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { categoriaRecusa, ROTULO_RECUSA, type CategoriaRecusa } from "../../../lib/revisional-recusa";
import { Page, PageHeader, Stats, Stat, Table, Card, Btn, Vazio, Pill, inputSm, tdStyle, C } from "../../financeiro/_sections/_ui";
import { ETAPAS, rev, calcular, honorariosPrevistos, brl, pctBR, num, dataBR, hoje, baixarCSV, type Contrato } from "../_dados";

type Agrupar = "etapa" | "banco" | "modalidade" | "mes";

export default function Relatorios({ dados }: any) {
  const { contratos, cfg } = dados;
  const [agrupar, setAgrupar] = useState<Agrupar>("etapa");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");

  const linhas = contratos
    .filter((c: Contrato) => { const dt = (c.data_proposta || c.created_at || "").slice(0, 10); return (!de || dt >= de) && (!ate || dt <= ate); })
    .map((c: Contrato) => { const d = rev(c), calc = calcular(d, c.plano, cfg); return { c, d, calc, hon: honorariosPrevistos(d, calc, cfg) }; });

  const chave = (l: any) => {
    if (agrupar === "etapa") { const e = ETAPAS.find((x) => x.key === (l.c.status_venda || "NOVO")); return e ? `${e.icone} ${e.label}` : l.c.status_venda; }
    if (agrupar === "banco") return (l.c.operadora || "").trim() || "Sem banco";
    if (agrupar === "modalidade") { const m = cfg.modalidades.find((x: any) => x.key === l.c.plano); return m ? `${m.icone} ${m.label}` : "Outro"; }
    return (l.c.data_proposta || l.c.created_at || "").slice(0, 7).split("-").reverse().join("/");
  };

  const grupos: Record<string, any> = {};
  linhas.forEach((l: any) => {
    const k = chave(l);
    const g = (grupos[k] = grupos[k] || { nome: k, qtd: 0, financiado: 0, beneficio: 0, abusivos: 0, honorarios: 0, somaTaxa: 0, comTaxa: 0 });
    g.qtd++; g.financiado += num(l.d.valor_financiado); g.beneficio += l.calc.beneficio; g.honorarios += l.hon.total;
    if (l.calc.abusiva) g.abusivos++;
    if (l.calc.valido) { g.somaTaxa += l.calc.taxaContratada; g.comTaxa++; }
  });
  const ordem = Object.values(grupos).sort((a: any, b: any) => (agrupar === "mes" ? b.nome.split("/").reverse().join("").localeCompare(a.nome.split("/").reverse().join("")) : b.qtd - a.qtd));
  const max = Math.max(...ordem.map((g: any) => g.beneficio), 1);

  const tot = {
    qtd: linhas.length,
    financiado: linhas.reduce((s: number, l: any) => s + num(l.d.valor_financiado), 0),
    beneficio: linhas.reduce((s: number, l: any) => s + l.calc.beneficio, 0),
    honorarios: linhas.reduce((s: number, l: any) => s + l.hon.total, 0),
  };

  const exportar = () => baixarCSV(`contratos-revisional-${hoje()}.csv`, [
    ["Cliente", "CPF", "Telefone", "Banco", "Modalidade", "Nº contrato", "Data contrato", "Valor financiado", "Prazo", "Parcela", "Taxa contratada % a.m.", "Taxa média % a.m.", "Parcela revisada", "Benefício", "Honorários previstos", "Etapa", "Processo", "Cadastrado em"],
    ...linhas.map((l: any) => [
      l.c.nome, l.c.cpf || "", l.c.telefone1 || "", l.c.operadora || "", cfg.modalidades.find((m: any) => m.key === l.c.plano)?.label || "", l.d.numero_contrato || "", dataBR(l.d.data_contrato),
      fmtN(l.d.valor_financiado), l.d.prazo || "", fmtN(l.calc.parcelaContratada), fmtN(l.calc.taxaContratada), fmtN(l.calc.taxaMedia), fmtN(l.calc.parcelaRevisada), fmtN(l.calc.beneficio), fmtN(l.hon.total),
      ETAPAS.find((e) => e.key === (l.c.status_venda || "NOVO"))?.label || l.c.status_venda, l.d.processo_numero || "", dataBR(l.c.data_proposta || l.c.created_at),
    ]),
  ]);

  const chip = (k: Agrupar, l: string) => (
    <button key={k} onClick={() => setAgrupar(k)} style={{ border: `1px solid ${agrupar === k ? C.amber : "#E6ECEA"}`, background: agrupar === k ? `${C.amber}14` : "#fff", color: agrupar === k ? C.amber : "#475569", borderRadius: 20, padding: "7px 14px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>{l}</button>
  );

  return (
    <Page>
      <PageHeader icone="📈" titulo="Relatórios" subtitulo="Carteira de contratos agrupada como você precisar" acao={<Btn variante="ghost" onClick={exportar}>Exportar contratos (CSV)</Btn>} />

      <RelatorioMes ws={dados.wsId || ""} contratos={contratos} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {chip("etapa", "Por etapa")}{chip("banco", "Por banco")}{chip("modalidade", "Por modalidade")}{chip("mes", "Por mês de cadastro")}
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 12, color: "#64748B" }}>Cadastrados de</span>
        <input type="date" value={de} onChange={(e) => setDe(e.target.value)} style={{ ...inputSm, width: 150 }} />
        <span style={{ fontSize: 12, color: "#64748B" }}>até</span>
        <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} style={{ ...inputSm, width: 150 }} />
      </div>

      <Stats>
        <Stat label="Contratos" valor={tot.qtd} icone="📑" cor={C.blue} />
        <Stat label="Valor financiado" valor={brl(tot.financiado)} icone="🏦" cor={C.slate} />
        <Stat label="Benefício estimado" valor={brl(tot.beneficio)} icone="💎" cor={C.green} />
        <Stat label="Honorários previstos" valor={brl(tot.honorarios)} icone="💰" cor={C.amber} />
      </Stats>

      <Card titulo="Benefício estimado por grupo">
        {ordem.length === 0 ? <Vazio icone="📈" titulo="Sem dados no período" /> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {ordem.map((g: any) => (
              <div key={g.nome}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#334155", marginBottom: 4 }}><span>{g.nome}</span><b style={{ color: C.green }}>{brl(g.beneficio)}</b></div>
                <div style={{ height: 8, background: "#F1F5F4", borderRadius: 6, overflow: "hidden" }}><div style={{ width: `${(g.beneficio / max) * 100}%`, height: "100%", background: `linear-gradient(90deg, ${C.green}, #4ade80)`, borderRadius: 6 }} /></div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Table cols={[{ label: "Grupo" }, { label: "Contratos", align: "center" }, { label: "Financiado", align: "right" }, { label: "Taxa média contratada", align: "center" }, { label: "Acima da média", align: "center" }, { label: "Benefício", align: "right" }, { label: "Honorários", align: "right" }]}
        empty={ordem.length === 0 ? <Vazio icone="📈" titulo="Sem dados no período" /> : undefined}>
        {ordem.map((g: any) => (
          <tr key={g.nome}>
            <td style={{ ...tdStyle, fontWeight: 700 }}>{g.nome}</td>
            <td style={{ ...tdStyle, textAlign: "center" }}>{g.qtd}</td>
            <td style={{ ...tdStyle, textAlign: "right" }}>{brl(g.financiado)}</td>
            <td style={{ ...tdStyle, textAlign: "center" }}>{g.comTaxa ? `${pctBR(g.somaTaxa / g.comTaxa)} a.m.` : "—"}</td>
            <td style={{ ...tdStyle, textAlign: "center" }}>{g.abusivos ? <Pill texto={`${g.abusivos}`} cor={C.red} /> : "—"}</td>
            <td style={{ ...tdStyle, textAlign: "right", fontWeight: 800, color: C.green }}>{brl(g.beneficio)}</td>
            <td style={{ ...tdStyle, textAlign: "right" }}>{brl(g.honorarios)}</td>
          </tr>
        ))}
      </Table>
    </Page>
  );
}

const fmtN = (n: any) => (Number.isFinite(Number(n)) && Number(n) ? Number(n).toFixed(2).replace(".", ",") : "");

// 5.6: relatório do mês para o dono — funil por vendedor, motivos de recusa e honorários.
function mesAtualBR() { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()).slice(0, 7); }
function mesAnterior(m: string) { const [a, n] = m.split("-").map(Number); return n === 1 ? `${a - 1}-12` : `${a}-${String(n - 1).padStart(2, "0")}`; }
function nomeMes(m: string) { const [a, n] = m.split("-").map(Number); return new Date(a, n - 1, 15).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }); }

function RelatorioMes({ ws, contratos }: { ws: string; contratos: Contrato[] }) {
  const [mes, setMes] = useState(() => (new Date().getDate() <= 5 ? mesAnterior(mesAtualBR()) : mesAtualBR()));
  const [d, setD] = useState<any>(null);
  const [semAcesso, setSemAcesso] = useState(false);
  useEffect(() => {
    if (!ws) return;
    let vivo = true;
    setD(null);
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch(`/api/revisional/equipe?workspace=${encodeURIComponent(ws)}&relatorio=${mes}`, { cache: "no-store", headers: session ? { Authorization: `Bearer ${session.access_token}` } : {} });
      if (!vivo) return;
      if (r.status === 403) { setSemAcesso(true); return; }
      setD(await r.json().catch(() => null));
    })().catch(() => {});
    return () => { vivo = false; };
  }, [ws, mes]);
  if (semAcesso) return null;

  // Honorários: o que foi pago no mês, o que ficou para receber e o que está vencido.
  let recebido = 0, aReceber = 0, vencido = 0;
  const hojeS = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  for (const c of contratos) {
    for (const p of (rev(c).honorarios_parcelas || []) as any[]) {
      if (p?.pago_em) { if (String(p.pago_em).slice(0, 7) === mes) recebido += Number(p.valor || 0); }
      else { aReceber += Number(p?.valor || 0); if (p?.vencimento && String(p.vencimento) < hojeS) vencido += Number(p.valor || 0); }
    }
  }
  const vend: any[] = d?.vendedores || [];
  const t = vend.reduce((s, v) => ({ enviadas: s.enviadas + v.enviadas, abertas: s.abertas + v.abertas, aceitas: s.aceitas + v.aceitas, assinadas: s.assinadas + v.assinadas }), { enviadas: 0, abertas: 0, aceitas: 0, assinadas: 0 });
  const cont: Partial<Record<CategoriaRecusa, number>> = {};
  for (const m of (d?.motivos || []) as string[]) { const k = categoriaRecusa(m); cont[k] = (cont[k] || 0) + 1; }
  const motivos = (Object.entries(cont) as [CategoriaRecusa, number][]).sort((a, b) => b[1] - a[1]);
  const pc = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const opcoes = Array.from({ length: 12 }, (_, i) => { let m = mesAtualBR(); for (let k = 0; k < i; k++) m = mesAnterior(m); return m; });

  return (
    <Card titulo={`📊 Relatório do mês — ${nomeMes(mes)}`} pad={16} acao={<select value={mes} onChange={(e) => setMes(e.target.value)} style={{ ...inputSm, width: 190 }}>{opcoes.map((m) => <option key={m} value={m}>{nomeMes(m)}</option>)}</select>}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        {[["📨 Enviadas", t.enviadas, ""], ["👀 Abertas", t.abertas, pc(t.abertas, t.enviadas)], ["✅ Aceitas", t.aceitas, pc(t.aceitas, t.enviadas)], ["✍️ Assinadas", t.assinadas, ""]].map(([l, v, p]) => (
          <div key={String(l)} style={{ flex: "1 1 120px", background: "#F7FAF9", borderRadius: 12, padding: "10px 12px" }}>
            <div style={{ fontSize: 12, color: "#64748B" }}>{l}</div>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{v}{p ? <span style={{ fontSize: 12, color: "#94A3B8", fontWeight: 700 }}> · {p}</span> : null}</div>
          </div>
        ))}
        {[["💰 Recebido no mês", recebido, C.green], ["📅 A receber", aReceber, "#334155"], ["⚠️ Em atraso", vencido, vencido ? C.red : "#94A3B8"]].map(([l, v, cor]) => (
          <div key={String(l)} style={{ flex: "1 1 140px", background: "#F7FAF9", borderRadius: 12, padding: "10px 12px" }}>
            <div style={{ fontSize: 12, color: "#64748B" }}>{l}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: String(cor) }}>{brl(Number(v))}</div>
          </div>
        ))}
      </div>
      {!d ? <div style={{ color: "#94A3B8", fontSize: 13 }}>Carregando…</div> : (
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ flex: "2 1 420px", minWidth: 0 }}>
            <Table cols={[{ label: "Vendedor" }, { label: "Enviadas", align: "center" }, { label: "Abertas", align: "center" }, { label: "Aceitas", align: "center" }, { label: "Assinadas", align: "center" }, { label: "Conversão", align: "center" }]}
              empty={!vend.length ? <Vazio icone="📊" titulo="Nada neste mês" /> : undefined}>
              {vend.map((v) => (
                <tr key={v.email || v.nome}>
                  <td style={tdStyle}><b>{v.nome}</b></td>
                  <td style={{ ...tdStyle, textAlign: "center" }}>{v.enviadas}</td>
                  <td style={{ ...tdStyle, textAlign: "center" }}>{v.abertas}</td>
                  <td style={{ ...tdStyle, textAlign: "center", color: C.green, fontWeight: 700 }}>{v.aceitas}</td>
                  <td style={{ ...tdStyle, textAlign: "center", color: C.purple, fontWeight: 800 }}>{v.assinadas}</td>
                  <td style={{ ...tdStyle, textAlign: "center" }}>{pc(v.aceitas, v.enviadas)}</td>
                </tr>
              ))}
            </Table>
          </div>
          <div style={{ flex: "1 1 220px" }}>
            <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>Por que recusaram</div>
            {!motivos.length ? <div style={{ fontSize: 12.5, color: "#94A3B8" }}>Nenhuma recusa no mês.</div> : motivos.map(([k, n]) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "6px 0", borderBottom: "1px solid #F1F5F4" }}>
                <span>{ROTULO_RECUSA[k]}</span><b>{n}</b>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}