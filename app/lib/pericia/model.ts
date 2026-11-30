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
  const modalidade = normal(d.modalidade_emprestimo || d.modalidade);
  // Dados gravados quando o contrato foi gerado (texto do contrato + popup do vendedor) e o CEP consultado.
  const cd = objeto(extra.contrato_dados), cep = objeto(cd.cep_info);
  const endereco = separarEndereco(texto(c.endereco) || texto(cd.cliente_endereco), cep);
  const pagamento = formaPagamento(texto(get('forma_pagamento')) || texto(cd.forma_pagamento));
  const honorarios = numero(get('valor_contratacao')) ?? numero(cd.honorarios_valor);
  const cells: Record<string, ValorCelula> = {
    B2: consultor, G2: dataExcel(aceitaEm), B5: texto(c.nome) || texto(r.cliente_nome),
    B6: texto(c.cpf) || texto(r.cliente_documento) || texto(cd.cliente_cpf), F6: texto(c.rg) || texto(cd.cliente_rg),
    B7: texto(c.email) || texto(cd.cliente_email), F7: texto(get('profissao')) || texto(cd.cliente_profissao),
    B8: dataExcel(c.data_nascimento), F8: texto(c.telefone1) || texto(cd.cliente_telefone) || texto(r.cliente_telefone),
    B9: estadoCivil(texto(get('estado_civil')) || texto(cd.cliente_estado_civil)), F9: texto(c.telefone2),
    B12: texto(contratante.nome), B13: texto(contratante.documento), F13: texto(contratante.rg),
    B14: texto(contratante.email), F14: texto(contratante.profissao), B15: dataExcel(contratante.data_nascimento),
    F15: texto(contratante.telefone1), B16: texto(contratante.estado_civil), F16: texto(contratante.telefone2),
    B19: texto(get('logradouro')) || endereco.rua, B20: texto(get('numero')) || endereco.numero, E20: texto(get('complemento')) || endereco.complemento,
    B21: texto(get('bairro')) || texto(cep.bairro), F21: texto(c.cep) || texto(cd.cliente_cep),
    B22: texto(c.cidade) || texto(cep.cidade), F22: texto(c.estado) || texto(cep.uf) || ufDoEndereco(texto(c.endereco) || texto(cd.cliente_endereco)), B25: 'X', E25: '', G25: texto(get('prazo_servico')),
    B26: proposta, B30: numero(d.valor_financiado), F30: texto(d.banco) || texto(cd.banco), B31: numero(d.prazo), B32: atual,
    B33: numero(d.pagas), B34: numero(d.atrasadas),
    F33: r.tipo === 'emprestimo' ? (modalidade.startsWith('consignado') ? 'Empréstimo Consignado' : 'Empréstimo Pessoal') : (r.tipo === 'imovel' ? 'Financiamento Imobiliário' : 'Financiamento Veiculo'),
    B37: texto(get('placa')) || texto(cd.veiculo_placa), B38: texto(get('cor')) || texto(cd.veiculo_cor),
    B39: texto(d.modelo) || texto(cd.veiculo_modelo), B40: texto(d.ano) || texto(cd.veiculo_ano),
    G37: '', G38: '', G39: '', G40: '',
    A43: pagamento.forma, C43: pagamento.forma ? honorarios : null, E43: numero(get('quantidade_pagamentos')) ?? pagamento.vezes,
    G43: dataExcel(get('vencimento_pagamento')) ?? dataExcel(aceitaEm), A44: pagamento.forma2, C44: null, E44: pagamento.forma2 ? pagamento.vezes2 : null, G44: null,
    A45: '', C45: null, E45: null, G45: null, B46: honorarios,
  };
  for (const [id, value] of Object.entries(contrato)) {
    if (id in cells && (cells[id] === '' || cells[id] === null)) cells[id] = value;
  }
  const manual = objeto(extra.pre_venda);
  const pendentes: CampoPendente[] = [];
  for (const [id, label] of Object.entries(campos)) {
    // O que o vendedor completou na Pré-Venda vale sobre o automático.
    const value = valorManual(id, manual[id]);
    if (value !== null) { cells[id] = value; continue; }
    if (cells[id] !== '' && cells[id] !== null) continue;
    if (!ESSENCIAIS.has(id)) continue;
    if (r.tipo !== 'veiculo' && ['B37','B38','B39','B40'].includes(id)) continue;
    pendentes.push({ id, label, tipo: tipoCampo(id) });
  }
  // Contratante = o próprio financiado (salvo se houver outro contratante gravado).
  if (!texto(contratante.nome)) {
    const copia: [string, string][] = [['B12','B5'],['B13','B6'],['F13','F6'],['B14','B7'],['F14','F7'],['B15','B8'],['F15','F8'],['B16','B9'],['F16','F9']];
    for (const [destino, origem] of copia) cells[destino] = cells[origem];
  }
  return { cells, pendentes };
}

/** Campos que contam como "faltando" (os opcionais da planilha não entram). */
const ESSENCIAIS = new Set(['B6','F6','B7','F7','B8','F8','B9','B19','B20','B21','F21','B22','F22','B26','B30','F30','B31','B32','B33','B34','B37','B38','B39','B40','A43','C43','B46']);

const ESTADOS: [RegExp, string][] = [[/casad/i, 'Casado(a)'], [/solteir/i, 'Solteiro(a)'], [/divorciad/i, 'Divorciado(a)'], [/vi[úu]v/i, 'Viúvo(a)'], [/uni[ãa]o est/i, 'União estável'], [/separad/i, 'Separado(a)']];
function estadoCivil(v: string) { return v ? (ESTADOS.find(([re]) => re.test(v))?.[1] || v) : ''; }

/** Formas da planilha (lista da coluna I): Boleto, Crédito Digitado, Crédito Link, Dinheiro, Pix / Transf ou Deposito. */
function rotuloForma(s: string) {
  if (/cart[ãa]o|cr[ée]dito/i.test(s)) return /link/i.test(s) ? 'Crédito Link' : 'Crédito Digitado';
  if (/boleto/i.test(s)) return 'Boleto';
  if (/dinheiro|esp[ée]cie/i.test(s)) return 'Dinheiro';
  if (/pix|transf|dep[óo]sito/i.test(s)) return 'Pix / Transf ou Deposito';
  return '';
}
function formaPagamento(s: string) {
  const out = { forma: '', vezes: null as number | null, forma2: '', vezes2: null as number | null };
  if (!s) return out;
  // "Entrada via Pix e o restante no Cartão em 2 x" → duas formas
  const partes = s.split(/\s+e\s+(?:o\s+)?restante\s+/i);
  const vezes = (p: string) => { const m = p.match(/(\d{1,2})\s*(?:x\b|vezes|parcelas?)/i); return m ? Number(m[1]) : (/vista/i.test(p) ? 1 : null); };
  out.forma = rotuloForma(partes[0]) || s.slice(0, 60);
  out.vezes = partes.length > 1 ? 1 : vezes(partes[0]);
  if (partes[1]) { out.forma2 = rotuloForma(partes[1]); out.vezes2 = vezes(partes[1]); }
  return out;
}

const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
function ufDoEndereco(s: string) { const m = s.match(/[\s,/-]([A-Z]{2})\s*$/); return m && UFS.has(m[1]) ? m[1] : ''; }

/** Separa "RUA X, 123 - BAIRRO CIDADE - UF" em rua, número e complemento (bairro/cidade/UF vêm do CEP). */
function separarEndereco(bruto: string, cep: Registro) {
  const out = { rua: '', numero: '', complemento: '' };
  if (!bruto) { out.rua = texto(cep.logradouro); return out; }
  const m = bruto.match(/^(.*?)[,\s]+(?:n[º°o.]?\s*)?(\d{1,6}[A-Za-z]?|S\/?N)\b\s*(.*)$/i);
  if (m && m[1].trim().length >= 3) {
    out.rua = texto(cep.logradouro) || m[1].replace(/[,\s-]+$/, '').trim();
    out.numero = m[2].toUpperCase();
    const resto = m[3].replace(/^[\s,–-]+/, '');
    // Só pares "tipo + número" (AP 12, BL 4, CASA A, QD 3 LT 5) — o resto costuma ser bairro/cidade.
    const comp = resto.match(/^((?:(?:AP(?:TO)?|APARTAMENTO|BL(?:OCO)?|CASA|CS|LOTE|LT|QD|QUADRA|SALA|FUNDOS)\.?\s*(?:\d{1,5}[A-Z]?|[A-Z]\b)?\s*){1,4})/i);
    if (comp) out.complemento = comp[1].trim();
  } else out.rua = texto(cep.logradouro) || bruto;
  return out;
}
