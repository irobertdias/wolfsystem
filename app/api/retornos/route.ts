import { NextResponse, type NextRequest } from "next/server";
import { createHash, randomUUID } from "crypto";
import { autenticarWorkspace, respostaErroAcesso, supabaseServer } from "../_auth";

// Retornos agendados ("me chama sexta"): cada vendedor tem um arquivo no bucket privado
// "push-inscricoes": retornos/<workspace>/<sha1 do e-mail>.json. O servidor do WhatsApp
// lê esses arquivos e manda o push no horário marcado.
//   GET  ?workspaceId=[&numero=]      → retornos do usuário (pendentes primeiro)
//   POST { workspaceId, numero, nome, quando, nota } → agenda (um por conversa: substitui o anterior)
//   DELETE ?workspaceId=&id=          → apaga
const BUCKET = "push-inscricoes";
const SEM_CACHE = { "Cache-Control": "no-store" };
const caminho = (ws: string, email: string) => `retornos/${ws}/${createHash("sha1").update(email.trim().toLowerCase()).digest("hex")}.json`;
const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

type Retorno = { id: string; numero: string; nome: string; quando: string; nota: string; criado_em: string };
type Arquivo = { email: string; workspace: string; itens: Retorno[] };

async function ler(arq: string): Promise<Arquivo | null> {
  const { data } = await supabaseServer.storage.from(BUCKET).download(arq);
  if (!data) return null;
  try { return JSON.parse(await data.text()); } catch { return null; }
}

async function salvar(arq: string, conteudo: Arquivo) {
  const { error } = await supabaseServer.storage.from(BUCKET).upload(arq, new Blob([JSON.stringify(conteudo)], { type: "application/json" }), { upsert: true, contentType: "application/json" });
  if (error) throw Object.assign(new Error("Não foi possível salvar o retorno."), { statusCode: 502 });
}

// Retornos que já passaram há mais de 7 dias saem da lista.
const vivos = (l: Retorno[]) => l.filter((r) => Date.parse(r.quando) > Date.now() - 7 * 86400000);

export async function GET(request: NextRequest) {
  try {
    const acesso = await autenticarWorkspace(request, String(request.nextUrl.searchParams.get("workspaceId") || ""));
    const atual = await ler(caminho(acesso.workspaceId, acesso.email));
    const numero = soDigitos(request.nextUrl.searchParams.get("numero"));
    let itens = vivos(atual?.itens || []).sort((a, b) => a.quando.localeCompare(b.quando));
    if (numero) itens = itens.filter((r) => soDigitos(r.numero).slice(-8) === numero.slice(-8));
    return NextResponse.json({ ok: true, itens }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ ok: false, erro: message }, { status, headers: SEM_CACHE });
  }
}

export async function POST(request: NextRequest) {
  try {
    const b = await request.json().catch(() => ({}));
    const acesso = await autenticarWorkspace(request, String(b.workspaceId || ""));
    const numero = soDigitos(b.numero);
    const quando = new Date(String(b.quando || ""));
    if (numero.length < 8) return NextResponse.json({ ok: false, erro: "Conversa sem número." }, { status: 400 });
    if (isNaN(quando.getTime())) return NextResponse.json({ ok: false, erro: "Escolha o dia e a hora do retorno." }, { status: 400 });
    if (quando.getTime() < Date.now() - 60000) return NextResponse.json({ ok: false, erro: "Esse horário já passou." }, { status: 400 });
    if (quando.getTime() > Date.now() + 180 * 86400000) return NextResponse.json({ ok: false, erro: "Agende no máximo 6 meses à frente." }, { status: 400 });
    const arq = caminho(acesso.workspaceId, acesso.email);
    const atual = await ler(arq);
    const outros = vivos(atual?.itens || []).filter((r) => soDigitos(r.numero).slice(-8) !== numero.slice(-8));
    const item: Retorno = { id: randomUUID(), numero, nome: String(b.nome || "").trim().slice(0, 120), quando: quando.toISOString(), nota: String(b.nota || "").trim().slice(0, 300), criado_em: new Date().toISOString() };
    await salvar(arq, { email: acesso.email.toLowerCase(), workspace: acesso.workspaceId, itens: [...outros, item].slice(-300) });
    return NextResponse.json({ ok: true, item }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ ok: false, erro: message }, { status, headers: SEM_CACHE });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const acesso = await autenticarWorkspace(request, String(request.nextUrl.searchParams.get("workspaceId") || ""));
    const id = String(request.nextUrl.searchParams.get("id") || "");
    const arq = caminho(acesso.workspaceId, acesso.email);
    const atual = await ler(arq);
    if (atual) await salvar(arq, { ...atual, itens: vivos(atual.itens || []).filter((r) => r.id !== id) });
    return NextResponse.json({ ok: true }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ ok: false, erro: message }, { status, headers: SEM_CACHE });
  }
}
