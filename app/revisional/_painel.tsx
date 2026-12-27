"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import {
  brl, calcularImovel, calcularVeiculo, formatarDocumento, normalizarImovel, normalizarVeiculo, normalizarEmprestimo,
  pctBR, validarDados, MODALIDADES_EMPRESTIMO, modalidadeEmprestimo, NOME_TIPO, tipoRevisional, type TipoRevisional,
} from "../lib/revisional";
import { baixarPdfProposta } from "../lib/revisional-pdf";
import Icone from "../components/a2/Icone";
import { lerPre, type DadosExtraidos } from "../lib/revisional-extrair";
import { categoriaRecusa, msgLembrete, respostaRecusa, ROTULO_RECUSA } from "../lib/revisional-recusa";

type Config = {
  empresa_nome: string; empresa_cnpj: string; whatsapp_contato: string; validade_minutos: number;
  percentual_imovel: number; percentual_veiculo: number; taxa_veiculo: number; metodo_veiculo: "percentual" | "taxa";
};
type PropostaLista = {
  id: string; numero: string; tipo: TipoRevisional; status: string; cliente_nome: string; cliente_documento: string;
  cliente_telefone: string; consultor_nome: string; resultado: Record<string, number>; dados: Record<string, any>;
  expira_em: string; visualizada_em: string | null; visualizacoes: number; respondida_em: string | null;
  motivo_recusa: string | null; created_at: string; link: string; empresa?: { nome?: string; cnpj?: string };
};

const STATUS: Record<string, { rotulo: string; cls: string; ponto: string }> = {
  enviada: { rotulo: "Enviada", cls: "bg-[#F1F5F9] text-[#334155]", ponto: "#64748B" },
  visualizada: { rotulo: "Visualizada", cls: "bg-[#FFF7ED] text-[#C2410C]", ponto: "#F97316" },
  aceita: { rotulo: "Aceita", cls: "bg-[var(--w-50)] text-[var(--w-700)]", ponto: "#10B981" },
  recusada: { rotulo: "Recusada", cls: "bg-[#FEF2F2] text-[#B91C1C]", ponto: "#EF4444" },
  expirada: { rotulo: "Expirada", cls: "bg-[#F3F6F5] text-[#64748B]", ponto: "#94A3B8" },
  cancelada: { rotulo: "Cancelada", cls: "bg-[#F3F6F5] text-[#94A3B8]", ponto: "#CBD5E1" },
};

// A2: cartão branco com sombra suave.
const cartaoCls = "rounded-[20px] bg-white shadow-[0_1px_2px_rgba(16,24,40,.04),0_14px_32px_-18px_rgba(16,24,40,.2)]";
const botaoSec = "inline-flex items-center gap-1.5 rounded-[10px] bg-[#F3F6F5] px-3 py-2 text-[12.5px] font-bold text-[#334155] transition hover:bg-[#E6ECEA] disabled:opacity-50";

const IMOVEL_VAZIO = { banco: "", valor_financiado: 0, prazo: "", pagas: "", atrasadas: "0", pausa: false, modalidade: "SAC", taxa_anual: "", data_contrato: "", saldo_devedor: 0, parcela_atual: 0, juros: 0, amortizacao: 0, tarifa_adm: 25, seguros: 0 };
const VEICULO_VAZIO = { banco: "", modelo: "", ano: "", data_contrato: "", valor_financiado: 0, parcela_atual: 0, prazo: "", pagas: "", atrasadas: "0", tem_balao: false, valor_balao: 0, quitacao: false };
const EMPRESTIMO_VAZIO = { banco: "", modalidade_emprestimo: "pessoal", data_contrato: "", valor_financiado: 0, parcela_atual: 0, prazo: "", pagas: "", atrasadas: "0", quitacao: false };

async function api(path: string, init: RequestInit = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const r = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}), ...(init.headers || {}) },
  });
  const d = await r.json().catch(() => ({ success: false, error: "Resposta inválida" }));
  if (!r.ok || !d.success) throw Object.assign(new Error(d.error || "Erro"), { status: r.status });
  return d;
}

function restante(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "expirada";
  const h = Math.floor(ms / 3600_000), m = Math.floor((ms % 3600_000) / 60_000);
  return h >= 48 ? `${Math.floor(h / 24)}d` : `${h}h${String(m).padStart(2, "0")}`;
}

function linkWhats(telefone: string, texto: string) {
  const t = telefone.replace(/\D/g, "");
  const n = t ? (t.length <= 11 ? `55${t}` : t) : "";
  return `https://wa.me/${n}?text=${encodeURIComponent(texto)}`;
}

function mensagemCliente(nome: string, link: string, minutos: number) {
  const primeiro = nome.trim().split(/\s+/)[0] || "";
  return `Olá ${primeiro}! Finalizamos a análise do seu financiamento e identificamos cobranças indevidas. Sua análise contratual está pronta:\n\n${link}\n\n⚠️ Ela é válida por ${minutos} minutos.`;
}

/* ---------- campos ---------- */
function Campo({ rotulo, children, dica }: { rotulo: string; children: React.ReactNode; dica?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12px] font-bold text-[#64748B]">{rotulo}</span>
      {children}
      {dica && <span className="text-[11px] text-[#94A3B8]">{dica}</span>}
    </label>
  );
}
const inputCls = "h-11 w-full rounded-xl border border-[#E6ECEA] bg-[#F7FAF9] px-3.5 text-[14px] font-semibold text-[#0F172A] outline-none placeholder:font-medium placeholder:text-[#94A3B8]";

function Dinheiro({ valor, onChange }: { valor: number; onChange: (v: number) => void }) {
  return (
    <input inputMode="numeric" className={inputCls} value={valor ? brl(valor) : ""} placeholder="R$ 0,00"
      onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "") || 0) / 100)} />
  );
}
function Texto({ valor, onChange, ...rest }: { valor: string | number; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange">) {
  return <input className={inputCls} value={valor} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

/* ---------- página ---------- */
export function PainelRevisional({ embutido = false }: { embutido?: boolean }) {
  const [sessao, setSessao] = useState<"carregando" | "sem" | "ok">("carregando");
  const [erroAcesso, setErroAcesso] = useState("");
  const [aba, setAba] = useState<"nova" | "lista" | "config">("nova");
  const [config, setConfig] = useState<Config | null>({
    empresa_nome: "", empresa_cnpj: "", whatsapp_contato: "", validade_minutos: 15,
    percentual_imovel: 35, percentual_veiculo: 35, taxa_veiculo: 1.5, metodo_veiculo: "percentual",
  });
  const [podeConfigurar, setPodeConfigurar] = useState(false);
  const [podeExcluir, setPodeExcluir] = useState(false);
  const [editando, setEditando] = useState<PropostaLista | null>(null);
  const [propostas, setPropostas] = useState<PropostaLista[]>([]);
  const [usuarioNome, setUsuarioNome] = useState("");
  const [, setTique] = useState(0);
  const [bloqueado, setBloqueado] = useState(false);
  // Dados vindos da conversa do WhatsApp (botão "Gerar proposta" no chat).
  const [pre, setPre] = useState<DadosExtraidos | null>(null);
  useEffect(() => {
    const d = lerPre(new URLSearchParams(window.location.search).get("pre"));
    if (d) setPre(d);
  }, []);
  // 6.2: arquivo que veio do "Compartilhar → Wolf" do celular (guardado pelo service worker).
  const [compartilhado, setCompartilhado] = useState<File | null>(null);
  const [avisoCompartilhar, setAvisoCompartilhar] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("compartilhado");
    // Deixa o service worker registrado para o "Compartilhar → Wolf" funcionar da próxima vez.
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    if (!q) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (q !== "1") { setAvisoCompartilhar(q === "semapp" ? "Para compartilhar contratos direto do WhatsApp, abra o Wolf uma vez pelo app instalado e tente de novo." : "Não recebemos o arquivo compartilhado. Anexe o contrato pelo botão abaixo."); return; }
    void (async () => {
      try {
        const cache = await caches.open("wolf-compartilhado");
        const r = await cache.match("/compartilhado/arquivo");
        if (!r) { setAvisoCompartilhar("O arquivo compartilhado não chegou. Anexe o contrato pelo botão abaixo."); return; }
        const b = await r.blob();
        await cache.delete("/compartilhado/arquivo");
        setCompartilhado(new File([b], decodeURIComponent(r.headers.get("X-Nome") || "contrato"), { type: b.type }));
        setAba("nova"); setEditando(null);
      } catch { setAvisoCompartilhar("Não consegui abrir o arquivo compartilhado. Anexe o contrato pelo botão abaixo."); }
    })();
  }, []);

  // Lista paginada no servidor: 100 por página, busca feita no banco (acha proposta antiga).
  const [pagina, setPagina] = useState(1);
  const [filtro, setFiltro] = useState("");
  const [busca, setBusca] = useState("");
  const [total, setTotal] = useState(0);
  const [porPagina, setPorPagina] = useState(100);
  const [contagem, setContagem] = useState<Record<string, number>>({});
  useEffect(() => {
    const t = setTimeout(() => { setBusca(filtro.trim()); setPagina(1); }, 400);
    return () => clearTimeout(t);
  }, [filtro]);

  const carregar = useCallback(async () => {
    try {
      const d = await api(`/api/revisional/propostas?pagina=${pagina}${busca ? `&busca=${encodeURIComponent(busca)}` : ""}`);
      setPropostas(d.propostas);
      setTotal(Number(d.total) || 0);
      setPorPagina(Number(d.por_pagina) || 100);
      setContagem(d.contagem || {});
      setConfig(d.config);
      setPodeConfigurar(d.podeConfigurar);
      setPodeExcluir(!!d.podeExcluir);
      setUsuarioNome((n) => n || d.usuario?.nome || "");
      setErroAcesso("");
    } catch (e: any) {
      setErroAcesso(e.message);
      setBloqueado(e.status === 403);
    }
  }, [pagina, busca]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSessao(session ? "ok" : "sem");
      if (session) void carregar();
    });
  }, [carregar]);

  useEffect(() => {
    if (sessao !== "ok") return;
    // Aba escondida não consulta; ao voltar, atualiza na hora.
    const seVisivel = () => { if (document.visibilityState === "visible") void carregar(); };
    const t = setInterval(seVisivel, 30_000);
    document.addEventListener("visibilitychange", seVisivel);
    const u = setInterval(() => setTique((x) => x + 1), 30_000);
    return () => { clearInterval(t); clearInterval(u); document.removeEventListener("visibilitychange", seVisivel); };
  }, [sessao, carregar]);

  if (sessao === "carregando") return <main className="flex min-h-screen items-center justify-center bg-[#F3F6F5] text-[#64748B]">Carregando…</main>;
  if (sessao === "sem") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F3F6F5] p-6">
        <div className={`${cartaoCls} max-w-sm p-7 text-center`}>
          <div className="flex justify-center"><LogoW /></div>
          <div className="mt-3 text-xl font-extrabold text-[#0F172A]">Análise contratual</div>
          <p className="mt-2 text-sm text-[#64748B]">Entre com seu usuário do Wolf System para simular e enviar propostas.</p>
          <a href="/login" className="mt-5 inline-block rounded-xl bg-gradient-to-br from-[var(--w-500)] via-[var(--w-600)] to-[var(--w-700)] px-7 py-3 text-sm font-extrabold text-white shadow-[0_12px_24px_-12px_rgba(5,150,105,.8)]">Entrar</a>
        </div>
      </main>
    );
  }

  const paginas = Math.max(1, Math.ceil(total / porPagina));

  const abas = (
    <nav className="ml-auto flex gap-1 rounded-[13px] bg-white p-1 shadow-[0_1px_2px_rgba(16,24,40,.05),0_6px_16px_-10px_rgba(16,24,40,.2)]">
      {([["nova", "Nova simulação"], ["lista", "Propostas"], ...(podeConfigurar ? [["config", "Configurações"]] : [])] as [typeof aba, string][]).map(([k, t]) => (
        <button key={k} onClick={() => { if (k === "nova") setEditando(null); setAba(k); }}
          className={`flex items-center gap-1.5 rounded-[9px] px-[15px] py-[9px] text-[13px] transition ${aba === k ? "bg-[var(--w-600)] font-extrabold text-white shadow-[0_8px_18px_-8px_rgba(5,150,105,.7)]" : "font-semibold text-[#475569] hover:bg-[#F3F6F5]"}`}>
          {t}
          {k === "lista" && <span className={`rounded-full px-1.5 text-[11px] font-extrabold ${aba === k ? "bg-white/20 text-white" : "bg-[var(--w-50)] text-[var(--w-700)]"}`}>{total}</span>}
        </button>
      ))}
    </nav>
  );

  if (bloqueado) {
    return (
      <div className={`flex items-center justify-center p-6 ${embutido ? "min-h-[60vh]" : "min-h-screen bg-[#F3F6F5]"}`}>
        <div className={`${cartaoCls} max-w-md p-7 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[14px] bg-[var(--w-50)] text-[var(--w-600)]"><Icone nome="balanca" tamanho={22} /></span>
          <div className="mt-3 text-lg font-extrabold text-[#0F172A]">Análise contratual</div>
          <p className="mt-2 text-sm text-[#64748B]">{erroAcesso}</p>
          <p className="mt-1 text-xs text-[#94A3B8]">Fale com o administrador do Wolf System para liberar o acesso.</p>
        </div>
      </div>
    );
  }

  return (
    <main className={embutido ? "text-[#0F172A]" : "min-h-screen bg-[#F3F6F5] text-[#0F172A]"}>
      <div className={`mx-auto flex max-w-[1360px] flex-col gap-[22px] px-4 sm:px-7 ${embutido ? "pb-7 pt-5" : "py-5"}`}>
        {!embutido && (
          <header className="flex items-center gap-2.5 rounded-[18px] bg-white px-[18px] py-2.5 shadow-[0_1px_2px_rgba(16,24,40,.05),0_12px_32px_-12px_rgba(16,24,40,.14)]">
            <LogoW />
            <span className="text-[16px] font-extrabold tracking-tight">Wolf System</span>
            {usuarioNome && (
              <div className="ml-auto flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--w-100)] to-[var(--w-200)] text-[13px] font-extrabold text-[var(--w-800)]">{iniciais(usuarioNome)}</div>
                <span className="hidden text-[13px] font-bold sm:block">{usuarioNome}</span>
              </div>
            )}
          </header>
        )}

        <section className="flex flex-wrap items-end gap-4 px-1 pt-1">
          <div className="flex flex-col gap-1.5">
            <h1 className="m-0 text-[30px] font-extrabold tracking-[-.02em]">Análise contratual</h1>
            <span className="text-[14px] text-[#64748B]">Simule, compare com a taxa do Banco Central e envie a proposta por link</span>
          </div>
          {abas}
        </section>

        {erroAcesso && <div className="rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{erroAcesso}</div>}
        {aba === "nova" && config && editando && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#FFFBEB] px-4 py-3 text-[13.5px] text-[#92400E] shadow-[inset_0_0_0_1.5px_#FDE68A]">
            <Icone nome="editar" tamanho={16} />
            <span>Corrigindo a proposta nº <b>{editando.numero}</b> de <b>{editando.cliente_nome}</b>. Ao salvar, o cliente continua com o mesmo link e vê os valores novos.</span>
            <button onClick={() => { setEditando(null); setAba("lista"); }} className="ml-auto font-bold underline">Cancelar edição</button>
          </div>
        )}
        {aba === "nova" && config && pre && !editando && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--w-50)] px-4 py-3 text-[13.5px] text-[var(--w-800)] shadow-[inset_0_0_0_1.5px_var(--w-200)]">
            <Icone nome="raio" tamanho={16} />
            <span>Preenchemos com o que o cliente falou na conversa{pre.nome ? <> de <b>{pre.nome}</b></> : null}. Confira os valores antes de gerar.</span>
            <button onClick={() => { setPre(null); window.history.replaceState(null, "", window.location.pathname); }} className="ml-auto font-bold underline">Começar em branco</button>
          </div>
        )}
        {aba === "nova" && avisoCompartilhar && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#FFFBEB] px-4 py-3 text-[13.5px] text-[#92400E] shadow-[inset_0_0_0_1.5px_#FDE68A]">
            <span>{avisoCompartilhar}</span>
            <button onClick={() => setAvisoCompartilhar("")} className="ml-auto font-bold underline">Fechar</button>
          </div>
        )}
        {aba === "nova" && config && (
          <NovaSimulacao key={editando?.id || (compartilhado ? `arq-${compartilhado.name}-${compartilhado.size}` : pre ? "pre" : "nova")} config={config} usuarioNome={usuarioNome} editar={editando} pre={editando ? null : pre}
            arquivoInicial={editando ? null : compartilhado}
            onSairEdicao={() => { setEditando(null); setAba("lista"); }}
            onCriada={() => void carregar()} />
        )}
        {aba === "lista" && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {["enviada", "visualizada", "aceita", "recusada", "expirada"].map((s) => (
                <div key={s} className={`${cartaoCls} flex flex-col gap-1 px-[18px] py-4`}>
                  <span className="flex items-center gap-2 text-[12.5px] font-bold text-[#64748B]"><span className="h-2 w-2 rounded-full" style={{ background: STATUS[s].ponto }} />{STATUS[s].rotulo}</span>
                  <span className="text-[26px] font-extrabold tracking-tight">{contagem[s] || 0}</span>
                </div>
              ))}
            </div>
            <ListaPropostas propostas={propostas} config={config} podeExcluir={podeExcluir} vendedor={usuarioNome} onMudou={() => void carregar()}
              filtro={filtro} onFiltro={setFiltro}
              onEditar={(p) => { setEditando(p); setAba("nova"); window.scrollTo({ top: 0 }); }} />
            {paginas > 1 && (
              <div className="flex flex-wrap items-center justify-center gap-2 text-[13px]">
                <button disabled={pagina <= 1} onClick={() => { setPagina(1); window.scrollTo({ top: 0 }); }}
                  className="rounded-[10px] bg-white px-3 py-2 font-bold text-[#475569] shadow-[0_1px_2px_rgba(16,24,40,.06)] disabled:opacity-40">« Primeira</button>
                <button disabled={pagina <= 1} onClick={() => { setPagina((x) => x - 1); window.scrollTo({ top: 0 }); }}
                  className="rounded-[10px] bg-white px-3 py-2 font-bold text-[#475569] shadow-[0_1px_2px_rgba(16,24,40,.06)] disabled:opacity-40">‹ Anterior</button>
                <span className="px-2 font-semibold text-[#64748B]">
                  Página <b className="text-[#0F172A]">{pagina}</b> de <b className="text-[#0F172A]">{paginas}</b> · {(pagina - 1) * porPagina + 1}–{Math.min(pagina * porPagina, total)} de {total}
                </span>
                <button disabled={pagina >= paginas} onClick={() => { setPagina((x) => x + 1); window.scrollTo({ top: 0 }); }}
                  className="rounded-[10px] bg-white px-3 py-2 font-bold text-[#475569] shadow-[0_1px_2px_rgba(16,24,40,.06)] disabled:opacity-40">Próxima ›</button>
                <button disabled={pagina >= paginas} onClick={() => { setPagina(paginas); window.scrollTo({ top: 0 }); }}
                  className="rounded-[10px] bg-white px-3 py-2 font-bold text-[#475569] shadow-[0_1px_2px_rgba(16,24,40,.06)] disabled:opacity-40">Última »</button>
              </div>
            )}
          </>
        )}
        {aba === "config" && config && <Configuracoes config={config} onSalvo={(c) => setConfig(c)} />}
      </div>
    </main>
  );
}

/* ---------- nova simulação ---------- */
type TaxaBacen = { taxa_mensal: number; referencia: string; do_mes_do_contrato: boolean } | null;

function LogoW() {
  return <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-br from-[var(--w-600)] to-[var(--w-800)] text-[16px] font-extrabold text-white shadow-[0_6px_14px_-4px_rgba(5,150,105,.55)]">W</div>;
}
function iniciais(t: string) {
  const p = t.trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || "?") + (p[1]?.[0] || "")).toUpperCase();
}

function Secao({ n, titulo, sub, extra, children }: { n: number; titulo: string; sub?: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`${cartaoCls} flex flex-col gap-4 p-[22px]`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg bg-[var(--w-600)] text-[12px] font-extrabold text-white">{n}</span>
        <h2 className="m-0 text-[16px] font-extrabold">{titulo}</h2>
        {extra && <span className="ml-auto">{extra}</span>}
        {sub && <p className="m-0 basis-full text-[12.5px] text-[#64748B]">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

function DinheiroAuto({ valor, auto, onChange }: { valor: number; auto?: number; onChange: (v: number) => void }) {
  const calculado = !valor && !!auto;
  return (
    <div className="relative">
      <input inputMode="numeric" className={`${inputCls} ${calculado ? "!border-[var(--w-200)] !bg-[var(--w-50)] pr-9 placeholder:font-bold placeholder:text-[var(--w-800)]" : ""}`}
        value={valor ? brl(valor) : ""} placeholder={calculado ? brl(auto!) : "R$ 0,00"}
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "") || 0) / 100)} />
      {calculado && <span title="Calculado automaticamente" className="pointer-events-none absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md bg-[var(--w-500)] text-white"><Icone nome="raio" tamanho={12} /></span>}
    </div>
  );
}

function ComparaTaxas({ cobrada, media, ref, vezes }: { cobrada: number | null; media: number | null; ref?: string; vezes: number | null }) {
  if (!cobrada || !media) return null;
  const max = Math.max(cobrada, media) * 1.1;
  const acima = vezes != null && vezes > 1;
  return (
    <div className={`${cartaoCls} flex flex-col gap-3.5 px-[22px] py-5`}>
      <div className="flex items-center">
        <span className="text-[14px] font-extrabold">Juros × mercado</span>
        {vezes != null && <span className={`ml-auto rounded-full px-2.5 py-[3px] text-[12px] font-extrabold ${acima ? "bg-[#FEF2F2] text-[#B91C1C]" : "bg-[var(--w-50)] text-[var(--w-700)]"}`}>{vezes.toLocaleString("pt-BR")}× a média</span>}
      </div>
      {([["Cobrada no contrato", cobrada, "from-[#F87171] to-[#DC2626]", "text-[#DC2626]"], [`Média do Banco Central${ref ? ` (${ref})` : ""}`, media, "from-[var(--w-400)] to-[var(--w-600)]", "text-[var(--w-700)]"]] as const).map(([k, v, cor, txt]) => (
        <div key={k} className="flex flex-col gap-1.5">
          <div className="flex text-[13px]"><span className="text-[#475569]">{k}</span><b className={`ml-auto ${txt}`}>{pctBR(v)} a.m.</b></div>
          <div className="h-2.5 rounded-full bg-[#F1F5F4]"><div className={`h-2.5 rounded-full bg-gradient-to-r ${cor}`} style={{ width: `${(v / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

// Dados salvos de uma proposta → valores do formulário. No imóvel, o que o sistema
// tinha estimado volta vazio, para continuar sendo calculado sozinho.
function dadosParaForm(p: PropostaLista): Record<string, any> {
  const d: Record<string, any> = { ...(p.dados || {}) };
  for (const campo of (d.estimados || []) as string[]) d[campo] = 0;
  delete d.estimados;
  for (const k of ["prazo", "pagas", "atrasadas", "taxa_anual", "percentual_correcao", "taxa_corrigida"]) if (d[k] !== undefined && d[k] !== null) d[k] = String(d[k]).replace(".", ",");
  return d;
}

// Aviso de cliente repetido: o CPF ou o telefone digitado já é cliente de outro
// vendedor (evita briga e venda em dobro) ou já tem proposta sua.
function AvisoRepetido({ documento, telefone }: { documento: string; telefone: string }) {
  const [aviso, setAviso] = useState<{ outros: { vendedor: string; tipo: string; quando: string }[]; meus: any[] } | null>(null);
  const cpf = documento.replace(/\D/g, ""), fone = telefone.replace(/\D/g, "");
  const termo = cpf.length === 11 || cpf.length === 14 ? cpf : fone.length >= 10 ? fone : "";
  useEffect(() => {
    if (!termo) { setAviso(null); return; }
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const r = await fetch(`/api/revisional/busca?q=${encodeURIComponent(termo)}`, { cache: "no-store", headers: session ? { Authorization: `Bearer ${session.access_token}` } : {} });
        const d = r.ok ? await r.json() : null;
        if (!vivo || !d) return;
        const meus = (d.resultados || []).filter((x: any) => x.tipo === "proposta" || x.tipo === "cliente");
        setAviso({ outros: d.repetido || [], meus });
      } catch { if (vivo) setAviso(null); }
    }, 500);
    return () => { vivo = false; clearTimeout(t); };
  }, [termo]);
  if (!aviso || (!aviso.outros.length && !aviso.meus.length)) return null;
  return (
    <div className={`flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-[13px] ${aviso.outros.length ? "bg-[#FFFBEB] text-[#92400E] shadow-[inset_0_0_0_1.5px_#FDE68A]" : "bg-[var(--w-50)] text-[var(--w-800)] shadow-[inset_0_0_0_1.5px_var(--w-200)]"}`}>
      <span className="text-[16px]">{aviso.outros.length ? "⚠️" : "ℹ️"}</span>
      <span>
        {aviso.outros.length > 0 && <>Esse cliente já está com <b>{aviso.outros.map((o) => o.vendedor).join(", ")}</b> (desde {new Date(aviso.outros[0].quando).toLocaleDateString("pt-BR")}). Combine com o colega antes de enviar, para não haver venda em dobro.</>}
        {aviso.outros.length > 0 && aviso.meus.length > 0 && <br />}
        {aviso.meus.length > 0 && <>Você já tem {aviso.meus.length} registro{aviso.meus.length > 1 ? "s" : ""} deste cliente: {aviso.meus.slice(0, 2).map((m: any) => m.titulo).join("; ")}.</>}
      </span>
    </div>
  );
}

// Dados lidos da conversa → campos do formulário (só o que foi encontrado).
function preParaForm(p: DadosExtraidos | null | undefined, tipo: TipoRevisional): Record<string, any> {
  if (!p || (p.tipo && p.tipo !== tipo)) return {};
  const f: Record<string, any> = {};
  if (p.banco) f.banco = p.banco;
  if (p.valor_financiado) f.valor_financiado = p.valor_financiado;
  if (p.parcela_atual) f.parcela_atual = p.parcela_atual;
  if (p.prazo) f.prazo = String(p.prazo);
  if (p.pagas != null) f.pagas = String(p.pagas);
  if (p.atrasadas != null) f.atrasadas = String(p.atrasadas);
  if (p.data_contrato) f.data_contrato = p.data_contrato;
  if (tipo === "veiculo") { if (p.modelo) f.modelo = p.modelo; if (p.ano) f.ano = p.ano; }
  if (tipo === "emprestimo" && p.modalidade_emprestimo) f.modalidade_emprestimo = p.modalidade_emprestimo;
  return f;
}

function NovaSimulacao({ config, usuarioNome, onCriada, editar, onSairEdicao, pre, arquivoInicial }: { config: Config; usuarioNome: string; onCriada: () => void; editar?: PropostaLista | null; onSairEdicao?: () => void; pre?: DadosExtraidos | null; arquivoInicial?: File | null }) {
  const [tipo, setTipo] = useState<TipoRevisional>(editar ? (editar.tipo as TipoRevisional) : (pre?.tipo || "imovel"));
  const [cliente, setCliente] = useState(editar
    ? { nome: editar.cliente_nome || "", documento: formatarDocumento(editar.cliente_documento || ""), telefone: editar.cliente_telefone || "" }
    : { nome: pre?.nome || "", documento: pre?.documento ? formatarDocumento(pre.documento) : "", telefone: pre?.telefone || "" });
  const [consultor, setConsultor] = useState(editar?.consultor_nome || usuarioNome);
  const [imovel, setImovel] = useState<Record<string, any>>(editar?.tipo === "imovel" ? { ...IMOVEL_VAZIO, ...dadosParaForm(editar) } : { ...IMOVEL_VAZIO, percentual_correcao: config.percentual_imovel, ...preParaForm(pre, "imovel") });
  const [veiculoForm, setVeiculoForm] = useState<Record<string, any>>(editar?.tipo === "veiculo" ? { ...VEICULO_VAZIO, ...dadosParaForm(editar) } : { ...VEICULO_VAZIO, metodo: config.metodo_veiculo === "taxa" ? "taxa" : "bacen", percentual_correcao: config.percentual_veiculo, taxa_corrigida: config.taxa_veiculo, ...preParaForm(pre, "veiculo") });
  const [emprestimoForm, setEmprestimoForm] = useState<Record<string, any>>(editar?.tipo === "emprestimo" ? { ...EMPRESTIMO_VAZIO, ...dadosParaForm(editar) } : { ...EMPRESTIMO_VAZIO, metodo: config.metodo_veiculo === "taxa" ? "taxa" : "bacen", percentual_correcao: config.percentual_veiculo, taxa_corrigida: config.taxa_veiculo, ...preParaForm(pre, "emprestimo") });
  // Veículo e empréstimo usam o mesmo cálculo (parcelas fixas); cada um guarda o seu formulário.
  const emprestimo = tipo === "emprestimo";
  const veiculo = emprestimo ? emprestimoForm : veiculoForm;
  const setVeiculo = emprestimo ? setEmprestimoForm : setVeiculoForm;
  const [validade, setValidade] = useState(config.validade_minutos);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState("");
  const [gerada, setGerada] = useState<{ link: string; numero: string; expira_em: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [bacen, setBacen] = useState<{ imovel: TaxaBacen; veiculo: TaxaBacen; emprestimo: TaxaBacen }>({ imovel: null, veiculo: null, emprestimo: null });
  const [bacenErro, setBacenErro] = useState("");

  useEffect(() => { if (!consultor && usuarioNome) setConsultor(usuarioNome); }, [usuarioNome, consultor]);

  // 5.1: lê o contrato do banco (foto/PDF) e preenche a simulação; o vendedor confere antes de gerar.
  const [lendo, setLendo] = useState(false);
  const [lido, setLido] = useState<{ ok: string[]; erro?: string } | null>(null);
  async function lerContrato(arq?: File | null) {
    if (!arq) return;
    setLendo(true); setLido(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const fd = new FormData(); fd.append("arquivo", arq);
      const r = await fetch("/api/revisional/ler-contrato", { method: "POST", body: fd, headers: session ? { Authorization: `Bearer ${session.access_token}` } : {} });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) throw new Error(j.error || "Não foi possível ler o contrato");
      const d = j.dados || {};
      const t: TipoRevisional = d.tipo || tipo;
      setTipo(t);
      setCliente((c) => ({ nome: c.nome || d.nome || "", documento: c.documento || (d.documento ? formatarDocumento(d.documento) : ""), telefone: c.telefone }));
      const base = preParaForm({ ...d, tipo: t }, t);
      if (t === "imovel") setImovel((s) => ({ ...s, ...base, ...(d.taxa_anual ? { taxa_anual: String(d.taxa_anual).replace(".", ",") } : {}), ...(d.sistema ? { modalidade: d.sistema } : {}) }));
      else if (t === "veiculo") setVeiculoForm((s) => ({ ...s, ...base }));
      else setEmprestimoForm((s) => ({ ...s, ...base }));
      const nomes: [string, unknown][] = [["banco", d.banco], ["valor financiado", d.valor_financiado], ["parcela", d.parcela_atual], ["prazo", d.prazo], ["mês do contrato", d.data_contrato], ["cliente", d.nome], ["CPF", d.documento], ["taxa", t === "imovel" ? d.taxa_anual : undefined], ["veículo", t === "veiculo" ? d.modelo : undefined]];
      setLido({ ok: nomes.filter(([, v]) => v).map(([n]) => n) });
    } catch (e: any) { setLido({ ok: [], erro: e.message }); } finally { setLendo(false); }
  }

  // 6.2: veio do "Compartilhar → Wolf": lê o contrato assim que a tela abre.
  const leuInicial = useRef(false);
  useEffect(() => { if (arquivoInicial && !leuInicial.current) { leuInicial.current = true; void lerContrato(arquivoInicial); } }, [arquivoInicial]); // eslint-disable-line react-hooks/exhaustive-deps

  // Taxa média do Banco Central do mês do contrato (ou a última divulgada).
  const mesContrato = tipo === "imovel" ? String(imovel.data_contrato || "") : String(veiculo.data_contrato || "");
  // no empréstimo, a média depende da modalidade (pessoal, consignado INSS...)
  const modalidadeEmp = emprestimo ? String(emprestimoForm.modalidade_emprestimo || "pessoal") : "";
  useEffect(() => {
    let ativo = true;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/revisional/taxa-media?tipo=${tipo}${modalidadeEmp ? `&modalidade=${modalidadeEmp}` : ""}${mesContrato ? `&mes=${mesContrato}` : ""}`);
        const d = await r.json();
        if (!ativo) return;
        if (!d.success) throw new Error(d.error);
        setBacenErro("");
        setBacen((b) => ({ ...b, [tipo]: { taxa_mensal: d.taxa_mensal, referencia: d.referencia, do_mes_do_contrato: d.do_mes_do_contrato } }));
        const extra = { taxa_media_mensal: d.taxa_mensal, taxa_media_ref: d.referencia };
        if (tipo === "imovel") setImovel((s) => ({ ...s, ...extra })); else setVeiculo((s) => ({ ...s, ...extra }));
      } catch (e: any) {
        if (ativo) setBacenErro(e.message || "Banco Central indisponível");
      }
    }, 300);
    return () => { ativo = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipo, mesContrato, modalidadeEmp]);

  const dadosImovel = useMemo(() => normalizarImovel(imovel), [imovel]);
  const dadosVeiculo = useMemo(() => (emprestimo ? normalizarEmprestimo(veiculo) : normalizarVeiculo(veiculo)), [veiculo, emprestimo]);
  const dados = tipo === "imovel" ? dadosImovel : dadosVeiculo;
  const pendencias = validarDados(tipo, dados);
  const resultado = useMemo(
    () => (tipo === "imovel" ? calcularImovel(dadosImovel) : calcularVeiculo(dadosVeiculo)),
    [tipo, dadosImovel, dadosVeiculo]
  ) as Record<string, any>;
  const auto = (campo: keyof typeof dadosImovel) => (dadosImovel.estimados.includes(campo as string) ? Number(dadosImovel[campo]) : undefined);

  const setI = (k: string) => (v: any) => setImovel((s) => ({ ...s, [k]: v }));
  const setV = (k: string) => (v: any) => setVeiculo((s) => ({ ...s, [k]: v }));

  async function gerar() {
    setErro(""); setGerando(true);
    try {
      const d = await api(editar ? `/api/revisional/propostas/${editar.id}` : "/api/revisional/propostas", {
        method: editar ? "PUT" : "POST",
        body: JSON.stringify({
          tipo, cliente_nome: cliente.nome, cliente_documento: cliente.documento, cliente_telefone: cliente.telefone,
          consultor_nome: consultor, dados: tipo === "imovel" ? imovel : veiculo, validade_minutos: validade,
        }),
      });
      setGerada(editar ? { ...d.proposta, link: editar.link } : d.proposta);
      onCriada();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setGerando(false);
    }
  }

  function novaSimulacao() {
    if (editar) { onSairEdicao?.(); return; }
    setGerada(null); setCopiado(false);
    setCliente({ nome: "", documento: "", telefone: "" });
    setImovel({ ...IMOVEL_VAZIO, percentual_correcao: config.percentual_imovel });
    setVeiculoForm({ ...VEICULO_VAZIO, metodo: config.metodo_veiculo === "taxa" ? "taxa" : "bacen", percentual_correcao: config.percentual_veiculo, taxa_corrigida: config.taxa_veiculo });
    setEmprestimoForm({ ...EMPRESTIMO_VAZIO, metodo: config.metodo_veiculo === "taxa" ? "taxa" : "bacen", percentual_correcao: config.percentual_veiculo, taxa_corrigida: config.taxa_veiculo });
  }

  if (gerada) {
    const msg = mensagemCliente(cliente.nome, gerada.link, validade);
    return (
      <div className={`${cartaoCls} mx-auto w-full max-w-xl overflow-hidden`}>
        <div className="relative overflow-hidden bg-gradient-to-br from-[var(--w-500)] via-[var(--w-600)] to-[var(--w-800)] px-[26px] py-6 text-white">
          <div aria-hidden className="pointer-events-none absolute -right-14 -top-14 h-52 w-52 rounded-full bg-white/10" />
          <span className="relative inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-bold"><Icone nome="check" tamanho={13} /> Proposta nº {gerada.numero} {editar ? "corrigida · mesmo link" : "gerada"}</span>
          <div className="relative mt-3 text-[24px] font-extrabold tracking-tight">{cliente.nome}</div>
          <div className="relative text-[13px] text-white/80">Válida até {new Date(gerada.expira_em).toLocaleString("pt-BR")}</div>
        </div>
        <div className="flex flex-col gap-3 p-[22px]">
          <div className="flex gap-2">
            <input readOnly value={gerada.link} className={`${inputCls} font-mono !text-[12px]`} onFocus={(e) => e.target.select()} />
            <button onClick={async () => { await navigator.clipboard.writeText(gerada.link); setCopiado(true); }} className={`${botaoSec} shrink-0 !px-4`}><Icone nome={copiado ? "check" : "copiar"} tamanho={14} />{copiado ? "Copiado" : "Copiar"}</button>
          </div>
          <textarea readOnly value={msg} rows={6} className={`${inputCls} !h-auto py-3 !text-[13px] !font-medium leading-relaxed`} />
          <div className="grid grid-cols-2 gap-2">
            <a href={linkWhats(cliente.telefone, msg)} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-[14px] bg-gradient-to-br from-[var(--w-500)] via-[var(--w-600)] to-[var(--w-700)] py-3.5 text-[14px] font-extrabold text-white shadow-[0_12px_24px_-12px_rgba(5,150,105,.8)]"><Icone nome="whatsapp" tamanho={16} />Enviar no WhatsApp</a>
            <a href={gerada.link} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-[14px] bg-[#F3F6F5] py-3.5 text-[14px] font-bold text-[#334155]"><Icone nome="olho" tamanho={16} />Ver como o cliente</a>
          </div>
          <button onClick={novaSimulacao} className="mt-1 text-[13px] font-bold text-[var(--w-700)] hover:underline">Fazer nova simulação</button>
        </div>
      </div>
    );
  }

  const total = tipo === "imovel" ? resultado.diferenca_total : resultado.economia_total;
  const parcelaAtual = tipo === "imovel" ? dadosImovel.parcela_atual : dadosVeiculo.parcela_atual;
  const reducaoPct = parcelaAtual > 0 ? Math.round((1 - resultado.parcela_corrigida / parcelaAtual) * 100) : 0;
  const taxaInfo = bacen[tipo];
  const pilulaBacen = taxaInfo
    ? <span className="rounded-full bg-[var(--w-50)] px-2.5 py-1 text-[12px] font-bold text-[var(--w-700)]">Taxa média BACEN {taxaInfo.referencia}: {pctBR(taxaInfo.taxa_mensal)} a.m.</span>
    : bacenErro ? <span className="rounded-full bg-[#FFF7ED] px-2.5 py-1 text-[12px] font-bold text-[#C2410C]">{bacenErro}</span> : null;

  return (
    <div className="grid items-start gap-[22px] lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="flex flex-col gap-[18px]">
        {!editar && (
          <label className={`flex cursor-pointer flex-wrap items-center gap-3 rounded-2xl border border-dashed px-[18px] py-3.5 transition ${lendo ? "border-[var(--w-400)] bg-[var(--w-50)]" : "border-[#CBD5E1] bg-white hover:border-[var(--w-400)] hover:bg-[#F7FAF9]"}`}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--w-50)] text-[var(--w-600)]"><Icone nome="documento" tamanho={19} /></span>
            <span className="min-w-[200px] flex-1">
              <span className="block text-[14px] font-extrabold">{lendo ? "Lendo o contrato…" : "Ler o contrato do banco"}</span>
              <span className="block text-[12.5px] text-[#64748B]">
                {lido?.erro ? <span className="text-[#B91C1C]">{lido.erro}</span>
                  : lido ? (lido.ok.length ? <>Preenchido: {lido.ok.join(", ")}. <b>Confira os campos</b> antes de gerar.</> : "Não achei dados no documento. Tente outra foto.")
                  : "Anexe a foto ou o PDF do contrato e a simulação se preenche sozinha."}
              </span>
            </span>
            <span className="rounded-[10px] bg-[#F3F6F5] px-3 py-2 text-[12.5px] font-bold text-[#334155]">{lendo ? "Aguarde…" : "Escolher arquivo"}</span>
            <input type="file" accept="image/*,application/pdf" className="hidden" disabled={lendo} onChange={(e) => { void lerContrato(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        )}        <div role="group" aria-label="Tipo de financiamento" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(["imovel", "veiculo", "emprestimo"] as const).map((t) => {
            const sel = tipo === t;
            return (
              <button key={t} onClick={() => setTipo(t)}
                className={`flex items-center gap-3 rounded-2xl bg-white px-[18px] py-4 text-left transition ${sel ? "shadow-[0_10px_24px_-14px_rgba(5,150,105,.5)] outline outline-2 outline-[var(--w-600)]" : "shadow-[0_1px_2px_rgba(16,24,40,.05),0_8px_20px_-14px_rgba(16,24,40,.2)] hover:shadow-[0_1px_2px_rgba(16,24,40,.05),0_12px_24px_-14px_rgba(16,24,40,.3)]"}`}>
                <span className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl ${sel ? "bg-[var(--w-50)] text-[var(--w-600)]" : "bg-[#F3F6F5] text-[#475569]"}`}>
                  <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    {t === "imovel"
                      ? <><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-6h4v6" /></>
                      : t === "veiculo"
                        ? <><path d="M5 17h14v-5l-2-5H7l-2 5z" /><circle cx="8" cy="17" r="2" /><circle cx="16" cy="17" r="2" /></>
                        : <><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 9.5v5M18 9.5v5" /></>}
                  </svg>
                </span>
                <span className="flex flex-col">
                  <span className="text-[15px] font-extrabold">{t === "imovel" ? "Imobiliário" : t === "veiculo" ? "Veículo" : "Empréstimo"}</span>
                  <span className="text-[12.5px] text-[#64748B]">{t === "imovel" ? "SAC ou PRICE" : t === "veiculo" ? "Taxa média automática" : "Pessoal ou consignado"}</span>
                </span>
              </button>
            );
          })}
        </div>

        <Secao n={1} titulo="Cliente">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Campo rotulo="Nome completo"><Texto valor={cliente.nome} onChange={(v) => setCliente((c) => ({ ...c, nome: v }))} /></Campo>
            <Campo rotulo="CPF/CNPJ"><Texto valor={cliente.documento} onChange={(v) => setCliente((c) => ({ ...c, documento: formatarDocumento(v.replace(/\D/g, "").slice(0, 14)) }))} inputMode="numeric" /></Campo>
            <Campo rotulo="WhatsApp" dica="Para enviar o link direto"><Texto valor={cliente.telefone} onChange={(v) => setCliente((c) => ({ ...c, telefone: v }))} inputMode="tel" placeholder="(62) 99999-9999" /></Campo>
            <Campo rotulo="Consultor"><Texto valor={consultor} onChange={setConsultor} /></Campo>
          </div>
          {!editar && <AvisoRepetido documento={cliente.documento} telefone={cliente.telefone} />}
        </Secao>

        {tipo === "imovel" ? (
          <>
            <Secao n={2} titulo="Contrato" extra={pilulaBacen} sub="Com a taxa de juros, o sistema calcula sozinho saldo, juros, amortização e parcela.">
              <div className="grid gap-3.5 sm:grid-cols-3">
                <Campo rotulo="Banco / Financeira"><Texto valor={imovel.banco} onChange={setI("banco")} placeholder="Caixa Econômica Federal" /></Campo>
                <Campo rotulo="Valor financiado"><Dinheiro valor={imovel.valor_financiado} onChange={setI("valor_financiado")} /></Campo>
                <Campo rotulo="Mês do contrato" dica="Busca a taxa média da época"><input type="month" className={inputCls} value={imovel.data_contrato || ""} onChange={(e) => setI("data_contrato")(e.target.value)} /></Campo>
                <Campo rotulo="Taxa de juros (% a.a.)" dica="Está no contrato"><Texto valor={imovel.taxa_anual || ""} onChange={setI("taxa_anual")} inputMode="decimal" placeholder="Ex.: 9,5" /></Campo>
                <Campo rotulo="Total de parcelas"><Texto valor={imovel.prazo} onChange={setI("prazo")} inputMode="numeric" /></Campo>
                <Campo rotulo="Parcelas pagas"><Texto valor={imovel.pagas} onChange={setI("pagas")} inputMode="numeric" /></Campo>
                <Campo rotulo="Modalidade">
                  <select className={inputCls} value={imovel.modalidade} onChange={(e) => setI("modalidade")(e.target.value)}><option>SAC</option><option>PRICE</option></select>
                </Campo>
                <Campo rotulo="Parcelas em atraso"><Texto valor={imovel.atrasadas} onChange={setI("atrasadas")} inputMode="numeric" /></Campo>
                <Campo rotulo="Contrato sofreu pausa?">
                  <select className={inputCls} value={imovel.pausa ? "s" : "n"} onChange={(e) => setI("pausa")(e.target.value === "s")}><option value="n">Não</option><option value="s">Sim</option></select>
                </Campo>
              </div>
            </Secao>
            <Secao n={3} titulo="Boleto e extrato" sub="Campos em verde foram calculados. Digite o valor real do boleto/extrato para substituir — é aí que aparece a cobrança indevida.">
              <div className="grid gap-3.5 sm:grid-cols-3">
                <Campo rotulo="Saldo devedor (extrato)"><DinheiroAuto valor={imovel.saldo_devedor} auto={auto("saldo_devedor")} onChange={setI("saldo_devedor")} /></Campo>
                <Campo rotulo="Parcela atual (boleto)"><DinheiroAuto valor={imovel.parcela_atual} auto={auto("parcela_atual")} onChange={setI("parcela_atual")} /></Campo>
                <Campo rotulo="Juros da parcela"><DinheiroAuto valor={imovel.juros} auto={auto("juros")} onChange={setI("juros")} /></Campo>
                <Campo rotulo="Amortização da parcela"><DinheiroAuto valor={imovel.amortizacao} auto={auto("amortizacao")} onChange={setI("amortizacao")} /></Campo>
                <Campo rotulo="Tarifa administrativa"><Dinheiro valor={imovel.tarifa_adm} onChange={setI("tarifa_adm")} /></Campo>
                <Campo rotulo="Seguros (MIP + DFI)"><Dinheiro valor={imovel.seguros} onChange={setI("seguros")} /></Campo>
              </div>
            </Secao>
            <Secao n={4} titulo="Correção">
              <div className="grid gap-3.5 sm:grid-cols-3">
                <Campo rotulo="% de redução da parcela"><Texto valor={imovel.percentual_correcao} onChange={setI("percentual_correcao")} inputMode="decimal" /></Campo>
              </div>
            </Secao>
          </>
        ) : (
          <>
            <Secao n={2} titulo="Contrato" extra={pilulaBacen} sub="A taxa cobrada é descoberta sozinha pela parcela; a média vem do Banco Central.">
              <div className="grid gap-3.5 sm:grid-cols-3">
                <Campo rotulo="Banco / Financeira"><Texto valor={veiculo.banco} onChange={setV("banco")} placeholder={emprestimo ? "Banco Pan S.A." : "Aymoré CFI S.A."} /></Campo>
                {emprestimo ? (
                  <div className="sm:col-span-2">
                    <Campo rotulo="Tipo de empréstimo" dica="Define a taxa média do Banco Central usada na comparação">
                      <select className={inputCls} value={modalidadeEmprestimo(veiculo.modalidade_emprestimo)} onChange={(e) => setV("modalidade_emprestimo")(e.target.value)}>
                        {MODALIDADES_EMPRESTIMO.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                      </select>
                    </Campo>
                  </div>
                ) : (
                  <>
                    <Campo rotulo="Modelo do veículo"><Texto valor={veiculo.modelo} onChange={setV("modelo")} /></Campo>
                    <Campo rotulo="Ano"><Texto valor={veiculo.ano} onChange={setV("ano")} inputMode="numeric" /></Campo>
                  </>
                )}
                <Campo rotulo="Mês do contrato" dica="Busca a taxa média da época"><input type="month" className={inputCls} value={veiculo.data_contrato || ""} onChange={(e) => setV("data_contrato")(e.target.value)} /></Campo>
                <Campo rotulo={emprestimo ? "Valor do empréstimo" : "Valor financiado"} dica={emprestimo ? "Valor liberado/contratado" : undefined}><Dinheiro valor={veiculo.valor_financiado} onChange={setV("valor_financiado")} /></Campo>
                <Campo rotulo="Parcela atual"><Dinheiro valor={veiculo.parcela_atual} onChange={setV("parcela_atual")} /></Campo>
                <Campo rotulo="Total de parcelas"><Texto valor={veiculo.prazo} onChange={setV("prazo")} inputMode="numeric" /></Campo>
                <Campo rotulo="Parcelas pagas"><Texto valor={veiculo.pagas} onChange={setV("pagas")} inputMode="numeric" /></Campo>
                <Campo rotulo="Parcelas em atraso"><Texto valor={veiculo.atrasadas} onChange={setV("atrasadas")} inputMode="numeric" /></Campo>
                {!emprestimo && (
                  <Campo rotulo="Tem parcela balão?" dica="Parcela maior no fim do contrato">
                    <select className={inputCls} value={veiculo.tem_balao ? "sim" : "nao"} onChange={(e) => setV("tem_balao")(e.target.value === "sim")}>
                      <option value="nao">Não</option>
                      <option value="sim">Sim</option>
                    </select>
                  </Campo>
                )}
                {!emprestimo && veiculo.tem_balao && <Campo rotulo="Valor da parcela balão"><Dinheiro valor={veiculo.valor_balao} onChange={setV("valor_balao")} /></Campo>}
                <Campo rotulo="Intenção de quitação?" dica="Mostra quanto custa quitar hoje">
                  <select className={inputCls} value={veiculo.quitacao ? "sim" : "nao"} onChange={(e) => setV("quitacao")(e.target.value === "sim")}>
                    <option value="nao">Não</option>
                    <option value="sim">Sim</option>
                  </select>
                </Campo>
              </div>
            </Secao>
            <Secao n={3} titulo="Correção">
              <div className="grid gap-3.5 sm:grid-cols-3">
                <Campo rotulo="Como corrigir">
                  <select className={inputCls} value={veiculo.metodo} onChange={(e) => setV("metodo")(e.target.value)}>
                    <option value="bacen">Taxa média do Banco Central (automático)</option>
                    <option value="taxa">Taxa que eu informar</option>
                    <option value="percentual">% sobre a parcela</option>
                  </select>
                </Campo>
                {veiculo.metodo === "taxa" && <Campo rotulo="Taxa corrigida (% a.m.)"><Texto valor={veiculo.taxa_corrigida} onChange={setV("taxa_corrigida")} inputMode="decimal" /></Campo>}
                {veiculo.metodo === "percentual" && <Campo rotulo="% de redução da parcela"><Texto valor={veiculo.percentual_correcao} onChange={setV("percentual_correcao")} inputMode="decimal" /></Campo>}
                {veiculo.metodo === "bacen" && (
                  <div className="flex items-end sm:col-span-2">
                    <div className="flex min-h-11 w-full items-center rounded-xl bg-[var(--w-50)] px-3.5 py-2 text-[13px] text-[var(--w-800)] shadow-[inset_0_0_0_1px_#A7F3D0]">
                      {taxaInfo ? <>Usando <b>{pctBR(taxaInfo.taxa_mensal)} a.m.</b> — média de {taxaInfo.referencia}{!taxaInfo.do_mes_do_contrato && mesContrato ? " (mês do contrato ainda não divulgado)" : ""}</> : bacenErro || "Buscando a taxa média…"}
                    </div>
                  </div>
                )}
              </div>
            </Secao>
          </>
        )}
      </div>

      {/* prévia */}
      <aside aria-label="Prévia do resultado" className="flex h-fit flex-col gap-4">
        <div className="hero-nicho relative overflow-hidden rounded-3xl bg-gradient-to-br from-[var(--w-500)] via-[var(--w-600)] to-[var(--w-900)] p-[26px] text-white shadow-[0_24px_48px_-22px_rgba(6,95,70,.75)]">
          <div aria-hidden className="pointer-events-none absolute -right-[60px] -top-[60px] h-[220px] w-[220px] rounded-full bg-white/10" />
          <span className="relative text-[13px] font-bold text-white/80">{tipo === "imovel" ? "Diferença total identificada" : "Economia total identificada"}</span>
          <div className="relative mt-1 text-[38px] font-extrabold leading-tight tracking-[-.02em] sm:text-[42px]">{brl(total)}</div>
          <div className="relative mt-4 flex flex-wrap items-center gap-2.5">
            <span className="rounded-[10px] bg-white/15 px-[11px] py-[7px] text-[14px] font-bold line-through decoration-white/60">{brl(parcelaAtual)}</span>
            <span aria-hidden>→</span>
            <span className="rounded-[10px] bg-white px-[11px] py-[7px] text-[14px] font-extrabold text-[var(--w-800)] shadow-[0_6px_16px_-8px_rgba(0,0,0,.4)]">{brl(resultado.parcela_corrigida)} por mês</span>
            {reducaoPct > 0 && <span className="ml-auto rounded-full bg-white/20 px-2.5 py-1 text-[12px] font-extrabold">−{reducaoPct}%</span>}
          </div>
        </div>

        <ComparaTaxas
          cobrada={tipo === "imovel" ? resultado.taxa_contratada_mensal : resultado.taxa_contratada}
          media={resultado.taxa_media_mensal}
          ref={taxaInfo?.referencia}
          vezes={resultado.vezes_media}
        />

        <div className={`${cartaoCls} px-[22px] py-2 text-[13.5px]`}>
          {(tipo === "imovel"
            ? [["Amortizado", resultado.amortizado, ""], ["Amortização corrigida", resultado.amortizacao_corrigida, ""], ["Diferença na amortização", resultado.diferenca_amortizacao, "text-[#DC2626]"], ["Tarifas e seguros questionáveis", resultado.tarifas_questionaveis, "text-[#C2410C]"], ["Saldo devedor correto", resultado.saldo_correto, ""], ["Economia até o fim do contrato", resultado.economia_total, "text-[var(--w-700)]"]]
            : [["Redução por parcela", resultado.reducao_parcela, ""],
               ...(resultado.balao ? [["Parcela balão", resultado.balao, ""], ["Balão corrigido", resultado.balao_corrigido, "text-[var(--w-700)]"]] : []),
               [`Redução nas ${resultado.restantes} restantes${resultado.balao ? " + balão" : ""}`, resultado.reducao_total, "text-[var(--w-700)]"],
               ...(resultado.divida_real != null
                 ? [["Parcela na taxa (PMT)", resultado.parcela_taxa, ""], ["Total do contrato hoje", resultado.total_atual, ""], ["Total correto", resultado.total_correto, ""],
                    ["Já pago", resultado.pago_ate_agora, ""], ["Dívida real (÷ restantes = parcela nova)", resultado.divida_real, "text-[var(--w-700)]"],
                    ["Juros pagos a mais (já descontados)", resultado.estorno, "text-[#C2410C]"]]
                 : [["Estorno das pagas", resultado.estorno, "text-[#C2410C]"]]),
               ...(resultado.saldo_quitacao != null ? [["Quitação hoje (contrato)", resultado.saldo_quitacao, ""], ["Quitação com a revisão", resultado.saldo_quitacao_revisado, "text-[var(--w-700)]"], ["Desconto na quitação", resultado.desconto_quitacao, "text-[var(--w-700)]"]] : [])]
          ).map(([k, v, cor]) => (
            <div key={k} className="flex border-b border-[#F1F5F4] py-3 last:border-0"><span className="text-[#64748B]">{k}</span><b className={`ml-auto tabular-nums ${cor}`}>{brl(v)}</b></div>
          ))}
        </div>

        <div className={`${cartaoCls} flex flex-col gap-3 p-[22px]`}>
          <Campo rotulo="Validade do link (minutos)"><Texto valor={validade} onChange={(v) => setValidade(Number(v.replace(/\D/g, "")) || 0)} inputMode="numeric" /></Campo>
          {(pendencias.length > 0 || !cliente.nome.trim()) && (
            <ul className="m-0 flex list-none flex-col gap-1.5 rounded-xl bg-[#FFFBEB] p-3 text-[12.5px] font-semibold text-[#92400E]">
              {!cliente.nome.trim() && <li className="flex items-start gap-2"><Icone nome="alerta" tamanho={14} />Informe o nome do cliente</li>}
              {pendencias.map((p) => <li key={p} className="flex items-start gap-2"><Icone nome="alerta" tamanho={14} />{p}</li>)}
            </ul>
          )}
          {erro && <div className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-[12.5px] font-semibold text-[#B91C1C]">{erro}</div>}
        </div>

        <button disabled={gerando || pendencias.length > 0 || !cliente.nome.trim() || validade < 1} onClick={gerar}
          className="h-[54px] rounded-2xl bg-gradient-to-br from-[var(--w-500)] via-[var(--w-600)] to-[var(--w-700)] text-[15px] font-extrabold text-white shadow-[0_16px_30px_-14px_rgba(5,150,105,.8)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none">
          {gerando ? (editar ? "Salvando…" : "Gerando…") : editar ? "Salvar correção (mesmo link)" : "Gerar proposta e enviar link"}
        </button>
        {editar && <button onClick={() => onSairEdicao?.()} className="text-[13px] font-bold text-[#64748B] hover:underline">Cancelar edição</button>}
      </aside>
    </div>
  );
}

/* ---------- lista ---------- */
function ListaPropostas({ propostas, config, podeExcluir, onMudou, onEditar, vendedor = "", filtro, onFiltro }: { propostas: PropostaLista[]; config: Config | null; podeExcluir: boolean; onMudou: () => void; onEditar: (p: PropostaLista) => void; vendedor?: string; filtro: string; onFiltro: (v: string) => void }) {
  const [ocupado, setOcupado] = useState("");
  const setFiltro = onFiltro;
  // A busca é feita no servidor (todas as páginas); a lista já chega filtrada.
  const lista = propostas;

  async function acao(p: PropostaLista, a: "cancelar" | "renovar") {
    if (a === "cancelar" && !confirm(`Cancelar a proposta de ${p.cliente_nome}? O link deixa de funcionar.`)) return;
    setOcupado(p.id);
    try {
      await api(`/api/revisional/propostas/${p.id}`, { method: "PATCH", body: JSON.stringify({ acao: a }) });
      onMudou();
    } catch (e: any) { alert(e.message); } finally { setOcupado(""); }
  }

  // 5.2: lembra o cliente pelo WhatsApp do celular; renova antes se o link já venceu.
  async function lembrar(p: PropostaLista) {
    const janela = window.open("", "_blank");
    let expira = p.expira_em;
    const venceu = p.status === "expirada" || p.status === "cancelada" || Date.parse(p.expira_em) <= Date.now();
    if (venceu) {
      setOcupado(p.id);
      try {
        await api(`/api/revisional/propostas/${p.id}`, { method: "PATCH", body: JSON.stringify({ acao: "renovar" }) });
        expira = new Date(Date.now() + (config?.validade_minutos || 15) * 60_000).toISOString();
        onMudou();
      } catch (e: any) { janela?.close(); alert(e.message); setOcupado(""); return; }
      setOcupado("");
    }
    const horas = (Date.parse(expira) - Date.now()) / 3600_000;
    const url = linkWhats(p.cliente_telefone, msgLembrete(p.cliente_nome, p.link, horas, p.visualizacoes > 0));
    if (janela) janela.location.href = url; else window.open(url, "_blank");
  }

  async function excluir(p: PropostaLista) {
    const aviso = p.status === "aceita" ? "\n\nO cliente que já entrou no CRM por esta proposta continua lá." : "";
    if (!confirm(`Excluir de vez a proposta de ${p.cliente_nome} (nº ${p.numero})? O link deixa de funcionar e não dá para desfazer.${aviso}`)) return;
    setOcupado(p.id);
    try {
      await api(`/api/revisional/propostas/${p.id}`, { method: "DELETE" });
      onMudou();
    } catch (e: any) { alert(e.message); } finally { setOcupado(""); }
  }

  return (
    <div className={`${cartaoCls} overflow-hidden`}>
      <div className="p-4">
        <label className="flex h-[46px] items-center gap-2.5 rounded-[13px] bg-[#F3F6F5] px-3.5 text-[#64748B]">
          <Icone nome="busca" tamanho={17} />
          <input className="a2-input-limpo h-full flex-1 border-0 bg-transparent text-[14px] font-semibold text-[#0F172A] outline-none placeholder:font-medium placeholder:text-[#94A3B8]" placeholder="Buscar por cliente, CPF ou nº da proposta" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
        </label>
      </div>
      {lista.length === 0 && (
        <div className="flex flex-col items-center gap-2 px-6 pb-12 pt-6 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-[14px] bg-[var(--w-50)] text-[var(--w-600)]"><Icone nome="documento" tamanho={22} /></span>
          <span className="text-[15px] font-extrabold">{filtro ? "Nada encontrado" : "Nenhuma proposta ainda"}</span>
          <span className="text-[13px] text-[#64748B]">{filtro ? "Tente outro nome, CPF ou número." : "As propostas geradas na simulação aparecem aqui."}</span>
        </div>
      )}
      <div>
        {lista.map((p) => {
          const st = STATUS[p.status] || STATUS.enviada;
          const total = p.tipo === "imovel" ? p.resultado.diferenca_total : p.resultado.economia_total;
          const aberta = p.status === "enviada" || p.status === "visualizada";
          return (
            <div key={p.id} className={`flex flex-wrap items-center gap-3.5 border-t border-[#F1F5F4] px-[18px] py-4 transition hover:bg-[#F7FAF9] ${p.status === "aceita" && !p.dados?.contrato_gerado ? "bg-[#FFFBEB]" : ""}`}>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--w-100)] to-[var(--w-200)] text-[13px] font-extrabold text-[var(--w-800)]">{iniciais(p.cliente_nome)}</div>
              <div className="min-w-[200px] flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14.5px] font-extrabold">{p.cliente_nome}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${st.cls}`}>{st.rotulo}</span>
                </div>
                <div className="text-[12.5px] text-[#64748B]">
                  {NOME_TIPO[tipoRevisional(p.tipo)]} · {p.dados?.banco} · nº {p.numero} · {p.consultor_nome} · {new Date(p.created_at).toLocaleString("pt-BR")}
                </div>
                <div className="text-[12px] text-[#94A3B8]">
                  {p.visualizacoes > 0 ? `Aberta ${p.visualizacoes}x (1ª em ${new Date(p.visualizada_em!).toLocaleString("pt-BR")})` : "Ainda não aberta"}
                  {aberta && ` · expira em ${restante(p.expira_em)}`}
                  {p.respondida_em && ` · respondida em ${new Date(p.respondida_em).toLocaleString("pt-BR")}`}
                  {p.motivo_recusa && ` · motivo: ${p.motivo_recusa}`}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[16px] font-extrabold tracking-tight text-[var(--w-700)]">{brl(total)}</div>
                <div className="text-[12px] text-[#94A3B8]">parcela {brl(p.dados?.parcela_atual)} → {brl(p.resultado.parcela_corrigida)}</div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {p.status === "aceita" && (p.dados?.contrato_gerado
                  ? <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--w-50)] px-3 py-1.5 text-[12.5px] font-bold text-[var(--w-700)]"><Icone nome="check" tamanho={13} />Contrato gerado</span>
                  : <a href={`/crm/contratos?revisional=${p.id}`} className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-br from-[var(--w-500)] via-[var(--w-600)] to-[var(--w-700)] px-3.5 py-2 text-[13px] font-extrabold text-white shadow-[0_10px_20px_-10px_rgba(5,150,105,.8)]"><Icone nome="documento" tamanho={14} />Gerar contrato</a>)}
                {p.status !== "aceita" && p.status !== "recusada" && (
                  <button onClick={() => onEditar(p)} className={`${botaoSec} !bg-[#FFFBEB] !text-[#92400E] hover:!bg-[#FEF3C7]`} title="Corrigir os dados e recalcular (mantém o mesmo link)"><Icone nome="editar" tamanho={13} />Editar</button>
                )}
                <button onClick={() => navigator.clipboard.writeText(p.link)} className={botaoSec}><Icone nome="copiar" tamanho={13} />Copiar link</button>
                <button onClick={() => void baixarPdfProposta({ ...p, cliente_documento: formatarDocumento(p.cliente_documento), empresa: { ...(p.empresa || {}), ...(config?.empresa_nome ? { nome: config.empresa_nome } : {}) }, marca: (config as any)?.marca, criada_em: p.created_at }).catch(() => alert("Não foi possível gerar o PDF"))} className={botaoSec}><Icone nome="download" tamanho={13} />PDF</button>
                <a href={linkWhats(p.cliente_telefone, mensagemCliente(p.cliente_nome, p.link, Math.max(1, Math.round((new Date(p.expira_em).getTime() - Date.now()) / 60_000))))} target="_blank" rel="noreferrer" className={`${botaoSec} !bg-[var(--w-50)] !text-[var(--w-700)] hover:!bg-[var(--w-100)]`}><Icone nome="whatsapp" tamanho={13} />WhatsApp</a>
                <a href={p.link} target="_blank" rel="noreferrer" className={botaoSec}><Icone nome="olho" tamanho={13} />Abrir</a>
                {(p.status === "expirada" || (aberta && (p.visualizacoes === 0 ? Date.now() - Date.parse(p.created_at) > 2 * 3600_000 : true))) && p.cliente_telefone && (
                  <button disabled={ocupado === p.id} onClick={() => void lembrar(p)} className={`${botaoSec} !bg-[#EFF6FF] !text-[#1D4ED8] hover:!bg-[#DBEAFE]`} title={p.status === "expirada" ? "Renova o link e abre o seu WhatsApp com um lembrete pronto" : "Abre o seu WhatsApp com um lembrete pronto"}>💬 Lembrar cliente</button>
                )}
                {p.status === "recusada" && p.cliente_telefone && (
                  <a href={linkWhats(p.cliente_telefone, respostaRecusa(p.motivo_recusa, p.cliente_nome, vendedor || p.consultor_nome))} target="_blank" rel="noreferrer" className={`${botaoSec} !bg-[#FEF2F2] !text-[#B91C1C] hover:!bg-[#FEE2E2]`} title={`Resposta sugerida para “${ROTULO_RECUSA[categoriaRecusa(p.motivo_recusa)]}” — você revisa e envia`}>💡 Tentar reverter</a>
                )}
                {(p.status === "expirada" || p.status === "cancelada" || aberta) && (
                  <button disabled={ocupado === p.id} onClick={() => acao(p, "renovar")} className={botaoSec} title={`Mais ${config?.validade_minutos || 15} minutos a partir de agora`}><Icone nome="atualizar" tamanho={13} />Renovar</button>
                )}
                {aberta && <button disabled={ocupado === p.id} onClick={() => acao(p, "cancelar")} className={`${botaoSec} !bg-[#FEF2F2] !text-[#B91C1C] hover:!bg-[#FEE2E2]`}><Icone nome="x" tamanho={13} />Cancelar</button>}
                {podeExcluir && <button disabled={ocupado === p.id} onClick={() => excluir(p)} title="Excluir proposta" aria-label="Excluir proposta" className={`${botaoSec} !bg-[#FEF2F2] !text-[#B91C1C] hover:!bg-[#FEE2E2]`}><Icone nome="lixeira" tamanho={13} />Excluir</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- configurações ---------- */
function Configuracoes({ config, onSalvo }: { config: Config; onSalvo: (c: Config) => void }) {
  const { marca: marcaAtual, ...resto } = config as any;
  const [c, setC] = useState<Record<string, any>>({ ...resto });
  const [marca, setMarca] = useState<{ logo?: string; cor?: string; cor2?: string }>({ ...(marcaAtual || {}) });
  const [marcaAlterada, setMarcaAlterada] = useState(false);
  const [msg, setMsg] = useState("");
  const set = (k: string) => (v: any) => setC((s) => ({ ...s, [k]: v }));
  const setM = (k: "logo" | "cor" | "cor2", v: string | undefined) => { setMarca((m) => ({ ...m, [k]: v })); setMarcaAlterada(true); };
  async function escolherLogo(arq?: File) {
    if (!arq) return;
    if (!/^image\/(png|jpeg|webp)$/.test(arq.type)) { setMsg("Use uma imagem PNG, JPG ou WEBP."); return; }
    const url = await new Promise<string>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = erro; r.readAsDataURL(arq); });
    const img = await new Promise<HTMLImageElement>((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = url; });
    // reduz para no máximo 360px (fica leve no link e no PDF)
    const lado = Math.min(360, Math.max(img.width, img.height));
    const k = lado / Math.max(img.width, img.height);
    const cv = document.createElement("canvas"); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
    setM("logo", arq.type === "image/png" ? cv.toDataURL("image/png") : cv.toDataURL("image/jpeg", 0.9));
  }
  async function salvar() {
    setMsg("");
    try {
      const corpo = marcaAlterada ? { ...c, marca } : c;
      const d = await api("/api/revisional/config", { method: "PUT", body: JSON.stringify(corpo) });
      onSalvo({ ...d.config, marca: marcaAlterada ? marca : marcaAtual }); setMarcaAlterada(false); setMsg("Salvo ✓");
    } catch (e: any) { setMsg(e.message); }
  }
  return (
    <div className={`${cartaoCls} flex max-w-3xl flex-col gap-4 p-[22px]`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-[26px] w-[26px] items-center justify-center rounded-lg bg-[var(--w-600)] text-white"><Icone nome="config" tamanho={14} /></span>
        <h2 className="m-0 text-[16px] font-extrabold">Padrões da proposta</h2>
      </div>
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Campo rotulo="Empresa (aparece na proposta)"><Texto valor={c.empresa_nome} onChange={set("empresa_nome")} /></Campo>
        <Campo rotulo="CNPJ"><Texto valor={c.empresa_cnpj} onChange={set("empresa_cnpj")} /></Campo>
        <Campo rotulo="WhatsApp de contato" dica="Botão após o cliente aceitar"><Texto valor={c.whatsapp_contato} onChange={set("whatsapp_contato")} /></Campo>
        <Campo rotulo="Validade padrão do link (minutos)"><Texto valor={c.validade_minutos} onChange={set("validade_minutos")} inputMode="numeric" /></Campo>
        <Campo rotulo="% correção padrão — imóvel"><Texto valor={c.percentual_imovel} onChange={set("percentual_imovel")} inputMode="decimal" /></Campo>
        <Campo rotulo="% correção padrão — veículo" dica="Usado quando o método escolhido é % sobre a parcela"><Texto valor={c.percentual_veiculo} onChange={set("percentual_veiculo")} inputMode="decimal" /></Campo>
        <Campo rotulo="Taxa corrigida padrão — veículo (% a.m.)"><Texto valor={c.taxa_veiculo} onChange={set("taxa_veiculo")} inputMode="decimal" /></Campo>
      </div>

      {/* marca do escritório no link e no PDF */}
      <div className="flex flex-col gap-3 border-t border-[#F1F5F4] pt-4">
        <div>
          <h3 className="m-0 text-[15px] font-extrabold">Marca nas propostas</h3>
          <p className="m-0 text-[12.5px] text-[#64748B]">Logo e cores que o cliente vê no link e no PDF. Sem marca, a proposta sai com as cores do Wolf System.</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-[84px] w-[84px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#F3F6F5] shadow-[inset_0_0_0_1px_#E6ECEA]">
            {marca.logo ? <img src={marca.logo} alt="Logo" className="h-full w-full object-cover" /> : <span className="text-[11px] font-bold text-[#94A3B8]">Sem logo</span>}
          </div>
          <div className="flex flex-col gap-2">
            <label className={`${botaoSec} cursor-pointer`}>
              <Icone nome="upload" tamanho={13} />{marca.logo ? "Trocar logo" : "Enviar logo"}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void escolherLogo(e.target.files?.[0])} />
            </label>
            {marca.logo && <button onClick={() => setM("logo", undefined)} className="text-left text-[12.5px] font-bold text-[#B91C1C] hover:underline">Remover logo</button>}
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-bold text-[#64748B]">Cor principal</span>
            <input type="color" value={marca.cor || "#059669"} onChange={(e) => setM("cor", e.target.value)} className="h-11 w-24 cursor-pointer rounded-xl border border-[#E6ECEA] bg-white p-1" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-bold text-[#64748B]">Cor de destaque</span>
            <input type="color" value={marca.cor2 || "#A7F3D0"} onChange={(e) => setM("cor2", e.target.value)} className="h-11 w-24 cursor-pointer rounded-xl border border-[#E6ECEA] bg-white p-1" />
          </label>
          {(marca.cor || marca.cor2) && <button onClick={() => { setM("cor", undefined); setM("cor2", undefined); }} className="text-[12.5px] font-bold text-[#64748B] hover:underline">Voltar às cores do Wolf</button>}
        </div>
        {marca.cor && (
          <div className="flex items-center gap-3 rounded-2xl p-4 text-white" style={{ background: `linear-gradient(135deg, ${marca.cor}, #000000cc)` }}>
            {marca.logo && <img src={marca.logo} alt="" className="h-10 w-10 rounded-lg object-cover" />}
            <div className="leading-tight">
              <div className="text-[12px] font-semibold" style={{ color: marca.cor2 || "#fff" }}>Prévia do topo da proposta</div>
              <div className="text-[20px] font-extrabold">{c.empresa_nome || "Sua empresa"}</div>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button onClick={salvar} className="rounded-xl bg-gradient-to-br from-[var(--w-500)] via-[var(--w-600)] to-[var(--w-700)] px-6 py-3 text-[14px] font-extrabold text-white shadow-[0_12px_24px_-12px_rgba(5,150,105,.8)]">Salvar</button>
        {msg && <span className="text-[13px] font-semibold text-[#64748B]">{msg}</span>}
      </div>
    </div>
  );
}
