import { NextResponse, type NextRequest } from "next/server";
import { autenticarWorkspace, respostaErroAcesso, supabaseServer } from "../../../_auth";
import { SEM_CACHE, atendeTelefone, exigirRevisional, lerConfigCrm, linkPublico, statusEfetivo } from "../../_shared";

// GET ?workspace=&numero= — propostas do cliente desta conversa do WhatsApp
// (status, se abriu, se aceitou, validade), para mostrar dentro do chat.
// Gestor vê todas; o vendedor vê as dele e as do cliente que ele está atendendo.
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const semPais = (v: unknown) => { const d = digitos(v); return d.startsWith("55") && d.length >= 12 ? d.slice(2) : d; };

export async function GET(request: NextRequest) {
  try {
    const p = request.nextUrl.searchParams;
    const acesso = await autenticarWorkspace(request, p.get("workspace") || "");
    await exigirRevisional(acesso);
    const numero = semPais(p.get("numero"));
    if (numero.length < 10) return NextResponse.json({ success: true, propostas: [] }, { headers: SEM_CACHE });
    const ddd = numero.slice(0, 2), fim = numero.slice(-8);

    const { data, error } = await supabaseServer.from("revisional_propostas")
      .select("id,numero,token,tipo,status,cliente_nome,cliente_telefone,consultor_nome,consultor_email,dados,resultado,expira_em,visualizada_em,visualizacoes,respondida_em,motivo_recusa,created_at")
      .eq("workspace_id", acesso.workspaceId).like("cliente_telefone", `%${fim}`)
      .order("created_at", { ascending: false }).limit(10);
    if (error) throw error;
    const doCliente = (data || []).filter((x) => semPais(x.cliente_telefone).slice(0, 2) === ddd);

    const gestor = acesso.isSuperAdmin || acesso.isDono || acesso.isAdministrador || acesso.perfil === "Administrador" || acesso.perfil === "Supervisor" || acesso.permissoes.revisional_todas === true;
    const atendendo = gestor || await atendeTelefone(acesso, numero);
    const propostas = doCliente
      .filter((x) => gestor || atendendo || x.consultor_email === acesso.email)
      .map((x) => ({
        id: x.id, numero: x.numero, tipo: x.tipo, status: statusEfetivo(x), cliente_nome: x.cliente_nome, consultor_nome: x.consultor_nome,
        expira_em: x.expira_em, visualizada_em: x.visualizada_em, visualizacoes: x.visualizacoes || 0, respondida_em: x.respondida_em,
        motivo_recusa: x.motivo_recusa, created_at: x.created_at, link: linkPublico(request, x.token, acesso.workspaceId),
        economia: Number((x.resultado as any)?.economia_total || (x.resultado as any)?.economia || 0) || null,
        contrato_gerado: !!(x.dados as any)?.contrato_gerado,
        pode_mexer: atendendo || x.consultor_email === acesso.email,
      }));
    // Contrato assinado com este número → pós-venda (boas-vindas, indicação, avaliação).
    let posvenda: any = null;
    if (atendendo || propostas.some((x) => x.pode_mexer)) {
      const { data: ass } = await supabaseServer.from("assinatura_wolf_sessoes").select("id,concluida_em,nome_signatario,numero")
        .eq("workspace_id", acesso.workspaceId).eq("status", "concluida").like("numero", `%${fim}`).order("concluida_em", { ascending: false }).limit(5);
      const s = (ass || []).find((x) => semPais(x.numero).slice(0, 2) === ddd);
      if (s) {
        const [cfg, rc] = await Promise.all([
          lerConfigCrm(acesso.workspaceId).catch(() => ({} as any)),
          supabaseServer.from("revisional_config").select("empresa_nome,whatsapp_contato").eq("workspace_id", acesso.workspaceId).maybeSingle(),
        ]);
        const c = (cfg || {}) as any;
        posvenda = {
          assinado_em: s.concluida_em, cliente: s.nome_signatario || propostas[0]?.cliente_nome || "",
          empresa: (rc.data as any)?.empresa_nome || "", whatsapp: (rc.data as any)?.whatsapp_contato || "",
          cfg: { msg_boas_vindas: c.msg_boas_vindas || "", premio_indicacao: c.premio_indicacao || "", link_avaliacao: c.link_avaliacao || "" },
        };
      }
    }
    // taxa do escritório para a calculadora rápida do chat (planilha da Click: taxa fixa)
    const { data: tc } = await supabaseServer.from("revisional_config").select("metodo_veiculo,taxa_veiculo").eq("workspace_id", acesso.workspaceId).maybeSingle();
    const calculo = { metodo: (tc as any)?.metodo_veiculo === "taxa" ? "taxa" : "bacen", taxa: Number((tc as any)?.taxa_veiculo) || 0 };
    return NextResponse.json({ success: true, propostas, posvenda, calculo }, { headers: SEM_CACHE });
  } catch (error) {
    const { status, message } = respostaErroAcesso(error);
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
