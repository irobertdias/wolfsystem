import { NextResponse, type NextRequest } from "next/server";
import { autenticarWorkspace, respostaErroAcesso, supabaseServer } from "../../_auth";
import { avisarEmpresaSolar } from "../_solar";

// O CRM avisa a empresa no WhatsApp quando o vendedor gera/renova o link de uma proposta
// feita à mão (as da Ana já avisam sozinhas). POST { workspaceId, proposta_id }
export async function POST(request: NextRequest) {
  try {
    const b = await request.json().catch(() => ({}));
    const acesso = await autenticarWorkspace(request, String(b.workspaceId || ""));
    const id = Number(b.proposta_id);
    if (!id) return NextResponse.json({ ok: false, erro: "proposta_id obrigatório" }, { status: 400 });
    const { data: p } = await supabaseServer.from("proposta").select("id,dados_customizados").eq("workspace_id", acesso.workspaceId).eq("id", id).maybeSingle();
    const d = (p as any)?.dados_customizados?.solar;
    if (!d) return NextResponse.json({ ok: false, erro: "proposta não encontrada" }, { status: 404 });
    const r = await avisarEmpresaSolar(acesso.workspaceId, id, d.dono_avisado?.nova ? "atualizada" : "nova");
    return NextResponse.json(r);
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ ok: false, erro: message }, { status });
  }
}
