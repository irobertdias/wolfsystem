"use client";
import { useState, useEffect, useMemo } from "react";
import { supabase } from "../../lib/supabase";
import { useWorkspace } from "../../hooks/useWorkspace";
import { usePermissao } from "../../hooks/usePermissao";
import { veTodosAtendimentos, ehDoUsuario } from "../../lib/escopo-usuario";

import { IconeEmoji } from "../../components/a2/Icone";
type Atendimento = {
  id: number;
  status: string;
  created_at: string;
  updated_at?: string;
  fila?: string;
  canal_id?: number;
  atendente?: string;
};
type Canal = { id: number; nome: string; tipo: string };
type Fila = { id: number; nome: string; equipe_id?: string | null };
// 👥 Equipe (time/empresa) — usada pra filtrar o dashboard pela fila de cada equipe
type Equipe = { id: string; nome: string };
type UsuarioWs = { email: string; nome: string };
// 🏷️ Etiquetas do workspace — filtro e gráfico "Por Etiqueta"
type EtiquetaWs = { id: number; nome: string; cor?: string | null };

type Periodo = "hoje" | "semana" | "mes" | "ano" | "todos" | "personalizado";

export function DashboardSection() {
  const { workspace, wsId } = useWorkspace();

  const [atendimentosTodos, setAtendimentos] = useState<Atendimento[]>([]);
  const [canais, setCanais] = useState<Canal[]>([]);
  const [filas, setFilas] = useState<Fila[]>([]);
  // 👥 Equipes ativas do workspace
  const [equipes, setEquipes] = useState<Equipe[]>([]);
  const [usuariosWs, setUsuariosWs] = useState<UsuarioWs[]>([]);
  const [etiquetas, setEtiquetas] = useState<EtiquetaWs[]>([]);
  // atendimento_id → ids das etiquetas dele
  const [etqPorAtendimento, setEtqPorAtendimento] = useState<Record<number, number[]>>({});
  // 🔒 Atendente vê só os números dele; supervisor/admin vê tudo.
  const { isDono, isSuperAdmin, perfil, permissoes, userEmail } = usePermissao();
  const meuNome = usuariosWs.find((u) => (u.email || "").toLowerCase() === (userEmail || "").toLowerCase())?.nome || "";
  const atendimentos = useMemo(
    () => (veTodosAtendimentos({ isDono, isSuperAdmin, perfil, permissoes }) ? atendimentosTodos : atendimentosTodos.filter((a) => ehDoUsuario(a.atendente, userEmail, meuNome))),
    [atendimentosTodos, isDono, isSuperAdmin, perfil, permissoes, userEmail, meuNome],
  );
  const [carregando, setCarregando] = useState(true);

  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [canalFiltro, setCanalFiltro] = useState<string>("todos");
  // 👥 filtro de equipe (afunila também as filas disponíveis)
  const [equipeFiltro, setEquipeFiltro] = useState<string>("todas");
  const [filaFiltro, setFilaFiltro] = useState<string>("todas");
  const [atendenteFiltro, setAtendenteFiltro] = useState<string>("todos");
  // 🏷️ "todas" | "sem" (sem etiqueta) | id da etiqueta
  const [etiquetaFiltro, setEtiquetaFiltro] = useState<string>("todas");

  const hojeStr = new Date().toISOString().slice(0, 10);
  const trintaDiasAtrasStr = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [dataCustomInicio, setDataCustomInicio] = useState<string>(trintaDiasAtrasStr);
  const [dataCustomFim, setDataCustomFim] = useState<string>(hojeStr);

  const [atualizando, setAtualizando] = useState(false);

  const fetchTudo = async (silencioso = false) => {
    if (!wsId) return;
    if (!silencioso) setCarregando(true);
    try {
      const fetchAtendimentosPaginado = async (): Promise<Atendimento[]> => {
        const PAGE_SIZE = 1000;
        const TOTAL_LIMITE = 5000;
        let lista: Atendimento[] = [];
        let offset = 0;
        while (offset < TOTAL_LIMITE) {
          const { data: pagina, error } = await supabase
            .from("atendimentos")
            .select("id, status, created_at, updated_at, fila, canal_id, atendente")
            .eq("workspace_id", wsId)
            .order("created_at", { ascending: false })
            .range(offset, offset + PAGE_SIZE - 1);
          if (error) {
            console.error("Erro fetchAtendimentos paginado (Dashboard):", error);
            break;
          }
          if (!pagina || pagina.length === 0) break;
          lista = lista.concat(pagina as Atendimento[]);
          if (pagina.length < PAGE_SIZE) break;
          offset += PAGE_SIZE;
        }
        return lista;
      };

      // 🏷️ etiquetas de cada atendimento, em lotes (paginando dentro do lote pelo limite de 1000 linhas)
      const fetchEtiquetasDos = async (ids: number[]): Promise<Record<number, number[]>> => {
        const mapa: Record<number, number[]> = {};
        const LOTE = 300;
        const lotes: number[][] = [];
        for (let i = 0; i < ids.length; i += LOTE) lotes.push(ids.slice(i, i + LOTE));
        await Promise.all(lotes.map(async (lote) => {
          let off = 0;
          while (true) {
            const { data, error } = await supabase
              .from("atendimento_etiquetas")
              .select("atendimento_id, etiqueta_id")
              .in("atendimento_id", lote)
              .range(off, off + 999);
            if (error || !data || data.length === 0) break;
            data.forEach((r: { atendimento_id: number; etiqueta_id: number }) => {
              (mapa[r.atendimento_id] ||= []).push(r.etiqueta_id);
            });
            if (data.length < 1000) break;
            off += 1000;
          }
        }));
        return mapa;
      };

      const [listaAtendimentos, resCx, resFi, resEq, resUs, resEtq] = await Promise.all([
        fetchAtendimentosPaginado(),
        supabase.from("conexoes").select("id, nome, tipo").eq("workspace_id", wsId),
        // 👥 traz equipe_id pra mapear fila → equipe (filtro de equipe)
        supabase.from("filas").select("id, nome, equipe_id").eq("workspace_id", wsId).order("nome", { ascending: true }),
        supabase.from("equipes").select("id, nome").eq("workspace_id", wsId).eq("ativo", true).order("nome", { ascending: true }),
        supabase.from("usuarios_workspace").select("email, nome").eq("workspace_id", wsId),
        supabase.from("etiquetas").select("id, nome, cor").eq("workspace_id", wsId).order("nome", { ascending: true }),
      ]);
      setEtqPorAtendimento(await fetchEtiquetasDos(listaAtendimentos.map((a) => a.id)));
      setEtiquetas((resEtq.data as EtiquetaWs[]) || []);
      setAtendimentos(listaAtendimentos);
      setCanais((resCx.data as Canal[]) || []);
      setFilas((resFi.data as Fila[]) || []);
      setEquipes((resEq.data as Equipe[]) || []);
      const subs: UsuarioWs[] = (resUs.data as UsuarioWs[]) || [];
      if (workspace?.owner_email) {
        subs.push({ email: workspace.owner_email, nome: workspace.nome || "Dono" });
      }
      setUsuariosWs(subs);
    } finally {
      if (!silencioso) setCarregando(false);
    }
  };

  const atualizarManual = async () => {
    if (atualizando) return;
    setAtualizando(true);
    const t0 = Date.now();
    try {
      await fetchTudo(true);
    } catch (e) {
      console.error("Erro ao atualizar dashboard:", e);
    }
    const passou = Date.now() - t0;
    if (passou < 600) await new Promise(r => setTimeout(r, 600 - passou));
    setAtualizando(false);
  };

  useEffect(() => {
    if (!wsId) return;
    fetchTudo();
    const ch = supabase
      .channel(`dash_${wsId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "atendimentos", filter: `workspace_id=eq.${wsId}` }, () => fetchTudo())
      .on("postgres_changes", { event: "*", schema: "public", table: "conexoes", filter: `workspace_id=eq.${wsId}` }, () => fetchTudo())
      .on("postgres_changes", { event: "*", schema: "public", table: "filas", filter: `workspace_id=eq.${wsId}` }, () => fetchTudo())
      .on("postgres_changes", { event: "*", schema: "public", table: "equipes", filter: `workspace_id=eq.${wsId}` }, () => fetchTudo())
      .on("postgres_changes", { event: "*", schema: "public", table: "usuarios_workspace", filter: `workspace_id=eq.${wsId}` }, () => fetchTudo())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [wsId, workspace?.owner_email, workspace?.nome]);

  const dataInicio = useMemo(() => {
    const agora = new Date();
    if (periodo === "hoje") { const d = new Date(agora); d.setHours(0, 0, 0, 0); return d; }
    if (periodo === "semana") { const d = new Date(agora); d.setDate(d.getDate() - 7); return d; }
    if (periodo === "mes") { const d = new Date(agora); d.setDate(d.getDate() - 30); return d; }
    if (periodo === "ano") { const d = new Date(agora); d.setDate(d.getDate() - 365); return d; }
    if (periodo === "personalizado") { const d = new Date(dataCustomInicio + "T00:00:00"); return isNaN(d.getTime()) ? null : d; }
    return null;
  }, [periodo, dataCustomInicio]);

  const dataFim = useMemo(() => {
    if (periodo !== "personalizado") return null;
    const d = new Date(dataCustomFim + "T23:59:59.999");
    return isNaN(d.getTime()) ? null : d;
  }, [periodo, dataCustomFim]);

  // 👥 Mapa fila(nome) → equipe_id. Atendimento herda a equipe da sua fila.
  const filaParaEquipe = useMemo(() => {
    const map: Record<string, string> = {};
    filas.forEach(f => { if (f.nome) map[f.nome] = f.equipe_id || ""; });
    return map;
  }, [filas]);

  // 👥 Filas mostradas no dropdown: filtradas pela equipe escolhida (todas = sem filtro)
  const filasFiltradas = useMemo(() => {
    return filas.filter(f => equipeFiltro === "todas" || (f.equipe_id || "") === equipeFiltro);
  }, [filas, equipeFiltro]);

  // 🏷️ Etiquetas numeradas ("VENDA REALIZADA 055IAVEND", "… 056IAVEND") viram um grupo só
  // ("VENDA REALIZADA"). Agrupa quando 2+ etiquetas têm o mesmo nome tirando o código final com número.
  const grupoEtiqueta = useMemo(() => {
    const base = (nome: string) => nome.trim().replace(/[\s\-_#:]+[A-Za-z]*\d[\w\-]*$/, "").trim();
    const contagem: Record<string, number> = {};
    etiquetas.forEach(e => { const b = base(e.nome || ""); if (b && b !== (e.nome || "").trim()) contagem[b] = (contagem[b] || 0) + 1; });
    const map: Record<string, string> = {}; // etiqueta id → chave do grupo "g:BASE"
    etiquetas.forEach(e => { const b = base(e.nome || ""); if (b && (contagem[b] || 0) >= 2) map[String(e.id)] = `g:${b}`; });
    return map;
  }, [etiquetas]);

  const atendimentosFiltrados = useMemo(() => {
    return atendimentos.filter(a => {
      const dt = new Date(a.created_at);
      if (dataInicio && dt < dataInicio) return false;
      if (dataFim && dt > dataFim) return false;
      if (canalFiltro !== "todos" && String(a.canal_id || "") !== canalFiltro) return false;
      // 👥 filtro de equipe — via fila do atendimento (a fila carrega o equipe_id)
      if (equipeFiltro !== "todas" && (filaParaEquipe[a.fila || ""] || "") !== equipeFiltro) return false;
      if (filaFiltro !== "todas" && (a.fila || "") !== filaFiltro) return false;
      if (atendenteFiltro !== "todos" && (a.atendente || "") !== atendenteFiltro) return false;
      if (etiquetaFiltro !== "todas") {
        const ids = etqPorAtendimento[a.id] || [];
        if (etiquetaFiltro === "sem" ? ids.length > 0 : etiquetaFiltro.startsWith("g:") ? !ids.some(id => grupoEtiqueta[String(id)] === etiquetaFiltro) : !ids.includes(Number(etiquetaFiltro))) return false;
      }
      return true;
    });
  }, [atendimentos, dataInicio, dataFim, canalFiltro, equipeFiltro, filaParaEquipe, filaFiltro, atendenteFiltro, etiquetaFiltro, etqPorAtendimento, grupoEtiqueta]);

  // 🏷️ Contagem por etiqueta (um lead com 2 etiquetas conta nas 2; no grupo conta 1 vez)
  const porEtiqueta = useMemo(() => {
    const map: Record<string, number> = {};
    atendimentosFiltrados.forEach(a => {
      const ids = etqPorAtendimento[a.id] || [];
      if (ids.length === 0) map["sem"] = (map["sem"] || 0) + 1;
      new Set(ids.map(id => grupoEtiqueta[String(id)] || String(id))).forEach(k => { map[k] = (map[k] || 0) + 1; });
    });
    return Object.entries(map)
      .map(([id, count]) => {
        if (id.startsWith("g:")) {
          const membros = etiquetas.filter(x => grupoEtiqueta[String(x.id)] === id);
          return { id, count, nome: `${id.slice(2)} (${membros.length})`, cor: membros[0]?.cor || "#14B8A6" };
        }
        const e = etiquetas.find(x => String(x.id) === id);
        return { id, count, nome: id === "sem" ? "— Sem etiqueta —" : e?.nome || `Etiqueta ${id}`, cor: id === "sem" ? "#94A3B8" : e?.cor || "#14B8A6" };
      })
      .sort((a, b) => (a.id === "sem" ? 1 : b.id === "sem" ? -1 : b.count - a.count));
  }, [atendimentosFiltrados, etqPorAtendimento, etiquetas, grupoEtiqueta]);

  // 💰 Custo por lead: gasto no Meta digitado pelo usuário (salvo no navegador por workspace + período)
  const chaveGasto = `wolf_dash_gasto_${wsId}_${periodo}${periodo === "personalizado" ? `_${dataCustomInicio}_${dataCustomFim}` : ""}`;
  const chaveEtqQualif = `wolf_dash_etq_qualif_${wsId}`;
  const [gastoTxt, setGastoTxt] = useState("");
  const [etqQualifSel, setEtqQualifSel] = useState<string>("");
  useEffect(() => {
    if (typeof window === "undefined" || !wsId) return;
    setGastoTxt(localStorage.getItem(chaveGasto) || "");
  }, [chaveGasto, wsId]);
  useEffect(() => {
    if (typeof window === "undefined" || !wsId) return;
    setEtqQualifSel(localStorage.getItem(chaveEtqQualif) || "");
  }, [chaveEtqQualif, wsId]);
  const salvarGasto = (v: string) => {
    setGastoTxt(v);
    try { if (v.trim()) localStorage.setItem(chaveGasto, v); else localStorage.removeItem(chaveGasto); } catch { /* ignore */ }
  };
  const salvarEtqQualif = (v: string) => {
    setEtqQualifSel(v);
    try { localStorage.setItem(chaveEtqQualif, v); } catch { /* ignore */ }
  };
  // Etiqueta que conta como qualificado: a escolhida, ou a que se chama "Qualificado"
  const etqQualifId = useMemo(() => {
    if (etqQualifSel && etiquetas.some(e => String(e.id) === etqQualifSel)) return etqQualifSel;
    const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    const exata = etiquetas.find(e => norm(e.nome).replace(/[^a-z ]/g, "").trim() === "qualificado");
    if (exata) return String(exata.id);
    const parecida = etiquetas.find(e => { const n = norm(e.nome); return n.includes("qualificad") && !n.includes("desqualif") && !n.includes("semi") && !n.includes("nao "); });
    return parecida ? String(parecida.id) : "";
  }, [etqQualifSel, etiquetas]);
  const gastoNum = useMemo(() => {
    const limpo = gastoTxt.replace(/[^\d,.]/g, "");
    // aceita 1.234,56 e 1234.56
    const n = limpo.includes(",") ? Number(limpo.replace(/\./g, "").replace(",", ".")) : Number(limpo);
    return isFinite(n) && n > 0 ? n : 0;
  }, [gastoTxt]);
  const totalLeads = atendimentosFiltrados.length;
  const totalQualif = useMemo(() => {
    if (!etqQualifId) return 0;
    const id = Number(etqQualifId);
    return atendimentosFiltrados.filter(a => (etqPorAtendimento[a.id] || []).includes(id)).length;
  }, [atendimentosFiltrados, etqPorAtendimento, etqQualifId]);
  const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  type AbaCalc = "automatico" | "aguardando" | "abertos" | "finalizados";
  const classificarAtendimento = (a: Atendimento): AbaCalc => {
    if (a.status === "resolvido") return "finalizados";
    if (a.atendente === "BOT") return "automatico";
    const atendenteEhReal = !!a.atendente && !["BOT", "Humano"].includes(a.atendente);
    if (atendenteEhReal) return "abertos";
    if (a.status === "pendente") return "aguardando";
    return "abertos";
  };

  const cards = [
    { label: "Aguardando", value: atendimentosFiltrados.filter(a => classificarAtendimento(a) === "aguardando").length, color: "#C2410C", icon: "⏳", bgLight: "#FFF7ED" },
    { label: "Em Atendimento", value: atendimentosFiltrados.filter(a => classificarAtendimento(a) === "abertos").length, color: "var(--w-600)", icon: "👤", bgLight: "#ECFDF5" },
    { label: "Resolvidos", value: atendimentosFiltrados.filter(a => classificarAtendimento(a) === "finalizados").length, color: "var(--w-600)", icon: "✅", bgLight: "#ECFDF5" },
    { label: "Total", value: atendimentosFiltrados.length, color: "var(--w-600)", icon: "📊", bgLight: "#ECFDF5" },
  ];

  const porCanal = useMemo(() => {
    const map: Record<string, number> = {};
    atendimentosFiltrados.forEach(a => { const id = String(a.canal_id || "sem-canal"); map[id] = (map[id] || 0) + 1; });
    return Object.entries(map)
      .map(([id, count]) => {
        const canal = canais.find(c => String(c.id) === id);
        return { id, nome: canal ? canal.nome : id === "sem-canal" ? "— Sem canal —" : `Canal ${id}`, tipo: canal?.tipo || "", count, cor: canal?.tipo === "waba" ? "#14B8A6" : "#059669" };
      })
      .sort((a, b) => b.count - a.count);
  }, [atendimentosFiltrados, canais]);

  const porFila = useMemo(() => {
    const map: Record<string, number> = {};
    atendimentosFiltrados.forEach(a => { const fila = a.fila || "— Sem fila —"; map[fila] = (map[fila] || 0) + 1; });
    return Object.entries(map).map(([nome, count]) => ({ nome, count })).sort((a, b) => b.count - a.count);
  }, [atendimentosFiltrados]);

  const porTipoCanal = useMemo(() => {
    const map: Record<string, number> = { webjs: 0, waba: 0, outros: 0 };
    atendimentosFiltrados.forEach(a => {
      const canal = canais.find(c => String(c.id) === String(a.canal_id));
      const tipo = canal?.tipo || "outros";
      if (tipo === "webjs") map.webjs++; else if (tipo === "waba") map.waba++; else map.outros++;
    });
    return map;
  }, [atendimentosFiltrados, canais]);

  const statusAtendentes = useMemo(() => {
    const agoraTs = Date.now();
    const QUATRO_HORAS = 4 * 60 * 60 * 1000;
    const atendimentosRecentes = atendimentos.filter(a => {
      const ts = new Date(a.updated_at || a.created_at).getTime();
      return (agoraTs - ts) <= QUATRO_HORAS && a.atendente && !["BOT", "Humano"].includes(a.atendente);
    });
    const ativosEmail = new Set(atendimentosRecentes.map(a => a.atendente));
    return usuariosWs.map(u => ({
      email: u.email,
      nome: u.nome || u.email.split("@")[0],
      online: ativosEmail.has(u.email),
      atendendoAgora: atendimentosFiltrados.filter(a => a.atendente === u.email && a.status !== "resolvido").length,
    })).sort((a, b) => { if (a.online !== b.online) return a.online ? -1 : 1; return a.nome.localeCompare(b.nome); });
  }, [atendimentos, atendimentosFiltrados, usuariosWs]);

  const evolucaoPorHora = useMemo(() => {
    const buckets: { hora: string; count: number }[] = [];
    for (let h = 0; h < 24; h++) { buckets.push({ hora: `${String(h).padStart(2, "0")}:00`, count: 0 }); }
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    atendimentosFiltrados.forEach(a => { const dt = new Date(a.created_at); if (dt < hoje) return; buckets[dt.getHours()].count++; });
    return buckets;
  }, [atendimentosFiltrados]);

  const serieGrafico = useMemo(() => {
    if (atendimentosFiltrados.length === 0) return { buckets: [], granularidade: "dia" as "hora" | "dia" | "mes" };
    let granularidade: "hora" | "dia" | "mes" = "dia";
    if (periodo === "hoje") granularidade = "hora";
    else if (periodo === "ano" || periodo === "todos") granularidade = "mes";
    else if (periodo === "personalizado") {
      const inicio = dataInicio?.getTime() || 0;
      const fim = dataFim?.getTime() || Date.now();
      const dias = (fim - inicio) / (1000 * 60 * 60 * 24);
      if (dias <= 2) granularidade = "hora"; else if (dias > 90) granularidade = "mes"; else granularidade = "dia";
    }
    const map: Record<string, { aguardando: number; em_atendimento: number; resolvidos: number; total: number; ts: number }> = {};
    atendimentosFiltrados.forEach(a => {
      const dt = new Date(a.created_at);
      let chave: string; let ts: number;
      if (granularidade === "hora") { chave = `${String(dt.getHours()).padStart(2, "0")}h`; ts = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), dt.getHours()).getTime(); }
      else if (granularidade === "dia") { chave = `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}`; ts = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime(); }
      else { const mesNome = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"][dt.getMonth()]; chave = `${mesNome}/${String(dt.getFullYear()).slice(2)}`; ts = new Date(dt.getFullYear(), dt.getMonth(), 1).getTime(); }
      if (!map[chave]) map[chave] = { aguardando: 0, em_atendimento: 0, resolvidos: 0, total: 0, ts };
      map[chave].total++;
      const cat = classificarAtendimento(a);
      if (cat === "finalizados") map[chave].resolvidos++;
      else if (cat === "abertos") map[chave].em_atendimento++;
      else map[chave].aguardando++;
    });
    const buckets = Object.entries(map).map(([rotulo, v]) => ({ rotulo, ...v })).sort((a, b) => a.ts - b.ts);
    return { buckets, granularidade };
  }, [atendimentosFiltrados, periodo, dataInicio, dataFim]);

  const porAtendente = useMemo(() => {
    type Bucket = { chave: string; emAtendimento: number; resolvidos: number; total: number };
    const map: Record<string, Bucket> = {};
    atendimentosFiltrados.forEach(a => {
      const chave = a.atendente || "sem-atendente";
      if (!map[chave]) map[chave] = { chave, emAtendimento: 0, resolvidos: 0, total: 0 };
      map[chave].total++;
      if (a.status === "resolvido") map[chave].resolvidos++; else map[chave].emAtendimento++;
    });
    const nomeDe = (chave: string): string => {
      if (chave === "sem-atendente") return "— Sem atendente —";
      if (chave === "BOT") return "BOT (automático)";
      if (chave === "Humano") return "Humano (legado)";
      const u = usuariosWs.find(us => us.email?.toLowerCase() === chave.toLowerCase());
      if (u?.nome) return u.nome;
      return chave.includes("@") ? chave.split("@")[0] : chave;
    };
    const corDe = (chave: string): string => {
      if (chave === "BOT") return "#0F766E";
      if (chave === "sem-atendente") return "#64748B";
      if (chave === "Humano") return "#64748b";
      return "#14B8A6";
    };
    return Object.values(map)
      .map(b => ({ ...b, nome: nomeDe(b.chave), cor: corDe(b.chave), inicial: (nomeDe(b.chave).replace(/[^a-zA-Z0-9À-ÿ]/g, "").charAt(0) || "?").toUpperCase() }))
      .sort((a, b) => b.total - a.total);
  }, [atendimentosFiltrados, usuariosWs]);

  const temFiltroAtivo = periodo !== "todos" || canalFiltro !== "todos" || equipeFiltro !== "todas" || filaFiltro !== "todas" || atendenteFiltro !== "todos" || etiquetaFiltro !== "todas";

  const labelPeriodo = (() => {
    const map: Record<Periodo, string> = {
      hoje: "hoje", semana: "últimos 7 dias", mes: "últimos 30 dias", ano: "últimos 365 dias", todos: "período total",
      personalizado: `${dataCustomInicio.split("-").reverse().join("/")} → ${dataCustomFim.split("-").reverse().join("/")}`,
    };
    return map[periodo];
  })();

  // ═══════════════════════════════════════════════════════════════
  // 🎨 ESTILOS LIGHT TECH — consistentes com ChatSection e editor de fluxos
  // ═══════════════════════════════════════════════════════════════
  const cardStyle = { background: "#ffffff", borderRadius: 20, boxShadow: "0 1px 2px rgba(16,24,40,.04), 0 14px 32px -18px rgba(16,24,40,.2)" };

  const selectStyle = {
    width: "100%",
    background: "#ffffff",
    color: "#0F172A",
    border: "1px solid #E6ECEA",
    borderRadius: 10,
    padding: "10px 14px",
    fontSize: 13,
    cursor: "pointer" as const,
    outline: "none",
    transition: "border-color 0.15s, box-shadow 0.15s",
  };

  return (
    <div style={{ padding: 32, height: "100vh", overflowY: "auto", boxSizing: "border-box", background: "#F3F6F5" }}>
      <style>{`
        @keyframes spin-icon {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      <div style={{ display: "flex", flexDirection: "column", gap: 24, maxWidth: 1400, margin: "0 auto" }}>

        {/* ═══ HEADER ═══ */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{ width: 48, height: 48, borderRadius: 12, background: "var(--w-50)", color: "var(--w-600)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><IconeEmoji e={"📊"} tamanho={22} /></div>
            <div>
              <h1 style={{ color: "#0F172A", fontSize: 30, fontWeight: 800, margin: 0, letterSpacing: "-.02em" }}>Dashboard</h1>
              <p style={{ color: "#64748B", fontSize: 14, margin: "6px 0 0" }}>
                {carregando ? "Carregando dados..." : `Mostrando: ${labelPeriodo}`}
              </p>
            </div>
          </div>
          <button
            onClick={atualizarManual}
            disabled={atualizando || carregando}
            title="Atualizar dados"
            style={{
              background: atualizando ? "#10b98115" : "#ffffff",
              border: atualizando ? "1px solid #10b98140" : "1px solid #E6ECEA",
              color: atualizando ? "var(--w-500)" : "#475569",
              borderRadius: 12,
              padding: "10px 18px",
              fontSize: 13,
              fontWeight: 600,
              cursor: atualizando ? "wait" : "pointer",
              display: "flex", alignItems: "center", gap: 8,
              boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
              transition: "all 0.15s",
            }}
          >
            <span style={{ display: "inline-block", animation: atualizando ? "spin-icon 0.6s linear infinite" : "none", fontSize: 15 }}>🔄</span>
            {atualizando ? "Atualizando..." : "Atualizar"}
          </button>
        </div>

        {/* ═══ BARRA DE FILTROS ═══ */}
        <div style={{ ...cardStyle, padding: 22 }}>
          {/* Período */}
          <div style={{ marginBottom: 16 }}>
            <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 10px", letterSpacing: 0.5 }}>
              Período
            </p>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {([
                { p: "hoje" as Periodo, label: "Hoje", icon: "📅", cor: "#14B8A6" },
                { p: "semana" as Periodo, label: "7 dias", icon: "🗓️", cor: "#0F766E" },
                { p: "mes" as Periodo, label: "30 dias", icon: "📆", cor: "#059669" },
                { p: "ano" as Periodo, label: "365 dias", icon: "🗃️", cor: "#BE185D" },
                { p: "todos" as Periodo, label: "Todos", icon: "∞", cor: "#14b8a6" },
                { p: "personalizado" as Periodo, label: "Personalizado", icon: "🎯", cor: "#C2410C" },
              ]).map(item => {
                const ativo = periodo === item.p;
                return (
                  <button key={item.p} onClick={() => setPeriodo(item.p)}
                    style={{
                      background: ativo ? `${item.cor}15` : "#F7FAF9",
                      color: ativo ? item.cor : "#64748B",
                      border: `1px solid ${ativo ? `${item.cor}50` : "#E6ECEA"}`,
                      borderRadius: 10,
                      padding: "8px 16px",
                      fontSize: 12,
                      fontWeight: ativo ? 700 : 600,
                      cursor: "pointer",
                      display: "flex", alignItems: "center", gap: 6,
                      whiteSpace: "nowrap",
                      transition: "all 0.15s",
                      boxShadow: ativo ? `0 2px 8px ${item.cor}25` : "none",
                    }}>
                    <span>{<IconeEmoji e={item.icon} />}</span> {item.label}
                  </button>
                );
              })}
            </div>

            {periodo === "personalizado" && (
              <div style={{ display: "flex", gap: 12, marginTop: 14, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div style={{ flex: "1 1 180px", minWidth: 160 }}>
                  <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 6px" }}>De</p>
                  <input type="date" value={dataCustomInicio} max={dataCustomFim} onChange={e => setDataCustomInicio(e.target.value)}
                    style={{ ...selectStyle, colorScheme: "light" }} />
                </div>
                <div style={{ flex: "1 1 180px", minWidth: 160 }}>
                  <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 6px" }}>Até</p>
                  <input type="date" value={dataCustomFim} min={dataCustomInicio} max={hojeStr} onChange={e => setDataCustomFim(e.target.value)}
                    style={{ ...selectStyle, colorScheme: "light" }} />
                </div>
                <p style={{ color: "#94A3B8", fontSize: 11, margin: 0, paddingBottom: 12 }}>
                  Escolha o intervalo que quer analisar
                </p>
              </div>
            )}
          </div>

          {/* Canal, Equipe, Fila, Atendente */}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 200px", minWidth: 180 }}>
              <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 6px" }}>Canal / Conexão</p>
              <select value={canalFiltro} onChange={e => setCanalFiltro(e.target.value)} style={selectStyle}>
                <option value="todos">Todos os canais</option>
                {canais.map(c => <option key={c.id} value={String(c.id)}>{c.tipo === "waba" ? "🔗" : "📱"} {c.nome}</option>)}
              </select>
            </div>
            {/* 👥 Equipe — afunila as filas abaixo */}
            {equipes.length > 0 && (
              <div style={{ flex: "1 1 200px", minWidth: 180 }}>
                <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 6px" }}>Equipe</p>
                <select
                  value={equipeFiltro}
                  onChange={e => {
                    const novaEquipe = e.target.value;
                    setEquipeFiltro(novaEquipe);
                    // se a fila selecionada não pertence à nova equipe, volta pra "todas"
                    if (novaEquipe !== "todas" && filaFiltro !== "todas" && (filaParaEquipe[filaFiltro] || "") !== novaEquipe) {
                      setFilaFiltro("todas");
                    }
                  }}
                  style={selectStyle}>
                  <option value="todas">Todas as equipes</option>
                  {equipes.map(eq => <option key={eq.id} value={eq.id}>{eq.nome}</option>)}
                </select>
              </div>
            )}
            <div style={{ flex: "1 1 200px", minWidth: 180 }}>
              <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 6px" }}>Fila</p>
              <select value={filaFiltro} onChange={e => setFilaFiltro(e.target.value)} style={selectStyle}>
                <option value="todas">Todas as filas</option>
                {filasFiltradas.map(f => <option key={f.id} value={f.nome}>{f.nome}</option>)}
              </select>
            </div>
            <div style={{ flex: "1 1 200px", minWidth: 180 }}>
              <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 6px" }}>Atendente</p>
              <select value={atendenteFiltro} onChange={e => setAtendenteFiltro(e.target.value)} style={selectStyle}>
                <option value="todos">Todos os atendentes</option>
                <option value="BOT">BOT (automático)</option>
                {usuariosWs.map((u, i) => <option key={u.email + i} value={u.email}>{u.nome || u.email.split("@")[0]}</option>)}
              </select>
            </div>
            <div style={{ flex: "1 1 200px", minWidth: 180 }}>
              <p style={{ color: "#64748B", fontSize: 11, fontWeight: 700, margin: "0 0 6px" }}>Etiqueta</p>
              <select value={etiquetaFiltro} onChange={e => setEtiquetaFiltro(e.target.value)} style={selectStyle}>
                <option value="todas">Todas as etiquetas</option>
                <option value="sem">Sem etiqueta</option>
                {etiquetas.map(et => <option key={et.id} value={String(et.id)}>{et.nome}</option>)}
              </select>
            </div>
            {temFiltroAtivo && (
              <button onClick={() => { setPeriodo("todos"); setCanalFiltro("todos"); setEquipeFiltro("todas"); setFilaFiltro("todas"); setAtendenteFiltro("todos"); setEtiquetaFiltro("todas"); }}
                style={{
                  background: "#FEF2F2", color: "#B91C1C", border: "none", borderRadius: 10,
                  padding: "10px 18px", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap",
                  transition: "all 0.15s",
                }}>
                Limpar filtros
              </button>
            )}
          </div>
        </div>

        {/* ═══ CARDS PRINCIPAIS ═══ */}
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          {cards.map((card, idx) => (
            <div key={card.label}
              style={{
                flex: "1 1 200px",
                ...cardStyle,
                padding: 22,
                animation: `fadeInUp 0.3s ease-out ${idx * 0.05}s both`,
              }}
              onMouseEnter={(e) => { e.currentTarget.style.boxShadow = `0 8px 20px ${card.color}20`; e.currentTarget.style.transform = "translateY(-2px)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.boxShadow = "0 1px 3px rgba(0,0,0,0.06), 0 1px 2px rgba(0,0,0,0.04)"; e.currentTarget.style.transform = "translateY(0)"; }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 10,
                  background: `${card.color}15`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 16,
                }}>
                  {<IconeEmoji e={card.icon} />}
                </div>
                <p style={{ color: "#64748B", fontSize: 12, margin: 0, fontWeight: 600 }}>
                  {card.label}
                </p>
              </div>
              <p style={{ color: card.color, fontSize: 34, fontWeight: 800, margin: 0, letterSpacing: -1 }}>{card.value}</p>
            </div>
          ))}
        </div>

        {/* ═══ CUSTO POR LEAD ═══ */}
        <div style={{ ...cardStyle, padding: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
            <p style={{ color: "#0F172A", fontSize: 14, margin: 0, fontWeight: 700 }}>💰 Custo por lead ({labelPeriodo})</p>
            <span style={{ color: "#94A3B8", fontSize: 11 }}>Digite quanto gastou no Meta neste período. Use os filtros (canal, etiqueta…) pra ver só a campanha.</span>
          </div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "stretch" }}>
            <div style={{ flex: "1 1 220px", display: "flex", flexDirection: "column", gap: 10 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: "#64748B" }}>Valor gasto no Meta (R$)</label>
              <input value={gastoTxt} onChange={(e) => salvarGasto(e.target.value)} inputMode="decimal" placeholder="Ex.: 450,00"
                style={{ border: "1px solid #CBD5E1", borderRadius: 10, padding: "10px 12px", fontSize: 15, fontWeight: 700, color: "#0F172A", outline: "none" }} />
              <label style={{ fontSize: 11, fontWeight: 700, color: "#64748B" }}>Etiqueta que conta como qualificado</label>
              <select value={etqQualifId} onChange={(e) => salvarEtqQualif(e.target.value)}
                style={{ border: "1px solid #CBD5E1", borderRadius: 10, padding: "9px 10px", fontSize: 13, color: "#0F172A", background: "#fff" }}>
                <option value="">— Escolha a etiqueta —</option>
                {etiquetas.map(et => <option key={et.id} value={String(et.id)}>{et.nome}</option>)}
              </select>
            </div>
            {[
              { label: "Leads no período", valor: String(totalLeads), sub: "atendimentos com os filtros atuais", cor: "#0F766E" },
              { label: "Custo por lead", valor: gastoNum && totalLeads ? brl(gastoNum / totalLeads) : "—", sub: gastoNum ? `${brl(gastoNum)} ÷ ${totalLeads} leads` : "digite o valor gasto", cor: "#2563EB" },
              { label: "Qualificados", valor: etqQualifId ? String(totalQualif) : "—", sub: etqQualifId ? (totalLeads ? `${Math.round((totalQualif / totalLeads) * 100)}% dos leads` : "0% dos leads") : "escolha a etiqueta", cor: "#059669" },
              { label: "Custo por qualificado", valor: gastoNum && totalQualif ? brl(gastoNum / totalQualif) : "—", sub: gastoNum && etqQualifId ? (totalQualif ? `${brl(gastoNum)} ÷ ${totalQualif} qualificados` : "nenhum qualificado ainda") : "precisa do valor e da etiqueta", cor: "#BE185D" },
            ].map(c => (
              <div key={c.label} style={{ flex: "1 1 170px", border: "1px solid #E6ECEA", borderRadius: 12, padding: 16 }}>
                <p style={{ color: "#64748B", fontSize: 12, margin: 0, fontWeight: 600 }}>{c.label}</p>
                <p style={{ color: c.cor, fontSize: 28, fontWeight: 800, margin: "6px 0 2px", letterSpacing: -0.5 }}>{c.valor}</p>
                <p style={{ color: "#94A3B8", fontSize: 11, margin: 0 }}>{c.sub}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ═══ GRÁFICO DE DESEMPENHO ═══ */}
        <div style={{ ...cardStyle, padding: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
            <p style={{ color: "#0F172A", fontSize: 14, margin: 0, fontWeight: 700 }}>
              Desempenho ({serieGrafico.granularidade === "hora" ? "por hora" : serieGrafico.granularidade === "mes" ? "por mês" : "por dia"})
            </p>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {[
                { cor: "#C2410C", label: "Aguardando" },
                { cor: "#14B8A6", label: "Em atendimento" },
                { cor: "#059669", label: "Resolvidos" },
              ].map(l => (
                <span key={l.label} style={{ display: "flex", alignItems: "center", gap: 6, color: "#475569", fontSize: 12, fontWeight: 500 }}>
                  <span style={{ width: 10, height: 10, background: l.cor, borderRadius: 3 }} /> {l.label}
                </span>
              ))}
            </div>
          </div>

          {serieGrafico.buckets.length === 0 ? (
            <p style={{ color: "#94A3B8", fontSize: 13, margin: "30px 0", textAlign: "center" }}>Nenhum atendimento no período selecionado.</p>
          ) : (() => {
            const buckets = serieGrafico.buckets;
            const maxTotal = Math.max(...buckets.map(b => b.total), 1);
            const w = 1000, h = 280;
            const padL = 40, padR = 12, padT = 16, padB = 36;
            const innerW = w - padL - padR;
            const innerH = h - padT - padB;
            const slotW = innerW / buckets.length;
            const barW = slotW * 0.7;
            const gridLines = [0.25, 0.5, 0.75, 1].map(p => ({ y: padT + innerH - innerH * p, valor: Math.round(maxTotal * p) }));
            const passoRotulo = Math.max(1, Math.ceil(buckets.length / 12));
            return (
              <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", display: "block" }}>
                {gridLines.map((g, i) => (
                  <g key={i}>
                    <line x1={padL} y1={g.y} x2={w - padR} y2={g.y} stroke="#E6ECEA" strokeWidth="1" strokeDasharray="4 4" />
                    <text x={padL - 6} y={g.y + 4} fontSize="10" fill="#94A3B8" textAnchor="end">{g.valor}</text>
                  </g>
                ))}
                {buckets.map((b, i) => {
                  const x = padL + slotW * i + (slotW - barW) / 2;
                  const totalH = (b.total / maxTotal) * innerH;
                  const hAguardando = (b.aguardando / maxTotal) * innerH;
                  const hAtend = (b.em_atendimento / maxTotal) * innerH;
                  const hResolv = (b.resolvidos / maxTotal) * innerH;
                  const yCursor = padT + innerH - totalH;
                  return (
                    <g key={b.rotulo + i}>
                      <title>{b.rotulo}: {b.total} total ({b.aguardando} aguardando, {b.em_atendimento} em atendimento, {b.resolvidos} resolvidos)</title>
                      {hAguardando > 0 && <rect x={x} y={yCursor} width={barW} height={hAguardando} fill="#C2410C" rx="3" />}
                      {hAtend > 0 && <rect x={x} y={yCursor + hAguardando} width={barW} height={hAtend} fill="#14B8A6" rx={hResolv > 0 ? 0 : 3} />}
                      {hResolv > 0 && <rect x={x} y={yCursor + hAguardando + hAtend} width={barW} height={hResolv} fill="var(--w-600)" rx="3" />}
                      {i % passoRotulo === 0 && <text x={x + barW / 2} y={h - padB + 16} fontSize="10" fill="#94A3B8" textAnchor="middle">{b.rotulo}</text>}
                      {totalH > 18 && <text x={x + barW / 2} y={yCursor - 4} fontSize="9" fill="#475569" textAnchor="middle" fontWeight="bold">{b.total}</text>}
                    </g>
                  );
                })}
                <line x1={padL} y1={padT + innerH} x2={w - padR} y2={padT + innerH} stroke="#CBD5E1" strokeWidth="1" />
              </svg>
            );
          })()}
          <p style={{ color: "#94A3B8", fontSize: 11, margin: "8px 0 0", textAlign: "center" }}>
            Passe o mouse sobre as barras pra ver detalhes
          </p>
        </div>

        {/* ═══ POR ETIQUETA ═══ */}
        <div style={{ ...cardStyle, padding: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
            <p style={{ color: "#0F172A", fontSize: 14, margin: 0, fontWeight: 700 }}>Por Etiqueta</p>
            <span style={{ color: "#94A3B8", fontSize: 11 }}>Clique numa etiqueta pra filtrar o dashboard</span>
          </div>
          {porEtiqueta.length === 0 ? (
            <p style={{ color: "#94A3B8", fontSize: 12, margin: 0 }}>Nenhum atendimento no período.</p>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", columnGap: 28 }}>
              {porEtiqueta.map((et) => {
                const max = Math.max(...porEtiqueta.map(x => x.count), 1);
                const pct = (et.count / max) * 100;
                const pctTotal = atendimentosFiltrados.length ? Math.round((et.count / atendimentosFiltrados.length) * 100) : 0;
                const ativo = etiquetaFiltro === et.id;
                return (
                  <div key={et.id} onClick={() => setEtiquetaFiltro(ativo ? "todas" : et.id)}
                    title={ativo ? "Tirar filtro" : `Filtrar por ${et.nome}`}
                    style={{ marginBottom: 14, cursor: "pointer", padding: "6px 8px", borderRadius: 10, background: ativo ? `${et.cor}14` : "transparent" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, gap: 8, alignItems: "center" }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <span style={{ width: 10, height: 10, borderRadius: 3, background: et.cor, flexShrink: 0 }} />
                        <span style={{ color: "#334155", fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: ativo ? 700 : 500 }}>{et.nome}</span>
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 700, flexShrink: 0, color: "#0F172A" }}>
                        {et.count} <span style={{ color: "#94A3B8", fontSize: 11, fontWeight: 600 }}>({pctTotal}%)</span>
                      </span>
                    </div>
                    <div style={{ height: 8, background: "#F1F5F4", borderRadius: 4, overflow: "hidden" }}>
                      <div style={{ width: `${pct}%`, height: "100%", background: et.cor, transition: "width 0.3s", borderRadius: 4 }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ═══ BREAKDOWNS — Canal e Fila ═══ */}
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          {/* Por canal */}
          <div style={{ flex: "1 1 320px", ...cardStyle, padding: 22, minHeight: 140 }}>
            <p style={{ color: "#0F172A", fontSize: 13, margin: "0 0 16px", fontWeight: 700 }}>Por Canal / Conexão</p>
            {porCanal.length === 0 ? (
              <p style={{ color: "#94A3B8", fontSize: 12, margin: 0 }}>Nenhum atendimento no período.</p>
            ) : porCanal.map((c, i) => {
              const max = porCanal[0]?.count || 1;
              const pct = (c.count / max) * 100;
              return (
                <div key={c.id + i} style={{ marginBottom: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, gap: 8 }}>
                    <span style={{ color: "#334155", fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
                      {c.tipo === "waba" ? "🔗" : c.tipo === "webjs" ? "📱" : "📡"} {c.nome}
                    </span>
                    <span style={{ color: c.cor, fontSize: 14, fontWeight: 700, flexShrink: 0 }}>{c.count}</span>
                  </div>
                  <div style={{ height: 8, background: "#F1F5F4", borderRadius: 4, overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: `linear-gradient(90deg, ${c.cor}, ${c.cor}cc)`, transition: "width 0.3s", borderRadius: 4 }} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Por fila */}
          <div style={{ flex: "1 1 320px", ...cardStyle, padding: 22, minHeight: 140 }}>
            <p style={{ color: "#0F172A", fontSize: 13, margin: "0 0 16px", fontWeight: 700 }}>Por Fila</p>
            {porFila.length === 0 ? (
              <p style={{ color: "#94A3B8", fontSize: 12, margin: 0 }}>Nenhum atendimento no período.</p>
            ) : porFila.map((f, i) => {
              const max = porFila[0]?.count || 1;
              const pct = (f.count / max) * 100;
              return (
                <div key={f.nome + i} style={{ marginBottom: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, gap: 8 }}>
                    <span style={{ color: "#334155", fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>{f.nome}</span>
                    <span style={{ color: "var(--w-600)", fontSize: 14, fontWeight: 700, flexShrink: 0 }}>{f.count}</span>
                  </div>
                  <div style={{ height: 8, background: "#F1F5F4", borderRadius: 4, overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: "linear-gradient(90deg, var(--w-600), var(--w-500))", transition: "width 0.3s", borderRadius: 4 }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ═══ POR ATENDENTE ═══ */}
        <div style={{ ...cardStyle, padding: 22, overflow: "hidden", flexShrink: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
            <p style={{ color: "#0F172A", fontSize: 14, margin: 0, fontWeight: 700 }}>Por Atendente</p>
            <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
              {[
                { cor: "#C2410C", label: "Em atendimento" },
                { cor: "#059669", label: "Resolvidos" },
              ].map(l => (
                <span key={l.label} style={{ display: "flex", alignItems: "center", gap: 6, color: "#475569", fontSize: 11, fontWeight: 600 }}>
                  <span style={{ width: 10, height: 10, background: l.cor, borderRadius: 3, display: "inline-block" }} /> {l.label}
                </span>
              ))}
            </div>
          </div>
          {porAtendente.length === 0 ? (
            <p style={{ color: "#94A3B8", fontSize: 12, margin: 0 }}>Nenhum atendimento no período.</p>
          ) : porAtendente.map((a, i) => {
            const maxTotal = porAtendente[0]?.total || 1;
            const pctBarra = (a.total / maxTotal) * 100;
            const pctAtendendo = a.total > 0 ? (a.emAtendimento / a.total) * 100 : 0;
            return (
              <div key={a.chave + i} style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
                  <div style={{
                    width: 32, height: 32, borderRadius: "50%",
                    background: `${a.cor}18`, color: a.cor,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontWeight: 700, fontSize: 13, flexShrink: 0,
                    border: `1px solid ${a.cor}30`,
                  }}>{a.inicial}</div>
                  <span style={{ color: "#0F172A", fontSize: 13, fontWeight: 600, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.nome}</span>
                  <span style={{ color: "#64748B", fontSize: 12, flexShrink: 0, display: "flex", gap: 6 }}>
                    <span style={{ color: "#C2410C", fontWeight: 700 }}>{a.emAtendimento}</span>
                    <span style={{ opacity: 0.3 }}>·</span>
                    <span style={{ color: "var(--w-600)", fontWeight: 700 }}>{a.resolvidos}</span>
                    <span style={{ opacity: 0.3 }}>·</span>
                    <span style={{ color: "#0F172A", fontWeight: 700 }}>{a.total}</span>
                  </span>
                </div>
                <div style={{ height: 8, background: "#F1F5F4", borderRadius: 4, overflow: "hidden", width: `${pctBarra}%`, minWidth: 40, transition: "width 0.3s", display: "flex" }}>
                  <div style={{ width: `${pctAtendendo}%`, height: "100%", background: "#C2410C", borderRadius: "4px 0 0 4px" }} />
                  <div style={{ flex: 1, height: "100%", background: "var(--w-600)", borderRadius: "0 4px 4px 0" }} />
                </div>
              </div>
            );
          })}
        </div>

        {/* ═══ DESEMPENHO POR CANAL ═══ */}
        <div>
          <h2 style={{ color: "#0F172A", fontSize: 16, fontWeight: 700, margin: "0 0 16px" }}>Desempenho por Canal</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 16 }}>
            {/* WhatsApp Web */}
            <div style={{ ...cardStyle, padding: 22 }}
              onMouseEnter={(e) => { e.currentTarget.style.boxShadow = "0 8px 20px rgba(5,150,105,0.15)"; e.currentTarget.style.transform = "translateY(-2px)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.boxShadow = "0 1px 3px rgba(0,0,0,0.06), 0 1px 2px rgba(0,0,0,0.04)"; e.currentTarget.style.transform = "translateY(0)"; }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: "#16a34a15", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>📱</div>
                <p style={{ color: "#64748B", fontSize: 12, margin: 0, fontWeight: 700 }}>WhatsApp</p>
              </div>
              <p style={{ color: "var(--w-600)", fontSize: 36, fontWeight: 800, margin: 0, letterSpacing: -1 }}>{porTipoCanal.webjs}</p>
              <p style={{ color: "#94A3B8", fontSize: 12, margin: "4px 0 0" }}>tickets {labelPeriodo}</p>
            </div>
            {/* API Oficial */}
            <div style={{ ...cardStyle, padding: 22 }}
              onMouseEnter={(e) => { e.currentTarget.style.boxShadow = "0 8px 20px rgba(5,150,105,0.15)"; e.currentTarget.style.transform = "translateY(-2px)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.boxShadow = "0 1px 3px rgba(0,0,0,0.06), 0 1px 2px rgba(0,0,0,0.04)"; e.currentTarget.style.transform = "translateY(0)"; }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: "#0F766E15", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>🔗</div>
                <p style={{ color: "#64748B", fontSize: 12, margin: 0, fontWeight: 700 }}>API Oficial</p>
              </div>
              <p style={{ color: "var(--w-600)", fontSize: 36, fontWeight: 800, margin: 0, letterSpacing: -1 }}>{porTipoCanal.waba}</p>
              <p style={{ color: "#94A3B8", fontSize: 12, margin: "4px 0 0" }}>tickets {labelPeriodo}</p>
            </div>
          </div>
        </div>

        {/* ═══ ANÁLISES — Pizza + Barras ═══ */}
        <div>
          <h2 style={{ color: "#0F172A", fontSize: 16, fontWeight: 700, margin: "0 0 16px" }}>Análises</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 16 }}>
            {/* Pizza */}
            <div style={{ ...cardStyle, padding: 22 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <p style={{ color: "#0F172A", fontSize: 14, margin: 0, fontWeight: 700 }}>Distribuição de Status</p>
                <span style={{ background: "#14B8A615", color: "var(--w-600)", fontSize: 12, padding: "4px 12px", borderRadius: 12, fontWeight: 700, border: "1px solid #14B8A630" }}>Total: {atendimentosFiltrados.length}</span>
              </div>
              {(() => {
                const aguardando = cards[0].value;
                const emAtend = cards[1].value;
                const resolvidos = cards[2].value;
                const total = aguardando + emAtend + resolvidos;
                if (total === 0) return <p style={{ color: "#94A3B8", fontSize: 13, textAlign: "center", padding: "40px 0" }}>Sem dados no período</p>;
                const r = 80;
                const cx = 110, cy = 110;
                let anguloAcumulado = -Math.PI / 2;
                const fatias = [
                  { valor: aguardando, cor: "#C2410C", label: "Aguardando" },
                  { valor: emAtend, cor: "#14B8A6", label: "Em Atendimento" },
                  { valor: resolvidos, cor: "#059669", label: "Resolvidos" },
                ].filter(f => f.valor > 0);
                return (
                  <div style={{ display: "flex", alignItems: "center", gap: 24, flexWrap: "wrap", justifyContent: "center" }}>
                    <svg viewBox="0 0 220 220" style={{ width: 200, height: 200 }}>
                      {fatias.map((f) => {
                        const fracao = f.valor / total;
                        const anguloFim = anguloAcumulado + fracao * 2 * Math.PI;
                        const x1 = cx + r * Math.cos(anguloAcumulado);
                        const y1 = cy + r * Math.sin(anguloAcumulado);
                        const x2 = cx + r * Math.cos(anguloFim);
                        const y2 = cy + r * Math.sin(anguloFim);
                        const largeArc = fracao > 0.5 ? 1 : 0;
                        const path = fracao >= 0.999
                          ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${r * 2} 0 a ${r} ${r} 0 1 0 ${-r * 2} 0`
                          : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
                        const anguloMeio = (anguloAcumulado + anguloFim) / 2;
                        const tx = cx + (r * 0.65) * Math.cos(anguloMeio);
                        const ty = cy + (r * 0.65) * Math.sin(anguloMeio);
                        const jsx = (
                          <g key={f.label}>
                            <path d={path} fill={f.cor}><title>{f.label}: {f.valor} ({(fracao * 100).toFixed(1)}%)</title></path>
                            {fracao > 0.05 && <text x={tx} y={ty + 4} fontSize="13" fill="white" textAnchor="middle" fontWeight="bold">{f.valor}</text>}
                          </g>
                        );
                        anguloAcumulado = anguloFim;
                        return jsx;
                      })}
                      <circle cx={cx} cy={cy} r={r * 0.55} fill="#ffffff" />
                      <text x={cx} y={cy - 4} fontSize="11" fill="#94A3B8" textAnchor="middle">Total</text>
                      <text x={cx} y={cy + 14} fontSize="18" fill="#0F172A" textAnchor="middle" fontWeight="bold">{total}</text>
                    </svg>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      {fatias.map(f => (
                        <div key={f.label} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span style={{ width: 12, height: 12, background: f.cor, borderRadius: 3 }} />
                          <span style={{ color: "#475569", fontSize: 13 }}>{f.label}: <b style={{ color: f.cor }}>{f.valor}</b></span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Barras por Status */}
            <div style={{ ...cardStyle, padding: 22 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <p style={{ color: "#0F172A", fontSize: 14, margin: 0, fontWeight: 700 }}>Tickets por Status</p>
                <span style={{ background: "#14B8A615", color: "var(--w-600)", fontSize: 12, padding: "4px 12px", borderRadius: 12, fontWeight: 700, border: "1px solid #14B8A630" }}>Total: {atendimentosFiltrados.length}</span>
              </div>
              {(() => {
                const dados = [
                  { label: "Aguardando", valor: cards[0].value, cor: "#C2410C" },
                  { label: "Em Atendimento", valor: cards[1].value, cor: "#14B8A6" },
                  { label: "Resolvidos", valor: cards[2].value, cor: "#059669" },
                ];
                const max = Math.max(...dados.map(d => d.valor), 1);
                const w = 400, h = 220;
                const padL = 36, padR = 12, padT = 16, padB = 36;
                const innerW = w - padL - padR;
                const innerH = h - padT - padB;
                const slotW = innerW / dados.length;
                const barW = slotW * 0.55;
                return (
                  <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", display: "block" }}>
                    {[0.25, 0.5, 0.75, 1].map((p, i) => (
                      <g key={i}>
                        <line x1={padL} y1={padT + innerH - innerH * p} x2={w - padR} y2={padT + innerH - innerH * p} stroke="#E6ECEA" strokeDasharray="4 4" />
                        <text x={padL - 5} y={padT + innerH - innerH * p + 4} fontSize="9" fill="#94A3B8" textAnchor="end">{Math.round(max * p)}</text>
                      </g>
                    ))}
                    {dados.map((d, i) => {
                      const x = padL + slotW * i + (slotW - barW) / 2;
                      const altura = (d.valor / max) * innerH;
                      const y = padT + innerH - altura;
                      return (
                        <g key={d.label}>
                          <rect x={x} y={y} width={barW} height={altura} fill={d.cor} rx="4"><title>{d.label}: {d.valor}</title></rect>
                          {altura > 18 && <text x={x + barW / 2} y={y + altura / 2 + 4} fontSize="13" fill="white" textAnchor="middle" fontWeight="bold">{d.valor}</text>}
                          <text x={x + barW / 2} y={h - padB + 16} fontSize="10" fill="#64748B" textAnchor="middle">{d.label}</text>
                        </g>
                      );
                    })}
                    <line x1={padL} y1={padT + innerH} x2={w - padR} y2={padT + innerH} stroke="#CBD5E1" />
                  </svg>
                );
              })()}
            </div>
          </div>
        </div>

        {/* ═══ EVOLUÇÃO DOS TICKETS (linha suave) ═══ */}
        <div style={{ ...cardStyle, padding: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <p style={{ color: "#0F172A", fontSize: 14, margin: 0, fontWeight: 700 }}>Evolução dos Tickets</p>
            <span style={{ background: "#14B8A615", color: "var(--w-600)", fontSize: 12, padding: "4px 12px", borderRadius: 12, fontWeight: 700, border: "1px solid #14B8A630" }}>Total: {atendimentosFiltrados.length}</span>
          </div>
          {(() => {
            const pontos = [
              { x: "Aguardando", valor: cards[0].value },
              { x: "Em Atendimento", valor: cards[1].value },
              { x: "Finalizado", valor: cards[2].value },
            ];
            const max = Math.max(...pontos.map(p => p.valor), 1);
            const w = 1000, h = 240;
            const padL = 40, padR = 24, padT = 20, padB = 36;
            const innerW = w - padL - padR;
            const innerH = h - padT - padB;
            const stepX = innerW / (pontos.length - 1);
            const coords = pontos.map((p, i) => ({ x: padL + stepX * i, y: padT + innerH - (p.valor / max) * innerH, valor: p.valor, label: p.x }));
            let path = `M ${coords[0].x} ${coords[0].y}`;
            for (let i = 0; i < coords.length - 1; i++) {
              const cur = coords[i]; const next = coords[i + 1];
              path += ` C ${cur.x + (next.x - cur.x) / 2} ${cur.y}, ${cur.x + (next.x - cur.x) / 2} ${next.y}, ${next.x} ${next.y}`;
            }
            const pathArea = path + ` L ${coords[coords.length - 1].x} ${padT + innerH} L ${coords[0].x} ${padT + innerH} Z`;
            return (
              <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", display: "block" }}>
                <defs>
                  <linearGradient id="gradEvolucao" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#14B8A6" stopOpacity="0.2" />
                    <stop offset="100%" stopColor="#14B8A6" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0.25, 0.5, 0.75, 1].map((p, i) => (
                  <g key={i}>
                    <line x1={padL} y1={padT + innerH - innerH * p} x2={w - padR} y2={padT + innerH - innerH * p} stroke="#E6ECEA" strokeDasharray="4 4" />
                    <text x={padL - 5} y={padT + innerH - innerH * p + 4} fontSize="10" fill="#94A3B8" textAnchor="end">{Math.round(max * p)}</text>
                  </g>
                ))}
                <path d={pathArea} fill="url(#gradEvolucao)" />
                <path d={path} fill="none" stroke="#14B8A6" strokeWidth="2.5" />
                {coords.map((c, i) => (
                  <g key={i}>
                    <circle cx={c.x} cy={c.y} r="7" fill="#14B8A6" stroke="#ffffff" strokeWidth="2"><title>{c.label}: {c.valor}</title></circle>
                    <circle cx={c.x} cy={c.y} r="3" fill="white" />
                    <text x={c.x} y={c.y - 14} fontSize="12" fill="#0F172A" textAnchor="middle" fontWeight="bold">{c.valor}</text>
                    <text x={c.x} y={h - padB + 18} fontSize="11" fill="#64748B" textAnchor="middle">{c.label}</text>
                  </g>
                ))}
                <line x1={padL} y1={padT + innerH} x2={w - padR} y2={padT + innerH} stroke="#CBD5E1" />
              </svg>
            );
          })()}
        </div>

        {/* ═══ STATUS ATENDENTES + EVOLUÇÃO POR HORA ═══ */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 16 }}>
          {/* Status dos Atendentes */}
          <div style={{ ...cardStyle, padding: 22 }}>
            <p style={{ color: "#0F172A", fontSize: 14, margin: "0 0 16px", fontWeight: 700 }}>Status dos Atendentes</p>
            {statusAtendentes.length === 0 ? (
              <p style={{ color: "#94A3B8", fontSize: 13, textAlign: "center", padding: "20px 0" }}>Nenhum atendente cadastrado</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 320, overflowY: "auto" }}>
                {statusAtendentes.map(a => (
                  <div key={a.email} style={{
                    display: "flex", alignItems: "center", gap: 12,
                    padding: "10px 14px", background: a.online ? "var(--w-50)" : "#F7FAF9", borderRadius: 10,
                    border: `1px solid ${a.online ? "#A7F3D0" : "#E6ECEA"}`,
                    transition: "all 0.15s",
                  }}>
                    <div style={{ position: "relative" }}>
                      <div style={{
                        width: 36, height: 36, borderRadius: "50%",
                        background: a.online ? "#16a34a20" : "#F1F5F4",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        color: a.online ? "var(--w-600)" : "#64748B", fontWeight: 700, fontSize: 14,
                        border: `1px solid ${a.online ? "#16a34a40" : "#E6ECEA"}`,
                      }}>{a.nome.charAt(0).toUpperCase()}</div>
                      <span style={{
                        position: "absolute", bottom: -1, right: -1,
                        width: 12, height: 12, borderRadius: "50%",
                        background: a.online ? "var(--w-600)" : "#CBD5E1",
                        border: "2px solid #ffffff",
                        boxShadow: a.online ? "0 0 0 3px #16a34a25" : "none",
                      }} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ color: "#0F172A", fontSize: 13, margin: 0, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.nome}</p>
                      <p style={{ color: a.online ? "var(--w-600)" : "#94A3B8", fontSize: 11, margin: "2px 0 0", fontWeight: 500 }}>{a.online ? "Ativo agora" : "Inativo"}</p>
                    </div>
                    {a.atendendoAgora > 0 && (
                      <span style={{
                        background: "#14B8A615", color: "var(--w-600)", fontSize: 11, padding: "4px 12px",
                        borderRadius: 12, fontWeight: 700, whiteSpace: "nowrap", border: "1px solid #14B8A630",
                      }}>
                        {a.atendendoAgora} ativo{a.atendendoAgora > 1 ? "s" : ""}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            <p style={{ color: "#94A3B8", fontSize: 12, margin: "12px 0 0", lineHeight: 1.4 }}>
              "Ativo" = atendente que tratou pelo menos 1 chat nas últimas 4h
            </p>
          </div>

          {/* Evolução por Hora */}
          <div style={{ ...cardStyle, padding: 22 }}>
            <p style={{ color: "#0F172A", fontSize: 14, margin: "0 0 16px", fontWeight: 700 }}>Evolução de Tickets por Hora</p>
            {(() => {
              const total = evolucaoPorHora.reduce((s, b) => s + b.count, 0);
              const max = Math.max(...evolucaoPorHora.map(b => b.count), 1);
              const w = 600, h = 240;
              const padL = 30, padR = 12, padT = 30, padB = 30;
              const innerW = w - padL - padR;
              const innerH = h - padT - padB;
              const stepX = innerW / 23;
              const coords = evolucaoPorHora.map((b, i) => ({ x: padL + stepX * i, y: padT + innerH - (b.count / max) * innerH, count: b.count, hora: b.hora }));
              return (
                <>
                  <p style={{ color: "#64748B", fontSize: 12, margin: "0 0 10px", textAlign: "center", fontWeight: 500 }}>
                    Atendimentos hoje: <b style={{ color: "var(--w-600)" }}>{total}</b>
                  </p>
                  <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", display: "block" }}>
                    <defs>
                      <linearGradient id="gradHora" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor="#0F766E" stopOpacity="0.2" />
                        <stop offset="100%" stopColor="#0F766E" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    {[0.5, 1].map((p, i) => (
                      <line key={i} x1={padL} y1={padT + innerH - innerH * p} x2={w - padR} y2={padT + innerH - innerH * p} stroke="#E6ECEA" strokeDasharray="4 4" />
                    ))}
                    {(() => {
                      const path = coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x} ${c.y}`).join(" ");
                      const pathArea = path + ` L ${coords[coords.length - 1].x} ${padT + innerH} L ${coords[0].x} ${padT + innerH} Z`;
                      return (
                        <>
                          <path d={pathArea} fill="url(#gradHora)" />
                          <path d={path} fill="none" stroke="#0F766E" strokeWidth="2" />
                        </>
                      );
                    })()}
                    {coords.map((c, i) => (
                      <g key={i}>
                        <circle cx={c.x} cy={c.y} r="3" fill="#0F766E" stroke="#ffffff" strokeWidth="1.5"><title>{c.hora}: {c.count} atendimentos</title></circle>
                        {i % 3 === 0 && <text x={c.x} y={h - padB + 14} fontSize="9" fill="#94A3B8" textAnchor="middle">{c.hora}</text>}
                      </g>
                    ))}
                    <line x1={padL} y1={padT + innerH} x2={w - padR} y2={padT + innerH} stroke="#CBD5E1" />
                  </svg>
                </>
              );
            })()}
          </div>
        </div>

      </div>
    </div>
  );
}