import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso, supabaseServer } from "../../_auth";
import { acessoVendas, equipe, gestor, SEM_CACHE } from "../vendas/_vendas";

// GET ?workspace=&q= — busca por CPF, telefone ou nome em tudo do revisional:
// clientes do CRM, propostas, conversas do WhatsApp e contratos.
// O gestor vê tudo; o vendedor vê só o que é dele. Em `repetido` vem só o aviso
// de que aquele CPF/telefone já é de outro vendedor (sem os dados do cliente).
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

export async function GET(request: NextRequest) {
  try {
    const acesso = await acessoVendas(request);
    const ws = acesso.workspaceId;
    const q = String(request.nextUrl.searchParams.get("q") || "").replace(/[,%()*]/g, " ").trim().slice(0, 60);
    const d = digitos(q);
    const porNumero = d.length >= 8;
    if (!porNumero && q.length < 3) return NextResponse.json({ resultados: [], repetido: [] }, { headers: SEM_CACHE });
    const fim = porNumero ? (d.length === 11 && !/^\d{2}9/.test(d) ? d : d.slice(-8)) : "";
    const ehCpf = porNumero && d.length === 11 && !/^\d{2}9\d{8}$/.test(d);

    const [cli, props, ats, sess, time] = await Promise.all([
      supabaseServer.from("proposta").select("id,nome,cpf,telefone1,vendedor,status_venda,operadora,updated_at").eq("workspace_id", ws)
        .or(porNumero ? `cpf.like.%${fim}%,telefone1.like.%${d.slice(-8)}%` : `nome.ilike.%${q}%`).limit(30),
      supabaseServer.from("revisional_propostas").select("id,numero,status,cliente_nome,cliente_documento,cliente_telefone,consultor_email,consultor_nome,created_at,expira_em").eq("workspace_id", ws)
        .or(porNumero ? `cliente_documento.like.%${fim}%,cliente_telefone.like.%${d.slice(-8)}%` : `cliente_nome.ilike.%${q}%`).order("created_at", { ascending: false }).limit(30),
      porNumero || q.length >= 3
        ? supabaseServer.from("atendimentos").select("id,numero,nome,atendente,status,updated_at").eq("workspace_id", ws).or(porNumero ? `numero.like.%${d.slice(-8)}` : `nome.ilike.%${q}%`).order("updated_at", { ascending: false }).limit(20)
        : Promise.resolve({ data: [] as any[] }),
      supabaseServer.from("assinatura_wolf_sessoes").select("id,status,contrato_nome,nome_signatario,numero,criado_por,proposta_id,created_at,concluida_em").eq("workspace_id", ws).neq("status", "excluida")
        .or(porNumero ? `numero.like.%${d.slice(-8)}` : `nome_signatario.ilike.%${q}%`).order("created_at", { ascending: false }).limit(20),
      equipe(ws),
    ]);
    const g = gestor(acesso);
    const eu = time.find((u) => norm(u.email) === norm(acesso.email));
    const meu = (v: unknown) => g || norm(v) === norm(acesso.email) || (!!eu?.nome && norm(v) === norm(eu.nome));
    const nomeDe = (v: unknown) => time.find((u) => norm(u.email) === norm(v) || (u.nome && norm(u.nome) === norm(v)))?.nome || String(v || "—");
    const resultados: any[] = [];
    const repetido: any[] = [];
    const anotar = (dono: unknown, item: any, quando: string) => { if (meu(dono)) resultados.push(item); else repetido.push({ tipo: item.tipo, vendedor: nomeDe(dono), quando }); };
    for (const c of (cli.data as any[]) || []) anotar(c.vendedor, { tipo: "cliente", id: c.id, titulo: c.nome, sub: [c.cpf, c.telefone1, c.operadora].filter(Boolean).join(" · "), vendedor: nomeDe(c.vendedor), etapa: c.status_venda, quando: c.updated_at }, c.updated_at);
    for (const p of (props.data as any[]) || []) anotar(p.consultor_email, { tipo: "proposta", id: p.id, titulo: `Proposta nº ${p.numero} — ${p.cliente_nome}`, sub: [p.cliente_documento, p.cliente_telefone].filter(Boolean).join(" · "), vendedor: p.consultor_nome || nomeDe(p.consultor_email), status: ["enviada", "visualizada"].includes(p.status) && Date.parse(p.expira_em) <= Date.now() ? "expirada" : p.status, quando: p.created_at }, p.created_at);
    for (const a of (ats.data as any[]) || []) anotar(/^(bot|humano)?$/i.test(String(a.atendente || "").trim()) ? acesso.email : a.atendente, { tipo: "conversa", id: a.id, numero: a.numero, titulo: a.nome || a.numero, sub: a.numero, vendedor: /^(bot|humano)$/i.test(a.atendente || "") ? (a.atendente === "BOT" ? "IA" : "Fila") : nomeDe(a.atendente), status: a.status, quando: a.updated_at }, a.updated_at);
    for (const s of (sess.data as any[]) || []) anotar(s.criado_por, { tipo: "contrato", id: s.id, venda: s.proposta_id, titulo: `${s.contrato_nome || "Contrato"} — ${s.nome_signatario || ""}`, sub: s.numero || "", vendedor: nomeDe(s.criado_por), status: s.status === "concluida" ? "assinado" : s.status, quando: s.concluida_em || s.created_at }, s.created_at);
    // (conversas da fila/IA não têm dono: aparecem para todos)
    resultados.sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
    return NextResponse.json({ resultados, repetido: ehCpf || porNumero ? dedup(repetido) : [] }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível buscar." : message }, { status, headers: SEM_CACHE });
  }
}

function dedup(l: { tipo: string; vendedor: string; quando: string }[]) {
  const m = new Map<string, any>();
  for (const x of l) { const k = x.vendedor; if (!m.has(k) || String(x.quando) > String(m.get(k).quando)) m.set(k, x); }
  return [...m.values()];
}
