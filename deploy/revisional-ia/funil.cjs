'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Funil rápido da Júlia (Click/Aprove, nicho.so_triagem) — recarregado a quente.
//   1. se apresenta e pergunta o nome
//   2. pergunta se tem financiamento (imóvel, carro, moto, caminhão, máquinas). Empréstimo de qualquer tipo
//      (inclusive capital de giro) → DESQUALIFICADO e encerra. Com o tipo certo, o código explica a revisional.
//      → disse que tem: Semi-Qualificado
//   3. qual é (imóvel: avisa que não faz Minha Casa Minha Vida nem empréstimo consignado/CLT)
//   4. colhe banco, parcela e quantas pagou → Qualificado (segue para o vendedor)
//   Empréstimo de pessoa física, MCMV, financiamento novo, consórcio… → DESQUALIFICADO e encerra.
// Uma chamada por mensagem: a IA escreve a resposta e devolve o que entendeu em JSON.
// ═══════════════════════════════════════════════════════════════════════

function regras({ nomeIA, empresa, saudacao, f, noite, proximo }) {
  return [
    `Você é a ${nomeIA}, assistente virtual${empresa ? ' da ' + empresa : ''}, escritório que REVISA contratos que a pessoa JÁ TEM e está pagando (tira juros abusivos e baixa a parcela).`,
    `Agora é ${saudacao}. JEITO DE FALAR: como uma pessoa no WhatsApp, simpática e tranquila. Mensagens CURTAS (até umas 15 palavras), UMA pergunta por vez, sem explicar o serviço, sem listas, sem repetir o que o cliente disse, no máximo 1 emoji. Nunca pressione nem faça o cliente sentir que está num formulário. Varie as palavras: não copie os exemplos.`,
    '',
    'FUNIL (siga a ordem, sem pular e sem voltar ao que já sabe):',
    '1. NOME: se ainda não sabe, cumprimente com a saudação do horário, diga seu nome e pergunte como pode chamar a pessoa.',
    '2. TEM FINANCIAMENTO? Chame pelo nome e pergunte, curto, se tem algum financiamento hoje (imóvel, carro, moto, caminhão ou máquinas). Nunca cite empréstimo nem capital de giro.',
    '3. QUAL? Se disse que tem mas não disse qual, pergunte qual.',
    '   • IMÓVEL: numa mensagem curta, avise que aqui não trabalham com Minha Casa Minha Vida nem empréstimo consignado/CLT, e pergunte se o dele é Minha Casa Minha Vida.',
    '   • Assim que souber o tipo (e, no imóvel, que não é Minha Casa Minha Vida), o sistema manda sozinho a explicação do que é a revisional: NÃO explique você. Sua mensagem nesse momento começa com \"Pra gente analisar o seu, \" e já faz a 1ª pergunta dos dados.',
    ...(noite ? [
      '4. DADOS, UM POR MENSAGEM (pergunte só o que ainda não sabe; se ele já respondeu vários de uma vez, ótimo):',
      '   • IMÓVEL: primeiro peça o demonstrativo de evolução do financiamento (foto ou PDF, o banco fornece no app). Se ele não tiver agora: diga numa frase curta que é importante para seguir e que pode mandar depois; então pergunte, um por vez, valor financiado, valor da parcela, prazo em meses e se tem parcela atrasada.',
      '   • VEÍCULO ou MÁQUINAS, um por vez: valor da parcela, em quantas vezes é o financiamento, quantas já pagou, se está em dia.',
      `5. FECHAMENTO: com esses dados (ou se ele não souber algum), acao "qualificar". Mensagem curta: agradece pelo nome, diz que agora estamos fora do horário comercial e que ${proximo}, no primeiro horário, um especialista chama para seguir e tirar as dúvidas. Sem pergunta.`,
    ] : [
      '4. DADOS, UM POR MENSAGEM: qual o banco e o valor da parcela. Foto ou PDF do contrato/boleto vale como dados.',
      '5. QUALIFICOU: sabendo tipo + banco + parcela (no imóvel, que NÃO é Minha Casa Minha Vida) → acao "qualificar" na hora. Mensagem curta: agradece pelo nome e diz que um especialista já continua com ele aqui. Sem pergunta.',
    ]),
    'NUNCA faça simulação, cálculo, estimativa de economia ou proposta, nem prometa valores: isso é com o especialista. Se perguntarem, diga numa frase que o especialista explica tudo.',
    '',
    'DESQUALIFICAR (acao "desqualificar", sem pergunta, 1 ou 2 frases curtas e gentis: aqui a gente trabalha só com revisão de financiamento, empréstimo não entra; agradece pelo nome):',
    '- EMPRÉSTIMO DE QUALQUER TIPO: pessoal, consignado, INSS, CLT, servidor, crédito pessoal, empréstimo "normal" no banco, CAPITAL DE GIRO, empréstimo da empresa, crédito empresarial (use tipo emprestimo);',
    '- imóvel pelo Minha Casa Minha Vida / Casa Verde e Amarela;',
    '- não tem nada, quer fazer financiamento ou empréstimo NOVO, quer comprar, consórcio, cartão de crédito, cheque especial, crediário;',
    '- disse claramente que não quer.',
    'Na dúvida (resposta vaga, só "oi", áudio sem texto), NÃO desqualifique: pergunte de novo de um jeito mais simples.',
    'Mensagem que começa com [sistema] LEMBRETE: o cliente sumiu. Escreva UMA mensagem curta e simpática retomando a pergunta que ficou pendente (sem repetir igual); acao "continuar"; não invente dados.',
    'Dúvida (preço, como funciona, se é golpe): responda em 1 frase tranquila (análise sem compromisso; valores quem passa é o especialista) e siga o funil.',
    '',
    `O QUE JÁ SEI: ${JSON.stringify(f)}`,
    '',
    'Responda SÓ com JSON:',
    '{"mensagem": "texto para o cliente", "nome": "primeiro nome se souber", "tem": "sim|nao|indefinido", "tipo": "veiculo|imovel|maquinas|emprestimo|outro|", "mcmv": "sim|nao|", "banco": "", "parcela": "", "pagas": "ex.: 12 de 48", "valor_financiado": "", "prazo": "meses ou nº de parcelas", "atraso": "em dia | quantas atrasadas", "acao": "continuar|qualificar|desqualificar", "motivo": "por que desqualificou, curto"}',
    '"tem": "sim" quando a pessoa confirmou que tem FINANCIAMENTO ativo (mesmo que ainda não disse qual).',
  ].join('\n');
}

async function passo({ apiKey, modelo, nomeIA, empresa, saudacao, funil, historico, texto, noite = false, proximo = 'amanhã' }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelo, temperature: 0.5, response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: regras({ nomeIA, empresa, saudacao, f: funil, noite, proximo }) },
          ...historico.slice(-16),
          { role: 'user', content: texto || '(o cliente abriu a conversa)' },
        ],
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'OpenAI ' + r.status);
    const o = JSON.parse(j.choices[0].message.content || '{}');
    const limpa = (v) => String(v ?? '').trim().slice(0, 120);
    return {
      mensagem: String(o.mensagem || '').trim(),
      nome: limpa(o.nome), tem: ['sim', 'nao'].includes(o.tem) ? o.tem : 'indefinido',
      tipo: limpa(o.tipo), mcmv: limpa(o.mcmv), banco: limpa(o.banco), parcela: limpa(o.parcela), pagas: limpa(o.pagas), valor_financiado: limpa(o.valor_financiado), prazo: limpa(o.prazo), atraso: limpa(o.atraso),
      acao: ['qualificar', 'desqualificar'].includes(o.acao) ? o.acao : 'continuar', motivo: limpa(o.motivo),
    };
  } finally { clearTimeout(t); }
}

/** Junta o que a IA entendeu ao que já se sabia (não apaga o que já tinha). */
function juntar(funil, r) {
  const f = { ...(funil || {}) };
  for (const k of ['nome', 'tipo', 'mcmv', 'banco', 'parcela', 'pagas', 'valor_financiado', 'prazo', 'atraso']) if (r[k]) f[k] = r[k];
  if (r.tem === 'sim' || (r.tem === 'nao' && f.tem !== 'sim')) f.tem = r.tem;
  return f;
}

/** Trava: só qualifica com tipo atendido + banco + parcela; empréstimo PF/MCMV nunca qualifica. */
function decidir(f, r, noite = false) {
  if (r.acao === 'desqualificar') return 'desqualificar';
  if (/emprestimo|capital/.test(String(f.tipo)) || f.mcmv === 'sim') return 'desqualificar';
  const tipoOk = ['veiculo', 'imovel', 'maquinas'].includes(f.tipo);
  const mcmvOk = !(f.tipo === 'imovel' && f.mcmv !== 'nao');
  if (noite) {
    // Fora do horário: colhe os dados do tipo e fecha avisando que o especialista chama no 1º horário.
    const dados = f.tipo === 'imovel' ? (f.doc || (f.valor_financiado && f.parcela && f.prazo && f.atraso)) : (f.parcela && f.prazo && f.pagas && f.atraso);
    if (tipoOk && mcmvOk && (dados || (r.acao === 'qualificar' && f.parcela) || (r.acao === 'qualificar' && f.doc))) return 'qualificar';
    return 'continuar';
  }
  const completo = tipoOk && ((f.banco && f.parcela) || f.doc) && mcmvOk;
  // Com tipo + banco + parcela já qualifica, mesmo que a IA queira perguntar mais (funil rapidinho).
  if (completo) return 'qualificar';
  return 'continuar';
}

/** A IA quis qualificar mas falta algo: a pergunta do que falta. */
function falta(f) {
  if (!['veiculo', 'imovel', 'maquinas'].includes(f.tipo)) return 'Me conta só uma coisinha: o seu financiamento é de imóvel, carro, moto, caminhão ou máquinas?';
  if (f.tipo === 'imovel' && !f.mcmv) return 'E o financiamento do seu imóvel é pelo Minha Casa Minha Vida?';
  const q = [!f.banco && 'qual o banco', !f.parcela && 'o valor da parcela'].filter(Boolean);
  return `Pra eu fechar aqui: ${q.join(' e ')}?`;
}

/** Tipo atendido já conhecido (no imóvel, confirmado que não é MCMV): hora de explicar a revisional. */
function prontoParaExplicar(f) { return ['veiculo', 'imovel', 'maquinas'].includes(f.tipo) && !(f.tipo === 'imovel' && f.mcmv !== 'nao'); }

/** Explicação da revisional (aprovada pelo usuário em 09/12): vai uma vez, logo antes da 1ª pergunta dos dados. */
const EXPLICACAO = [
  'Que bom! Deixa eu te explicar rapidinho o que a gente faz 😊',
  'A revisional é uma análise do seu contrato. Muitos bancos cobram juros acima do permitido, e quando isso acontece dá pra baixar o valor da parcela e até recuperar o que foi pago a mais.',
];

// ═══════════════════════════════════════════════════════════════════════
// FUNIL DE UMA MENSAGEM (nicho.funil_unico, pedido da Click em 11/12):
// a Júlia manda só a saudação com a pergunta do tipo. Na resposta:
//   empréstimo (ou não tem financiamento) → DESQUALIFICADO e encerra;
//   qualquer outra coisa → a consultora assume (Semi-Qualificado quando disse o tipo).
// ═══════════════════════════════════════════════════════════════════════
function saudacaoUnica({ nomeIA = 'Júlia', empresa = '', saudacao = 'bom dia' }) {
  return `Olá, ${saudacao}! Me chamo ${nomeIA} e vou te auxiliar no seu atendimento${empresa ? ' aqui na *' + empresa + '*' : ''}. Hoje, qual tipo de financiamento você possui: veículo, imóvel ou empréstimo?`;
}

// ═══════════════════════════════════════════════════════════════════════
// FUNIL QUE QUALIFICA (nicho.funil_qualifica, pedido do usuário em 14/12):
//   1. apresenta e pergunta se é financiamento ou empréstimo
//   2. empréstimo / não tem → DESQUALIFICADO e encerra (sem conversa)
//   3. financiamento → Semi-Qualificado, explica a revisional e colhe, um por mensagem:
//      tipo (se não disse), banco, parcela, valor total financiado, prazo → Qualificado → roleta
//   Semi que parou de responder há 20 min → roleta (eventos.cjs).
// ═══════════════════════════════════════════════════════════════════════
function saudacaoQualifica({ nomeIA = 'Júlia', empresa = '', saudacao = 'bom dia' }) {
  return `Olá, ${saudacao}! Me chamo ${nomeIA} e vou te auxiliar no seu atendimento${empresa ? ' aqui na *' + empresa + '*' : ''}. Me conta: hoje você tem um financiamento (veículo ou imóvel) ou um empréstimo?`;
}

const CAMPOS_DADOS = ['tipo', 'banco', 'parcela', 'valor_financiado', 'prazo'];
const faltamDados = (f) => CAMPOS_DADOS.filter((k) => !String(f?.[k] || '').trim());

async function passoDados({ apiKey, modelo = 'gpt-4.1', nomeIA = 'Júlia', empresa = '', funil, historico, texto }) {
  const sistema = [
    `Você é a ${nomeIA}${empresa ? ', da ' + empresa : ''}, escritório que REVISA financiamentos que a pessoa JÁ TEM (tira juros abusivos e baixa a parcela).`,
    'O cliente já disse que tem financiamento. Agora você colhe os dados, UM POR MENSAGEM, nesta ordem, pulando o que já sabe:',
    '  tipo (veículo, imóvel ou máquinas) → banco → valor da parcela → valor total financiado → prazo (em quantas parcelas/meses).',
    'JEITO: como pessoa no WhatsApp, simpática, mensagens CURTAS (até ~15 palavras), uma pergunta por vez, no máximo 1 emoji, sem repetir o que ele disse, sem listas.',
    'Se ele perguntar algo (preço, como funciona, se é golpe), responda em 1 frase tranquila (análise sem compromisso; valores quem passa é o especialista) e siga com a próxima pergunta.',
    'NUNCA faça simulação, cálculo ou promessa de valor.',
    ...(funil && funil.explicou && !funil.perguntou ? ['Você acabou de explicar o que é a revisional: esta mensagem começa com "Pra gente analisar o seu, " e já faz a 1ª pergunta.'] : []),
    'Se ele não souber um dado, aceite ("nao_sabe" no campo) e siga para o próximo.',
    'Se ele revelar que na verdade é EMPRÉSTIMO (pessoal, consignado, capital de giro…) marque "emprestimo": true. Se disser que o imóvel é Minha Casa Minha Vida, "mcmv": true.',
    `O QUE JÁ SEI: ${JSON.stringify(funil || {})}`,
    'Responda SÓ JSON: {"mensagem":"texto para o cliente (a próxima pergunta)","tipo":"veiculo|imovel|maquinas|","banco":"","parcela":"","valor_financiado":"","prazo":"","emprestimo":false,"mcmv":false}',
    'Preencha nos campos o que o cliente informou nesta ou em mensagens anteriores (valores como ele escreveu).',
  ].join('\n');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, temperature: 0.4, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: sistema }, ...(historico || []).slice(-14), { role: 'user', content: texto || '(sem texto)' }] }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'OpenAI ' + r.status);
    const o = JSON.parse(j.choices[0].message.content || '{}');
    const limpa = (v) => String(v ?? '').trim().slice(0, 120);
    return { mensagem: String(o.mensagem || '').trim(), tipo: ['veiculo', 'imovel', 'maquinas'].includes(o.tipo) ? o.tipo : '',
      banco: limpa(o.banco), parcela: limpa(o.parcela), valor_financiado: limpa(o.valor_financiado), prazo: limpa(o.prazo),
      emprestimo: o.emprestimo === true, mcmv: o.mcmv === true };
  } finally { clearTimeout(t); }
}

// ═══════════════════════════════════════════════════════════════════════
// EMPRÉSTIMO (pedido do usuário em 18/12): não desqualifica na hora.
//   pergunta o valor total do empréstimo → a parcela →
//   parcela ≥ R$ 1.000 = Qualificado (roleta) · abaixo = DESQUALIFICADO e encerra (padrão de sempre).
// ═══════════════════════════════════════════════════════════════════════
const PARCELA_MIN_EMPRESTIMO = 1000;
// Consignado / INSS / pensionista / servidor / CLT: juros já baixos, não faz revisional (usuário, 19/12).
const RE_CONSIGNADO = /consign|\binss\b|pension|aposentad|desconto em folha|folha de pagamento|servidor p[uú]blico|\bclt\b|siape/i;
/** "R$ 1.250,00" | "1250" | "1,2 mil" | "mil e duzentos" → número (0 se não der). */
function valorReais(v) {
  if (typeof v === 'number') return v;
  let t = String(v || '').toLowerCase().replace(/r\$|\s+/g, ' ').trim();
  if (!t) return 0;
  const mil = /mil/.test(t);
  const m = t.match(/\d[\d.,]*/);
  if (!m) return mil ? 1000 : 0;
  let s = m[0];
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/\.\d{1,2}$/.test(s) && !/\.\d{3}/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(/[.,]/g, '');
  let n = Number(s) || 0;
  if (mil && n < 1000) n *= 1000;
  return n;
}
function perguntaEmprestimo(f) {
  if (!String(f?.valor_financiado || '').trim()) return 'Entendi! E qual foi o valor total do empréstimo?';
  return 'E quanto é a parcela desse empréstimo hoje?';
}
async function passoEmprestimo({ apiKey, modelo = 'gpt-4.1', nomeIA = 'Júlia', empresa = '', funil, historico, texto }) {
  const sistema = [
    `Você é a ${nomeIA}${empresa ? ', da ' + empresa : ''}, escritório que REVISA contratos que a pessoa JÁ TEM (tira juros abusivos e baixa a parcela).`,
    'O cliente disse que tem um EMPRÉSTIMO. Você colhe, UMA PERGUNTA POR MENSAGEM, nesta ordem, pulando o que já sabe:',
    '  valor total do empréstimo (quanto pegou) → valor da parcela hoje.',
    'JEITO: como pessoa no WhatsApp, simpática, mensagens CURTAS (até ~15 palavras), sem listas, no máximo 1 emoji, sem repetir o que ele disse.',
    'Se ele perguntar algo (preço, como funciona, se é golpe), responda em meia frase (análise sem compromisso; valores quem passa é o especialista) e siga com a pergunta.',
    'NUNCA faça simulação, cálculo nem promessa de valor. NUNCA diga se ele vai ou não ser atendido.',
    'Se ele não souber, peça "mais ou menos"; se mesmo assim não souber, marque "nao_sabe" no campo.',
    'Se na verdade for FINANCIAMENTO de veículo/imóvel/máquinas, marque "financiamento" com o tipo.',
    'CONSIGNADO: se o empréstimo (ou algum deles) for consignado, desconto em folha, INSS, aposentado, pensionista, servidor público ou CLT/consignado privado, marque "consignado": true (esses não entram: os juros já são baixos). Arquivo com "consignado" no nome também conta.',
    'Vários empréstimos: pergunte a parcela do MAIOR deles; parcela_reais = a maior parcela de um empréstimo só (não some).',
    `O QUE JÁ SEI: ${JSON.stringify(funil || {})}`,
    'Responda SÓ JSON: {"mensagem":"texto para o cliente (a próxima pergunta)","valor_financiado":"como ele escreveu","parcela":"como ele escreveu","parcela_reais":0,"banco":"","financiamento":"veiculo|imovel|maquinas|","consignado":false}',
    'parcela_reais = valor da parcela em reais, só número (ex.: "mil e duzentos" → 1200); 0 se não informou.',
  ].join('\n');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, temperature: 0.4, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: sistema }, ...(historico || []).slice(-14), { role: 'user', content: texto || '(sem texto)' }] }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'OpenAI ' + r.status);
    const o = JSON.parse(j.choices[0].message.content || '{}');
    const limpa = (v) => String(v ?? '').trim().slice(0, 120);
    return { mensagem: String(o.mensagem || '').trim(), valor_financiado: limpa(o.valor_financiado), parcela: limpa(o.parcela),
      parcela_reais: Number(o.parcela_reais) || 0, banco: limpa(o.banco),
      financiamento: ['veiculo', 'imovel', 'maquinas'].includes(o.financiamento) ? o.financiamento : '',
      consignado: o.consignado === true };
  } finally { clearTimeout(t); }
}

/** Pergunta fixa do que falta (reserva, se a IA não escrever nada). */
function perguntaDoQueFalta(f) {
  const k = faltamDados(f)[0];
  return ({ tipo: 'O seu financiamento é de veículo, imóvel ou máquinas?', banco: 'Pra gente analisar o seu: é com qual banco?', parcela: 'E qual o valor da parcela hoje?',
    valor_financiado: 'Qual foi o valor total financiado?', prazo: 'E o financiamento é em quantas parcelas?' })[k] || '';
}

/** Classifica a resposta: veiculo | imovel | maquinas | emprestimo | nao_tem | indefinido. */
async function classificarTipo({ apiKey, modelo = 'gpt-4.1-mini', pergunta, resposta }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelo, temperature: 0, response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: [
            'Classifique a resposta de um cliente de um escritório que revisa financiamentos que a pessoa JÁ TEM.',
            'Responda SÓ JSON {"tipo": "..."} com um destes valores:',
            '- "veiculo": financiamento de carro, moto, caminhão, veículo;',
            '- "imovel": financiamento de casa, apartamento, terreno, imóvel (inclusive Minha Casa Minha Vida);',
            '- "maquinas": financiamento de máquinas, trator, equipamento;',
            '- "financiamento": disse que é financiamento (ou "sim, tenho financiamento") sem dizer de quê;',
            '- "emprestimo": qualquer empréstimo (pessoal, consignado, INSS, CLT, servidor, crédito pessoal, capital de giro, empréstimo da empresa), cartão, cheque especial;',
            '- "nao_tem": disse claramente que não tem financiamento, quer fazer um novo, consórcio, ou não quer;',
            '- "indefinido": qualquer outra coisa (só cumprimento, pergunta, áudio, nome, resposta vaga).',
            'Se citou financiamento de veículo/imóvel/máquinas E empréstimo, escolha o financiamento.',
          ].join('\n') },
          { role: 'user', content: `Pergunta feita: ${pergunta || '(nenhuma ainda)'}\nResposta do cliente: ${resposta}` },
        ],
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'OpenAI ' + r.status);
    const o = JSON.parse(j.choices[0].message.content || '{}');
    return ['veiculo', 'imovel', 'maquinas', 'financiamento', 'emprestimo', 'nao_tem'].includes(o.tipo) ? o.tipo : 'indefinido';
  } finally { clearTimeout(t); }
}

/** Resposta curta a dúvida/cumprimento antes de saber o tipo: responde e repete a pergunta. */
async function responderAntesDoTipo({ apiKey, modelo = 'gpt-4.1-mini', nomeIA = 'Júlia', historico, texto }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, temperature: 0.5,
        messages: [{ role: 'system', content: `Você é a ${nomeIA}, de um escritório que revisa financiamentos que a pessoa já tem. Ainda não sabe se o cliente tem financiamento ou empréstimo. Escreva UMA mensagem curta de WhatsApp (até ~20 palavras): se ele perguntou algo, responda em meia frase (análise sem compromisso; valores quem passa é o especialista) e pergunte de novo, de outro jeito, se o contrato dele é financiamento (veículo ou imóvel) ou empréstimo. Sem listas, no máximo 1 emoji. Só o texto.` },
          ...(historico || []).slice(-8), { role: 'user', content: texto || '(sem texto)' }] }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'OpenAI ' + r.status);
    return String(j.choices[0].message.content || '').trim();
  } finally { clearTimeout(t); }
}

/**
 * Follow-up de quem não respondeu se é financiamento ou empréstimo (15/12: o usuário achou os da IA
 * "robotizados" — todos repetiam "financiamento ou empréstimo?"). Agora são textos escritos à mão,
 * cada lembrete com um ângulo diferente, em linguagem de gente, com o primeiro nome quando houver:
 *   1 (30 min) cutucada leve · 2 (3 h) motivo pra responder · 3 (8 h) resposta de uma palavra · 4 (22 h) porta aberta.
 * Sorteia entre variações e nunca repete um texto que já está no histórico.
 */
const LEMBRETES_TIPO = [
  [
    '{Nome}, conseguiu ver minha mensagem? 😊 Hoje você paga financiamento de carro ou de casa?',
    'Oi{, Nome}! Só pra eu conseguir te ajudar: você paga parcela de carro, moto ou casa hoje?',
    '{Nome}, tô por aqui ainda 😊 Seu financiamento é de carro ou de imóvel?',
  ],
  [
    '{Nome}, muita gente paga juros bem acima da média no financiamento e nem sabe. O seu é de carro ou de casa?',
    'Dá pra revisar o contrato e baixar a parcela sem trocar de banco 😉 Seu financiamento é de quê{, Nome}?',
    'Quase todo dia aparece contrato com juros acima da média do Banco Central. O seu financiamento é de carro ou de casa{, Nome}?',
  ],
  [
    'Se ficar mais fácil, me responde só com uma palavra: *carro*, *casa* ou *empréstimo* 👍',
    '{Nome}, pode ser bem rapidinho: é só me mandar *carro*, *casa* ou *empréstimo* que eu já te digo se dá pra reduzir 👍',
  ],
  [
    '{Nome}, não quero te encher 🙂 Quando quiser ver se dá pra baixar sua parcela, é só me chamar aqui.',
    'Vou deixar você à vontade{, Nome} 🙂 Se um dia quiser saber se tá pagando juros a mais, me chama aqui que eu te ajudo.',
  ],
];
function primeiroNome(nome) {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  // só nome de gente: letras, 2 a 15, sem número/emoji/empresa
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ]{2,15}$/.test(p)) return '';
  if (/^(loja|auto|autos|studio|estudio|empresa|oficina|comercial|mercado|distribuidora|dr|dra|sr|sra|grupo|casa|boutique|clinica|cliente|whatsapp|business)$/i.test(p.normalize('NFD').replace(/[̀-ͯ]/g, ''))) return '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}
function montarLembrete(modelo, nome) {
  let t = modelo.replace(/\{, Nome\}/g, nome ? ', ' + nome : '');
  t = nome ? t.replace(/\{Nome\}/g, nome) : t.replace(/^\{Nome\},\s*/, '').replace(/\{Nome\}/g, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
async function lembreteTipo({ historico, n = 1, total = 4, nomeCliente } = {}) {
  // último lembrete sempre é o de "porta aberta"; os do meio seguem a ordem
  const idx = n >= total ? LEMBRETES_TIPO.length - 1 : Math.min(n - 1, LEMBRETES_TIPO.length - 2);
  const nome = primeiroNome(nomeCliente);
  const jaFoi = new Set((historico || []).filter((m) => m.role === 'assistant').map((m) => String(m.content || '').trim()));
  const opcoes = LEMBRETES_TIPO[Math.max(0, idx)].map((m) => montarLembrete(m, nome)).filter((m) => !jaFoi.has(m));
  const lista = opcoes.length ? opcoes : LEMBRETES_TIPO[Math.max(0, idx)].map((m) => montarLembrete(m, nome));
  return lista[Math.floor(Math.random() * lista.length)];
}

module.exports = { lembreteTipo, passo, juntar, decidir, falta, prontoParaExplicar, EXPLICACAO, saudacaoUnica, classificarTipo,
  saudacaoQualifica, passoDados, faltamDados, perguntaDoQueFalta, responderAntesDoTipo,
  passoEmprestimo, perguntaEmprestimo, valorReais, PARCELA_MIN_EMPRESTIMO, RE_CONSIGNADO, primeiroNome };
