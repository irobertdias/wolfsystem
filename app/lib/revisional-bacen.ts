import { MODALIDADES_EMPRESTIMO, modalidadeEmprestimo } from "./revisional";

// Taxa média de mercado do Banco Central (SGS), em % ao mês, para comparar com o contrato.
//   veiculo → 25471: PF, recursos livres, aquisição de veículos
//   imovel  → 25497: PF, recursos direcionados, financiamento imobiliário com taxas de mercado
//   emprestimo → série da modalidade (pessoal 25464, consignado 25465)
// Sem mês, ou mês ainda não divulgado → último disponível.

const SERIES = { veiculo: 25471, imovel: 25497 } as const;
type Ponto = { data: string; valor: string };

// A API do BCB às vezes responde 304/5xx sem motivo: tenta de novo sem cache.
async function buscar(url: string): Promise<Ponto[]> {
  for (const opcoes of [{ next: { revalidate: 43200 } }, { cache: "no-store" as const }]) {
    try {
      const r = await fetch(url, { ...opcoes, headers: { Accept: "application/json", "Cache-Control": "no-cache" } });
      if (!r.ok) continue;
      const j = await r.json().catch(() => null);
      if (Array.isArray(j) && j.length) return j as Ponto[];
    } catch { /* tenta a próxima */ }
  }
  return [];
}

const ddmmaaaa = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;

export type TaxaBacen = { tipo: "veiculo" | "imovel" | "emprestimo"; serie: number; taxa_mensal: number; referencia: string; do_mes_do_contrato: boolean; fonte: string };

/** Taxa média do Banco Central; null se o BCB estiver fora do ar. */
export async function taxaMediaBacen(tipoParam: unknown, modalidadeParam?: unknown, mes?: unknown): Promise<TaxaBacen | null> {
  const tipo = tipoParam === "imovel" ? "imovel" : tipoParam === "emprestimo" ? "emprestimo" : "veiculo";
  const modalidade = modalidadeEmprestimo(modalidadeParam);
  const serie = tipo === "emprestimo" ? MODALIDADES_EMPRESTIMO.find((m) => m.key === modalidade)!.serie : SERIES[tipo];
  const base = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${serie}/dados`;
  let pontos: Ponto[] = [];
  let doMes = false;
  const m = String(mes || "");
  if (/^\d{4}-\d{2}$/.test(m)) {
    const [a, mm] = m.split("-");
    pontos = await buscar(`${base}?formato=json&dataInicial=01/${mm}/${a}&dataFinal=01/${mm}/${a}`);
    doMes = pontos.length > 0;
  }
  if (!pontos.length) pontos = await buscar(`${base}/ultimos/1?formato=json`);
  if (!pontos.length) {
    const inicio = new Date(); inicio.setMonth(inicio.getMonth() - 6);
    pontos = await buscar(`${base}?formato=json&dataInicial=${ddmmaaaa(inicio)}&dataFinal=${ddmmaaaa(new Date())}`);
  }
  const p = pontos[pontos.length - 1];
  const taxa = p ? Number(String(p.valor).replace(",", ".")) : NaN;
  if (!p || !Number.isFinite(taxa)) return null;
  const [, mm, aaaa] = p.data.split("/");
  return { tipo, serie, taxa_mensal: taxa, referencia: `${mm}/${aaaa}`, do_mes_do_contrato: doMes, fonte: `Banco Central do Brasil — SGS ${serie}` };
}
