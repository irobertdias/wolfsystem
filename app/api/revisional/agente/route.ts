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
  const cfg = await lerConfig(ws);
  const bruto: Record<string, unknown> = {
    banco: b.banco, valor_financiado: b.valor_financiado, parcela_atual: b.parcela_atual, prazo: b.prazo,
    pagas: b.pagas, atrasadas: b.atrasadas, data_contrato: b.data_contrato,
    modelo: b.modelo, ano: b.ano, tem_balao: b.valor_balao > 0, valor_balao: b.valor_balao,
    quitacao: b.quitacao === true, modalidade_emprestimo: b.modalidade_emprestimo,
    taxa_anual: b.taxa_anual || (Number(b.taxa_mensal) > 0 ? (Math.pow(1 + Number(b.taxa_mensal) / 100, 12) - 1) * 100 : undefined),
    modalidade: b.sistema === "PRICE" ? "PRICE" : "SAC",
  };
  let pagasEstimadas = false;
  if ((b.pagas === undefined || b.pagas === null || b.pagas === "") && b.data_contrato) {
    const p = pagasPelaData(String(b.data_contrato), Number(b.prazo) || 0);
    if (p != null) { bruto.pagas = p; pagasEstimadas = true; }
  }
  const tx = await taxaMediaBacen(tipo, b.modalidade_emprestimo, b.data_contrato);
  if (tipo === "imovel") {
    Object.assign(bruto, { percentual_correcao: cfg.percentual_imovel, taxa_media_mensal: tx?.taxa_mensal || 0, taxa_media_ref: tx?.referencia || "" });
  } else {
    if (!tx) throw Object.assign(new Error("O Banco Central não respondeu agora. Tente de novo em alguns minutos."), { amigavel: true });
    Object.assign(bruto, { metodo: "bacen", taxa_media_mensal: tx.taxa_mensal, taxa_media_ref: tx.referencia, percentual_correcao: cfg.percentual_veiculo, taxa_corrigida: cfg.taxa_veiculo });
  }
  const dados = normalizarDados(tipo, bruto);
  return { tipo, dados, cfg, tx, pagasEstimadas, erros: validarDados(tipo, dados) };
}

function resumir(tipo: TipoRevisional, dados: DadosImovel | DadosVeiculo, tx: Awaited<ReturnType<typeof taxaMediaBacen>>, pagasEstimadas: boolean) {
  if (tipo === "imovel") {
    const d = dados as DadosImovel, r = calcularImovel(d);
    return {
      resultado: r,
      ia: {
        tipo: "financiamento imobiliário", banco: d.banco, parcela_atual: brl(d.parcela_atual), parcela_revisada: brl(r.parcela_corrigida),
        reducao_por_mes: brl(r.diferenca_parcela), parcelas_restantes: r.restantes, economia_total: brl(r.economia_total),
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
      economia_nas_parcelas_que_faltam: brl(r.reducao_total), valor_a_restituir_do_que_ja_pagou: brl(r.estorno), economia_total_do_contrato: brl(r.economia_total),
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
        tipos: ["veiculo (financiamento de carro/moto/caminhão)", "emprestimo (pessoal ou consignado)", "imovel (financiamento imobiliário)"],
        metodo: "comparação da taxa do contrato com a taxa média de mercado do Banco Central para o mês do contrato",
      });
    }

    if (acao === "simular" || acao === "enviar_proposta") {
      const m = await montar(b, ws);
      if (m.erros.length) return NextResponse.json({ ok: false, erro: `Faltam dados para a análise: ${m.erros.join("; ")}. Peça ao cliente (uma coisa por vez) ou peça a foto/PDF do contrato.` });
      const { resultado, ia } = resumir(m.tipo, m.dados, m.tx, m.pagasEstimadas);
      if (acao === "simular") return NextResponse.json({ ok: true, ...ia });

      if (!ia.tem_o_que_revisar) return NextResponse.json({ ok: false, erro: "A análise não mostrou redução (a taxa do contrato está dentro da média do Banco Central). Não mande proposta: explique com honestidade e ofereça um especialista (chamar_humano)." });
      const c = b.cliente || {};
      const nome = String(c.nome || "").trim().slice(0, 160);
      if (!nome || nome.split(/\s+/).length < 2) return NextResponse.json({ ok: false, erro: "Preciso do nome completo do cliente para a proposta." });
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
        dados: { ...m.dados, origem: "vendedora_ia" }, resultado,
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
