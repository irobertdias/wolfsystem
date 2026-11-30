export const WORKSPACES_PERICIA = ['aproveconsultoria', 'clickconsultoria'] as const;
export const temPericia = (workspace: string) => WORKSPACES_PERICIA.some(w => w === workspace);
export type Registro = Record<string, unknown>;
export type UsuarioPericia = { email: string; nome: string };
export type RevisionalPericia = {
  id: string; workspace_id: string; status: string; numero: string; tipo: string;
  cliente_nome: string; cliente_documento?: string; cliente_telefone?: string; consultor_nome: string; consultor_email: string;
  respondida_em: string | null; dados: Registro; resultado: Registro;
};
export type ClientePericia = Registro & { id: number; workspace_id: string; vendedor: string; nome: string; dados_customizados?: Registro };
export type ContratoPericia = { id: string; proposta_id: number; status: string; created_at: string; concluida_em: string | null; nome_signatario?: string; email_signatario?: string; numero?: string };
export type FichaPericia = {
  id: string; clienteId: number; cliente: string; numero: string; vendedor: string;
  aceitaEm: string | null; contrato: string; camposPendentes: CampoPendente[];
  consultaContratoPendente?: boolean;
};
export type CampoPendente = { id: string; label: string; tipo: 'text' | 'date' | 'number' | 'email' };
const campos: Record<string, string> = {
  B6:'CPF/CNPJ do financiado', F6:'RG do financiado', B7:'E-mail do financiado', F7:'Profissão do financiado',
  B8:'Nascimento do financiado', F8:'Telefone principal', F9:'Telefone secundário', B9:'Estado civil do financiado',
  B12:'Nome do contratante', B13:'CPF/CNPJ do contratante', F13:'RG do contratante', B14:'E-mail do contratante',
  F14:'Profissão do contratante', B15:'Nascimento do contratante', F15:'Telefone do contratante',
  B16:'Estado civil do contratante', F16:'Segundo telefone do contratante',
  B19:'Endereço', B20:'Número', E20:'Complemento', B21:'Bairro', F21:'CEP', B22:'Cidade', F22:'Estado',
  G25:'Prazo do serviço', B26:'Descrição da proposta', B30:'Valor financiado', F30:'Banco ou financeira',
  B31:'Quantidade de parcelas', B32:'Valor da parcela', B33:'Parcelas pagas', B34:'Parcelas em atraso',
  B37:'Placa do veículo', B38:'Cor do veículo', B39:'Modelo do veículo', B40:'Ano do veículo',
  A43:'Forma de pagamento', C43:'Valor do pagamento', E43:'Quantidade de pagamentos', G43:'Vencimento',
  A44:'Segunda forma de pagamento', C44:'Valor da segunda forma', E44:'Quantidade da segunda forma', G44:'Vencimento da segunda forma',
  A45:'Terceira forma de pagamento', C45:'Valor da terceira forma', E45:'Quantidade da terceira forma', G45:'Vencimento da terceira forma',
  B46:'Valor total da contratação',
};
function tipoCampo(id: string): CampoPendente['tipo'] {
  if (['B8','B15','G43','G44','G45'].includes(id)) return 'date';
  if (['B7','B14'].includes(id)) return 'email';
  if (['B30','B31','B32','B33','B34','C43','E43','C44','E44','C45','E45','B46'].includes(id)) return 'number';
  return 'text';
}
export function valorManual(id: string, input: unknown): ValorCelula {
  if (typeof input !== 'string' || !input.trim() || input.length > (id === 'B26' ? 1000 : 200)) return null;
  const value = input.trim();
  switch (tipoCampo(id)) {
    case 'date': return dataExcel(value);
    case 'number': {
      const n = /^\d+(?:[.,]\d{1,2})?$/.test(value) ? numero(value) : null;
      return n !== null && (!['B31','B33','B34','E43','E44','E45'].includes(id) || Number.isInteger(n)) ? n : null;
    }
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
    default: return value;
  }
}
export function objeto(value: unknown): Registro {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Registro : {};
}
export const texto = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
const normal = (v: unknown) => texto(v).normalize('NFKC').toLocaleLowerCase('pt-BR');
export function idCrm(p: RevisionalPericia): number | null {
  const id = Number(objeto(p.dados).crm_proposta_id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
/** Current CRM assignment wins. Ambiguous/unknown names never grant seller access. */
export function vendedorDaFicha(c: ClientePericia, r: RevisionalPericia, usuarios: UsuarioPericia[]): UsuarioPericia | null {
  const valor = normal(c.vendedor);
  if (!valor) return null;
  const encontrados = usuarios.filter(u => normal(u.email) === valor || normal(u.nome) === valor);
  const emails = [...new Set(encontrados.map(u => normal(u.email)))];
  if (emails.length === 1) return encontrados.find(u => normal(u.email) === emails[0])!;
  if (emails.length > 1) return null;
  // A historic name is accepted only when both the recorded name and an active account match.
  if (valor === normal(r.consultor_nome)) {
    return usuarios.find(u => normal(u.email) === normal(r.consultor_email)) || null;
  }
  return null;
}
export function podeLerFicha(email: string, dono: boolean, c: ClientePericia, r: RevisionalPericia, usuarios: UsuarioPericia[]): boolean {
  if (r.status !== 'aceita' || r.workspace_id !== c.workspace_id || idCrm(r) !== c.id) return false;
  return dono || normal(vendedorDaFicha(c, r, usuarios)?.email) === normal(email) && !!normal(email);
}
export function situacaoContrato(contrato?: ContratoPericia, gerado?: unknown) {
  if (!contrato) return gerado === true ? 'Gerado · assinatura não registrada' : 'Sem contrato no sistema';
  const labels: Record<string, string> = { concluida: 'Assinado', pendente: 'Aguardando assinatura', expirada: 'Expirado', revogada: 'Revogado', excluida: 'Excluído', em_assinatura: 'Em assinatura' };
  return labels[contrato.status] || 'Em andamento';
}
export type ValorCelula = string | number | null;
export function numero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const raw = texto(v).replace(/R\$\s*/g, '').replace(/\s/g, '');
  const n = typeof v === 'number' ? v : Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
  return Number.isFinite(n) ? n : null;
}
export function dataExcel(v: unknown): number | null {
  const value = texto(v); if (!value) return null;
  let iso = value.slice(0, 10);
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(iso)) iso = iso.split('/').reverse().join('-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== iso) return null;
  return ms / 86400000 + 25569;
}
export function montarCelulas(c: ClientePericia, r: RevisionalPericia, consultor: string, contrato: Record<string, ValorCelula> = {}) {
  const extra = objeto(c.dados_customizados), rev = objeto(extra.revisional), ficha = objeto(extra.pericia);
  const d = objeto(r.dados), resultado = objeto(r.resultado), contratante = objeto(ficha.contratante);
  const get = (key: string) => ficha[key] ?? extra[key] ?? rev[key] ?? c[key];
  const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const atual = numero(d.parcela_atual), corrigida = numero(resultado.parcela_corrigida);
  const proposta = atual !== null && corrigida !== null ? `Redução de ${money(atual)} para ${money(corrigida)}` : '';
  const aceitaEm = r.respondida_em && Number.isFinite(Date.parse(r.respondida_em))
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(r.respondida_em)) : null;
  const modalidade = texto(d.modalidade_emprestimo);
  const cells: Record<string, ValorCelula> = {
    B2: consultor, G2: dataExcel(aceitaEm), B5: texto(c.nome) || texto(r.cliente_nome), B6: texto(c.cpf) || texto(r.cliente_documento), F6: texto(c.rg),
    B7: texto(c.email), F7: texto(get('profissao')), B8: dataExcel(c.data_nascimento), F8: texto(c.telefone1) || texto(r.cliente_telefone),
    B9: texto(get('estado_civil')), F9: texto(c.telefone2),
    B12: texto(contratante.nome), B13: texto(contratante.documento), F13: texto(contratante.rg),
    B14: texto(contratante.email), F14: texto(contratante.profissao), B15: dataExcel(contratante.data_nascimento),
    F15: texto(contratante.telefone1), B16: texto(contratante.estado_civil), F16: texto(contratante.telefone2),
    B19: texto(c.endereco), B20: texto(get('numero')), E20: texto(get('complemento')), B21: texto(get('bairro')),
    F21: texto(c.cep), B22: texto(c.cidade), F22: texto(c.estado), B25: 'X', E25: '', G25: texto(get('prazo_servico')),
    B26: proposta, B30: numero(d.valor_financiado), F30: texto(d.banco), B31: numero(d.prazo), B32: atual,
    B33: numero(d.pagas), B34: numero(d.atrasadas),
    F33: r.tipo === 'emprestimo' ? (modalidade.startsWith('consignado') ? 'Consignado' : 'Empréstimo pessoal') : (r.tipo === 'imovel' ? 'Financiamento Imobiliário' : 'Financiamento Veículo'),
    B37: texto(get('placa')), B38: texto(get('cor')), B39: texto(d.modelo), B40: texto(d.ano),
    G37: '', G38: '', G39: '', G40: '',
    A43: texto(get('forma_pagamento')), C43: numero(get('valor_contratacao')), E43: numero(get('quantidade_pagamentos')),
    G43: dataExcel(get('vencimento_pagamento')), A44: '', C44: null, E44: null, G44: null,
    A45: '', C45: null, E45: null, G45: null, B46: numero(get('valor_contratacao')),
  };
  for (const [id, value] of Object.entries(contrato)) {
    if (id in cells && (cells[id] === '' || cells[id] === null)) cells[id] = value;
  }
  const manual = objeto(extra.pre_venda);
  const pendentes: CampoPendente[] = [];
  for (const [id, label] of Object.entries(campos)) {
    if (r.tipo !== 'veiculo' && ['B37','B38','B39','B40'].includes(id)) continue;
    if (cells[id] !== '' && cells[id] !== null) continue;
    const value = valorManual(id, manual[id]);
    if (value !== null) cells[id] = value;
    else pendentes.push({ id, label, tipo: tipoCampo(id) });
  }
  return { cells, pendentes };
}
