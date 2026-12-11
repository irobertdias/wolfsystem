"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabase";
import { usePermissao } from "../../hooks/usePermissao";
import { useModulos } from "../../hooks/useModulos";
import styles from "./page.module.css";
import { empresaDoContrato, representantePadrao, formatarCnpj, type EmpresaContrato } from "../../lib/contratos-empresas";

import { opcoesAssinatura, type OpcoesAssinatura } from "../../lib/assinatura-opcoes";
import VisualizadorContrato from "./VisualizadorContrato";
import { textoContratoRevisional, aplicarModelo, modelosDoWorkspace, modeloSugerido, juntarModelos } from "../../lib/revisional-contrato";
import { reaisPorExtenso } from "../../lib/extenso";
import { salvarDadosContratoNoCrm } from "../../lib/pericia/salvar-contrato";

// Caixinhas do popup "Dados do contrato" (marcadores que o vendedor completa).
const CAMPO_DADO: Record<string, { rotulo: string; placeholder?: string; opcoes?: string[]; sugestoes?: string[]; largo?: boolean }> = {
  cliente_email: { rotulo: "E-mail do cliente", placeholder: "cliente@email.com" },
  cliente_estado_civil: { rotulo: "Estado civil", opcoes: ["solteiro(a)", "casado(a)", "divorciado(a)", "viúvo(a)", "em união estável", "separado(a) judicialmente"] },
  cliente_cep: { rotulo: "CEP", placeholder: "00000-000" },
  cliente_endereco: { rotulo: "Endereço completo", placeholder: "Rua, número, complemento, bairro, cidade - UF", largo: true },
  numero_contrato_banco: { rotulo: "Nº do contrato no banco", placeholder: "Número do contrato de financiamento" },
  veiculo_modelo: { rotulo: "Veículo (marca/modelo)", placeholder: "Ex.: Chevrolet Onix LT 1.0" },
  veiculo_ano: { rotulo: "Ano do veículo", placeholder: "Ex.: 2021/2022" },
  veiculo_placa: { rotulo: "Placa", placeholder: "ABC1D23" },
  banco: { rotulo: "Banco / financeira" },
  honorarios_valor: { rotulo: "Valor dos honorários" },
  honorarios_valor_extenso: { rotulo: "Valor por extenso", largo: true },
  forma_pagamento: { rotulo: "Forma de pagamento", placeholder: "Ex.: à vista via Pix", largo: true, sugestoes: ["À vista via Pix", "À vista no boleto bancário", "Cartão de crédito em até 12 vezes", "Entrada via Pix e o restante no boleto", "Parcelado no boleto bancário"] },
  cliente_nacionalidade: { rotulo: "Nacionalidade", placeholder: "brasileiro(a)", sugestoes: ["brasileiro(a)", "brasileira", "brasileiro"] },
  cliente_profissao: { rotulo: "Profissão", placeholder: "Ex.: motorista" },
  cliente_rg: { rotulo: "Nº do RG", placeholder: "Só o número" },
  cartao_bandeira: { rotulo: "Bandeira do cartão", opcoes: ["Visa", "Mastercard", "Elo", "Hipercard", "American Express", "Outra"] },
  cartao_final: { rotulo: "Final do cartão (4 números)", placeholder: "1234" },
  prazo: { rotulo: "Nº de parcelas do financiamento", placeholder: "Ex.: 48" },
  parcela_atual: { rotulo: "Valor da parcela do financiamento" },
  parcela_atual_extenso: { rotulo: "Parcela por extenso", largo: true },
  // contrato avulso (sem proposta): o vendedor completa o que viria da análise
  cliente_nome: { rotulo: "Nome do cliente", largo: true },
  cliente_cpf: { rotulo: "CPF/CNPJ do cliente", placeholder: "000.000.000-00" },
  cliente_telefone: { rotulo: "Telefone do cliente", placeholder: "(00) 00000-0000" },
  empresa_endereco: { rotulo: "Endereço da empresa", largo: true },
  tipo_financiamento: { rotulo: "Tipo do contrato", placeholder: "Ex.: financiamento de veículo (Onix, 2021)", largo: true, sugestoes: ["financiamento de veículo", "financiamento imobiliário", "financiamento de máquinas", "capital de giro"] },
  valor_financiado: { rotulo: "Valor financiado", placeholder: "R$ 0,00" },
  parcelas_pagas: { rotulo: "Parcelas já pagas", placeholder: "Ex.: 12" },
  parcela_corrigida: { rotulo: "Parcela corrigida (análise)", placeholder: "R$ 0,00" },
  beneficio_estimado: { rotulo: "Benefício estimado", placeholder: "R$ 0,00" },
  parcela_balao: { rotulo: "Parcela balão", placeholder: "R$ 0,00 ou não há" },
  parcela_balao_corrigida: { rotulo: "Parcela balão corrigida", placeholder: "R$ 0,00 ou não há" },
  intencao_quitacao: { rotulo: "Quer quitar o contrato?", opcoes: ["sim", "não"] },
  numero_proposta: { rotulo: "Nº da proposta (se houver)", placeholder: "—" },
  honorarios_percentual: { rotulo: "% de êxito", placeholder: "Ex.: 30% (por cento)" },
  honorarios_entrada: { rotulo: "Entrada dos honorários", placeholder: "R$ 0,00 (sem entrada)" },
  consultor: { rotulo: "Consultor" },
};
// Tipo do contrato no avulso: escolhe a notificação certa no "Enviar todos" e sugere a minuta.
const TIPO_AVULSO: { v: "veiculo" | "imovel" | "emprestimo"; rotulo: string; texto: string }[] = [
  { v: "veiculo", rotulo: "Veículo / máquinas", texto: "financiamento de veículo" },
  { v: "imovel", rotulo: "Imóvel", texto: "financiamento imobiliário" },
  { v: "emprestimo", rotulo: "Empréstimo / capital de giro", texto: "" },
];
// Campos em R$: digita o valor e o extenso se preenche sozinho.
const CAMPO_MOEDA: Record<string, string> = { honorarios_valor: "honorarios_valor_extenso", parcela_atual: "parcela_atual_extenso" };
import { lerPdfAssinado, nomePdfAssinado } from "../../lib/contrato-pdf";

import { IconeEmoji } from "../../components/a2/Icone";
type StatusFiltro = "todos" | "assinados" | "pendentes" | "expirados" | "problemas";
type PapelSignatario = "empresa" | "cliente" | "testemunha" | "interveniente" | "outro";
type MeioOtp = "whatsapp" | "email";
type SignatarioContrato = {
  id?: string; papel: PapelSignatario; papel_label?: string; ordem: number; nome: string;
  email?: string; numero?: string; otp_meio?: MeioOtp; status: string; assinatura_em?: string | null;
  assinatura_opcoes?: OpcoesAssinatura;
  empresa_snapshot?: { empresa_id?: string; representante_id?: string; assinatura_opcoes?: OpcoesAssinatura };
};
type ParticipanteAdicional = {
  id_local: string; papel: PapelSignatario; papel_label: string;
  nome: string; cpf: string; email: string; numero: string; otp_meio: MeioOtp; assinatura_opcoes: OpcoesAssinatura;
};
type Contrato = {
  id: string;
  canal_id?: number | null;
  numero?: string | null;
  fluxo_id?: number | null;
  origem?: "fluxo" | "crm" | "avulso";
  proposta_id?: number | null;
  criado_por?: string | null;
  modo_assinatura?: string;
  signatarios?: SignatarioContrato[];
  status: string;
  nome_signatario: string;
  cpf_ultimos4?: string | null;
  email_signatario?: string | null;
  contrato_nome: string;
  contrato_hash_original: string;
  contrato_hash_assinado?: string | null;
  biometria_status: string;
  otp_confirmado_em?: string | null;
  consentimento_versao?: string | null;
  assinatura_em?: string | null;
  ip_assinatura?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  auditoria_hmac?: string | null;
  expira_em: string;
  concluida_em?: string | null;
  created_at: string;
  exigir_documento_identidade?: boolean;
};
type ClienteCRM = { id: number; nome: string; cpf?: string; email?: string; telefone1?: string; telefone2?: string; endereco?: string; cep?: string; cidade?: string; estado?: string };
type Conexao = { id: number; nome: string; tipo: string; status: string; numero?: string };
type Representante = { id: string; empresa_id: string; nome: string; cargo: string; email: string; numero: string; padrao: boolean };
type FormContrato = {
  empresa_id: string; representante_id: string; origem: "crm" | "avulso"; proposta_id: string; nome: string; cpf: string;
  email: string; telefone: string; canal_id: string; otp_meio_representante: MeioOtp; otp_meio_cliente: MeioOtp;
  assinatura_opcoes_representante: OpcoesAssinatura; assinatura_opcoes_cliente: OpcoesAssinatura;
  participantes_adicionais: ParticipanteAdicional[]; titulo: string; conteudo: string; pdf_base64: string;
  pdf_nome: string; mensagem: string; expira_horas: number; exigir_localizacao: boolean; exigir_documento_identidade: boolean;
};
const FORM_INICIAL: FormContrato = {
  empresa_id: "", representante_id: "", origem: "crm", proposta_id: "", nome: "", cpf: "", email: "", telefone: "",
  canal_id: "", otp_meio_representante: "email", otp_meio_cliente: "email", participantes_adicionais: [],
  assinatura_opcoes_representante: opcoesAssinatura(), assinatura_opcoes_cliente: opcoesAssinatura(),
  titulo: "Contrato de prestação de serviços", conteudo: "", pdf_base64: "", pdf_nome: "",
  mensagem: "Olá, {{nome}}. Seu contrato está pronto para revisão e assinatura: {{link}}",
  expira_horas: 48, exigir_localizacao: false, exigir_documento_identidade: false,
};
type Resumo = { total: number; assinados: number; pendentes: number; expirados: number; problemas: number };
type Paginacao = { pagina: number; limite: number; total: number; paginas: number };
type PlanoUso = { nome: "essencial" | "profissional" | "empresarial"; limite_mensal: number | null; usados_mes: number };

const STATUS: Record<string, { label: string; className: string }> = {
  concluida: { label: "Assinado", className: styles.statusSigned },
  pendente: { label: "Pendente", className: styles.statusPending },
  expirada: { label: "Expirado", className: styles.statusExpired },
  recusada: { label: "Recusado", className: styles.statusProblem },
  revogada: { label: "Revogado", className: styles.statusProblem },
  erro: { label: "Erro", className: styles.statusProblem },
};

function dataHora(valor?: string | null) {
  if (!valor) return "—";
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? "—" : data.toLocaleString("pt-BR");
}
function curto(valor?: string | null, tamanho = 18) {
  if (!valor) return "—";
  return valor.length <= tamanho ? valor : `${valor.slice(0, tamanho)}…`;
}

export default function ContratosPage() {
  const router = useRouter();
  const { permissoes, isDono, isSuperAdmin, perfil, workspaceId, userEmail, loading: permissaoCarregando } = usePermissao();
  const { modulos, carregado: modulosCarregados } = useModulos();
  const permitidoPorPerfil = isDono || perfil === "Administrador" || permissoes.contratos_acessar;
  const permitido = isSuperAdmin || (modulosCarregados && modulos.contratos_assinaturas && permitidoPorPerfil);
  const acessoTotalContratos = isSuperAdmin || isDono || perfil === "Administrador";
  const podeCriar = acessoTotalContratos || permissoes.contratos_criar;
  const podeEditar = acessoTotalContratos || permissoes.contratos_editar;
  const podeReenviar = acessoTotalContratos || permissoes.contratos_reenviar;
  const podeExcluir = acessoTotalContratos || permissoes.contratos_excluir;
  const podeBaixar = acessoTotalContratos || permissoes.contratos_baixar;
  // O consultor sempre baixa os contratos que ele mesmo enviou; admin (ou quem tem "contratos_baixar") baixa todos.
  const podeBaixarContrato = (c: { criado_por?: string | null }) =>
    podeBaixar || (!!userEmail && String(c.criado_por || "").trim().toLowerCase() === userEmail.trim().toLowerCase());
  const podeConfigurar = acessoTotalContratos || permissoes.contratos_configurar;
  const [resumo, setResumo] = useState<Resumo>({ total: 0, assinados: 0, pendentes: 0, expirados: 0, problemas: 0 });
  const [contratos, setContratos] = useState<Contrato[]>([]);
  const [paginacao, setPaginacao] = useState<Paginacao>({ pagina: 1, limite: 25, total: 0, paginas: 1 });
  const [planoUso, setPlanoUso] = useState<PlanoUso>({ nome: "essencial", limite_mensal: 20, usados_mes: 0 });
  const [filtro, setFiltro] = useState<StatusFiltro>("todos");
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const [erro, setErro] = useState("");
  const [selecionado, setSelecionado] = useState<Contrato | null>(null);
  const [visualizando, setVisualizando] = useState<Contrato | null>(null);
  const [baixando, setBaixando] = useState("");
  const [criando, setCriando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [editando, setEditando] = useState<Contrato | null>(null);
  const [reenviando, setReenviando] = useState("");
  const [excluindo, setExcluindo] = useState("");
  const [copiandoLink, setCopiandoLink] = useState("");
  const [clientes, setClientes] = useState<ClienteCRM[]>([]);
  const [conexoes, setConexoes] = useState<Conexao[]>([]);
  const [empresas, setEmpresas] = useState<EmpresaContrato[]>([]);
  const [representantes, setRepresentantes] = useState<Representante[]>([]);
  const [formContrato, setFormContrato] = useState<FormContrato>({ ...FORM_INICIAL });

  useEffect(() => {
    if (!permissaoCarregando && modulosCarregados && !permitido) router.replace("/crm/visao");
  }, [permissaoCarregando, modulosCarregados, permitido, router]);

  const requisicao = useCallback(async (url: string, init?: RequestInit) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error("Sua sessão expirou. Entre novamente.");
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      headers: { ...(init?.headers || {}), Authorization: `Bearer ${session.access_token}` },
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({ error: "Falha ao consultar contratos" }));
      throw new Error(data.error || "Falha ao consultar contratos");
    }
    return response;
  }, []);

  const carregar = useCallback(async (pagina = 1, silencioso = false) => {
    if (!workspaceId || !permitido) return;
    silencioso ? setAtualizando(true) : setCarregando(true);
    setErro("");
    try {
      const query = new URLSearchParams({
        workspaceId,
        pagina: String(pagina),
        limite: "25",
        status: filtro,
      });
      if (buscaAplicada) query.set("busca", buscaAplicada);
      const response = await requisicao(`/api/contratos?${query.toString()}`);
      const data = await response.json();
      setResumo(data.resumo || { total: 0, assinados: 0, pendentes: 0, expirados: 0, problemas: 0 });
      setPlanoUso(data.plano || { nome: "essencial", limite_mensal: 20, usados_mes: 0 });
      setContratos(data.contratos || []);
      setPaginacao(data.paginacao || { pagina: 1, limite: 25, total: 0, paginas: 1 });
    } catch (e: any) {
      setErro(e.message || "Não foi possível carregar os contratos");
      setContratos([]);
    } finally {
      setCarregando(false);
      setAtualizando(false);
    }
  }, [buscaAplicada, filtro, permitido, requisicao, workspaceId]);

  useEffect(() => { void carregar(1); }, [carregar]);

  // Vindo de uma proposta revisional aceita (/crm/contratos?revisional=<id>):
  // abre o novo contrato já com cliente, assinante e texto preenchidos.
  useEffect(() => {
    if (!workspaceId || !permitido || !podeCriar || revisionalTratada.current) return;
    const id = new URLSearchParams(window.location.search).get("revisional") || "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    revisionalTratada.current = true;
    (async () => {
      try {
        const lista = await (await requisicao(`/api/revisional/propostas?workspace=${encodeURIComponent(workspaceId)}&incluir=${id}`)).json();
        const p = (lista.propostas || []).find((x: any) => x.id === id);
        if (!p) throw new Error("Proposta não encontrada ou sem acesso");
        if (p.status !== "aceita") throw new Error("Essa proposta ainda não foi aceita pelo cliente");
        let crmId = p.dados?.crm_proposta_id;
        if (!crmId) {
          const r = await (await requisicao(`/api/revisional/propostas/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: workspaceId, acao: "cliente_crm" }) })).json();
          crmId = r.crm_proposta_id;
        }
        propostaRevisionalRef.current = id;
        // modelo do contrato e honorários salvos nas Configurações do CRM financeiro
        // vem pela API (lista.crm): pelo navegador o banco só libera fin_config para dono/administrador
        const cfgRev = lista.crm || {};
        // o workspace pode ter vários modelos (ex.: veicular e geral): sugere pelo tipo e o vendedor troca no popup
        const modelos = modelosDoWorkspace(cfgRev);
        const idx = modeloSugerido(modelos, p.tipo);
        const preencher = (texto: string) => textoContratoRevisional(p, {
          modelo: texto,
          honorarios_exito: cfgRev.honorarios_exito ?? 30,
          honorarios_entrada: cfgRev.honorarios_entrada ?? 0,
          empresa_nome: lista.config?.empresa_nome || "",
          empresa_cnpj: lista.config?.empresa_cnpj || "",
        });
        const alternativas: { nome: string; conteudo: string; descricao?: string; todos?: boolean }[] = modelos.map(m => ({ nome: m.nome, descricao: m.descricao, conteudo: preencher(m.texto) }));
        // 3 ou mais documentos: opção de mandar todos juntos num envio só (cada um numa página)
        if (modelos.length > 2) alternativas.push({
          nome: "Enviar todos os documentos", todos: true,
          descricao: "Todos num envio só, cada documento numa página. Contrato e notificação extrajudicial vão só os do tipo da proposta.",
          conteudo: preencher(juntarModelos(modelos, p.tipo)),
        });
        await abrirNovoContrato({
          origem: crmId ? "crm" : "avulso",
          proposta_id: crmId ? String(crmId) : "",
          nome: p.cliente_nome || "",
          cpf: (p.cliente_documento || "").replace(/\D/g, ""),
          telefone: (p.cliente_telefone || "").replace(/\D/g, ""),
          titulo: modelos.length > 1 ? modelos[idx].nome : "Contrato de prestação de serviços — Revisão contratual",
          conteudo: alternativas[idx].conteudo,
        }, alternativas.length > 1 ? { alternativas, idx } : undefined);
        window.history.replaceState(null, "", "/crm/contratos");
      } catch (e: any) { setErro(e.message || "Não foi possível preparar o contrato da proposta"); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, permitido, podeCriar]);

  const cards = useMemo(() => [
    { key: "todos" as const, icon: "📄", label: "Contratos gerados", value: resumo.total, note: "Todos os documentos", color: "blue" },
    { key: "assinados" as const, icon: "✅", label: "Assinados", value: resumo.assinados, note: "Concluídos com auditoria", color: "green" },
    { key: "pendentes" as const, icon: "🕒", label: "Pendentes", value: resumo.pendentes, note: "Aguardando o cliente", color: "amber" },
    { key: "expirados" as const, icon: "⌛", label: "Expirados", value: resumo.expirados, note: "Link fora da validade", color: "slate" },
    { key: "problemas" as const, icon: "⚠️", label: "Recusados / erros", value: resumo.problemas, note: "Precisam de atenção", color: "red" },
  ], [resumo]);

  // Proposta revisional aceita que originou este contrato (marca "contrato gerado" ao enviar).
  const propostaRevisionalRef = useRef<string>("");
  const digitadosContratoRef = useRef<Record<string, string>>({});
  const revisionalTratada = useRef(false);

  // ─── Documentos do escritório no contrato avulso (workspaces do Revisional) ───
  // Mesma escolha de minutas do "Gerar contrato" da proposta; os dados que viriam da análise
  // ficam como caixinhas no popup "Dados do contrato".
  type ModelosEscritorio = { modelos: ReturnType<typeof modelosDoWorkspace>; crm: any; usuario: string };
  const [modelosEsc, setModelosEsc] = useState<ModelosEscritorio | null>(null);
  const [modeloAvulso, setModeloAvulso] = useState<{ idx: number; tipo: "veiculo" | "imovel" | "emprestimo" }>({ idx: 0, tipo: "veiculo" });
  const modelosCarregados = useRef(false);
  const voltarAoFormRef = useRef(false);
  async function carregarModelosEscritorio() {
    if (modelosCarregados.current) return;
    modelosCarregados.current = true;
    try {
      const r = await fetch(`/api/revisional/propostas?workspace=${encodeURIComponent(workspaceId)}&so_config=1`, {
        cache: "no-store", headers: { Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token || ""}` },
      });
      if (!r.ok) { if (r.status >= 500 || r.status === 401) modelosCarregados.current = false; return; } // sem Revisional: fica só o texto livre
      const d = await r.json();
      const lista = (d.crm?.modelos_contrato || []).length ? modelosDoWorkspace(d.crm) : [];
      if (!lista.length) return;
      setModelosEsc({ modelos: lista, crm: d.crm || {}, usuario: d.usuario?.nome || "" });
      setModeloAvulso({ idx: modeloSugerido(lista, "veiculo"), tipo: "veiculo" });
    } catch { modelosCarregados.current = false; }
  }
  function usarModeloAvulso() {
    if (!modelosEsc) return;
    const { modelos, crm, usuario } = modelosEsc;
    const tipo = modeloAvulso.tipo;
    const empresa = empresas.find(e => e.id === formContrato.empresa_id);
    const pct = Number(crm.honorarios_exito ?? 0);
    const entrada = crm.honorarios_entrada;
    const vars: Record<string, string> = {
      empresa_nome: empresa?.razao_social || empresa?.nome_fantasia || "",
      empresa_cnpj: empresa?.cnpj ? formatarCnpj(empresa.cnpj) : "",
      empresa_endereco: empresa?.endereco_completo || "",
      tipo_financiamento: TIPO_AVULSO.find(t => t.v === tipo)?.texto || "",
      honorarios_percentual: pct ? `${pct.toLocaleString("pt-BR")}% (por cento)` : "",
      honorarios_entrada: entrada !== undefined && entrada !== null ? (Number(entrada) > 0 ? Number(entrada).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "R$ 0,00 (sem entrada)") : "",
      consultor: usuario,
    };
    const preencher = (texto: string) => aplicarModelo(texto, vars);
    const alternativas: EscolhaModelo["alternativas"] = modelos.map(m => ({ nome: m.nome, descricao: m.descricao, conteudo: preencher(m.texto) }));
    if (modelos.length > 2) alternativas.push({
      nome: "Enviar todos os documentos", todos: true,
      descricao: "Todos num envio só, cada documento numa página. Contrato e notificação extrajudicial vão só os do tipo escolhido.",
      conteudo: preencher(juntarModelos(modelos, tipo)),
    });
    const idx = Math.min(modeloAvulso.idx, alternativas.length - 1);
    const alt = alternativas[idx];
    voltarAoFormRef.current = true;   // "Cancelar" no popup volta para este formulário
    abrirDadosPendentes(
      { ...formContrato, conteudo: alt.conteudo, titulo: alt.todos ? "Contrato e documentos" : alt.nome, pdf_base64: "", pdf_nome: "" },
      { alternativas, idx },
      { valores: { cliente_email: formContrato.email || "", parcela_balao: "não há", parcela_balao_corrigida: "não há", intencao_quitacao: "não", numero_proposta: "—" }, nums: {} },
    );
  }

  async function abrirNovoContrato(preenchido?: Partial<FormContrato>, escolha?: EscolhaModelo) {
    setErro(""); setEditando(null);
    void carregarModelosEscritorio();
    voltarAoFormRef.current = false;
    try {
      const response = await requisicao(`/api/contratos/clientes?workspaceId=${encodeURIComponent(workspaceId)}`);
      const data = await response.json();
      setClientes(data.clientes || []);
      setConexoes(data.conexoes || []);
      const empresaResponse = await requisicao(`/api/contratos/empresa?workspaceId=${encodeURIComponent(workspaceId)}`);
      const empresaData = await empresaResponse.json();
      const lista: EmpresaContrato[] = empresaData.empresas || [];
      const reps: Representante[] = lista.flatMap(e => e.representantes.map(r => ({ ...r, id: String(r.id), empresa_id: e.id })));
      if (!reps.length) throw new Error("Cadastre uma empresa e ao menos um representante antes de criar contratos");
      setEmpresas(lista); setRepresentantes(reps);
      const primeira = lista.find(e => e.representantes.length);
      const base = { ...FORM_INICIAL, empresa_id: primeira?.id || "", representante_id: String(representantePadrao(primeira)?.id || ""), canal_id: String(data.conexoes?.find((c: Conexao) => c.status === "conectado")?.id || data.conexoes?.[0]?.id || "") };
      const p0 = preenchido;
      if (p0?.proposta_id) {
        // completa com o que o CRM tem (e-mail costuma estar lá)
        const cli = (data.clientes || []).find((c: ClienteCRM) => String(c.id) === String(p0.proposta_id));
        if (cli) preenchido = { ...p0, email: p0.email || cli.email || "", telefone: p0.telefone || cli.telefone1 || cli.telefone2 || "" };
        else preenchido = { ...p0, origem: "avulso" };
      }
      // Marcadores ainda abertos no texto: completa com a empresa escolhida aqui e o e-mail do CRM.
      if (preenchido?.conteudo) {
        const vars: Record<string, string> = {
          empresa_nome: primeira?.razao_social || primeira?.nome_fantasia || "",
          empresa_cnpj: primeira?.cnpj ? formatarCnpj(primeira.cnpj) : "",
          empresa_endereco: primeira?.endereco_completo || "",
          cliente_email: preenchido.email || "",
        };
        preenchido = { ...preenchido, conteudo: aplicarModelo(preenchido.conteudo, vars) };
        if (escolha) escolha = { ...escolha, alternativas: escolha.alternativas.map(a => ({ ...a, conteudo: aplicarModelo(a.conteudo, vars) })) };
      }
      const formPronto = { ...base, ...(preenchido || {}) } as FormContrato;
      // Contrato de modelo com dados a completar (ou com mais de um modelo): primeiro o popup, depois o formulário.
      if (preenchido?.conteudo && (escolha || /\{[a-z_]+\}/.test(formPronto.conteudo))) { abrirDadosPendentes(formPronto, escolha); return; }
      setFormContrato(formPronto);
      setCriando(true);
    } catch (e: any) { setErro(e.message || "Não foi possível preparar o novo contrato"); }
  }

  // ─── Popup "Dados do contrato": caixinhas para os marcadores que faltam ───
  type EscolhaModelo = { alternativas: { nome: string; conteudo: string; descricao?: string; todos?: boolean }[]; idx: number };
  const [dadosPend, setDadosPend] = useState<null | { form: FormContrato; chaves: string[]; valores: Record<string, string>; nums: Record<string, number>; erro: string; escolha?: EscolhaModelo }>(null);
  function abrirDadosPendentes(formOriginal: FormContrato, escolha?: EscolhaModelo, anterior?: { valores: Record<string, string>; nums: Record<string, number> }) {
    // o que o formulário já sabe entra sozinho (nome, CPF, telefone, data)
    const dig = (s: string) => String(s || "").replace(/\D/g, "");
    const cpf = dig(formOriginal.cpf);
    const tel = dig(formOriginal.telefone).replace(/^55(?=\d{10,11}$)/, "");
    const form = { ...formOriginal, conteudo: aplicarModelo(formOriginal.conteudo, {
      cliente_nome: formOriginal.nome || "",
      cliente_cpf: cpf.length === 11 ? cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : formOriginal.cpf || "",
      cliente_telefone: tel.length >= 10 ? tel.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3") : formOriginal.telefone || "",
      data_hoje: new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }),
    }) };
    const chaves = [...new Set((form.conteudo.match(/\{([a-z_]+)\}/g) || []).map(m => m.slice(1, -1)))].filter(k => k !== "cliente_email");
    setDadosPend({ form, chaves, valores: anterior?.valores || { cliente_email: form.email || "" }, nums: anterior?.nums || {}, erro: "", escolha });
    setCriando(false);
  }
  // troca o modelo no popup mantendo o que já foi digitado
  function trocarModeloPendente(idx: number) {
    if (!dadosPend?.escolha) return;
    const alt = dadosPend.escolha.alternativas[idx];
    if (!alt) return;
    abrirDadosPendentes({ ...dadosPend.form, conteudo: alt.conteudo, titulo: alt.todos ? "Contrato e documentos" : alt.nome }, { ...dadosPend.escolha, idx }, { valores: dadosPend.valores, nums: dadosPend.nums });
  }
  function confirmarDadosPendentes() {
    if (!dadosPend) return;
    const v = { ...dadosPend.valores };
    for (const k of Object.keys(CAMPO_MOEDA)) if (dadosPend.chaves.includes(k)) v[k] = (dadosPend.nums[k] || 0) > 0 ? dadosPend.nums[k].toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "";
    if (dadosPend.chaves.includes("cartao_final") && !/^\d{4}$/.test(String(v.cartao_final || "").trim())) { setDadosPend({ ...dadosPend, erro: "Final do cartão: informe os 4 últimos números" }); return; }
    const faltando = [...dadosPend.chaves, "cliente_email"].filter(k => !String(v[k] || "").trim()).map(k => CAMPO_DADO[k]?.rotulo || k);
    if (faltando.length) { setDadosPend({ ...dadosPend, erro: `Preencha: ${faltando.join(", ")}` }); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.cliente_email.trim())) { setDadosPend({ ...dadosPend, erro: "E-mail do cliente inválido" }); return; }
    if (dadosPend.chaves.includes("cliente_cep") && v.cliente_cep.replace(/\D/g, "").length !== 8) { setDadosPend({ ...dadosPend, erro: "CEP precisa ter 8 números" }); return; }
    const email = v.cliente_email.trim();
    const conteudo = aplicarModelo(dadosPend.form.conteudo, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x).trim()])));
    // Guarda o que o vendedor digitou: vai para o cadastro do cliente (ficha da Pré-Venda).
    digitadosContratoRef.current = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x ?? "").trim()]).filter(([, x]) => x));
    // avulso: o que foi digitado no popup completa o formulário (nome, CPF, telefone)
    const f = dadosPend.form;
    setFormContrato({ ...f, conteudo, email,
      nome: f.nome || String(v.cliente_nome || "").trim(),
      cpf: f.cpf || String(v.cliente_cpf || "").replace(/\D/g, ""),
      telefone: f.telefone || String(v.cliente_telefone || "").replace(/\D/g, "") });
    setDadosPend(null);
    setErro("");
    setCriando(true);
  }

  async function abrirEditarContrato(contrato: Contrato) {
    setErro("");
    try {
      const response = await requisicao(`/api/contratos/clientes?workspaceId=${encodeURIComponent(workspaceId)}`);
      const data = await response.json();
      setClientes(data.clientes || []);
      setConexoes(data.conexoes || []);
      const empresaResponse = await requisicao(`/api/contratos/empresa?workspaceId=${encodeURIComponent(workspaceId)}`);
      const empresaData = await empresaResponse.json();
      const lista: EmpresaContrato[] = empresaData.empresas || [];
      const reps: Representante[] = lista.flatMap(e => e.representantes.map(r => ({ ...r, id: String(r.id), empresa_id: e.id })));
      if (!reps.length) throw new Error("Cadastre uma empresa e ao menos um representante antes de criar contratos");
      setEmpresas(lista); setRepresentantes(reps);
      const signatarios = contrato.signatarios || [];
      const representanteAtual = signatarios.find(item => item.ordem === 1);
      const clienteAtual = signatarios.find(item => item.papel === "cliente") || signatarios.find(item => item.ordem === 2);
      const snapshot = representanteAtual?.empresa_snapshot;
      const empresaAnterior = empresaDoContrato(lista, snapshot);
      if (snapshot?.empresa_id && !empresaAnterior) throw new Error("A empresa deste contrato não está disponível no cadastro do workspace");
      const candidatos = reps.filter(item => (!empresaAnterior || item.empresa_id === empresaAnterior.id) &&
        (snapshot?.representante_id ? item.id === snapshot.representante_id :
          ((representanteAtual?.email && item.email === representanteAtual.email) || item.nome === representanteAtual?.nome)));
      const representanteSelecionado = candidatos.length === 1 ? candidatos[0] : undefined;
      const adicionais: ParticipanteAdicional[] = signatarios.filter(item => item.ordem > 2).map(item => ({
        id_local: item.id || "participante-" + item.ordem,
        papel: item.papel,
        papel_label: item.papel_label || (item.papel === "testemunha" ? "Testemunha" : "Signat\u00e1rio"),
        assinatura_opcoes: opcoesAssinatura(item.assinatura_opcoes || item.empresa_snapshot?.assinatura_opcoes, contrato.exigir_documento_identidade),
        nome: item.nome || "", cpf: "", email: item.email || "", numero: item.numero || "", otp_meio: item.otp_meio || "email",
      }));
      setEditando(contrato);
      setFormContrato({
        ...FORM_INICIAL,
        empresa_id: empresaAnterior?.id || representanteSelecionado?.empresa_id || "",
        representante_id: String(representanteSelecionado?.id || ""),
        otp_meio_representante: representanteAtual?.otp_meio || "email",
        otp_meio_cliente: clienteAtual?.otp_meio || "email",
        assinatura_opcoes_representante: opcoesAssinatura(representanteAtual?.assinatura_opcoes || representanteAtual?.empresa_snapshot?.assinatura_opcoes, contrato.exigir_documento_identidade),
        assinatura_opcoes_cliente: opcoesAssinatura(clienteAtual?.assinatura_opcoes || clienteAtual?.empresa_snapshot?.assinatura_opcoes, contrato.exigir_documento_identidade),
        participantes_adicionais: adicionais,
        origem: contrato.origem === "crm" ? "crm" : "avulso",
        proposta_id: contrato.proposta_id ? String(contrato.proposta_id) : "",
        nome: contrato.nome_signatario || "", cpf: "", email: contrato.email_signatario || "",
        telefone: contrato.numero || "", canal_id: String(contrato.canal_id || ""),
        titulo: String(contrato.contrato_nome || "Contrato").replace(/\.pdf$/i, ""),
        conteudo: "", pdf_base64: "", pdf_nome: "",
        exigir_documento_identidade: contrato.exigir_documento_identidade === true,
      });
      setCriando(true);
    } catch (e: any) { setErro(e.message || "Não foi possível preparar a edição"); }
  }

  async function reenviarContrato(contrato: Contrato) {
    setReenviando(contrato.id); setErro("");
    try {
      const response = await requisicao(`/api/contratos/${contrato.id}/reenviar`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, expira_horas: 48, modo_assinatura: contrato.modo_assinatura }),
      });
      const data = await response.json();
      await carregar(paginacao.pagina, true);
      const avisos: string[] = [];
      const entregaAtual = data.entrega || data.entregas?.[0];
      if (entregaAtual) {
        if (entregaAtual.whatsapp_enviado === false) avisos.push(`WhatsApp: ${entregaAtual.erro_whatsapp || "não enviado"}`);
        if (!entregaAtual.email_enviado) avisos.push(`E-mail: ${entregaAtual.erro_email || "não enviado"}`);
      } else {
        if (!data.enviado) avisos.push(`WhatsApp: ${data.erro_envio || "não enviado"}`);
        if (!data.email_enviado) avisos.push(`E-mail: ${data.erro_email || "não enviado"}`);
      }
      if (avisos.length) alert(`Reenvio processado, mas houve falha em um canal:\n\n${avisos.join("\n")}`);
      else alert(contrato.status === "concluida" ? "Contrato assinado reenviado aos participantes!" : "Contrato e novo link reenviados ao participante atual!");
    } catch (e: any) { setErro(e.message || "Não foi possível reenviar o contrato"); }
    finally { setReenviando(""); }
  }
  async function copiarLinkAssinatura(contrato: Contrato, signatario: SignatarioContrato) {
    if (!signatario.id) return setErro("Signat\u00e1rio sem identificador v\u00e1lido");
    setCopiandoLink(signatario.id); setErro("");
    try {
      const response = await requisicao(
        `/api/contratos/${contrato.id}/signatarios/${signatario.id}/link`,
        {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId, expira_horas: 48 }),
        }
      );
      const data = await response.json();
      const link = String(data.link || "");
      if (!link) throw new Error("O backend n\u00e3o retornou o link de assinatura");
      try {
        await navigator.clipboard.writeText(link);
        alert(`Link de ${signatario.nome} copiado para a \u00e1rea de transfer\u00eancia.`);
      } catch {
        window.prompt("Copie o link de assinatura:", link);
      }
    } catch (e: any) { setErro(e.message || "N\u00e3o foi poss\u00edvel obter o link de assinatura"); }
    finally { setCopiandoLink(""); }
  }
  async function excluirContrato(contrato: Contrato) {
    const aviso = contrato.status === "concluida"
      ? "Este contrato assinado sairá do painel. A evidência será preservada internamente para segurança jurídica. Deseja excluir?"
      : "Este contrato sairá do painel e o link de assinatura será invalidado. Deseja excluir?";
    if (!window.confirm(aviso)) return;
    setExcluindo(contrato.id); setErro("");
    try {
      await requisicao(`/api/contratos/${contrato.id}`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      setSelecionado(null);
      await carregar(1, true);
    } catch (e: any) { setErro(e.message || "Não foi possível excluir o contrato"); }
    finally { setExcluindo(""); }
  }
  function escolherCliente(propostaId: string) {
    const cliente = clientes.find(item => String(item.id) === propostaId);
    setFormContrato(atual => ({
      ...atual, proposta_id: propostaId, nome: cliente?.nome || "", cpf: cliente?.cpf || "",
      email: cliente?.email || "", telefone: cliente?.telefone1 || cliente?.telefone2 || "",
    }));
  }

  function carregarPdf(file?: File) {
    if (!file) return;
    if (file.type !== "application/pdf") { setErro("Envie somente arquivo PDF"); return; }
    if (file.size > 3 * 1024 * 1024) { setErro("O PDF deve ter no máximo 3 MB"); return; }
    const reader = new FileReader();
    reader.onload = () => setFormContrato(atual => ({ ...atual, pdf_base64: String(reader.result || ""), pdf_nome: file.name }));
    reader.onerror = () => setErro("Não foi possível ler o PDF");
    reader.readAsDataURL(file);
  }

  function adicionarParticipante() {
    setFormContrato(atual => ({
      ...atual,
      participantes_adicionais: [...atual.participantes_adicionais, {
        id_local: "participante-" + Date.now() + "-" + Math.random().toString(16).slice(2),
        assinatura_opcoes: opcoesAssinatura(),
        papel: "testemunha", papel_label: "Testemunha", nome: "", cpf: "", email: "", numero: "", otp_meio: "email",
      }],
    }));
  }

  function atualizarParticipante(id: string, patch: Partial<ParticipanteAdicional>) {
    setFormContrato(atual => ({
      ...atual,
      participantes_adicionais: atual.participantes_adicionais.map(item => item.id_local === id ? { ...item, ...patch } : item),
    }));
  }

  function removerParticipante(id: string) {
    setFormContrato(atual => ({
      ...atual,
      participantes_adicionais: atual.participantes_adicionais.filter(item => item.id_local !== id),
    }));
  }

  const canalWaba = conexoes.find(c => String(c.id) === String(formContrato.canal_id))?.tipo === "waba";

  function alterarCanal(canal_id: string) {
    setFormContrato(atual => ({
      ...atual,
      canal_id,
      otp_meio_representante: canal_id ? atual.otp_meio_representante : "email",
      otp_meio_cliente: canal_id ? atual.otp_meio_cliente : "email",
      participantes_adicionais: atual.participantes_adicionais.map(item => canal_id ? item : { ...item, otp_meio: "email" }),
    }));
  }

  async function criarContrato() {
    if (!formContrato.nome.trim() || !formContrato.empresa_id || !formContrato.representante_id) {
      setErro("Informe o cliente, a empresa e seu representante"); return;
    }
    if (formContrato.assinatura_opcoes_representante.exigir_otp && formContrato.otp_meio_representante === "whatsapp" && !formContrato.canal_id) {
      setErro("Selecione um canal para o representante receber o OTP pelo WhatsApp"); return;
    }
    if (formContrato.assinatura_opcoes_cliente.exigir_otp && formContrato.otp_meio_cliente === "whatsapp" && (!formContrato.canal_id || formContrato.telefone.replace(/\D/g, "").length < 10)) {
      setErro("Para OTP por WhatsApp, selecione o canal e informe o telefone do cliente"); return;
    }
    if (formContrato.assinatura_opcoes_cliente.whatsapp_flow && canalWaba && formContrato.telefone.replace(/\D/g, "").length < 10) {
      setErro("Para assinar pelo WhatsApp, informe o telefone WhatsApp do cliente"); return;
    }
    const participanteInvalido = formContrato.participantes_adicionais.find(item =>
      item.nome.trim().length < 3 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email.trim()) ||
      (item.assinatura_opcoes.exigir_otp && item.otp_meio === "whatsapp" && (!formContrato.canal_id || item.numero.replace(/\D/g, "").length < 10))
    );
    if (participanteInvalido) {
      setErro("Revise nome, e-mail e meio de OTP dos participantes adicionais"); return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formContrato.email.trim())) {
      setErro("Informe um e-mail válido para o envio do contrato"); return;
    }
    if (formContrato.origem === "crm" && !formContrato.proposta_id) { setErro("Escolha um cliente do CRM"); return; }
    if (!editando && !formContrato.pdf_base64 && formContrato.conteudo.trim().length < 30) { setErro("Escreva o contrato ou anexe um PDF pronto"); return; }
    if (!formContrato.pdf_base64) {
      const abertos = [...new Set(aplicarModelo(formContrato.conteudo, { cliente_email: formContrato.email.trim() }).match(/\{[a-z_]+\}/g) || [])];
      // Falta dado no texto: abre o popup com caixinhas em vez de mandar procurar no texto.
      if (abertos.length) { abrirDadosPendentes(formContrato); return; }
    }
    setSalvando(true); setErro("");
    try {
      const endpoint = editando ? `/api/contratos/${editando.id}/editar` : "/api/contratos/criar";
      const response = await requisicao(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, proposta_id: formContrato.origem === "crm" ? Number(formContrato.proposta_id) : null,
          canal_id: formContrato.canal_id ? Number(formContrato.canal_id) : null, numero: formContrato.telefone, nome_signatario: formContrato.nome,
          cpf: formContrato.cpf, email_signatario: formContrato.email, titulo: formContrato.titulo,
          // marcador do modelo que só se completa com o e-mail digitado aqui
          conteudo: aplicarModelo(formContrato.conteudo, { cliente_email: formContrato.email.trim() }), pdf_base64: formContrato.pdf_base64, mensagem: formContrato.mensagem,
          expira_horas: formContrato.expira_horas, exigir_localizacao: formContrato.exigir_localizacao, exigir_documento_identidade: formContrato.exigir_documento_identidade,
          empresa_id: formContrato.empresa_id, representante_id: formContrato.representante_id, otp_meio_representante: formContrato.otp_meio_representante,
          assinatura_opcoes_representante: formContrato.assinatura_opcoes_representante, assinatura_opcoes_cliente: formContrato.assinatura_opcoes_cliente,
          otp_meio_cliente: formContrato.otp_meio_cliente, participantes_adicionais: formContrato.participantes_adicionais,
          modo_assinatura: editando?.modo_assinatura || "envelope_v1" }),
      });
      const data = await response.json();
      const eraEdicao = Boolean(editando);
      // Pré-Venda: grava os dados do contrato no cadastro do cliente do CRM.
      if (formContrato.origem === "crm" && formContrato.proposta_id) {
        await salvarDadosContratoNoCrm(supabase, workspaceId, Number(formContrato.proposta_id), formContrato.conteudo, { ...digitadosContratoRef.current, cliente_email: formContrato.email.trim() })
          .catch(() => undefined);
      }
      digitadosContratoRef.current = {};
      if (!eraEdicao && propostaRevisionalRef.current) {
        await requisicao(`/api/revisional/propostas/${propostaRevisionalRef.current}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspace: workspaceId, acao: "contrato_gerado" }),
        }).catch(() => undefined);
        propostaRevisionalRef.current = "";
      }
      setCriando(false); setEditando(null); await carregar(1, true);
      // Empresa com assinatura automática: o convite da empresa não importa, o link já foi para o cliente.
      if (data.assinatura_empresa === "concluida") {
        alert(eraEdicao ? "Nova versão criada. A empresa já assinou com o carimbo e o link foi enviado ao cliente." : "Contrato criado. A empresa já assinou com o carimbo e o link foi enviado ao cliente!");
        return;
      }
      if (data.aviso) { alert(data.aviso); return; }
      const avisos: string[] = [];
      const entregaAtual = data.entrega || data.entregas?.[0];
      if (entregaAtual) {
        if (entregaAtual.whatsapp_enviado === false) avisos.push(`WhatsApp: ${entregaAtual.erro_whatsapp || "não enviado"}`);
        if (!entregaAtual.email_enviado) avisos.push(`E-mail: ${entregaAtual.erro_email || "não enviado"}`);
      } else {
        if (!data.enviado) avisos.push(`WhatsApp: ${data.erro_envio || "não enviado"}`);
        if (!data.email_enviado) avisos.push(`E-mail: ${data.erro_email || "não enviado"}`);
      }
      if (avisos.length) {
        if (data.link) await navigator.clipboard?.writeText(data.link).catch(() => {});
        alert(`Contrato criado, mas houve falha em um canal:\n\n${avisos.join("\n")}${data.link ? `\n\nO link foi copiado:\n${data.link}` : ""}`);
      } else alert(eraEdicao ? "Nova versão criada e enviada; o link anterior foi revogado!" : "Contrato criado. Cada participante receberá o convite automaticamente na sua vez!");
    } catch (e: any) { setErro(e.message || "Não foi possível criar o contrato"); }
    finally { setSalvando(false); }
  }
  async function baixar(contrato: Contrato) {
    setBaixando(contrato.id);
    setErro("");
    try {
      const response = await requisicao(`/api/contratos/${contrato.id}/arquivo?workspaceId=${encodeURIComponent(workspaceId)}`);
      const blob = await lerPdfAssinado(response);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = nomePdfAssinado(contrato.contrato_nome || contrato.id);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e: any) {
      setErro(e.message || "Não foi possível baixar o PDF");
    } finally {
      setBaixando("");
    }
  }

  if (permissaoCarregando || !modulosCarregados || (carregando && !workspaceId)) {
    return <div className={styles.loadingPage}><div className={styles.spinner}/><span>Carregando módulo Contratos…</span></div>;
  }
  if (!permitido) return null;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>WOLF CONTRATOS</span>
          <h1>Contratos e assinaturas</h1>
          <p>Acompanhe cada documento, assinatura eletrônica e evidência do seu workspace.</p>
          <div style={{ marginTop: 9, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><span style={{ background: "#D1FAE5", color: "#3730a3", borderRadius: 999, padding: "5px 10px", fontSize: 11, fontWeight: 850, textTransform: "capitalize" }}>Plano {planoUso.nome}</span><span style={{ color: "#64748b", fontSize: 11 }}>{planoUso.limite_mensal === null ? `${planoUso.usados_mes} contratos usados neste mês · ilimitado` : `${planoUso.usados_mes} de ${planoUso.limite_mensal} contratos usados neste mês`}</span></div>
        </div>
        <div className={styles.headerActions}>
          {podeConfigurar && <button className={styles.refreshButton} onClick={() => router.push("/crm/contratos/configuracoes")}>Empresas e representantes</button>}
          {podeCriar && <button className={styles.newButton} onClick={() => abrirNovoContrato()}>＋ Novo contrato</button>}
          <button className={styles.refreshButton} onClick={() => carregar(paginacao.pagina, true)} disabled={atualizando}>
            <span className={atualizando ? styles.spin : ""}>↻</span> {atualizando ? "Atualizando" : "Atualizar"}
          </button>
        </div>
      </header>

      <section className={styles.cards} aria-label="Resumo dos contratos">
        {cards.map(card => (
          <button key={card.key} className={`${styles.kpi} ${styles[`kpi_${card.color}`]} ${filtro === card.key ? styles.kpiActive : ""}`} onClick={() => { setFiltro(card.key); setSelecionado(null); }}>
            <span className={styles.kpiIcon}>{<IconeEmoji e={card.icon} />}</span>
            <span><small>{card.label}</small><strong>{card.value.toLocaleString("pt-BR")}</strong><em>{card.note}</em></span>
          </button>
        ))}
      </section>

      <section className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.searchBox}>
            <span>⌕</span>
            <input value={busca} onChange={e => setBusca(e.target.value)} onKeyDown={e => { if (e.key === "Enter") setBuscaAplicada(busca.trim()); }} placeholder="Buscar por cliente, telefone ou documento" />
            {(busca || buscaAplicada) && <button onClick={() => { setBusca(""); setBuscaAplicada(""); }}>×</button>}
          </div>
          <button className={styles.searchButton} onClick={() => setBuscaAplicada(busca.trim())}>Buscar</button>
          <span className={styles.resultCount}>{paginacao.total.toLocaleString("pt-BR")} resultado(s)</span>
        </div>

        {erro && <div className={styles.alert}><span>!</span>{erro}<button onClick={() => setErro("")}>×</button></div>}

        {carregando ? (
          <div className={styles.loadingTable}><div className={styles.spinner}/><span>Consultando contratos…</span></div>
        ) : contratos.length === 0 ? (
          <div className={styles.empty}><div>📄</div><h2>Nenhum contrato encontrado</h2><p>Os contratos criados pelo bloco Assinatura Wolf aparecerão aqui automaticamente.</p></div>
        ) : (
          <div className={styles.tableWrap}>
            <table>
              <thead><tr><th>Cliente / documento</th><th>Status</th><th>Criado</th><th>Assinatura</th><th>Validação</th><th></th></tr></thead>
              <tbody>{contratos.map(contrato => {
                const estado = STATUS[contrato.status] || { label: contrato.status, className: styles.statusExpired };
                return <tr key={contrato.id}>
                  <td><div className={styles.person}><span>{contrato.nome_signatario?.slice(0,1).toUpperCase() || "?"}</span><div><b>{contrato.nome_signatario}</b><small>{contrato.contrato_nome} · {contrato.origem === "crm" ? `CRM #${contrato.proposta_id}` : contrato.origem === "avulso" ? "Avulso" : "Fluxo da IA"}</small><em>{contrato.numero}{contrato.cpf_ultimos4 ? ` · CPF final ${contrato.cpf_ultimos4}` : ""}</em></div></div></td>
                  <td><span className={`${styles.status} ${estado.className}`}>{estado.label}</span>{contrato.signatarios?.length ? <div className={styles.signerFlow}>{contrato.signatarios.map(s => <small key={s.id || s.ordem} className={s.status === "concluida" ? styles.signerDone : styles.signerWaiting}>{s.papel_label || (s.papel === "empresa" ? "Empresa" : s.papel === "cliente" ? "Cliente" : "Signat\u00e1rio")}: {s.status === "concluida" ? "assinado" : s.status === "pendente" ? "pendente" : "aguardando"}</small>)}</div> : null}</td>
                  <td><b className={styles.date}>{dataHora(contrato.created_at)}</b><small className={styles.subdate}>{contrato.canal_id ? `Canal ${contrato.canal_id}` : "Envio por e-mail"}</small></td>
                  <td><b className={styles.date}>{dataHora(contrato.assinatura_em)}</b><small className={styles.subdate}>{contrato.status === "concluida" ? "OTP confirmado" : `Expira ${dataHora(contrato.expira_em)}`}</small></td>
                  <td><span className={styles.evidence}>{contrato.biometria_status === "selfie_evidencia" ? "Selfie evidência" : "Aguardando"}</span></td>
                  <td><div className={styles.actions}><button onClick={() => setSelecionado(contrato)}>Detalhes</button>{podeEditar && <button onClick={() => abrirEditarContrato(contrato)}>Editar</button>}{podeReenviar && <button onClick={() => reenviarContrato(contrato)} disabled={reenviando === contrato.id}>{reenviando === contrato.id ? "Reenviando…" : "Reenviar"}</button>}{podeExcluir && <button className={styles.deleteButton} onClick={() => excluirContrato(contrato)} disabled={excluindo === contrato.id}>{excluindo === contrato.id ? "Excluindo…" : "Excluir"}</button>}{podeBaixarContrato(contrato) && contrato.status === "concluida" && <button className={styles.viewSigned} onClick={() => setVisualizando(contrato)}>Ver assinado</button>}{podeBaixarContrato(contrato) && contrato.status === "concluida" && <button className={styles.download} onClick={() => baixar(contrato)} disabled={baixando === contrato.id}>{baixando === contrato.id ? "Baixando…" : "Baixar PDF"}</button>}</div></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        )}

        {paginacao.paginas > 1 && <div className={styles.pagination}><button disabled={paginacao.pagina <= 1} onClick={() => carregar(paginacao.pagina - 1)}>Anterior</button><span>Página <b>{paginacao.pagina}</b> de {paginacao.paginas}</span><button disabled={paginacao.pagina >= paginacao.paginas} onClick={() => carregar(paginacao.pagina + 1)}>Próxima</button></div>}
      </section>

      <footer className={styles.footer}>Documentos privados · acesso por workspace e permissão · hashes SHA-256 e auditoria Wolf</footer>

      {dadosPend && (() => {
        const set = (k: string, val: string) => setDadosPend(d => d && ({ ...d, erro: "", valores: { ...d.valores, [k]: val } }));
        const ordem = ["cliente_nome", "cliente_cpf", "cliente_telefone", "cliente_email", "cliente_nacionalidade", "cliente_estado_civil", "cliente_profissao", "cliente_rg", "cliente_cep", "cliente_endereco", "banco", "numero_contrato_banco", "veiculo_modelo", "veiculo_ano", "veiculo_placa", "prazo", "parcela_atual", "parcela_atual_extenso", "honorarios_valor", "honorarios_valor_extenso", "forma_pagamento", "cartao_bandeira", "cartao_final"];
        const campos = ["cliente_email", ...dadosPend.chaves].sort((a, b) => (ordem.indexOf(a) + 1 || 99) - (ordem.indexOf(b) + 1 || 99));
        const inp: React.CSSProperties = { width: "100%", boxSizing: "border-box", height: 44, borderRadius: 12, border: "1px solid #E6ECEA", background: "#F7FAF9", padding: "0 12px", fontSize: 14, fontWeight: 600, color: "#0F172A", outline: "none" };
        return (
          <div className={styles.modalBackdrop} onMouseDown={e => { if (e.target === e.currentTarget) setDadosPend(null); }}>
            <div role="dialog" aria-label="Dados do contrato" style={{ background: "#fff", borderRadius: 22, width: "min(640px, 100%)", maxHeight: "92vh", overflowY: "auto", boxShadow: "0 30px 80px -20px rgba(15,23,42,.45)" }}>
              <div style={{ padding: "20px 24px 6px" }}>
                <span style={{ color: "var(--w-600)", fontSize: 12, fontWeight: 900, letterSpacing: 1 }}>GERAR CONTRATO</span>
                <h2 style={{ margin: "6px 0 4px", fontSize: 21, color: "#0F172A" }}>Dados do contrato · {dadosPend.form.nome || "cliente"}</h2>
                <p style={{ margin: 0, color: "#64748b", fontSize: 13.5 }}>Preencha só estes campos. O resto do contrato já está pronto.</p>
              </div>
              {dadosPend.escolha && (
                <div style={{ padding: "14px 24px 0" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: "#475569", marginBottom: 6 }}>{dadosPend.escolha.alternativas.length > 2 ? "Qual documento enviar" : "Modelo do contrato"}</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {dadosPend.escolha.alternativas.map((a, i) => {
                      const sel = i === dadosPend.escolha!.idx;
                      return (
                        <button key={i} type="button" onClick={() => trocarModeloPendente(i)}
                          style={{ flex: a.todos ? "1 1 100%" : "1 1 200px", minHeight: 44, borderRadius: 12, cursor: "pointer", padding: "8px 14px", fontSize: 14, fontWeight: 800, textAlign: "left",
                            border: sel ? "2px solid var(--w-600)" : a.todos ? "1.5px dashed var(--w-400, #34d399)" : "1px solid #E6ECEA", background: sel ? "var(--w-50)" : "#fff", color: sel ? "var(--w-700)" : "#475569" }}>
                          {sel ? "● " : "○ "}{a.nome}
                          {a.descricao && <span style={{ display: "block", marginTop: 3, fontSize: 12, fontWeight: 500, color: sel ? "var(--w-700)" : "#94a3b8", lineHeight: 1.35 }}>{a.descricao}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div style={{ padding: "16px 24px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
                {campos.map(k => {
                  const def = CAMPO_DADO[k] || { rotulo: k.replace(/_/g, " ") };
                  const val = dadosPend.valores[k] || "";
                  return (
                    <label key={k} style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, fontWeight: 800, color: "#475569", gridColumn: def.largo ? "1 / -1" : undefined }}>
                      {def.rotulo}
                      {CAMPO_MOEDA[k] ? (
                        <input inputMode="numeric" style={inp} placeholder="R$ 0,00"
                          value={dadosPend.nums[k] ? dadosPend.nums[k].toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : ""}
                          onChange={e => {
                            const n = Number(e.target.value.replace(/\D/g, "") || 0) / 100;
                            setDadosPend(d => d && ({ ...d, erro: "", nums: { ...d.nums, [k]: n }, valores: { ...d.valores, [CAMPO_MOEDA[k]]: n > 0 ? reaisPorExtenso(n) : "" } }));
                          }} />
                      ) : def.opcoes ? (
                        <select style={inp} value={val} onChange={e => set(k, e.target.value)}>
                          <option value="">Selecione…</option>
                          {def.opcoes.map(o => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        <>
                          <input style={inp} value={val} placeholder={def.placeholder} list={def.sugestoes ? `sug-${k}` : undefined}
                            type={k === "cliente_email" ? "email" : "text"}
                            onChange={e => set(k, k === "cliente_cep" ? e.target.value.replace(/\D/g, "").slice(0, 8).replace(/^(\d{5})(\d)/, "$1-$2") : e.target.value)} />
                          {def.sugestoes && <datalist id={`sug-${k}`}>{def.sugestoes.map(s => <option key={s} value={s} />)}</datalist>}
                        </>
                      )}
                      {Object.values(CAMPO_MOEDA).includes(k) && <small style={{ fontWeight: 500, color: "#94a3b8" }}>Preenchido sozinho a partir do valor; ajuste se precisar.</small>}
                    </label>
                  );
                })}
              </div>
              {dadosPend.erro && <div style={{ margin: "0 24px", background: "#FEF2F2", color: "#B91C1C", borderRadius: 12, padding: "10px 14px", fontSize: 13, fontWeight: 700 }}>{dadosPend.erro}</div>}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, padding: "16px 24px 22px" }}>
                <button onClick={() => { setDadosPend(null); if (voltarAoFormRef.current) setCriando(true); }} style={{ height: 44, borderRadius: 12, border: "1px solid #E6ECEA", background: "#fff", padding: "0 18px", fontWeight: 800, color: "#475569", cursor: "pointer" }}>Cancelar</button>
                <button onClick={confirmarDadosPendentes} style={{ height: 44, borderRadius: 12, border: 0, background: "linear-gradient(135deg,var(--w-500),var(--w-600) 60%,var(--w-700))", padding: "0 22px", fontWeight: 900, color: "#fff", cursor: "pointer", boxShadow: "0 12px 24px -12px rgba(5,150,105,.8)" }}>Continuar para o contrato →</button>
              </div>
            </div>
          </div>
        );
      })()}
      {criando && <div className={styles.modalBackdrop} onMouseDown={e => { if (e.target === e.currentTarget && !salvando) { setCriando(false); setEditando(null); } }}>
        <section className={`${styles.modal} ${styles.createModal}`} role="dialog" aria-modal="true">
          <header><div><span>{editando ? "NOVA VERSÃO" : "NOVO DOCUMENTO"}</span><h2>{editando ? "Editar contrato" : "Criar contrato"}</h2><p>{editando ? "A nova versão revoga o link anterior e é reenviada ao cliente." : "Use um cliente do CRM ou crie um contrato avulso."}</p></div><button disabled={salvando} onClick={() => { setCriando(false); setEditando(null); }}>×</button></header>
          <div className={styles.sourceTabs}>
            <button className={formContrato.origem === "crm" ? styles.sourceActive : ""} onClick={() => setFormContrato({ ...FORM_INICIAL, origem: "crm", empresa_id: formContrato.empresa_id, representante_id: formContrato.representante_id, canal_id: formContrato.canal_id, otp_meio_representante: formContrato.otp_meio_representante, otp_meio_cliente: formContrato.otp_meio_cliente, participantes_adicionais: formContrato.participantes_adicionais })}>Cliente do CRM</button>
            <button className={formContrato.origem === "avulso" ? styles.sourceActive : ""} onClick={() => setFormContrato({ ...FORM_INICIAL, origem: "avulso", empresa_id: formContrato.empresa_id, representante_id: formContrato.representante_id, canal_id: formContrato.canal_id, otp_meio_representante: formContrato.otp_meio_representante, otp_meio_cliente: formContrato.otp_meio_cliente, participantes_adicionais: formContrato.participantes_adicionais })}>Contrato avulso</button>
          </div>
          {erro && <div className={styles.alert}><span>!</span>{erro}<button onClick={() => setErro("")}>×</button></div>}<div className={styles.formGrid}>
            {!editando && modelosEsc && (
              <section className={styles.full + " " + styles.participantsBox}>
                <b>Documentos do escritório</b>
                <p>Escolha a minuta (ou todos os documentos) e preencha os dados do cliente. O texto do contrato sai pronto.</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
                  {TIPO_AVULSO.map(t => (
                    <button key={t.v} type="button" onClick={() => setModeloAvulso(m => ({ tipo: t.v, idx: m.idx < modelosEsc.modelos.length ? modeloSugerido(modelosEsc.modelos, t.v) : m.idx }))}
                      style={{ minHeight: 36, borderRadius: 10, padding: "6px 12px", fontSize: 13, fontWeight: 800, cursor: "pointer",
                        border: modeloAvulso.tipo === t.v ? "2px solid var(--w-600)" : "1px solid #E6ECEA", background: modeloAvulso.tipo === t.v ? "var(--w-50)" : "#fff", color: modeloAvulso.tipo === t.v ? "var(--w-700)" : "#475569" }}>
                      {t.rotulo}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {[...modelosEsc.modelos.map(m => ({ nome: m.nome, descricao: m.descricao, todos: false })), ...(modelosEsc.modelos.length > 2 ? [{ nome: "Enviar todos os documentos", descricao: "Todos num envio só, cada um numa página (notificação só a do tipo escolhido).", todos: true }] : [])].map((a, i) => {
                    const sel = i === modeloAvulso.idx;
                    return (
                      <button key={i} type="button" onClick={() => setModeloAvulso(m => ({ ...m, idx: i }))}
                        style={{ flex: a.todos ? "1 1 100%" : "1 1 200px", minHeight: 44, borderRadius: 12, cursor: "pointer", padding: "8px 14px", fontSize: 13.5, fontWeight: 800, textAlign: "left",
                          border: sel ? "2px solid var(--w-600)" : a.todos ? "1.5px dashed var(--w-400, #34d399)" : "1px solid #E6ECEA", background: sel ? "var(--w-50)" : "#fff", color: sel ? "var(--w-700)" : "#475569" }}>
                        {sel ? "● " : "○ "}{a.nome}
                        {a.descricao && <span style={{ display: "block", marginTop: 3, fontSize: 12, fontWeight: 500, color: sel ? "var(--w-700)" : "#94a3b8", lineHeight: 1.35 }}>{a.descricao}</span>}
                      </button>
                    );
                  })}
                </div>
                <button type="button" className={styles.newButton} style={{ marginTop: 10 }} disabled={!formContrato.empresa_id} onClick={usarModeloAvulso}>
                  Preencher os dados do documento →
                </button>
                {!formContrato.empresa_id && <small>Escolha a empresa responsável antes.</small>}
              </section>
            )}

            <label className={styles.full}>Empresa responsável pelo contrato
              <select value={formContrato.empresa_id} onChange={e => {
                const empresa = empresas.find(item => item.id === e.target.value);
                setFormContrato({ ...formContrato, empresa_id: e.target.value, representante_id: String(representantePadrao(empresa)?.id || "") });
              }}>
                <option value="">Selecione a empresa…</option>
                {empresas.map(e => <option key={e.id} value={e.id}>{e.nome_fantasia || e.razao_social} · CNPJ {formatarCnpj(e.cnpj)}</option>)}
              </select>
              {empresas.find(e => e.id === formContrato.empresa_id) && <small>{empresas.find(e => e.id === formContrato.empresa_id)?.razao_social} · {empresas.find(e => e.id === formContrato.empresa_id)?.endereco_completo}</small>}
            </label>
            {(empresas.find(e => e.id === formContrato.empresa_id) as any)?.assinatura_automatica ? (
              <div className={styles.full} style={{ display: "flex", alignItems: "center", gap: 12, background: "var(--w-50)", border: "1px solid var(--w-200)", borderRadius: 12, padding: "10px 14px", fontSize: 13, color: "var(--w-800)" }}>
                {(empresas.find(e => e.id === formContrato.empresa_id) as any)?.carimbo_assinatura && <img src={(empresas.find(e => e.id === formContrato.empresa_id) as any).carimbo_assinatura} alt="Carimbo da empresa" style={{ height: 44, background: "#fff", borderRadius: 8, padding: 4 }} />}
                <span><b>A empresa assina automaticamente</b> com o carimbo cadastrado. Só o cliente (e os participantes extras, se houver) recebe o link para assinar.</span>
              </div>
            ) : (<>
            <label className={styles.full}>Quem assina pela empresa
              <select disabled={!formContrato.empresa_id} value={formContrato.representante_id} onChange={e => setFormContrato({ ...formContrato, representante_id: e.target.value })}>
                <option value="">Selecione o representante…</option>
                {representantes.filter(r => r.empresa_id === formContrato.empresa_id).map(r => <option key={r.id} value={r.id}>{r.nome} · {r.cargo}{r.padrao ? " · padrão" : ""}</option>)}
              </select>
              <small>Este representante assina primeiro. Os demais recebem o convite automaticamente, na ordem.</small>
            </label>
            <label>OTP do representante
              <select disabled={!formContrato.assinatura_opcoes_representante.exigir_otp} value={formContrato.otp_meio_representante} onChange={e => setFormContrato({ ...formContrato, otp_meio_representante: e.target.value as MeioOtp })}>
                <option value="email">Receber por e-mail</option>
                <option value="whatsapp" disabled={!formContrato.canal_id}>Receber por WhatsApp</option>
              </select>
            </label>
            </>)}
            {formContrato.origem === "crm" && <label className={styles.full}>Cliente do CRM<select value={formContrato.proposta_id} onChange={e => escolherCliente(e.target.value)}><option value="">Selecione uma venda/cliente…</option>{clientes.map(c => <option key={c.id} value={c.id}>{c.nome} · {c.cpf || c.telefone1 || c.email || ("#" + c.id)}</option>)}</select></label>}
            <label>Nome completo<input value={formContrato.nome} onChange={e => setFormContrato({ ...formContrato, nome: e.target.value })}/></label>
            <label>CPF<input value={formContrato.cpf} onChange={e => setFormContrato({ ...formContrato, cpf: e.target.value })}/></label>
            <label>Telefone WhatsApp<input value={formContrato.telefone} onChange={e => setFormContrato({ ...formContrato, telefone: e.target.value })} placeholder="Opcional quando o OTP for por e-mail"/></label>
            <label>E-mail<input type="email" value={formContrato.email} onChange={e => setFormContrato({ ...formContrato, email: e.target.value })}/></label>
            <label>OTP do cliente
              <select disabled={!formContrato.assinatura_opcoes_cliente.exigir_otp} value={formContrato.otp_meio_cliente} onChange={e => setFormContrato({ ...formContrato, otp_meio_cliente: e.target.value as MeioOtp })}>
                <option value="email">Receber por e-mail</option>
                <option value="whatsapp" disabled={!formContrato.canal_id}>Receber por WhatsApp</option>
              </select>
            </label>
            <label className={styles.full}>Canal WhatsApp (opcional)
              <select value={formContrato.canal_id} onChange={e => alterarCanal(e.target.value)}>
                <option value="">Sem canal — convites e OTP por e-mail</option>
                {conexoes.map(c => <option key={c.id} value={c.id}>{c.nome} · {c.tipo} · {c.status}</option>)}
              </select>
              <small>Sem canal configurado, o link e o código de confirmação são enviados exclusivamente por e-mail.</small>
            </label>
            <section className={styles.full + " " + styles.participantsBox}>
              <b>Como cada pessoa vai assinar</b>
              <p>Escolha as etapas para cada participante. A assinatura desenhada e o aceite do contrato são obrigatórios.</p>
              <OpcoesAssinaturaEditor podeWhatsapp={canalWaba} titulo="Representante da empresa" valor={formContrato.assinatura_opcoes_representante} onChange={valor => setFormContrato({ ...formContrato, assinatura_opcoes_representante: valor })}/>
              <OpcoesAssinaturaEditor podeWhatsapp={canalWaba} titulo="Cliente" valor={formContrato.assinatura_opcoes_cliente} onChange={valor => setFormContrato({ ...formContrato, assinatura_opcoes_cliente: valor })}/>
            </section>
            <section className={styles.full + " " + styles.participantsBox}>
              <div className={styles.participantsHeader}>
                <div><b>Outros signatários</b><small>Adicione representantes, testemunhas ou intervenientes. Limite total: 20 pessoas.</small></div>
                <button type="button" onClick={adicionarParticipante}>+ Adicionar pessoa</button>
              </div>
              {formContrato.participantes_adicionais.length === 0
                ? <p className={styles.emptyParticipants}>Nenhuma pessoa adicional. O contrato terá o representante e o cliente.</p>
                : formContrato.participantes_adicionais.map((participante, indice) => <div className={styles.participantCard} key={participante.id_local}>
                    <div className={styles.participantTitle}><b>{indice + 3}º signatário</b><button type="button" onClick={() => removerParticipante(participante.id_local)}>Remover</button></div>
                    <div className={styles.participantGrid}>
                      <label>Função
                        <select value={participante.papel} onChange={e => {
                          const papel = e.target.value as ParticipanteAdicional["papel"];
                          const label = papel === "empresa" ? "Representante da empresa" : papel === "cliente" ? "Outro contratante" : papel === "testemunha" ? "Testemunha" : papel === "interveniente" ? "Interveniente" : "Outro signatário";
                          atualizarParticipante(participante.id_local, { papel, papel_label: label });
                        }}>
                          <option value="testemunha">Testemunha</option><option value="empresa">Representante da empresa</option><option value="cliente">Outro contratante</option>
                          <option value="interveniente">Interveniente</option><option value="outro">Outro</option>
                        </select>
                      </label>
                      <label>Descrição da função<input value={participante.papel_label} onChange={e => atualizarParticipante(participante.id_local, { papel_label: e.target.value })}/></label>
                      <label>Nome completo<input value={participante.nome} onChange={e => atualizarParticipante(participante.id_local, { nome: e.target.value })}/></label>
                      <label>CPF<input value={participante.cpf} onChange={e => atualizarParticipante(participante.id_local, { cpf: e.target.value })}/></label>
                      <label>E-mail<input type="email" value={participante.email} onChange={e => atualizarParticipante(participante.id_local, { email: e.target.value })}/></label>
                      <label>Telefone WhatsApp<input value={participante.numero} onChange={e => atualizarParticipante(participante.id_local, { numero: e.target.value })} placeholder="Opcional para OTP por e-mail"/></label>
                      <label>Receber OTP
                        <select disabled={!participante.assinatura_opcoes.exigir_otp} value={participante.otp_meio} onChange={e => atualizarParticipante(participante.id_local, { otp_meio: e.target.value as MeioOtp })}>
                          <option value="email">Por e-mail</option><option value="whatsapp" disabled={!formContrato.canal_id}>Por WhatsApp</option>
                        </select>
                      </label>
                    </div>
                    <OpcoesAssinaturaEditor podeWhatsapp={canalWaba} titulo="Etapas deste participante" valor={participante.assinatura_opcoes} onChange={valor => atualizarParticipante(participante.id_local, { assinatura_opcoes: valor })}/>
                  </div>)}
            </section>
            <label className={styles.full}>Título do contrato<input value={formContrato.titulo} onChange={e => setFormContrato({ ...formContrato, titulo: e.target.value })}/></label>
            <label className={styles.full}>Texto do contrato<textarea rows={10} disabled={!!formContrato.pdf_base64} value={formContrato.conteudo} onChange={e => setFormContrato({ ...formContrato, conteudo: e.target.value })} placeholder="Digite as cláusulas do contrato. O sistema gerará o PDF automaticamente."/></label>
            <label className={`${styles.full} ${styles.fileLabel}`}>Ou utilize um PDF pronto<input type="file" accept="application/pdf" onChange={e => carregarPdf(e.target.files?.[0])}/><span>{formContrato.pdf_nome || "Nenhum PDF selecionado"}</span>{formContrato.pdf_base64 && <button type="button" onClick={() => setFormContrato({ ...formContrato, pdf_base64: "", pdf_nome: "" })}>Remover PDF</button>}</label>
            <label className={styles.full}>Mensagem de envio<textarea rows={3} value={formContrato.mensagem} onChange={e => setFormContrato({ ...formContrato, mensagem: e.target.value })}/><small>Use {"{{nome}}"} e {"{{link}}"}.</small></label>
            <label>Validade<select value={formContrato.expira_horas} onChange={e => setFormContrato({ ...formContrato, expira_horas: Number(e.target.value) })}><option value={24}>24 horas</option><option value={48}>48 horas</option><option value={72}>3 dias</option><option value={168}>7 dias</option></select></label>
            <label className={styles.checkLabel}><input type="checkbox" checked={formContrato.exigir_localizacao} onChange={e => setFormContrato({ ...formContrato, exigir_localizacao: e.target.checked })}/> Solicitar localização</label>
          </div>
          <footer><button disabled={salvando} onClick={() => { setCriando(false); setEditando(null); }}>Cancelar</button><button className={styles.newButton} disabled={salvando} onClick={criarContrato}>{salvando ? (editando ? "Criando versão…" : "Criando…") : (editando ? "Salvar nova versão e reenviar" : "Criar e enviar para assinatura")}</button></footer>
        </section>
      </div>}
      {visualizando && <VisualizadorContrato key={workspaceId + ":" + visualizando.id} contrato={visualizando} workspaceId={workspaceId} requisicao={requisicao} onFechar={() => setVisualizando(null)} />}
      {selecionado && <div className={styles.modalBackdrop} onMouseDown={e => { if (e.target === e.currentTarget) setSelecionado(null); }}><section className={styles.modal} role="dialog" aria-modal="true"><header><div><span>TRILHA DE AUDITORIA</span><h2>{selecionado.nome_signatario}</h2><p>{selecionado.contrato_nome}</p></div><button onClick={() => setSelecionado(null)}>×</button></header>{selecionado.signatarios?.length ? <div className={styles.modalSigners}>{selecionado.signatarios.map(s => <div key={s.id || s.ordem}><span>{s.ordem}</span><b>{s.papel_label || (s.papel === "empresa" ? "Representante da empresa" : s.papel === "cliente" ? "Cliente" : "Signat\u00e1rio")}<small>{s.nome}</small></b><em className={s.status === "concluida" ? styles.signerDone : styles.signerWaiting}>{s.status === "concluida" ? `Assinado em ${dataHora(s.assinatura_em)}` : s.status === "pendente" ? "Aguardando assinatura" : "Aguardando participante anterior"}</em>{podeReenviar && s.status === "pendente" && <button className={styles.copyLinkButton} onClick={() => copiarLinkAssinatura(selecionado, s)} disabled={!s.id || copiandoLink === s.id}>{copiandoLink === s.id ? "Copiando..." : "Copiar link"}</button>}</div>)}</div> : null}<div className={styles.auditGrid}><Audit label="Situação" value={(STATUS[selecionado.status] || { label: selecionado.status }).label}/><Audit label="Identificador" value={selecionado.id}/><Audit label="Origem" value={selecionado.origem === "crm" ? `Cliente do CRM #${selecionado.proposta_id}` : selecionado.origem === "avulso" ? "Contrato avulso" : "Fluxo da IA"}/><Audit label="Telefone" value={selecionado.numero || "N\u00e3o informado"}/><Audit label="CPF" value={selecionado.cpf_ultimos4 ? `Final ${selecionado.cpf_ultimos4}` : "Não informado"}/><Audit label="Criado em" value={dataHora(selecionado.created_at)}/><Audit label="Assinado em" value={dataHora(selecionado.assinatura_em)}/><Audit label="OTP" value={selecionado.otp_confirmado_em ? `Confirmado em ${dataHora(selecionado.otp_confirmado_em)}` : "Ainda não confirmado"}/><Audit label="Identidade" value={selecionado.biometria_status === "selfie_evidencia" ? "Selfie preservada como evidência" : "Não verificada"}/><Audit label="IP da assinatura" value={selecionado.ip_assinatura || "Não disponível"}/><Audit label="Consentimento" value={selecionado.consentimento_versao || "—"}/><Audit label="Hash do original" value={curto(selecionado.contrato_hash_original, 28)} mono/><Audit label="Hash do assinado" value={curto(selecionado.contrato_hash_assinado, 28)} mono/><Audit label="HMAC da auditoria" value={curto(selecionado.auditoria_hmac, 28)} mono/></div><div className={styles.modalNote}>A selfie é evidência de identidade e não é apresentada como biometria facial verificada. O PDF assinado contém a assinatura legível e o certificado completo.</div><footer><button onClick={() => setSelecionado(null)}>Fechar</button>{podeBaixarContrato(selecionado) && selecionado.status === "concluida" && <button className={styles.viewSigned} onClick={() => setVisualizando(selecionado)}>Ver contrato assinado</button>}{podeBaixarContrato(selecionado) && selecionado.status === "concluida" && <button className={styles.download} onClick={() => baixar(selecionado)} disabled={baixando === selecionado.id}>{baixando === selecionado.id ? "Baixando…" : "Baixar contrato assinado"}</button>}</footer></section></div>}
    </main>
  );
}

function Audit({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div className={styles.auditItem}><small>{label}</small><b className={mono ? styles.mono : ""} title={value}>{value}</b></div>;
}
function OpcoesAssinaturaEditor({ titulo, valor, onChange, podeWhatsapp = false }: { titulo: string; valor: OpcoesAssinatura; onChange: (valor: OpcoesAssinatura) => void; podeWhatsapp?: boolean }) {
  const rapido = valor.whatsapp_flow === true;
  return <fieldset className={styles.participantCard}>
    <legend>{titulo}</legend>
    {podeWhatsapp && <label className={styles.checkLabel} style={{ background: rapido ? "#ECFDF3" : "#F8FAFC", border: `1px solid ${rapido ? "#86EFAC" : "#E2E8F0"}`, borderRadius: 10, padding: "10px 12px", marginBottom: 10, alignItems: "flex-start" }}>
      <input type="checkbox" checked={rapido} onChange={e => onChange(e.target.checked ? { exigir_otp: false, facial: "nenhuma", exigir_documento_identidade: false, whatsapp_flow: true } : { exigir_otp: true, facial: "foto", exigir_documento_identidade: false, whatsapp_flow: false })}/>
      <span><b>⚡ Assinar pelo WhatsApp (rápido)</b><br/><small>A pessoa recebe o botão &quot;Acessar o documento&quot;, abre a tela dentro do WhatsApp, marca o aceite e toca em Assinar. A prova é o próprio número de WhatsApp, com data e hora. Precisa do telefone preenchido.</small></span>
    </label>}
    {rapido && !podeWhatsapp && <p style={{ color: "#B45309", fontSize: 12, margin: "0 0 8px" }}>A assinatura pelo WhatsApp só funciona em canal da API oficial. Sem ele, a pessoa recebe o link normal.</p>}
    {!rapido && <div className={styles.participantGrid}>
      <label>Captura facial<select value={valor.facial} onChange={e => onChange({ ...valor, facial: e.target.value as OpcoesAssinatura["facial"] })}>
        <option value="nenhuma">Sem foto facial</option><option value="foto">Somente foto facial / selfie</option><option value="guiada">Captura facial guiada</option>
      </select><small>A captura guiada orienta sorriso e movimento; não compara biometria com um documento.</small></label>
      <label className={styles.checkLabel}><input type="checkbox" checked={valor.exigir_otp} onChange={e => onChange({ ...valor, exigir_otp: e.target.checked })}/> Exigir código de confirmação (token)</label>
      <label className={styles.checkLabel}><input type="checkbox" checked={valor.exigir_documento_identidade} onChange={e => onChange({ ...valor, exigir_documento_identidade: e.target.checked })}/> Exigir documento de identidade (frente e verso)</label>
    </div>}
  </fieldset>;
}
