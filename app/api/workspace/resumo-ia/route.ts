import { NextRequest, NextResponse } from "next/server";
import { autenticarWorkspace, respostaErroAcesso, supabaseServer } from "../../_auth";
import { veTodasPropostas, veTodosAtendimentos } from "../../../lib/escopo-usuario";
import { RESUMO_IA, calcularResumoIA, temResumoIA, type AtendimentoResumo, type PedidoResumo } from "../../../lib/resumo-ia";

export const dynamic = "force-dynamic";

const PAGINA = 1000;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const falhar = (mensagem: string, statusCode: number) => Object.assign(new Error(mensagem), { statusCode });

/** Meia-noite de Brasília da data (UTC-3, sem horário de verão), somando dias. */
function meiaNoite(data: string, dias = 0) {
  const t = new Date(`${data}T00:00:00-03:00`).getTime();
  if (!DATA.test(data) || Number.isNaN(t)) throw falhar("Data inválida", 400);
  return new Date(t + dias * 86400000).toISOString();
}

/** Lê todas as páginas; qualquer erro derruba o resumo, para nunca mostrar número pela metade. */
async function lerTudo<T>(montar: (de: number, ate: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const lista: T[] = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await montar(de, de + PAGINA - 1);
    if (error) throw error;
    const linhas = (data || []) as T[];
    lista.push(...linhas);
    if (linhas.length < PAGINA) return lista;
  }
}

export async function GET(request: NextRequest) {
  try {
    const q = request.nextUrl.searchParams;
    const acesso = await autenticarWorkspace(request, q.get("workspaceId") || "");
    if (!temResumoIA(acesso.workspaceId)) throw falhar("Resumo não disponível para este workspace", 404);
    if (!veTodasPropostas(acesso) || !veTodosAtendimentos(acesso)) throw falhar("Sem permissão para esta ação", 403);

    const config = RESUMO_IA[acesso.workspaceId];
    const inicio = q.get("de") ? meiaNoite(q.get("de")!) : null;
    const fim = q.get("ate") ? meiaNoite(q.get("ate")!, 1) : null;

    const [atendimentos, etiquetados, pedidos] = await Promise.all([
      lerTudo<AtendimentoResumo>((de, ate) => {
        let c = supabaseServer.from("atendimentos").select("id,numero,atendente")
          .eq("workspace_id", acesso.workspaceId).in("canal_id", config.canais);
        if (inicio) c = c.gte("created_at", inicio);
        if (fim) c = c.lt("created_at", fim);
        return c.order("id").range(de, ate);
      }),
      (async () => {
        const { data, error } = await supabaseServer.from("etiquetas").select("id")
          .eq("workspace_id", acesso.workspaceId).eq("nome", config.etiquetaSemDisponibilidade);
        if (error) throw error;
        const ids = (data || []).map((e) => e.id);
        if (!ids.length) return [];
        return lerTudo<{ atendimento_id: number }>((de, ate) =>
          supabaseServer.from("atendimento_etiquetas").select("atendimento_id")
            .in("etiqueta_id", ids).order("atendimento_id").range(de, ate));
      })(),
      lerTudo<PedidoResumo>((de, ate) =>
        supabaseServer.from("proposta")
          .select("id,nome,cpf,status_venda,telefone1,origem:dados_customizados->>numero_origem_whatsapp,ultimo_retorno:dados_customizados->bko_retornos->0->>em")
          .eq("workspace_id", acesso.workspaceId).eq("dados_customizados->>universal_v1", "SIM")
          .order("id").range(de, ate)),
    ]);

    const resumo = calcularResumoIA(config, atendimentos, new Set(etiquetados.map((e) => e.atendimento_id)), pedidos);
    return NextResponse.json({ success: true, resumo });
  } catch (e) {
    const r = respostaErroAcesso(e);
    if (r.status === 500) console.error("resumo-ia:", r.message);
    return NextResponse.json({ success: false, error: r.status === 500 ? "Não foi possível montar o resumo da IA." : r.message }, { status: r.status });
  }
}
