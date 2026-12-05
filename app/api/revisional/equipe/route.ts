import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso, supabaseServer } from "../../_auth";
import { acessoVendas, equipe, gestor, SEM_CACHE } from "../vendas/_vendas";

// Ferramentas do master do revisional:
//   GET                → vendas de hoje ao vivo e carteira de cada vendedor
//   GET ?vendedor=     → a carteira de um vendedor (o que ele vê: clientes, propostas, conversas)
//   POST transferir    → passa clientes, propostas em aberto/aceitas e conversas abertas de um vendedor para outro(s)
export const maxDuration = 60;
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
const erro = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
const hojeBR = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const inicioHoje = () => new Date(`${hojeBR()}T00:00:00-03:00`).toISOString();

async function exigirGestor(request: NextRequest, ws?: string) {
  const acesso = await acessoVendas(request, ws);
  if (!gestor(acesso)) throw erro("Só o dono, administrador ou supervisor acessa a gestão da equipe.", 403);
  return acesso;
}

export async function GET(request: NextRequest) {
  try {
    const acesso = await exigirGestor(request);
    const ws = acesso.workspaceId;
    const time = await equipe(ws);
    const rel = request.nextUrl.searchParams.get("relatorio");
    if (rel) {
      // Relatório do mês (YYYY-MM): funil por vendedor e motivos de recusa.
      if (!/^\d{4}-\d{2}$/.test(rel)) throw erro("Mês inválido.", 400);
      const [a, m] = rel.split("-").map(Number);
      const ini = new Date(`${rel}-01T00:00:00-03:00`).toISOString();
      const fim = new Date(`${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01T00:00:00-03:00`).toISOString();
      const [props, ass] = await Promise.all([
        supabaseServer.from("revisional_propostas").select("consultor_email,status,visualizada_em,motivo_recusa").eq("workspace_id", ws).gte("created_at", ini).lt("created_at", fim).limit(10000),
        supabaseServer.from("assinatura_wolf_sessoes").select("criado_por").eq("workspace_id", ws).eq("status", "concluida").gte("concluida_em", ini).lt("concluida_em", fim).limit(10000),
      ]);
      const quemR = (v: unknown) => { const s = norm(v); return time.find((u) => norm(u.email) === s || (u.nome && norm(u.nome) === s))?.email.toLowerCase() || ""; };
      const por = new Map<string, any>();
      const linha = (e: string) => { if (!por.has(e)) { const u = time.find((x) => norm(x.email) === e); por.set(e, { email: e, nome: u?.nome || e || "Sem vendedor", enviadas: 0, abertas: 0, aceitas: 0, recusadas: 0, assinadas: 0 }); } return por.get(e); };
      const motivos: string[] = [];
      for (const p of (props.data as any[]) || []) {
        const l = linha(quemR(p.consultor_email));
        l.enviadas++;
        if (p.visualizada_em) l.abertas++;
        if (p.status === "aceita") l.aceitas++;
        if (p.status === "recusada") { l.recusadas++; motivos.push(String(p.motivo_recusa || "")); }
      }
      for (const s of (ass.data as any[]) || []) linha(quemR(s.criado_por)).assinadas++;
      const vendedores = [...por.values()].sort((x, y) => y.assinadas - x.assinadas || y.aceitas - x.aceitas || y.enviadas - x.enviadas);
      return NextResponse.json({ mes: rel, vendedores, motivos }, { headers: SEM_CACHE });
    }    const vend = request.nextUrl.searchParams.get("vendedor");
    if (vend) {
      const u = time.find((x) => norm(x.email) === norm(vend));
      if (!u) throw erro("Vendedor não encontrado.", 404);
      const chaves = [u.email, u.nome].filter(Boolean);
      const [cli, props, ats] = await Promise.all([
        supabaseServer.from("proposta").select("id,nome,cpf,telefone1,operadora,status_venda,updated_at").eq("workspace_id", ws).or(chaves.map((k) => `vendedor.ilike.${k.replace(/[,()]/g, "")}`).join(",")).order("updated_at", { ascending: false }).limit(300),
        supabaseServer.from("revisional_propostas").select("id,numero,status,cliente_nome,cliente_telefone,expira_em,visualizada_em,respondida_em,created_at").eq("workspace_id", ws).eq("consultor_email", u.email).order("created_at", { ascending: false }).limit(100),
        supabaseServer.from("atendimentos").select("id,numero,nome,status,updated_at").eq("workspace_id", ws).in("atendente", chaves).neq("status", "resolvido").order("updated_at", { ascending: false }).limit(200),
      ]);
      const agora = Date.now();
      return NextResponse.json({
        vendedor: u,
        clientes: cli.data || [],
        propostas: (props.data || []).map((p) => ({ ...p, status: ["enviada", "visualizada"].includes(p.status) && Date.parse(p.expira_em) <= agora ? "expirada" : p.status })),
        conversas: ats.data || [],
      }, { headers: SEM_CACHE });
    }

    const mesIni = new Date(`${hojeBR().slice(0, 7)}-01T00:00:00-03:00`).toISOString();
    const [{ data: cfgRow }, { data: mesAss }] = await Promise.all([
      supabaseServer.from("fin_config").select("config").eq("workspace_id", ws).maybeSingle(),
      supabaseServer.from("assinatura_wolf_sessoes").select("criado_por").eq("workspace_id", ws).eq("status", "concluida").gte("concluida_em", mesIni).limit(5000),
    ]);
    const metas = ((cfgRow as any)?.config?.revisional?.metas || {}) as Record<string, { contratos: number; honorarios: number }>;    const desde = inicioHoje();
    const [hoje, abertas, aceitasHoje, assinados, clientes, conversas] = await Promise.all([
      supabaseServer.from("revisional_propostas").select("consultor_email,status,visualizada_em").eq("workspace_id", ws).gte("created_at", desde).limit(3000),
      supabaseServer.from("revisional_propostas").select("consultor_email").eq("workspace_id", ws).gte("visualizada_em", desde).limit(3000),
      supabaseServer.from("revisional_propostas").select("consultor_email").eq("workspace_id", ws).eq("status", "aceita").gte("respondida_em", desde).limit(3000),
      supabaseServer.from("assinatura_wolf_sessoes").select("criado_por").eq("workspace_id", ws).eq("status", "concluida").gte("concluida_em", desde).limit(3000),
      supabaseServer.from("proposta").select("vendedor").eq("workspace_id", ws).limit(10000),
      supabaseServer.from("atendimentos").select("atendente").eq("workspace_id", ws).neq("status", "resolvido").limit(10000),
    ]);
    const quem = (v: unknown) => { const s = norm(v); return time.find((u) => norm(u.email) === s || (u.nome && norm(u.nome) === s))?.email.toLowerCase() || ""; };
    const linhas = new Map<string, any>();
    for (const u of time) linhas.set(u.email.toLowerCase(), { email: u.email, nome: u.nome, enviadas: 0, abertas: 0, aceitas: 0, assinados: 0, clientes: 0, conversas: 0, mes_assinados: 0, meta: metas[u.email.toLowerCase()] || null });
    const somar = (email: string, campo: string) => { const l = linhas.get(email); if (l) l[campo]++; };
    for (const p of hoje.data || []) somar(quem(p.consultor_email), "enviadas");
    for (const p of abertas.data || []) somar(quem(p.consultor_email), "abertas");
    for (const p of aceitasHoje.data || []) somar(quem(p.consultor_email), "aceitas");
    for (const s of assinados.data || []) somar(quem(s.criado_por), "assinados");
    for (const c of clientes.data || []) somar(quem(c.vendedor), "clientes");
    for (const a of conversas.data || []) somar(quem(a.atendente), "conversas");
    for (const s of (mesAss as any[]) || []) somar(quem(s.criado_por), "mes_assinados");
    const vendedores = [...linhas.values()].sort((a, b) => (b.aceitas + b.assinados) - (a.aceitas + a.assinados) || b.enviadas - a.enviadas);
    const tot = vendedores.reduce((s, v) => ({ enviadas: s.enviadas + v.enviadas, abertas: s.abertas + v.abertas, aceitas: s.aceitas + v.aceitas, assinados: s.assinados + v.assinados }), { enviadas: 0, abertas: 0, aceitas: 0, assinados: 0 });
    return NextResponse.json({ dia: hojeBR(), total: tot, vendedores, atualizado: new Date().toISOString() }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível carregar a equipe." : message }, { status, headers: SEM_CACHE });
  }
}

export async function POST(request: NextRequest) {
  try {
    const b = await request.json().catch(() => ({}));
    const acesso = await exigirGestor(request, String(b.workspace || ""));
    const ws = acesso.workspaceId;
    if (b.acao === "metas") {
      // Metas do mês por vendedor: { email: { contratos, honorarios } }, guardadas na config do CRM.
      const time = await equipe(ws);
      const metas: Record<string, { contratos: number; honorarios: number }> = {};
      for (const [email, m] of Object.entries((b.metas || {}) as Record<string, any>)) {
        const u = time.find((x) => norm(x.email) === norm(email));
        const contratos = Math.max(0, Math.round(Number(m?.contratos) || 0)), honorarios = Math.max(0, Number(m?.honorarios) || 0);
        if (u && (contratos || honorarios)) metas[norm(u.email)] = { contratos, honorarios };
      }
      const { data } = await supabaseServer.from("fin_config").select("config").eq("workspace_id", ws).maybeSingle();
      const config = (data as any)?.config || {};
      const novo = { ...config, revisional: { ...(config.revisional || {}), metas } };
      const { error } = data
        ? await supabaseServer.from("fin_config").update({ config: novo }).eq("workspace_id", ws)
        : await supabaseServer.from("fin_config").insert({ workspace_id: ws, regime: "simples", config: novo });
      if (error) throw error;
      return NextResponse.json({ ok: true, metas }, { headers: SEM_CACHE });
    }    if (b.acao !== "transferir") throw erro("Ação desconhecida.", 400);
    const time = await equipe(ws);
    const de = time.find((u) => norm(u.email) === norm(b.de));
    const para = (Array.isArray(b.para) ? b.para : [b.para]).map((e: unknown) => time.find((u) => norm(u.email) === norm(e))).filter(Boolean) as { email: string; nome: string }[];
    if (!de) throw erro("Escolha de quem sai a carteira.", 400);
    if (!para.length || para.some((p) => norm(p.email) === norm(de.email))) throw erro("Escolha para quem vai a carteira (diferente de quem sai).", 400);
    const chaves = [de.email, de.nome].filter(Boolean);
    const simular = !!b.simular;

    const [cli, props, ats] = await Promise.all([
      supabaseServer.from("proposta").select("id,vendedor,dados_customizados").eq("workspace_id", ws).or(chaves.map((k) => `vendedor.ilike.${k.replace(/[,()]/g, "")}`).join(",")).limit(5000),
      supabaseServer.from("revisional_propostas").select("id").eq("workspace_id", ws).eq("consultor_email", de.email).in("status", ["enviada", "visualizada", "aceita"]).limit(5000),
      supabaseServer.from("atendimentos").select("id,numero,canal_id").eq("workspace_id", ws).in("atendente", chaves).neq("status", "resolvido").limit(5000),
    ]);
    const n = { clientes: (cli.data || []).length, propostas: (props.data || []).length, conversas: (ats.data || []).length };
    if (simular) return NextResponse.json({ ok: true, ...n }, { headers: SEM_CACHE });

    // Divide em rodízio entre os escolhidos; o cliente leva junto a proposta e a conversa dele.
    const agora = new Date().toISOString();
    let i = 0;
    const alvo = () => para[i++ % para.length];
    for (const c of (cli.data as any[]) || []) {
      const p = alvo(), dc = c.dados_customizados || {}, d = dc.revisional || {};
      const historico = [...(Array.isArray(d.historico) ? d.historico : []), { em: agora, por: acesso.email, nota: `Carteira transferida de ${de.nome || de.email} para ${p.nome || p.email}` }];
      await supabaseServer.from("proposta").update({ vendedor: p.email, dados_customizados: { ...dc, revisional: { ...d, historico } }, updated_at: agora }).eq("workspace_id", ws).eq("id", c.id);
    }
    i = 0;
    for (const r of (props.data as any[]) || []) { const p = alvo(); await supabaseServer.from("revisional_propostas").update({ consultor_email: p.email, consultor_nome: p.nome || p.email }).eq("workspace_id", ws).eq("id", r.id); }
    i = 0;
    for (const a of (ats.data as any[]) || []) { const p = alvo(); await supabaseServer.from("atendimentos").update({ atendente: p.email }).eq("workspace_id", ws).eq("id", a.id); }
    console.log(`[Revisional] ${acesso.email} transferiu a carteira de ${de.email} para ${para.map((p) => p.email).join(", ")}`, n);
    return NextResponse.json({ ok: true, ...n }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível transferir." : message }, { status, headers: SEM_CACHE });
  }
}
