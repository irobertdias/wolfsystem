import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "crypto";
import { supabaseServer, segredoInternoWolf } from "../../_auth";
import {
  calcularImovel, calcularVeiculo, normalizarDados, validarDados, tipoRevisional, brl, nomeModalidadeEmprestimo, NOME_TIPO,
  type DadosImovel, type DadosVeiculo, type TipoRevisional,
} from "../../../lib/revisional";
import { taxaMediaBacen } from "../../../lib/revisional-bacen";
import { lerConfig, linkPublico, novoNumero, novoToken, statusEfetivo } from "../_shared";

// ═══════════════════════════════════════════════════════════════════════
// Ferramentas da Vendedora IA do revisional (integração "revisional_sistema").
// Chamado só pelo serviço do WhatsApp (servidor → servidor, x-wolf-internal-secret).
// A IA nunca inventa número: taxa média do Banco Central, parcela corrigida,
// economia e estorno saem daqui, com o mesmo cálculo do CRM Revisional.
//
// POST { workspaceId, acao, ... }
//   config           {}                                   → escritório, validade, tipos atendidos
//   simular          { tipo, banco, valor_financiado, parcela_atual, prazo, pagas?, data_contrato?, ... }
//   enviar_proposta  { cliente:{nome, telefone, documento?}, ...simular, novo? } → link
//   status           { telefone }                          → propostas deste telefone
// ═══════════════════════════════════════════════════════════════════════

export const maxDuration = 60;

function autorizado(request: NextRequest) {
  const enviado = request.headers.get("x-wolf-internal-secret") || "";
  let certo = ""; try { certo = segredoInternoWolf(); } catch { return false; }
  const a = Buffer.from(enviado), b = Buffer.from(certo);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const semPais = (v: unknown) => { const d = so(v); return d.startsWith("55") && d.length >= 12 ? d.slice(2) : d; };
const pct = (v: number | null | undefined) => (v == null ? null : `${v.toFixed(2).replace(".", ",")}% a.m.`);
const MES_HOJE = () => { const d = new Date(Date.now() - 3 * 3600_000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };

async function revisionalLiberado(ws: string) {
  const { data: w } = await supabaseServer.from("workspaces").select("owner_email").eq("username", ws).maybeSingle();
  const dono = String((w as any)?.owner_email || "").toLowerCase();
  if (!dono) return null;
  const { data: c } = await supabaseServer.from("cadastros").select("modulo_revisional").ilike("email", dono).maybeSingle();
  return (c as any)?.modulo_revisional === true ? dono : null;
}

/** Parcelas pagas pela data do contrato, quando o cliente não disse (1ª parcela ~30 dias depois). */
function pagasPelaData(data: string, prazo: number) {
  if (!/^\d{4}-\d{2}$/.test(data)) return null;
  const [a, m] = data.split("-").map(Number);
  const meses = MES_HOJE() - (a * 12 + (m - 1));
  if (meses < 0 || meses > 600) return null;
  return Math.max(0, Math.min(prazo || meses, meses));
}

/** Entrada da IA → dados do cálculo (mesmo método padrão do CRM: taxa média do Banco Central). */
async function montar(b: any, ws: string) {
  const tipo: TipoRevisional = tipoRevisional(b.tipo);
  // Prazo que não existe (ex.: cliente escreveu "420x" e "1200" e o número da parcela virou prazo).
  const PRAZO_MAX = { imovel: 420, veiculo: 120, emprestimo: 180 };
  if (Number(b.prazo) > PRAZO_MAX[tipo]) {
    throw Object.assign(new Error(`Prazo de ${b.prazo} parcelas não existe para esse tipo (máximo ${PRAZO_MAX[tipo]}). Você trocou os números: releia o que o cliente escreveu (ex.: "420x" é o prazo; "1200" costuma ser o valor da parcela em reais). Chame de novo com prazo e parcela_atual certos; se não der para saber, pergunte ao cliente só isso.`), { amigavel: true });
  }
  const cfg = await lerConfig(ws);
  const bruto: Record<string, unknown> = {
    banco: b.banco, valor_financiado: b.valor_financiado, parcela_atual: b.parcela_atual, prazo: b.prazo,
    pagas: b.pagas, atrasadas: b.atrasadas, data_contrato: b.data_contrato,
    modelo: b.modelo, ano: b.ano, tem_balao: b.valor_balao > 0, valor_balao: b.valor_balao,
    quitacao: b.quitacao === true, modalidade_emprestimo: b.modalidade_emprestimo,
    taxa_anual: b.taxa_anual || (Number(b.taxa_mensal) > 0 ? (Math.pow(1 + Number(b.taxa_mensal) / 100, 12) - 1) * 100 : undefined),
    modalidade: b.sistema === "PRICE" ? "PRICE" : "SAC",
    // imóvel: o demonstrativo de evolução traz a composição da última parcela
    saldo_devedor: b.saldo_devedor, juros: b.juros, amortizacao: b.amortizacao, seguros: b.seguros, tarifa_adm: b.tarifa_adm,
  };
  let pagasEstimadas = false;
  if ((b.pagas === undefined || b.pagas === null || b.pagas === "") && b.data_contrato) {
    const p = pagasPelaData(String(b.data_contrato), Number(b.prazo) || 0);
    if (p != null) { bruto.pagas = p; pagasEstimadas = true; }
  }
  const tx = await taxaMediaBacen(tipo, b.modalidade_emprestimo, b.data_contrato);
  const estimados = completarFaltantes(tipo, b, bruto, tx?.taxa_mensal || 0, pagasEstimadas);
  if (tipo === "imovel") {
    Object.assign(bruto, { percentual_correcao: cfg.percentual_imovel, taxa_media_mensal: tx?.taxa_mensal || 0, taxa_media_ref: tx?.referencia || "" });
  } else {
    if (!tx) throw Object.assign(new Error("O Banco Central não respondeu agora. Tente de novo em alguns minutos."), { amigavel: true });
    // escritório com taxa fixa (planilha da Click: 1% a.m.) usa a taxa dele; senão, a média do BCB
    Object.assign(bruto, { metodo: cfg.metodo_veiculo === "taxa" ? "taxa" : "bacen", taxa_media_mensal: tx.taxa_mensal, taxa_media_ref: tx.referencia, percentual_correcao: cfg.percentual_veiculo, taxa_corrigida: cfg.taxa_veiculo });
  }
  const dados = normalizarDados(tipo, bruto);
  return { tipo, dados, cfg, tx, pagasEstimadas, estimados, erros: validarDados(tipo, dados) };
}

/**
 * Cliente não tem tudo? A simulação segue com o que ele passou: o que falta vira estimativa
 * (marcada em `estimados`). Taxa do contrato desconhecida → taxa típica de contrato acima da
 * média (média do Banco Central × fator). Precisa pelo menos da parcela ou do valor financiado.
 */
const PRAZO_PADRAO = { veiculo: 48, pessoal: 24, consignado: 84, imovel: 360 };
const FATOR_TAXA = { veiculo: 1.5, emprestimo: 1.5, imovel: 1.25 };
function completarFaltantes(tipo: TipoRevisional, b: any, bruto: Record<string, unknown>, mediaMensal: number, pagasPelaDataOk: boolean) {
  const n = (v: unknown) => Number(v) || 0;
  const est: string[] = [];
  if (!String(b.banco || "").trim()) { bruto.banco = "Não informado"; est.push("banco"); }
  if (!(n(b.prazo) > 0)) {
    bruto.prazo = tipo === "imovel" ? PRAZO_PADRAO.imovel : tipo === "veiculo" ? PRAZO_PADRAO.veiculo : b.modalidade_emprestimo === "consignado" ? PRAZO_PADRAO.consignado : PRAZO_PADRAO.pessoal;
    est.push("prazo");
  }
  const prazo = n(bruto.prazo);
  // Imóvel sem taxa: sai dos números do cliente (SAC: parcela = amortização + saldo × juros).
  let iImplicita = 0;
  if (tipo === "imovel" && !(n(b.taxa_mensal) > 0) && !(n(b.taxa_anual) > 0) && n(b.parcela_atual) > 0 && n(b.valor_financiado) > 0 && prazo > 0) {
    const amort = n(b.valor_financiado) / prazo;
    const pagas = Number.isFinite(Number(bruto.pagas)) ? n(bruto.pagas) : 0;
    const saldo = n(b.valor_financiado) - amort * pagas;
    const i = saldo > 0 ? (n(b.parcela_atual) - amort - n(b.seguros) - n(b.tarifa_adm)) / saldo : 0;
    if (i > 0.002 && i < 0.05) iImplicita = i;
  }
  const iMensal = n(b.taxa_mensal) > 0 ? n(b.taxa_mensal) / 100
    : n(b.taxa_anual) > 0 ? Math.pow(1 + n(b.taxa_anual) / 100, 1 / 12) - 1
    : iImplicita || (mediaMensal / 100) * FATOR_TAXA[tipo];
  if (tipo === "imovel" && !(n(bruto.taxa_anual) > 0) && iMensal > 0) { bruto.taxa_anual = (Math.pow(1 + iMensal, 12) - 1) * 100; est.push(iImplicita ? "taxa_do_contrato_pela_parcela" : "taxa_do_contrato"); }
  const fatorPrice = iMensal > 0 ? (1 - Math.pow(1 + iMensal, -prazo)) / iMensal : prazo;
  if (!(n(b.valor_financiado) > 0) && n(b.parcela_atual) > 0) { bruto.valor_financiado = Math.round(n(b.parcela_atual) * fatorPrice * 100) / 100; est.push("valor_financiado"); }
  if (!(n(b.parcela_atual) > 0) && n(b.valor_financiado) > 0) { bruto.parcela_atual = Math.round((n(b.valor_financiado) / fatorPrice) * 100) / 100; est.push("parcela_atual"); }
  if ((bruto.pagas === undefined || bruto.pagas === null || bruto.pagas === "") && !pagasPelaDataOk) { bruto.pagas = 0; est.push("parcelas_pagas"); }
  return est;
}

function resumir(tipo: TipoRevisional, dados: DadosImovel | DadosVeiculo, tx: Awaited<ReturnType<typeof taxaMediaBacen>>, pagasEstimadas: boolean) {
  if (tipo === "imovel") {
    const d = dados as DadosImovel, r = calcularImovel(d);
    return {
      resultado: r,
      ia: {
        tipo: "financiamento imobiliário", banco: d.banco, parcela_atual: brl(d.parcela_atual), parcela_revisada: brl(r.parcela_corrigida),
        reducao_por_mes: brl(r.diferenca_parcela), parcelas_restantes: r.restantes, economia_total: brl(r.economia_total),
        cobrancas_indevidas_ja_pagas: brl(r.diferenca_total), juros_pagos_acima_da_media: brl(r.juros_acima_media || 0),
        saldo_devedor_hoje: brl(d.saldo_devedor), saldo_devedor_revisado: brl(r.saldo_correto),
        taxa_do_contrato: pct(r.taxa_contratada_mensal), taxa_media_banco_central: pct(r.taxa_media_mensal), referencia_bacen: tx?.referencia || null,
        vezes_acima_da_media: r.vezes_media, parcelas_pagas: d.pagas, pagas_estimadas_pela_data: pagasEstimadas,
        estimados_pelo_sistema: d.estimados,
        tem_o_que_revisar: r.diferenca_parcela > 0,
      },
    };
  }
  const d = dados as DadosVeiculo, r = calcularVeiculo(d);
  const acima = r.taxa_contratada != null && r.taxa_media_mensal != null && r.taxa_contratada > r.taxa_media_mensal;
  return {
    resultado: r,
    ia: {
      tipo: tipo === "emprestimo" ? nomeModalidadeEmprestimo(d.modalidade_emprestimo) : "financiamento de veículo",
      banco: d.banco, veiculo: tipo === "veiculo" ? [d.modelo, d.ano].filter(Boolean).join(" ") || null : undefined,
      parcela_atual: brl(d.parcela_atual), parcela_revisada: brl(r.parcela_corrigida), reducao_por_mes: brl(r.reducao_parcela),
      parcelas_pagas: d.pagas, parcelas_restantes: r.restantes, pagas_estimadas_pela_data: pagasEstimadas,
      economia_nas_parcelas_que_faltam: brl(r.reducao_total), ...(r.divida_real != null ? { juros_pagos_a_mais_ja_descontados_na_parcela_nova: brl(r.estorno), divida_real: brl(r.divida_real) } : { valor_a_restituir_do_que_ja_pagou: brl(r.estorno) }), economia_total_do_contrato: brl(r.economia_total),
      taxa_do_contrato: pct(r.taxa_contratada), taxa_media_banco_central: pct(r.taxa_media_mensal), referencia_bacen: tx?.referencia || null,
      vezes_acima_da_media: r.vezes_media,
      parcela_balao: r.balao ? { atual: brl(r.balao), revisada: brl(r.balao_corrigido || 0) } : null,
      quitacao: r.saldo_quitacao != null ? { saldo_hoje: brl(r.saldo_quitacao), saldo_revisado: brl(r.saldo_quitacao_revisado || 0), desconto: brl(r.desconto_quitacao || 0) } : null,
      tem_o_que_revisar: acima && r.reducao_parcela > 0,
    },
  };
}

async function propostasDoTelefone(ws: string, telefone: unknown) {
  const n = semPais(telefone);
  if (n.length < 10) return [];
  const { data } = await supabaseServer.from("revisional_propostas")
    .select("id,numero,token,tipo,status,cliente_nome,cliente_telefone,resultado,expira_em,visualizada_em,respondida_em,created_at")
    .eq("workspace_id", ws).like("cliente_telefone", `%${n.slice(-8)}`).order("created_at", { ascending: false }).limit(10);
  return ((data as any[]) || []).filter((x) => semPais(x.cliente_telefone).slice(0, 2) === n.slice(0, 2));
}

export async function POST(request: NextRequest) {
  if (!autorizado(request)) return NextResponse.json({ ok: false, erro: "não autorizado" }, { status: 401 });
  try {
    const b = await request.json().catch(() => ({}));
    const ws = String(b.workspaceId || b.workspace_id || "").trim();
    if (!ws) return NextResponse.json({ ok: false, erro: "workspaceId obrigatório" }, { status: 400 });
    const dono = await revisionalLiberado(ws);
    if (!dono) return NextResponse.json({ ok: false, erro: "Módulo Revisional não liberado para este workspace" }, { status: 403 });
    const acao = String(b.acao || "");

    if (acao === "config") {
      const cfg = await lerConfig(ws);
      return NextResponse.json({
        ok: true, empresa: cfg.empresa_nome || ws, cnpj: cfg.empresa_cnpj || null, whatsapp: cfg.whatsapp_contato || null,
        validade_proposta_horas: Math.round(cfg.validade_minutos / 60 * 10) / 10,
        validade_proposta_minutos: cfg.validade_minutos,
        tipos: ["veiculo (financiamento de carro/moto/caminhão)", "emprestimo (pessoal ou consignado)", "imovel (financiamento imobiliário)"],
        metodo: "comparação da taxa do contrato com a taxa média de mercado do Banco Central para o mês do contrato",
      });
    }

    if (acao === "simular" || acao === "enviar_proposta") {
      const m = await montar(b, ws);
      if (m.erros.length) return NextResponse.json({ ok: false, erro: `Para simular preciso pelo menos do valor da parcela (ou do valor financiado). Pergunte só isso ao cliente. Detalhe: ${m.erros.join("; ")}.` });
      const { resultado, ia: base } = resumir(m.tipo, m.dados, m.tx, m.pagasEstimadas);
      const ia = { ...base, dados_estimados_pelo_sistema: m.estimados, simulacao_preliminar: m.estimados.some((x) => ["valor_financiado", "parcela_atual", "taxa_do_contrato"].includes(x)) };
      if (acao === "simular") return NextResponse.json({ ok: true, ...ia });
      // Proposta sai com o que tiver (valores estimados ficam marcados em dados.estimados_ia).
      if (!ia.tem_o_que_revisar) return NextResponse.json({ ok: false, erro: "A análise não mostrou redução (a taxa do contrato está dentro da média do Banco Central). Não mande proposta: explique com honestidade e encerre." });
      const c = b.cliente || {};
      const nome = String(c.nome || "").trim().slice(0, 160) || "Cliente";
      const tel = so(c.telefone).slice(0, 15);
      if (tel.length < 10) return NextResponse.json({ ok: false, erro: "telefone do cliente obrigatório" });
      const doc = so(c.documento).slice(0, 14);

      // Uma proposta aberta por cliente: se já existe uma enviada e ainda válida do mesmo tipo, devolve a mesma (salvo pedido de nova).
      const abertas = (await propostasDoTelefone(ws, tel)).filter((p) => p.tipo === m.tipo && ["enviada", "visualizada"].includes(statusEfetivo(p)));
      const mesma = b.novo !== true ? abertas.find((p) => Math.abs(Number((p.resultado as any)?.parcela_corrigida || 0) - Number((resultado as any).parcela_corrigida || 0)) < 0.01) : null;
      if (mesma) {
        return NextResponse.json({ ok: true, proposta_id: mesma.id, numero: mesma.numero, link: linkPublico(request, mesma.token, ws), ja_existia: true,
          valida_ate: new Date(mesma.expira_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), ...ia });
      }
      const token = novoToken();
      const expira = new Date(Date.now() + m.cfg.validade_minutos * 60_000).toISOString();
      const { data, error } = await supabaseServer.from("revisional_propostas").insert({
        workspace_id: ws, numero: novoNumero(), token, tipo: m.tipo,
        cliente_nome: nome, cliente_documento: doc.length === 11 || doc.length === 14 ? doc : "", cliente_telefone: tel,
        consultor_nome: String(b.consultor_nome || "Vendedora IA").slice(0, 120), consultor_email: dono,
        dados: { ...m.dados, origem: "vendedora_ia", ...(m.estimados.length ? { estimados_ia: m.estimados } : {}) }, resultado,
        empresa: { nome: m.cfg.empresa_nome, cnpj: m.cfg.empresa_cnpj, whatsapp: m.cfg.whatsapp_contato },
        expira_em: expira,
      }).select("id,numero").single();
      if (error) throw error;
      console.log(`[revisional/agente] proposta ${(data as any).numero} (${NOME_TIPO[m.tipo]}) pela IA — ${ws}`);
      return NextResponse.json({ ok: true, proposta_id: (data as any).id, numero: (data as any).numero, link: linkPublico(request, token, ws),
        valida_ate: new Date(expira).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), ...ia });
    }

    if (acao === "status") {
      const lista = await propostasDoTelefone(ws, b.telefone);
      return NextResponse.json({ ok: true, propostas: lista.slice(0, 5).map((p) => ({
        numero: p.numero, tipo: NOME_TIPO[p.tipo as TipoRevisional] || p.tipo, status: statusEfetivo(p), abriu_o_link: !!p.visualizada_em,
        link: linkPublico(request, p.token, ws), valida_ate: new Date(p.expira_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
        parcela_revisada: brl(Number((p.resultado as any)?.parcela_corrigida || 0)),
      })) });
    }

    return NextResponse.json({ ok: false, erro: "ação desconhecida" }, { status: 400 });
  } catch (e: any) {
    if (e?.amigavel) return NextResponse.json({ ok: false, erro: e.message });
    console.error("[revisional/agente]", e?.message || e);
    return NextResponse.json({ ok: false, erro: "Erro no sistema: " + String(e?.message || e).slice(0, 160) }, { status: 500 });
  }
}
