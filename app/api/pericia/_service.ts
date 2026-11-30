import type { NextRequest } from 'next/server';
import { autenticarWorkspace, exigirPermissao, supabaseServer, type AcessoWolf } from '../_auth';
import { temPericia, idCrm, podeLerFicha, vendedorDaFicha, montarCelulas, situacaoContrato, objeto, valorManual, type RevisionalPericia, type ClientePericia, type UsuarioPericia, type ContratoPericia, type FichaPericia, type ValorCelula } from '../../lib/pericia/model';
import { buscarCep } from '../../lib/pericia/salvar-contrato';

export const SEM_CACHE = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Authorization, Cookie', 'X-Content-Type-Options': 'nosniff' };
const erro = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
const COLUNAS_REV = 'id,workspace_id,status,numero,tipo,cliente_nome,cliente_documento,cliente_telefone,consultor_nome,consultor_email,respondida_em,dados,resultado';
const COLUNAS_CONTRATO = 'id,proposta_id,status,created_at,concluida_em,nome_signatario,email_signatario,numero';
const COLUNAS_CRM = 'id,workspace_id,vendedor,nome,cpf,rg,email,data_nascimento,telefone1,telefone2,endereco,cep,cidade,estado,forma_pagamento,dados_customizados,updated_at';

export async function acessoPericia(request: NextRequest) {
  const acesso = await autenticarWorkspace(request, request.nextUrl.searchParams.get('workspace') || '');
  if (!temPericia(acesso.workspaceId)) throw erro('Pré-Venda não está disponível neste workspace.', 403);
  exigirPermissao(acesso, 'crm_acessar', 'vendas_proprio', 'proposta_criar', 'revisional_acessar');
  return acesso;
}

async function usuarios(workspace: string): Promise<UsuarioPericia[]> {
  const [{ data, error }, { data: dono, error: erroDono }] = await Promise.all([
    supabaseServer.from('usuarios_workspace').select('email,nome').eq('workspace_id', workspace),
    supabaseServer.from('workspaces').select('owner_email').eq('username', workspace).single(),
  ]);
  if (error || erroDono) throw erro('Não foi possível verificar os responsáveis.', 502);
  const lista = (data || []) as UsuarioPericia[];
  if (dono?.owner_email && !lista.some(u => u.email?.toLowerCase() === dono.owner_email.toLowerCase())) lista.push({ email: dono.owner_email, nome: '' });
  return lista;
}

type Contexto = { revisional: RevisionalPericia; cliente: ClientePericia; vendedor: string; contrato?: ContratoPericia; dadosContrato?: Record<string, ValorCelula>; consultaContratoPendente?: boolean };
function visivel(acesso: AcessoWolf, c: ClientePericia, r: RevisionalPericia, roster: UsuarioPericia[]) {
  // Dono, administrador e supervisor veem todas; o vendedor só as fichas dos clientes dele.
  const gestor = acesso.isDono || acesso.isSuperAdmin || acesso.isAdministrador || acesso.perfil === 'Administrador' || acesso.perfil === 'Supervisor';
  return podeLerFicha(acesso.email, gestor, c, r, roster);
}

/** Completa bairro/cidade/UF pelo CEP quando o cadastro ainda não tem essa consulta. */
async function comCep(c: ClientePericia): Promise<ClientePericia> {
  const dc = objeto(c.dados_customizados), cd = objeto(dc.contrato_dados);
  if (objeto(cd.cep_info).cidade) return c;
  const info = await buscarCep(String(c.cep || cd.cliente_cep || ''));
  return info ? { ...c, dados_customizados: { ...dc, contrato_dados: { ...cd, cep_info: info } } } : c;
}
export async function buscarFicha(acesso: AcessoWolf, id: string): Promise<Contexto> {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) throw erro('Ficha não encontrada.', 404);
  const { data: row, error } = await supabaseServer.from('revisional_propostas').select(COLUNAS_REV).eq('workspace_id', acesso.workspaceId).eq('id', id).eq('status', 'aceita').maybeSingle();
  if (error) throw erro('Não foi possível consultar a ficha.', 502);
  const r = row as RevisionalPericia | null;
  if (!r || !idCrm(r)) throw erro('Ficha não encontrada.', 404);
  const [{ data: cliente, error: erroCrm }, roster] = await Promise.all([
    supabaseServer.from('proposta').select(COLUNAS_CRM).eq('workspace_id', acesso.workspaceId).eq('id', idCrm(r)!).maybeSingle(),
    usuarios(acesso.workspaceId),
  ]);
  if (erroCrm) throw erro('Não foi possível consultar o cadastro.', 502);
  const c = cliente as ClientePericia | null;
  if (!c || !visivel(acesso, c, r, roster)) throw erro('Ficha não encontrada.', 404);
  const { data: contratos, error: erroContrato } = await supabaseServer.from('assinatura_wolf_sessoes').select(COLUNAS_CONTRATO).eq('workspace_id', acesso.workspaceId).eq('proposta_id', c.id).order('created_at', { ascending: false }).limit(1);
  if (erroContrato) throw erro('Não foi possível consultar a situação do contrato.', 502);
  const contrato = contratos?.[0] as ContratoPericia | undefined;
  return { revisional: r, cliente: await comCep(c), vendedor: vendedorDaFicha(c, r, roster)?.nome || c.vendedor || r.consultor_nome, contrato };
}

export function resumo(ctx: Contexto): FichaPericia {
  return { id: ctx.revisional.id, clienteId: ctx.cliente.id, cliente: ctx.cliente.nome, numero: ctx.revisional.numero,
    vendedor: ctx.vendedor, aceitaEm: ctx.revisional.respondida_em,
    contrato: situacaoContrato(ctx.contrato, objeto(ctx.revisional.dados).contrato_gerado),
    camposPendentes: montarCelulas(ctx.cliente, ctx.revisional, ctx.vendedor, ctx.dadosContrato).pendentes };
}

export async function complementarFicha(acesso: AcessoWolf, id: string, entrada: unknown) {
  const ctx = await buscarFicha(acesso, id);
  const campos = Object.entries(objeto(entrada));
  if (!campos.length || campos.length > 50) throw erro('Preencha pelo menos um campo faltante.', 400);
  const pendentes = new Map(resumo(ctx).camposPendentes.map(c => [c.id, c.label]));
  const extra = objeto(ctx.cliente.dados_customizados);
  const manual = { ...objeto(extra.pre_venda) };
  for (const [campo, valor] of campos) {
    if (!pendentes.has(campo)) throw erro('A ficha mudou. Atualize a lista e abra o formulário novamente.', 409);
    if (valorManual(campo, valor) === null) throw erro(`Confira o campo: ${pendentes.get(campo)}.`, 400);
    manual[campo] = valor;
  }
  const dados_customizados = { ...extra, pre_venda: manual };
  let query = supabaseServer.from('proposta').update({ dados_customizados, updated_at: new Date().toISOString() })
    .eq('workspace_id', acesso.workspaceId).eq('id', ctx.cliente.id);
  query = ctx.cliente.vendedor == null ? query.is('vendedor', null) : query.eq('vendedor', ctx.cliente.vendedor);
  query = ctx.cliente.updated_at == null ? query.is('updated_at', null) : query.eq('updated_at', ctx.cliente.updated_at);
  query = ctx.cliente.dados_customizados == null ? query.is('dados_customizados', null) : query.eq('dados_customizados', JSON.stringify(ctx.cliente.dados_customizados));
  const { data, error } = await query.select('id').maybeSingle();
  if (error) throw erro('Não foi possível salvar a ficha.', 502);
  if (!data) throw erro('A ficha mudou. Atualize a lista e abra o formulário novamente.', 409);
  return resumo({ ...ctx, cliente: { ...ctx.cliente, dados_customizados } });
}

export async function listarFichas(acesso: AcessoWolf): Promise<FichaPericia[]> {
  const roster = await usuarios(acesso.workspaceId);
  const revisoes: RevisionalPericia[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabaseServer.from('revisional_propostas').select(COLUNAS_REV).eq('workspace_id', acesso.workspaceId).eq('status', 'aceita').order('respondida_em', { ascending: false }).order('id').range(offset, offset + 499);
    if (error) throw erro('Não foi possível consultar as propostas aceitas.', 502);
    revisoes.push(...(data || []) as RevisionalPericia[]);
    if (!data || data.length < 500) break;
  }
  const ids = [...new Set(revisoes.map(idCrm).filter((id): id is number => id !== null))];
  const clientes = new Map<number, ClientePericia>();
  for (let offset = 0; offset < ids.length; offset += 200) {
    const { data, error } = await supabaseServer.from('proposta').select(COLUNAS_CRM).eq('workspace_id', acesso.workspaceId).in('id', ids.slice(offset, offset + 200));
    if (error) throw erro('Não foi possível consultar os clientes.', 502);
    for (const c of (data || []) as ClientePericia[]) clientes.set(c.id, c);
  }
  const vistos = new Set<number>(); const contexts: Contexto[] = [];
  for (const r of revisoes) {
    const c = clientes.get(idCrm(r)!);
    if (!c || vistos.has(c.id)) continue;
    vistos.add(c.id); // latest accepted proposal per CRM client, even if assignment is ambiguous
    if (!visivel(acesso, c, r, roster)) continue;
    contexts.push({ revisional: r, cliente: c, vendedor: vendedorDaFicha(c, r, roster)?.nome || c.vendedor || r.consultor_nome });
  }
  for (let offset = 0; offset < contexts.length; offset += 100) {
    const grupo = contexts.slice(offset, offset + 100);
    const ultimos = new Map<number, ContratoPericia>();
    for (let pagina = 0; ; pagina += 500) {
      const { data, error } = await supabaseServer.from('assinatura_wolf_sessoes').select(COLUNAS_CONTRATO).eq('workspace_id', acesso.workspaceId).in('proposta_id', grupo.map(c => c.cliente.id)).order('created_at', { ascending: false }).order('id').range(pagina, pagina + 499);
      if (error) throw erro('Não foi possível consultar os contratos.', 502);
      for (const contrato of (data || []) as ContratoPericia[]) if (!ultimos.has(Number(contrato.proposta_id))) ultimos.set(Number(contrato.proposta_id), contrato);
      if (!data || data.length < 500) break;
    }
    for (const ctx of grupo) ctx.contrato = ultimos.get(ctx.cliente.id);
  }
  return contexts.map(resumo);
}
