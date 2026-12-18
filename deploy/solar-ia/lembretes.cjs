'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Lembretes da Ana (Vendedora IA solar): o agendador universal pede os textos
// aqui (recarregado a cada uso). Mudam conforme a etapa e, se o cliente
// desistiu, conforme a objeção — sempre insistindo com um argumento novo.
// Os textos configurados no bloco Assistente NÃO substituem estes.
// ═══════════════════════════════════════════════════════════════════════

const economiaDe = (s) => (String(s?.ultima_simulacao || '').match(/economia (R\$ ?[\d.,]+)\/m[êe]s/i) || [])[1] || '';

function categoria(motivo) {
  const m = String(motivo || '').toLowerCase();
  if (/car[oa]|pre[çc]o|valor|or[çc]amento|dinheiro|grana|condi[çc][ãa]o|parcela|n[ãa]o cabe|apertad/.test(m)) return 'preco';
  if (/pensar|depois|analis|ver com calma|mais pra frente|ano que vem|outro momento|agora n[ãa]o/.test(m)) return 'pensar';
  if (/espos|marid|mulher|fam[ií]l|s[óo]cio|filh|pai|m[ãa]e|conversar com/.test(m)) return 'familia';
  if (/outr[ao] empresa|concorr|fechei|fechou|j[áa] comprei|outra proposta|mais barat/.test(m)) return 'concorrente';
  if (/alug|mudar|mudan[çc]|telhado|sombra|casa nova|vender a casa/.test(m)) return 'imovel';
  if (/confi|golpe|funciona|garantia|medo|d[úu]vida/.test(m)) return 'confianca';
  return 'geral';
}

// A Prime usa 4 lembretes (20, 40, 60 e 120 min): o 4º é a despedida leve (5º item de cada lista).
function textos(s, configurados, extra) {
  const L = textosBase(s, configurados, extra);
  return [L[0], L[1], L[2], L[4], L[3]];
}

function textosBase(s, configurados, extra) {
  s = s || {};
  // Vai sair um lembrete: o cliente parou de responder → etiqueta (sem esperar).
  if (extra?.db && extra.row) {
    try { require('./etiquetas.cjs').marcarDepois(extra.db, extra.row.workspace_id, extra.row.canal_id, extra.row.numero, 'parou', (n, m) => console.error('[Lembrete solar]', n, m)); } catch {}
  }
  const eco = economiaDe(s);
  const ecoTxt = eco ? ` (${eco} por mês, pela sua simulação)` : '';
  const link = s.proposta?.link ? `\n\nSua proposta continua aqui: ${s.proposta.link}` : '';

  // Já aceitou: faltam os documentos.
  if (s.aceita && s.docs?.pedindo) return [
    'Oi! 😊 Pra gente seguir com o seu sistema solar, só falta me mandar os documentos: *RG ou CNH (frente e verso)* e o *CPF*, se não estiver no documento. Pode ser foto ou PDF 📄',
    'Passando pra lembrar dos documentos 🙂 Sem eles o banco não consegue simular o financiamento e a equipe não monta seu contrato. Uma foto nítida já resolve!',
    'Oi! Conseguiu separar o RG/CNH e o CPF? Se preferir, me manda um de cada vez que eu vou conferindo por aqui ✅',
    'Sua proposta aprovada está guardada e a equipe está esperando só os documentos pra dar o próximo passo ☀️',
    'Vou deixar tudo reservado pra você. Assim que mandar o RG/CNH e o CPF, a equipe da Prime Solar segue com o seu projeto 💚',
  ];

  // Desistiu: insiste com argumentos diferentes conforme a objeção.
  if (s.desistencia) {
    const porCat = {
      preco: [
        `Oi! Fiquei pensando no que você falou sobre o valor 💭 E se a gente montar de um jeito que a *parcela fique menor que a sua conta de luz hoje*? Assim você troca a conta pela parcela e, quitando, a energia sai praticamente de graça${ecoTxt}. Quer que eu simule?`,
        'Outra opção: um *sistema menor*, cobrindo só parte do consumo, pra caber no bolso agora — e dá pra ampliar depois. Te mostro quanto fica?',
        `Cada mês sem o sistema é dinheiro que vai embora na conta de luz${ecoTxt}. Se quiser, refaço a proposta com outra condição de pagamento 😉${link}`,
        'Se o que pesou foi o valor, me fala qual parcela ficaria confortável pra você que eu tento encaixar 🙂',
        'Vou deixar sua proposta guardada. Quando fizer sentido, é só me chamar que eu atualizo com a melhor condição do momento ☀️',
      ],
      pensar: [
        `Oi! Sei que é uma decisão importante 😊 Ficou alguma dúvida que eu possa esclarecer? Lembrando que a economia começa logo depois da instalação${ecoTxt}.`,
        `A condição da sua proposta tem prazo e o preço dos equipamentos costuma subir. Se quiser garantir, consigo segurar pra você${link}`,
        'Muita gente que estava "pensando" me fala depois que se arrependeu de não ter começado antes, pela conta que continuou alta. Posso te ajudar a decidir com mais números?',
        'Se quiser, a equipe faz uma *visita técnica sem compromisso* pra olhar o telhado e tirar todas as dúvidas pessoalmente. Quer agendar?',
        'Fico à disposição! Quando quiser retomar, é só me responder aqui que sigo de onde paramos ☀️',
      ],
      familia: [
        'Oi! Conseguiu conversar em casa sobre a energia solar? 😊 Se ajudar, te mando um resumo bem simples pra mostrar pra família.',
        `O PDF da proposta explica tudo em 1 minuto: quanto economiza, prazo e garantias${link}`,
        'Se preferir, posso conversar com vocês dois juntos por aqui ou por ligação, pra tirar as dúvidas de todo mundo 🙂',
        'Também dá pra marcar uma visita técnica sem compromisso quando vocês dois estiverem em casa. Quer?',
        'Fico no aguardo de vocês! Qualquer dúvida, é só chamar 💚',
      ],
      concorrente: [
        'Oi! Entendo 😊 Antes de bater o martelo, vale comparar *marca dos painéis e do inversor, garantia e quem faz a instalação e a homologação*. Me manda a outra proposta que eu comparo pra você, sem compromisso?',
        'Às vezes a diferença de preço vem de equipamento de linha inferior ou de garantia menor. Posso te mostrar ponto a ponto 🔍',
        'Se for questão de valor, me fala quanto ficou a outra que eu vejo o que consigo fazer por aqui 😉',
        'A Prime Solar cuida de tudo: projeto, homologação na Equatorial e monitoramento pelo app. Quer que eu revise sua proposta?',
        'Fico à disposição se mudar de ideia ou quiser uma segunda opinião ☀️',
      ],
      imovel: [
        'Oi! Sobre o que você comentou do imóvel/telhado: a equipe pode avaliar numa *visita técnica sem compromisso* e te dizer o que é possível 😊',
        'O sistema solar também pode ir com você numa mudança, e existe a opção de gerar num lugar e usar o crédito em outro imóvel (autoconsumo remoto). Quer entender melhor?',
        'Se o problema é sombra ou espaço, dá pra estudar outro lado do telhado ou um sistema menor. Me manda uma foto?',
        `Sua simulação continua guardada${link}`,
        'Quando quiser retomar, é só me chamar ☀️',
      ],
      confianca: [
        'Oi! Entendo a dúvida, é normal 😊 A Prime Solar faz o projeto, a ART e a homologação na Equatorial, e você acompanha tudo pelo app. Quer ver fotos de instalações?',
        'Os equipamentos têm garantia de fábrica (módulos e inversor) e a instalação também tem garantia. Posso te mandar os detalhes?',
        'Se preferir, a equipe vai até você numa visita técnica sem compromisso pra explicar tudo pessoalmente 🙂',
        `Sua proposta tem tudo detalhado${link}`,
        'Fico à disposição pra qualquer pergunta ☀️',
      ],
      geral: [
        `Oi! Fiquei com vontade de te ajudar a sair da conta de luz alta 😊 Posso ajustar a proposta do seu jeito${ecoTxt}?`,
        'Se tiver algo que te fez repensar (valor, prazo, dúvida), me fala que eu tento resolver.',
        'Uma ideia: visita técnica sem compromisso pra tirar as dúvidas pessoalmente. Quer agendar?',
        `Sua proposta continua guardada${link}`,
        'Quando quiser retomar, é só me responder ☀️',
      ],
    };
    return porCat[categoria(s.desistencia.motivo)] || porCat.geral;
  }

  // Proposta enviada e o cliente sumiu.
  if (s.proposta) return [
    `Oi! 😊 Conseguiu ver sua proposta de energia solar?${link}`,
    `Ficou alguma dúvida? Lembrando que com o sistema você economiza todo mês${ecoTxt}.`,
    'Se quiser, ajusto a forma de pagamento: dá pra fazer com a *parcela menor que a conta de luz*. Quer ver?',
    'A condição da proposta tem prazo. Posso garantir pra você? ☀️',
    'Vou deixar sua proposta guardada. Quando quiser seguir, é só me chamar 💚',
  ];

  // Ainda sem proposta (normalmente esperando a conta de luz).
  return [
    'Oi! 😊 Pra eu calcular quanto você economiza com energia solar, me manda uma *foto da sua conta de luz* (ou o valor médio que você paga).',
    'É rapidinho: com a conta de luz eu já te mostro quantas placas precisa, o valor e a economia por mês ☀️',
    'Ainda tem interesse em reduzir sua conta de luz? Posso fazer a simulação agora mesmo.',
    'Se preferir, me diz só quanto vem sua conta por mês que eu faço uma estimativa 🙂',
    'Fico à disposição! Quando quiser, é só me chamar 💚',
  ];
}

module.exports = { textos, categoria };
