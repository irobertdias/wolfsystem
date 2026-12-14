// Vocabulário do ramo de cada workspace. O padrão do sistema é venda de planos
// de internet (instalação, operadora). Workspaces de outro ramo recebem os textos
// próprios aqui, sem mudar nada para os demais.

import { padraoNicho, arteNicho, ROTULO, TOM_PADRAO } from "./arte-nicho";

export type Vertical = "telecom" | "consignado" | "revisional" | "vendas" | "roupas" | "informatica" | "solar";

// Tipos oferecidos no cadastro do cliente (o "revisional" aparece como Financeiro).
export const VERTICAIS: { id: Vertical; nome: string; desc: string; icone: string }[] = [
  { id: "telecom", nome: "Telecom", desc: "Venda de planos de internet e telefonia", icone: "telefone" },
  { id: "revisional", nome: "Financeiro", desc: "Revisão de contratos e financiamentos", icone: "balanca" },
  { id: "consignado", nome: "Consignado", desc: "Crédito consignado e averbação", icone: "predio" },
  { id: "vendas", nome: "Vendas", desc: "Vendas em geral, produtos e serviços", icone: "dinheiro" },
  { id: "roupas", nome: "Roupas", desc: "Loja de roupas e moda", icone: "tag" },
  { id: "informatica", nome: "Informática", desc: "Loja de informática e assistência técnica", icone: "config" },
  { id: "solar", nome: "Energia Solar", desc: "Venda e instalação de sistemas fotovoltaicos", icone: "raio" },
];

// Sistema próprio de cada nicho (Telecom usa o CRM de vendas de internet; o Financeiro, /crm/revisional).
// Cada um é um módulo independente: mudar um não mexe nos outros.
export const SISTEMA_DO_NICHO: Partial<Record<Vertical, string>> = {
  consignado: "/crm/consignado",
  roupas: "/crm/moda",
  vendas: "/crm/comercial",
  informatica: "/crm/informatica",
  solar: "/crm/solar",
};

export function normalizarVertical(v: unknown): Vertical | null {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "financeiro") return "revisional";
  return (VERTICAIS.some((x) => x.id === s) ? s : null) as Vertical | null;
}

// Usado só enquanto a coluna workspaces.vertical não existir no banco.
const VERTICAL_POR_WORKSPACE: Record<string, Vertical> = {
  blennerjuridico: "consignado",
  teste1: "revisional",
  aproveconsultoria: "revisional", // Aprove Consultoria: escritório de revisão de contratos financeiros
  clickconsultoria: "revisional",  // Click Consultoria: idem (fixo aqui para não depender do carregamento)
  jacksonadv: "revisional",        // Jackson: idem
};

// Tipo lido do banco (workspaces.vertical), preenchido pelo useWorkspace.
const REGISTRO: Record<string, Vertical> = {};
export function registrarVertical(workspaceId: string | null | undefined, v: unknown) {
  const ws = String(workspaceId ?? "").trim().toLowerCase();
  const n = normalizarVertical(v);
  if (ws && n) REGISTRO[ws] = n;
}

// Tipo do workspace aberto agora (um por sessão). Usado por quem monta telas sem
// receber o workspace (ex.: campos da proposta). Definido pelo useWorkspace.
let VERTICAL_ATUAL: Vertical = "telecom";
export function definirVerticalAtual(workspaceId?: string | number | null) {
  VERTICAL_ATUAL = verticalDoWorkspace(workspaceId);
  aplicarCorDoNicho(VERTICAL_ATUAL);
}

// Cor do sistema pelo nicho (globals.css: html[data-nicho]). Telecom e Financeiro ficam no verde.
export function aplicarCorDoNicho(v: Vertical) {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  // data-nicho vale para todos os ramos: a cor muda só em consignado/vendas/roupas (globals.css),
  // a arte (símbolos, padrão de fundo, banners, chat) muda em todos.
  html.dataset.nicho = v;
  html.style.setProperty("--nicho-padrao", padraoNicho(v, TOM_PADRAO[v], 0.085));
  html.style.setProperty("--nicho-padrao-chat", padraoNicho(v, TOM_PADRAO[v], 0.11));
  html.style.setProperty("--nicho-arte", arteNicho(v));
  html.style.setProperty("--nicho-rotulo", JSON.stringify(ROTULO[v]));
  try { localStorage.setItem("wolf_nicho", v); } catch {}
}
export function verticalAtual(): Vertical {
  return VERTICAL_ATUAL;
}

export function verticalDoWorkspace(workspaceId?: string | number | null): Vertical {
  const ws = String(workspaceId ?? "").trim().toLowerCase();
  return REGISTRO[ws] || VERTICAL_POR_WORKSPACE[ws] || "telecom";
}

// Workspaces de revisão de contratos financeiros: sem telas de vendas, com o
// módulo Revisional (/crm/revisional) no lugar do CRM comercial.
export function ehRevisional(workspaceId?: string | number | null): boolean {
  return verticalDoWorkspace(workspaceId) === "revisional";
}

export type Vocabulario = {
  itens: string;               // "Vendas" (menu: Dashboard de Vendas, Funil de Vendas)
  itemSing: string;            // "venda"
  subtituloCrm: string;        // "Comercial & Vendas"
  concluidas: string;          // "Instaladas"
  concluidasMin: string;       // "instaladas"
  concluidaSing: string;       // "instalada"
  abrev: string;               // "inst."
  aguardando: string;          // "Aguardando instalação"
  aguardandoCurto: string;     // "aguardando instalar"
  aguardandoParaConcluida: string; // "Aguardando → instalada"
  taxa: string;                // "taxa de instalação"
  taxaTitulo: string;          // "Taxa de instalação"
  fornecedores: string;        // "Operadoras"
  fornecedorSing: string;      // "operadora"
  iconeFornecedor: string;
  semFornecedor: string;       // "sem operadora"
  receitaConcluida: string;    // "Receita instalada"
  ticketDetalhe: string;       // "media instalada"
  porDia: string;              // "Instaladas e aguardando instalação por dia"
  somenteConcluidas: string;   // "Somente vendas instaladas"
  secaoEndereco: string;       // "Onde será a instalação"
  secaoAgendamento: string;    // "Quando instalar"
  secaoPlano: string;          // descrição da seção de plano/pagamento
};

const TELECOM: Vocabulario = {
  itens: "Vendas",
  itemSing: "venda",
  subtituloCrm: "Comercial & Vendas",
  concluidas: "Instaladas",
  concluidasMin: "instaladas",
  concluidaSing: "instalada",
  abrev: "inst.",
  aguardando: "Aguardando instalação",
  aguardandoCurto: "aguardando instalar",
  aguardandoParaConcluida: "Aguardando → instalada",
  taxa: "taxa de instalação",
  taxaTitulo: "Taxa de instalação",
  fornecedores: "Operadoras",
  fornecedorSing: "operadora",
  iconeFornecedor: "📡",
  semFornecedor: "sem operadora",
  receitaConcluida: "Receita instalada",
  ticketDetalhe: "media instalada",
  porDia: "Instaladas e aguardando instalação por dia",
  somenteConcluidas: "Somente vendas instaladas",
  secaoEndereco: "Onde será a instalação",
  secaoAgendamento: "Quando instalar",
  secaoPlano: "",
};

const CONSIGNADO: Vocabulario = {
  itens: "Contratos",
  itemSing: "contrato",
  subtituloCrm: "Contratos & Bancos",
  concluidas: "Contratos pagos",
  concluidasMin: "pagos",
  concluidaSing: "paga",
  abrev: "pagos",
  aguardando: "Aguardando averbação",
  aguardandoCurto: "aguardando averbação",
  aguardandoParaConcluida: "Averbação → pago",
  taxa: "taxa de contratos pagos",
  taxaTitulo: "Taxa de contratos pagos",
  fornecedores: "Bancos",
  fornecedorSing: "banco",
  iconeFornecedor: "🏦",
  semFornecedor: "sem banco",
  receitaConcluida: "Valor liberado",
  ticketDetalhe: "media por contrato pago",
  porDia: "Contratos pagos e aguardando averbação por dia",
  somenteConcluidas: "Somente contratos pagos",
  secaoEndereco: "Endereço residencial do cliente",
  secaoAgendamento: "Andamento do contrato",
  secaoPlano: "Produto, banco e valores da operação",
};

const VENDAS: Vocabulario = {
  itens: "Vendas",
  itemSing: "venda",
  subtituloCrm: "Comercial & Vendas",
  concluidas: "Vendas fechadas",
  concluidasMin: "fechadas",
  concluidaSing: "fechada",
  abrev: "fech.",
  aguardando: "Aguardando pagamento",
  aguardandoCurto: "aguardando pagamento",
  aguardandoParaConcluida: "Aguardando → fechada",
  taxa: "taxa de fechamento",
  taxaTitulo: "Taxa de fechamento",
  fornecedores: "Produtos",
  fornecedorSing: "produto",
  iconeFornecedor: "🏷️",
  semFornecedor: "sem produto",
  receitaConcluida: "Receita fechada",
  ticketDetalhe: "média por venda fechada",
  porDia: "Vendas fechadas e aguardando pagamento por dia",
  somenteConcluidas: "Somente vendas fechadas",
  secaoEndereco: "Endereço do cliente",
  secaoAgendamento: "Andamento da venda",
  secaoPlano: "Produto, condições e valores",
};

const ROUPAS: Vocabulario = {
  itens: "Pedidos",
  itemSing: "pedido",
  subtituloCrm: "Pedidos & Clientes",
  concluidas: "Pedidos entregues",
  concluidasMin: "entregues",
  concluidaSing: "entregue",
  abrev: "entr.",
  aguardando: "Aguardando entrega",
  aguardandoCurto: "aguardando entrega",
  aguardandoParaConcluida: "Aguardando → entregue",
  taxa: "taxa de entrega",
  taxaTitulo: "Taxa de entrega",
  fornecedores: "Marcas",
  fornecedorSing: "marca",
  iconeFornecedor: "🏷️",
  semFornecedor: "sem marca",
  receitaConcluida: "Faturamento entregue",
  ticketDetalhe: "média por pedido entregue",
  porDia: "Pedidos entregues e aguardando entrega por dia",
  somenteConcluidas: "Somente pedidos entregues",
  secaoEndereco: "Endereço de entrega",
  secaoAgendamento: "Entrega do pedido",
  secaoPlano: "Peças, tamanhos e valores",
};

export function vocabularioDoWorkspace(workspaceId?: string | number | null): Vocabulario {
  const v = verticalDoWorkspace(workspaceId);
  if (v === "consignado") return CONSIGNADO;
  if (v === "vendas") return VENDAS;
  if (v === "roupas") return ROUPAS;
  if (v === "informatica") return INFORMATICA;
  if (v === "solar") return SOLAR;
  return TELECOM;
}

const INFORMATICA: Vocabulario = {
  itens: "Vendas",
  itemSing: "venda",
  subtituloCrm: "Vendas & Assistência",
  concluidas: "Vendas concluídas",
  concluidasMin: "concluídas",
  concluidaSing: "concluída",
  abrev: "concl.",
  aguardando: "Aguardando pagamento",
  aguardandoCurto: "aguardando pagamento",
  aguardandoParaConcluida: "Aguardando → concluída",
  taxa: "taxa de conclusão",
  taxaTitulo: "Taxa de conclusão",
  fornecedores: "Marcas",
  fornecedorSing: "marca",
  iconeFornecedor: "💻",
  semFornecedor: "sem marca",
  receitaConcluida: "Receita concluída",
  ticketDetalhe: "média por venda",
  porDia: "Vendas concluídas e aguardando pagamento por dia",
  somenteConcluidas: "Somente vendas concluídas",
  secaoEndereco: "Endereço do cliente",
  secaoAgendamento: "Andamento",
  secaoPlano: "Produto, condições e valores",
};

const SOLAR: Vocabulario = {
  itens: "Propostas",
  itemSing: "proposta",
  subtituloCrm: "Energia Solar",
  concluidas: "Sistemas ligados",
  concluidasMin: "ligados",
  concluidaSing: "ligado",
  abrev: "lig.",
  aguardando: "Aguardando instalação",
  aguardandoCurto: "aguardando instalação",
  aguardandoParaConcluida: "Instalação → ligado",
  taxa: "taxa de fechamento",
  taxaTitulo: "Taxa de fechamento",
  fornecedores: "Kits",
  fornecedorSing: "kit",
  iconeFornecedor: "☀️",
  semFornecedor: "sem kit",
  receitaConcluida: "Receita fechada",
  ticketDetalhe: "média por sistema",
  porDia: "Propostas fechadas e em instalação por dia",
  somenteConcluidas: "Somente sistemas ligados",
  secaoEndereco: "Endereço da instalação",
  secaoAgendamento: "Visita técnica e instalação",
  secaoPlano: "Sistema, potência e valores",
};
