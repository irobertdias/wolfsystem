"use client";
import { useMemo, useState } from "react";
import { Page, PageHeader, Stats, Stat, Table, Vazio, Btn, Pill, Card, inputSm, tdStyle, C } from "../../financeiro/_sections/_ui";
import { rev, calcular, honorariosPrevistos, salvarContrato, etapa, brl, dataBR, hoje, baixarCSV, type Contrato } from "../_dados";
import { pixCopiaECola } from "../../../lib/revisional-lembretes";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const extenso = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
// 6.7: recibo da parcela paga (abre para salvar em PDF ou imprimir).
function abrirRecibo(p: any, cfg: any) {
  const c = p.contrato, recebedor = String(cfg.pix_nome || "").trim() || "o escritório";
  const doc = String(c.cpf || "").trim();
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Recibo - ${esc(c.nome)} - parcela ${esc(p.n)}</title>
<style>body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;background:#f3f6f5;margin:0;padding:28px}main{max-width:640px;margin:0 auto;background:#fff;border-radius:16px;padding:34px 38px;box-shadow:0 10px 30px -18px rgba(15,23,42,.4)}
h1{font-size:22px;margin:0 0 4px;letter-spacing:.04em}.n{color:#64748b;font-size:13px}.valor{font-size:28px;font-weight:800;margin:22px 0 6px}p{line-height:1.7;font-size:15px}.ass{margin-top:56px;border-top:1px solid #94a3b8;padding-top:8px;text-align:center;font-size:13px;color:#334155}
@media print{body{background:#fff;padding:0}main{box-shadow:none}button{display:none}}</style></head><body><main>
<h1>RECIBO</h1><div class="n">Honorários · parcela ${esc(p.n)}</div>
<div class="valor">${esc(extenso(Number(p.valor || 0)))}</div>
<p>Recebemos de <b>${esc(c.nome)}</b>${doc ? `, CPF/CNPJ ${esc(doc)},` : ""} a importância de <b>${esc(extenso(Number(p.valor || 0)))}</b>, referente à parcela <b>${esc(p.n)}</b> dos honorários do serviço de revisão contratual${c.operadora ? ` (contrato com ${esc(c.operadora)})` : ""}, com vencimento em ${esc(dataBR(p.vencimento))}, paga em <b>${esc(dataBR(p.pago_em))}</b>.</p>
<p>Para clareza, firmamos o presente recibo.</p>
<p style="margin-top:26px">${esc(new Date(String(p.pago_em).slice(0, 10) + "T12:00:00").toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" }))}</p>
<div class="ass">${esc(recebedor)}</div>
<p style="text-align:center;margin-top:24px"><button onclick="print()" style="padding:10px 18px;border-radius:10px;border:0;background:#059669;color:#fff;font-weight:700;cursor:pointer">Salvar em PDF / imprimir</button></p>
</main></body></html>`;
  const w = window.open("", "_blank");
  if (!w) { alert("Libere as janelas (pop-up) para abrir o recibo."); return; }
  w.document.write(html); w.document.close();
}

type Filtro = "aberto" | "atrasado" | "pago" | "todos";

export default function Honorarios({ dados, ir }: any) {
  const { wsId, contratos, cfg, carregando, carregar } = dados;
  const [filtro, setFiltro] = useState<Filtro>("aberto");
  const [mes, setMes] = useState("");
  const [ocupado, setOcupado] = useState<string | null>(null);

  const parcelas = useMemo(() => contratos.flatMap((c: Contrato) => (rev(c).honorarios_parcelas || []).map((p, idx) => ({ ...p, idx, contrato: c }))), [contratos]);
  const atrasada = (p: any) => !p.pago_em && p.vencimento < hoje();

  const lista = parcelas
    .filter((p: any) => filtro === "todos" || (filtro === "pago" ? !!p.pago_em : filtro === "atrasado" ? atrasada(p) : !p.pago_em))
    .filter((p: any) => !mes || (p.pago_em || p.vencimento).slice(0, 7) === mes)
    .sort((a: any, b: any) => a.vencimento.localeCompare(b.vencimento));

  const soma = (arr: any[]) => arr.reduce((s, p) => s + (p.valor || 0), 0);
  const mesAtual = hoje().slice(0, 7);
  const recebidoMes = soma(parcelas.filter((p: any) => (p.pago_em || "").slice(0, 7) === mesAtual));
  const aReceber = soma(parcelas.filter((p: any) => !p.pago_em));
  const emAtraso = soma(parcelas.filter(atrasada));
  const recebidoTotal = soma(parcelas.filter((p: any) => p.pago_em));

  const exitos = contratos
    .map((c: Contrato) => { const d = rev(c), calc = calcular(d, c.plano, cfg); return { c, calc, hon: honorariosPrevistos(d, calc, cfg) }; })
    .filter((l: any) => l.calc.valido && l.hon.exito > 0 && l.c.status_venda !== "PERDIDO")
    .sort((a: any, b: any) => b.hon.exito - a.hon.exito);

  // Lembrete: o que vence nos próximos 3 dias e o que já atrasou (sem baixa).
  const em3 = (() => { const d = new Date(); d.setDate(d.getDate() + 3); return d.toISOString().slice(0, 10); })();
  const vencendo = parcelas.filter((p: any) => !p.pago_em && p.vencimento >= hoje() && p.vencimento <= em3);
  const atrasadas = parcelas.filter(atrasada);

  // Cobrança pelo WhatsApp: abre a conversa com a mensagem pronta e registra a data da cobrança na parcela.
  const cobrar = async (p: any) => {
    const c: Contrato = p.contrato, d = rev(c);
    let tel = String(c.telefone1 || "").replace(/\D/g, "");
    if (!tel) { alert("Este cliente não tem telefone cadastrado."); return; }
    if (tel.length <= 11) tel = "55" + tel;
    const primeiro = String(c.nome || "").trim().split(/\s+/)[0] || "";
    const nome = primeiro ? primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase() : "";
    const quando = atrasada(p) ? `que venceu em ${dataBR(p.vencimento)}` : p.vencimento === hoje() ? "que vence hoje" : `com vencimento em ${dataBR(p.vencimento)}`;
    const pag = String(cfg.dados_pagamento || "").trim();
    // 6.7: Pix "copia e cola" já com o valor da parcela (quando a chave Pix está em Taxas e honorários).
    const pix = cfg.pix_chave ? pixCopiaECola({ chave: cfg.pix_chave, nome: cfg.pix_nome || "", cidade: cfg.pix_cidade || "", valor: Number(p.valor || 0), txid: `HON${c.id}P${p.n}` }) : "";
    const texto = `Oi${nome ? " " + nome : ""}! Tudo bem? 😊\nPassando para lembrar da parcela ${p.n} dos honorários, no valor de ${brl(p.valor)}, ${quando}.${pag ? `\n\nPara pagamento: ${pag}` : ""}${pix ? `\n\nPix copia e cola (já com o valor):\n${pix}` : ""}\n\nSe já pagou, me manda o comprovante por aqui que eu dou baixa. Obrigado!`;
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`, "_blank");
    const novas = (d.honorarios_parcelas || []).map((x: any, i: number) => (i === p.idx ? { ...x, cobrado_em: [...(Array.isArray(x.cobrado_em) ? x.cobrado_em : []), new Date().toISOString()].slice(-10) } : x));
    await salvarContrato(wsId, {}, { ...d, honorarios_parcelas: novas } as any, c.id, c.dados_customizados);
    void carregar();
  };

  const alternar = async (p: any) => {
    const c: Contrato = p.contrato, d = rev(c);
    setOcupado(`${c.id}-${p.idx}`);
    const novas = (d.honorarios_parcelas || []).map((x, i) => (i === p.idx ? { ...x, pago_em: x.pago_em ? null : hoje() } : x));
    await salvarContrato(wsId, {}, { ...d, honorarios_parcelas: novas }, c.id, c.dados_customizados);
    await carregar();
    setOcupado(null);
    if (!p.pago_em && confirm("Baixa feita. Abrir o recibo desta parcela para salvar em PDF?")) abrirRecibo({ ...p, pago_em: hoje() }, cfg);
  };

  const exportar = () => baixarCSV(`honorarios-${hoje()}.csv`, [
    ["Cliente", "CPF", "Banco", "Parcela", "Vencimento", "Valor", "Situação", "Pago em"],
    ...lista.map((p: any) => [p.contrato.nome, p.contrato.cpf || "", p.contrato.operadora || "", p.n, dataBR(p.vencimento), String(p.valor).replace(".", ","), p.pago_em ? "Paga" : atrasada(p) ? "Atrasada" : "Em aberto", dataBR(p.pago_em)]),
  ]);

  const chip = (k: Filtro, l: string) => (
    <button key={k} onClick={() => setFiltro(k)} style={{ border: `1px solid ${filtro === k ? C.amber : "#E6ECEA"}`, background: filtro === k ? `${C.amber}14` : "#fff", color: filtro === k ? C.amber : "#475569", borderRadius: 20, padding: "7px 14px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>{l}</button>
  );

  return (
    <Page>
      <PageHeader icone="💰" titulo="Honorários" subtitulo="Entradas parceladas e êxito previsto de cada contrato" acao={<Btn variante="ghost" onClick={exportar}>Exportar CSV</Btn>} />

      <Stats>
        <Stat label="Recebido no mês" valor={brl(recebidoMes)} icone="✅" cor={C.green} />
        <Stat label="A receber" valor={brl(aReceber)} icone="📥" cor={C.blue} />
        <Stat label="Em atraso" valor={brl(emAtraso)} icone="⏰" cor={C.red} />
        <Stat label="Recebido no total" valor={brl(recebidoTotal)} icone="🏦" cor={C.slate} />
      </Stats>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {chip("aberto", "Em aberto")}{chip("atrasado", "Atrasadas")}{chip("pago", "Pagas")}{chip("todos", "Todas")}
        <span style={{ flex: 1 }} />
        <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} style={{ ...inputSm, width: 170 }} title="Filtrar por mês" />
        {mes && <Btn variante="ghost" onClick={() => setMes("")}>Limpar mês</Btn>}
      </div>

      <Table
        cols={[{ label: "Cliente" }, { label: "Parcela", align: "center" }, { label: "Vencimento" }, { label: "Valor", align: "right" }, { label: "Situação" }, { label: "", align: "right" }]}
        empty={carregando ? <span style={{ color: "#94A3B8" }}>Carregando…</span> : lista.length === 0 ? <Vazio icone="💰" titulo="Nenhuma parcela aqui" sub="Gere as parcelas da entrada na ficha do contrato (Contratos → abrir → Honorários)." acao={<Btn onClick={() => ir("contratos")}>Ir para contratos</Btn>} /> : undefined}
      >
        {lista.map((p: any) => {
          const at = atrasada(p);
          return (
            <tr key={`${p.contrato.id}-${p.idx}`}>
              <td style={tdStyle}><a onClick={() => ir("contratos", { contratoId: p.contrato.id })} style={{ fontWeight: 700, cursor: "pointer", color: "#0F172A" }}>{p.contrato.nome}</a><div style={{ fontSize: 12, color: "#94A3B8" }}>{p.contrato.operadora || "—"}</div></td>
              <td style={{ ...tdStyle, textAlign: "center" }}>{p.n}</td>
              <td style={tdStyle}>{dataBR(p.vencimento)}{p.pago_em && <div style={{ fontSize: 12, color: "#94A3B8" }}>paga em {dataBR(p.pago_em)}</div>}</td>
              <td style={{ ...tdStyle, textAlign: "right", fontWeight: 800 }}>{brl(p.valor)}</td>
              <td style={tdStyle}><Pill texto={p.pago_em ? "Paga" : at ? "Atrasada" : "Em aberto"} cor={p.pago_em ? C.green : at ? C.red : C.amber} /></td>
              <td style={{ ...tdStyle, textAlign: "right" }}>
                <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                  {!p.pago_em && (() => { const ult = Array.isArray(p.cobrado_em) ? p.cobrado_em[p.cobrado_em.length - 1] : null; return <>
                    {ult && <span title={`Cobrado ${p.cobrado_em.length}x`} style={{ fontSize: 11, color: "#94A3B8", whiteSpace: "nowrap" }}>cobrado {dataBR(String(ult).slice(0, 10))}</span>}
                    <Btn variante="ghost" onClick={() => void cobrar(p)}>💬 Cobrar</Btn>
                  </>; })()}
                  {p.pago_em && <Btn variante="ghost" onClick={() => abrirRecibo(p, cfg)}>🧾 Recibo</Btn>}
                  <Btn variante="ghost" disabled={ocupado === `${p.contrato.id}-${p.idx}`} onClick={() => alternar(p)}>{p.pago_em ? "Desfazer" : "Dar baixa"}</Btn>
                </div>
              </td>
            </tr>
          );
        })}
      </Table>

      <Card titulo="Êxito previsto por contrato" pad={0}>
        <Table cols={[{ label: "Cliente" }, { label: "Etapa" }, { label: "Benefício", align: "right" }, { label: "% êxito", align: "center" }, { label: "Honorários de êxito", align: "right" }]}
          empty={exitos.length === 0 ? <Vazio icone="🎯" titulo="Sem êxito previsto" sub="Aparece quando o contrato tem cálculo e percentual de êxito." /> : undefined}>
          {exitos.map((l: any) => {
            const e = etapa(l.c.status_venda);
            return (
              <tr key={l.c.id}>
                <td style={{ ...tdStyle, fontWeight: 700 }}>{l.c.nome}</td>
                <td style={tdStyle}><Pill texto={`${e.icone} ${e.label}`} cor={e.cor} /></td>
                <td style={{ ...tdStyle, textAlign: "right" }}>{brl(l.calc.beneficio)}</td>
                <td style={{ ...tdStyle, textAlign: "center" }}>{l.hon.exitoPct}%</td>
                <td style={{ ...tdStyle, textAlign: "right", fontWeight: 800, color: l.c.status_venda === "GANHO" ? C.green : C.purple }}>{brl(l.hon.exito)}</td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </Page>
  );
}
