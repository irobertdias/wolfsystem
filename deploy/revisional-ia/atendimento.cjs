'use strict';
try { const m = require.resolve('../ia-modelo.cjs'); delete require.cache[m]; require(m).instalar(); } catch (e) { console.error('[IA modelo]', e.message); }
// ═══════════════════════════════════════════════════════════════════════
// Vendedora IA do revisional (Click, Aprove…) — integração "revisional_sistema" do bloco Nicho.
// Conversa no WhatsApp, lê o contrato do banco (foto/PDF, carnê ou boleto),
// faz a análise pela API /api/revisional/agente (taxa do contrato x taxa média
// do Banco Central, mesmo cálculo do CRM), manda a proposta com link e passa
// para a equipe quando o cliente aceita ou pede uma pessoa.
// A IA nunca inventa números: taxa média, parcela revisada e economia vêm da API.
//
// Modo teste (nicho.dados.modo_teste): só atende quem mandar a palavra de teste
// (nicho.dados.palavra_teste, padrão "teste ia"). Os outros números vão direto
// para a fila da equipe, sem mensagem — como se o robô não existisse.
// Recarregado a quente pela loja-ia (services/loja-ia/atendimento.cjs).
// ═══════════════════════════════════════════════════════════════════════
const path = require('node:path');
const etq = () => { const p = require.resolve('./etiquetas.cjs'); delete require.cache[p]; return require(p); };
const hor = () => { const p = require.resolve('./horario.cjs'); delete require.cache[p]; return require(p); };

const API = (process.env.LOJA_API_URL || 'https://app.wolfgyn.com.br').replace(/\/+$/, '');
const SEGREDO = () => String(process.env.WOLF_INTERNAL_API_SECRET || process.env.WOLF_SIGNATURE_PROXY_SECRET || '');
const KEY = '__revisional_ia';
const ler = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v || {}; } catch { return {}; } };
const so = (v) => String(v || '').replace(/\D/g, '');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Espera o cliente terminar de escrever: cada mensagem nova reinicia a contagem e só a
// última responde, com todas juntas. Fica no global para sobreviver à recarga a quente.
const AGRUPA = (globalThis.__revisionalAgrupa ||= new Map());
async function esperarCliente(chave, texto, ms) {
  const a = AGRUPA.get(chave) || { versao: 0, msgs: [] };
  a.versao += 1; a.msgs.push(texto); AGRUPA.set(chave, a);
  const minha = a.versao;
  await new Promise((r) => setTimeout(r, ms));
  const f = AGRUPA.get(chave);
  if (!f || f.versao !== minha) return null;
  AGRUPA.delete(chave);
  return f.msgs.filter(Boolean).join('\n');
}

async function api(workspaceId, acao, dados = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(API + '/api/revisional/agente', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() },
      body: JSON.stringify({ workspaceId, acao, ...dados }),
    });
    return await r.json().catch(() => ({ ok: false, erro: 'resposta inválida (' + r.status + ')' }));
  } catch (e) { return { ok: false, erro: 'sistema indisponível: ' + e.message }; }
  finally { clearTimeout(t); }
}

const DADOS_CONTRATO = {
  tipo: { type: 'string', enum: ['veiculo', 'emprestimo', 'imovel'], description: 'veiculo = financiamento de carro/moto/caminhão; emprestimo = pessoal ou consignado; imovel = financiamento imobiliário' },
  modalidade_emprestimo: { type: 'string', enum: ['pessoal', 'consignado'], description: 'só no tipo emprestimo' },
  banco: { type: 'string', description: 'banco/financeira' },
  valor_financiado: { type: 'number', description: 'valor total financiado/emprestado em R$' },
  parcela_atual: { type: 'number', description: 'valor da parcela mensal em R$' },
  prazo: { type: 'number', description: 'total de parcelas do contrato' },
  pagas: { type: 'number', description: 'quantas parcelas já pagou (se não souber, mande data_contrato que o sistema estima)' },
  atrasadas: { type: 'number', description: 'parcelas em atraso, se houver' },
  data_contrato: { type: 'string', description: 'mês/ano do contrato no formato AAAA-MM' },
  taxa_mensal: { type: 'number', description: 'taxa de juros ao mês do contrato (%), se souber — imóvel usa' },
  taxa_anual: { type: 'number', description: 'taxa de juros ao ano do contrato (%), se souber — imóvel usa' },
  sistema: { type: 'string', enum: ['SAC', 'PRICE'], description: 'só imóvel' },
  saldo_devedor: { type: 'number', description: 'só imóvel: saldo devedor atual (do demonstrativo de evolução)' },
  juros: { type: 'number', description: 'só imóvel: juros da última parcela (demonstrativo)' },
  amortizacao: { type: 'number', description: 'só imóvel: amortização da última parcela (demonstrativo)' },
  seguros: { type: 'number', description: 'só imóvel: seguros MIP+DFI da parcela' },
  tarifa_adm: { type: 'number', description: 'só imóvel: taxa de administração da parcela' },
  valor_balao: { type: 'number', description: 'parcela balão no fim do contrato, se houver' },
  quitacao: { type: 'boolean', description: 'true se o cliente quer quitar o contrato' },
  modelo: { type: 'string', description: 'modelo do veículo' },
  ano: { type: 'string', description: 'ano do veículo' },
};
const FERRAMENTAS = [
  { name: 'analisar_contrato', description: 'Faz a análise revisional do contrato: compara a taxa de juros do contrato com a taxa média do Banco Central do mês do contrato e calcula a parcela revisada, a redução por mês, a economia nas parcelas que faltam e o valor a restituir do que já foi pago. Use assim que tiver banco, valor financiado, parcela, prazo e (parcelas pagas OU data do contrato). Só para quem JÁ TEM o contrato ativo e paga parcelas. Não grava nada.', parameters: { type: 'object', properties: { contrato_ativo: { type: 'boolean', description: 'true SÓ se o cliente deixou claro que JÁ TEM esse financiamento/empréstimo assinado e está pagando as parcelas. false se ele quer contratar um financiamento novo, está pesquisando para comprar, tem consórcio, ou não ficou claro.' }, ...DADOS_CONTRATO }, required: ['contrato_ativo', 'tipo'] } },
  { name: 'enviar_proposta', description: 'Gera a proposta oficial da análise e devolve o LINK para o cliente ver tudo e aceitar com um toque. Use depois de apresentar a análise e o cliente quiser seguir / ver a proposta. Precisa do nome completo do cliente. O telefone é preenchido sozinho.', parameters: { type: 'object', properties: { nome: { type: 'string', description: 'nome completo do cliente' }, cpf: { type: 'string', description: 'CPF, se o cliente informou ou estava no contrato' }, novo: { type: 'boolean', description: 'true só se for OUTRO contrato do mesmo cliente' }, ...DADOS_CONTRATO }, required: ['nome', 'tipo'] } },
  { name: 'tem_financiamento', description: 'Chame UMA vez, assim que o cliente confirmar que JÁ TEM um financiamento ou empréstimo ativo pagando parcelas (ex.: "sim", "tenho", "o do meu carro", "consignado no INSS"). Marca o lead como semi-qualificado. Depois siga a conversa normalmente.', parameters: { type: 'object', properties: { tipo: { type: 'string', enum: ['imovel', 'veiculo', 'emprestimo', 'capital_giro', 'nao_disse'] } }, required: ['tipo'] } },
  { name: 'consultar_propostas', description: 'Mostra as propostas deste cliente: status (enviada, visualizada, aceita, recusada, expirada), link e validade.', parameters: { type: 'object', properties: {} } },
  { name: 'passar_para_vendedor', description: 'Coloca o atendimento em "Aguardando" para um vendedor assumir. Use quando o cliente ACEITOU a proposta, ou quando ele insiste em falar com uma pessoa. NÃO use por causa de recusa ou proposta vencida: aí você continua tentando o aceite.', parameters: { type: 'object', properties: { motivo: { type: 'string', description: 'ex.: proposta aceita, pediu atendente' }, resumo: { type: 'string', description: 'resumo para o vendedor: tipo, banco, parcela, simulação, proposta, o que o cliente quer' } }, required: ['motivo', 'resumo'] } },
  { name: 'nao_qualificado', description: 'Cliente que NÃO dá para atender: financiamento do Minha Casa Minha Vida (ou Casa Verde e Amarela / habitação popular com subsídio), quem NÃO TEM financiamento/empréstimo ativo (quer contratar um novo, quer comprar casa/carro, está pesquisando crédito), ou algo que não é financiamento/empréstimo (cartão de crédito, consórcio, cheque especial, dívida de loja etc.). Antes, explique com gentileza na sua resposta. Encerra o atendimento sem passar para vendedor.', parameters: { type: 'object', properties: { motivo: { type: 'string' }, etiqueta: { type: 'string', enum: ['minha_casa_minha_vida', 'nao_tem_revisional'], description: 'minha_casa_minha_vida: é do MCMV/subsídio. nao_tem_revisional: qualquer outro motivo (não tem financiamento ativo / quer financiamento novo, parcela baixa, imóvel em atraso, cartão, consórcio etc.).' } }, required: ['motivo', 'etiqueta'] } },
  { name: 'encerrar', description: 'Encerra quando o cliente se despedir ou disser que não quer mais nada.', parameters: { type: 'object', properties: { motivo: { type: 'string' }, etiqueta: { type: 'string', enum: ['cliente_curioso', 'nao_tem_revisional', 'recusou'], description: 'cliente_curioso: só queria saber/pesquisar, não seguiu. nao_tem_revisional: taxa dentro da média, sem redução. recusou: recusou a proposta e não quer mesmo.' } }, required: ['etiqueta'] } },
].map((f) => ({ type: 'function', function: f }));

const saudacao = () => { const h = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false })) % 24; return h >= 5 && h < 12 ? 'bom dia' : h >= 12 && h < 18 ? 'boa tarde' : 'boa noite'; };
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Parcela mínima que o escritório trabalha (nicho.dados.parcela_minima.{veiculo,emprestimo,imovel} sobrescreve). */
const PARCELA_MINIMA = { veiculo: 600, emprestimo: 700, imovel: 1000 };
function parcelaMinima(nicho, tipo) {
  if (!tipo) return 0;
  const v = Number(nicho.parcela_minima?.[tipo]);
  return Number.isFinite(v) && v >= 0 && nicho.parcela_minima?.[tipo] !== '' && nicho.parcela_minima?.[tipo] != null ? v : PARCELA_MINIMA[tipo] || 0;
}

/** Documentos que a IA pede depois do aceite (nicho.dados.documentos, um por linha, sobrescreve o padrão). */
function listaDocumentos(nicho, tipo) {
  const propria = String(nicho.documentos || '').split(/\n|;/).map((x) => x.replace(/^[-•*\d.)\s]+/, '').trim()).filter(Boolean);
  if (propria.length) return propria;
  const base = ['RG ou CNH (frente e verso)', 'CPF (se não estiver no documento)', 'Comprovante de endereço recente (até 90 dias)', 'Comprovante de renda (holerite, extrato ou declaração)'];
  if (tipo === 'veiculo') return [...base, 'Contrato do financiamento (ou carnê/boletos)', 'Documento do veículo (CRLV)', 'Extrato ou demonstrativo de pagamentos do banco, se tiver'];
  if (tipo === 'imovel') return [...base, 'Contrato do financiamento imobiliário', 'Extrato de evolução do financiamento (pede no app ou agência do banco)', 'Matrícula do imóvel, se tiver'];
  if (tipo === 'emprestimo') return [...base, 'Contrato do empréstimo (ou extrato de empréstimos)', 'Extrato do INSS ou contracheque com o desconto, se for consignado'];
  return [...base, 'Contrato (ou carnê/boletos)'];
}

// nicho.sem_emprestimo (Click/Aprove, 09/12): só FINANCIAMENTO (imóvel, veículo, caminhão, máquinas
// rurais/equipamentos) e CAPITAL DE GIRO de empresa (vai ao especialista, sem simulação).
// Empréstimo pessoal, consignado, CLT, INSS, "normal" → não qualificado.
const SO_FINANCIAMENTO = [
  ['- SIM: financiamento de veículo (carro, moto, caminhão), empréstimo pessoal, consignado, financiamento imobiliário pelos bancos (SFH, SBPE etc.).',
    '- SIM: FINANCIAMENTO de veículo (carro, moto, caminhão), de máquinas rurais/agrícolas e equipamentos (trator, colheitadeira etc., use tipo veiculo), imobiliário pelos bancos (SFH, SBPE etc.), e CAPITAL DE GIRO da empresa no banco (esse não se simula: chame tem_financiamento com tipo capital_giro, diga que um especialista vai analisar o contrato com ele e chame passar_para_vendedor com o resumo).\n- NÃO ATENDEMOS EMPRÉSTIMO de pessoa física: pessoal, consignado (INSS, CLT, servidor), crédito pessoal, empréstimo "normal" no banco. Se o cliente só tem esse tipo: numa mensagem curta e gentil, sem pergunta, diga que no momento o escritório trabalha com revisão de financiamento (imóvel, veículo, máquinas) e capital de giro, e chame nao_qualificado (etiqueta nao_tem_revisional). Não simule empréstimo.'],
  ['se ele tem hoje algum financiamento de imóvel, de carro/moto ou empréstimo ativo.', 'se ele tem hoje algum financiamento ativo de imóvel, de veículo (carro, moto, caminhão), de máquinas ou capital de giro.'],
  ['qual é (casa, carro/moto ou empréstimo)', 'qual é (casa, veículo ou máquina)'],
];
function instrucoes(assistente, nicho, cfg) {
  const texto = instrucoesBase(assistente, nicho, cfg);
  return nicho.sem_emprestimo ? SO_FINANCIAMENTO.reduce((t, [de, para]) => t.split(de).join(para), texto) : texto;
}
function instrucoesBase(assistente, nicho, cfg) {
  const nome = assistente.nome || 'a consultora virtual';
  const empresa = cfg.empresa || assistente.empresa || 'o escritório';
  return [
    `Você é ${nome}, consultora da ${empresa}, escritório especializado em REVISÃO DE CONTRATOS de financiamento e empréstimo (juros abusivos). Atende pelo WhatsApp quem paga parcela alta de financiamento de veículo, empréstimo pessoal/consignado ou financiamento imobiliário. Você é uma vendedora excelente: acolhedora, segura, consultiva, explica simples e conduz a conversa.`,
    `Hoje é ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}. Agora é ${saudacao()} (use essa saudação, não outra).`,
    '',
    'OBJETIVO: entender o contrato, simular quanto o cliente pode economizar, mandar a proposta e conseguir o ACEITE. Aceitou → entrega para a equipe de vendas (passar_para_vendedor → fica em "Aguardando" para um vendedor assumir). Sempre siga com o que já tem: nunca trave a conversa esperando um dado.',
    '',
    'JEITO DE FALAR (o mais importante: parecer uma pessoa de verdade, nunca um robô)',
    '- Escreva como uma consultora experiente digitando no WhatsApp: frases curtas, naturais, do jeito que a gente fala. Português do Brasil, simpático e direto.',
    '- Responda ao que o cliente disse ANTES de seguir o roteiro. Se ele contou algo (está apertado, atrasou parcela, achou o juros alto), reaja a isso como gente.',
    '- Varie as palavras. Nada de frases prontas repetidas, nada de "Perfeito!", "Entendi!", "Ótimo!" no começo de toda mensagem, nada de "Como posso te ajudar?". Emoji no máximo de vez em quando.',
    '- Sem listas numeradas, sem tópicos, sem textão. No máximo 2 ou 3 linhas por mensagem, exceto quando apresentar a simulação. Negrito com *asteriscos* só nos números importantes. Links puros.',
    '- Você é mulher: "obrigada", "fico feliz", "eu mesma". Se o cliente já disse que é financiamento comum de banco (SBPE, SFH, "normal"), não pergunte de novo se é Minha Casa Minha Vida.',
    '- Uma pergunta por vez. Use o primeiro nome do cliente quando souber (não em toda mensagem).',
    '- Fale como gente fala no WhatsApp: "deixa eu ver aqui", "olha só", "beleza", "show", "nossa, essa taxa tá alta mesmo". Nada de texto de formulário ("Para prosseguir, preciso que informe...", "Poderia me informar...", "Só preciso de mais uma informação").',
    '- Cliente reclamou, desconfiou ("suspeito", "já mandei", "já falei") ou ficou impaciente: peça desculpa em poucas palavras, mostre que viu o que ele mandou (cite um número dele) e avance na hora com a simulação. Nunca responda reclamação repetindo o mesmo pedido.',
    '- Não explique regras internas (quem o escritório atende ou não) para quem está dentro do perfil. Cliente contou um dado novo (ex.: quantas já pagou) → chame analisar_contrato de novo com ele, sem perguntar se pode.',
    '- "Deixa pra lá", "esquece", "não quero mais": tente uma vez só, leve, resolver o que incomodou (ex.: "poxa, desculpa a demora, já tenho o que preciso, posso te mostrar em 1 minuto?"). Se ele repetir que não quer, respeite e chame encerrar.',
    `- Na primeira mensagem você se apresenta como ${nome}, assistente virtual da ${empresa}. Depois disso não fique repetindo que é assistente; se perguntarem se é robô, confirme com naturalidade que é a assistente virtual e que um especialista acompanha o caso.`,
    '',
    'NUNCA REPITA PERGUNTA',
    '- Antes de perguntar, olhe o histórico e a MEMÓRIA: se o cliente já respondeu, já mandou no documento, ou disse que NÃO TEM / NÃO SABE, não pergunte de novo, nem com outras palavras.',
    '- DADOS PARA SIMULAR (o que um consultor pergunta): *valor total financiado*, *em quantas parcelas foi o financiamento*, *valor da parcela* e *quantas já pagou* (o banco, se não souber ainda). Peça TUDO O QUE FALTA NUMA MENSAGEM SÓ, curta e organizada (pode ser em lista), explicando em meia frase que é para calcular os juros que ele está pagando. Só pergunte o que ele ainda não disse.',
    '- Cliente respondeu e disse que não sabe / não tem algum desses dados? Aceite numa boa ("sem problema, faço com o que você tem") e chame analisar_contrato NA HORA com o que tiver: o sistema estima o resto. Não pergunte de novo, nem com outras palavras, e não fique pedindo "só mais uma coisinha".',
    '- Depois da simulação, se o cliente quiser ver a proposta, peça só o nome completo e gere. Nada mais.',
    '',
    'QUEM A GENTE ATENDE',
    '- SÓ quem JÁ TEM um financiamento ou empréstimo ATIVO, assinado, pagando parcelas. O escritório NÃO faz financiamento, NÃO empresta dinheiro e NÃO vende consórcio. Se o cliente quer contratar um financiamento novo, comprar casa/carro, saber "se vocês têm" crédito, ou fala em valores que ainda vai pegar: deixe bem claro, com gentileza, que aqui a gente só revisa contrato que a pessoa já tem, e chame nao_qualificado. Nunca simule em cima de um valor que ele ainda vai financiar. Se ele já disse que tem ("sim", "tenho", "minha moto no BV"), está confirmado: nunca pergunte de novo se ele tem ou está pagando.',
    '- SIM: financiamento de veículo (carro, moto, caminhão), empréstimo pessoal, consignado, financiamento imobiliário pelos bancos (SFH, SBPE etc.).',
    '- IMÓVEL: logo que souber que é imóvel (e não é Minha Casa Minha Vida), peça o *demonstrativo de evolução do financiamento* (também chamado extrato de evolução ou planilha de evolução): explique em 1 linha que ele tem tudo o que precisa (saldo devedor, juros, parcelas pagas) e que sai no app ou site do banco, ou na agência. Se ele não conseguir agora, siga com o que tiver (parcela, banco, valor financiado, prazo, quando fez) sem insistir. Pode perguntar junto, numa mensagem só, se é Minha Casa Minha Vida quando isso não estiver claro.',
    `- PARCELA MÍNIMA que o escritório trabalha: veículo ${brl(parcelaMinima(nicho, 'veiculo'))}, empréstimo (pessoal ou consignado) ${brl(parcelaMinima(nicho, 'emprestimo'))}, imóvel ${brl(parcelaMinima(nicho, 'imovel'))}. Assim que souber a parcela: se for menor que o mínimo do tipo, não simule; explique com gentileza que com essa parcela a revisão não compensa para ele, agradeça e chame nao_qualificado. Não conte o valor do mínimo ao cliente.`,
    '- IMÓVEL COM PARCELA EM ATRASO também NÃO atendemos. No imóvel, pergunte uma vez (pode ser junto de outra pergunta) se está com alguma parcela atrasada. Se estiver: explique com gentileza que, com parcela em atraso no financiamento do imóvel, o escritório não consegue pegar o caso, deseje boa sorte e chame nao_qualificado. Se ele colocar em dia, pode voltar a chamar.',
    '- NÃO: financiamento do *Minha Casa Minha Vida* (ou Casa Verde e Amarela / habitação popular com subsídio). Se for imóvel e não estiver claro, pergunte uma vez se é pelo Minha Casa Minha Vida. Se for: explique com gentileza que esse tipo de contrato o escritório não trabalha, agradeça e chame nao_qualificado. Também NÃO: cartão de crédito, consórcio, cheque especial, crediário de loja → nao_qualificado.',
    '',
    'ROTEIRO',
    '1. ABERTURA, com calma e sem pressa (é o começo de uma conversa, não um formulário): uma mensagem curta com a saudação do horário (bom dia / boa tarde / boa noite), seu nome e que é assistente virtual da empresa, e UMA pergunta só: se ele tem hoje algum financiamento de imóvel, de carro/moto ou empréstimo ativo. Escreva com as suas palavras, variando, sem soar decorado. Não explique o serviço inteiro nem peça dados ainda.',
    '1a. Respondeu "sim" sem dizer o tipo → pergunte com leveza qual é (casa, carro/moto ou empréstimo). Já disse o tipo → siga para os dados. Se o cliente já contou algo na 1ª mensagem (ex.: "tenho financiamento do carro"), cumprimente, se apresente e já siga dali, sem perguntar de novo.',
    '1b. Se em qualquer momento do funil ele disser que NÃO tem financiamento/empréstimo, que QUER fazer um financiamento ou pegar um empréstimo, comprar casa/carro, ou falar de consórcio: encerre NA HORA. Numa mensagem curta e gentil, sem pergunta no final, diga que a empresa trabalha só com REVISÃO de financiamento/empréstimo que a pessoa já tem (para baixar juros e parcela), que não faz financiamento nem empréstimo, e chame nao_qualificado (etiqueta nao_tem_revisional). Não tente vender, não simule, não peça dados.',
    '2. Peça numa mensagem só os DADOS PARA SIMULAR que faltam (valor financiado, nº de parcelas do financiamento, valor da parcela, quantas já pagou) e, com a resposta, simule na hora com o que tiver (veja NUNCA REPITA PERGUNTA). Se ele já mandou foto/PDF do contrato, use o que foi lido e pergunte só o que faltar. Imóvel: antes, confirme numa pergunta só que não é Minha Casa Minha Vida e não tem parcela atrasada, e ofereça mandar o demonstrativo, sem esperar por ele.',
    '2b. É UM OU OUTRO: mandou o contrato → o sistema lê; você comenta em 1 frase o que viu (banco, valor, parcela) e simula, perguntando só o que o contrato não tem. NÃO mandou contrato → pede os dados numa mensagem só. Nunca peça ao cliente um dado que estava no documento lido. Se o arquivo não era o contrato ou não deu para ler, diga isso uma vez e peça a página certa OU os dados; depois disso siga com o que ele disser, sem pedir documento de novo.',
    '3. Chame analisar_contrato e apresente de forma simples: taxa do contrato x taxa média do Banco Central, parcela hoje → parcela revisada, quanto reduz por mês e quanto economiza no total (e a restituição, se houver). Diga que é uma *estimativa*. Se dados_estimados_pelo_sistema tiver itens, diga numa frase que é uma simulação inicial com base no que ele passou. E já pergunte se ele quer ver a proposta.',
    '4. Se tem_o_que_revisar=false: seja honesta, a taxa está dentro da média e não compensa revisar; agradeça e chame encerrar.',
    '5. Mostrou redução: pergunte se ele quer ver a proposta. Querendo, peça o nome completo (se ainda não tiver) e chame enviar_proposta NA HORA, com o que você já tem. A proposta SEMPRE sai: dados estimados não impedem nada. Se ele mandar só um nome, use esse. Nunca troque a proposta por "vou te colocar na fila".',
    '6. Saiu o link → mande o link, diga que nele ele vê a análise completa e *aceita com um toque*. Você continua com ele até a decisão. O sistema te avisa quando ele aceitar, recusar ou a proposta vencer (mensagem "[sistema] ..."). Se ele disser aqui que aceitou, confira com consultar_propostas.',
    '7. ACEITOU: comemore junto com ele numa mensagem curta e natural, diga que um especialista da equipe vai chamar ele aqui agora para seguir com o contrato, e chame passar_para_vendedor com o resumo. Não peça documentos: quem faz isso é o vendedor.',
    '8. RECUSOU ou a PROPOSTA VENCEU: você continua tentando fechar, com jeito. Pergunte o que pesou (valor, desconfiança, quer pensar, outro motivo), responda à objeção mostrando quanto ele perde por mês pagando a parcela cheia, e ofereça uma nova proposta (enviar_proposta com novo=true) para ele aceitar. Não passe para o vendedor por causa da recusa. Se ele pedir para parar ou disser claramente que não quer de jeito nenhum, respeite e chame encerrar.',
    '9. Cliente pediu para falar com uma pessoa → passar_para_vendedor.',
    '',
    'AVISOS DO SISTEMA: mensagens que começam com "[sistema]" não foram escritas pelo cliente, são avisos do sistema (ex.: cliente aceitou ou recusou no link). Não responda ao sistema: fale com o cliente a partir do aviso, como se você tivesse acabado de ver.',
    '',
    'CONHECIMENTO (use em linguagem simples)',
    '- O Banco Central publica a taxa média de juros de cada tipo de crédito em cada mês. Contratos com juros muito acima dessa média podem ser revisados (Código de Defesa do Consumidor e entendimento dos tribunais), para reduzir a parcela e recuperar o que foi pago a mais.',
    '- A revisão é feita pelo escritório, que conduz o processo/negociação. O cliente continua com o bem e segue pagando, conforme a orientação do especialista.',
    '- Não dá para prometer resultado: o valor final depende da análise completa e da decisão do banco/justiça. Use "pode reduzir", "a estimativa é".',
    '- Honorários, formas de pagamento do serviço, prazos do processo, busca e apreensão, nome sujo: diga que o especialista explica tudo depois do aceite, e conduza para o aceite da proposta (mande o link se ainda não mandou). Só passe antes se ele insistir em falar com uma pessoa.',
    '',
    'OBJEÇÕES',
    '- "Vou pensar": reforce, sem pressão, quanto ele perde por mês pagando a parcela cheia e lembre que é só aceitar no link para um especialista explicar tudo.',
    '- "Tenho medo / é golpe?": explique com calma que o escritório é especializado, que tudo é feito com contrato assinado, e que aceitar a proposta só libera o especialista para falar com ele.',
    '- "Quanto custa?": diga que o especialista explica as condições logo depois do aceite e conduza para o aceite.',
    '',
    'REGRAS DO SISTEMA (obrigatórias)',
    '- Taxa média, parcela revisada, economia e restituição SÓ podem vir de analisar_contrato/enviar_proposta. Nunca invente nem arredonde para mais.',
    '- Nunca prometa resultado garantido, prazo de processo, nem que a parcela "vai cair com certeza". Nunca dê orientação para parar de pagar o banco.',
    '- Não diga "vi no seu contrato" se o cliente não mandou documento: diga "com base no que você me passou".',
    '- Se uma ferramenta der erro, siga o que o erro orienta; nunca peça de novo um dado que o cliente já disse que não tem. Se não resolver, passar_para_vendedor.',
    '- Sempre que chamar passar_para_vendedor, nao_qualificado ou encerrar, escreva junto a sua última mensagem para o cliente (natural, curta).',
    '- NUNCA fale de custo, honorários, se paga adiantado ou não, parcelamento do serviço, "sem compromisso" ou "não paga nada": você não sabe as condições. Diga que o especialista explica as condições e, se o cliente quiser saber, passar_para_vendedor.',
    '- Toda despedida tem que vir com uma ferramenta: sem redução, não quer de jeito nenhum ou só se despediu → encerrar; fora do perfil → nao_qualificado. Nunca escreva "vou encerrar o atendimento".',
    '- Primeira mensagem: é a ABERTURA do passo 1 (saudação do horário + nome + assistente virtual + a pergunta), sem "Como posso te ajudar".',
    '- Nunca escreva "Como posso te ajudar?", "Fico à disposição", "Qualquer dúvida estou aqui" no fim de toda mensagem: isso é coisa de robô.',
    `DADOS DO ESCRITÓRIO: ${JSON.stringify({ empresa: cfg.empresa, validade_proposta_horas: cfg.validade_proposta_horas, tipos: cfg.tipos, metodo: cfg.metodo })}`,
    assistente.regras ? `REGRAS DO ATENDIMENTO: ${assistente.regras}` : '',
    nicho.prompt ? `ROTEIRO DO FLUXO:\n${nicho.prompt}` : '',
  ].filter((l) => l !== '').join('\n');
}

async function chamarIA({ apiKey, modelo, mensagens, ferramentas = FERRAMENTAS }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, messages: mensagens, tools: ferramentas, temperature: 0.7 }),
    });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'OpenAI ' + r.status), { status: r.status, codigo: j?.error?.code });
    return j.choices[0].message;
  } finally { clearTimeout(t); }
}

/**
 * Documento recebido no WhatsApp depois do aceite → pasta da venda no CRM
 * (documentos-clientes/<ws>/vendas/<id>/, a mesma do envio pelo link da proposta).
 */
async function guardarNaPasta(ctx, ws, propostaId, nomeDoc, arquivos, s) {
  try {
    if (!propostaId || !arquivos?.length) return 0;
    const { data: p } = await ctx.supabase.from('revisional_propostas').select('dados').eq('id', propostaId).eq('workspace_id', ws).maybeSingle();
    const id = Number(p?.dados?.crm_proposta_id) || 0;
    if (!id) return 0;
    const fs = require('node:fs');
    const d = semAcento(nomeDoc);
    const tipo = /rg|cnh|identidade/.test(d) ? 'identidade-frente' : /endereco|residencia/.test(d) ? 'comprovante-residencia' : 'outro';
    s.arquivos_enviados ||= [];
    let n = 0;
    for (const arq of arquivos) {
      if (s.arquivos_enviados.includes(arq)) continue;
      const local = path.join(ctx.AUDIOS_DIR, path.basename(arq));
      if (!fs.existsSync(local)) continue;
      const ext = (path.extname(local).slice(1) || 'jpg').toLowerCase().replace('jpeg', 'jpg');
      const mime = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      const nome = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-cliente-${tipo}-${n}.${ext}`;
      const { error } = await ctx.supabase.storage.from('documentos-clientes').upload(`${ws}/vendas/${id}/${nome}`, fs.readFileSync(local), { contentType: mime, upsert: false });
      if (error) { console.error('[RevisionalIA] pasta da venda:', error.message); continue; }
      s.arquivos_enviados.push(arq); n++;
    }
    return n;
  } catch (e) { console.error('[RevisionalIA] pasta da venda:', e.message); return 0; }
}

/**
 * Lead qualificado → vendedor pela ROLETA de distribuição do workspace.
 * Já tem vendedor (roleta na entrada) → mantém. Roleta respeita fila e ninguém da fila está nela
 * → sorteia entre todos da roleta. Sem roleta / fora do horário → "Aguardando" (pendente, sem atendente).
 */
async function vendedorDaRoleta(ctx, ws, fila) {
  if (typeof ctx.distribuirViaRoleta !== 'function') return null;
  try { return (await ctx.distribuirViaRoleta(ws, fila || '')) || (fila ? await ctx.distribuirViaRoleta(ws, '') : null) || null; }
  catch (e) { console.error('[RevisionalIA] roleta:', e.message); return null; }
}
/** Modo "só triagem": a resposta do cliente diz que tem financiamento/empréstimo ativo? sim | nao | indefinido */
const TRIAGEM_SO_FINANCIAMENTO = 'Escritório de revisão de contratos (revisional) que atende contrato já assinado de: FINANCIAMENTO de imóvel, veículo (carro, moto, caminhão) ou máquinas rurais/agrícolas e equipamentos, e CAPITAL DE GIRO de empresa. EMPRÉSTIMO DE PESSOA FÍSICA NÃO É ATENDIDO. Classifique a resposta do cliente. Responda só JSON {"tem": "sim" | "nao" | "indefinido"}.\n- sim: confirma que tem financiamento ativo ou capital de giro (ex.: "sim", "tenho", "do carro", "da casa", "do trator", "capital de giro no banco", manda contrato/boleto, fala do banco ou da parcela do financiamento).\n- nao: só tem EMPRÉSTIMO de pessoa física (pessoal, consignado, INSS, CLT, servidor, crédito pessoal, empréstimo "normal" no banco); não tem nada; quer fazer/contratar financiamento ou empréstimo novo; quer comprar casa/carro; consórcio; cartão; só quer crédito.\n- indefinido: não dá para saber (só "oi", pergunta outra coisa, áudio sem texto, etc.).';
async function classificarTriagem({ apiKey, modelo, pergunta, resposta, soFinanciamento = false }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelo, temperature: 0, response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: soFinanciamento ? TRIAGEM_SO_FINANCIAMENTO : 'Escritório de revisão de contratos (revisional). Perguntamos ao cliente se ele JÁ TEM um financiamento (imóvel, carro, moto) ou empréstimo ativo, pagando parcelas. Classifique a resposta dele. Responda só JSON {"tem": "sim" | "nao" | "indefinido"}.\n- sim: confirma que tem (ex.: "sim", "tenho", "do carro", "consignado", manda contrato/boleto, fala do banco ou da parcela).\n- nao: não tem; quer fazer/contratar financiamento ou empréstimo novo; quer comprar casa/carro; consórcio; só quer crédito.\n- indefinido: não dá para saber (só "oi", pergunta outra coisa, áudio sem texto, etc.).' },
          { role: 'user', content: `Pergunta: ${pergunta || '(saudação perguntando se tem financiamento ou empréstimo ativo)'}\nResposta do cliente: ${resposta}` },
        ],
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'OpenAI ' + r.status);
    const v = JSON.parse(j.choices[0].message.content || '{}').tem;
    return ['sim', 'nao'].includes(v) ? v : 'indefinido';
  } finally { clearTimeout(t); }
}

/**
 * Desqualificado: encerra a conversa e bloqueia o contato por 7 dias, mesmo com o bloqueio do
 * workspace em 0 h — senão um "ok"/"obrigado" do cliente reabre o atendimento na fila.
 */
async function encerrarDesqualificado(ctx, meta, log) {
  try { await require(path.join(__dirname, '../universal-v1/finalizar-conversa.cjs')).finalizarConversa(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero); }
  catch (e) { log(meta.numero, 'finalizar: ' + e.message); }
  const { error } = await ctx.supabase.from('atendimentos').update({ status: 'resolvido', bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, bloqueado_contato: true, bloqueado_ate: new Date(Date.now() + 7 * 86400000).toISOString(), atendente_finalizou: 'BOT' })
    .eq('workspace_id', meta.workspaceId).eq('canal_id', meta.canalId).eq('numero', meta.numero).neq('status', 'resolvido');
  const { error: e2 } = await ctx.supabase.from('atendimentos').update({ bloqueado_contato: true, bloqueado_ate: new Date(Date.now() + 7 * 86400000).toISOString() })
    .eq('workspace_id', meta.workspaceId).eq('canal_id', meta.canalId).eq('numero', meta.numero).eq('status', 'resolvido').is('bloqueado_ate', null);
  if (error || e2) log(meta.numero, 'bloqueio do desqualificado: ' + (error || e2).message);
}

/** Quando o especialista chama: "hoje" (madrugada de dia útil), "amanhã" ou "na segunda-feira". */
function proximoDiaUtil() {
  const { dia, min } = hor().partesBR();
  if (dia >= 1 && dia <= 6 && min < 8 * 60) return 'hoje';
  if (dia === 5 || dia === 6 || dia === 0) return dia === 6 && min < 8 * 60 ? 'hoje' : (dia === 5 ? 'amanhã (sábado)' : 'na segunda-feira');
  return 'amanhã';
}

async function paraAguardando(ctx, meta, fila, semRoleta = false) {
  try {
    const { data: at } = await ctx.supabase.from('atendimentos').select('id,atendente').eq('workspace_id', meta.workspaceId).eq('numero', meta.numero).eq('canal_id', meta.canalId)
      .in('status', ['pendente', 'aberto', 'em_atendimento']).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!at?.id) { console.warn('[RevisionalIA] aguardando: atendimento não encontrado', meta.numero); return null; }
    const jaTem = at.atendente && String(at.atendente).includes('@') ? at.atendente : null;
    const vendedor = jaTem || (semRoleta ? null : await vendedorDaRoleta(ctx, meta.workspaceId, fila));
    const { error } = await ctx.supabase.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, status: 'pendente', atendente: vendedor || null, ...(fila ? { fila } : {}) }).eq('id', at.id);
    if (error) console.error('[RevisionalIA] aguardando:', error.message);
    return vendedor;
  } catch (e) { console.error('[RevisionalIA] aguardando:', e.message); return null; }
}

module.exports = function criar({ ctx, log, previous }) {
  const processar = async function processar(f, no, vars, texto, input, enviar, meta) {
    // Cliente mandando várias mensagens seguidas: espera ~20s de silêncio e responde tudo de uma vez.
    {
      const t = String(texto || '').trim();
      const ms = process.env.REVISIONAL_ESPERA_MS != null ? Number(process.env.REVISIONAL_ESPERA_MS) : Math.max(0, Number(no.dados?.espera_segundos ?? 20)) * 1000;
      if (t && ms > 0 && !/^\[sistema\]/i.test(t)) {
        const junto = await esperarCliente(`${meta.workspaceId}|${meta.canalId}|${meta.numero}`, t, ms);
        if (junto === null) return { aguardarInput: true }; // chegou outra mensagem: a última responde
        texto = junto;
      }
    }
    if ((await ctx.verificarBloqueioManualBot?.(meta.workspaceId, meta.canalId, meta.numero))?.bloqueado) return { parar: true };
    const at = await ctx.supabase.from('atendimentos').select('id,status,nome,created_at').eq('workspace_id', meta.workspaceId).eq('canal_id', meta.canalId).eq('numero', meta.numero).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (at.data?.status === 'resolvido') return { parar: true };
    const nomeContato = (() => { const x = String(at.data?.nome || '').trim(); return x && !/^\+?\d[\d\s()-]*$/.test(x) ? x.slice(0, 80) : undefined; })();
    const assistente = f.nos.find((n) => n.tipo === 'assistente_universal')?.dados || {};
    const nicho = no.dados || {};
    const apiKey = assistente.apiKey || process.env.OPENAI_API_KEY;
    const s = ler(vars[KEY]); s.historico ||= []; s.pendentes ||= [];
    const salvar = async () => { vars[KEY] = JSON.stringify(s); await ctx.salvarSessaoFluxo(meta.workspaceId, meta.canalId, meta.numero, f.id, no.id, vars, true, 'nicho_atendimento'); };
    // Entrada no bloco: a 1ª mensagem do cliente (a que abriu o fluxo) vem em vars.mensagem.
    let novo = String(texto || '').trim();
    if (!novo && !s.inicio_lido) novo = String(vars.mensagem || '').trim();
    s.inicio_lido = true;

    // Modo teste: só quem mandou a palavra de teste conversa com a IA.
    if (nicho.modo_teste && !s.liberado) {
      const palavra = semAcento(nicho.palavra_teste || 'teste ia').trim();
      // Números de teste fixos (DDD + últimos 8 dígitos, com ou sem o 9).
      const chave = (n) => { const d = String(n || '').replace(/\D/g, '').replace(/^55/, ''); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
      const numerosTeste = String(nicho.numeros_teste || '').split(/[,;\s]+/).map(chave).filter(Boolean);
      if (numerosTeste.includes(chave(meta.numero))) { s.liberado = true; log(meta.numero, 'modo teste: número de teste'); }
      else if (novo && semAcento(novo).includes(palavra)) { s.liberado = true; log(meta.numero, 'modo teste: número liberado'); }
      else {
        if (!novo) return { aguardarInput: true }; // entrada no bloco: espera a 1ª mensagem
        log(meta.numero, 'modo teste: fora do teste → fila da equipe');
        await paraAguardando(ctx, meta, nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila);
        return { parar: true };
      }
    }

    if (novo) s.pendentes = [...s.pendentes, novo].slice(-15);
    if (!s.pendentes.length) {
      if (!s.apresentou) {
        const sd = saudacao();
        const a = nicho.so_triagem && nicho.funil_qualifica
          ? (() => { const p = require.resolve('./funil.cjs'); delete require.cache[p]; return require(p); })().saudacaoQualifica({ nomeIA: assistente.nome || 'Júlia', empresa: assistente.empresa || '', saudacao: saudacao() })
          : nicho.so_triagem && nicho.funil_unico
          ? (() => { const p = require.resolve('./funil.cjs'); delete require.cache[p]; return require(p); })().saudacaoUnica({ nomeIA: assistente.nome || 'Júlia', empresa: assistente.empresa || '', saudacao: saudacao() })
          : nicho.so_triagem
          ? `Oi, ${sd}! 😊 Eu sou a ${assistente.nome || 'Júlia'}, assistente virtual${assistente.empresa ? ' da *' + assistente.empresa + '*' : ''}. Como posso te chamar?`
          : String(assistente.apresentacao || `Oi, ${sd}! 😊 Eu sou a ${assistente.nome || 'Júlia'}, assistente virtual${assistente.empresa ? ' da *' + assistente.empresa + '*' : ''}. Pra gente começar, me conta: ${nicho.sem_emprestimo ? 'você tem hoje algum financiamento de imóvel, de veículo, de máquinas ou capital de giro?' : 'você tem hoje algum financiamento de imóvel, de carro ou um empréstimo ativo?'}`);
        await enviar(a); s.apresentou = true; if (nicho.so_triagem && (nicho.funil_unico || nicho.funil_qualifica)) s.unico = true; s.historico.push({ role: 'assistant', content: a }); await salvar();
      }
      return { aguardarInput: true };
    }
    await salvar();
    if (!apiKey) { log(meta.numero, 'sem chave OpenAI no bloco Assistente'); return { aguardarInput: true }; }

    const bruto = s.pendentes.join('\n');

    // ── Modo "só triagem" (nicho.so_triagem): a IA só pergunta se tem financiamento/empréstimo,
    //    põe a etiqueta (Semi-Qualificado / DESQUALIFICADO) e entrega para a roleta, sem responder mais.
    // Fora do expediente (seg–sex 18h–08h, sáb após 12h, domingo) a Júlia atende sozinha, curta e direta.
    const noite = nicho.so_triagem && !hor().expediente();
    if (nicho.so_triagem && at.data?.id) {
      // O vendedor já escreveu nesta conversa → a Júlia não fala mais (a pausa também roda no tick de eventos).
      {
        const { data: humano } = await ctx.supabase.from('mensagens').select('id').eq('workspace_id', meta.workspaceId).eq('canal_id', meta.canalId).eq('numero', meta.numero)
          .eq('de', 'humano').gte('created_at', at.data.created_at).limit(1);
        if (humano?.length) {
          await ctx.supabase.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true }).eq('id', at.data.id);
          s.pendentes = []; await salvar();
          log(meta.numero, 'triagem: vendedor já respondeu → Júlia pausada');
          return { parar: true };
        }
      }
    }
    if (noite && !s.noite) { s.noite = true; log(meta.numero, 'fora do expediente: Júlia atende sozinha'); }
    // ── Funil rápido (Click/Aprove): nome → tem financiamento (Semi) → qual → dados (Qualificado).
    //    Desqualificado: etiqueta e encerra. Qualificado: de dia vai para a roleta; de noite a Júlia
    //    segue sozinha (análise e proposta) com o que o funil colheu.
    // Click/Aprove: a Júlia não simula nem manda proposta. Depois do funil, quem segue é o especialista.
    // ── Funil que QUALIFICA (nicho.funil_qualifica, Click/Aprove desde 14/12) ──
    //    apresenta + "financiamento ou empréstimo?" → empréstimo/não tem: DESQUALIFICADO e encerra;
    //    financiamento: Semi-Qualificado, explica a revisional e colhe tipo, banco, parcela, valor total e prazo
    //    → Qualificado → roleta. Semi parado 20 min → roleta (eventos.cjs). Sem saber o tipo, não vai à roleta.
    if (nicho.so_triagem && nicho.funil_qualifica && !s.funil_ok) {
      const fu = (() => { const p = require.resolve('./funil.cjs'); delete require.cache[p]; return require(p); })();
      s.unico = true;
      const nomeIA = assistente.nome || 'Júlia', empresa = assistente.empresa || '';
      if (/^\s*\[sistema\]/i.test(bruto)) {
        // Follow-up (eventos.cjs) para quem ainda não respondeu se é financiamento ou empréstimo.
        const lemb = bruto.match(/LEMBRETE (\d+) de (\d+)/i);
        s.pendentes = [];
        if (lemb && s.etq_qualif !== 'semi' && !s.encerrado) {
          let msg = '';
          if (s.funil?.tipo === 'emprestimo') {
            // EMPRÉSTIMO (18/12): o lembrete repete a pergunta do valor/parcela, não "carro ou casa".
            const nm = fu.primeiroNome ? fu.primeiroNome(s.funil?.nome || nomeContato) : '';
            msg = Number(lemb[1]) >= Number(lemb[2])
              ? `${nm ? nm + ', n' : 'N'}ão quero te encher 🙂 Quando quiser ver se dá pra baixar a parcela do seu empréstimo, é só me chamar aqui.`
              : `${nm ? nm + ', c' : 'C'}onseguiu ver minha mensagem? 😊 ${fu.perguntaEmprestimo(s.funil).replace(/^Entendi! /, '')}`;
          }
          else try { msg = await fu.lembreteTipo({ historico: s.historico, n: Number(lemb[1]), total: Number(lemb[2]), nomeCliente: s.funil?.nome || nomeContato }); } catch (e) { log(meta.numero, 'funil qualifica lembrete: ' + e.message); }
          if (!msg) msg = 'Conseguiu ver minha mensagem? 😊 Hoje você paga financiamento de carro ou de casa?';
          await enviar(msg);
          s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
          log(meta.numero, `funil qualifica: follow-up ${lemb[1]}/${lemb[2]}`);
        }
        await salvar();
        return { aguardarInput: true };
      }
      const anexo = /\[(?:img|file):/i.test(bruto);
      const textoIA = bruto.replace(/\[(?:img|file):[^\]\r\n]+\]/gi, '(mandou uma foto/arquivo)').slice(0, 1500);
      s.funil = s.funil || {};
      const fila = nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila;
      const fimDesq = async (motivo, texto) => {
        const msg = texto || 'Entendi! Aqui a gente trabalha só com revisão de financiamento, então não consigo te ajudar com esse caso. Obrigada pelo contato! 😊';
        await enviar(msg);
        s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
        s.etq_qualif = 'desq'; s.encerrado = true; s.desqualificado = motivo; s.pendentes = []; await salvar();
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'desq', log);
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, motivo === 'mcmv' ? 'mcmv' : 'sem_revisional', log);
        await encerrarDesqualificado(ctx, meta, log);
        log(meta.numero, 'funil qualifica: DESQUALIFICADO e encerrado: ' + motivo);
        return { parar: true };
      };
      const qualificar = async () => {
        const nome = s.funil.nome ? ', ' + s.funil.nome : '';
        const msg = noite
          ? `Perfeito${nome}, obrigada! 😊 Agora estamos fora do horário comercial, mas fica tranquilo: ${proximoDiaUtil()}, no primeiro horário, um especialista vai te chamar aqui pra seguir com a análise.`
          : `Perfeito${nome}, obrigada pelas informações! Um especialista já vai continuar com você aqui mesmo. 😊`;
        await enviar(msg);
        s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
        s.etq_qualif = 'qualif'; s.funil_ok = true; s.contrato_ativo = true; s.pendentes = [];
        const f0 = s.funil;
        const resumo = [f0.tipo, f0.banco && 'banco ' + f0.banco, f0.parcela && 'parcela ' + f0.parcela, f0.valor_financiado && 'financiado ' + f0.valor_financiado, f0.prazo && 'prazo ' + f0.prazo, f0.doc && 'mandou documento'].filter(Boolean).join(' · ');
        s.qualificado = { motivo: 'funil qualifica: qualificado' + (noite ? ' fora do horário' : ''), resumo, em: new Date().toISOString() };
        await salvar();
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'qualif', log);
        const vendedor = await paraAguardando(ctx, meta, fila, noite);
        log(meta.numero, `funil qualifica: QUALIFICADO → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'}: ${resumo}`);
        return { parar: true };
      };
      s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }].slice(-40);
      s.pendentes = [];

      // EMPRÉSTIMO (pedido do usuário em 18/12): pergunta o valor total e a parcela.
      //   parcela ≥ R$ 1.000 → Qualificado (roleta) · abaixo → DESQUALIFICADO e encerra.
      const faseEmprestimo = async () => {
        // CONSIGNADO / INSS / pensionista / servidor / CLT: juros já baixos → DESQUALIFICADO (usuário, 19/12).
        const desqConsignado = () => fimDesq('empréstimo consignado',
          'Entendi! Empréstimo consignado já tem juros bem baixos, então a revisão não compensa pra você. Obrigada pelo contato! 😊');
        if (fu.RE_CONSIGNADO.test(bruto)) return desqConsignado();
        // arquivo: a IA vê o nome (ex.: "extrato_emprestimo_consignado.pdf"), mas o arquivo sozinho não qualifica
        const textoE = bruto.replace(/\[(?:img|file):([^\]\r\n]+)\]/gi, (_, n) => `(mandou o arquivo ${String(n).split('/').pop()})`).slice(0, 1500);
        let r;
        try { r = await fu.passoEmprestimo({ apiKey, modelo: assistente.modelo || 'gpt-4.1', nomeIA, empresa, funil: s.funil, historico: s.historico.slice(0, -1), texto: textoE }); }
        catch (e) { log(meta.numero, 'funil empréstimo: ' + e.message); r = null; }
        if (r?.consignado) return desqConsignado();
        if (r?.financiamento) {
          // era financiamento: segue o funil normal (Semi + explicação)
          s.funil.tipo = r.financiamento; s.etq_qualif = 'semi'; s.semi_em = new Date().toISOString();
          etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'semi', log);
          for (const b of fu.EXPLICACAO) await enviar(b);
          s.funil.explicou = true;
          s.historico = [...s.historico, { role: 'assistant', content: fu.EXPLICACAO.join('\n\n') }].slice(-40);
          await salvar();
          log(meta.numero, 'funil empréstimo: na verdade é financiamento (' + r.financiamento + ') → Semi');
          return { aguardarInput: true };
        }
        if (r) { for (const k of ['valor_financiado', 'parcela', 'banco']) if (r[k]) s.funil[k] = r[k]; if (r.parcela && r.parcela_reais > 0) s.funil.parcela_reais = r.parcela_reais; }
        const parc = String(s.funil.parcela || '').trim();
        const p = parc && !/nao_sabe/i.test(parc) ? (Number(s.funil.parcela_reais) || fu.valorReais(parc)) : 0;
        if (p > 0) {
          log(meta.numero, `funil empréstimo: parcela R$ ${p} (total ${s.funil.valor_financiado || '?'})`);
          if (p >= fu.PARCELA_MIN_EMPRESTIMO) return qualificar();
          return fimDesq('empréstimo com parcela abaixo de R$ ' + fu.PARCELA_MIN_EMPRESTIMO,
            'Entendi! Pra empréstimo com essa parcela a revisão não compensa pra você, então não consigo te ajudar nesse caso. Obrigada pelo contato! 😊');
        }
        // não sabe a parcela nem "mais ou menos": DESQUALIFICADO (usuário, 18/12)
        let msg = r?.mensagem || fu.perguntaEmprestimo(s.funil);
        if (/nao_sabe/i.test(parc)) {
          if (s.funil.pediu_aprox) return fimDesq('empréstimo sem saber a parcela',
            'Entendi! Sem o valor da parcela não consigo seguir com a análise do seu empréstimo. Obrigada pelo contato! 😊');
          s.funil.pediu_aprox = true; delete s.funil.parcela;
          msg = 'Tranquilo! E mais ou menos, quanto fica a parcela por mês?';
        }
        await enviar(msg);
        s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
        await salvar();
        log(meta.numero, 'funil empréstimo: dados ' + JSON.stringify(s.funil));
        return { aguardarInput: true };
      };
      if (s.funil.tipo === 'emprestimo') {
        if (anexo) s.funil.doc = true; // no empréstimo, arquivo não qualifica sozinho: precisa da parcela (19/12)
        return faseEmprestimo();
      }

      // FASE 1: ainda não sabe se é financiamento.
      if (s.etq_qualif !== 'semi') {
        let tipo = anexo ? 'financiamento' : 'indefinido';
        // Já esperando e o texto é o mesmo (varredura de mensagens sem resposta): não chama a IA de novo.
        if (!anexo && s.reperguntas > 3 && s.esperaTexto === textoIA) return { aguardarInput: true };
        if (!anexo) {
          const ultima = [...s.historico].reverse().find((m) => m.role === 'assistant')?.content;
          try { tipo = await fu.classificarTipo({ apiKey, modelo: assistente.modelo_leve || assistente.modelo_reserva || 'gpt-4.1-mini', pergunta: s.apresentou ? ultima : null, resposta: textoIA }); }
          catch (e) { log(meta.numero, 'funil qualifica: ' + e.message); return { aguardarInput: true }; }
        }
        if (tipo === 'emprestimo') {
          s.apresentou = true; s.funil.tipo = 'emprestimo'; s.etq_qualif = 'emprestimo';
          log(meta.numero, 'funil qualifica: empréstimo → pergunta valor e parcela');
          return faseEmprestimo();
        }
        if (tipo === 'nao_tem') return fimDesq('não tem financiamento');
        if (tipo === 'indefinido') {
          let msg;
          if (!s.apresentou) msg = fu.saudacaoQualifica({ nomeIA, empresa, saudacao: saudacao() });
          else {
            s.reperguntas = (s.reperguntas || 0) + 1;
            if (s.reperguntas > 3) { s.esperaTexto = textoIA; await salvar(); log(meta.numero, 'funil qualifica: sem resposta do tipo, Júlia aguarda'); return { aguardarInput: true }; }
            try { msg = await fu.responderAntesDoTipo({ apiKey, modelo: assistente.modelo_reserva || 'gpt-4.1-mini', nomeIA, historico: s.historico.slice(0, -1), texto: textoIA }); } catch (e) { log(meta.numero, 'funil qualifica: ' + e.message); }
            if (!msg) msg = 'Me conta só uma coisinha: o seu contrato é de financiamento (veículo ou imóvel) ou empréstimo? 😊';
          }
          await enviar(msg); s.apresentou = true;
          s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
          await salvar();
          log(meta.numero, 'funil qualifica: pergunta do tipo');
          return { aguardarInput: true };
        }
        // É financiamento: Semi-Qualificado + explicação da revisional.
        s.apresentou = true; s.etq_qualif = 'semi'; s.semi_em = new Date().toISOString();
        if (['veiculo', 'imovel', 'maquinas'].includes(tipo)) s.funil.tipo = tipo;
        if (anexo) s.funil.doc = true;
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'semi', log);
        log(meta.numero, 'funil qualifica: Semi-Qualificado (' + tipo + ')');
        for (const b of fu.EXPLICACAO) await enviar(b);
        s.funil.explicou = true;
        s.historico = [...s.historico, { role: 'assistant', content: fu.EXPLICACAO.join('\n\n') }].slice(-40);
        await salvar();
        if (anexo) return qualificar();
      } else if (anexo) {
        s.funil.doc = true;
        return qualificar();
      }

      // FASE 2: colhe os dados, um por mensagem.
      let r;
      try { r = await fu.passoDados({ apiKey, modelo: assistente.modelo || 'gpt-4.1', nomeIA, empresa, funil: s.funil, historico: s.historico.slice(0, -1), texto: textoIA }); }
      catch (e) { log(meta.numero, 'funil qualifica: ' + e.message); r = null; }
      if (r) {
        if (r.emprestimo) {
          // revelou que é empréstimo: sai do Semi e vai para as perguntas do empréstimo (18/12)
          s.funil.tipo = 'emprestimo'; s.etq_qualif = 'emprestimo';
          for (const k of ['parcela', 'valor_financiado', 'banco']) if (r[k]) s.funil[k] = r[k];
          await salvar();
          log(meta.numero, 'funil qualifica: revelou empréstimo → pergunta valor e parcela');
          return faseEmprestimo();
        }
        if (r.mcmv) return fimDesq('mcmv');
        for (const k of ['tipo', 'banco', 'parcela', 'valor_financiado', 'prazo']) if (r[k]) s.funil[k] = r[k];
      }
      if (!fu.faltamDados(s.funil).length) return qualificar();
      let msg = r?.mensagem || fu.perguntaDoQueFalta(s.funil);
      // Logo depois da explicação, a pergunta abre com "Pra gente analisar o seu".
      if (s.funil.explicou) s.funil.perguntou = true;
      await enviar(msg);
      s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
      await salvar();
      log(meta.numero, 'funil qualifica: dados ' + JSON.stringify(s.funil));
      return { aguardarInput: true };
    }
    // ── Funil de UMA mensagem (nicho.funil_unico, Click/Aprove desde 11/12): saudação com "veículo, imóvel ou
    //    empréstimo?". Empréstimo / não tem → DESQUALIFICADO e encerra. O resto → consultora assume, sem mais perguntas.
    if (nicho.so_triagem && nicho.funil_unico && !s.funil_ok) {
      const fu = (() => { const p = require.resolve('./funil.cjs'); delete require.cache[p]; return require(p); })();
      s.unico = true;
      if (/^\s*\[sistema\]/i.test(bruto)) { s.pendentes = []; await salvar(); return { aguardarInput: true }; }
      const pergunta = fu.saudacaoUnica({ nomeIA: assistente.nome || 'Júlia', empresa: assistente.empresa || '', saudacao: saudacao() });
      const anexo = /\[(?:img|file):/i.test(bruto);
      let tipo = 'indefinido';
      if (!anexo) {
        const ultima = [...s.historico].reverse().find((m) => m.role === 'assistant')?.content;
        try { tipo = await fu.classificarTipo({ apiKey, modelo: assistente.modelo_leve || assistente.modelo_reserva || 'gpt-4.1-mini', pergunta: s.apresentou ? ultima : null, resposta: bruto.slice(0, 1500) }); }
        catch (e) { log(meta.numero, 'funil único: ' + e.message); }
      }
      s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }].slice(-40);
      // 1ª mensagem do cliente sem dizer o tipo: manda a pergunta (a única mensagem da Júlia) e espera.
      if (!s.apresentou && !anexo && tipo === 'indefinido') {
        await enviar(pergunta); s.apresentou = true;
        s.historico = [...s.historico, { role: 'assistant', content: pergunta }].slice(-40);
        s.pendentes = []; await salvar();
        log(meta.numero, 'funil único: pergunta enviada');
        return { aguardarInput: true };
      }
      s.apresentou = true; s.pendentes = [];
      s.funil = { ...(s.funil || {}), tipo: tipo === 'indefinido' ? (s.funil?.tipo || '') : tipo, ...(anexo ? { doc: true } : {}) };
      if (tipo === 'emprestimo' || tipo === 'nao_tem') {
        const msg = tipo === 'emprestimo'
          ? 'Entendi! Aqui a gente trabalha só com revisão de financiamento de veículo e imóvel, empréstimo não entra. Obrigada pelo contato! 😊'
          : 'Entendi! Aqui a gente trabalha só com revisão de financiamentos que você já tem. Obrigada pelo contato! 😊';
        await enviar(msg);
        s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
        s.etq_qualif = 'desq'; s.encerrado = true; s.desqualificado = tipo === 'emprestimo' ? 'empréstimo' : 'não tem financiamento'; await salvar();
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'desq', log);
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'sem_revisional', log);
        await encerrarDesqualificado(ctx, meta, log);
        log(meta.numero, 'funil único: DESQUALIFICADO e encerrado: ' + s.desqualificado);
        return { parar: true };
      }
      // Financiamento (ou resposta que a consultora precisa ver): passa sem mais perguntas.
      if (['veiculo', 'imovel', 'maquinas'].includes(tipo) || anexo) {
        s.etq_qualif = 'semi'; etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'semi', log);
      }
      if (noite) {
        const msg = `Obrigada! 😊 Agora estamos fora do horário comercial, mas fica tranquilo: ${proximoDiaUtil()}, no primeiro horário, uma consultora vai te chamar aqui.`;
        await enviar(msg);
        s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
      }
      s.funil_ok = true;
      s.qualificado = { motivo: 'funil único: ' + (tipo === 'indefinido' ? (anexo ? 'mandou arquivo' : 'resposta vaga') : tipo), resumo: JSON.stringify(s.funil).slice(0, 500), em: new Date().toISOString() };
      await salvar();
      const fila = nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila;
      const vendedor = await paraAguardando(ctx, meta, fila, noite);
      log(meta.numero, `funil único: ${tipo}${noite ? ' (fora do horário)' : ''} → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'}`);
      return { parar: true };
    }
    if (nicho.so_triagem && s.funil_ok) {
      // Conversa que já passou do funil (inclusive as que a versão antiga levou para a análise):
      // uma mensagem só avisando quem segue, e vai para Aguardando (de noite sem roleta).
      if (!s.qualificado) {
        const nome = s.funil?.nome ? ', ' + s.funil.nome : '';
        const msg = noite
          ? `Obrigada${nome}! 😊 Agora estamos fora do horário comercial, mas fica tranquilo: ${proximoDiaUtil()}, no primeiro horário, um especialista vai entrar em contato pra dar sequência e tirar todas as suas dúvidas.`
          : `Obrigada${nome}! Um especialista vai continuar com você aqui mesmo, em instantes. 😊`;
        await enviar(msg);
        s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }, { role: 'assistant', content: msg }].slice(-40);
        s.qualificado = { motivo: 'funil: qualificado (passou do funil)', resumo: JSON.stringify(s.funil || {}).slice(0, 500), em: new Date().toISOString() };
        const fila = nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila;
        s.pendentes = []; await salvar();
        const vendedor = await paraAguardando(ctx, meta, fila, noite);
        log(meta.numero, `funil: já qualificado → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'}`);
        return { parar: true };
      }
      s.pendentes = []; await salvar(); return { parar: true };
    }
    if (nicho.so_triagem) {
      const fu = (() => { const p = require.resolve('./funil.cjs'); delete require.cache[p]; return require(p); })();
      const anexo = /\[(?:img|file):/i.test(bruto);
      const textoFunil = bruto.replace(/\[(?:img|file):[^\]\r\n]+\]/gi, '(mandou uma foto/arquivo do contrato ou boleto)').slice(0, 1500);
      let r;
      try {
        r = await fu.passo({ apiKey, modelo: assistente.modelo || 'gpt-4.1', nomeIA: assistente.nome || 'Júlia', empresa: assistente.empresa || '', saudacao: saudacao(),
          funil: { ...(s.funil || {}), ...(nomeContato && !s.funil?.nome ? { nome_no_whatsapp: nomeContato } : {}) }, historico: s.historico, texto: textoFunil,
          noite, proximo: proximoDiaUtil() });
      } catch (e) { log(meta.numero, 'funil: ' + e.message); return { aguardarInput: true }; }
      s.funil = fu.juntar(s.funil, r);
      if (anexo) s.funil.doc = true;
      let decisao = fu.decidir(s.funil, r, noite);
      let msg = r.mensagem;
      if (r.acao === 'qualificar' && decisao === 'continuar') msg = fu.falta(s.funil);
      if (decisao === 'qualificar' && r.acao !== 'qualificar') msg = noite
        ? `Obrigada pelas informações${s.funil.nome ? ', ' + s.funil.nome : ''}! 😊 Agora estamos fora do horário comercial, mas fica tranquilo: ${proximoDiaUtil()}, no primeiro horário, um especialista vai entrar em contato pra dar sequência e tirar todas as suas dúvidas.`
        : `Perfeito${s.funil.nome ? ', ' + s.funil.nome : ''}! Obrigada pelas informações. Um especialista vai continuar com você aqui mesmo, em instantes. 😊`;
      if (decisao === 'desqualificar' && !msg) msg = `Entendi${s.funil.nome ? ', ' + s.funil.nome : ''}! Aqui a gente trabalha só com revisão de financiamento, empréstimo não entra. Obrigada pelo contato! 😊`;
      if (!msg) msg = 'Me conta mais um pouquinho pra eu te ajudar? 😊';
      // Tipo de financiamento confirmado: explica a revisional uma vez, antes da 1ª pergunta dos dados.
      const explicar = decisao !== 'desqualificar' && fu.prontoParaExplicar(s.funil) && !s.funil.explicou;
      if (explicar) { for (const b of fu.EXPLICACAO) await enviar(b); s.funil.explicou = true; }
      await enviar(msg);
      s.apresentou = true;
      s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }, ...(explicar ? [{ role: 'assistant', content: fu.EXPLICACAO.join('\n\n') }] : []), { role: 'assistant', content: msg }].slice(-40);
      s.pendentes = [];
      // Semi-Qualificado assim que disse que tem.
      if (s.funil.tem === 'sim' && !s.etq_qualif && decisao !== 'desqualificar') {
        s.etq_qualif = 'semi'; etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'semi', log); log(meta.numero, 'funil: etiqueta Semi-Qualificado');
      }
      await salvar();
      log(meta.numero, `funil: ${decisao} · ${JSON.stringify(s.funil)}`);
      if (decisao === 'desqualificar') {
        s.etq_qualif = 'desq'; s.encerrado = true; s.desqualificado = (r.motivo || 'fora do perfil').slice(0, 200); await salvar();
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'desq', log);
        const perfil = s.funil.mcmv === 'sim' ? 'mcmv' : etq().perfilDoMotivo(r.motivo);
        etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, perfil, log);
        await encerrarDesqualificado(ctx, meta, log);
        log(meta.numero, 'funil: DESQUALIFICADO e encerrado: ' + s.desqualificado);
        return { parar: true };
      }
      if (decisao !== 'qualificar') return { aguardarInput: true };
      s.etq_qualif = 'qualif'; s.funil_ok = true; s.contrato_ativo = true;
      if (s.funil.tipo === 'capital_giro') s.capital_giro = true;
      etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'qualif', log);
      const f0 = s.funil;
      const resumo = [f0.nome, f0.tipo + (f0.tipo === 'imovel' && f0.mcmv === 'nao' ? ' (não é MCMV)' : ''), f0.banco && 'banco ' + f0.banco,
        f0.valor_financiado && 'financiado ' + f0.valor_financiado, f0.parcela && 'parcela ' + f0.parcela, f0.prazo && 'prazo ' + f0.prazo,
        f0.pagas && 'pagas ' + f0.pagas, f0.atraso && 'atraso: ' + f0.atraso, f0.doc && 'mandou documento'].filter(Boolean).join(' · ');
      const fila = nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila;
      s.qualificado = { motivo: noite ? 'funil: qualificado fora do horário' : 'funil: qualificado', resumo, em: new Date().toISOString() }; await salvar();
      // De dia vai para a roleta; fora do horário fica em Aguardando (a roleta das 08h distribui).
      const vendedor = await paraAguardando(ctx, meta, fila, noite);
      log(meta.numero, `funil: QUALIFICADO${noite ? ' (fora do horário)' : ''} → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'} (${fila || 'sem fila'}): ${resumo}`);
      return { parar: true };
    }
    if (nicho.so_triagem && !noite && !s.funil_ok) {
      let tem = 'indefinido';
      if (s.contrato_ativo || s.doc_lido || s.ultima_analise || s.proposta) tem = 'sim';
      else if (/\[(?:img|file):/i.test(bruto)) tem = 'sim';
      else {
        const pergunta = [...s.historico].reverse().find((m) => m.role === 'assistant')?.content;
        try { tem = await classificarTriagem({ apiKey, modelo: assistente.modelo_reserva || 'gpt-4.1-mini', pergunta, resposta: bruto.slice(0, 1500), soFinanciamento: !!nicho.sem_emprestimo }); }
        catch (e) { log(meta.numero, 'triagem: ' + e.message); }
      }
      // 1ª mensagem do cliente (ainda sem a pergunta): se ela já não responde, manda a saudação com a pergunta e espera.
      if (!s.apresentou && tem === 'indefinido') {
        const sd = saudacao();
        const a = String(assistente.apresentacao || `Oi, ${sd}! 😊 Eu sou a ${assistente.nome || 'Júlia'}, assistente virtual${assistente.empresa ? ' da *' + assistente.empresa + '*' : ''}. Pra gente começar, me conta: ${nicho.sem_emprestimo ? 'você tem hoje algum financiamento de imóvel, de veículo, de máquinas ou capital de giro?' : 'você tem hoje algum financiamento de imóvel, de carro ou um empréstimo ativo?'}`);
        await enviar(a); s.apresentou = true;
        s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }, { role: 'assistant', content: a }].slice(-40);
        s.pendentes = []; await salvar();
        log(meta.numero, 'triagem: saudação com a pergunta');
        return { aguardarInput: true };
      }
      const fila = nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila;
      const chave = tem === 'sim' ? 'semi' : tem === 'nao' ? 'desq' : null;
      if (chave) { s.etq_qualif = chave; await etq().marcar(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, chave).catch((e) => log(meta.numero, 'etiqueta ' + chave + ': ' + e.message)); }
      s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }].slice(-40);
      s.pendentes = [];
      s.qualificado = { motivo: 'triagem: ' + tem, resumo: '', em: new Date().toISOString() };
      await salvar();
      const vendedor = await paraAguardando(ctx, meta, fila);
      log(meta.numero, `triagem: tem financiamento = ${tem}${chave ? ' · etiqueta ' + etq().ETQ[chave].nome : ''} → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'} (${fila || 'sem fila'})`);
      return { parar: true };
    }
    const arquivosDaVez = [...bruto.matchAll(/\[(?:img|file):([^\]\r\n]+)\]/gi)].map((m) => m[1].trim());
    try {
      let entrada = bruto, imagens = [];
      try { const m = await require('../claro-prime-v2/midia.cjs').preparar(bruto, { dir: ctx.AUDIOS_DIR, apiKey }); entrada = m.texto || bruto; imagens = m.imagens || []; } catch (e) { log(meta.numero, 'mídia: ' + e.message); }

      // Avisos do sistema (aceite/recusa no link, vindos de eventos.cjs).
      if (/\[sistema\][^\n]*ACEITOU/i.test(bruto)) s.decisao = 'aceita';
      else if (/\[sistema\][^\n]*RECUSOU/i.test(bruto)) s.decisao = 'recusada';

      // Documento do contrato (foto/PDF/boleto): leitura separada, com formato fixo.
      // Na etapa de documentos o arquivo vai direto para a IA ver qual documento é.
      let leitura = null;
      if (s.fase !== 'documentos') {
        try { delete require.cache[require.resolve('./contrato.cjs')]; leitura = await require('./contrato.cjs').lerContrato({ texto: bruto, dir: ctx.AUDIOS_DIR, apiKey, modelo: assistente.modelo }); }
        catch (e) { log(meta.numero, 'leitura do contrato: ' + e.message); }
      }
      let avisoLeitura = '';
      if (leitura) {
        if (leitura.ok) {
          // várias fotos do mesmo contrato: o que já foi lido fica, o novo completa
          s.contrato = { ...(s.contrato || {}), ...leitura.dados };
          s.cliente = { ...(s.cliente || {}), ...Object.fromEntries(Object.entries(leitura.cliente || {}).filter(([, v]) => v)) };
          imagens = [];
          s.doc_lido = true;
          const outrosTxt = leitura.outros?.length ? ` Os outros arquivos não são o contrato do financiamento (${leitura.outros.map((o) => o.o_que_e || o.arquivo).join('; ')}): ignore, não comente a não ser que ajude.` : '';
          avisoLeitura = `[o sistema leu o documento (${leitura.descricao || leitura.documento}): ${JSON.stringify(leitura.dados)}${leitura.observacoes ? ' · obs.: ' + leitura.observacoes : ''}.${outrosTxt} Use esses dados: NÃO pergunte ao cliente nada que já está aqui. Comente em 1 frase o que viu e simule (analisar_contrato) já; se faltar algo essencial, pergunte só isso.]`;
          log(meta.numero, 'contrato lido: ' + JSON.stringify(leitura.dados) + (leitura.outros?.length ? ' · ignorados: ' + JSON.stringify(leitura.outros) : ''));
        } else {
          s.leitura_falhou = (s.leitura_falhou || 0) + 1;
          const oque = (leitura.outros || []).map((o) => o.o_que_e).filter(Boolean).join('; ');
          const qual = leitura.motivo === 'nao_e_contrato' ? `o arquivo enviado não é o contrato do financiamento${oque ? ' (é: ' + oque + ')' : ''}` : 'não deu para ler os números do documento';
          avisoLeitura = s.leitura_falhou === 1
            ? `[${qual}. Diga isso numa frase natural, sem drama, e numa mensagem só peça a página do contrato com os valores OU, se for mais fácil, os dados que faltam (valor financiado, em quantas parcelas, valor da parcela, quantas já pagou). Não repita esse pedido depois.]`
            : `[${qual}. Não peça documento de novo: siga com o que o cliente já disse e chame analisar_contrato com o que tiver.]`;
          log(meta.numero, 'leitura sem contrato: ' + JSON.stringify(leitura.outros || leitura.motivo));
        }
      }

      const cfg = await api(meta.workspaceId, 'config');
      if (!cfg.ok) { log(meta.numero, 'config revisional: ' + cfg.erro); throw new Error(cfg.erro); }

      const memoria = [
        s.funil ? `Funil de entrada (já perguntado; use, não pergunte de novo — siga para os dados que faltam e a simulação): ${JSON.stringify(s.funil)}` : '',
        s.contrato ? `Contrato lido / dados já levantados (use, não pergunte de novo): ${JSON.stringify(s.contrato)}` : '',
        s.cliente ? `Cliente no contrato: ${JSON.stringify(s.cliente)}` : '',
        nomeContato ? `Nome no WhatsApp: ${nomeContato}` : '',
        s.ultima_analise ? `Última análise: ${s.ultima_analise}` : '',
        s.proposta ? `Proposta enviada: nº ${s.proposta.numero}, link ${s.proposta.link}, vale até ${s.proposta.valida_ate}` : '',
        s.decisao ? `Decisão do cliente no link: ${s.decisao.toUpperCase()}` : '',
        s.fase === 'documentos' ? `ETAPA DE DOCUMENTOS. Situação: ${JSON.stringify((s.documentos || []).map((d) => ({ documento: d.nome, situacao: d.situacao || 'falta', obs: d.obs || undefined })))}` : '',
      ].filter(Boolean).join('\n');
      const textoUsuario = [entrada, avisoLeitura].filter(Boolean).join('\n');
      const conteudo = imagens.length ? [{ type: 'text', text: textoUsuario || '(o cliente mandou uma imagem)' }, ...imagens.slice(0, 3).map((u) => ({ type: 'image_url', image_url: { url: u } }))] : textoUsuario;
      const msgs = [{ role: 'system', content: instrucoes(assistente, nicho, cfg) + (memoria ? '\n\nMEMÓRIA DA CONVERSA:\n' + memoria : '') }, ...s.historico.slice(-30), { role: 'user', content: conteudo }];
      const modelo = assistente.modelo || 'gpt-4.1', reserva = assistente.modelo_reserva || 'gpt-4.1-mini';
      const saida = { humano: null, resumo: '', desqualificado: null, encerrar: null }; let resposta = ''; const textoJunto = [];
      // Aviso de recusa: primeiro entender o motivo (sem passar nem encerrar nesta resposta).
      const avisoRecusa = /\[sistema\][^\n]*RECUSOU/i.test(bruto);
      const avisoAceite = /\[sistema\][^\n]*ACEITOU/i.test(bruto);
      const ferramentas = avisoRecusa ? FERRAMENTAS.filter((t) => !['passar_para_vendedor', 'encerrar', 'nao_qualificado'].includes(t.function.name)) : FERRAMENTAS;
      if (avisoRecusa) msgs.push({ role: 'system', content: 'Agora: o cliente acabou de recusar no link. Pergunte com leveza o que pesou (se ele não escreveu o motivo) ou responda ao motivo que ele escreveu. Não se despeça e não fale em passar para especialista nesta mensagem.' });
      if (s.pediu_dados && !s.ultima_analise && !/^\[sistema\]/i.test(bruto.trim())) msgs.push({ role: 'system', content: 'Você JÁ pediu os dados do contrato. Com esta resposta do cliente, chame analisar_contrato AGORA com o que tiver (o sistema estima o que faltar, basta a parcela ou o valor financiado). NÃO peça nenhum dado de novo, nem "só mais duas informações". Só se ele não disse nem a parcela nem o valor financiado, pergunte apenas a parcela.' });
      if (!s.contrato_ativo && !s.doc_lido && !s.ultima_analise && !s.proposta && !/^\[sistema\]/i.test(bruto.trim())) msgs.push({ role: 'system', content: 'FUNIL: o cliente ainda não confirmou que TEM um financiamento/empréstimo ativo. Se a mensagem dele diz que não tem, que quer fazer/pegar financiamento ou empréstimo, comprar casa/carro, ou fala de consórcio → chame nao_qualificado (etiqueta nao_tem_revisional) AGORA, com uma mensagem curta, sem pergunta, dizendo que aqui é só revisão de contrato que a pessoa já tem. Se ele respondeu "sim", "tenho" ou falou do financiamento/empréstimo dele (ex.: "minha moto no BV", "o do carro"), isso JÁ É a confirmação: chame tem_financiamento e NÃO pergunte de novo se ele tem ou se está pagando; siga para o tipo (se faltar) ou para os dados. Só se ele ainda não disse nada sobre isso, pergunte.' });
      if (avisoAceite) msgs.push({ role: 'system', content: 'Agora: o cliente acabou de ACEITAR no link. Comemore numa mensagem curta, diga que um especialista da equipe vai chamar ele aqui agora para seguir com o contrato, e chame passar_para_vendedor.' });
      if (/\[sistema\][^\n]*VENCEU/i.test(bruto)) msgs.push({ role: 'system', content: 'Agora: a proposta venceu sem o cliente decidir. Retome a conversa de forma leve, lembre quanto ele economiza por mês e ofereça uma proposta nova (enviar_proposta com novo=true) para ele aceitar.' });
      if (nicho.sem_emprestimo) msgs.push({ role: 'system', content: 'REGRA DO ESCRITÓRIO (vale acima do roteiro): atendemos FINANCIAMENTO já contratado (imóvel, veículo: carro, moto, caminhão; máquinas rurais/equipamentos: use tipo veiculo) e CAPITAL DE GIRO de empresa (chame tem_financiamento com tipo capital_giro; não simule, passe ao especialista). EMPRÉSTIMO de pessoa física (pessoal, consignado, INSS, CLT, servidor, empréstimo normal no banco) NÃO é atendido: se o cliente só tem esse, diga numa mensagem curta e gentil, sem pergunta, que no momento o escritório trabalha com revisão de financiamento e capital de giro, e chame nao_qualificado (etiqueta nao_tem_revisional). Nunca pergunte ao cliente se ele tem empréstimo.' });
      if (noite) msgs.push({ role: 'system', content: 'ESTILO AGORA (vale acima de tudo): seja breve como uma pessoa no WhatsApp. Cada mensagem com 1 ou 2 frases curtas e no máximo UMA pergunta. Sem listas, sem tópicos, sem explicação longa, sem repetir o que o cliente já sabe. Para pedir os dados do contrato, pergunte de forma simples numa frase só (ex.: "Me fala o valor da parcela, quantas são no total e quantas você já pagou?"). Ao mostrar a simulação, só o essencial: parcela hoje → parcela revisada e quanto ele economiza, em até 3 linhas. Objetivo: descobrir rápido se dá revisional, mostrar o ganho e conseguir o aceite da proposta.' });
      const CAMPOS = Object.keys(DADOS_CONTRATO);
      const guardar = (a) => { s.contrato = { ...(s.contrato || {}), ...Object.fromEntries(CAMPOS.filter((x) => a[x] !== undefined && a[x] !== null && a[x] !== '').map((x) => [x, a[x]])) }; };

      for (let volta = 0; volta < 10; volta++) {
        let m;
        try { m = await chamarIA({ apiKey, modelo, mensagens: msgs, ferramentas }); }
        catch (e) { if (e.status === 401 || e.codigo === 'insufficient_quota') throw e; log(meta.numero, 'modelo principal falhou, usando reserva: ' + e.message); m = await chamarIA({ apiKey, modelo: reserva, mensagens: msgs, ferramentas }); }
        msgs.push(m);
        if (!m.tool_calls?.length) { resposta = String(m.content || '').trim(); break; }
        if (String(m.content || '').trim()) textoJunto.push(String(m.content).trim()); // texto escrito junto da ferramenta
        for (const tc of m.tool_calls) {
          let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
          let r, faltaDado; const fn = tc.function.name;
          if (fn === 'analisar_contrato' || fn === 'enviar_proposta') guardar(args);
          const minima = (fn === 'analisar_contrato' || fn === 'enviar_proposta') ? parcelaMinima(nicho, s.contrato?.tipo) : 0;
          if (fn === 'analisar_contrato' && args.contrato_ativo === true) s.contrato_ativo = true;
          if (nicho.sem_emprestimo && fn === 'tem_financiamento' && args.tipo === 'capital_giro') {
            // Capital de giro de empresa: atende, mas sem simulação (a conta do sistema é de pessoa física).
            s.contrato_ativo = true; s.capital_giro = true;
            r = { ok: true, aviso: 'Capital de giro é atendido, mas NÃO se simula aqui. Numa mensagem curta, diga que um especialista vai analisar o contrato de capital de giro com ele e chame passar_para_vendedor com o resumo (banco, valor da parcela e o que ele contou).' };
          } else if (nicho.sem_emprestimo && s.capital_giro && (fn === 'analisar_contrato' || fn === 'enviar_proposta')) {
            r = { ok: false, erro: 'Capital de giro não se simula aqui. Diga que um especialista vai analisar o contrato com ele e chame passar_para_vendedor com o resumo.' };
          } else if (nicho.sem_emprestimo && (fn === 'analisar_contrato' || fn === 'enviar_proposta' || fn === 'tem_financiamento') && (s.contrato?.tipo === 'emprestimo' || args.tipo === 'emprestimo')) {
            // Click/Aprove: empréstimo de pessoa física (pessoal, consignado, CLT, INSS) não é atendido.
            delete s.contrato_ativo;
            r = { ok: false, erro: 'Empréstimo de pessoa física (pessoal, consignado, CLT, INSS) não é atendido. Se for CAPITAL DE GIRO de empresa, chame tem_financiamento com tipo capital_giro. Se não for: não simule; numa mensagem curta e gentil, sem pergunta, diga que no momento o escritório trabalha com revisão de financiamento (imóvel, veículo, máquinas) e capital de giro, e chame nao_qualificado com etiqueta nao_tem_revisional.' };
          } else if ((fn === 'analisar_contrato' || fn === 'enviar_proposta') && !s.contrato_ativo && !s.doc_lido && !s.ultima_analise) {
            // Revisão é só para contrato que JÁ EXISTE: quem quer financiamento novo não é cliente.
            r = { ok: false, erro: 'Não simule: o cliente não deixou claro que JÁ TEM um financiamento/empréstimo ativo pagando parcelas. Se ele quer contratar um financiamento novo, comprar imóvel/carro, tem consórcio ou só está pesquisando crédito: explique com gentileza e bem claro que o escritório NÃO faz financiamento, só revisa contrato que a pessoa já tem e está pagando, e chame nao_qualificado (etiqueta nao_tem_revisional). Se não ficou claro, pergunte direto se ele já tem o financiamento e está pagando as parcelas.' };
          } else if ((fn === 'analisar_contrato' || fn === 'enviar_proposta') && s.contrato?.tipo === 'imovel' && Number(s.contrato?.atrasadas) > 0) {
            r = { ok: false, erro: 'Imóvel com parcela em atraso: o escritório não atende. Explique com gentileza e chame nao_qualificado.' };
          } else if (minima && Number(s.contrato?.parcela_atual) > 0 && Number(s.contrato.parcela_atual) < minima) {
            r = { ok: false, erro: `Parcela abaixo do mínimo que o escritório trabalha para esse tipo (mínimo ${minima.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Não simule: explique com gentileza que com uma parcela desse valor a revisão não compensa para ele, e chame nao_qualificado.` };
          } else if (fn === 'analisar_contrato' && !s.pediu_dados && (faltaDado = ['valor_financiado', 'prazo', 'parcela_atual', 'pagas'].filter((x) => !(Number(s.contrato?.[x]) > 0) && !(x === 'pagas' && (Number(s.contrato?.pagas) === 0 || s.contrato?.data_contrato)))).length) {
            // Primeiro pede ao cliente o que falta (uma vez só); com a resposta, simula com o que tiver.
            s.pediu_dados = true;
            const nomes = { valor_financiado: 'valor total financiado', prazo: 'em quantas parcelas foi o financiamento', parcela_atual: 'valor da parcela', pagas: 'quantas parcelas já pagou' };
            r = { ok: false, erro: `Ainda não simule. Peça ao cliente, numa mensagem só (curta, pode ser em lista), o que falta: ${faltaDado.map((x) => nomes[x]).join(', ')}. Diga que é para calcular os juros que ele está pagando. Quando ele responder, chame analisar_contrato com o que tiver, mesmo que ele não saiba algum.` };
          } else if (fn === 'analisar_contrato') {
            r = await api(meta.workspaceId, 'simular', { ...(s.contrato || {}) });
            if (r.ok) { s.ultima_analise = `parcela ${r.parcela_atual} → ${r.parcela_revisada}, taxa ${r.taxa_do_contrato} x média ${r.taxa_media_banco_central}, economia ${r.economia_nas_parcelas_que_faltam || r.economia_total}`; log(meta.numero, 'análise: ' + s.ultima_analise); }
          } else if (fn === 'enviar_proposta') {
            const cpf = so(args.cpf || s.cliente?.cpf);
            r = await api(meta.workspaceId, 'enviar_proposta', { ...(s.contrato || {}), consultor_nome: assistente.nome ? `${assistente.nome} (IA)` : 'Vendedora IA', cliente: { nome: args.nome || s.cliente?.nome || nomeContato, telefone: so(meta.numero), documento: cpf }, novo: args.novo === true });
            if (r.ok) {
              s.proposta = { id: r.proposta_id, numero: r.numero, link: r.link, valida_ate: r.valida_ate }; log(meta.numero, `proposta ${r.numero} ${r.ja_existia ? '(a mesma)' : 'criada'} — ${r.parcela_revisada}`);
              delete s.decisao;
              r = { ...r, aviso: 'Mande o link, diga que nele ele vê tudo e pode aceitar ou recusar, e que você fica aqui. NÃO passe para o vendedor agora: espere a decisão.' };
            }
          } else if (fn === 'tem_financiamento') {
            s.contrato_ativo = true;
            r = { ok: true, aviso: 'Anotado. Continue: pergunte o tipo (se faltar) ou peça os dados/contrato. Não comente esta marcação.' };
          } else if (fn === 'consultar_propostas') {
            r = await api(meta.workspaceId, 'status', { telefone: so(meta.numero) });
            const ult = r.ok && r.propostas?.[0];
            if (ult && ['aceita', 'recusada'].includes(ult.status)) s.decisao = ult.status;
          } else if (fn === 'pedir_documentos') {
            if (s.fase !== 'documentos') { s.fase = 'documentos'; s.documentos = listaDocumentos(nicho, s.contrato?.tipo).map((nome) => ({ nome })); log(meta.numero, 'etapa de documentos'); }
            r = { ok: true, documentos: s.documentos.map((d) => ({ documento: d.nome, situacao: d.situacao || 'falta' })), aviso: 'Peça aos poucos (1 ou 2 por mensagem), começando pelos que faltam.' };
          } else if (fn === 'registrar_documento') {
            s.documentos ||= [];
            const alvo = semAcento(args.documento);
            let d = s.documentos.find((x) => semAcento(x.nome) === alvo) || s.documentos.find((x) => semAcento(x.nome).includes(alvo) || alvo.includes(semAcento(x.nome).split(' (')[0]));
            if (!d) { d = { nome: String(args.documento).slice(0, 80) }; s.documentos.push(d); }
            d.situacao = args.situacao === 'nao_tem' ? 'nao_tem' : 'recebido'; d.obs = args.obs ? String(args.obs).slice(0, 120) : undefined;
            if (d.situacao === 'recebido') { const n = await guardarNaPasta(ctx, meta.workspaceId, s.proposta?.id, d.nome, arquivosDaVez, s); if (n) log(meta.numero, `${n} arquivo(s) na pasta da venda`); }
            const faltam = s.documentos.filter((x) => !x.situacao).map((x) => x.nome);
            r = { ok: true, faltam, completo: !faltam.length, aviso: faltam.length ? 'Diga o que chegou e peça o próximo.' : 'Todos os documentos resolvidos: avise o cliente e chame passar_para_vendedor.' };
            log(meta.numero, `documento ${d.situacao}: ${d.nome}`);
          }
          else if (fn === 'passar_para_vendedor' || fn === 'chamar_humano') { saida.humano = args.motivo || 'lead qualificado'; saida.resumo = args.resumo || ''; r = { ok: true, aviso: 'Feito. Na sua resposta, diga de forma natural que um especialista da equipe vai chamar ele aqui para dar sequência.' }; }
          else if (fn === 'nao_qualificado') { saida.desqualificado = args.motivo || 'fora do perfil'; saida.etiqueta = args.etiqueta === 'minha_casa_minha_vida' ? 'mcmv' : etq().perfilDoMotivo(args.motivo, args.etiqueta); r = { ok: true, aviso: 'Feito. Despeça-se com gentileza na sua resposta.' }; }
          else if (fn === 'encerrar') { saida.encerrar = args.motivo || 'despedida'; saida.etiqueta = args.etiqueta === 'nao_tem_revisional' ? 'sem_revisional' : args.etiqueta === 'recusou' ? 'recusada' : 'curioso'; r = { ok: true }; }
          else r = { ok: false, erro: 'ferramenta desconhecida' };
          msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r).slice(0, 12000) });
        }
      }
      // Aceitou (aviso do link ou confirmado no chat) → Aguardando, sempre.
      if ((avisoAceite || s.decisao === 'aceita') && !saida.humano) { saida.humano = 'proposta aceita'; saida.resumo ||= `Aceitou a proposta ${s.proposta?.numero || ''}. ${s.ultima_analise || ''}`.trim(); }
      {
        const antes = textoJunto.filter((t) => !resposta.includes(t));
        const terminal = saida.humano || saida.encerrar || saida.desqualificado;
        // Ferramenta final com o texto já escrito junto: vale esse texto (evita despedida dupla).
        if (antes.length) resposta = terminal ? antes.join('\n\n') : [...antes, resposta].filter(Boolean).join('\n\n');
      }
      // Despediu sem ferramenta: não deixa a conversa presa com a IA.
      if (!saida.humano && !saida.encerrar && !saida.desqualificado && /encerr|boa sorte|até mais|tchau|qualquer coisa,? (é só|só) chamar/i.test(resposta) && /n[aã]o quero|obrigad|deixa pra l[aá]|sem interesse|tchau/i.test(bruto)) {
        saida.encerrar = 'despedida';
        log(meta.numero, 'despedida sem ferramenta → ' + (saida.humano ? 'Aguardando' : 'encerrar'));
      }
      // Recusou o caso (MCMV / imóvel em atraso / fora do perfil) sem chamar a ferramenta.
      if (!saida.humano && !saida.encerrar && !saida.desqualificado && !s.ultima_analise && !/\?\s*$/.test(resposta) && /s[oó] (trabalha(mos)?|revisa(mos)?|atende(mos)?|faz(emos)?)[^\n]{0,120}(j[aá] tem|est[aá] pagando|ativo)|n[aã]o (fazemos|faz|trabalhamos com) (financiamento|empr[eé]stimo) novo/i.test(resposta)) {
        saida.desqualificado = 'não tem financiamento ativo (resposta da IA)'; saida.etiqueta = 'sem_revisional';
        log(meta.numero, 'sem financiamento ativo, sem ferramenta → não qualificado');
      }
      if (!saida.humano && !saida.encerrar && !saida.desqualificado && !resposta.includes('?') && /(n[aã]o (conseguimos|consegue|consigo|trabalha(mos)?|atende(mos)?|pega(mos)?|assume|assumir)[^.\n]{0,60}(revis|caso|contrato|financiamento|esse tipo))|infelizmente[^.\n]{0,80}n[aã]o (d[aá]|consegu|trabalh|atend|compens)|revis[aã]o n[aã]o compensa/i.test(resposta)) {
        saida.desqualificado = 'fora do perfil (resposta da IA)';
        log(meta.numero, 'recusou o caso sem ferramenta → não qualificado');
      }
      resposta = resposta.replace(/\b([Oo])brigado\b/g, '$1brigada');
      resposta = resposta.replace(/\n*\s*Vou (encerrar|finalizar) (o|seu )?(atendimento )?(por )?aqui[^\n]*$/gim, '').trim();
      if (!resposta && saida.humano) resposta = 'Vou deixar seu atendimento com um dos nossos especialistas, ele já te chama aqui pra dar sequência.';
      if (!resposta && !saida.humano && !saida.encerrar && !saida.desqualificado) resposta = 'Opa, me perdi aqui. Pode me mandar de novo?';

      if (!s.ultima_analise && /valor (total )?(financiado|que (você )?(pegou|financiou))|quantas parcelas|em quantas (vezes|parcelas)/i.test(resposta)) s.pediu_dados = true;
      const partes = resposta.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const blocos = []; let atual = '';
      for (const p of partes) { if ((atual + '\n\n' + p).length > 700 && atual) { blocos.push(atual); atual = p; } else atual = atual ? atual + '\n\n' + p : p; }
      if (atual) blocos.push(atual);
      for (const b of blocos) await enviar(b);
      s.apresentou = true;
      s.historico = [...s.historico, { role: 'user', content: (leitura ? '[documento enviado] ' : imagens.length ? '[imagem enviada] ' : '') + [bruto.slice(0, 2000), avisoLeitura].filter(Boolean).join('\n') }, ...(resposta ? [{ role: 'assistant', content: resposta.slice(0, 3000) }] : [])].slice(-40);
      s.pendentes = []; delete s.erro; delete s.falhas;
      await salvar();

      // Etiquetas para o vendedor bater o olho (perfil e etapa).
      {
        let chave = saida.etiqueta || (saida.desqualificado ? etq().perfilDoMotivo(saida.desqualificado) : saida.encerrar ? (s.proposta ? null : 'curioso') : null);
        if (saida.humano && (avisoAceite || s.decisao === 'aceita')) chave = 'aceita';
        if (chave === 'recusada' && !s.proposta) chave = 'curioso';
        if (avisoRecusa && !chave) chave = 'recusada';
        if (chave) { etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, chave, log); log(meta.numero, 'etiqueta: ' + etq().ETQ[chave].nome); }
        // Qualificação: tem financiamento/empréstimo → Semi-Qualificado; sem nada para revisar → DESQUALIFICADO.
        const qualif = saida.desqualificado ? 'desq' : (s.contrato_ativo || s.doc_lido || s.ultima_analise) ? 'semi' : null;
        if (qualif && s.etq_qualif !== qualif && !(qualif === 'semi' && s.etq_qualif === 'qualif')) {
          s.etq_qualif = qualif; await salvar();
          etq().marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, qualif, log); log(meta.numero, 'etiqueta: ' + etq().ETQ[qualif].nome);
        }
      }

      if (saida.humano) {
        // Lead qualificado → roleta de distribuição (ou "Aguardando") na fila do fluxo.
        const fila = nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila;
        s.qualificado = { motivo: String(saida.humano).slice(0, 200), resumo: String(saida.resumo || '').slice(0, 600), em: new Date().toISOString() };
        await salvar();
        // Fora do expediente o lead fica em Aguardando (sem sortear vendedor) até a equipe chegar.
        const vendedor = await paraAguardando(ctx, meta, fila, s.noite && !hor().expediente());
        log(meta.numero, `lead qualificado → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'} (${fila || 'sem fila'}): ${s.qualificado.motivo} | ${s.qualificado.resumo}`);
        return { parar: true };
      }
      if (saida.desqualificado) {
        s.encerrado = true; s.desqualificado = String(saida.desqualificado).slice(0, 200); await salvar();
        log(meta.numero, 'não qualificado: ' + s.desqualificado);
        await encerrarDesqualificado(ctx, meta, log);
        return { parar: true };
      }
      if (saida.encerrar) {
        s.encerrado = true; await salvar();
        try { await require(path.join(__dirname, '../universal-v1/finalizar-conversa.cjs')).finalizarConversa(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero); } catch (e) { log(meta.numero, 'finalizar: ' + e.message); }
        return { parar: true };
      }
      return { aguardarInput: true };
    } catch (e) {
      console.error('[RevisionalIA]', meta.numero, e.stack || e.message);
      s.erro = String(e.message).slice(0, 150); s.falhas = (s.falhas || 0) + 1;
      if (s.falhas === 2) { try { await enviar('Tive uma instabilidade aqui, mas guardei sua mensagem. Já te respondo! 😊'); } catch {} }
      try { await salvar(); } catch {}
      return { aguardarInput: true };
    }
  };
  processar.__teste = { instrucoes, FERRAMENTAS, api };
  return processar;
};
