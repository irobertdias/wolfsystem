import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso, supabaseServer } from "../../../_auth";
import { acessoVendas, pastaVenda, registrarAcao, gestor, SEM_CACHE } from "../_vendas";
import { editarVenda } from "../_editar";

export const maxDuration = 60;
const BACKEND = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_WHATSAPP_URL || "https://api.wolfgyn.com.br";
const ETAPAS = ["NOVO", "DOCUMENTACAO", "CALCULO", "NOTIFICADO", "AJUIZADO", "ACORDO", "GANHO", "PERDIDO"];

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const acesso = await acessoVendas(request);
    const id = Number((await ctx.params).id);
    if (!id) return NextResponse.json({ error: "Venda inválida" }, { status: 400, headers: SEM_CACHE });
    // Consulta leve (sem registrar acesso): a venda já tem contrato assinado?
    if (request.nextUrl.searchParams.get("leve") === "1") {
      const { count } = await supabaseServer.from("assinatura_wolf_sessoes").select("id", { count: "exact", head: true }).eq("workspace_id", acesso.workspaceId).eq("proposta_id", id).eq("status", "concluida");
      return NextResponse.json({ assinada: (count || 0) > 0 }, { headers: SEM_CACHE });
    }
    return NextResponse.json(await pastaVenda(acesso, id), { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível abrir a venda." : message }, { status, headers: SEM_CACHE });
  }
}

// Ações na venda: mudar etapa do andamento, cancelar (com motivo), reativar, registrar alteração,
// link de assinatura para lembrar o cliente (6.1) e prazos/audiências (6.6).
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const b = await request.json().catch(() => ({}));
    const acesso = await acessoVendas(request, String(b.workspace || ""));
    const id = Number((await ctx.params).id);
    await pastaVenda(acesso, id); // confere que o usuário pode mexer nesta venda
    const { data: c } = await supabaseServer.from("proposta").select("dados_customizados,status_venda").eq("workspace_id", acesso.workspaceId).eq("id", id).maybeSingle();
    const dc = (c as any)?.dados_customizados || {}, d = dc.revisional || {};
    const agora = new Date().toISOString();
    const hist = (nota: string, etapa?: string) => [...(Array.isArray(d.historico) ? d.historico : []), { em: agora, nota, por: acesso.email, ...(etapa ? { etapa } : {}) }];
    if (b.acao === "etapa") {
      const etapa = String(b.etapa || "");
      if (!ETAPAS.includes(etapa)) return NextResponse.json({ error: "Etapa inválida" }, { status: 400 });
      await supabaseServer.from("proposta").update({ status_venda: etapa, dados_customizados: { ...dc, revisional: { ...d, historico: hist(String(b.nota || `Andamento: ${etapa}`).slice(0, 300), etapa) } }, updated_at: agora }).eq("workspace_id", acesso.workspaceId).eq("id", id);
    } else if (b.acao === "cancelar") {
      const motivo = String(b.motivo || "").trim().slice(0, 300);
      if (motivo.length < 3) return NextResponse.json({ error: "Informe o motivo do cancelamento." }, { status: 400 });
      await supabaseServer.from("proposta").update({ status_venda: "PERDIDO", dados_customizados: { ...dc, revisional: { ...d, cancelamento: { em: agora, por: acesso.email, motivo }, historico: hist(`Venda cancelada: ${motivo}`, "PERDIDO") } }, updated_at: agora }).eq("workspace_id", acesso.workspaceId).eq("id", id);
    } else if (b.acao === "reativar") {
      if (!gestor(acesso)) return NextResponse.json({ error: "Só o administrador reativa uma venda cancelada." }, { status: 403 });
      const { cancelamento, ...resto } = d;
      await supabaseServer.from("proposta").update({ status_venda: "DOCUMENTACAO", dados_customizados: { ...dc, revisional: { ...resto, cancelamento_anterior: cancelamento || null, historico: hist("Venda reativada", "DOCUMENTACAO") } }, updated_at: agora }).eq("workspace_id", acesso.workspaceId).eq("id", id);
    } else if (b.acao === "editar") {
      const { count } = await supabaseServer.from("assinatura_wolf_sessoes").select("id", { count: "exact", head: true }).eq("workspace_id", acesso.workspaceId).eq("proposta_id", id).eq("status", "concluida");
      return NextResponse.json({ ok: true, ...(await editarVenda(acesso, id, b, (count || 0) > 0)) }, { headers: SEM_CACHE });
    } else if (b.acao === "registrar") {
      await registrarAcao(acesso, id, String(b.texto || "ação").slice(0, 120), {}, !!b.contato);
    } else if (b.acao === "link_assinatura") {
      // 6.1: link novo de assinatura do cliente (48 h) para o "Lembrar de assinar".
      const { data: ses } = await supabaseServer.from("assinatura_wolf_sessoes").select("id,status").eq("workspace_id", acesso.workspaceId).eq("proposta_id", id).in("status", ["pendente", "aguardando", "em_assinatura"]).order("created_at", { ascending: false }).limit(5);
      const idsSes = ((ses as any[]) || []).map((s) => s.id);
      if (!idsSes.length) return NextResponse.json({ error: "Este cliente não tem contrato esperando assinatura." }, { status: 409, headers: SEM_CACHE });
      const { data: sigs } = await supabaseServer.from("assinatura_wolf_signatarios").select("id,sessao_id,papel,ordem,status").eq("workspace_id", acesso.workspaceId).in("sessao_id", idsSes);
      const alvo = ((sigs as any[]) || []).filter((g) => g.status !== "concluida" && !/empresa/i.test(String(g.papel || ""))).sort((x, y) => idsSes.indexOf(x.sessao_id) - idsSes.indexOf(y.sessao_id) || (x.ordem || 0) - (y.ordem || 0))[0];
      if (!alvo) return NextResponse.json({ error: "Não achei quem falta assinar." }, { status: 409, headers: SEM_CACHE });
      const r = await fetch(`${BACKEND}/assinaturas-wolf/envelopes/admin/${encodeURIComponent(alvo.sessao_id)}/signatarios/${encodeURIComponent(alvo.id)}/link`, {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "X-Wolf-Signature-Proxy": process.env.WOLF_SIGNATURE_PROXY_SECRET || "" },
        body: JSON.stringify({ workspace_id: acesso.workspaceId, expira_horas: 48 }),
      }).then((x) => x.json()).catch(() => null);
      const link = String(r?.link || "");
      if (!/^https?:\/\//.test(link)) return NextResponse.json({ error: r?.error || "Não foi possível gerar o link de assinatura agora." }, { status: 502, headers: SEM_CACHE });
      await registrarAcao(acesso, id, "lembrou o cliente de assinar", {}, true);
      return NextResponse.json({ ok: true, link }, { headers: SEM_CACHE });
    } else if (b.acao === "prazo") {
      // 6.6: prazos e audiências do caso (o servidor avisa 3 dias e 1 dia antes).
      const prazos: any[] = Array.isArray(d.prazos) ? d.prazos : [];
      let novos = prazos, nota = "";
      if (b.op === "adicionar") {
        const titulo = String(b.titulo || "").trim().slice(0, 120), em = String(b.em || "");
        if (titulo.length < 2) return NextResponse.json({ error: "Diga o que é (ex.: Audiência de conciliação)." }, { status: 400 });
        if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(em)) return NextResponse.json({ error: "Escolha a data." }, { status: 400 });
        novos = [...prazos, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, titulo, em, obs: String(b.obs || "").trim().slice(0, 300), criado_por: acesso.email, criado_em: agora }].slice(-60);
        nota = `Prazo marcado: ${titulo} em ${em.slice(8, 10)}/${em.slice(5, 7)}/${em.slice(0, 4)}${em.length > 10 ? ` às ${em.slice(11, 16)}` : ""}`;
      } else if (b.op === "feito" || b.op === "remover") {
        const x = prazos.find((p) => p?.id === b.id);
        if (!x) return NextResponse.json({ error: "Prazo não encontrado." }, { status: 404 });
        novos = b.op === "remover" ? prazos.filter((p) => p?.id !== b.id) : prazos.map((p) => (p?.id === b.id ? { ...p, feito_em: p.feito_em ? null : agora } : p));
        nota = b.op === "remover" ? `Prazo removido: ${x.titulo}` : x.feito_em ? `Prazo reaberto: ${x.titulo}` : `Prazo cumprido: ${x.titulo}`;
      } else return NextResponse.json({ error: "Ação de prazo desconhecida" }, { status: 400 });
      await supabaseServer.from("proposta").update({ dados_customizados: { ...dc, revisional: { ...d, prazos: novos, historico: hist(nota) } } }).eq("workspace_id", acesso.workspaceId).eq("id", id);
    } else return NextResponse.json({ error: "Ação desconhecida" }, { status: 400 });
    return NextResponse.json({ ok: true }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível salvar." : message }, { status, headers: SEM_CACHE });
  }
}
