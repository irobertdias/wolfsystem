import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso } from "../../../_auth";
import { acessoVendas, conferirEvidencia, SEM_CACHE } from "../_vendas";

export const runtime = "nodejs";
export const maxDuration = 60;
const BACKEND = process.env.WHATSAPP_URL || process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_WHATSAPP_URL || "https://api.wolfgyn.com.br";
const TIPOS = new Set(["selfie", "assinatura", "documento_frente", "documento_verso"]);

/** Selfie, assinatura desenhada e documento de identidade de quem assinou (pasta da venda). */
export async function GET(request: NextRequest) {
  try {
    const p = request.nextUrl.searchParams;
    const acesso = await acessoVendas(request);
    const sessao = p.get("sessao") || "", signatario = p.get("signatario") || "", tipo = p.get("tipo") || "";
    if (!TIPOS.has(tipo)) return NextResponse.json({ error: "Tipo inválido" }, { status: 400 });
    await conferirEvidencia(acesso, sessao, signatario);
    const segredo = process.env.WOLF_SIGNATURE_PROXY_SECRET || "";
    if (segredo.length < 32) throw new Error("Proxy seguro não configurado");
    const r = await fetch(`${BACKEND}/assinaturas-wolf/admin/${encodeURIComponent(sessao)}/evidencia?workspaceId=${encodeURIComponent(acesso.workspaceId)}&signatario=${encodeURIComponent(signatario)}&tipo=${encodeURIComponent(tipo)}`, {
      cache: "no-store", signal: AbortSignal.timeout(30000), headers: { "X-Wolf-Signature-Proxy": segredo },
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); return NextResponse.json({ error: j.error || "Evidência indisponível" }, { status: r.status, headers: SEM_CACHE }); }
    return new NextResponse(await r.arrayBuffer(), { headers: { ...SEM_CACHE, "Content-Type": r.headers.get("content-type") || "application/octet-stream", "Content-Disposition": r.headers.get("content-disposition") || "inline" } });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível abrir a evidência." : message }, { status, headers: SEM_CACHE });
  }
}
