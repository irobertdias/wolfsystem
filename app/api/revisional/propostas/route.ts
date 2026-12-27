import { NextResponse, type NextRequest } from "next/server";
import { autenticarWorkspace, respostaErroAcesso, supabaseServer, type AcessoWolf } from "../../_auth";
import {
  calcularImovel, calcularVeiculo, normalizarImovel, normalizarVeiculo, normalizarDados, tipoRevisional, validarDados,
  type TipoRevisional,
} from "../../../lib/revisional";
import {
  SEM_CACHE, exigirRevisional, lerConfig, lerConfigCrm, linkPublico, novoNumero, novoToken, podeConfigurarRevisional,
  podeExcluirRevisional, statusEfetivo, limitarMinutos, atendeTelefone,
} from "../_shared";

function veTodas(acesso: AcessoWolf) {
  return acesso.isSuperAdmin || acesso.isDono || acesso.isAdministrador
    || acesso.perfil === "Administrador" || acesso.perfil === "Supervisor"
    || acesso.permissoes.revisional_todas === true;
}

export async function GET(request: NextRequest) {
  try {
    const acesso = await autenticarWorkspace(request, request.nextUrl.searchParams.get("workspace") || "");
    // ?so_config=1: só os modelos de documentos e honorários (contrato avulso na tela de Contratos).
    // Basta o módulo liberado: quem cria contrato pode não ter a permissão de abrir o Revisional.
    const soConfig = request.nextUrl.searchParams.get("so_config") === "1";
    await exigirRevisional(acesso, soConfig);
    if (soConfig) {
      const [config, crm] = await Promise.all([lerConfig(acesso.workspaceId), lerConfigCrm(acesso.workspaceId)]);
      return NextResponse.json({
        success: true, config, crm,
        usuario: { email: acesso.email, nome: String(acesso.user.user_metadata?.nome || acesso.user.user_metadata?.full_name || "") },
      }, { headers: SEM_CACHE });
    }
    // ?aceitas=1: só o que o aviso "Proposta aceita" mostra (última semana, sem contrato gerado).
    // Resposta pequena de propósito: todas as telas abertas consultam isto de tempos em tempos.
    if (request.nextUrl.searchParams.get("aceitas") === "1") {
      let q = supabaseServer.from("revisional_propostas")
        .select("id,numero,tipo,cliente_nome,resultado,dados,respondida_em")
        .eq("workspace_id", acesso.workspaceId).eq("status", "aceita")
        .gt("respondida_em", new Date(Date.now() - 7 * 86400_000).toISOString());
      if (!veTodas(acesso)) q = q.eq("consultor_email", acesso.email);
      const { data: linhas, error: erroAceitas } = await q.order("created_at", { ascending: false }).limit(300);
      if (erroAceitas) throw erroAceitas;
      const aceitas = (linhas || []).filter((p) => !p.dados?.contrato_gerado).map((p) => ({
        id: p.id, cliente_nome: p.cliente_nome, numero: p.numero, respondida_em: p.respondida_em,
        total: Number(p.tipo === "imovel" ? p.resultado?.diferenca_total : p.resultado?.economia_total) || 0,
      }));
      return NextResponse.json({ success: true, aceitas }, { headers: SEM_CACHE });
    }
    // ?pagina=N (tela de propostas): 100 por página, busca feita no banco e contagem por status de todas.
    // Sem ?pagina, continua devolvendo as 300 mais recentes (outras telas usam assim).
    const sp = request.nextUrl.searchParams;
    const paginado = sp.has("pagina");
    const pagina = Math.max(1, Math.floor(Number(sp.get("pagina")) || 1));
    const POR_PAGINA = 100;
    const busca = String(sp.get("busca") || "").replace(/[,()%*\\"']/g, " ").trim().slice(0, 80);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const filtrar = (q: any) => {
      let r = q.eq("workspace_id", acesso.workspaceId);
      if (!veTodas(acesso)) r = r.eq("consultor_email", acesso.email);
      if (paginado && busca) {
        const digitos = busca.replace(/\D/g, "");
        const partes = [`cliente_nome.ilike.%${busca}%`, `numero.ilike.%${busca}%`];
        if (digitos.length >= 3) partes.push(`cliente_documento.ilike.%${digitos}%`, `cliente_telefone.ilike.%${digitos}%`);
        r = r.or(partes.join(","));
      }
      return r;
    };
    let query = filtrar(supabaseServer
      .from("revisional_propostas")
      .select("id,numero,token,tipo,status,cliente_nome,cliente_documento,cliente_telefone,consultor_nome,consultor_email,resultado,dados,empresa,expira_em,visualizada_em,visualizacoes,respondida_em,motivo_recusa,created_at", { count: paginado ? "exact" : undefined }))
      .order("created_at", { ascending: false });
    query = paginado ? query.range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA - 1) : query.limit(300);
    const { data: base, error, count } = await query;
    if (error) throw error;
    // Contagem por status (respeita a busca), contando como expirada a enviada/visualizada que já venceu.
    let contagem: Record<string, number> | null = null;
    if (paginado) {
      const agora = new Date().toISOString();
      const contar = async (f: (q: any) => any) => {
        const { count: c, error: e } = await f(filtrar(supabaseServer.from("revisional_propostas").select("id", { count: "exact", head: true }) as any));
        if (e) throw e;
        return c || 0;
      };
      const [env, vis, ace, rec, exp, venc] = await Promise.all([
        contar((q) => q.eq("status", "enviada").gt("expira_em", agora)),
        contar((q) => q.eq("status", "visualizada").gt("expira_em", agora)),
        contar((q) => q.eq("status", "aceita")),
        contar((q) => q.eq("status", "recusada")),
        contar((q) => q.eq("status", "expirada")),
        contar((q) => q.in("status", ["enviada", "visualizada"]).lte("expira_em", agora)),
      ]);
      contagem = { enviada: env, visualizada: vis, aceita: ace, recusada: rec, expirada: exp + venc };
    }
    const data = [...(base || [])];
    // ?incluir=<id>: a proposta do cliente que este vendedor está atendendo (ex.: feita pela IA) — para gerar o contrato pelo chat.
    const incluir = request.nextUrl.searchParams.get("incluir") || "";
    if (!veTodas(acesso) && /^[0-9a-f-]{36}$/i.test(incluir) && !data.some((x) => x.id === incluir)) {
      const { data: extra } = await supabaseServer.from("revisional_propostas")
        .select("id,numero,token,tipo,status,cliente_nome,cliente_documento,cliente_telefone,consultor_nome,consultor_email,resultado,dados,empresa,expira_em,visualizada_em,visualizacoes,respondida_em,motivo_recusa,created_at")
        .eq("workspace_id", acesso.workspaceId).eq("id", incluir).maybeSingle();
      if (extra && await atendeTelefone(acesso, extra.cliente_telefone)) data.unshift(extra);
    }
    const [config, crm] = await Promise.all([lerConfig(acesso.workspaceId), lerConfigCrm(acesso.workspaceId)]);
    const propostas = (data || []).map((p) => ({
      ...p,
      status: statusEfetivo(p),
      link: linkPublico(request, p.token, acesso.workspaceId),
    }));
    return NextResponse.json({
      success: true,
      propostas,
      ...(paginado ? { total: count || 0, pagina, por_pagina: POR_PAGINA, contagem } : {}),
      config,
      // honorários e modelos de documentos (fin_config é lido aqui no servidor:
      // pelo navegador o banco só libera para o dono/administrador)
      crm,
      podeConfigurar: podeConfigurarRevisional(acesso),
      podeExcluir: podeExcluirRevisional(acesso),
      usuario: { email: acesso.email, nome: String(acesso.user.user_metadata?.nome || acesso.user.user_metadata?.full_name || "") },
    }, { headers: SEM_CACHE });
  } catch (error) {
    const { status, message } = respostaErroAcesso(error);
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const acesso = await autenticarWorkspace(request, String(body.workspace || ""));
    await exigirRevisional(acesso);

    const tipo: TipoRevisional = tipoRevisional(body.tipo);
    const clienteNome = String(body.cliente_nome || "").trim().slice(0, 160);
    const clienteDoc = String(body.cliente_documento || "").replace(/\D/g, "").slice(0, 14);
    const clienteTel = String(body.cliente_telefone || "").replace(/\D/g, "").slice(0, 15);
    const consultorNome = String(body.consultor_nome || "").trim().slice(0, 120)
      || String(acesso.user.user_metadata?.nome || acesso.email.split("@")[0]);

    const dados = normalizarDados(tipo, body.dados || {});
    const erros = validarDados(tipo, dados);
    if (!clienteNome) erros.unshift("Informe o nome do cliente");
    if (clienteDoc && clienteDoc.length !== 11 && clienteDoc.length !== 14) erros.push("CPF/CNPJ inválido");
    if (erros.length) return NextResponse.json({ success: false, error: erros.join(". ") }, { status: 400 });

    const resultado = tipo === "imovel"
      ? calcularImovel(dados as ReturnType<typeof normalizarImovel>)
      : calcularVeiculo(dados as ReturnType<typeof normalizarVeiculo>);

    const config = await lerConfig(acesso.workspaceId);
    const minutos = limitarMinutos(body.validade_minutos, config.validade_minutos);
    const token = novoToken();
    const { data, error } = await supabaseServer.from("revisional_propostas").insert({
      workspace_id: acesso.workspaceId,
      numero: novoNumero(),
      token,
      tipo,
      cliente_nome: clienteNome,
      cliente_documento: clienteDoc,
      cliente_telefone: clienteTel,
      consultor_nome: consultorNome,
      consultor_email: acesso.email,
      dados,
      resultado,
      empresa: { nome: config.empresa_nome, cnpj: config.empresa_cnpj, whatsapp: config.whatsapp_contato },
      expira_em: new Date(Date.now() + minutos * 60_000).toISOString(),
    }).select("id,numero,token,expira_em").single();
    if (error) throw error;

    return NextResponse.json({ success: true, proposta: { ...data, link: linkPublico(request, token, acesso.workspaceId) } }, { headers: SEM_CACHE });
  } catch (error) {
    const { status, message } = respostaErroAcesso(error);
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
