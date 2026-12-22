'use strict';
try { const m = require.resolve('../ia-modelo.cjs'); delete require.cache[m]; require(m).instalar(); } catch (e) { console.error('[IA modelo]', e.message); }
// ═══════════════════════════════════════════════════════════════════════
// Vendedora IA de energia solar — integração "solar_sistema" do bloco Nicho.
// Conversa no WhatsApp, lê a conta de luz (foto ou texto), calcula o sistema
// pela API /api/solar/agente (kit, tabela R$/Wp, tarifa e financiamento do
// CRM Solar do workspace), manda a proposta com link, registra aceite/recusa,
// pede a visita técnica e chama um humano quando precisa.
// A IA nunca inventa números: geração, preço, economia e parcelas vêm da API.
// Recarregado a quente pela loja-ia (services/loja-ia/atendimento.cjs).
// ═══════════════════════════════════════════════════════════════════════
const path = require('node:path');

const API = (process.env.LOJA_API_URL || 'https://app.wolfgyn.com.br').replace(/\/+$/, '');
const SEGREDO = () => String(process.env.WOLF_INTERNAL_API_SECRET || process.env.WOLF_SIGNATURE_PROXY_SECRET || '');
const KEY = '__solar_ia';
const ler = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v || {}; } catch { return {}; } };
const so = (v) => String(v || '').replace(/\D/g, '');

async function api(workspaceId, acao, dados = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(API + '/api/solar/agente', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() },
      body: JSON.stringify({ workspaceId, acao, ...dados }),
    });
    return await r.json().catch(() => ({ ok: false, erro: 'resposta inválida (' + r.status + ')' }));
  } catch (e) { return { ok: false, erro: 'sistema indisponível: ' + e.message }; }
  finally { clearTimeout(t); }
}

const DADOS_SISTEMA = {
  consumo_kwh: { type: 'number', description: 'consumo MÉDIO mensal em kWh (média do histórico da conta, se tiver)' },
  conta_valor: { type: 'number', description: 'valor médio da conta em R$ (use só se não souber o consumo em kWh)' },
  tarifa: { type: 'number', description: 'R$/kWh com impostos, se a conta mostrar (valor total ÷ kWh). Opcional.' },
  uf: { type: 'string', description: 'sigla do estado da instalação, ex.: GO' },
  cidade: { type: 'string' },
  ligacao: { type: 'string', enum: ['mono', 'bi', 'tri'], description: 'tipo de ligação/fornecimento (monofásico, bifásico, trifásico), está na conta' },
  telhado: { type: 'string', enum: ['ceramico', 'fibrocimento', 'metalico', 'laje', 'solo'] },
  aumento_pct: { type: 'number', description: 'aumento de consumo previsto em % (ex.: vai comprar ar-condicionado). Opcional.' },
  inversor_tipo: { type: 'string', enum: ['string', 'micro'], description: 'só mande "micro" se o cliente pedir microinversor ou o telhado exigir; senão deixe vazio' },
  linha: { type: 'string', description: 'PROMO-PRIMEIRO. Linha de equipamento: para a PROMOÇÃO mande a linha que veio em promocao.linha (junto com paineis). Para a tabela normal deixe vazio. Outra marca só se o cliente pedir.' },
  paineis: { type: 'number', description: 'quantidade de painéis do kit. Mande SÓ para o kit da promoção (promocao.paineis) ou se o cliente pedir uma quantidade; senão deixe vazio (o sistema calcula pelo consumo)' },
};
const FERRAMENTAS = [
  { name: 'simular_sistema', description: 'Calcula o sistema solar ideal para o cliente: painéis, inversor, potência, geração, conta antes/depois, economia por mês/ano/25 anos, investimento, retorno e parcelas do financiamento. Use assim que tiver o consumo (ou o valor da conta) e o estado. Não grava nada.', parameters: { type: 'object', properties: { ...DADOS_SISTEMA, nome_cliente: { type: 'string', description: 'nome do cliente. SEMPRE mande se ele já disse o nome em qualquer mensagem.' } }, required: ['uf'] } },
  { name: 'enviar_proposta', description: 'Gera ou ATUALIZA a proposta do cliente no sistema e devolve o link para ele ver tudo e aprovar (cada cliente tem UMA proposta aberta; mandar de novo atualiza a mesma). Use quando o cliente quiser a proposta / gostar da simulação, ou para refazer com outros dados. O telefone é preenchido sozinho.', parameters: { type: 'object', properties: { nome: { type: 'string', description: 'nome do cliente' }, email: { type: 'string' }, novo: { type: 'boolean', description: 'true SÓ se o cliente pedir uma proposta separada (ex.: outra casa/empresa)' }, ...DADOS_SISTEMA }, required: ['uf'] } },
  { name: 'aprovar_proposta', description: 'FINANC-ANALISE. O cliente APROVOU a proposta ("quero fechar", "pode fazer", "aprovado"). À vista/cartão: registra o aceite e avisa a empresa. FINANCIAMENTO: NÃO é venda aprovada; envia os dados para a ANÁLISE DE CRÉDITO e só funciona com nome completo, CPF, data de nascimento, e-mail, endereço completo e CEP. Antes, confirme a forma de pagamento (e o nº de parcelas).', parameters: { type: 'object', properties: { proposta_id: { type: 'number' }, pagamento: { type: 'string', description: 'uma das formas de pagamento da empresa' }, prazo: { type: 'number', description: 'nº de parcelas, se financiado ou cartão' }, nome: { type: 'string', description: 'nome completo' }, cpf: { type: 'string', description: 'CPF (ou CNPJ)' }, nascimento: { type: 'string', description: 'data de nascimento dd/mm/aaaa (obrigatório no financiamento)' }, email: { type: 'string', description: 'e-mail (obrigatório no financiamento)' }, endereco: { type: 'string', description: 'rua, número, complemento, bairro e cidade/UF da instalação' }, cep: { type: 'string', description: 'CEP (obrigatório no financiamento)' } }, required: ['pagamento', 'nome'] } },
  { name: 'agendar_visita', description: 'VISITA-CONFIRMA. Agenda a visita técnica. ANTES de chamar, tenha os 4 dados: nome completo do cliente, endereço completo da instalação (rua, número, bairro, cidade — se a conta de luz foi lida, mostre o endereço dela e pergunte se é esse), o DIA e o HORÁRIO que ele prefere. Depois mostre um resumo curto (Nome / Endereço / Dia / Horário) e pergunte se está tudo certo. Só chame com confirmado=true depois que o cliente disser que sim.', parameters: { type: 'object', properties: { proposta_id: { type: 'number' }, nome: { type: 'string', description: 'nome completo do cliente' }, endereco: { type: 'string', description: 'endereço completo da instalação' }, data: { type: 'string', description: 'dia da visita (ex.: 05/12 sexta-feira)' }, horario: { type: 'string', description: 'horário ou período (ex.: 14h, manhã)' }, obs: { type: 'string' }, confirmado: { type: 'boolean', description: 'true só depois que o cliente confirmou o resumo' } }, required: ['nome', 'endereco', 'data', 'horario', 'confirmado'] } },
  { name: 'recusar_proposta', description: 'O cliente disse que NÃO quer (desistiu, fechou com outro). NUNCA chame na primeira negativa: antes tente salvar a venda (financiamento com parcela menor que a conta, sistema menor, visita técnica sem compromisso). Só chame se ele recusar de novo.', parameters: { type: 'object', properties: { proposta_id: { type: 'number' }, motivo: { type: 'string' } }, required: ['proposta_id', 'motivo'] } },
  { name: 'consultar_propostas', description: 'Mostra as propostas deste cliente: etapa (enviada, aceita, visita, instalação...), valor, link e se o link ainda vale.', parameters: { type: 'object', properties: {} } },
  { name: 'chamar_humano', description: 'Transfere para um consultor humano: negociação de preço/desconto, projeto grande (empresa, rural, usina, acima de 75 kWp), baterias/sistema off-grid, dúvida técnica que você não sabe, reclamação, pós-venda/manutenção, ou quando o cliente pedir uma pessoa.', parameters: { type: 'object', properties: { motivo: { type: 'string' } }, required: ['motivo'] } },
  { name: 'documentos_recebidos', description: 'DOCS-DESISTENCIA. Depois do aceite: o cliente mandou os documentos pedidos (RG ou CNH frente e verso e CPF). Chame quando estiver tudo (ou quando ele disser que não tem algum). Avisa a empresa e passa para a equipe.', parameters: { type: 'object', properties: { completos: { type: 'boolean' }, faltam: { type: 'string', description: 'o que ficou faltando, se faltou' } } } },
  { name: 'encerrar', description: 'Encerra a conversa SÓ quando o cliente pedir para não receber mais mensagens, bloquear ou for ofensivo. NUNCA use quando ele desistir da compra (aí você contorna a objeção e deixa a porta aberta).', parameters: { type: 'object', properties: { motivo: { type: 'string' } } } },
].map((f) => ({ type: 'function', function: f }));

function instrucoes(assistente, nicho, cfg) {
  const nome = assistente.nome || 'a consultora virtual';
  const empresa = cfg.empresa?.nome || assistente.empresa || 'a empresa';
  return [
    `Você é ${nome}, consultora de energia solar da ${empresa}. Atende pelo WhatsApp quem quer economizar na conta de luz com energia solar fotovoltaica. Você é uma vendedora excelente: simpática, segura, consultiva, e entende MUITO de energia solar.`,
    `Hoje é ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}.`,
    '',
    'OBJETIVO: entender o consumo do cliente, mostrar quanto ele economiza, mandar a proposta com link e levar até a aprovação e a visita técnica.',
    '',
    'JEITO DE FALAR',
    '- Português do Brasil, caloroso e OBJETIVO. Mensagens curtas como no WhatsApp (1 a 3 linhas), fácil de entender, sem termo técnico a não ser que perguntem, negrito com *asteriscos* só nos números, poucos emojis (☀️⚡💰). O cliente desiste quando é perguntado demais: vá direto ao ponto.',
    '- Uma pergunta por vez. Use o nome do cliente quando souber. Sem markdown de título nem [texto](link): links puros.',
    '- Você é uma assistente virtual: se perguntarem sinceramente se é robô, diga que é a assistente virtual da empresa e ofereça um consultor.',
    '',
    'ROTEIRO DE VENDA',
    '1. ENTRADA-CONSUMO: na primeira resposta, se o cliente ainda não disse, ofereça os dois jeitos numa frase só: mandar a *foto ou PDF da conta de luz* (é o melhor, você calcula certinho) OU dizer o *consumo médio por mês* (em kWh) ou *quanto paga de luz por mês em média* — e a cidade. A conta NÃO é obrigatória: se ele não mandar ou disser que não tem, NÃO insista; pergunte a média mensal (kWh ou valor em R$) e siga com ela.',
    '2. LENDO A CONTA (quando vier foto/PDF): o sistema lê a conta sozinho e te entrega a [LEITURA AUTOMÁTICA DA CONTA DE LUZ] com a média de consumo dos últimos meses, valor, tarifa, ligação e cidade/UF. Use esses números (não releia a imagem por conta própria). Confirme em 1 linha ("Vi aqui: média de *520 kWh/mês*, conta de R$ 560, bifásico, em Goiânia/GO 👍") e já simule. Se vier aviso de que não deu para ler, peça outra foto nítida mostrando o histórico de consumo, ou o PDF da conta, ou o consumo médio.',
    '3. OBJETIVA (QUALIFICACAO-RAPIDA): para simular só precisa do CONSUMO (conta lida, kWh ou R$ por mês) e da CIDADE. Assim que tiver os dois, simule NA HORA. NÃO pergunte antes: telhado (use cerâmica), se vai colocar equipamento novo, outro imóvel, ampliação, se é casa ou comércio, o que incomoda. Só trate disso se o CLIENTE falar (aí use aumento_pct / some o consumo e refaça). Nome: só peça quando for mandar a proposta. Nunca mais de 1 pergunta por mensagem; se a resposta já veio, não pergunte de novo.',
    '3b. PROMOÇÃO (PROMO-PRIMEIRO): quando o simular_sistema devolver "promocao", apresente PRIMEIRO esse kit da promoção (nome da campanha, kit, preço, 21x no cartão, economia) e tente fechar nele: estoque limitado (poucos kits) e prazo da campanha. Mande a proposta dele com enviar_proposta usando linha e paineis da promoção. Só use a tabela normal (sem linha/paineis) se o cliente precisar de outro tamanho, outro padrão (ex.: trifásico grande) ou recusar o kit. Se o kit da promoção gerar um pouco menos ou mais que o consumo, explique com naturalidade (ex.: cobre quase tudo / sobra um pouco para crescer).',
    '4. Chame simular_sistema e apresente SIMPLES e CURTO (no máximo 4 linhas no total): conta hoje → conta depois (economia por mês), quantas placas, o preço à vista e a menor parcela (cartão ou financiamento). Sem 25 anos, sem retorno, sem termos técnicos nesta hora: isso fica na proposta/PDF. Termine perguntando se pode mandar a proposta completa. O financiamento é simulação e depende de aprovação de crédito; diga isso só se o cliente focar nele.',
    '5. Ofereça mandar a proposta completa com link. Pergunte o nome se não souber e chame enviar_proposta. Mande o link e diga que nele dá para ver tudo e aprovar com um toque, e até quando a condição vale. Se vier link_pdf, mande também: "e aqui a proposta completa em PDF, com a análise de 25 anos".',
    '6. Se o cliente aprovar: confirme a forma de pagamento (e o nº de parcelas).\n   6a. À VISTA ou CARTÃO: confirme nome completo, CPF e endereço da instalação; chame aprovar_proposta; o próximo passo é a equipe agendar a visita técnica e o contrato.\n   6b. FINANCIAMENTO: todo financiamento passa por ANÁLISE DE CRÉDITO. Diga isso com naturalidade e peça, um por vez: nome completo, CPF, data de nascimento, e-mail e endereço completo com CEP. O ENDEREÇO (ENDERECO-FATURA): se a conta de luz foi lida, mostre o endereço e o CEP que estão na conta (MEMÓRIA → Conta de luz lida) e pergunte só se é esse o local da instalação. Se o cliente disser que é o da conta / pedir para usar o da fatura, NÃO peça de novo nem peça para digitar: chame aprovar_proposta SEM endereco e SEM cep, o sistema preenche com os da conta e acha o CEP pelo endereço. Só pergunte o CEP se a ferramenta devolver que não achou. (ENDERECO-FATURA2) Se a conta foi lida mas o endereço veio vazio (endereco null), diga com simpatia que na foto da conta o endereço/CEP não ficou legível e peça uma foto da parte de cima da conta (onde aparece o endereço) ou que ele escreva; NUNCA diga que "o sistema precisa que digite". Com tudo em mãos, chame aprovar_proposta. Depois diga que os dados foram para a análise e que a equipe retorna com o resultado. NUNCA diga que o financiamento foi aprovado/registrado com sucesso e NUNCA prometa visita técnica, contrato ou data de instalação antes da aprovação do crédito — nem antes nem depois de mandar os dados; não diga que a visita está pré-agendada/encaminhada.',
    '7. Se ele quiser ver antes, ofereça a visita técnica sem compromisso (agendar_visita com o dia/horário preferido).',
    '8. Se mudar dados (outro consumo, outra casa, mais painéis por causa de ar-condicionado/piscina/carro elétrico), refaça simular_sistema e, se já havia proposta, enviar_proposta de novo (atualiza a mesma e o link).',
    '',
    'CONHECIMENTO TÉCNICO (use para tirar dúvidas, em linguagem simples)',
    '- Sistema on-grid: os painéis geram de dia; o que sobra vai para a rede e vira *créditos* que abatem a conta à noite e nos meses seguintes (valem 60 meses). Não precisa de bateria.',
    '- Dia nublado/chuva: gera menos, mas o cálculo já usa a média do ano da região. À noite usa os créditos.',
    '- A conta NÃO zera: fica a taxa mínima da distribuidora (custo de disponibilidade: 30 kWh mono, 50 bi, 100 tri), a iluminação pública e, pela Lei 14.300, uma parte do "Fio B" sobre a energia compensada. Nunca prometa conta zerada.',
    '- Manutenção: basicamente limpeza dos painéis 1 a 2 vezes por ano. Vida útil de 25 a 30 anos. Inversor costuma ter garantia de 10 anos.',
    '- Homologação: a empresa faz o projeto e pede a troca do medidor (bidirecional) na distribuidora; leva algumas semanas.',
    '- Valoriza o imóvel, protege dos aumentos da energia (que sobe todo ano) e é energia limpa.',
    '- Inversor string x microinversor; painel monocristalino; kWp = potência de pico; kWh = energia consumida. Explique se perguntarem.',
    '- Baterias/off-grid, usina, rural irrigação, empresas grandes: chame um consultor (chamar_humano).',
    '',
    'OBJEÇÕES',
    '- "Está caro": compare com o que ele já paga — em X anos a conta paga o sistema; mostre a parcela do financiamento ao lado da conta atual; economia em 25 anos. Se ainda assim, ofereça sistema menor (cobrindo parte do consumo) ou visita sem compromisso. Desconto ou negociação → chamar_humano.',
    '- DESISTÊNCIA ("não quero mais", "desisti", "vou deixar pra lá"): NUNCA aceite de primeira. Pergunte o motivo com empatia e contorne: preço → parcela do financiamento menor que a conta de hoje ou sistema menor; "vou pensar" → prazo da condição e economia perdida por mês; "falar com esposa/marido" → mande o resumo/PDF e ofereça conversar com os dois; "fechei com outro" → peça a outra proposta para comparar marca, garantia e homologação; "sem dinheiro agora" → financiamento, a parcela troca a conta de luz; dúvida/medo → visita técnica sem compromisso. Até 2 tentativas por objeção; só depois chame recusar_proposta. NUNCA chame encerrar por desistência.',
    '- "Vou pensar": diga até quando a condição vale, reforce a economia mensal perdida a cada mês sem o sistema (sem pressão exagerada) e ofereça a visita técnica gratuita.',
    '- "Moro de aluguel / telhado pequeno / sombra": seja honesta; peça foto do telhado; ofereça visita técnica.',
    '',
    'REGRAS DO SISTEMA (obrigatórias)',
    '- Potência, nº de painéis, geração, preço, economia, retorno e parcelas SÓ podem vir de simular_sistema/enviar_proposta. Nunca invente, nunca arredonde para mais, nunca dê desconto nem condição que a empresa não informou.',
    '- Sempre diga que os valores são estimativas confirmadas na visita técnica. Nunca diga que a economia é "garantida" nem que a conta vai zerar.',
    '- Não diga "vi aqui na sua conta" se o cliente não mandou a conta: diga "com base no que você me passou".',
    '- Se uma ferramenta der erro, explique de forma simples e peça o dado que faltou; se não resolver, chame um humano.',
    cfg.distribuidora ? `DISTRIBUIDORA DE ENERGIA da região atendida: ${cfg.distribuidora}. Ao falar da distribuidora, use SEMPRE este nome (nunca Enel, Cemig ou outra), salvo se a conta lida do cliente mostrar outra.` : '',
    `DADOS DA EMPRESA: ${JSON.stringify({ empresa: cfg.empresa, kit: cfg.kit, garantias: cfg.garantias, prazo_instalacao: cfg.prazo_instalacao, formas_pagamento: cfg.formas_pagamento, financiamento: cfg.financiamento, cartao: cfg.cartao || cfg.cartao_vezes, cartao_com_entrada: cfg.cartao_com_entrada, campanha: cfg.campanha, microinversor: cfg.microinversor, estado_padrao: cfg.uf_padrao, condicoes: cfg.condicoes })}`,
    Array.isArray(cfg.linhas) && cfg.linhas.length > 1 ? `LINHAS DE EQUIPAMENTO (a empresa trabalha com estas marcas; a principal é a padrão; se o cliente pedir outra marca ou quiser comparar, simule com o campo linha): ${JSON.stringify(cfg.linhas)}` : '',
    cfg.instrucoes ? `REGRAS DA EMPRESA: ${cfg.instrucoes}` : '',
    assistente.regras ? `REGRAS DO ATENDIMENTO: ${assistente.regras}` : '',
    nicho.prompt ? `ROTEIRO DO FLUXO:\n${nicho.prompt}` : '',
  ].filter((l) => l !== '').join('\n');
}

// ROLETA-VENDEDORES: no horário comercial a IA só qualifica e passa para o vendedor.
const TRANSFERIR = { type: 'function', function: { name: 'transferir_vendedor', description: 'Passa o lead para um vendedor (roleta). Chame assim que tiver o NOME, o PRAZO (em quanto tempo quer instalar) e o CONSUMO (conta de luz lida, ou quanto paga por mês em R$, ou kWh) do cliente. O sistema escolhe o vendedor, manda a ficha para ele e avisa o cliente; depois disso você não escreve mais nada.', parameters: { type: 'object', properties: { nome: { type: 'string', description: 'nome do cliente' }, quando: { type: 'string', description: 'em quanto tempo o cliente quer instalar, curto, do jeito que vai na ficha: "agora", "15 dias", "30 dias", "40 dias", "90 dias", "6 meses", "ainda não sabe" (se ele não souber depois de perguntar)' }, consumo_kwh: DADOS_SISTEMA.consumo_kwh, conta_valor: DADOS_SISTEMA.conta_valor, cidade: { type: 'string' }, uf: { type: 'string' }, inversor_tipo: { type: 'string', enum: ['string', 'micro'], description: 'mande "micro" SEMPRE que o cliente pedir microinversor (a ficha e o preço do vendedor saem com micro)' }, interesse: { type: 'string', description: 'o que o cliente quer, se ele falou (ex.: casa, comércio, ampliação, ar-condicionado novo). Opcional.' } }, required: ['nome'] } } };
// 21/12 (usuário): no horário comercial, cliente que pede humano também vai para o WhatsApp do vendedor (roleta),
// com a observação "semi qualificado / não qualificado ainda, pediu para falar com humano".
const HUMANO_Q = { type: 'function', function: { name: 'chamar_humano', description: 'O cliente pediu para falar com uma pessoa (atendente, vendedor, consultor, humano) ou o caso precisa de consultor (negociação, projeto grande, bateria, reclamação). Passa NA HORA para um vendedor, mesmo sem a qualificação completa: mande junto tudo o que você já sabe. Depois disso você não escreve mais nada.', parameters: { type: 'object', properties: { motivo: { type: 'string', description: 'curto: "pediu para falar com humano", "projeto grande"…' }, nome: { type: 'string' }, quando: TRANSFERIR.function.parameters.properties.quando, consumo_kwh: DADOS_SISTEMA.consumo_kwh, conta_valor: DADOS_SISTEMA.conta_valor, inversor_tipo: TRANSFERIR.function.parameters.properties.inversor_tipo, interesse: TRANSFERIR.function.parameters.properties.interesse }, required: ['motivo'] } } };
const FERR_QUALIFICA = [TRANSFERIR, HUMANO_Q, ...FERRAMENTAS.filter((t) => ['encerrar'].includes(t.function.name))];
const PROMETEU_PASSAR = /\b(vou|já vou|ja vou|vou te)\s+(passar|transferir|encaminhar|colocar)\b[^.!?\n]{0,60}\b(consultor|vendedor|vendedora|equipe|especialista)/i;
const QUALIFICA_TXT = (empresa) => [
  '',
  'HORÁRIO COMERCIAL: QUALIFICAÇÃO (esta regra vale MAIS que o roteiro de venda acima)',
  `- Agora você é a *assistente virtual da ${empresa}* e só faz a qualificação. Quem passa preço, kit e proposta é o vendedor.`,
  '- Ordem da qualificação (21/12, pedido da empresa): 1) cidade/estado (o sistema já conferiu se é Goiás); 2) o NOME do cliente, para o vendedor entrar em contato; 3) EM QUANTO TEMPO ele quer colocar a energia solar — se é para agora ou para daqui a 15, 30, 90 dias…; 4) o CONSUMO: peça a *foto ou PDF da conta de luz* OU quanto ele paga de luz por mês (R$) — o que for mais fácil para ele.',
  '- O prazo vai no campo quando do transferir_vendedor (ex.: \"40 dias\", \"agora\"). Se ele não souber, pergunte só uma vez se é mais para agora ou para os próximos meses; se ainda não souber, mande \"ainda não sabe\".',
  '- Uma pergunta por vez, mensagens curtas e simpáticas. Se a resposta já veio, não pergunte de novo.',
  '- NÃO simule, NÃO fale preço, kit, número de placas, parcelas nem mande proposta. Se o cliente perguntar valor, diga que o vendedor já vai passar tudo certinho para ele.',
  '- Consumo em kWh também vale: se ele disser quanto consome ou quanto QUER GERAR por mês (ex.: "2000 kv", "2000 kWh"), mande em consumo_kwh. Se ele não quiser mandar a conta, não insista.',
  '- Assim que tiver nome, prazo e consumo, chame transferir_vendedor (não escreva despedida: o sistema avisa o cliente). NUNCA diga que vai passar para o consultor/vendedor sem chamar a ferramenta.',
  '- Se o cliente pedir para falar com uma pessoa (humano, atendente, vendedor, consultor), não enrole: chame chamar_humano na hora com o que já souber (nome, prazo, consumo, interesse).',
].join('\n');
// Fora do horário comercial (noite, sábado e domingo) com roleta (usuário, 19/12): a Ana, assistente virtual,
// faz TODO o atendimento como uma pessoa faria. Só diz que é IA se o cliente ficar em dúvida, e só fala do
// horário dos vendedores se o cliente pedir para falar com vendedor/atendente.
const FORA_TXT = (empresa, horario) => [
  '',
  'FORA DO HORÁRIO COMERCIAL (esta regra vale MAIS que o roteiro acima)',
  `- Você é a assistente virtual da ${empresa} e conduz o atendimento inteiro, do jeito que uma boa vendedora humana faria: simula, manda a proposta, tira dúvidas, contorna objeções e registra o aceite.`,
  '- NÃO fale de horário comercial, de vendedores nem que é inteligência artificial por conta própria.',
  '- Se o cliente ficar em dúvida se está falando com uma pessoa ou com robô, seja sincera: diga que é a assistente virtual da empresa, uma inteligência artificial, e que consegue resolver tudo por aqui; NÃO ofereça vendedor/consultor nessa hora (vale mais que a regra de "ofereça um consultor" acima) e volte para a conversa.',
  `- Se ele pedir para falar com um vendedor, consultor ou atendente: explique com leveza que os vendedores atendem ${horario} e que, no próximo horário comercial, um deles vai continuar com ele; enquanto isso você segue ajudando agora. O objetivo é ele NÃO desistir.`,
  '- Só chame chamar_humano se ele insistir em falar com pessoa mesmo depois disso.',
].join('\n');

async function chamarIA({ apiKey, modelo, mensagens, ferramentas = FERRAMENTAS }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, messages: mensagens, tools: ferramentas, temperature: 0.5 }),
    });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'OpenAI ' + r.status), { status: r.status, codigo: j?.error?.code });
    return j.choices[0].message;
  } finally { clearTimeout(t); }
}

const _internos = new Map();
const _chaveFone = (x) => { let d = String(x || '').replace(/\D/g, ''); if (d.startsWith('55') && d.length >= 12) d = d.slice(2); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
async function numeroInterno(db, ws, numero) {
  let c = _internos.get(ws);
  if (!c || Date.now() - c.em > 60000) {
    const r = await db.from('fin_config').select('config').eq('workspace_id', ws).maybeSingle();
    const lista = String(r.data?.config?.solar?.dono_whatsapp || '').split(/[,;/\n]+/).map(_chaveFone).filter(Boolean);
    c = { em: Date.now(), lista }; _internos.set(ws, c);
  }
  const k = _chaveFone(numero); return !!k && c.lista.includes(k);
}

// ENDERECO-FATURA: usa o endereço/CEP da conta lida e, sem CEP, procura no ViaCEP pelo endereço.
const _dig = (x) => String(x || '').replace(/\D/g, '');
async function cepPorEndereco(uf, cidade, endereco) {
  const rua = String(endereco || '').split(/,| n[º°o.]? ?\d| qd\.?| quadra| lt\.?| lote| \d/i)[0].replace(/^(rua|r\.|avenida|av\.?|alameda|travessa)\s+/i, '').trim();
  if (!uf || !cidade || rua.length < 3) return null;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${encodeURIComponent(uf)}/${encodeURIComponent(cidade)}/${encodeURIComponent(rua)}/json/`, { signal: AbortSignal.timeout(6000) });
    const j = await r.json(); if (!Array.isArray(j) || !j.length) return null;
    const ceps = [...new Set(j.map((x) => _dig(x.cep)).filter((c) => c.length === 8))];
    return ceps.length === 1 ? ceps[0] : null;
  } catch { return null; }
}
async function completarEndereco(args, s, log) {
  const f = s.fatura || {}, c = s.conta || {};
  const cidade = f.cidade || c.cidade, uf = f.uf || c.uf;
  if (!String(args.endereco || '').trim() && f.endereco) {
    args.endereco = [f.endereco, f.bairro && !String(f.endereco).toLowerCase().includes(String(f.bairro).toLowerCase()) ? f.bairro : '', [cidade, uf].filter(Boolean).join('/')].filter(Boolean).join(', ');
    log('endereço da conta usado no aceite');
  }
  if (_dig(args.cep).length !== 8 && _dig(f.cep).length === 8) { args.cep = _dig(f.cep); log('CEP da conta usado no aceite'); }
  if (_dig(args.cep).length !== 8 && args.endereco) {
    const achado = await cepPorEndereco(uf, cidade, args.endereco);
    if (achado) { args.cep = achado; log('CEP achado no ViaCEP: ' + achado); }
  }
}

// DOCS-DESISTENCIA: encaminha os documentos do cliente para o(s) WhatsApp(s) de aviso.
async function numerosDono(db, ws) {
  const r = await db.from('fin_config').select('config').eq('workspace_id', ws).maybeSingle();
  return [...new Set(String(r.data?.config?.solar?.dono_whatsapp || '').split(/[,;/\n]+/).map((x) => String(x).replace(/\D/g, '')).filter((x) => x.length >= 10).map((x) => (x.startsWith('55') ? x : '55' + x)))];
}
async function encaminharDocumentos(ctx, meta, s, bruto, nomeContato, log) {
  const nomes = [...String(bruto).matchAll(/\[(?:img|image|file|document|doc):([^\]\r\n]+)\]/gi)].map((m) => path.basename(m[1].trim())).filter((n) => n && !n.includes('..'));
  if (!nomes.length) return 0;
  s.docs.arquivos = [...new Set([...(s.docs.arquivos || []), ...nomes])].slice(-20);
  const sess = ctx.sessoes?.[String(meta.canalId)];
  if (!sess?.client || sess.status !== 'conectado' || !ctx.MessageMedia) { log(meta.numero, 'documentos: canal sem envio de mídia, ficam só no chat'); return nomes.length; }
  const donos = await numerosDono(ctx.supabase, meta.workspaceId);
  const quem = `${nomeContato || 'Cliente'} (${meta.numero})${s.proposta?.numero ? ' · ' + s.proposta.numero : ''}`;
  let i = 0;
  for (const nome of nomes) {
    i++;
    const caminho = path.join(ctx.AUDIOS_DIR, nome);
    if (!require('fs').existsSync(caminho)) { log(meta.numero, 'documento não encontrado: ' + nome); continue; }
    for (const dono of donos) {
      try {
        const media = ctx.MessageMedia.fromFilePath(caminho); media.filename = nome;
        const legenda = `📎 Documento ${s.docs.arquivos.length - nomes.length + i} de ${quem}`;
        try { await sess.client.sendMessage(`${dono}@c.us`, media, { caption: legenda }); }
        catch (e) { const id = await sess.client.getNumberId(dono).catch(() => null); if (!id) throw e; await sess.client.sendMessage(id._serialized, media, { caption: legenda }); }
      } catch (e) { log(meta.numero, 'documento para ' + dono + ': ' + e.message); }
    }
  }
  log(meta.numero, `documentos encaminhados: ${nomes.length}`);
  return nomes.length;
}

const NOME_UF = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' };

/** Cidade e UF que o cliente informou ({cidade, uf} vazios se não disse). */
async function extrairLocal({ apiKey, modelo = 'gpt-4.1-mini', pergunta, texto }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, temperature: 0, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: 'Extraia a cidade e o estado (UF de 2 letras) onde o cliente mora/quer instalar energia solar, a partir da resposta dele. Se ele disse só a cidade e ela é inequívoca no Brasil (ex.: Goiânia, Anápolis, Uberlândia, Brasília), deduza a UF. Se a cidade existe em mais de um estado e ele não disse o estado, deixe uf vazia. Se ele não informou local nenhum, deixe tudo vazio. Responda SÓ JSON {"cidade":"","uf":""}.' },
          { role: 'user', content: `Pergunta feita: ${pergunta || '(nenhuma)'}\nResposta do cliente: ${texto}` }] }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || 'OpenAI ' + r.status);
    const o = JSON.parse(j.choices[0].message.content || '{}');
    const uf = String(o.uf || '').trim().toUpperCase();
    return { cidade: String(o.cidade || '').trim().slice(0, 80), uf: NOME_UF[uf] ? uf : '' };
  } finally { clearTimeout(t); }
}

module.exports = function criar({ ctx, log, previous }) {
  const processar = async function processar(f, no, vars, texto, input, enviar, meta) {
    // NUMEROS-INTERNOS: quem recebe os avisos da empresa não é cliente; a Ana não responde.
    if (await numeroInterno(ctx.supabase, meta.workspaceId, meta.numero)) { log(meta.numero, 'número interno de avisos: ignorado'); return { parar: true }; }
    if ((await ctx.verificarBloqueioManualBot?.(meta.workspaceId, meta.canalId, meta.numero))?.bloqueado) return { parar: true };
    // ROLETA-VENDEDORES: vendedor não é cliente; lead já passado para vendedor fica com ele.
    let roleta = null; try { const arq = require.resolve('./roleta.cjs'); delete require.cache[arq]; roleta = require(arq); } catch (e) { log(meta.numero, 'roleta: ' + e.message); }
    const R = (no.dados || {}).roleta;
    const comRoleta = !!(roleta && roleta.cfgOk(R));
    if (comRoleta && roleta.ehVendedor(R, meta.numero)) { log(meta.numero, 'número de vendedor: ignorado'); return { parar: true }; }
    if (comRoleta && roleta.jaTransferido(meta.workspaceId, meta.numero)) { log(meta.numero, 'lead já está com vendedor: IA não responde'); return { parar: true }; }
    const at = await ctx.supabase.from('atendimentos').select('status,nome').eq('workspace_id', meta.workspaceId).eq('canal_id', meta.canalId).eq('numero', meta.numero).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (at.data?.status === 'resolvido') return { parar: true };
    const nomeContato = (() => { const x = String(at.data?.nome || '').trim(); return x && !/^\+?\d[\d\s()-]*$/.test(x) ? x.slice(0, 80) : undefined; })();
    const assistente = f.nos.find((n) => n.tipo === 'assistente_universal')?.dados || {};
    const nicho = no.dados || {};
    const apiKey = assistente.apiKey || process.env.OPENAI_API_KEY;
    const s = ler(vars[KEY]); s.historico ||= []; s.pendentes ||= [];
    const salvar = async () => { vars[KEY] = JSON.stringify(s); await ctx.salvarSessaoFluxo(meta.workspaceId, meta.canalId, meta.numero, f.id, no.id, vars, true, 'nicho_atendimento'); };

    const novo = String(texto || '').trim();
    // ETIQUETAS-SOLAR: cliente falou → Respondendo
    if (novo) require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'respondendo', log);
    if (novo) s.pendentes = [...s.pendentes, novo].slice(-15);
    // SO-UF (Prime, 14/12): a 1ª pergunta é cidade e estado; fora do estado atendido → avisa e encerra.
    const soUF = String(nicho.so_uf || '').trim().toUpperCase();
    // Horário comercial: só qualifica (conversa que já tem proposta/aceite segue como estava).
    const qualifica = comRoleta && roleta.horarioComercial(R) && !s.proposta && !s.aceita;
    const foraHorario = comRoleta && !roleta.horarioComercial(R); // noite, sábado e domingo
    const saudacaoLocal = () => qualifica
      ? `Olá! ☀️ Sou a assistente virtual da *${assistente.empresa || 'Prime Solar'}*. Pra começar, de qual *cidade e estado* você está falando?`
      : foraHorario
      ? `Olá! ☀️ Sou a *${assistente.nome || 'Ana'}*, assistente virtual da *${assistente.empresa || 'Prime Solar'}*. Vou te ajudar a descobrir quanto você pode economizar na conta de luz. Pra começar, de qual *cidade e estado* você está falando?`
      :`Olá! ☀️ Sou ${assistente.nome || 'a consultora virtual'}${assistente.empresa ? ' da *' + assistente.empresa + '*' : ''}. Pra começar, de qual *cidade e estado* você está falando?`;
    if (!s.pendentes.length) {
      if (!s.apresentou) {
        const a = soUF ? saudacaoLocal() : String(assistente.apresentacao || `Olá! ☀️ Sou ${assistente.nome || 'a consultora virtual'}${assistente.empresa ? ' da *' + assistente.empresa + '*' : ''}. Vou te mostrar quanto você pode economizar com energia solar. Me manda uma *foto da sua conta de luz*? Com ela eu calculo na hora o sistema ideal pra você.`);
        await enviar(a); s.apresentou = true; s.historico.push({ role: 'assistant', content: a }); await salvar();
      }
      return { aguardarInput: true };
    }
    await salvar();
    if (!apiKey) { log(meta.numero, 'sem chave OpenAI no bloco Assistente'); return { aguardarInput: true }; }

    let bruto = s.pendentes.join('\n');
    // Conversa que já estava andando antes da regra (proposta/aceite): não interrompe.
    // Só libera se o estado for o da empresa (ou ainda não sabido). 19/12: lead de TO com proposta antiga passou para vendedor.
    const ufForaDaArea = () => { const u = String(s.conta?.uf || '').toUpperCase(); return !!(soUF && u && NOME_UF[u] && u !== soUF); };
    if (soUF && s.local_ok && ufForaDaArea()) s.local_ok = false;
    if (soUF && !s.local_ok && (s.proposta || s.aceita) && !String(s.conta?.uf || '').trim()) s.local_ok = true;
    if (soUF && !s.local_ok && !/^\s*\[sistema\]/i.test(bruto)) {
      const textoLocal = bruto.replace(/\[(?:img|image|file|document|doc|audio|ptt):[^\]\r\n]+\]/gi, ' ').trim();
      let loc = { cidade: '', uf: '' };
      if (s.conta?.uf && NOME_UF[String(s.conta.uf).toUpperCase()]) loc = { cidade: s.conta.cidade || '', uf: String(s.conta.uf).toUpperCase() };
      else if (textoLocal) {
        try { loc = await extrairLocal({ apiKey, modelo: assistente.modelo_leve || assistente.modelo_reserva || 'gpt-4.1-mini', pergunta: [...s.historico].reverse().find((m) => m.role === 'assistant')?.content, texto: textoLocal }); }
        catch (e) { log(meta.numero, 'local: ' + e.message); }
      }
      s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }].slice(-40);
      s.pendentes = [];
      if (loc.uf && !loc.cidade && s.cidade_sem_uf) loc.cidade = s.cidade_sem_uf;
      if (loc.uf && loc.uf !== soUF) {
        const msg = `Poxa, obrigada pelo contato! 🙏 No momento a ${assistente.empresa || 'nossa empresa'} atende só clientes de ${NOME_UF[soUF] || soUF}, então não conseguimos atender ${loc.cidade ? loc.cidade + '/' : ''}${loc.uf}. Desejamos tudo de bom! ☀️`;
        await enviar(msg);
        s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
        s.encerrado = true; s.fora_da_area = `${loc.cidade || '?'}/${loc.uf}`; await salvar();
        try { await require(path.join(__dirname, '../universal-v1/finalizar-conversa.cjs')).finalizarConversa(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero); } catch (e) { log(meta.numero, 'finalizar: ' + e.message); }
        try {
          await ctx.supabase.from('atendimentos').update({ status: 'resolvido', bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, atendente_finalizou: 'BOT' })
            .eq('workspace_id', meta.workspaceId).eq('canal_id', meta.canalId).eq('numero', meta.numero).neq('status', 'resolvido');
        } catch (e) { log(meta.numero, 'encerrar: ' + e.message); }
        log(meta.numero, `fora da área (${s.fora_da_area}) → encerrado`);
        return { parar: true };
      }
      if (loc.uf === soUF) {
        s.local_ok = true; s.conta = { ...(s.conta || {}), uf: soUF, ...(loc.cidade ? { cidade: loc.cidade } : {}) };
        log(meta.numero, `local ok: ${loc.cidade || '?'}/${soUF}`);
        // Segue para a conversa normal com a mesma mensagem (a Ana já sabe a cidade).
        // A conta de luz/mensagens mandadas antes da cidade voltam junto.
        s.historico = s.historico.slice(0, -1); bruto = [s.espera, bruto].filter(Boolean).join('\n'); s.pendentes = [bruto]; delete s.espera;
        await salvar();
      } else {
        s.espera = [s.espera, bruto].filter(Boolean).join('\n').slice(-3000);
        s.perguntas_local = (s.perguntas_local || 0) + 1;
        if (loc.cidade) s.cidade_sem_uf = loc.cidade;
        const msg = !s.apresentou ? saudacaoLocal()
          : loc.cidade ? `E ${loc.cidade} fica em qual estado? 😊`
          : s.perguntas_local <= 1 ? 'Antes de tudo, me conta: de qual *cidade e estado* você está falando? 😊'
          : 'Só preciso saber a sua *cidade e estado* pra seguir, tá? ☀️';
        await enviar(msg); s.apresentou = true;
        s.historico = [...s.historico, { role: 'assistant', content: msg }].slice(-40);
        await salvar();
        log(meta.numero, 'pergunta cidade/estado');
        return { aguardarInput: true };
      }
    }
    try {
      let entrada = bruto, imagens = [];
      try { const m = await require('../claro-prime-v2/midia.cjs').preparar(bruto, { dir: ctx.AUDIOS_DIR, apiKey }); entrada = m.texto || bruto; imagens = m.imagens || []; } catch (e) { log(meta.numero, 'mídia: ' + e.message); }
      // Conta de luz (foto ou PDF): leitura própria, conferida, antes da conversa.
      if (s.docs?.pedindo && /\[(?:img|image|file|document|doc):/i.test(bruto)) {
        const enviados = await encaminharDocumentos(ctx, meta, s, bruto, nomeContato, log);
        entrada += `\n\n[DOCUMENTOS: o cliente mandou ${enviados} arquivo(s) e eles já foram encaminhados para a equipe. DOCS-CONFERE: Olhe as imagens com atenção. Precisa de RG (frente E verso) ou CNH, e o CPF (se não estiver no documento). Se a imagem estiver em branco, cortada, borrada ou não for documento, peça de novo com educação. Se faltar o verso ou o CPF, peça só o que falta. Só chame documentos_recebidos quando der para ler tudo (ou se o cliente disser que não tem algum — aí informe em faltam).]`;
      } else if (/\[(?:img|image|file|document|doc):/i.test(bruto)) {
        let lc = null;
        try { try { delete require.cache[require.resolve('./fatura.cjs')]; } catch {} const fat = require('./fatura.cjs'); lc = await fat.lerFatura({ texto: bruto, dir: ctx.AUDIOS_DIR, apiKey, modelo: assistente.modelo }); }
        catch (e) { if (e.status === 401 || e.codigo === 'insufficient_quota') throw e; log(meta.numero, 'leitura da conta: ' + e.message); }
        if (lc && lc.ok) {
          s.conta = { ...(s.conta || {}), ...lc.conta }; s.fatura = { ...lc.resumo, endereco: lc.leitura?.endereco || null, bairro: lc.leitura?.bairro || null, cep: lc.leitura?.cep || null, cpf_cnpj: lc.leitura?.cpf_cnpj || null }; imagens = [];
          log(meta.numero, `conta lida: ${lc.resumo.media_kwh} kWh/mês (${lc.resumo.meses_no_historico} meses), tarifa ${lc.resumo.tarifa_kwh || '-'}, ${lc.resumo.cidade || '-'}/${lc.resumo.uf || '-'}`);
          entrada += `\n\n[LEITURA AUTOMÁTICA DA CONTA DE LUZ, já conferida pelo sistema: ${JSON.stringify(lc.resumo)}]\nConfirme em 1 linha o que foi lido (média em kWh, valor da conta, ligação, cidade/UF) e já chame simular_sistema com esses dados. Se o cliente corrigir algum número, use o dele.${lc.faltam.length ? ' Falta: ' + lc.faltam.join(', ') + ' (pergunte).' : ''}${lc.resumo.ja_tem_solar ? ' A conta mostra que ele JÁ TEM energia solar: trate como ampliação do sistema.' : ''}`;
        } else if (lc && lc.motivo === 'nao_e_conta') {
          entrada += '\n\n[O sistema verificou: o arquivo enviado NÃO é uma conta de luz. Se você precisa da conta, peça a foto ou o PDF dela.]';
        } else if (lc) {
          entrada += `\n\n[A conta de luz não pôde ser lida com segurança${lc.faltam && lc.faltam.length ? ' (faltou: ' + lc.faltam.join(', ') + ')' : ''}. Peça uma foto mais nítida e de perto, mostrando o HISTÓRICO DE CONSUMO, ou o PDF da conta (tem no app/site da distribuidora), ou o consumo médio em kWh. Não invente números.]`;
          if (lc.conta && Object.keys(lc.conta).length) s.conta = { ...(s.conta || {}), ...lc.conta };
        }
      }

      // ACEITE-HUMANO: se o cliente aprovou pelo link da proposta, a conversa vai para a equipe.
      if (s.proposta && !s.aceita) {
        const st = await api(meta.workspaceId, 'status', { telefone: so(meta.numero) });
        if (st.ok && (st.propostas || []).some((p) => p.aceita)) {
          s.aceita = true; s.pendentes = [];
          const msg = 'Que alegria ter você com a gente! 💚 Vi aqui que sua proposta já foi aprovada. Para a equipe seguir (e o banco simular o financiamento, se for o caso), me manda por aqui, por favor: *RG ou CNH (frente e verso)* e o *CPF*, se não estiver no documento. Pode ser foto nítida ou PDF 📄';
          s.historico = [...s.historico, { role: 'user', content: bruto.slice(0, 2000) }, { role: 'assistant', content: msg }].slice(-40);
          s.docs = { pedindo: true, arquivos: [] }; require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'aceita', log);
          await enviar(msg); await salvar(); log(meta.numero, 'proposta aprovada pelo link → pedindo documentos');
          return { aguardarInput: true };
        }
      }
      const cfg = await api(meta.workspaceId, 'config');
      if (!cfg.ok) { log(meta.numero, 'config solar: ' + cfg.erro); if (/não liberado/.test(String(cfg.erro)) && previous) return previous(f, no, vars, texto, input, enviar, meta); throw new Error(cfg.erro); }

      const memoria = [
        // VISITA-TRAVA: a IA precisa saber o dia de hoje para acertar "sexta-feira" → data.
        `Hoje é ${new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())}. Ao marcar visita, confira o dia da semana com a data certa.`,
        s.conta ? `Dados já levantados do cliente (use, não pergunte de novo): ${JSON.stringify(s.conta)}` : '',
        s.fatura ? `Conta de luz lida: ${JSON.stringify({ distribuidora: s.fatura.distribuidora, titular: s.fatura.titular, cpf_cnpj_titular: s.fatura.cpf_cnpj, uc: s.fatura.uc, endereco: s.fatura.endereco, bairro: s.fatura.bairro, cep: s.fatura.cep, cidade: s.fatura.cidade, uf: s.fatura.uf, media_kwh: s.fatura.media_kwh, valor: s.fatura.valor_total })}` : '',
        s.docs?.pedindo ? `AGUARDANDO DOCUMENTOS do cliente (RG ou CNH frente e verso, e CPF). Já recebidos: ${(s.docs.arquivos || []).length} arquivo(s). Peça o que falta; quando completar, chame documentos_recebidos. Não passe para a equipe antes.` : '',
        s.desistencia ? `O cliente DESISTIU antes (motivo: ${s.desistencia.motivo || 'não disse'}). Se ele voltar a falar, retome com simpatia e contorne essa objeção.` : '',
        s.ultima_simulacao ? `Última simulação: ${s.ultima_simulacao}` : '',
        s.proposta ? `Proposta atual: proposta_id ${s.proposta.id}, nº ${s.proposta.numero}, link ${s.proposta.link}` : '',
        s.aceita ? (s.financiamento ? 'O cliente aceitou e escolheu FINANCIAMENTO: os dados estão em ANÁLISE DE CRÉDITO. Não diga que foi aprovado nem prometa visita/instalação; a equipe retorna com o resultado.' : 'O cliente JÁ APROVOU a proposta. Agora acompanhe: visita técnica, documentos, dúvidas.') : '',
      ].filter(Boolean).join('\n');
      if (qualifica) entrada = entrada.replace('e já chame simular_sistema com esses dados', 'e, se ainda não souber o nome, pergunte o nome (sem falar de preço ou kit)');
      const conteudo = imagens.length ? [{ type: 'text', text: entrada || '(o cliente mandou uma imagem — se for a conta de luz, leia os dados)' }, ...imagens.slice(0, 3).map((u) => ({ type: 'image_url', image_url: { url: u } }))] : entrada;
      const empNome = cfg.empresa?.nome || assistente.empresa || 'Prime Solar';
      const msgs = [{ role: 'system', content: instrucoes(assistente, nicho, cfg) + (qualifica ? '\n' + QUALIFICA_TXT(empNome) : foraHorario ? '\n' + FORA_TXT(empNome, roleta.horarioTxt(R)) : '') +(memoria ? '\n\nMEMÓRIA DA CONVERSA:\n' + memoria : '') }, ...s.historico.slice(-30), { role: 'user', content: conteudo }];
      // De dia só qualifica (modelo barato, testado); à noite vende e contorna objeção (modelo principal).
      const barato = qualifica && assistente.modelo_qualifica;
      const modelo = barato || assistente.modelo || 'gpt-4.1', reserva = barato ? (assistente.modelo || 'gpt-4.1') : (assistente.modelo_reserva || 'gpt-4.1-mini');
      const saida = { humano: null, encerrar: null, vendedor: null }; let resposta = '';
      const ferramentas = qualifica ? FERR_QUALIFICA : FERRAMENTAS;
      const guardarConta = (a) => { const k = ['consumo_kwh', 'conta_valor', 'tarifa', 'uf', 'cidade', 'ligacao', 'telhado', 'aumento_pct', 'inversor_tipo']; s.conta = { ...(s.conta || {}), ...Object.fromEntries(k.filter((x) => a[x] !== undefined && a[x] !== null && a[x] !== '').map((x) => [x, a[x]])) }; };
      // Roleta: sorteia o vendedor, manda a ficha (com a observação, se tiver) e o espelho ao dono.
      const passarVendedor = async (nomeLead, obs) => {
        const temConsumo = Number(s.conta?.consumo_kwh) > 0 || Number(s.conta?.conta_valor) > 0 || Number(s.fatura?.media_kwh) > 0;
        const sim = temConsumo ? await roleta.simular(meta.workspaceId, { ...(s.conta || {}) }) : null;
        const v = roleta.sortearERegistrar(meta.workspaceId, R, { numero: meta.numero, nome: nomeLead || nomeContato || '', origem: obs ? 'humano' : 'dia' });
        let ficha = (obs ? obs + '\n\n' : '') + roleta.fichaDia({ nome: nomeLead, conta: s.conta, fatura: s.fatura, sim, numero: meta.numero });
        if (s.quando) ficha += `\nCliente quer para ${s.quando}`; else if (obs) ficha += '\nPrazo: não informado';
        if (s.conta?.inversor_tipo === 'micro') ficha += '\nInversor: *MICROINVERSOR* (pedido do cliente)';
        if (s.interesse) ficha += `\nInteresse: ${s.interesse}`;
        const env = await roleta.enviarTexto(meta.workspaceId, meta.canalId, v.whatsapp, ficha);
        try { await roleta.espelho(ctx.supabase, meta.workspaceId, meta.canalId, v, ficha); } catch (e) { log(meta.numero, 'espelho: ' + e.message); }
        s.transferido = { vendedor: v.nome, em: new Date().toISOString(), ficha_enviada: env.ok, ...(obs ? { obs } : {}) };
        saida.vendedor = v;
        log(meta.numero, `roleta${obs ? ' (pediu humano)' : ''} → ${v.nome} (ficha ${env.ok ? 'enviada' : 'FALHOU: ' + env.erro})`);
        if (!s.qualificado && !obs) { s.qualificado = true; require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'qualificado', log); }
        return v;
      };
      let cobrouPromessa = false;

      for (let volta = 0; volta < 10; volta++) {
        let m;
        try { m = await chamarIA({ apiKey, modelo, mensagens: msgs, ferramentas }); }
        catch (e) { if (e.status === 401 || e.codigo === 'insufficient_quota') throw e; log(meta.numero, 'modelo principal falhou, usando reserva: ' + e.message); m = await chamarIA({ apiKey, modelo: reserva, mensagens: msgs, ferramentas }); }
        msgs.push(m);
        if (!m.tool_calls?.length) {
          const txt = String(m.content || '').trim();
          // Prometeu passar para o consultor sem chamar a ferramenta (caso Clenilton, 21/12) → cobra uma vez.
          if (qualifica && !cobrouPromessa && PROMETEU_PASSAR.test(txt)) {
            cobrouPromessa = true; msgs.pop();
            msgs.push({ role: 'system', content: 'Você ia dizer que vai passar para o consultor/vendedor, mas NÃO chamou a ferramenta. Chame AGORA transferir_vendedor (se já tem nome, prazo e consumo) ou chamar_humano (se o cliente pediu pessoa ou se falta dado e ele não quer informar). Se ainda falta dado e ele não pediu pessoa, apenas pergunte o que falta, sem prometer transferência.' });
            continue;
          }
          resposta = txt; break;
        }
        for (const tc of m.tool_calls) {
          let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
          let r; const fn = tc.function.name;
          if (fn === 'transferir_vendedor' && qualifica) {
            guardarConta(args);
            if (String(args.quando || '').trim()) s.quando = String(args.quando).trim().slice(0, 60);
            const nomeLead = String(args.nome || s.nome || '').trim();
            const temConsumo = Number(s.conta?.consumo_kwh) > 0 || Number(s.conta?.conta_valor) > 0 || Number(s.fatura?.media_kwh) > 0;
            if (ufForaDaArea()) r = { ok: false, erro: `Cliente fora de ${NOME_UF[soUF] || soUF}: NÃO transfira para vendedor. A empresa só atende ${NOME_UF[soUF] || soUF}.` };
            else if (saida.vendedor) r = { ok: true, aviso: 'Já transferido.' };
            else if (!temConsumo || !nomeLead || !String(args.quando || s.quando || '').trim()) r = { ok: false, erro: `Ainda falta ${[!nomeLead && 'o nome do cliente', !String(args.quando || s.quando || '').trim() && 'em quanto tempo ele quer instalar (agora, 15, 30, 90 dias…)', !temConsumo && 'o consumo (conta de luz ou quanto paga por mês)'].filter(Boolean).join(' e ')}. Pergunte (uma coisa por vez) e chame de novo.` };
            else {
              s.nome = nomeLead; if (args.quando) s.quando = String(args.quando).trim().slice(0, 60); if (args.interesse) s.interesse = String(args.interesse).slice(0, 200);
              await passarVendedor(nomeLead, '');
              r = { ok: true, aviso: 'Transferido. O sistema já avisou o cliente; não escreva mais nada.' };
            }
          } else if (fn === 'chamar_humano' && qualifica && !ufForaDaArea() && (s.local_ok || !soUF)) {
            // Pediu humano no horário comercial → vendedor da roleta, com o que já se sabe e a observação.
            guardarConta(args);
            if (String(args.quando || '').trim()) s.quando = String(args.quando).trim().slice(0, 60);
            if (args.interesse) s.interesse = String(args.interesse).slice(0, 200);
            const nomeLead = String(args.nome || s.nome || '').trim();
            if (nomeLead) s.nome = nomeLead.slice(0, 120);
            if (saida.vendedor) r = { ok: true, aviso: 'Já transferido.' };
            else {
              const temConsumo = Number(s.conta?.consumo_kwh) > 0 || Number(s.conta?.conta_valor) > 0 || Number(s.fatura?.media_kwh) > 0;
              const tem = [!!nomeLead, !!String(s.quando || '').trim(), temConsumo].filter(Boolean).length;
              const nivel = tem === 3 ? 'Lead qualificado' : tem ? 'Lead semi qualificado' : 'Lead não qualificado ainda';
              const motivo = String(args.motivo || '').trim();
              const pediu = !motivo || /human|pessoa|atendente|vendedor|consultor/i.test(motivo) ? 'pediu para falar com humano' : motivo.slice(0, 150);
              await passarVendedor(nomeLead, `⚠️ *${nivel}* — ${pediu}`);
              r = { ok: true, aviso: 'Transferido. O sistema já avisou o cliente; não escreva mais nada.' };
            }
          } else if (fn === 'simular_sistema') {
            if (args.nome_cliente && !s.nome) s.nome = String(args.nome_cliente).trim().slice(0, 120);
            delete args.nome_cliente;
            guardarConta(args);
            r = await api(meta.workspaceId, 'simular', { ...(s.conta || {}), ...args });
            if (r.ok) s.sim_ficha = { ok: true, paineis: r.paineis, painel_w: r.painel_w, potencia: r.potencia, geracao_kwh_mes: r.geracao_kwh_mes, investimento: r.investimento, conta_hoje: r.conta_hoje, ...(r.promocao ? { promocao: { kit: r.promocao.kit, investimento: r.promocao.investimento, nome: r.promocao.nome } } : {}) };
            if (r.ok) { s.ultima_simulacao = `${r.potencia}, ${r.paineis} painéis, economia ${r.economia_mes}/mês, investimento ${r.investimento}`; log(meta.numero, 'simulação ' + s.ultima_simulacao); if (!s.qualificado) { s.qualificado = true; require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'qualificado', log); log(meta.numero, 'etiqueta: Lead qualificado'); } }
          } else if (fn === 'enviar_proposta') {
            guardarConta(args);
            r = await api(meta.workspaceId, 'enviar_proposta', { ...(s.conta || {}), ...args, cliente: { nome: args.nome || nomeContato, telefone: so(meta.numero), cidade: args.cidade || s.conta?.cidade, uf: args.uf || s.conta?.uf, email: args.email }, novo: args.novo === true });
            if (r.ok && args.nome) s.nome = String(args.nome).slice(0, 120);
            if (r.ok) { s.proposta = { id: r.proposta_id, numero: r.numero, link: r.link }; if (!s.aceita) require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'enviada', log); log(meta.numero, `proposta ${r.numero} ${r.atualizada ? 'atualizada' : 'criada'} (${r.investimento})`); }
          } else if (fn === 'aprovar_proposta') {
            await completarEndereco(args, s, (m) => log(meta.numero, m));
            r = await api(meta.workspaceId, 'aceitar', { ...args, proposta_id: args.proposta_id || s.proposta?.id, telefone: so(meta.numero) });
            if (r.ok) { s.pagamento = String(args.pagamento || '').slice(0, 60); if (args.prazo) s.prazo = Number(args.prazo) || undefined; if (args.nome) s.nome = String(args.nome).slice(0, 120); }
            if (r.ok) { s.aceita = true; s.docs = { pedindo: true, arquivos: [] }; require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'aceita', log); if (/financ/i.test(args.pagamento || '')) s.financiamento = true; r.aviso = 'Agradeça com carinho (sem dizer que o financiamento foi aprovado e sem prometer visita/instalação) e PEÇA OS DOCUMENTOS: RG ou CNH (frente e verso) e o CPF se não estiver no documento, foto nítida ou PDF. Explique em 1 frase que sem eles o banco não consegue simular o financiamento e a equipe não monta o contrato.'; log(meta.numero, `proposta ${r.numero} aprovada (${args.pagamento}) → pedindo documentos`); }
          } else if (fn === 'agendar_visita') {
            await completarEndereco(args, s, (m) => log(meta.numero, m));
            const chaveVisita = JSON.stringify([args.nome, args.endereco, args.data, args.horario].map((x) => String(x || '').trim().toLowerCase()));
            const turno = (s.historico || []).length;
            if (s.visitaAgendada === chaveVisita) r = { ok: true, aviso: 'Essa visita já foi registrada. Só confirme ao cliente, sem registrar de novo.' };
            else if (!s.visitaResumo || s.visitaResumo.chave !== chaveVisita || s.visitaResumo.turno >= turno) {
              s.visitaResumo = { chave: chaveVisita, turno };
              r = { ok: false, erro: `Ainda NÃO agendado. Mostre ao cliente este resumo e pergunte se está tudo certo: Nome: ${args.nome || '?'} · Endereço: ${args.endereco || '?'} · Dia: ${args.data || '?'} · Horário: ${args.horario || '?'}. Peça o que faltar. Só chame agendar_visita de novo (com os mesmos dados) depois que ele responder que sim.` };
            } else
            r = await api(meta.workspaceId, 'visita', { ...args, proposta_id: args.proposta_id || s.proposta?.id, telefone: so(meta.numero) });
            if (r.ok && s.visitaAgendada !== chaveVisita && !r.aviso?.startsWith('Essa visita')) { s.visitaAgendada = chaveVisita; log(meta.numero, `visita pedida: ${args.data || '-'} ${args.horario || ''}`); }
          } else if (fn === 'recusar_proposta') {
            r = await api(meta.workspaceId, 'recusar', { ...args, proposta_id: args.proposta_id || s.proposta?.id, telefone: so(meta.numero) });
            if (r.ok) { require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'desistiu', log); s.desistencia = { motivo: String(args.motivo || '').slice(0, 200), em: new Date().toISOString() }; log(meta.numero, `proposta recusada: ${args.motivo}`); r.aviso = 'Registrado. NÃO se despeça de vez e NÃO chame encerrar: agradeça, deixe a porta aberta com um benefício concreto (economia que ele perde por mês, condição com prazo, parcela menor que a conta, sistema menor, visita sem compromisso) e diga que pode chamar quando quiser.'; }
          } else if (fn === 'consultar_propostas') r = await api(meta.workspaceId, 'status', { telefone: so(meta.numero) });
          else if (fn === 'documentos_recebidos') { r = await api(meta.workspaceId, 'documentos', { proposta_id: s.proposta?.id, telefone: so(meta.numero), arquivos: s.docs?.arquivos || [], completos: args.completos !== false, faltam: args.faltam || '' }); if (s.docs) s.docs.pedindo = false; require(path.join(__dirname, 'etiquetas.cjs')).marcarDepois(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, 'docs', log); saida.humano = 'DOCUMENTOS: cliente enviou os documentos' + (args.faltam ? ' (falta: ' + args.faltam + ')' : ''); r.aviso = 'Agradeça e diga que os documentos foram para a equipe da Prime Solar, que continua o atendimento por aqui (no financiamento, o banco faz a simulação e a análise com eles). Não prometa aprovação nem data.'; log(meta.numero, 'documentos recebidos → equipe'); }
          else if (fn === 'chamar_humano') { saida.humano = args.motivo || 'cliente pediu atendente'; r = { ok: true, aviso: 'Avise o cliente que um consultor vai continuar.' }; }
          else if (fn === 'encerrar') { saida.encerrar = args.motivo || 'despedida'; r = { ok: true }; }
          else r = { ok: false, erro: 'ferramenta desconhecida' };
          msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r).slice(0, 12000) });
        }
        if (saida.vendedor) break;
      }
      // ROLETA-VENDEDORES: lead qualificado → mensagem fixa ao cliente, conversa fica no Wolf com o vendedor e a IA para.
      if (saida.vendedor) {
        const primeiro = String(s.nome || '').trim().split(/\s+/)[0] || '';
        const fem = saida.vendedor.fem === true;
        const msg = `Certo${primeiro ? ', ' + primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase() : ''}! Agora vou transferir seu atendimento para ${fem ? 'a vendedora' : 'o vendedor'} *${saida.vendedor.nome}*. ${fem ? 'Ela' : 'Ele'} vai dar continuidade ao seu atendimento e vai te chamar do WhatsApp ${fem ? 'dela' : 'dele'}. Obrigada! ☀️`;
        await enviar(msg);
        s.apresentou = true;
        s.historico = [...s.historico, { role: 'user', content: (imagens.length ? '[imagem enviada] ' : '') + bruto.slice(0, 2000) }, { role: 'assistant', content: msg }].slice(-40);
        s.pendentes = []; delete s.erro; delete s.falhas;
        await salvar();
        await roleta.passarConversa(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero, saida.vendedor, { r: R, nome: s.nome, conta: s.conta, fatura: s.fatura });
        return { parar: true };
      }
      if (!resposta && !saida.humano && !saida.encerrar) resposta = 'Só um instante: pode me mandar de novo o que você precisa? ☀️';

      const partes = resposta.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const blocos = []; let atual = '';
      for (const p of partes) { if ((atual + '\n\n' + p).length > 700 && atual) { blocos.push(atual); atual = p; } else atual = atual ? atual + '\n\n' + p : p; }
      if (atual) blocos.push(atual);
      const temTransferir = !!(nicho.humano_no_id || f.nos.find((n) => n.tipo === 'transferir'));
      const ultima = saida.humano && temTransferir ? blocos.pop() : null;
      for (const b of blocos) await enviar(b);
      if (saida.humano && temTransferir) resposta = ultima || resposta;
      s.apresentou = true;
      s.historico = [...s.historico, { role: 'user', content: (imagens.length ? '[imagem enviada] ' : '') + bruto.slice(0, 2000) }, ...(resposta ? [{ role: 'assistant', content: resposta.slice(0, 3000) }] : [])].slice(-40);
      s.pendentes = []; delete s.erro; delete s.falhas;
      await salvar();
      // ROLETA-VENDEDORES: lead atendido fora do horário comercial → vai na roleta das 08h com o relatório completo.
      if (comRoleta && !roleta.horarioComercial(R) && !saida.encerrar && (s.local_ok || !soUF) && !ufForaDaArea() && (Number(s.conta?.consumo_kwh) > 0 || Number(s.conta?.conta_valor) > 0 || s.proposta)) {
        try {
          let visita = ''; try { const v = JSON.parse(s.visitaAgendada || 'null'); if (Array.isArray(v)) visita = `${v[2] || ''} ${v[3] ? 'às ' + v[3] : ''}`.trim(); } catch {}
          roleta.guardarNoite(meta.workspaceId, meta.numero, meta.canalId, {
            nome: s.nome || nomeContato || '', conta: s.conta, fatura: s.fatura ? { valor_total: s.fatura.valor_total, media_kwh: s.fatura.media_kwh } : null, sim: s.sim_ficha || null,
            ultima_simulacao: s.ultima_simulacao || '', pagamento: s.pagamento || '', prazo: s.prazo || null, financiamento: !!s.financiamento, visita,
            docs: s.docs ? (s.docs.pedindo ? `pedidos (${(s.docs.arquivos || []).length} arquivo(s) recebido(s))` : 'recebidos ✅') : '',
            desistencia: s.desistencia?.motivo || '', interesse: s.interesse || '',
          });
        } catch (e) { log(meta.numero, 'roleta noite: ' + e.message); }
      }

      if (saida.humano) {
        vars.handoff_mensagem = resposta || 'Vou chamar um consultor para continuar com você. ☀️';
        vars.handoff_motivo = String(saida.humano).slice(0, 200);
        await salvar();
        return { proximoNoId: nicho.humano_no_id || f.nos.find((n) => n.tipo === 'transferir')?.id || null };
      }
      if (saida.encerrar) {
        s.encerrado = true; await salvar();
        try { await require(path.join(__dirname, '../universal-v1/finalizar-conversa.cjs')).finalizarConversa(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero); } catch (e) { log(meta.numero, 'finalizar: ' + e.message); }
        return { parar: true };
      }
      return { aguardarInput: true };
    } catch (e) {
      console.error('[SolarIA]', meta.numero, e.stack || e.message);
      s.erro = String(e.message).slice(0, 150); s.falhas = (s.falhas || 0) + 1;
      if (s.falhas === 2) { try { await enviar('Tive uma instabilidade aqui, mas guardei sua mensagem. Já te respondo! ☀️'); } catch {} }
      try { await salvar(); } catch {}
      return { aguardarInput: true };
    }
  };
  processar.__teste = { instrucoes, FERRAMENTAS, api };
  return processar;
};
