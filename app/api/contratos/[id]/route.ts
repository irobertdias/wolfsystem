import { NextRequest, NextResponse } from "next/server";
import { autenticarContratos, exigirContratoVisivel, exigirPermissaoContratos, respostaErroContratos } from "../_auth";

const BACKEND = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_WHATSAPP_URL || "https://api.wolfgyn.com.br";

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const body = await request.json();
    const acesso = await autenticarContratos(request, String(body.workspaceId || ""));
    exigirPermissaoContratos(acesso, "contratos_excluir");
    const { id } = await context.params;
    await exigirContratoVisivel(acesso, id);
    const response = await fetch(`${BACKEND}/assinaturas-wolf/admin/${encodeURIComponent(id)}`, {
      method: "DELETE", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Wolf-Signature-Proxy": process.env.WOLF_SIGNATURE_PROXY_SECRET || "" },
      body: JSON.stringify({ workspace_id: acesso.workspaceId }),
    });
    const data = await response.json().catch(() => ({ success: false, error: "Resposta inválida do backend" }));
    return NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const falha = respostaErroContratos(error);
    return NextResponse.json({ success: false, error: falha.message }, { status: falha.status });
  }
}