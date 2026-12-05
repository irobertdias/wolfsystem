// Criar e editar uma venda do revisional direto na aba Vendas.
// A venda é o cliente do CRM (tabela proposta); os dados do contrato ficam em dados_customizados.revisional.
import type { AcessoWolf } from "../../_auth";
import { supabaseServer } from "../../_auth";
import { equipe, gestor } from "./_vendas";

const ETAPAS = ["NOVO", "DOCUMENTACAO", "CALCULO", "NOTIFICADO", "AJUIZADO", "ACORDO", "GANHO", "PERDIDO"];
const erro = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
const txt = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const num = (v: unknown) => { const s = String(v ?? "").trim(); if (!s) return 0; const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s); return Number.isFinite(n) ? n : 0; };

export const CAMPOS_CLIENTE = ["nome", "cpf", "rg", "email", "telefone1", "telefone2", "data_nascimento", "endereco", "cep", "cidade", "estado", "operadora", "plano"] as const;
export const CAMPOS_REV = ["valor_financiado", "prazo", "parcela", "parcelas_pagas", "numero_contrato", "data_contrato", "honorarios_entrada", "honorarios_exito", "observacoes"] as const;
const NUMERICOS = new Set(["valor_financiado", "prazo", "parcela", "parcelas_pagas", "honorarios_entrada", "honorarios_exito"]);
const ROTULO: Record<string, string> = {
  nome: "nome", cpf: "CPF", rg: "RG", email: "e-mail", telefone1: "telefone", telefone2: "telefone 2", data_nascimento: "nascimento", endereco: "endereço", cep: "CEP", cidade: "cidade", estado: "UF",
  operadora: "banco", plano: "modalidade", vendedor: "vendedor", status_venda: "andamento", valor_financiado: "valor financiado", prazo: "prazo", parcela: "parcela", parcelas_pagas: "parcelas pagas",
  numero_contrato: "nº do contrato", data_contrato: "data do contrato", honorarios_entrada: "honorários", honorarios_exito: "êxito", observacoes: "observações",
};

function lerCorpo(b: any) {
  const cli: Record<string, any> = {};
  for (const k of CAMPOS_CLIENTE) if (b.cliente?.[k] !== undefined) cli[k] = txt(b.cliente[k], k === "endereco" ? 300 : 160) || null;
  if (cli.cpf) cli.cpf = String(cli.cpf).replace(/\D/g, "").slice(0, 14) || null;
  if (cli.telefone1) cli.telefone1 = String(cli.telefone1).replace(/\D/g, "").slice(0, 15) || null;
  if (cli.telefone2) cli.telefone2 = String(cli.telefone2).replace(/\D/g, "").slice(0, 15) || null;
  if (cli.estado) cli.estado = String(cli.estado).toUpperCase().slice(0, 2);
  if (cli.data_nascimento && !/^\d{4}-\d{2}-\d{2}$/.test(cli.data_nascimento)) cli.data_nascimento = null;
  const rev: Record<string, any> = {};
  for (const k of CAMPOS_REV) if (b.revisional?.[k] !== undefined) rev[k] = NUMERICOS.has(k) ? num(b.revisional[k]) : txt(b.revisional[k], k === "observacoes" ? 2000 : 80);
  return { cli, rev };
}

async function vendedorValido(acesso: AcessoWolf, pedido: unknown) {
  const lista = await equipe(acesso.workspaceId);
  if (!gestor(acesso) || !txt(pedido)) return acesso.email;
  const u = lista.find((x) => x.email.toLowerCase() === txt(pedido).toLowerCase());
  if (!u) throw erro("Vendedor não encontrado na equipe.", 400);
  return u.email;
}

export async function criarVenda(acesso: AcessoWolf, b: any) {
  const { cli, rev } = lerCorpo(b);
  if (!cli.nome || String(cli.nome).length < 3) throw erro("Informe o nome do cliente.", 400);
  if (!cli.telefone1 && !cli.cpf) throw erro("Informe o telefone ou o CPF do cliente.", 400);
  const etapa = ETAPAS.includes(b.status_venda) ? b.status_venda : "DOCUMENTACAO";
  const vendedor = await vendedorValido(acesso, b.vendedor);
  const agora = new Date().toISOString();
  const { data, error } = await supabaseServer.from("proposta").insert([{
    ...cli, workspace_id: acesso.workspaceId, vendedor, status_venda: etapa, data_proposta: agora.slice(0, 10),
    dados_customizados: { criado_por: acesso.email, revisional: { ...rev, venda_manual: { em: agora, por: acesso.email }, historico: [{ em: agora, nota: "Venda lançada na aba Vendas", por: acesso.email, etapa }] } },
  }]).select("id").single();
  if (error) throw erro("Não foi possível criar a venda.", 502);
  return (data as any).id as number;
}

export async function editarVenda(acesso: AcessoWolf, id: number, b: any, assinada: boolean) {
  const { data: c } = await supabaseServer.from("proposta").select("*").eq("workspace_id", acesso.workspaceId).eq("id", id).maybeSingle();
  if (!c) throw erro("Venda não encontrada.", 404);
  const atual = c as any, dc = atual.dados_customizados || {}, d = dc.revisional || {};
  const { cli, rev } = lerCorpo(b);
  if ("nome" in cli && (!cli.nome || String(cli.nome).length < 3)) throw erro("Informe o nome do cliente.", 400);
  const mud: string[] = [];
  for (const [k, v] of Object.entries(cli)) if (String(atual[k] ?? "") !== String(v ?? "")) mud.push(ROTULO[k] || k);
  for (const [k, v] of Object.entries(rev)) if (String(d[k] ?? (NUMERICOS.has(k) ? 0 : "")) !== String(v ?? "")) mud.push(ROTULO[k] || k);
  const upd: Record<string, any> = { ...cli };
  if (txt(b.vendedor) && gestor(acesso) && txt(b.vendedor).toLowerCase() !== String(atual.vendedor || "").toLowerCase()) { const v = await vendedorValido(acesso, b.vendedor); if (v !== atual.vendedor) { upd.vendedor = v; mud.push("vendedor"); } }
  if (b.status_venda && ETAPAS.includes(b.status_venda) && b.status_venda !== atual.status_venda) { upd.status_venda = b.status_venda; mud.push("andamento"); }
  if (!mud.length) return { alterados: [] };
  const motivo = txt(b.motivo, 300);
  // Venda com contrato assinado: só altera com motivo (fica no histórico).
  if (assinada && motivo.length < 3) throw erro("Esta venda já tem contrato assinado. Informe o motivo da alteração.", 409);
  const agora = new Date().toISOString();
  const nota = `Venda editada (${[...new Set(mud)].join(", ")})${motivo ? ` — motivo: ${motivo}` : ""}`;
  const historico = [...(Array.isArray(d.historico) ? d.historico : []), { em: agora, nota: nota.slice(0, 400), por: acesso.email, ...(upd.status_venda ? { etapa: upd.status_venda } : {}) }];
  const { error } = await supabaseServer.from("proposta").update({ ...upd, dados_customizados: { ...dc, revisional: { ...d, ...rev, historico } }, updated_at: agora }).eq("workspace_id", acesso.workspaceId).eq("id", id);
  if (error) throw erro("Não foi possível salvar a venda.", 502);
  return { alterados: [...new Set(mud)] };
}
