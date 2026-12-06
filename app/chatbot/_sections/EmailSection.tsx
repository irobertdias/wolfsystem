"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import Icone from "../../components/a2/Icone";
import s from "./email.module.css";

// ═══════════════════════════════════════════════════════════════════════
// Caixa de e-mail do Atendimento (Titan). Cada usuário conecta a sua caixa;
// a leitura e o envio passam pelo servidor do Wolf (/api/atendimento-email).
// ═══════════════════════════════════════════════════════════════════════

type Conta = { email: string; nome_exibicao: string | null; assinatura: string | null } | null;
type Pasta = { caminho: string; nome: string; especial: string; nao_lidas: number; total: number };
type Resumo = { uid: number; assunto: string; de_nome: string; de_email: string; para: string[]; data: string | null; lida: boolean; sinalizada: boolean; tem_anexo: boolean };
type Mensagem = { uid: number; assunto: string; de_nome: string; de_email: string; para: string; cc: string; data: string | null; message_id: string | null; referencias: string | null; html: string; texto: string; anexos: { indice: number; nome: string; tipo: string; tamanho: number }[] };
type Rascunho = { para: string; cc: string; assunto: string; texto: string; responderA?: string | null; referencias?: string | null };

const LIMITE_MB = 3; // o envio passa pela Vercel (corpo máx. ~4,5 MB já em base64)
const POR_PAGINA = 40;
const ICONE_PASTA: Record<string, string> = { "\\Inbox": "email", "\\Sent": "enviar", "\\Drafts": "editar", "\\Trash": "lixeira", "\\Junk": "alerta", "\\Archive": "pasta" };

async function api<T = any>(r: string, init?: { method?: string; json?: unknown; qs?: Record<string, string> }): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sua sessão expirou. Entre novamente.");
  const qs = new URLSearchParams({ r, ...(init?.qs || {}) });
  const resp = await fetch(`/api/atendimento-email?${qs}`, {
    method: init?.method || "GET", cache: "no-store",
    headers: { Authorization: `Bearer ${session.access_token}`, ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const j = await resp.json().catch(() => ({}));
  if (!resp.ok || j.success === false) throw new Error(j.error || "Falha ao acessar o e-mail");
  return j as T;
}

async function baixar(qs: Record<string, string>, nome: string) {
  const { data: { session } } = await supabase.auth.getSession();
  const resp = await fetch(`/api/atendimento-email?${new URLSearchParams({ r: "mensagens", ...qs })}`, { cache: "no-store", headers: { Authorization: `Bearer ${session?.access_token || ""}` } });
  if (!resp.ok) { const j = await resp.json().catch(() => ({})); throw new Error(j.error || "Não foi possível baixar o anexo"); }
  const url = URL.createObjectURL(await resp.blob());
  const a = document.createElement("a"); a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const paraBase64 = (f: File) => new Promise<{ nome: string; tipo: string; base64: string }>((ok, falha) => {
  const r = new FileReader();
  r.onload = () => ok({ nome: f.name, tipo: f.type || "application/octet-stream", base64: String(r.result).split(",")[1] || "" });
  r.onerror = () => falha(new Error(`Não consegui ler ${f.name}`));
  r.readAsDataURL(f);
});

function dataCurta(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
}
const tamanho = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const iniciais = (n: string) => String(n || "?").replace(/[<>"]/g, "").trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
const documento = (html: string) => `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:0;padding:2px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#0f172a;word-wrap:break-word}img{max-width:100%;height:auto}a{color:#047857}</style></head><body>${html}</body></html>`;

export function EmailSection() {
  const [conta, setConta] = useState<Conta>(null);
  const [verificando, setVerificando] = useState(true);
  const [pastas, setPastas] = useState<Pasta[]>([]);
  const [pasta, setPasta] = useState("INBOX");
  const [lista, setLista] = useState<Resumo[]>([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [busca, setBusca] = useState("");
  const [buscaAtiva, setBuscaAtiva] = useState("");
  const [carregandoLista, setCarregandoLista] = useState(false);
  const [aberta, setAberta] = useState<Mensagem | null>(null);
  const [carregandoMsg, setCarregandoMsg] = useState(false);
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");

  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [anexos, setAnexos] = useState<File[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [erroEnvio, setErroEnvio] = useState("");
  const inputArquivo = useRef<HTMLInputElement>(null);

  const [conexao, setConexao] = useState({ email: "", senha: "", nome: "", assinatura: "" });
  const [conectando, setConectando] = useState(false);

  const carregarConta = useCallback(async () => {
    setVerificando(true); setErro("");
    try { setConta((await api<{ conta: Conta }>("conta")).conta); }
    catch (e) { setErro((e as Error).message); }
    finally { setVerificando(false); }
  }, []);
  const carregarPastas = useCallback(async () => {
    try { setPastas((await api<{ pastas: Pasta[] }>("pastas")).pastas); } catch (e) { setErro((e as Error).message); }
  }, []);
  const carregarLista = useCallback(async (p: string, pag: number, termo: string) => {
    setCarregandoLista(true); setErro("");
    try {
      const r = await api<{ mensagens: Resumo[]; total: number }>("mensagens", { qs: { pasta: p, pagina: String(pag), ...(termo ? { busca: termo } : {}) } });
      setLista(r.mensagens); setTotal(r.total);
    } catch (e) { setErro((e as Error).message); setLista([]); }
    finally { setCarregandoLista(false); }
  }, []);

  useEffect(() => { void carregarConta(); }, [carregarConta]);
  useEffect(() => { if (conta) void carregarPastas(); }, [conta, carregarPastas]);
  useEffect(() => { if (conta) void carregarLista(pasta, pagina, buscaAtiva); }, [conta, pasta, pagina, buscaAtiva, carregarLista]);
  // Confere mensagens novas a cada 2 minutos enquanto a tela estiver aberta.
  useEffect(() => {
    if (!conta) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") { void carregarPastas(); if (pagina === 1 && !buscaAtiva) void carregarLista(pasta, 1, ""); } }, 120000);
    return () => clearInterval(t);
  }, [conta, pasta, pagina, buscaAtiva, carregarPastas, carregarLista]);

  const pastaAtual = pastas.find((p) => p.caminho === pasta);
  const ehEnviados = pastaAtual?.especial === "\\Sent";
  const avisar = (t: string) => { setSucesso(t); setTimeout(() => setSucesso(""), 3500); };

  const abrir = async (m: Resumo) => {
    setCarregandoMsg(true); setErro(""); setAberta(null);
    try {
      const r = await api<{ mensagem: Mensagem }>("mensagens", { qs: { pasta, uid: String(m.uid) } });
      setAberta(r.mensagem);
      if (!m.lida) {
        setLista((a) => a.map((x) => (x.uid === m.uid ? { ...x, lida: true } : x)));
        setPastas((a) => a.map((p) => (p.caminho === pasta ? { ...p, nao_lidas: Math.max(0, p.nao_lidas - 1) } : p)));
      }
    } catch (e) { setErro((e as Error).message); }
    finally { setCarregandoMsg(false); }
  };

  const acao = async (uid: number, tipo: "nao_lida" | "lixeira" | "sinalizar" | "remover_sinal") => {
    try {
      await api("mensagens", { method: "PATCH", json: { pasta, uid, acao: tipo } });
      if (tipo === "lixeira") { setLista((a) => a.filter((x) => x.uid !== uid)); setAberta(null); avisar("Mensagem movida para a lixeira."); }
      else if (tipo === "nao_lida") { setLista((a) => a.map((x) => (x.uid === uid ? { ...x, lida: false } : x))); setAberta(null); }
      else setLista((a) => a.map((x) => (x.uid === uid ? { ...x, sinalizada: tipo === "sinalizar" } : x)));
      void carregarPastas();
    } catch (e) { setErro((e as Error).message); }
  };

  const novo = (base?: Partial<Rascunho>) => { setErroEnvio(""); setAnexos([]); setRascunho({ para: "", cc: "", assunto: "", texto: "", ...base }); };
  const quando = (m: Mensagem) => (m.data ? new Date(m.data).toLocaleString("pt-BR") : "");
  const responder = (m: Mensagem) => novo({
    para: m.de_email,
    assunto: /^re:/i.test(m.assunto) ? m.assunto : `Re: ${m.assunto}`,
    texto: `\n\nEm ${quando(m)}, ${m.de_nome} escreveu:\n${(m.texto || "").split("\n").map((l) => `> ${l}`).join("\n")}`,
    responderA: m.message_id, referencias: [m.referencias, m.message_id].filter(Boolean).join(" "),
  });
  const encaminhar = (m: Mensagem) => novo({
    assunto: /^enc:/i.test(m.assunto) ? m.assunto : `Enc: ${m.assunto}`,
    texto: `\n\n---------- Mensagem encaminhada ----------\nDe: ${m.de_nome} <${m.de_email}>\nData: ${quando(m)}\nAssunto: ${m.assunto}\nPara: ${m.para}\n\n${m.texto}`,
  });

  const totalAnexos = useMemo(() => anexos.reduce((t, a) => t + a.size, 0), [anexos]);
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!rascunho) return;
    if (totalAnexos > LIMITE_MB * 1024 * 1024) { setErroEnvio(`Os anexos passam de ${LIMITE_MB} MB.`); return; }
    setEnviando(true); setErroEnvio("");
    try {
      const arquivos = await Promise.all(anexos.map(paraBase64));
      await api("mensagens", { method: "POST", json: { para: rascunho.para, cc: rascunho.cc, assunto: rascunho.assunto, texto: rascunho.texto, anexos: arquivos, responder_a: rascunho.responderA, referencias: rascunho.referencias } });
      setRascunho(null); setAnexos([]); avisar("E-mail enviado.");
      if (ehEnviados) void carregarLista(pasta, 1, buscaAtiva);
    } catch (e2) { setErroEnvio((e2 as Error).message); }
    finally { setEnviando(false); }
  };

  const conectar = async (e: FormEvent) => {
    e.preventDefault();
    setConectando(true); setErro("");
    try {
      await api("conta", { method: "POST", json: conexao });
      setConexao({ email: "", senha: "", nome: "", assinatura: "" });
      await carregarConta();
    } catch (e2) { setErro((e2 as Error).message); }
    finally { setConectando(false); }
  };
  const desconectar = async () => {
    if (!confirm("Desconectar esta caixa de e-mail do Wolf? Os e-mails continuam no Titan; só a conexão daqui é removida.")) return;
    try { await api("conta", { method: "DELETE" }); setConta(null); setPastas([]); setLista([]); setAberta(null); }
    catch (e) { setErro((e as Error).message); }
  };

  if (verificando) return <div className={s.nada}>Abrindo sua caixa de e-mail…</div>;

  if (!conta) {
    return (
      <div className={s.conectar}>
        <div className={s.cartao}>
          <span className={s.bolha}><Icone nome="email" tamanho={26} /></span>
          <h1>Conecte seu e-mail</h1>
          <p>Use o e-mail Titan da empresa para ler e responder clientes sem sair do atendimento. Cada pessoa conecta a própria caixa.</p>
          <form onSubmit={conectar} className={s.form}>
            <label className={s.campo}>E-mail<input required type="email" value={conexao.email} onChange={(e) => setConexao({ ...conexao, email: e.target.value })} placeholder="voce@suaempresa.com.br" autoComplete="username" /></label>
            <label className={s.campo}>Senha do e-mail<input required type="password" value={conexao.senha} onChange={(e) => setConexao({ ...conexao, senha: e.target.value })} autoComplete="current-password" /></label>
            <label className={s.campo}>Nome que o cliente vê<input value={conexao.nome} onChange={(e) => setConexao({ ...conexao, nome: e.target.value })} placeholder="Ex.: Ana Souza · Sua Empresa" /></label>
            <label className={s.campo}>Assinatura (opcional)<textarea rows={3} value={conexao.assinatura} onChange={(e) => setConexao({ ...conexao, assinatura: e.target.value })} placeholder={"Ana Souza\n(62) 99999-9999"} /></label>
            {erro && <div className={s.aviso} style={{ margin: 0 }}>{erro}</div>}
            <button type="submit" className={s.principal} disabled={conectando}>{conectando ? "Testando a conexão…" : "Conectar"}</button>
            <span className={s.nota}>A senha fica guardada criptografada no servidor do Wolf.</span>
          </form>
        </div>
      </div>
    );
  }

  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const trocarPasta = (p: string) => { setPasta(p); setPagina(1); setAberta(null); setBusca(""); setBuscaAtiva(""); };

  return (
    <div className={`${s.caixa} ${aberta || carregandoMsg ? s.abertaMobile : ""}`}>
      {/* pastas */}
      <aside className={`${s.coluna} ${s.pastas}`}>
        <div className={s.conta}><small>Caixa de e-mail</small><b title={conta.email}>{conta.email}</b></div>
        <button className={s.escrever} onClick={() => novo()} title="Escrever"><Icone nome="editar" tamanho={16} /><span>Escrever</span></button>
        {pastas.map((p) => (
          <button key={p.caminho} className={`${s.pasta} ${p.caminho === pasta ? s.ativa : ""}`} onClick={() => trocarPasta(p.caminho)} title={p.nome}>
            <Icone nome={ICONE_PASTA[p.especial] || "pasta"} tamanho={17} />
            <span>{p.nome}</span>
            {p.nao_lidas > 0 && <span className={s.contador}>{p.nao_lidas}</span>}
          </button>
        ))}
        <button className={s.desconectar} onClick={desconectar}>Desconectar caixa</button>
      </aside>

      {/* lista */}
      <section className={`${s.coluna} ${s.lista}`}>
        <form className={s.busca} onSubmit={(e) => { e.preventDefault(); setPagina(1); setBuscaAtiva(busca.trim()); }}>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nome, assunto ou texto" />
          <button type="button" className={s.icone} title="Atualizar" onClick={() => { void carregarPastas(); void carregarLista(pasta, pagina, buscaAtiva); }}><Icone nome="atualizar" tamanho={16} /></button>
        </form>
        {buscaAtiva && <div className={s.filtro}>{total} resultado(s) para “{buscaAtiva}”<button onClick={() => { setBusca(""); setBuscaAtiva(""); }}>Limpar</button></div>}
        {erro && !aberta && <div className={s.aviso}>{erro}</div>}
        <div className={s.mensagens}>
          {carregandoLista && lista.length === 0 && <div className={s.vazio}>Buscando mensagens…</div>}
          {!carregandoLista && lista.length === 0 && !erro && <div className={s.vazio}>Nenhuma mensagem aqui.</div>}
          {lista.map((m) => (
            <button key={m.uid} className={`${s.msg} ${aberta?.uid === m.uid ? s.selecionada : ""} ${m.lida ? "" : s.nova}`} onClick={() => abrir(m)}>
              <div className={s.linha}>
                <span className={s.de}>{ehEnviados ? `Para: ${m.para.join(", ")}` : m.de_nome || m.de_email}</span>
                <span className={s.hora}>{dataCurta(m.data)}</span>
              </div>
              <div className={s.linha}>
                {m.sinalizada && <Icone nome="estrela" tamanho={13} cor="#F59E0B" />}
                <span className={s.assunto}>{m.assunto}</span>
                {m.tem_anexo && <Icone nome="clipe" tamanho={13} cor="#94A3B8" />}
              </div>
            </button>
          ))}
        </div>
        {totalPaginas > 1 && (
          <div className={s.paginas}>
            <button className={s.fantasma} disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>‹ Mais novas</button>
            {pagina} de {totalPaginas}
            <button className={s.fantasma} disabled={pagina >= totalPaginas} onClick={() => setPagina(pagina + 1)}>Mais antigas ›</button>
          </div>
        )}
      </section>

      {/* leitura */}
      <section className={`${s.coluna} ${s.leitura}`}>
        {sucesso && <div className={`${s.aviso} ${s.ok}`}>{sucesso}</div>}
        {erro && aberta && <div className={s.aviso}>{erro}</div>}
        {carregandoMsg && <div className={s.nada}>Abrindo mensagem…</div>}
        {!carregandoMsg && !aberta && (
          <div className={s.nada}>
            <div><span className={s.bolha}><Icone nome="email" tamanho={24} /></span><b>Nenhuma mensagem aberta</b>Escolha um e-mail na lista ou clique em Escrever.</div>
          </div>
        )}
        {!carregandoMsg && aberta && (
          <>
            <div className={s.topo}>
              <div className={s.acoes}>
                <button className={`${s.fantasma} ${s.voltar}`} onClick={() => setAberta(null)}><Icone nome="voltar" tamanho={15} /> Voltar</button>
                <button className={s.fantasma} onClick={() => responder(aberta)}><Icone nome="voltar" tamanho={15} /> Responder</button>
                <button className={s.fantasma} onClick={() => encaminhar(aberta)}><Icone nome="seta" tamanho={15} /> Encaminhar</button>
                <button className={s.fantasma} onClick={() => acao(aberta.uid, "nao_lida")}><Icone nome="email" tamanho={15} /> Não lida</button>
                <button className={`${s.fantasma} ${s.perigo}`} onClick={() => acao(aberta.uid, "lixeira")}><Icone nome="lixeira" tamanho={15} /> Excluir</button>
              </div>
              <h2>{aberta.assunto}</h2>
              <div className={s.remetente}>
                <span className={s.avatar}>{iniciais(aberta.de_nome)}</span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><b>{aberta.de_nome}</b> &lt;{aberta.de_email}&gt;</div>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Para: {aberta.para}{aberta.cc ? ` · Cc: ${aberta.cc}` : ""}</div>
                </div>
                <span style={{ flexShrink: 0, fontSize: 12 }}>{quando(aberta)}</span>
              </div>
              {aberta.anexos.length > 0 && (
                <div className={s.anexos}>
                  {aberta.anexos.map((a) => (
                    <button key={a.indice} className={s.anexo} onClick={() => baixar({ pasta, uid: String(aberta.uid), anexo: String(a.indice) }, a.nome).catch((e) => setErro(e.message))}>
                      <Icone nome="clipe" tamanho={14} /> {a.nome} <small style={{ color: "#94A3B8" }}>{tamanho(a.tamanho)}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className={s.corpo}>
              {aberta.html
                ? <iframe title="Conteúdo do e-mail" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={documento(aberta.html)} />
                : <pre>{aberta.texto}</pre>}
            </div>
          </>
        )}
      </section>

      {rascunho && (
        <div className={s.fundo} onClick={() => !enviando && setRascunho(null)}>
          <form className={s.janela} onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
            <header>
              <div><h3>Nova mensagem</h3><small>Enviando como {conta.nome_exibicao || conta.email} &lt;{conta.email}&gt;</small></div>
              <button type="button" className={s.icone} onClick={() => !enviando && setRascunho(null)} title="Fechar"><Icone nome="x" tamanho={16} /></button>
            </header>
            <div className={s.form}>
              <label className={s.campo}>Para<input required value={rascunho.para} onChange={(e) => setRascunho({ ...rascunho, para: e.target.value })} placeholder="cliente@email.com (separe vários com vírgula)" /></label>
              <label className={s.campo}>Cc<input value={rascunho.cc} onChange={(e) => setRascunho({ ...rascunho, cc: e.target.value })} /></label>
              <label className={s.campo}>Assunto<input required value={rascunho.assunto} onChange={(e) => setRascunho({ ...rascunho, assunto: e.target.value })} /></label>
              <label className={s.campo}>Mensagem<textarea required rows={10} value={rascunho.texto} onChange={(e) => setRascunho({ ...rascunho, texto: e.target.value })} /></label>
              {conta.assinatura && <span className={s.nota} style={{ textAlign: "left" }}>Sua assinatura entra no final.</span>}
              <div className={s.chips}>
                <input ref={inputArquivo} type="file" multiple hidden onChange={(e) => { setAnexos([...anexos, ...Array.from(e.target.files || [])]); e.target.value = ""; }} />
                <button type="button" className={s.fantasma} onClick={() => inputArquivo.current?.click()}><Icone nome="clipe" tamanho={15} /> Anexar</button>
                {anexos.map((a, i) => (
                  <span key={`${a.name}-${i}`} className={s.chip}>{a.name} <small style={{ color: "#94A3B8" }}>{tamanho(a.size)}</small>
                    <button type="button" onClick={() => setAnexos(anexos.filter((_, j) => j !== i))} aria-label={`Remover ${a.name}`}><Icone nome="x" tamanho={12} /></button>
                  </span>
                ))}
                {anexos.length > 0 && <small style={{ color: totalAnexos > LIMITE_MB * 1024 * 1024 ? "#DC2626" : "#94A3B8", fontSize: 12 }}>{tamanho(totalAnexos)} de {LIMITE_MB} MB</small>}
              </div>
              {erroEnvio && <div className={s.aviso} style={{ margin: 0 }}>{erroEnvio}</div>}
              <div className={s.botoes}>
                <button type="button" className={s.fantasma} onClick={() => setRascunho(null)} disabled={enviando}>Descartar</button>
                <button type="submit" className={s.principal} disabled={enviando}>{enviando ? "Enviando…" : "Enviar"}</button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
