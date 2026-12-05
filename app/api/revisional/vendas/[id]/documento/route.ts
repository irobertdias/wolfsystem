import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso, supabaseServer } from "../../../../_auth";
import { acessoVendas, pastaVenda, registrarAcao, SEM_CACHE } from "../../_vendas";

export const runtime = "nodejs";
export const maxDuration = 60;
const BUCKET = "documentos-clientes";
const LIMITE = 15 * 1024 * 1024;
const TIPOS = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/i;
const pasta = (ws: string, id: number) => `${ws}/vendas/${id}`;
const seguro = (s: string) => String(s || "arquivo").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80);

/** Lista os documentos anexados à venda (ou baixa um, com ?arquivo=). */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const acesso = await acessoVendas(request);
    const id = Number((await ctx.params).id);
    await pastaVenda(acesso, id);
    const arquivo = request.nextUrl.searchParams.get("arquivo");
    if (arquivo) {
      if (arquivo.includes("/") || arquivo.includes("..")) return NextResponse.json({ error: "Arquivo inválido" }, { status: 400 });
      const { data, error } = await supabaseServer.storage.from(BUCKET).download(`${pasta(acesso.workspaceId, id)}/${arquivo}`);
      if (error || !data) return NextResponse.json({ error: "Documento não encontrado" }, { status: 404 });
      return new NextResponse(await data.arrayBuffer(), { headers: { ...SEM_CACHE, "Content-Type": data.type || "application/octet-stream", "Content-Disposition": `inline; filename="${arquivo}"` } });
    }
    const { data } = await supabaseServer.storage.from(BUCKET).list(pasta(acesso.workspaceId, id), { limit: 100, sortBy: { column: "created_at", order: "desc" } });
    return NextResponse.json({ arquivos: (data || []).filter((f) => f.name && !f.name.startsWith(".")).map((f) => ({ nome: f.name, em: f.created_at, tamanho: (f.metadata as any)?.size || 0, tipo: (f.metadata as any)?.mimetype || "" })) }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível listar os documentos." : message }, { status, headers: SEM_CACHE });
  }
}

/** Anexa um documento (foto ou PDF, até 15 MB) à pasta da venda. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const form = await request.formData();
    const acesso = await acessoVendas(request, String(form.get("workspace") || ""));
    const id = Number((await ctx.params).id);
    await pastaVenda(acesso, id);
    const f = form.get("arquivo");
    if (!(f instanceof File)) return NextResponse.json({ error: "Escolha um arquivo." }, { status: 400 });
    if (f.size > LIMITE) return NextResponse.json({ error: "Arquivo maior que 15 MB." }, { status: 400 });
    if (!TIPOS.test(f.type)) return NextResponse.json({ error: "Envie foto (JPG, PNG, WEBP) ou PDF." }, { status: 400 });
    const tipo = seguro(String(form.get("tipo") || "documento"));
    const nome = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${tipo}-${seguro(f.name)}`;
    const { error } = await supabaseServer.storage.from(BUCKET).upload(`${pasta(acesso.workspaceId, id)}/${nome}`, Buffer.from(await f.arrayBuffer()), { contentType: f.type, upsert: false });
    if (error) throw error;
    await registrarAcao(acesso, id, `anexou documento: ${tipo}`);
    return NextResponse.json({ ok: true, nome }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível anexar o documento." : message }, { status, headers: SEM_CACHE });
  }
}
