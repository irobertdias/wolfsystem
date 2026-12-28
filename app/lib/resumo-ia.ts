// ═══════════════════════════════════════════════════════════════════════
// Resumo dos leads da IA (quadro da Visão Geral).
// Conta CLIENTES (números de WhatsApp únicos) que chegaram no período e onde
// cada um está hoje. Cada cliente entra em um grupo só, nesta ordem:
//   venda → com o humano → sem disponibilidade → outros. A soma dá o total.
// ═══════════════════════════════════════════════════════════════════════

export type ConfigResumoIA = { canais: number[]; humano: string; etiquetaSemDisponibilidade: string };

/** Workspaces com o quadro. Canal novo de IA precisa entrar na lista de canais. */
export const RESUMO_IA: Record<string, ConfigResumoIA> = {
  azimuth: { canais: [169, 176], humano: "humano@azm.com.br", etiquetaSemDisponibilidade: "SEM DISPONIBILIDADE" },
};

export const temResumoIA = (workspaceId?: string | null) => Object.hasOwn(RESUMO_IA, String(workspaceId || ""));

export type AtendimentoResumo = { id: number; numero: string | null; atendente: string | null };
export type PedidoResumo = { id: number; nome: string | null; cpf: string | null; status_venda: string | null; telefone1: string | null; origem: string | null; ultimo_retorno: unknown };

export type ResumoIA = {
  leads: number;
  vendas: number;
  humano: number;
  semDisponibilidade: number;
  outros: number;
  pedidos: { total: number; gerado: number; aprovado: number; reprovado: number; semDisponibilidade: number; auditoria: number; outros: number };
};

const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const texto = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();

type Situacao = Exclude<keyof ResumoIA["pedidos"], "total">;

export function situacaoPedido(status: string | null): Situacao {
  const s = texto(status);
  if (/CANCEL/.test(s)) return "outros";
  if (/REPROVAD/.test(s)) return "reprovado";
  if (/SEM DISPONIB|SEM VIABIL|INVIAV/.test(s)) return "semDisponibilidade";
  if (/INSTALAD|AGUARDANDO INSTALA|AGENDAD|GERAD/.test(s)) return "gerado";
  if (/APROVAD/.test(s)) return "aprovado";
  if (/AUDITORIA/.test(s)) return "auditoria";
  return "outros";
}

/** Mesmo CPF com mais de um pedido: vale o que o BKO já respondeu; no empate, o mais novo. */
function semRepetidos(pedidos: PedidoResumo[]) {
  const porCliente = new Map<string, PedidoResumo>();
  for (const p of pedidos) {
    const chave = digitos(p.cpf) || texto(p.nome) || `#${p.id}`;
    const atual = porCliente.get(chave);
    const peso = (x: PedidoResumo) => (x.ultimo_retorno ? 1 : 0);
    if (!atual || peso(p) > peso(atual) || (peso(p) === peso(atual) && p.id > atual.id)) porCliente.set(chave, p);
  }
  return [...porCliente.values()];
}

/** Percentuais sobre o total de leads. Sem viabilidade soma o visto na conversa e o recusado depois pelo BKO. */
export function percentuaisIA(r: ResumoIA) {
  const semViabilidade = r.semDisponibilidade + r.pedidos.semDisponibilidade;
  const pct = (v: number) => `${(r.leads ? (v / r.leads) * 100 : 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  return { conversao: pct(r.vendas), contratoGerado: pct(r.pedidos.gerado), semViabilidade: pct(semViabilidade), totalSemViabilidade: semViabilidade };
}

export function calcularResumoIA(config: ConfigResumoIA, atendimentos: AtendimentoResumo[], semDisponibilidade: Set<number>, pedidos: PedidoResumo[]): ResumoIA {
  const clientes = new Map<string, { humano: boolean; semDisp: boolean }>();
  for (const a of atendimentos) {
    const numero = digitos(a.numero);
    if (!numero) continue;
    const c = clientes.get(numero) || { humano: false, semDisp: false };
    if (String(a.atendente || "").trim().toLowerCase() === config.humano) c.humano = true;
    if (semDisponibilidade.has(a.id)) c.semDisp = true;
    clientes.set(numero, c);
  }

  const numeroDoPedido = (p: PedidoResumo) => digitos(p.origem) || digitos(p.telefone1);
  const doPeriodo = pedidos.filter((p) => clientes.has(numeroDoPedido(p)));
  const comPedido = new Set(doPeriodo.map(numeroDoPedido));

  const r: ResumoIA = {
    leads: clientes.size, vendas: 0, humano: 0, semDisponibilidade: 0, outros: 0,
    pedidos: { total: 0, gerado: 0, aprovado: 0, reprovado: 0, semDisponibilidade: 0, auditoria: 0, outros: 0 },
  };
  for (const [numero, c] of clientes) {
    if (comPedido.has(numero)) r.vendas++;
    else if (c.humano) r.humano++;
    else if (c.semDisp) r.semDisponibilidade++;
    else r.outros++;
  }
  for (const p of semRepetidos(doPeriodo)) {
    r.pedidos.total++;
    r.pedidos[situacaoPedido(p.status_venda)]++;
  }
  return r;
}
