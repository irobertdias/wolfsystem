import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "crypto";
import { autenticarWorkspace, respostaErroAcesso, supabaseServer } from "../../_auth";

// Guarda as inscrições de notificação push de cada usuário (até 6 aparelhos) no bucket
// privado "push-inscricoes": push/<workspace>/<sha1 do e-mail>.json. O servidor do
// WhatsApp lê daqui para avisar de novas mensagens.
const BUCKET = "push-inscricoes";
const caminho = (ws: string, email: string) => `push/${ws}/${createHash("sha1").update(email.trim().toLowerCase()).digest("hex")}.json`;

type Inscricao = { endpoint: string; keys: { p256dh: string; auth: string }; aparelho?: string; em?: string };

async function ler(arq: string): Promise<{ email: string; inscricoes: Inscricao[] } | null> {
  const { data } = await supabaseServer.storage.from(BUCKET).download(arq);
  if (!data) return null;
  try { return JSON.parse(await data.text()); } catch { return null; }
}

async function salvar(arq: string, conteudo: unknown) {
  const { error } = await supabaseServer.storage.from(BUCKET).upload(arq, new Blob([JSON.stringify(conteudo)], { type: "application/json" }), { upsert: true, contentType: "application/json" });
  if (error) throw Object.assign(new Error("Não foi possível salvar a notificação"), { statusCode: 502 });
}

function validar(i: any): Inscricao | null {
  const endpoint = String(i?.endpoint || "");
  if (!/^https:\/\/[^\s]{10,800}$/.test(endpoint)) return null;
  const p256dh = String(i?.keys?.p256dh || ""), auth = String(i?.keys?.auth || "");
  if (!/^[\w-]{20,200}$/.test(p256dh) || !/^[\w-]{8,100}$/.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

async function tratar(request: NextRequest, remover: boolean) {
  try {
    const b = await request.json().catch(() => ({}));
    const acesso = await autenticarWorkspace(request, String(b.workspaceId || ""));
    const ins = validar(b.inscricao);
    if (!ins) return NextResponse.json({ ok: false, erro: "inscrição inválida" }, { status: 400 });
    const arq = caminho(acesso.workspaceId, acesso.email);
    const atual = (await ler(arq)) || { email: acesso.email.toLowerCase(), inscricoes: [] };
    let lista = (atual.inscricoes || []).filter((x) => x.endpoint !== ins.endpoint);
    if (!remover) lista = [...lista, { ...ins, aparelho: String(b.aparelho || "").slice(0, 160), em: new Date().toISOString() }].slice(-6);
    await salvar(arq, { email: acesso.email.toLowerCase(), inscricoes: lista });
    return NextResponse.json({ ok: true, aparelhos: lista.length });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ ok: false, erro: message }, { status });
  }
}

export const POST = (r: NextRequest) => tratar(r, false);
export const DELETE = (r: NextRequest) => tratar(r, true);
