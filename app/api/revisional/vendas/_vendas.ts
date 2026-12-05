// ═══════════════════════════════════════════════════════════════════════
// Vendas do revisional ("pasta da venda"): junta, por cliente do CRM, a
// proposta aceita, o contrato e as evidências da assinatura (selfie, IP,
// localização…), os documentos que o cliente mandou no WhatsApp, a
// Pré-Venda, os honorários e a linha do tempo.
// Vendedor vê só as dele; dono, administrador e supervisor veem todas.
// ═══════════════════════════════════════════════════════════════════════
import type { NextRequest } from "next/server";
import { autenticarWorkspace, exigirPermissao, supabaseServer, type AcessoWolf } from "../../_auth";
import { montarCelulas, type ClientePericia, type RevisionalPericia } from "../../../lib/pericia/model";

export const SEM_CACHE = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const erro = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const chaveFone = (v: unknown) => { let d = digitos(v); if (d.startsWith("55") && d.length >= 12) d = d.slice(2); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ""; };

export const gestor = (a: AcessoWolf) => a.isDono || a.isSuperAdmin || a.isAdministrador || a.perfil === "Administrador" || a.perfil === "Supervisor";

export async function acessoVendas(request: NextRequest, workspace?: string) {
  const acesso = await autenticarWorkspace(request, workspace ?? (request.nextUrl.searchParams.get("workspace") || ""));
  exigirPermissao(acesso, "crm_acessar", "vendas_proprio", "proposta_criar", "revisional_acessar");
  return acesso;
}

type Usuario = { email: string; nome: string };
export async function equipe(ws: string): Promise<Usuario[]> {
  const [{ data }, { data: w }] = await Promise.all([
    supabaseServer.from("usuarios_workspace").select("email,nome").eq("workspace_id", ws),
    supabaseServer.from("workspaces").select("owner_email").eq("username", ws).maybeSingle(),
  ]);
  const lista = ((data as Usuario[]) || []).filter((u) => u.email);
  if ((w as any)?.owner_email && !lista.some((u) => norm(u.email) === norm((w as any).owner_email))) lista.push({ email: (w as any).owner_email, nome: "Administrador" });
  return lista;
}
const nomeDe = (lista: Usuario[], v: unknown) => lista.find((u) => norm(u.email) === norm(v) || norm(u.nome) === norm(v))?.nome || String(v || "") || "—";
// É do vendedor se ele está como vendedor do cliente ou se a proposta aceita foi dele.
const doVendedor = (a: AcessoWolf, lista: Usuario[], ...vendedores: unknown[]) => {
  if (gestor(a)) return true;
  const eu = lista.find((u) => norm(u.email) === norm(a.email));
  return vendedores.some((v) => !!norm(v) && (norm(v) === norm(a.email) || (!!eu?.nome && norm(v) === norm(eu.nome))));
};

const COL_CLIENTE = "id,created_at,updated_at,workspace_id,nome,cpf,rg,email,data_nascimento,telefone1,telefone2,endereco,cep,cidade,estado,operadora,plano,status_venda,vendedor,forma_pagamento,dados_customizados";
const COL_REV = "id,workspace_id,status,numero,tipo,token,cliente_nome,cliente_documento,cliente_telefone,consultor_nome,consultor_email,respondida_em,created_at,expira_em,visualizada_em,visualizacoes,dados,resultado";
const COL_SESSAO = "id,proposta_id,status,contrato_nome,created_at,concluida_em,criado_por,nome_signatario,email_signatario,numero,selfie_capturada,biometria_status,exigir_documento_identidade";

export type ItemChecklist = { chave: string; label: string; ok: boolean };

function checklist(c: any, rev: any, sessoes: any[], docs: number, pendentesPreVenda: number | null): ItemChecklist[] {
  const d = c.dados_customizados?.revisional || {};
  const assinada = sessoes.find((s) => s.status === "concluida");
  const parcelas = Array.isArray(d.honorarios_parcelas) ? d.honorarios_parcelas : [];
  return [
    { chave: "proposta", label: "Proposta aceita", ok: rev?.status === "aceita" },
    { chave: "contrato", label: "Contrato assinado", ok: !!assinada },
    { chave: "selfie", label: "Selfie do cliente", ok: !!assinada?.selfie_capturada },
    { chave: "documentos", label: "Documentos do cliente", ok: docs > 0 },
    { chave: "prevenda", label: "Pré-Venda completa", ok: pendentesPreVenda === 0 },
    { chave: "honorario", label: "1º honorário pago", ok: parcelas.some((p: any) => p?.pago_em) },
  ];
}

function situacao(c: any, rev: any, sessoes: any[]) {
  const d = c.dados_customizados?.revisional || {};
  if (d.cancelamento) return { chave: "cancelada", label: "Cancelada", cor: "#dc2626" };
  if (sessoes.some((s) => s.status === "concluida")) return { chave: "assinada", label: "Contrato assinado", cor: "#16a34a" };
  if (sessoes.some((s) => ["pendente", "aguardando", "em_assinatura"].includes(s.status))) return { chave: "assinando", label: "Aguardando assinatura", cor: "#d97706" };
  if (rev?.status === "aceita") return { chave: "aceita", label: "Proposta aceita", cor: "#2563eb" };
  return { chave: "andamento", label: "Em andamento", cor: "#64748b" };
}

/** Documentos que o cliente mandou no WhatsApp (fotos, PDFs) — só referência, os arquivos ficam no servidor. */
async function documentosWhatsApp(ws: string, telefone: unknown) {
  const k = chaveFone(telefone);
  if (!k) return [];
  const { data } = await supabaseServer.from("mensagens").select("id,numero,canal_id,mensagem,created_at,de")
    .eq("workspace_id", ws).eq("de", "cliente").like("numero", `%${k.slice(-8)}`)
    .or("mensagem.ilike.%[img:%,mensagem.ilike.%[image:%,mensagem.ilike.%[file:%,mensagem.ilike.%[document:%,mensagem.ilike.%[doc:%")
    .order("created_at", { ascending: false }).limit(60);
  const out: { arquivo: string; tipo: "imagem" | "pdf" | "arquivo"; em: string; canal_id: number | null; legenda: string }[] = [];
  for (const m of (data as any[]) || []) {
    let n = digitos(m.numero); if (n.startsWith("55") && n.length >= 12) n = n.slice(2);
    if (n.slice(0, 2) !== k.slice(0, 2)) continue;
    for (const x of String(m.mensagem).matchAll(/\[(img|image|file|document|doc):([^\]\r\n]+)\]/gi)) {
      const arquivo = x[2].trim().split(/[\\/]/).pop() || "";
      if (!arquivo) continue;
      const ext = arquivo.split(".").pop()?.toLowerCase() || "";
      out.push({ arquivo, tipo: /^(jpe?g|png|webp|gif)$/.test(ext) || /^(img|image)$/i.test(x[1]) ? "imagem" : ext === "pdf" ? "pdf" : "arquivo", em: m.created_at, canal_id: m.canal_id ?? null, legenda: String(m.mensagem).replace(/\[[^\]]+\]/g, "").trim().slice(0, 120) });
    }
  }
  return out;
}

async function dadosBase(ws: string) {
  const [revs, sessoes] = await Promise.all([
    supabaseServer.from("revisional_propostas").select(COL_REV).eq("workspace_id", ws).in("status", ["aceita"]).order("respondida_em", { ascending: false }).limit(2000),
    supabaseServer.from("assinatura_wolf_sessoes").select(COL_SESSAO).eq("workspace_id", ws).not("proposta_id", "is", null).neq("status", "excluida").order("created_at", { ascending: false }).limit(3000),
  ]);
  if (revs.error || sessoes.error) throw erro("Não foi possível consultar as vendas.", 502);
  return { revs: (revs.data as any[]) || [], sessoes: (sessoes.data as any[]) || [] };
}

export async function listarVendas(acesso: AcessoWolf) {
  const ws = acesso.workspaceId;
  const [{ revs, sessoes }, lista] = await Promise.all([dadosBase(ws), equipe(ws)]);
  const revPorCliente = new Map<number, any>();
  for (const r of revs) { const id = Number(r.dados?.crm_proposta_id); if (id > 0 && !revPorCliente.has(id)) revPorCliente.set(id, r); }
  const sesPorCliente = new Map<number, any[]>();
  for (const s of sessoes) { const id = Number(s.proposta_id); if (id > 0) sesPorCliente.set(id, [...(sesPorCliente.get(id) || []), s]); }
  // Vendas lançadas à mão na aba Vendas (sem proposta por link nem contrato no sistema).
  const { data: manuais } = await supabaseServer.from("proposta").select("id").eq("workspace_id", ws).not("dados_customizados->revisional->venda_manual", "is", null).limit(2000);
  const ids = [...new Set([...revPorCliente.keys(), ...sesPorCliente.keys(), ...((manuais as any[]) || []).map((m) => Number(m.id))])];
  const clientes: any[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabaseServer.from("proposta").select(COL_CLIENTE).eq("workspace_id", ws).in("id", ids.slice(i, i + 200));
    if (error) throw erro("Não foi possível consultar os clientes.", 502);
    clientes.push(...((data as any[]) || []));
  }
  // Selfie do cliente (não a da empresa) de cada contrato assinado, para a foto na lista.
  const idsAssinadas = sessoes.filter((s) => s.status === "concluida" && s.selfie_capturada).map((s) => s.id);
  const selfiePorSessao = new Map<string, string>();
  for (let i = 0; i < idsAssinadas.length; i += 200) {
    const { data } = await supabaseServer.from("assinatura_wolf_signatarios").select("id,sessao_id,papel,ordem,selfie_arquivo").eq("workspace_id", ws).in("sessao_id", idsAssinadas.slice(i, i + 200)).not("selfie_arquivo", "is", null);
    const porSessao = new Map<string, any[]>();
    for (const g of (data as any[]) || []) porSessao.set(g.sessao_id, [...(porSessao.get(g.sessao_id) || []), g]);
    for (const [sid, gs] of porSessao) {
      const cliente = gs.find((g) => /cliente|contratante/i.test(`${g.papel} ${g.selfie_arquivo}`)) || gs.filter((g) => !/empresa/i.test(`${g.papel} ${g.selfie_arquivo}`)).sort((x, y) => (y.ordem || 0) - (x.ordem || 0))[0];
      if (cliente) selfiePorSessao.set(sid, cliente.id);
    }
  }
  // 6.1: quem do contrato ainda precisa assinar (o cliente), para o botão "Lembrar de assinar".
  const pendentes = sessoes.filter((s) => ["pendente", "aguardando", "em_assinatura"].includes(s.status)).map((s) => s.id);
  const assinarPorSessao = new Map<string, string>();
  for (let i = 0; i < pendentes.length; i += 200) {
    const { data } = await supabaseServer.from("assinatura_wolf_signatarios").select("id,sessao_id,papel,ordem,status").eq("workspace_id", ws).in("sessao_id", pendentes.slice(i, i + 200));
    for (const g of ((data as any[]) || []).filter((x) => x.status !== "concluida" && !/empresa/i.test(String(x.papel || ""))).sort((x, y) => (x.ordem || 0) - (y.ordem || 0))) {
      if (!assinarPorSessao.has(g.sessao_id)) assinarPorSessao.set(g.sessao_id, g.id);
    }
  }
  return clientes.filter((c) => doVendedor(acesso, lista, c.vendedor, revPorCliente.get(c.id)?.consultor_email)).map((c) => {
    const rev = revPorCliente.get(c.id), ses = sesPorCliente.get(c.id) || [];
    const d = c.dados_customizados?.revisional || {};
    const parcelas = Array.isArray(d.honorarios_parcelas) ? d.honorarios_parcelas : [];
    const assinada = ses.find((s) => s.status === "concluida");
    return {
      id: c.id, cliente: c.nome, cpf: c.cpf || rev?.cliente_documento || "", telefone: c.telefone1 || rev?.cliente_telefone || "",
      vendedor: nomeDe(lista, c.vendedor || rev?.consultor_email), vendedor_email: norm(c.vendedor || rev?.consultor_email),
      banco: c.operadora || rev?.dados?.banco || "", tipo: rev?.tipo || c.plano || "",
      valor_financiado: Number(rev?.dados?.valor_financiado || d.valor_financiado || 0),
      honorarios: Number(c.dados_customizados?.contrato_dados?.honorarios_valor ? String(c.dados_customizados.contrato_dados.honorarios_valor).replace(/\./g, "").replace(",", ".") : 0) || Number(d.honorarios_entrada || 0),
      recebido: parcelas.filter((p: any) => p?.pago_em).reduce((s: number, p: any) => s + Number(p.valor || 0), 0),
      etapa: c.status_venda || "NOVO", situacao: situacao(c, rev, ses),
      aceita_em: rev?.respondida_em || null, assinada_em: assinada?.concluida_em || null,
      data: assinada?.concluida_em || rev?.respondida_em || c.created_at,
      tem_selfie: !!assinada?.selfie_capturada,
      selfie: assinada && selfiePorSessao.get(assinada.id) ? { sessao: assinada.id, signatario: selfiePorSessao.get(assinada.id) } : null,
      checklist: checklist(c, rev, ses, 0, null).filter((x) => ["proposta", "contrato", "selfie", "honorario"].includes(x.chave)),
      assinar: (() => { const s = ses.find((x) => assinarPorSessao.has(x.id)); return s ? { sessao: s.id, signatario: assinarPorSessao.get(s.id) } : null; })(),
      ultimo_contato: ultimoContato(d, rev, ses, c.created_at),
      prazos: (Array.isArray(d.prazos) ? d.prazos : []).filter((x: any) => x && !x.feito_em && x.em).map((x: any) => ({ id: x.id, titulo: x.titulo, em: x.em })),
    };
  }).sort((a, b) => String(b.data).localeCompare(String(a.data)));
}

/** 6.5: última vez que a equipe falou com o cliente ou que algo aconteceu na venda (sem contar abrir a pasta). */
function ultimoContato(d: any, rev: any, ses: any[], criado: string) {
  const datas = [d.ultimo_contato, rev?.respondida_em, criado, ...ses.map((s) => s.concluida_em || s.created_at), ...(Array.isArray(d.historico) ? d.historico.map((h: any) => h?.em) : [])];
  return datas.filter(Boolean).map(String).sort().pop() || null;
}

export async function pastaVenda(acesso: AcessoWolf, id: number) {
  const ws = acesso.workspaceId;
  const [{ data: c, error }, lista] = await Promise.all([
    supabaseServer.from("proposta").select(COL_CLIENTE).eq("workspace_id", ws).eq("id", id).maybeSingle(),
    equipe(ws),
  ]);
  if (error) throw erro("Não foi possível consultar a venda.", 502);
  if (!c) throw erro("Venda não encontrada.", 404);
  const cli = c as any;
  const anexosReq = supabaseServer.storage.from("documentos-clientes").list(`${ws}/vendas/${id}`, { limit: 100, sortBy: { column: "created_at", order: "desc" } });
  const [revs, sessoes, docs] = await Promise.all([
    supabaseServer.from("revisional_propostas").select(COL_REV).eq("workspace_id", ws).eq("dados->>crm_proposta_id", String(id)).order("created_at", { ascending: false }).limit(10),
    supabaseServer.from("assinatura_wolf_sessoes").select(COL_SESSAO).eq("workspace_id", ws).eq("proposta_id", id).neq("status", "excluida").order("created_at", { ascending: false }).limit(10),
    documentosWhatsApp(ws, cli.telefone1),
  ]);
  const listaRev = (revs.data as any[]) || [], listaSes = (sessoes.data as any[]) || [];
  if (!doVendedor(acesso, lista, cli.vendedor, ...listaRev.map((r) => r.consultor_email))) throw erro("Venda não encontrada.", 404);
  const anexos = (((await anexosReq).data as any[]) || []).filter((f) => f.name && !f.name.startsWith(".")).map((f) => ({ nome: f.name as string, em: f.created_at as string, tipo: String(f.metadata?.mimetype || ""), tamanho: Number(f.metadata?.size || 0) }));
  // Conversa do cliente no WhatsApp (para abrir o chat e avisar o cliente das etapas).
  let conversa: { id: number; numero: string; canal_id: number | null; atendente: string | null } | null = null;
  const kc = chaveFone(cli.telefone1);
  if (kc) {
    const { data: ats } = await supabaseServer.from("atendimentos").select("id,numero,canal_id,atendente,updated_at").eq("workspace_id", ws).like("numero", `%${kc.slice(-8)}`).order("updated_at", { ascending: false }).limit(5);
    const a = ((ats as any[]) || []).find((x) => { let n = digitos(x.numero); if (n.startsWith("55") && n.length >= 12) n = n.slice(2); return n.slice(0, 2) === kc.slice(0, 2); });
    if (a) conversa = { id: a.id, numero: a.numero, canal_id: a.canal_id ?? null, atendente: a.atendente || null };
  }
  const rev = listaRev.find((r) => r.status === "aceita") || listaRev[0] || null;
  const sigs = listaSes.length
    ? ((await supabaseServer.from("assinatura_wolf_signatarios").select("id,sessao_id,papel,papel_label,ordem,nome,cpf_ultimos4,email,numero,status,assinatura_em,consentimento_em,ip_assinatura,user_agent,latitude,longitude,precisao_localizacao,biometria_status,selfie_arquivo,assinatura_arquivo,documento_frente_arquivo,documento_verso_arquivo,documento_identidade_recebido_em,otp_confirmado_em,otp_meio,auditoria,auditoria_hmac")
        .eq("workspace_id", ws).in("sessao_id", listaSes.map((s) => s.id))).data as any[]) || []
    : [];
  const contratos = listaSes.map((s) => ({
    ...s,
    signatarios: sigs.filter((g) => g.sessao_id === s.id).sort((a, b) => (a.ordem || 0) - (b.ordem || 0)).map((g) => ({
      id: g.id, papel: g.papel, papel_label: g.papel_label, nome: g.nome, cpf_final: g.cpf_ultimos4, email: g.email, telefone: g.numero, status: g.status,
      assinatura_em: g.assinatura_em, consentimento_em: g.consentimento_em, ip: g.ip_assinatura, aparelho: g.user_agent,
      latitude: g.latitude, longitude: g.longitude, precisao: g.precisao_localizacao, biometria: g.biometria_status,
      otp_confirmado_em: g.otp_confirmado_em, otp_meio: g.otp_meio,
      tem: { selfie: !!g.selfie_arquivo, assinatura: !!g.assinatura_arquivo, documento_frente: !!g.documento_frente_arquivo, documento_verso: !!g.documento_verso_arquivo },
      hashes: { selfie: g.auditoria?.selfie_hash || null, documento: g.auditoria?.documento_hash || g.auditoria?.pdf_hash || null, hmac: g.auditoria_hmac || null, versao: g.auditoria?.versao || null },
    })),
  }));
  let preVenda: { revisional_id: string; pendentes: string[] } | null = null;
  if (rev?.status === "aceita") {
    try { const { pendentes } = montarCelulas(cli as ClientePericia, rev as RevisionalPericia, nomeDe(lista, cli.vendedor)); preVenda = { revisional_id: rev.id, pendentes: pendentes.map((p) => p.label) }; }
    catch { preVenda = { revisional_id: rev.id, pendentes: [] }; }
  }
  const d = cli.dados_customizados?.revisional || {};
  // Registro de quem abriu a pasta (auditoria do master).
  const acessos = [...(Array.isArray(d.acessos) ? d.acessos : []), { em: new Date().toISOString(), por: acesso.email, acao: "abriu a pasta" }].slice(-200);
  await supabaseServer.from("proposta").update({ dados_customizados: { ...cli.dados_customizados, revisional: { ...d, acessos } } }).eq("workspace_id", ws).eq("id", id);
  return {
    cliente: {
      id: cli.id, nome: cli.nome, cpf: cli.cpf, rg: cli.rg, email: cli.email, telefone: cli.telefone1, telefone2: cli.telefone2,
      endereco: cli.endereco, cep: cli.cep, cidade: cli.cidade, estado: cli.estado, nascimento: cli.data_nascimento,
      banco: cli.operadora, modalidade: cli.plano, etapa: cli.status_venda || "NOVO",
      vendedor: nomeDe(lista, cli.vendedor), vendedor_email: cli.vendedor, criado_em: cli.created_at,
      contrato_dados: cli.dados_customizados?.contrato_dados || null,
    },
    revisional: d, proposta: rev, propostas: listaRev.map((r) => ({ id: r.id, numero: r.numero, status: r.status, created_at: r.created_at })),
    contratos, documentos: docs, anexos, pre_venda: preVenda, conversa,
    situacao: situacao(cli, rev, listaSes),
    checklist: checklist(cli, rev, listaSes, docs.length + anexos.length, preVenda ? preVenda.pendentes.length : null),
    pode_gerir: gestor(acesso),
  };
}

export async function registrarAcao(acesso: AcessoWolf, id: number, acao: string, extra: Record<string, unknown> = {}, contato = false) {
  const { data: c } = await supabaseServer.from("proposta").select("vendedor,dados_customizados").eq("workspace_id", acesso.workspaceId).eq("id", id).maybeSingle();
  if (!c) throw erro("Venda não encontrada.", 404);
  const d = (c as any).dados_customizados?.revisional || {};
  const acessos = [...(Array.isArray(d.acessos) ? d.acessos : []), { em: new Date().toISOString(), por: acesso.email, acao }].slice(-200);
  await supabaseServer.from("proposta").update({ dados_customizados: { ...(c as any).dados_customizados, revisional: { ...d, ...extra, acessos, ...(contato ? { ultimo_contato: new Date().toISOString() } : {}) } } }).eq("workspace_id", acesso.workspaceId).eq("id", id);
}

/** Confere se a sessão/signatário pertencem a uma venda que este usuário pode ver. */
export async function conferirEvidencia(acesso: AcessoWolf, sessao: string, signatario: string) {
  if (!UUID.test(sessao) || !UUID.test(signatario)) throw erro("Pedido inválido.", 400);
  const { data: s } = await supabaseServer.from("assinatura_wolf_sessoes").select("proposta_id").eq("workspace_id", acesso.workspaceId).eq("id", sessao).maybeSingle();
  const pid = Number((s as any)?.proposta_id);
  if (!pid) throw erro("Contrato não encontrado.", 404);
  const [{ data: c }, lista] = await Promise.all([supabaseServer.from("proposta").select("vendedor").eq("workspace_id", acesso.workspaceId).eq("id", pid).maybeSingle(), equipe(acesso.workspaceId)]);
  if (!c) throw erro("Contrato não encontrado.", 404);
  if (!doVendedor(acesso, lista, (c as any).vendedor)) {
    const { data: revs } = await supabaseServer.from("revisional_propostas").select("consultor_email").eq("workspace_id", acesso.workspaceId).eq("dados->>crm_proposta_id", String(pid)).limit(10);
    if (!doVendedor(acesso, lista, ...((revs as any[]) || []).map((r) => r.consultor_email))) throw erro("Contrato não encontrado.", 404);
  }
  return pid;
}
