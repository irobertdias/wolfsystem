// Grava no cadastro do cliente (proposta.dados_customizados.contrato_dados) os dados
// do contrato gerado: o que foi lido no texto + o que o vendedor digitou no popup.
// A Pré-Venda usa isso para preencher a ficha cadastral sozinha.
import { lerDadosContrato, juntarDadosContrato, type DadosContrato } from "./contrato-texto";

export type CepInfo = { logradouro?: string; bairro?: string; cidade?: string; uf?: string };

export async function buscarCep(cep?: string | null): Promise<CepInfo | null> {
  const d = String(cep || "").replace(/\D/g, "");
  if (d.length !== 8) return null;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${d}/json/`, { signal: AbortSignal.timeout(6000), cache: "no-store" });
    const j = await r.json();
    if (!j || j.erro) return null;
    return { logradouro: j.logradouro || "", bairro: j.bairro || "", cidade: j.localidade || "", uf: j.uf || "" };
  } catch { return null; }
}

export async function salvarDadosContratoNoCrm(db: any, wsId: string, propostaId: number, conteudo: string, digitados: Record<string, string> = {}) {
  if (!wsId || !propostaId) return;
  const dados: DadosContrato = juntarDadosContrato(lerDadosContrato(conteudo), digitados);
  if (!Object.keys(dados).length) return;
  const cep_info = await buscarCep(dados.cliente_cep);
  const { data: atual } = await db.from("proposta").select("dados_customizados,email,cep,endereco,cidade,estado,rg").eq("workspace_id", wsId).eq("id", propostaId).maybeSingle();
  if (!atual) return;
  const dc = atual.dados_customizados || {};
  const patch: Record<string, unknown> = {
    dados_customizados: { ...dc, contrato_dados: { ...(dc.contrato_dados || {}), ...dados, ...(cep_info ? { cep_info } : {}), atualizado_em: new Date().toISOString() } },
    updated_at: new Date().toISOString(),
  };
  // Completa as colunas do cadastro só quando estão vazias.
  if (!atual.email && dados.cliente_email) patch.email = dados.cliente_email;
  if (!atual.cep && dados.cliente_cep) patch.cep = dados.cliente_cep;
  if (!atual.endereco && dados.cliente_endereco) patch.endereco = dados.cliente_endereco;
  if (!atual.rg && dados.cliente_rg) patch.rg = dados.cliente_rg;
  if (!atual.cidade && cep_info?.cidade) patch.cidade = cep_info.cidade;
  if (!atual.estado && cep_info?.uf) patch.estado = cep_info.uf;
  await db.from("proposta").update(patch).eq("workspace_id", wsId).eq("id", propostaId);
}
