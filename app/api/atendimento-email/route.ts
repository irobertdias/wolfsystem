import { NextResponse, type NextRequest } from "next/server";
import { autenticarWorkspace, respostaErroAcesso } from "../_auth";

// Caixa de e-mail (Titan) do Atendimento. Confere quem está logado e repassa ao
// servidor do WhatsApp, que fala com o Titan (IMAP/SMTP) e guarda a senha cifrada.
//   ?r=conta | pastas | mensagens   (GET, POST, PATCH, DELETE)

export const runtime = "nodejs";
export const maxDuration = 60;
const BACKEND = process.env.WHATSAPP_URL || process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_WHATSAPP_URL || "https://api.wolfgyn.com.br";
const ROTAS = new Set(["conta", "pastas", "mensagens"]);
const SEM_CACHE = { "Cache-Control": "private, no-store" };

async function repassar(request: NextRequest, metodo: string) {
  try {
    const acesso = await autenticarWorkspace(request);
    const p = new URLSearchParams(request.nextUrl.searchParams);
    const r = p.get("r") || "";
    if (!ROTAS.has(r)) return NextResponse.json({ success: false, error: "Rota inválida" }, { status: 400 });
    p.delete("r");
    const segredo = process.env.WOLF_SIGNATURE_PROXY_SECRET || "";
    if (segredo.length < 32) throw new Error("Proxy seguro não configurado");
    const corpo = metodo === "GET" || metodo === "DELETE" ? undefined : await request.text();
    const resp = await fetch(`${BACKEND}/email-wolf/${r}${p.size ? `?${p}` : ""}`, {
      method: metodo, body: corpo, cache: "no-store", signal: AbortSignal.timeout(55000),
      headers: { "Content-Type": "application/json", "X-Wolf-Signature-Proxy": segredo, "x-wolf-ws": acesso.workspaceId, "x-wolf-user": acesso.user.id },
    });
    const tipo = resp.headers.get("content-type") || "";
    if (tipo.includes("application/json")) return NextResponse.json(await resp.json(), { status: resp.status, headers: SEM_CACHE });
    return new NextResponse(await resp.arrayBuffer(), {
      status: resp.status,
      headers: { ...SEM_CACHE, "Content-Type": tipo || "application/octet-stream", "Content-Disposition": resp.headers.get("content-disposition") || "attachment" },
    });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    if (status >= 500) console.error("[AtendimentoEmail]", (e as Error)?.message || e);
    const msg = status >= 500 ? ((e as Error)?.name === "TimeoutError" ? "O e-mail demorou para responder. Tente de novo." : "Não foi possível abrir o e-mail agora.") : message;
    return NextResponse.json({ success: false, error: msg }, { status, headers: SEM_CACHE });
  }
}

export const GET = (r: NextRequest) => repassar(r, "GET");
export const POST = (r: NextRequest) => repassar(r, "POST");
export const PATCH = (r: NextRequest) => repassar(r, "PATCH");
export const DELETE = (r: NextRequest) => repassar(r, "DELETE");
