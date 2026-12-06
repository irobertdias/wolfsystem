"use client";
import { useState, useEffect, type ReactNode } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useWorkspace } from "../hooks/useWorkspace";
import { usePermissao } from "../hooks/usePermissao";
import { useModulos } from "../hooks/useModulos";
import { ChatSection } from "./_sections/ChatSection";
import { DashboardSection } from "./_sections/DashboardSection";
import { ConexoesSection } from "./_sections/ConexoesSection";
import { EtiquetasSection } from "./_sections/EtiquetasSection";
import { RelatoriosSection } from "./_sections/RelatoriosSection";
import { RespostasRapidasSection } from "./_sections/RespostasRapidasSection";
import { RoletaSection } from "./_sections/RoletaSection";
import { EmailSection } from "./_sections/EmailSection";
import Icone from "../components/a2/Icone";
import { ROTULO } from "../lib/arte-nicho";
import s from "./atendimento.module.css";

type Item = { key: string; label: string; icon: string; path?: string };
type Grupo = { titulo: string; itens: Item[] };
const CHAVE_RECOLHIDO = "wolf-atendimento-menu-recolhido";

export default function AtendimentoShell({ children }: { children?: ReactNode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const paginaVendas = pathname.startsWith("/chatbot/vendas");
  const aba = searchParams.get("aba") || (paginaVendas ? "vendas_enviadas" : "chat");
  const { workspace, vertical } = useWorkspace();
  const { permissoes, isDono } = usePermissao();
  const { modulos } = useModulos();

  const [isMobile, setIsMobile] = useState(false);
  const [gavetaAberta, setGavetaAberta] = useState(false);
  const [recolhido, setRecolhido] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    setRecolhido(localStorage.getItem(CHAVE_RECOLHIDO) === "1");
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  const alternarRecolhido = () => setRecolhido((r) => { localStorage.setItem(CHAVE_RECOLHIDO, r ? "0" : "1"); return !r; });

  const ir = (item: Item) => {
    router.push(item.path || `/chatbot?aba=${item.key}`);
    setGavetaAberta(false);
  };

  const podeVerAutomacao = isDono || permissoes.administrador;
  const podeVerCadastro = isDono || permissoes.etiquetas;
  const podeVerRoleta = isDono || permissoes.roleta_gerenciar;
  const podeConversar = permissoes.chat_proprio || permissoes.chat_todos;
  const podeVendas = modulos.vendedor_ia && vertical === "telecom" && (isDono || permissoes.vendas_proprio || permissoes.vendas_equipe || permissoes.configuracoes_workspace || permissoes.administrador);
  const podeConfigVendas = isDono || permissoes.configuracoes_workspace || permissoes.administrador;

  const grupos: Grupo[] = [
    { titulo: "Atendimento", itens: [
      ...(podeConversar ? [{ key: "chat", label: "Conversas", icon: "chat" }] : []),
      ...((podeConversar || isDono) ? [{ key: "email", label: "E-mail", icon: "email" }] : []),
      ...(permissoes.dashboard ? [{ key: "dashboard_atendimentos", label: "Dashboard", icon: "grafico" }] : []),
    ] },
    { titulo: "Vendas", itens: podeVendas ? [
      { key: "vendas_enviadas", label: "Vendas enviadas", icon: "dinheiro", path: "/chatbot/vendas" },
      ...(podeConfigVendas ? [{ key: "configuracoes", label: "Configurar vendas", icon: "config", path: "/chatbot/vendas?aba=configuracoes" }] : []),
    ] : [] },
    { titulo: "Canais", itens: permissoes.conexoes ? [{ key: "conexoes", label: "Conexões", icon: "whatsapp" }] : [] },
    { titulo: "Automação", itens: [
      ...(podeVerAutomacao ? [{ key: "fluxos", label: "Chatbot e fluxos", icon: "robo" }] : []),
      ...(podeVerRoleta ? [{ key: "roleta", label: "Distribuição", icon: "usuarios" }] : []),
      ...(permissoes.respostas_rapidas ? [{ key: "respostas_rapidas", label: "Respostas rápidas", icon: "raio" }] : []),
    ] },
    { titulo: "Campanhas", itens: [
      ...((isDono || permissoes.templates_waba) ? [{ key: "templates", label: "Modelos de mensagem", icon: "documento", path: "/chatbot/templates" }] : []),
      ...((isDono || permissoes.disparo_enviar) ? [{ key: "disparos", label: "Disparos", icon: "enviar", path: "/chatbot/disparos" }] : []),
      ...(((isDono || permissoes.disparo_enviar) && modulos.validacao_numeros) ? [{ key: "validacao_numeros", label: "Validação de números", icon: "check", path: "/chatbot/validacao-numeros" }] : []),
    ] },
    { titulo: "Gestão", itens: [
      ...(podeVerCadastro ? [{ key: "etiquetas", label: "Etiquetas", icon: "tag" }] : []),
      ...(permissoes.relatorios ? [{ key: "relatorios", label: "Relatórios", icon: "documento" }] : []),
    ] },
  ].filter((g) => g.itens.length > 0);

  const ativo = (item: Item) => {
    if (!item.path) return pathname === "/chatbot" && aba === item.key;
    const [base] = item.path.split("?");
    return pathname.startsWith(base) && aba === item.key;
  };
  const curto = recolhido && !isMobile;

  return (
    <div className={s.shell}>
      {isMobile && !gavetaAberta && (
        <button className={s.abrirMenu} onClick={() => setGavetaAberta(true)} title="Abrir menu" aria-label="Abrir menu"><Icone nome="menu" tamanho={18} /></button>
      )}
      {isMobile && gavetaAberta && <div className={s.veu} onClick={() => setGavetaAberta(false)} />}

      <nav className={`${s.menu} ${curto ? s.recolhido : ""} ${gavetaAberta ? s.aberto : ""}`} aria-label="Menu do atendimento">
        <div className={s.marca}>
          <span className={s.selo}><img src="/logo1.png" alt="Wolf" /></span>
          {!curto && (
            <div className={s.marcaTexto}>
              <b>Atendimento</b>
              <span><i className={s.ponto} />{workspace?.nome || "Carregando…"}{workspace && vertical && ROTULO[vertical] ? ` · ${ROTULO[vertical]}` : ""}</span>
            </div>
          )}
          {isMobile && <button className={s.fechar} onClick={() => setGavetaAberta(false)} title="Fechar menu"><Icone nome="x" tamanho={16} /></button>}
        </div>

        <div className={s.lista}>
          {grupos.map((g) => (
            <div key={g.titulo} className={s.grupo}>
              <div className={s.titulo}>{g.titulo}</div>
              {g.itens.map((item) => (
                <button key={item.key + (item.path || "")} className={`${s.item} ${ativo(item) ? s.ativo : ""}`} onClick={() => ir(item)} title={curto ? item.label : undefined}>
                  <Icone nome={item.icon} tamanho={18} />
                  <span className={s.rotulo}>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className={s.rodape}>
          {!isMobile && (
            <button className={s.item} onClick={alternarRecolhido} title={curto ? "Abrir menu" : undefined}>
              <Icone nome="menu" tamanho={18} /><span className={s.rotulo}>Recolher menu</span>
            </button>
          )}
          <button className={s.item} onClick={() => { router.push("/crm"); setGavetaAberta(false); }} title={curto ? "Voltar ao CRM" : undefined}>
            <Icone nome="voltar" tamanho={18} /><span className={s.rotulo}>Voltar ao CRM</span>
          </button>
        </div>
      </nav>

      <main className={s.conteudo}>
        {children}
        {!children && aba === "chat" && <ChatSection />}
        {!children && aba === "email" && <EmailSection />}
        {aba === "dashboard_atendimentos" && permissoes.dashboard && <DashboardSection />}
        {aba === "conexoes" && !permissoes.conexoes && (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 16 }}>
            <span style={{ width: 64, height: 64, borderRadius: 20, background: "var(--w-50)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icone nome="cadeado" tamanho={28} cor="var(--w-600)" /></span>
            <h2 style={{ color: "#0F172A", fontSize: 18, fontWeight: "bold", margin: 0 }}>Sem permissão</h2>
            <p style={{ color: "#64748B", fontSize: 14, margin: 0 }}>Você não tem acesso a esta área</p>
          </div>
        )}
        {aba === "conexoes" && permissoes.conexoes && <ConexoesSection />}
        {aba === "fluxos" && podeVerAutomacao && (
          <div style={{ padding: 32, display: "flex", flexDirection: "column", gap: 20, alignItems: "center", justifyContent: "center", flex: 1 }}>
            <span style={{ width: 84, height: 84, borderRadius: 24, background: "linear-gradient(140deg, var(--w-500), var(--w-700))", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 18px 36px -16px var(--w-600)" }}><Icone nome="robo" tamanho={38} cor="#fff" espessura={1.7} /></span>
            <h1 style={{ color: "#0F172A", fontSize: 22, fontWeight: 800, letterSpacing: "-.02em", margin: 0 }}>Chatbot e fluxos</h1>
            <p style={{ color: "#64748B", fontSize: 14, margin: 0 }}>Crie fluxos de atendimento automático</p>
            <button onClick={() => router.push("/chatbot/fluxos")} style={{ background: "var(--w-600)", color: "#fff", border: "none", borderRadius: 12, display: "flex", alignItems: "center", gap: 8, fontFamily: "inherit", padding: "12px 26px", fontSize: 14, cursor: "pointer", fontWeight: 700, boxShadow: "0 8px 18px -10px var(--w-600)" }}>
              Abrir editor de fluxos <Icone nome="seta" tamanho={16} />
            </button>
          </div>
        )}
        {aba === "etiquetas" && podeVerCadastro && <EtiquetasSection />}
        {aba === "relatorios" && permissoes.relatorios && <RelatoriosSection />}
        {aba === "respostas_rapidas" && permissoes.respostas_rapidas && <RespostasRapidasSection />}
        {aba === "roleta" && podeVerRoleta && <RoletaSection />}
      </main>
    </div>
  );
}
