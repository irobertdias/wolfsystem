import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "crypto";
import { supabaseServer } from "../../../../_auth";
import { SEM_CACHE, statusEfetivo, tokenValido } from "../../../_shared";

// Depois do aceite, o mesmo link da proposta vira a área do cliente:
//   GET  → em que etapa está o caso (acompanhe seu caso) e quais documentos já chegaram
//   POST → o cliente manda RG/CNH e comprovante; caem na pasta da venda (documentos-clientes/<ws>/vendas/<id>/)
// Sem login: o token do link é a credencial. O cliente nunca baixa nada daqui, só envia.

export const runtime = "nodejs";
export const maxDuration = 60;
const BUCKET = "documentos-clientes";
const LIMITE = 15 * 1024 * 1024;
const MAX_ARQUIVOS = 20;
const TIPOS_ARQ = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/i;
const DOCS_CLIENTE: Record<string, string> = {
  "identidade-frente": "RG ou CNH (frente)",
  "identidade-verso": "RG ou CNH (verso)",
  "comprovante-residencia": "Comprovante de residência",
  "outro": "Outro documento",
};

async function buscar(token: string) {
  const { data } = await supabaseServer.from("revisional_propostas")
    .select("id,workspace_id,status,cliente_nome,cliente_telefone,consultor_email,consultor_nome,dados,expira_em,respondida_em")
    .eq("token", token).maybeSingle();
  return data as any;
}

// Etapas que o cliente entende (sem termos internos do CRM).
const ORDEM = ["NOVO", "DOCUMENTACAO", "CALCULO", "NOTIFICADO", "AJUIZADO", "ACORDO", "GANHO"];

async function situacao(p: any) {
  const ws = p.workspace_id, id = Number(p.dados?.crm_proposta_id) || 0;
  if (!id) return { pasta: null as string | null, docs: [] as string[], passos: [], encerrado: false };
  const pasta = `${ws}/vendas/${id}`;
  const [{ data: cli }, { data: ses }, { data: arqs }] = await Promise.all([
    supabaseServer.from("proposta").select("status_venda,dados_customizados").eq("workspace_id", ws).eq("id", id).maybeSingle(),
    supabaseServer.from("assinatura_wolf_sessoes").select("status,concluida_em").eq("workspace_id", ws).eq("proposta_id", id).eq("status", "concluida").order("concluida_em", { ascending: false }).limit(1),
    supabaseServer.storage.from(BUCKET).list(pasta, { limit: 100 }),
  ]);
  const nomes = ((arqs as any[]) || []).map((f) => String(f.name || "")).filter((n) => n && !n.startsWith("."));
  const docs = Object.keys(DOCS_CLIENTE).filter((k) => nomes.some((n) => n.includes(`-cliente-${k}`)));
  const etapa = String((cli as any)?.status_venda || "NOVO");
  const i = ORDEM.indexOf(etapa);
  const assinado = (ses as any[])?.[0]?.concluida_em || null;
  const temDocs = nomes.length > 0;
  const passos = [
    { titulo: "Proposta aceita", feito: true, quando: p.respondida_em },
    { titulo: "Contrato assinado", feito: !!assinado, quando: assinado },
    { titulo: "Documentos recebidos", feito: temDocs || i >= 2 },
    { titulo: "Análise e cálculo do contrato", feito: i >= 3, atual: i === 2 },
    { titulo: "Banco notificado", feito: i >= 4, atual: i === 3 },
    { titulo: "Processo protocolado", feito: i >= 5, atual: i === 4 },
    { titulo: etapa === "ACORDO" ? "Negociando acordo com o banco" : "Caso concluído", feito: i >= 6, atual: i === 5 },
  ];
  return { pasta, docs, passos, encerrado: etapa === "PERDIDO" || !!(cli as any)?.dados_customizados?.revisional?.cancelamento };
}

export async function GET(_request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!tokenValido(token)) return NextResponse.json({ success: false, error: "Link inválido" }, { status: 400 });
  try {
    const p = await buscar(token);
    if (!p || statusEfetivo(p) !== "aceita") return NextResponse.json({ success: false, error: "Disponível depois do aceite" }, { status: 404 });
    const s = await situacao(p);
    return NextResponse.json({ success: true, documentos: s.docs, tipos: DOCS_CLIENTE, passos: s.passos, encerrado: s.encerrado, pronto: !!s.pasta }, { headers: SEM_CACHE });
  } catch {
    return NextResponse.json({ success: false, error: "Serviço temporariamente indisponível" }, { status: 502 });
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!tokenValido(token)) return NextResponse.json({ success: false, error: "Link inválido" }, { status: 400 });
  try {
    const p = await buscar(token);
    if (!p || statusEfetivo(p) !== "aceita") return NextResponse.json({ success: false, error: "Disponível depois do aceite" }, { status: 409 });
    const id = Number(p.dados?.crm_proposta_id) || 0;
    if (!id) return NextResponse.json({ success: false, error: "Seu cadastro ainda está sendo preparado. Tente de novo em alguns minutos." }, { status: 409 });
    const form = await request.formData();
    const f = form.get("arquivo");
    const tipo = String(form.get("tipo") || "");
    if (!DOCS_CLIENTE[tipo]) return NextResponse.json({ success: false, error: "Escolha qual documento está enviando." }, { status: 400 });
    if (!(f instanceof File)) return NextResponse.json({ success: false, error: "Escolha um arquivo." }, { status: 400 });
    if (f.size > LIMITE) return NextResponse.json({ success: false, error: "Arquivo maior que 15 MB." }, { status: 400 });
    if (!TIPOS_ARQ.test(f.type)) return NextResponse.json({ success: false, error: "Envie uma foto (JPG, PNG) ou PDF." }, { status: 400 });
    const pasta = `${p.workspace_id}/vendas/${id}`;
    const { data: arqs } = await supabaseServer.storage.from(BUCKET).list(pasta, { limit: 200 });
    if (((arqs as any[]) || []).filter((a) => String(a.name).includes("-cliente-")).length >= MAX_ARQUIVOS) {
      return NextResponse.json({ success: false, error: "Você já enviou muitos arquivos. Fale com seu consultor." }, { status: 429 });
    }
    const ext = f.type === "application/pdf" ? "pdf" : (f.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
    const nome = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-cliente-${tipo}.${ext}`;
    const { error } = await supabaseServer.storage.from(BUCKET).upload(`${pasta}/${nome}`, Buffer.from(await f.arrayBuffer()), { contentType: f.type, upsert: false });
    if (error) throw error;

    // Histórico do cliente no CRM + aviso (push) para o vendedor.
    const agora = new Date().toISOString();
    try {
      const { data: cli } = await supabaseServer.from("proposta").select("dados_customizados,vendedor").eq("workspace_id", p.workspace_id).eq("id", id).maybeSingle();
      const dc = (cli as any)?.dados_customizados || {}, d = dc.revisional || {};
      const historico = [...(Array.isArray(d.historico) ? d.historico : []), { em: agora, por: "cliente", nota: `Cliente enviou pelo link: ${DOCS_CLIENTE[tipo]}` }];
      await supabaseServer.from("proposta").update({ dados_customizados: { ...dc, revisional: { ...d, historico } } }).eq("workspace_id", p.workspace_id).eq("id", id);
      const email = String(p.consultor_email || (cli as any)?.vendedor || "").toLowerCase();
      if (email.includes("@")) {
        const aviso = { emails: [email], payload: { title: `📎 ${String(p.cliente_nome || "Cliente").split(" ")[0]} mandou um documento`, body: `${DOCS_CLIENTE[tipo]} — já está na pasta da venda.`, tag: `rev-doc-${id}`, url: "/crm/revisional?aba=vendas" } };
        const arq = `avisos/${p.workspace_id}/${Date.now()}-${createHash("sha1").update(nome).digest("hex").slice(0, 8)}.json`;
        await supabaseServer.storage.from("push-inscricoes").upload(arq, Buffer.from(JSON.stringify(aviso)), { contentType: "application/json", upsert: true });
      }
    } catch (e: any) { console.error("[revisional/documentos] histórico/aviso:", e?.message || e); }
    return NextResponse.json({ success: true }, { headers: SEM_CACHE });
  } catch {
    return NextResponse.json({ success: false, error: "Não foi possível enviar agora. Tente de novo." }, { status: 502 });
  }
}
