import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso, supabaseServer } from "../../../_auth";
import { acessoVendas, pastaVenda, registrarAcao, gestor, SEM_CACHE } from "../_vendas";
import { editarVenda } from "../_editar";

export const maxDuration = 60;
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

// Ações na venda: mudar etapa do andamento, cancelar (com motivo), reativar, registrar alteração.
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
      await registrarAcao(acesso, id, String(b.texto || "ação").slice(0, 120));
    } else return NextResponse.json({ error: "Ação desconhecida" }, { status: 400 });
    return NextResponse.json({ ok: true }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível salvar." : message }, { status, headers: SEM_CACHE });
  }
}
