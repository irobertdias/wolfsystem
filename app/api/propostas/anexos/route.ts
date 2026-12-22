import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { autenticarWorkspace, exigirPermissao, respostaErroAcesso, supabaseServer } from "../../_auth";

// Anexos das propostas. A pasta é privada: o envio usa um endereço de uso único
// e a leitura passa por aqui, sempre dentro da pasta da empresa de quem está logado.
export const runtime = "nodejs";

const BUCKET = "propostas-anexos";
const LIMITE = 20 * 1024 * 1024;
// Só estes tipos abrem no navegador; o resto baixa (HTML/SVG aberto aqui rodaria código no endereço do Wolf).
const ABRE_NO_NAVEGADOR = /^(image\/(png|jpe?g|webp|gif|heic|heif)|application\/pdf)$/i;

const invalido = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });
const nomeSeguro = (nome: string) => nome.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.{2,}/g, ".").slice(-120) || "arquivo";

export async function POST(request: NextRequest) {
  try {
    const corpo = await request.json().catch(() => ({})) as { workspaceId?: string; nome?: string; tamanho?: number };
    const acesso = await autenticarWorkspace(request, corpo.workspaceId || "");
    exigirPermissao(acesso, "proposta_criar", "vendas_proprio", "vendas_equipe");
    const nome = String(corpo.nome || "").trim();
    if (!nome) return invalido("Arquivo sem nome");
    if (!(Number(corpo.tamanho) > 0)) return invalido("Arquivo vazio");
    if (Number(corpo.tamanho) > LIMITE) return invalido("O arquivo passa de 20 MB", 413);

    const path = `${acesso.workspaceId}/${randomUUID()}/${nomeSeguro(nome)}`;
    const { data, error } = await supabaseServer.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw error || new Error("Não foi possível preparar o envio");
    const query = new URLSearchParams({ workspaceId: acesso.workspaceId, path });
    return NextResponse.json({ success: true, path, token: data.token, url: `/api/propostas/anexos?${query}` });
  } catch (error) {
    const falha = respostaErroAcesso(error);
    return invalido(falha.message, falha.status);
  }
}

export async function GET(request: NextRequest) {
  try {
    const path = request.nextUrl.searchParams.get("path") || "";
    const acesso = await autenticarWorkspace(request, request.nextUrl.searchParams.get("workspaceId") || "");
    exigirPermissao(acesso, "proposta_criar", "vendas_proprio", "vendas_equipe");
    if (!path.startsWith(`${acesso.workspaceId}/`) || path.includes("..") || path.includes("\\")) {
      return invalido("Anexo não pertence a esta empresa", 403);
    }
    const { data, error } = await supabaseServer.storage.from(BUCKET).createSignedUrl(path, 60);
    if (error || !data) return invalido("Anexo não encontrado", 404);
    const arquivo = await fetch(data.signedUrl, { cache: "no-store" });
    if (!arquivo.ok || !arquivo.body) return invalido("Anexo não encontrado", 404);

    const tipo = (arquivo.headers.get("content-type") || "").split(";")[0].trim();
    const abre = ABRE_NO_NAVEGADOR.test(tipo);
    // Repassa em fluxo: a resposta inteira de uma vez para em 4,5 MB na Vercel.
    return new NextResponse(arquivo.body, {
      headers: {
        "Content-Type": abre ? tipo : "application/octet-stream",
        "Content-Disposition": `${abre ? "inline" : "attachment"}; filename="${nomeSeguro(path.split("/").pop() || "")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const falha = respostaErroAcesso(error);
    return invalido(falha.message, falha.status);
  }
}
