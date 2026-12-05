"use client";
import { useEffect, useState } from "react";
import { usePermissao } from "../../hooks/usePermissao";
import { useRevisional } from "./_dados";
import Painel from "./_sections/Painel";
import Andamento from "./_sections/Andamento";
import Contratos from "./_sections/Contratos";
import Calculo from "./_sections/Calculo";
import Honorarios from "./_sections/Honorarios";
import Relatorios from "./_sections/Relatorios";
import ConfigRevisional from "./_sections/ConfigRevisional";
import Clientes from "./_sections/Clientes";
import PreVenda from "./_sections/PreVenda";
import Vendas from "./_sections/Vendas";
import Equipe from "./_sections/Equipe";
import BuscaGeral from "./_sections/BuscaGeral";
import { temPericia } from "../../lib/pericia/model";

import Icone from "../../components/a2/Icone";
// ═══════════════════════════════════════════════════════════════════════
// Revisional — moldura A2 igual à do Financeiro: menu lateral branco com
// grupos à esquerda e a tela ativa à direita (no celular vira um botão).
// ═══════════════════════════════════════════════════════════════════════

type Item = { key: string; label: string; icone: string; soGestor?: boolean; soPreVenda?: boolean; soChefe?: boolean };
type Grupo = { nome: string; itens: Item[] };

const GRUPOS: Grupo[] = [
  { nome: "CRM", itens: [
    { key: "painel",    label: "Painel financeiro", icone: "grafico" },
    { key: "andamento", label: "Funil",             icone: "funil" },
    { key: "clientes",  label: "Clientes",          icone: "usuarios" },
    { key: "vendas",    label: "Vendas",            icone: "dinheiro" },
    { key: "equipe",    label: "Equipe",            icone: "usuarios", soChefe: true },
    { key: "prevenda",  label: "Pré-Venda",         icone: "documento", soPreVenda: true },
  ]},
  { nome: "Contratos", itens: [
    { key: "contratos", label: "Contratos dos clientes", icone: "documento" },
    { key: "calculo",   label: "Cálculo revisional",     icone: "balanca" },
  ]},
  { nome: "Financeiro", itens: [
    { key: "honorarios", label: "Honorários", icone: "dinheiro" },
    { key: "relatorios", label: "Relatórios", icone: "grafico" },
  ]},
  { nome: "Configurações", itens: [
    { key: "config", label: "Taxas, honorários e contrato", icone: "config", soGestor: true },
  ]},
];

const SECTIONS: Record<string, React.ComponentType<any>> = {
  painel: Painel,
  andamento: Andamento,
  contratos: Contratos,
  calculo: Calculo,
  honorarios: Honorarios,
  relatorios: Relatorios,
  config: ConfigRevisional,
  clientes: Clientes,
  prevenda: PreVenda,
  vendas: Vendas,
  equipe: Equipe,
};

const LABELS: Record<string, string> = Object.fromEntries(GRUPOS.flatMap((g) => g.itens.map((i) => [i.key, i.label])));
const SOMBRA = "0 1px 2px rgba(16,24,40,.04), 0 14px 32px -18px rgba(16,24,40,.2)";

export type Navegar = (aba: string, alvo?: { contratoId?: number; novo?: boolean; etapa?: string }) => void;

export default function RevisionalLayolt() {
  const { permissoes, isDono, isSuperAdmin, perfil, loading } = usePermissao() as any;
  const dados = useRevisional();

  const gestor = isSuperAdmin || isDono || perfil === "Administrador";
  // Configurações (taxas, honorários, modelos de documentos): gestor ou permissão do grupo
  const podeConfig = gestor || !!(permissoes as any).revisional_config;
  // Equipe (vendas do dia, carteira, transferir): dono, administrador ou supervisor.
  const chefe = gestor || perfil === "Supervisor";
  const temAcesso = gestor || !!(permissoes as any).revisional_acessar || !!(permissoes as any).crm_acessar || !!permissoes.vendas_proprio || !!permissoes.vendas_equipe || !!permissoes.dashboard;

  const [aba, setAba] = useState("painel");
  const [alvo, setAlvo] = useState<{ contratoId?: number; novo?: boolean; etapa?: string; t?: number }>({});
  const [isMobile, setIsMobile] = useState(false);
  const [menuMobile, setMenuMobile] = useState(false);

  useEffect(() => {
    try { const pedida = new URLSearchParams(window.location.search).get("aba"); const salva = pedida && SECTIONS[pedida] ? pedida : localStorage.getItem("wolf_revisional_aba"); if (salva && SECTIONS[salva]) setAba(salva); } catch {}
    const ver = () => setIsMobile(window.innerWidth < 900);
    ver(); window.addEventListener("resize", ver);
    return () => window.removeEventListener("resize", ver);
  }, []);

  const ir: Navegar = (nova, novoAlvo) => {
    setAba(nova);
    setAlvo({ ...(novoAlvo || {}), t: Date.now() });
    setMenuMobile(false);
    try { localStorage.setItem("wolf_revisional_aba", nova); } catch {}
    window.scrollTo({ top: 0 });
  };

  const gruposVisiveis = GRUPOS
    .map((g) => ({ ...g, itens: g.itens.filter((i) => (!i.soGestor || podeConfig) && (!i.soChefe || chefe) && (!i.soPreVenda || temPericia(dados.wsId || ""))) }))
    .filter((g) => g.itens.length > 0);

  if (loading) return <div style={{ padding: 48, textAlign: "center", color: "#94A3B8" }}>Carregando…</div>;

  if (!temAcesso) {
    return (
      <div style={{ minHeight: "50vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div style={{ background: "#fff", borderRadius: 20, boxShadow: SOMBRA, padding: 40, textAlign: "center", maxWidth: 420 }}>
          <span style={{ width: 56, height: 56, borderRadius: 16, background: "#FEF2F2", color: "#B91C1C", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 14px" }}><Icone nome="cadeado" tamanho={24} /></span>
          <h2 style={{ margin: "0 0 6px", color: "#0F172A", fontSize: 19, fontWeight: 800 }}>Revisional</h2>
          <p style={{ margin: 0, fontSize: 14, color: "#64748B" }}>Você não tem acesso a este módulo. Fale com o administrador.</p>
        </div>
      </div>
    );
  }

  const abaValida = SECTIONS[aba] && (aba !== "config" || podeConfig) && (aba !== "equipe" || chefe) && (aba !== "prevenda" || temPericia(dados.wsId || "")) ? aba : "painel";
  const Comp = SECTIONS[abaValida];

  const botao = (i: Item) => {
    const sel = abaValida === i.key;
    return (
      <button key={i.key} onClick={() => ir(i.key)} className={`a2-menu-config${sel ? " ativo" : ""}`}
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 10,
          padding: "9px 12px", border: 0, borderRadius: 11, cursor: "pointer", textAlign: "left", whiteSpace: "nowrap",
          background: sel ? "var(--w-50)" : "transparent", color: sel ? "var(--w-800)" : "#475569",
          fontSize: 13.5, fontWeight: sel ? 800 : 600, transition: "background .15s",
        }}>
        <Icone nome={i.icone as any} tamanho={16} cor={sel ? "var(--w-600)" : "#94A3B8"} />
        {i.label}
      </button>
    );
  };

  const grupos = gruposVisiveis.map((g) => (
    <div key={g.nome} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <span style={{ color: "#94A3B8", fontSize: 12, fontWeight: 700, padding: "12px 12px 4px" }}>{g.nome}</span>
      {g.itens.map(botao)}
    </div>
  ));

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 22, alignItems: "flex-start", padding: isMobile ? "4px 0 20px" : "8px 4px 28px", maxWidth: 1440, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
      {isMobile ? (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8 }}>
          <button onClick={() => setMenuMobile((v) => !v)}
            style={{ display: "flex", alignItems: "center", gap: 10, background: "#fff", border: 0, borderRadius: 16, boxShadow: SOMBRA, padding: "12px 16px", fontSize: 14, fontWeight: 800, color: "#0F172A", cursor: "pointer" }}>
            <Icone nome="balanca" tamanho={18} cor="var(--w-600)" />
            Revisional · {LABELS[abaValida] || ""}
            <span style={{ marginLeft: "auto", display: "inline-flex", transform: menuMobile ? "rotate(180deg)" : "none", transition: "transform .15s" }}><Icone nome="baixo" tamanho={16} /></span>
          </button>
          {menuMobile && (
            <nav aria-label="Seções do revisional" style={{ background: "#fff", borderRadius: 16, boxShadow: SOMBRA, padding: 10, display: "flex", flexDirection: "column", gap: 2 }}>{grupos}</nav>
          )}
        </div>
      ) : (
        <nav aria-label="Seções do revisional" style={{ flex: "0 0 250px", background: "#fff", borderRadius: 20, boxShadow: SOMBRA, padding: 12, display: "flex", flexDirection: "column", gap: 2, position: "sticky", top: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 12px 4px" }}>
            <span style={{ width: 32, height: 32, borderRadius: 10, background: "var(--w-50)", color: "var(--w-600)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icone nome="balanca" tamanho={17} /></span>
            <span style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontWeight: 800, color: "#0F172A", fontSize: 16 }}>CRM</span>
              <span style={{ color: "#94A3B8", fontSize: 12, fontWeight: 600 }}>Revisão de contratos</span>
            </span>
          </div>
          {grupos}
        </nav>
      )}

      <main style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
        <BuscaGeral ws={dados.wsId || ""} ir={ir} />
        <Comp dados={dados} ir={ir} alvo={alvo} gestor={gestor} />
      </main>
    </div>
  );
}
