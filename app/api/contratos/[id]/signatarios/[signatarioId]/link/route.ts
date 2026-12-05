import { NextRequest, NextResponse } from "next/server";
import { autenticarContratos, exigirContratoVisivel, exigirPermissaoContratos, respostaErroContratos } from "../../../../_auth";

const BACKEND = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_WHATSAPP_URL || "https://api.wolfgyn.com.br";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; signatarioId: string }> }
) {
  try {
    const body = await request.json();
    const acesso = await autenticarContratos(request, String(body.workspaceId || ""));
    exigirPermissaoContratos(acesso, "contratos_reenviar");
    const { id, signatarioId } = await context.params;
    await exigirContratoVisivel(acesso, id);
    const response = await fetch(
      `${BACKEND}/assinaturas-wolf/envelopes/admin/${encodeURIComponent(id)}/signatarios/${encodeURIComponent(signatarioId)}/link`,
      {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "X-Wolf-Signature-Proxy": process.env.WOLF_SIGNATURE_PROXY_SECRET || "",
        },
        body: JSON.stringify({ workspace_id: acesso.workspaceId, expira_horas: Number(body.expira_horas || 48) }),
      }
    );
    const respostaBruta = await response.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = respostaBruta ? JSON.parse(respostaBruta) : null;
    } catch {
      data = null;
    }
    if (!data || typeof data !== "object") {
      const detalhe = respostaBruta.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
      const rotaAusente = response.status === 404 || respostaBruta.includes("Cannot POST");
      return NextResponse.json(
        {
          success: false,
          error: rotaAusente
            ? "O backend de assinaturas está desatualizado. Publique assinatura-wolf-envelopes.js e reinicie o serviço."
            : `O backend de assinaturas retornou HTTP ${response.status} sem JSON${detalhe ? `: ${detalhe}` : "."}`,
        },
        { status: response.status >= 400 ? response.status : 502, headers: { "Cache-Control": "private, no-store" } }
      );
    }
    return NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const falha = respostaErroContratos(error);
    return NextResponse.json({ success: false, error: falha.message }, { status: falha.status });
  }
}
