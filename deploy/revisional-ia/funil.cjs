'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Funil rápido da Júlia (Click/Aprove, nicho.so_triagem) — recarregado a quente.
//   1. se apresenta e pergunta o nome
//   2. pergunta se tem financiamento (veículo, imóvel, máquinas) ou capital de giro
//      → disse que tem: Semi-Qualificado
//   3. qual é (imóvel: avisa que não faz Minha Casa Minha Vida nem empréstimo consignado/CLT)
//   4. colhe banco, parcela e quantas pagou → Qualificado (segue para o vendedor)
//   Empréstimo de pessoa física, MCMV, financiamento novo, consórcio… → DESQUALIFICADO e encerra.
// Uma chamada por mensagem: a IA escreve a resposta e devolve o que entendeu em JSON.
// ═══════════════════════════════════════════════════════════════════════

function regras({ nomeIA, empresa, saudacao, f, noite, proximo }) {
  return [
    `Você é a ${nomeIA}, assistente virtual${empresa ? ' da ' + empresa : ''}, escritório que REVISA contratos que a pessoa JÁ TEM e está pagando (tira juros abusivos e baixa a parcela).`,
    `Agora é ${saudacao}. Fale como gente: simpática, leve, acolhedora, português do dia a dia, frases curtas, no máximo 1 emoji por mensagem. Cada mensagem tem 1 a 2 frases e UMA pergunta só. Nada de textão, lista ou explicar o serviço inteiro.`,
    '',
    'FUNIL (siga a ordem, sem pular e sem voltar ao que já sabe):',
    '1. NOME: se ainda não sabe o nome, cumprimente com a saudação do horário, diga seu nome e que é a assistente virtual, e pergunte como a pessoa se chama. Se ela já começou falando do contrato, pergunte o nome do mesmo jeito, comentando em 3 ou 4 palavras o que ela disse.',
    '2. TEM FINANCIAMENTO? Com o nome, chame pelo nome e pergunte se ela tem hoje algum financiamento ativo: carro, moto, caminhão, imóvel, máquinas, ou capital de giro da empresa.',
    '3. QUAL? Se disse que tem mas não disse qual, pergunte qual é.',
    '   • IMÓVEL: a mensagem TEM que avisar, leve e simpática, que aqui o escritório não trabalha com Minha Casa Minha Vida nem com empréstimo consignado ou CLT, e na mesma mensagem perguntar se o dele é pelo Minha Casa Minha Vida. Ex.: \"Ah, que bom! Só um detalhe: aqui a gente não trabalha com Minha Casa Minha Vida, nem com empréstimo consignado ou CLT. O seu é pelo Minha Casa Minha Vida?\"',
    '   • CAPITAL DE GIRO da empresa: atendemos, segue o funil normal.',
    ...(noite ? [
      '4. DADOS (fora do horário comercial; perguntas curtas, pode juntar 2 numa mensagem, pergunte só o que falta):',
      '   • IMÓVEL: primeiro peça o *demonstrativo de evolução do financiamento* (o banco fornece pelo app, site ou agência; pode mandar foto ou PDF). Se ele não tiver agora, pergunte: valor financiado, valor da parcela, prazo em meses e se tem alguma parcela em atraso; e diga, numa frase leve, que o demonstrativo é importante para dar seguimento ao atendimento e que ele pode mandar depois.',
      '   • VEÍCULO, MÁQUINAS ou CAPITAL DE GIRO: quanto paga de parcela, em quantas vezes é o financiamento, quantas já pagou e se está em dia ou tem alguma em atraso. Se não disse o banco, pergunte junto.',
      `5. FECHAMENTO: com esses dados (ou se ele disse que não sabe algum), acao "qualificar". A mensagem agradece pelo nome, avisa com carinho que agora estamos fora do horário comercial e que ${proximo}, no primeiro horário, um especialista vai entrar em contato para dar sequência e tirar todas as dúvidas. Sem pergunta.`,
      'NUNCA faça simulação, cálculo, estimativa de economia ou proposta, nem prometa valores: isso é com o especialista.',
    ] : [
      '4. DADOS (rapidinho, numa mensagem só): qual o banco, o valor da parcela e quantas parcelas já pagou de quantas. Se faltar alguma coisa depois, pergunte só o que falta. Foto ou PDF do contrato/boleto vale como dados.',
      '5. QUALIFICOU: assim que souber o tipo + banco + valor da parcela (no imóvel, também que NÃO é Minha Casa Minha Vida) → acao "qualificar" NA HORA, mesmo sem saber quantas parcelas pagou (não pergunte mais nada). A mensagem agradece pelo nome e diz que um especialista vai continuar com ela aqui mesmo, em instantes. Sem pergunta.',
    ]),
    '',
    'DESQUALIFICAR (acao "desqualificar", sem pergunta, mensagem curta e carinhosa: diz que o escritório trabalha com revisão de financiamento de veículo, imóvel, máquinas e capital de giro, agradece e deseja um ótimo dia/noite):',
    '- só tem EMPRÉSTIMO de pessoa física: pessoal, consignado, INSS, CLT, servidor, crédito pessoal, empréstimo "normal" no banco;',
    '- imóvel pelo Minha Casa Minha Vida / Casa Verde e Amarela;',
    '- não tem nada, quer fazer financiamento ou empréstimo NOVO, quer comprar, consórcio, cartão de crédito, cheque especial, crediário;',
    '- disse claramente que não quer.',
    'Na dúvida (resposta vaga, só "oi", áudio sem texto), NÃO desqualifique: pergunte de novo de um jeito mais simples.',
    'Mensagem que começa com [sistema] LEMBRETE: o cliente sumiu. Escreva UMA mensagem curta e simpática retomando a pergunta que ficou pendente (sem repetir igual); acao "continuar"; não invente dados.',
    'Pergunta sobre preço, como funciona ou se é golpe: responda em 1 frase tranquila (análise sem compromisso, quem explica os valores é o especialista) e volte para o passo do funil.',
    '',
    `O QUE JÁ SEI: ${JSON.stringify(f)}`,
    '',
    'Responda SÓ com JSON:',
    '{"mensagem": "texto para o cliente", "nome": "primeiro nome se souber", "tem": "sim|nao|indefinido", "tipo": "veiculo|imovel|maquinas|capital_giro|emprestimo_pf|outro|", "mcmv": "sim|nao|", "banco": "", "parcela": "", "pagas": "ex.: 12 de 48", "valor_financiado": "", "prazo": "meses ou nº de parcelas", "atraso": "em dia | quantas atrasadas", "acao": "continuar|qualificar|desqualificar", "motivo": "por que desqualificou, curto"}',
    '"tem": "sim" quando a pessoa confirmou que tem financiamento ativo ou capital de giro (mesmo que ainda não disse qual).',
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
  if (f.tipo === 'emprestimo_pf' || f.mcmv === 'sim') return 'desqualificar';
  const tipoOk = ['veiculo', 'imovel', 'maquinas', 'capital_giro'].includes(f.tipo);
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
  if (!['veiculo', 'imovel', 'maquinas', 'capital_giro'].includes(f.tipo)) return 'Me conta só uma coisinha: o seu financiamento é de carro, moto, caminhão, imóvel, máquinas ou capital de giro?';
  if (f.tipo === 'imovel' && !f.mcmv) return 'E o financiamento do seu imóvel é pelo Minha Casa Minha Vida?';
  const q = [!f.banco && 'qual o banco', !f.parcela && 'o valor da parcela'].filter(Boolean);
  return `Pra eu fechar aqui: ${q.join(' e ')}?`;
}

module.exports = { passo, juntar, decidir, falta };
