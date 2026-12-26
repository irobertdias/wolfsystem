import { NextRequest, NextResponse } from "next/server";
import { autenticarWorkspace, exigirPermissao, respostaErroAcesso, supabaseServer } from "../_auth";

export const runtime = "nodejs";
export const maxDuration = 60;

// Envia o arquivo de exemplo do cabeçalho do template para a Meta (Resumable
// Upload API) e devolve o código (handle) exigido em example.header_handle.
const GRAPH = "https://graph.facebook.com/v25.0";
const LIMITE_BYTES = 4 * 1024 * 1024; // a Vercel recusa corpos acima de 4,5 MB
const TIPOS: Record<string, string[]> = {
  image: ["image/jpeg", "image/png"],
  video: ["video/mp4"],
  document: ["application/pdf"],
};

function falhar(message: string, statusCode: number) { return Object.assign(new Error(message), { statusCode }); }

async function chamarMeta(url: string, init: RequestInit, etapa: string) {
  const resp = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(25_000) });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || json.error) {
    const detalhe = json.error?.error_user_msg || json.error?.message || `HTTP ${resp.status}`;
    throw falhar(`A Meta recusou o arquivo (${etapa}): ${detalhe}`, 400);
  }
  return json;
}

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const acesso = await autenticarWorkspace(request, String(form.get("workspaceId") || ""));
    exigirPermissao(acesso, "templates_waba", "conexoes");

    const canalId = Number(form.get("canalId"));
    const formato = String(form.get("formato") || "");
    const arquivo = form.get("arquivo");
    if (!Number.isInteger(canalId) || canalId <= 0) throw falhar("Escolha o canal antes de enviar o arquivo", 400);
    if (!TIPOS[formato]) throw falhar("Tipo de cabeçalho inválido", 400);
    if (!(arquivo instanceof File) || arquivo.size === 0) throw falhar("Escolha um arquivo", 400);
    if (!TIPOS[formato].includes(arquivo.type)) throw falhar("Formato não aceito. Use JPG ou PNG para imagem, MP4 para vídeo e PDF para documento", 400);
    if (arquivo.size > LIMITE_BYTES) throw falhar("Arquivo muito grande. Para o exemplo, use um de até 4 MB", 400);

    const { data: canal, error } = await supabaseServer.from("conexoes").select("token_waba")
      .eq("id", canalId).eq("workspace_id", acesso.workspaceId).eq("tipo", "waba").maybeSingle();
    if (error) throw error;
    if (!canal) throw falhar("Canal não encontrado", 404);
    if (!canal.token_waba) throw falhar("Este canal está sem o token da Meta", 400);
    const token = String(canal.token_waba);

    // O envio é feito em nome do app dono do token.
    const info = await chamarMeta(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}`, {
      headers: { Authorization: `Bearer ${token}` },
    }, "identificar o app");
    const appId = String(info.data?.app_id || "");
    if (!/^\d+$/.test(appId)) throw falhar("Não consegui identificar o app da Meta deste canal", 400);

    const params = new URLSearchParams({
      file_name: `exemplo.${arquivo.type.split("/")[1]}`,
      file_length: String(arquivo.size),
      file_type: arquivo.type,
    });
    const sessao = await chamarMeta(`${GRAPH}/${appId}/uploads?${params}`, {
      method: "POST", headers: { Authorization: `OAuth ${token}` },
    }, "abrir o envio");
    if (!String(sessao.id || "").startsWith("upload:")) throw falhar("A Meta não abriu o envio do arquivo", 502);

    const envio = await chamarMeta(`${GRAPH}/${sessao.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, file_offset: "0", "Content-Type": "application/octet-stream" },
      body: await arquivo.arrayBuffer(),
    }, "enviar o arquivo");
    if (!envio.h) throw falhar("A Meta não devolveu o código do arquivo", 502);

    return NextResponse.json({ success: true, handle: String(envio.h) });
  } catch (error) {
    const item = respostaErroAcesso(error);
    console.error("[template-midia]", item.message);
    return NextResponse.json({ success: false, error: item.message }, { status: item.status });
  }
}
