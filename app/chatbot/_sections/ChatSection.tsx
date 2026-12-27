"use client";
import { Fragment, useState, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import LigacaoWaba from "./LigacaoWaba";
import { extrairDadosConversa, camposFaltando, mensagemPedirFaltantes, codificarPre, ROTULOS, type CampoRev } from "../../lib/revisional-extrair";
import { calcularVeiculo, normalizarVeiculo } from "../../lib/revisional";
import { msgAvaliacao, msgBoasVindas, msgIndicacao } from "../../lib/revisional-posvenda";
import { msgLembrete, respostaRecusa } from "../../lib/revisional-recusa";
import { dataUltimaMensagem, ordenarAtendimentos, capturarPosicaoLista, restaurarPosicaoLista, type PosicaoLista, type OrdemAtendimentos } from "../../lib/ordenacao-atendimentos";
import { criarIndiceUltimasMensagens } from "../../lib/ultima-mensagem-atendimentos";
import { deveNotificarAtendimento } from "../../lib/notificacoes-atendimento";
import { estadoPush, ativarPush, desativarPush, renovarPush, type EstadoPush } from "../../lib/push-cliente";
import { supabase } from "../../lib/supabase";
import { chaveMensagem, mesclarHistorico, atualizarRecibo, criarSincronizadorHistorico, type MensagemHistorico } from "../../lib/historico-mensagens";
import { nomeArquivoAudio, lerRespostaAudio } from "../../lib/audio-envio";
import { validarGravacaoAudio } from "../../lib/audio-gravacao";
import { BibliotecaMidia, PreviaBiblioteca, type AbaBiblioteca } from "./BibliotecaMidia";
import { useWorkspace, carregarVertical } from "../../hooks/useWorkspace";
import { vocabularioDoWorkspace, ehRevisional } from "../../lib/vertical-workspace";
import { useConversasFixadas } from "../../hooks/useConversasFixadas";
import { usePermissao } from "../../hooks/usePermissao";
import { useSoftphone } from "../../hooks/useSoftphone";
import { useEquipeFiltro } from "../../hooks/useEquipeFiltro";
import { useCanaisPermitidos } from "../../hooks/useCanaisPermitidos";
import { montarCamposUnificados, type ConfigCampoPadrao, type CampoCustom } from "../../lib/campos_proposta_definicao";

import Icone, { IconeEmoji } from "../../components/a2/Icone";
type Atendimento = {
  id: number; created_at: string; updated_at?: string; numero: string; nome: string; mensagem: string;
  ultima_mensagem_em?: string | null;
  status: string; fila: string; atendente: string; workspace_id: string;
  canal_id?: number;
  equipe_id?: string | null; // 🆕 equipe dona do atendimento (filtro de Equipes)
  // 🆕 origem da conversa (canal Meta): 'instagram' | 'messenger' | null
  origem?: string | null;
  email?: string; notas?: string; avaliacao?: number;
  bloqueado_ia?: boolean; bloqueado_fluxo?: boolean; bloqueado_typebot?: boolean; bloqueado_contato?: boolean;
  // 🆕 BLOQUEIO PÓS-FINALIZAÇÃO 24h
  bloqueado_ate?: string | null; // timestamp ISO até quando o cliente fica bloqueado de reabrir
  atendente_finalizou?: string | null; // email do atendente que finalizou (pra reabrir no mesmo)
  funil_etapa?: string; kanban_coluna?: string; demanda?: string; valor?: number;
  // 🔔 NOTIFICAÇÕES: timestamp de quando o atendente clicou no chat pela última vez.
  // NULL = nunca foi visualizado nessa lógica nova. Ao clicar no chat, vira NOW().
  // Usado pra contar mensagens "não lidas" (mensagens do cliente com created_at > visualizado_em).
  visualizado_em?: string | null;
};
type Mensagem = MensagemHistorico;
type Etiqueta = { id: number; nome: string; cor: string; icone: string; };
type UsuarioWs = { email: string; nome: string; fila?: string | null; };
type CanalInfo = { id: number; nome: string; tipo: string; modulos?: string[] | null; };

const statusLeituraMensagem = (status?: string | null) => {
  const valor = String(status || "").trim().toLowerCase();
  const lida = ["read", "lido", "lida", "visualizado", "visualizada", "played", "reproduzido"].includes(valor);
  const falhou = ["failed", "falha", "erro", "error"].includes(valor);
  return { lida, falhou, titulo: lida ? "Lida pelo cliente" : falhou ? "Falha no envio" : "Enviada, aguardando leitura" };
};

/// 🆕 Papel de parede estilo WhatsApp Light — fundo bege com símbolos sutis (balões, corações, estrela, envelope, relógio, check, presente, câmera, folha)
// A2: iniciais e cor do avatar a partir do nome (estável por contato).
function iniciaisNome(t?: string | null) {
  const p = String(t || "").replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || "?") + (p[1]?.[0] || "")).toUpperCase();
}
const CORES_AVATAR = [
  { bg: "linear-gradient(140deg, var(--w-100), var(--w-200))", fg: "#065F46" },
  { bg: "#FFF7ED", fg: "#C2410C" },
  { bg: "#ECFDF5", fg: "#047857" },
  { bg: "#F1F5F9", fg: "#334155" },
  { bg: "#FEF3C7", fg: "#92400E" },
  { bg: "#E0F2F1", fg: "#0F766E" },
];
function corAvatar(t?: string | null) {
  let h = 0; for (const c of String(t || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return CORES_AVATAR[h % CORES_AVATAR.length];
}
const WA_BG_LIGHT = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240' viewBox='0 0 240 240'><g fill='%23000000' fill-opacity='0.05'><path d='M20 30 q0 -10 10 -10 h40 q10 0 10 10 v15 q0 10 -10 10 h-25 l-10 10 v-10 h-5 q-10 0 -10 -10 z'/><path d='M120 32 q-8 -10 -16 0 q-8 10 8 22 q16 -12 8 -22 z'/><path d='M195 25 l3 8 l9 0 l-7 5 l3 9 l-8 -5 l-8 5 l3 -9 l-7 -5 l9 0 z'/><rect x='100' y='90' width='40' height='25' rx='3' fill='none' stroke='%23000000' stroke-opacity='0.05' stroke-width='2'/><path d='M100 95 l20 14 l20 -14' stroke='%23000000' stroke-opacity='0.05' stroke-width='2' fill='none'/><circle cx='195' cy='105' r='12' fill='none' stroke='%23000000' stroke-opacity='0.05' stroke-width='2'/><path d='M195 97 v8 l5 4' stroke='%23000000' stroke-opacity='0.05' stroke-width='2' fill='none' stroke-linecap='round'/><path d='M35 95 l8 8 l16 -16' stroke='%23000000' stroke-opacity='0.05' stroke-width='3' fill='none' stroke-linecap='round' stroke-linejoin='round'/><rect x='20' y='160' width='30' height='30' rx='2'/><rect x='90' y='155' width='35' height='25' rx='3' fill='none' stroke='%23000000' stroke-opacity='0.05' stroke-width='2'/><circle cx='107' cy='167' r='6' fill='none' stroke='%23000000' stroke-opacity='0.05' stroke-width='2'/><path d='M170 165 q-5 10 5 20 q10 -5 15 -15 q-5 -10 -20 -5 z'/><circle cx='60' cy='200' r='6'/></g></svg>")`;
// A2: mesmo papel de parede, em verde bem suave sobre o fundo claro.
const WA_BG_A2 = WA_BG_LIGHT.replace("fill='%23000000'", "fill='%23047857'").replace("fill-opacity='0.05'", "fill-opacity='0.07'");

const WA_BG_DARK = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200' viewBox='0 0 200 200' opacity='0.04'><g fill='%23ffffff'><path d='M40 40 l10 0 l0 10 l-10 0 z'/><circle cx='70' cy='75' r='4'/><path d='M110 35 l15 -5 l5 15 l-15 5 z' opacity='0.6'/><circle cx='150' cy='55' r='3'/><path d='M30 110 l8 8 l-8 8 l-8 -8 z'/><circle cx='80' cy='135' r='5'/><path d='M130 115 l10 0 l-5 10 z' opacity='0.7'/><circle cx='165' cy='150' r='4'/><path d='M50 170 l12 0 l-6 12 z'/><circle cx='100' cy='180' r='3'/></g></svg>")`;

// 🆕 Lista de emojis organizados por categoria (estilo WhatsApp/Telegram)
// Seleção curada dos mais usados — sem depender de lib externa
const EMOJIS_CATEGORIAS: { id: string; label: string; icone: string; emojis: string[] }[] = [
  {
    id: "smileys", label: "Smileys", icone: "😊", emojis: [
      "😀","😃","😄","😁","😆","😅","🤣","😂","🙂","🙃","😉","😊","😇","🥰","😍","🤩",
      "😘","😗","😚","😙","😋","😛","😜","🤪","😝","🤑","🤗","🤭","🤫","🤔","🤐","🤨",
      "😐","😑","😶","😏","😒","🙄","😬","🤥","😌","😔","😪","🤤","😴","😷","🤒","🤕",
      "🤢","🤮","🤧","🥵","🥶","🥴","😵","🤯","🤠","🥳","😎","🤓","🧐","😕","😟","🙁",
      "☹️","😮","😯","😲","😳","🥺","😦","😧","😨","😰","😥","😢","😭","😱","😖","😣",
      "😞","😓","😩","😫","🥱","😤","😡","😠","🤬","😈","👿","💀","☠️","💩","🤡","👹","👺"
    ]
  },
  {
    id: "gestos", label: "Gestos & Pessoas", icone: "👋", emojis: [
      "👋","🤚","🖐️","✋","🖖","👌","🤌","🤏","✌️","🤞","🤟","🤘","🤙","👈","👉","👆",
      "🖕","👇","☝️","👍","👎","✊","👊","🤛","🤜","👏","🙌","👐","🤲","🤝","🙏","✍️",
      "💅","🤳","💪","🦾","🦿","🦵","🦶","👂","🦻","👃","🧠","🦷","🦴","👀","👁️","👅","👄",
      "👶","🧒","👦","👧","🧑","👨","👩","🧔","👴","👵","🙍","🙎","🙅","🙆","💁","🙋","🧏","🙇","🤦","🤷"
    ]
  },
  {
    id: "animais", label: "Animais & Natureza", icone: "🐶", emojis: [
      "🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯","🦁","🐮","🐷","🐽","🐸","🐵",
      "🙈","🙉","🙊","🐒","🐔","🐧","🐦","🐤","🐣","🐥","🦆","🦅","🦉","🦇","🐺","🐗",
      "🐴","🦄","🐝","🐛","🦋","🐌","🐞","🐜","🦟","🦗","🕷️","🦂","🐢","🐍","🦎","🦖",
      "🐙","🦑","🦐","🦀","🐡","🐠","🐟","🐬","🐳","🐋","🦈","🐊","🐅","🐆","🦓","🦍",
      "🌵","🎄","🌲","🌳","🌴","🌱","🌿","☘️","🍀","🎍","🎋","🍃","🍂","🍁","🍄","🌾",
      "💐","🌷","🌹","🥀","🌺","🌸","🌼","🌻","🌞","🌝","🌛","🌜","🌚","🌕","🌖","🌗",
      "🌘","🌑","🌒","🌓","🌔","🌙","🌎","🌍","🌏","💫","⭐","🌟","✨","⚡","☄️","💥","🔥"
    ]
  },
  {
    id: "comida", label: "Comida & Bebida", icone: "🍔", emojis: [
      "🍏","🍎","🍐","🍊","🍋","🍌","🍉","🍇","🍓","🫐","🍈","🍒","🍑","🥭","🍍","🥥",
      "🥝","🍅","🍆","🥑","🥦","🥬","🥒","🌶️","🫑","🌽","🥕","🫒","🧄","🧅","🥔","🍠",
      "🥐","🥯","🍞","🥖","🥨","🧀","🥚","🍳","🧈","🥞","🧇","🥓","🥩","🍗","🍖","🦴",
      "🌭","🍔","🍟","🍕","🥪","🥙","🧆","🌮","🌯","🫔","🥗","🥘","🫕","🥫","🍝","🍜",
      "🍲","🍛","🍣","🍱","🥟","🦪","🍤","🍙","🍚","🍘","🍥","🥠","🥮","🍢","🍡","🍧",
      "🍨","🍦","🥧","🧁","🍰","🎂","🍮","🍭","🍬","🍫","🍿","🍩","🍪","🌰","🥜","🍯",
      "🥛","🍼","☕","🍵","🧃","🥤","🧋","🍶","🍺","🍻","🥂","🍷","🥃","🍸","🍹","🧉","🍾","🧊","🥄","🍴"
    ]
  },
  {
    id: "atividades", label: "Atividades & Esportes", icone: "⚽", emojis: [
      "⚽","🏀","🏈","⚾","🥎","🎾","🏐","🏉","🥏","🎱","🪀","🏓","🏸","🏒","🏑","🥍",
      "🏏","🪃","🥅","⛳","🪁","🏹","🎣","🤿","🥊","🥋","🎽","🛹","🛼","🛷","⛸️","🥌",
      "🎿","⛷️","🏂","🪂","🏋️","🤼","🤸","⛹️","🤺","🤾","🏌️","🏇","🧘","🏄","🏊","🤽",
      "🚣","🧗","🚵","🚴","🏆","🥇","🥈","🥉","🏅","🎖️","🏵️","🎗️","🎫","🎟️","🎪","🤹",
      "🎭","🎨","🎬","🎤","🎧","🎼","🎹","🥁","🎷","🎺","🎸","🪕","🎻","🎲","♟️","🎯",
      "🎳","🎮","🎰","🧩","🎨"
    ]
  },
  {
    id: "viagens", label: "Viagens & Lugares", icone: "🚗", emojis: [
      "🚗","🚕","🚙","🚌","🚎","🏎️","🚓","🚑","🚒","🚐","🛻","🚚","🚛","🚜","🏍️","🛵",
      "🚲","🛴","🛺","🚠","🚡","🚟","🚃","🚋","🚞","🚝","🚄","🚅","🚈","🚂","🚆","🚇",
      "🚊","🚉","✈️","🛫","🛬","🛩️","💺","🛰️","🚀","🛸","🚁","🛶","⛵","🚤","🛥️","🛳️",
      "⛴️","🚢","⚓","⛽","🚧","🚦","🚥","🗺️","🗿","🗽","🗼","🏰","🏯","🏟️","🎡","🎢",
      "🎠","⛲","⛱️","🏖️","🏝️","🏜️","🌋","⛰️","🏔️","🗻","🏕️","⛺","🏠","🏡","🏘️","🏚️",
      "🏗️","🏭","🏢","🏬","🏣","🏤","🏥","🏦","🏨","🏪","🏫","🏩","💒","⛪","🕌","🕍","🛕","🕋"
    ]
  },
  {
    id: "objetos", label: "Objetos", icone: "💡", emojis: [
      "⌚","📱","📲","💻","⌨️","🖥️","🖨️","🖱️","🖲️","🕹️","🗜️","💽","💾","💿","📀","📼",
      "📷","📸","📹","🎥","📽️","🎞️","📞","☎️","📟","📠","📺","📻","🎙️","🎚️","🎛️","🧭",
      "⏱️","⏲️","⏰","🕰️","⌛","⏳","📡","🔋","🔌","💡","🔦","🕯️","🪔","🧯","🛢️","💸",
      "💵","💴","💶","💷","💰","💳","💎","⚖️","🧰","🔧","🔨","⚒️","🛠️","⛏️","🔩","⚙️",
      "🧱","⛓️","🧲","🔫","💣","🧨","🪓","🔪","🗡️","⚔️","🛡️","🚬","⚰️","⚱️","🏺","🔮",
      "📿","🧿","💈","⚗️","🔭","🔬","🕳️","🩹","🩺","💊","💉","🩸","🧬","🦠","🧫","🧪",
      "🌡️","🧹","🧺","🧻","🚽","🚰","🚿","🛁","🛀","🧼","🪒","🧽","🧴","🔑","🗝️","🚪",
      "🛋️","🛏️","🛌","🧸","🖼️","🛍️","🛒","🎁","🎈","🎏","🎀","🎊","🎉","🎎","🏮","🎐"
    ]
  },
  {
    id: "simbolos", label: "Símbolos & Corações", icone: "❤️", emojis: [
      "❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❣️","💕","💞","💓","💗","💖",
      "💘","💝","💟","☮️","✝️","☪️","🕉️","☸️","✡️","🔯","🕎","☯️","☦️","🛐","⛎","♈",
      "♉","♊","♋","♌","♍","♎","♏","♐","♑","♒","♓","🆔","⚛️","🉑","☢️","☣️","📴",
      "📳","🈶","🈚","🈸","🈺","🈷️","✴️","🆚","💮","🉐","㊙️","㊗️","🈴","🈵","🈹","🈲",
      "🅰️","🅱️","🆎","🆑","🅾️","🆘","❌","⭕","🛑","⛔","📛","🚫","💯","💢","♨️","🚷",
      "🚯","🚳","🚱","🔞","📵","🚭","❗","❕","❓","❔","‼️","⁉️","🔅","🔆","〽️","⚠️",
      "🚸","🔱","⚜️","🔰","♻️","✅","🈯","💹","❇️","✳️","❎","🌐","💠","Ⓜ️","🌀","💤",
      "🏧","🚾","♿","🅿️","🈳","🈂️","🛂","🛃","🛄","🛅","🚹","🚺","🚼","🚻","🚮","🎦"
    ]
  }
];

// ═══ Player de áudio estilo WhatsApp (com waveform real) ═══
function AudioPlayer({ src, isOwn }: { src: string; isOwn: boolean }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [waveform, setWaveform] = useState<number[]>(Array(40).fill(0.3));
  const [loaded, setLoaded] = useState(false);
  const [playbackSrc, setPlaybackSrc] = useState("");
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancel = false;
    let objectUrl = "";
    const controller = new AbortController();
    setLoaded(false);
    setLoadError(false);
    setPlaybackSrc("");
    (async () => {
      try {
        // Uma única requisição alimenta tanto o player quanto a waveform. Antes o
        // navegador fazia duas requisições concorrentes ao proxy e o áudio podia
        // ficar eternamente em "carregando".
        const resp = await fetch(src, { cache: "no-store", signal: controller.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        if (cancel) return;
        objectUrl = URL.createObjectURL(blob);
        setPlaybackSrc(objectUrl);
        try {
          const buf = await blob.arrayBuffer();
          // @ts-ignore
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioCtx();
          const audioBuffer = await ctx.decodeAudioData(buf);
          const raw = audioBuffer.getChannelData(0);
          const samples = 40;
          const blockSize = Math.floor(raw.length / samples);
          const peaks: number[] = [];
          for (let i = 0; i < samples; i++) {
            let sum = 0;
            for (let j = 0; j < blockSize; j++) sum += Math.abs(raw[i * blockSize + j] || 0);
            peaks.push(sum / blockSize);
          }
          const max = Math.max(...peaks, 0.01);
          const normalized = peaks.map(p => Math.max(0.15, p / max));
          if (!cancel) setWaveform(normalized);
          try { ctx.close(); } catch {}
        } catch (waveformError) {
          // Alguns codecs tocam normalmente no elemento <audio>, embora o
          // AudioContext não consiga decodificá-los para desenhar a waveform.
          console.warn("Falha ao gerar waveform:", waveformError);
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          console.warn("Falha ao carregar áudio:", err);
          if (!cancel) setLoadError(true);
        }
      }
    })();
    return () => {
      cancel = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onMeta = () => { setDuration(a.duration || 0); setLoaded(true); };
    const onTime = () => setCurrent(a.currentTime || 0);
    const onEnd = () => { setPlaying(false); setCurrent(0); };
    a.addEventListener("loadedmetadata", onMeta);
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("ended", onEnd);
    return () => {
      a.removeEventListener("loadedmetadata", onMeta);
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("ended", onEnd);
    };
  }, []);

  const toggle = () => {
    const a = audioRef.current; if (!a) return;
    if (playing) { a.pause(); setPlaying(false); }
    else { a.play().catch(() => {}); setPlaying(true); }
  };

  const seekFromBar = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current; if (!a || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    const newTime = Math.max(0, Math.min(duration, pct * duration));
    a.currentTime = newTime; setCurrent(newTime);
  };

  const format = (s: number) => {
    if (!isFinite(s) || isNaN(s)) return "0:00";
    const m = Math.floor(s / 60); const sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, "0")}`;
  };

  const corAtiva = isOwn ? "#ffffff" : "#00a884";
  const corInativa = isOwn ? "#0d7a5f" : "#5d7a80";
  const progress = duration ? current / duration : 0;

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 260, padding: "4px 2px" }}>
      <audio ref={audioRef} src={playbackSrc || undefined} preload="metadata" style={{ display: "none" }} />
      <button onClick={toggle}
        style={{ width: 36, height: 36, borderRadius: "50%", background: isOwn ? "#ffffff22" : "#00a88422", border: "none", color: isOwn ? "#ffffff" : "#00a884", fontSize: 16, cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}>
        {playing ? "⏸" : "▶"}
      </button>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <div onClick={seekFromBar}
          style={{ display: "flex", alignItems: "center", gap: 2, height: 28, cursor: "pointer", userSelect: "none" }}>
          {waveform.map((h, i) => {
            const isPast = (i / waveform.length) < progress;
            return (
              <div key={i} style={{ flex: 1, height: `${Math.max(15, h * 100)}%`, minHeight: 4, background: isPast ? corAtiva : corInativa, borderRadius: 2, transition: "background 0.1s" }} />
            );
          })}
        </div>
        <span style={{ fontSize: 11, color: isOwn ? "#a3e4d0" : "#8696a0", fontVariantNumeric: "tabular-nums" }}>
          {loadError ? "áudio indisponível" : loaded ? format(playing || current > 0 ? current : duration) : "carregando…"}
        </span>
      </div>
      <div style={{ width: 36, height: 36, borderRadius: "50%", background: isOwn ? "#ffffff22" : "#8696a033", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, fontSize: 18 }}>
        {isOwn ? "👤" : "🧑"}
      </div>
    </div>
  );
}

export function ChatSection() {
  const { workspace, wsId, user } = useWorkspace();
  const { fixadas: conversasFixadas, alternar: alternarConversaFixada, carregadas: fixadasCarregadas } = useConversasFixadas(wsId, user?.email);
  const { permissoes, isDono, isSuperAdmin, perfil } = usePermissao();
  // Revisional (todos os sistemas): só o ADM vê a aba Automático (a IA tratando o lead).
  // Vendedor vê Aguardando e os seus Abertos. O ramo do workspace vem do banco (carregarVertical).
  const [ehRev, setEhRev] = useState(false);
  useEffect(() => {
    if (!wsId) return;
    setEhRev(ehRevisional(wsId));
    carregarVertical(wsId).then(() => setEhRev(ehRevisional(wsId))).catch(() => {});
  }, [wsId]);
  const esconderAutomatico = ehRev && !(isDono || isSuperAdmin || perfil === "Administrador");
  // 📡 Trava de canais por usuário/grupo — controla quais conexões o user vê
  const {
    veTudoCanais,
    canaisPermitidos,
    loading: canaisPermissoesLoading,
  } = useCanaisPermitidos();
  // 🆕 Softphone — botão de ligar chama iniciarChamada(numero, nome)
  const { iniciarChamada } = useSoftphone();
  // 👥 Filtro de equipe (mesmo padrão de Vendas / Contatos / Dashboard)
  const { equipeId, EquipeSelector } = useEquipeFiltro(wsId || "");
  // 🎯 Etapas do funil configuradas no workspace (mesma fonte do Funil de Vendas — multi-vertical).
  // Cada item: { opcao, tipo } onde tipo = 'ganho' | 'perdido' | 'pipeline'. Vazio = usa fallback fixo.
  const [funilEtapas, setFunilEtapas] = useState<{ opcao: string; tipo: "ganho" | "perdido" | "pipeline" }[]>([]);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  // 🆕 Ref do container de mensagens — usado pra ler scrollTop e saber se o user tá no fundo
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // 🆕 "Sticky fundo": se o usuário está colado ao final (ou não). Só mexe scroll automaticamente se true.
  // Evita o bug de forçar o scroll pra baixo quando o user tá lendo msg antiga lá em cima.
  const [stickyFundo, setStickyFundo] = useState(true);
  // 🆕 Indica se chegou mensagem nova enquanto o user estava scrollado pra cima (pra mostrar badge flutuante)
  const [temMensagemNova, setTemMensagemNova] = useState(false);

  // 🆕 Indica se a Roleta de Distribuição está ativa no workspace.
  // Quando ativa, o atendente vê o botão "Parar BOT/IA" nos chats onde a roleta já atribuiu ele,
  // mesmo com o bot ainda respondendo. Clicando, ele assume e o bot para.
  const [roletaAtiva, setRoletaAtiva] = useState(false);

  // 🆕 ═══════════════════════════════════════════════════════════════════════
  // FASE 1 MOBILE — detecta tela < 768px pra alternar layout split (desktop)
  // pra fullscreen (mobile, estilo WhatsApp: lista → clica → chat fullscreen)
  // ═══════════════════════════════════════════════════════════════════════
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  // 🔔 ═══════════════════════════════════════════════════════════════════════════
  // SISTEMA DE NOTIFICAÇÕES (estilo WhatsApp)
  // ═══════════════════════════════════════════════════════════════════════════
  // Som ligado/desligado — atendente decide. Salvo em localStorage por usuário.
  // Default: ligado (teleatendimento precisa ouvir).
  const [somAtivo, setSomAtivo] = useState<boolean>(true);
  const somAtivoRef = useRef(somAtivo);
  somAtivoRef.current = somAtivo;
  const contextoNotificacaoRef = useRef({ workspaceId: wsId || "", email: user?.email, podeAcessarChat: Boolean(isDono || permissoes.chat_proprio || permissoes.chat_todos), todosCanais: veTudoCanais, carregandoCanais: canaisPermissoesLoading, canaisPermitidos });
  contextoNotificacaoRef.current = { workspaceId: wsId || "", email: user?.email, podeAcessarChat: Boolean(isDono || permissoes.chat_proprio || permissoes.chat_todos), todosCanais: veTudoCanais, carregandoCanais: canaisPermissoesLoading, canaisPermitidos };
  // Map<atendimento_id, qtd_nao_lidas> — quantas msgs do cliente vieram após visualizado_em
  const [naoLidasPorAtendimento, setNaoLidasPorAtendimento] = useState<Record<number, number>>({});
  // Set de IDs já conhecidos — usado pra detectar "atendimento NOVO" (toca som diferente)
  // Refs em vez de state pra não disparar re-render — só queremos saber se já vimos antes.
  const atendimentosConhecidosRef = useRef<Set<number>>(new Set());
  // Flag pra ignorar a primeira carga (evita tocar som pra todos os atendimentos antigos no F5)
  const primeiraCargaAtendimentosRef = useRef<boolean>(true);
  // Ref do AudioContext — criado uma vez e reusado (browser limita instâncias)
  const audioCtxRef = useRef<AudioContext | null>(null);
  // Ref pra última quantidade conhecida de não lidas por atendimento — pra detectar quando aumentou
  const ultimaQtdNaoLidasRef = useRef<Record<number, number>>({});
  const contagemNotificacoesInicializadaRef = useRef(false);
  useEffect(() => {
    atendimentosConhecidosRef.current = new Set();
    primeiraCargaAtendimentosRef.current = true;
    ultimaQtdNaoLidasRef.current = {};
    contagemNotificacoesInicializadaRef.current = false;
  }, [wsId, user?.email]);

  const [mensagem, setMensagem] = useState("");
  // 🆕 Ref pro textarea de mensagem — usado pra resetar altura após envio
  const mensagemTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [mensagemInterna, setMensagemInterna] = useState("");
  const [showRespostas, setShowRespostas] = useState(false);
  const [showTransferir, setShowTransferir] = useState(false);
  const [showChatInterno, setShowChatInterno] = useState(false);
  const [showFiltros, setShowFiltros] = useState(false);
  // 🆕 FASE 1.6 — menu ⋮ que aparece no mobile, agrupa botões secundários do header do chat
  // (Ver dados, Atualizar, Encaminhar, Finalizar Venda, Finalizar) — desktop continua mostrando tudo na toolbar
  const [showMenuMobileChat, setShowMenuMobileChat] = useState(false);

  // 🆕 Emoji picker — abre painel fixo acima do input, estilo WhatsApp
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiCategoria, setEmojiCategoria] = useState<string>("smileys");
  const [emojiBusca, setEmojiBusca] = useState("");

  // 🆕 Upload de mídia (imagem/vídeo/PDF/Excel/doc)
  const fileUploadRef = useRef<HTMLInputElement>(null);
  const [arquivoSelecionado, setArquivoSelecionado] = useState<File | null>(null);
  const [arquivoPreviewUrl, setArquivoPreviewUrl] = useState<string>("");
  const [legendaArquivo, setLegendaArquivo] = useState("");
  const [enviandoMidia, setEnviandoMidia] = useState(false);

  // 🆕 Template WABA — envia template pra cliente (rompe janela 24h de WABA)
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [templatesDoCanal, setTemplatesDoCanal] = useState<any[]>([]);
  const [templateEscolhido, setTemplateEscolhido] = useState<any | null>(null);
  const [templateVars, setTemplateVars] = useState<Record<string, string>>({});
  const [enviandoTemplate, setEnviandoTemplate] = useState(false);
  // 🆕 Menu de 3 pontinhos REMOVIDO — todos os botões ficam visíveis na toolbar agora
  const [abaConversa, setAbaConversa] = useState<"automatico" | "aguardando" | "abertos" | "finalizados">("aguardando");
  const [busca, setBusca] = useState("");
  const [ordemAtendimentos, setOrdemAtendimentos] = useState<OrdemAtendimentos>("recentes");
  const listaAtendimentosRef = useRef<HTMLDivElement>(null);
  const posicaoListaRef = useRef<PosicaoLista | null>(null);
  const indiceMensagensRef = useRef<{ workspaceId: string; indice: ReturnType<typeof criarIndiceUltimasMensagens> } | null>(null);
  // 🆕 BUSCA EM MENSAGENS — quando user digita 3+ chars, dispara query nas mensagens.
  //    atendimentosComMatch contém IDs de atendimentos que têm a mensagem buscada.
  //    Usado pra filtrar a lista junto com nome/número.
  //    null = ainda não buscou (busca curta ou vazia)
  //    Set vazio = buscou e não encontrou nada
  const [atendimentosComMatch, setAtendimentosComMatch] = useState<Set<string> | null>(null);
  const [buscandoMsgs, setBuscandoMsgs] = useState(false);
  // Cache simples — se repetir a mesma busca, reusa o resultado
  const cacheBuscaRef = useRef<Map<string, Set<string>>>(new Map());
  const [atendimentos, setAtendimentos] = useState<Atendimento[]>([]);
  const [atendimentoAtivo, setAtendimentoAtivo] = useState<Atendimento | null>(null);
  const [historico, setHistorico] = useState<Mensagem[]>([]);
  // Revisional: dados do contrato lidos da conversa (mesmo sem a IA) → "Gerar proposta".
  const [showDadosRev, setShowDadosRev] = useState(false);
  const dadosRev = useMemo(() => {
    if (!atendimentoAtivo || !ehRevisional(wsId)) return null;
    const d = extrairDadosConversa(historico, { nome: atendimentoAtivo.nome, numero: atendimentoAtivo.numero });
    return { d, faltando: camposFaltando(d) };
  }, [historico, atendimentoAtivo, wsId]);
  useEffect(() => { setShowDadosRev(false); setCalcRev(null); }, [atendimentoAtivo?.numero]);
  // Calculadora rápida: simula a revisão com a taxa média do Banco Central sem sair do chat.
  const [calcRev, setCalcRev] = useState<null | { carregando?: boolean; erro?: string; r?: any; ref?: string; parcela?: number }>(null);
  const calculoRevRef = useRef<{ metodo: string; taxa: number } | null>(null);
  const simularRev = async (d: any) => {
    setCalcRev({ carregando: true });
    try {
      const tipo = d.tipo === "emprestimo" ? "emprestimo" : "veiculo";
      const q = `tipo=${tipo}${tipo === "emprestimo" ? `&modalidade=${d.modalidade_emprestimo || "pessoal"}` : ""}${d.data_contrato ? `&mes=${d.data_contrato}` : ""}`;
      const tx = await (await fetch(`/api/revisional/taxa-media?${q}`)).json();
      if (!tx.success) throw new Error(tx.error || "Não consegui a taxa do Banco Central");
      // mesmo método da proposta: taxa fixa do escritório (Click/Aprove: 1% a.m.) ou média do BCB
      const cal = calculoRevRef.current;
      const porTaxa = cal?.metodo === "taxa" && cal.taxa > 0;
      const dados = normalizarVeiculo({ valor_financiado: d.valor_financiado, parcela_atual: d.parcela_atual, prazo: d.prazo, pagas: d.pagas || 0, atrasadas: d.atrasadas || 0, metodo: porTaxa ? "taxa" : "bacen", taxa_corrigida: porTaxa ? cal!.taxa : undefined, taxa_media_mensal: tx.taxa_mensal, taxa_media_ref: tx.referencia, data_contrato: d.data_contrato });
      setCalcRev({ r: calcularVeiculo(dados), ref: tx.referencia, parcela: d.parcela_atual });
    } catch (e: any) { setCalcRev({ erro: e.message }); }
  };
  // Revisional: propostas deste cliente (abriu? aceitou? venceu?) na faixa do topo da conversa.
  const [propsRev, setPropsRev] = useState<any[]>([]);
  const [posVendaRev, setPosVendaRev] = useState<any>(null);
  const [acaoRev, setAcaoRev] = useState("");
  const temRev = !!dadosRev;
  const numeroRev = atendimentoAtivo?.numero || "";
  const carregarPropsRev = async (numero: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch(`/api/revisional/propostas/conversa?workspace=${encodeURIComponent(wsId)}&numero=${encodeURIComponent(numero)}`, { cache: "no-store", headers: session ? { Authorization: `Bearer ${session.access_token}` } : {} });
      const j = await r.json().catch(() => ({}));
      if (numero === numeroAtivoRevRef.current) { setPropsRev(j.propostas || []); setPosVendaRev(j.posvenda || null); }
      if (j.calculo) calculoRevRef.current = j.calculo;
    } catch {}
  };
  const numeroAtivoRevRef = useRef("");
  useEffect(() => {
    numeroAtivoRevRef.current = numeroRev;
    setPropsRev([]); setPosVendaRev(null);
    if (!temRev || !numeroRev) return;
    void carregarPropsRev(numeroRev);
    const t = setInterval(() => { if (document.visibilityState === "visible") void carregarPropsRev(numeroRev); }, 30_000);
    return () => clearInterval(t);
  }, [temRev, numeroRev, wsId]); // eslint-disable-line react-hooks/exhaustive-deps
  const renovarPropostaRev = async (p: any) => {
    setAcaoRev(p.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch(`/api/revisional/propostas/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) }, body: JSON.stringify({ workspace: wsId, acao: "renovar" }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) throw new Error(j.error || "Não foi possível renovar a proposta");
      const primeiro = String(p.cliente_nome || "").trim().split(/\s+/)[0] || "";
      setMensagem(`Oi${primeiro ? " " + primeiro : ""}! Renovei a sua análise para você conseguir ver com calma 😊\n\n${p.link}\n\nQualquer dúvida, é só me chamar aqui.`);
      await carregarPropsRev(numeroRev);
    } catch (e: any) { alert(e.message); }
    finally { setAcaoRev(""); }
  };
  // Retorno agendado ("me chama sexta"): o push avisa o vendedor no horário marcado.
  const [retornos, setRetornos] = useState<any[]>([]);
  const [showRetorno, setShowRetorno] = useState(false);
  const [formRetorno, setFormRetorno] = useState({ dia: "", hora: "10:00", nota: "" });
  const [salvandoRetorno, setSalvandoRetorno] = useState(false);
  const chamarRetornos = async (metodo: "GET" | "POST" | "DELETE", extra = "", corpo?: any) => {
    const { data: { session } } = await supabase.auth.getSession();
    const r = await fetch(`/api/retornos?workspaceId=${encodeURIComponent(wsId)}${extra}`, { method: metodo, cache: "no-store", headers: { "Content-Type": "application/json", ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) }, body: corpo ? JSON.stringify({ workspaceId: wsId, ...corpo }) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.erro || "Não foi possível falar com o servidor");
    return j;
  };
  const carregarRetornos = async () => { try { setRetornos((await chamarRetornos("GET")).itens || []); } catch {} };
  useEffect(() => { if (temRev && wsId) void carregarRetornos(); }, [temRev, wsId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showLigar, setShowLigar] = useState(false);
  const [ligacaoWaba, setLigacaoWaba] = useState<{ numero: string; nome: string; canalId: number | string } | null>(null);
  useEffect(() => { setShowRetorno(false); }, [numeroRev]);
  const fim8 = (n: unknown) => String(n || "").replace(/\D/g, "").slice(-8);
  const retornoDaConversa = numeroRev ? retornos.find((r) => fim8(r.numero) === fim8(numeroRev) && Date.parse(r.quando) > Date.now() - 86400000) : undefined;
  const quandoRetorno = (iso: string) => {
    const d = new Date(iso), hoje = new Date(), amanha = new Date(Date.now() + 86400000);
    const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    if (d.toDateString() === hoje.toDateString()) return `hoje ${hora}`;
    if (d.toDateString() === amanha.toDateString()) return `amanhã ${hora}`;
    return `${d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }).replace(".", "")} ${hora}`;
  };
  const atalhoRetorno = (dias: number, hora = "10:00") => {
    const d = new Date(Date.now() + dias * 86400000);
    setFormRetorno((f) => ({ ...f, dia: new Intl.DateTimeFormat("en-CA").format(d), hora }));
  };
  const proximaSexta = () => { const d = new Date(); const n = (5 - d.getDay() + 7) % 7 || 7; atalhoRetorno(n); };
  const salvarRetorno = async () => {
    if (!formRetorno.dia || !formRetorno.hora) { alert("Escolha o dia e a hora."); return; }
    setSalvandoRetorno(true);
    try {
      await chamarRetornos("POST", "", { numero: numeroRev, nome: atendimentoAtivo?.nome || "", quando: new Date(`${formRetorno.dia}T${formRetorno.hora}:00`).toISOString(), nota: formRetorno.nota });
      await carregarRetornos();
      setShowRetorno(false);
    } catch (e: any) { alert(e.message); }
    finally { setSalvandoRetorno(false); }
  };
  const apagarRetorno = async (id: string) => {
    try { await chamarRetornos("DELETE", `&id=${encodeURIComponent(id)}`); await carregarRetornos(); } catch (e: any) { alert(e.message); }
  };
  const sincronizadorHistoricoRef = useRef<{ workspace: string; numero: string; canal?: number; atualizar: () => Promise<void> } | null>(null);
  const [enviandoMsg, setEnviandoMsg] = useState(false);
  // Trava síncrona: o state só atualiza no próximo render e permitia dois disparos
  // quando Enter/clique aconteciam quase juntos.
  const enviandoMsgRef = useRef(false);
  const [canais, setCanais] = useState<CanalInfo[]>([]);
  const canaisExclusivosValidacaoRef = useRef<Set<number>>(new Set());
  const [filtroCanal, setFiltroCanal] = useState<string>("todos");

  const [mostrarTodosFinalizados, setMostrarTodosFinalizados] = useState(false);

  const [gravando, setGravando] = useState(false);
  const [tempoGravacao, setTempoGravacao] = useState(0);
  const [enviandoAudio, setEnviandoAudio] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<any>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);

  const [usuariosWs, setUsuariosWs] = useState<UsuarioWs[]>([]);
  const [meuNome, setMeuNome] = useState("");

  const [showPainelContato, setShowPainelContato] = useState(false);
  const [abaPainel, setAbaPainel] = useState<"perfil" | "midia" | "protocolo" | "funil" | "ia" | "utils" | "etiquetas">("perfil");
  const [abaBiblioteca, setAbaBiblioteca] = useState<AbaBiblioteca>("midia");
  const [salvandoContato, setSalvandoContato] = useState(false);

  const [etiquetasWorkspace, setEtiquetasWorkspace] = useState<Etiqueta[]>([]);
  // 🆕 Mapa de etiquetas por atendimento — usado pra mostrar tags coloridas na lista
  // Formato: { [atendimentoId]: [etiquetaId1, etiquetaId2, ...] }
  // Carregado uma vez quando o workspace carrega + recarregado quando muda alguma coisa
  const [etiquetasPorAtendimento, setEtiquetasPorAtendimento] = useState<Record<number, number[]>>({});
  const [etiquetasAtendimento, setEtiquetasAtendimento] = useState<number[]>([]);

  const [filtroFila, setFiltroFila] = useState("todas");
  const [filtroAtendente, setFiltroAtendente] = useState("todos");
  const [filtroEtiqueta, setFiltroEtiqueta] = useState("todas");

  // 🆕 ═══════════════════════════════════════════════════════════════════════
  // ENCERRAR ATENDIMENTOS ANTIGOS — limpa pendentes que ninguém respondeu há X dias
  // ═══════════════════════════════════════════════════════════════════════
  // Por que existe: a aba "Aguardando" acumula leads que ninguém respondeu.
  // Em workspaces com muitos leads/dia (50-200), em uma semana já tem milhar
  // de atendimentos pendentes que nunca vão ser respondidos (o cliente desistiu,
  // era spam, era duplicado, etc). Sem limpeza, a lista cresce indefinidamente.
  //
  // O botão dispara um modal onde o user escolhe a antiguidade (1/2/3/7 dias)
  // e confirma. Faz UPDATE em massa: status=resolvido + insere mensagem do sistema
  // explicando que foi encerrado por inatividade.
  const [showEncerrarAntigos, setShowEncerrarAntigos] = useState(false);
  const [diasAntiguidade, setDiasAntiguidade] = useState<1 | 2 | 3 | 7>(2);
  const [encerrandoAntigos, setEncerrandoAntigos] = useState(false);

  // 🆕 Contagens reais vindas DO BANCO (não do array em memória).
  // Por que: o array de atendimentos tem limite de 1000 do Supabase. Em workspaces
  // com muito acúmulo (ex: 5000+ pendentes), o array só vê os 1000 mais recentes —
  // e a função "contar antigos" filtrando esse array daria 0 mesmo tendo milhares
  // antigos no banco. Esse state guarda a contagem REAL por antiguidade.
  const [pendentesAntigosCount, setPendentesAntigosCount] = useState<{ [dias: number]: number }>({ 1: 0, 2: 0, 3: 0, 7: 0 });

  // 🎨 PALETA TECH LIGHT FIXA — alinhada com editor de fluxos e chatbot
  // Não tem mais toggle dark/light — Robert pediu visual sempre claro estilo BotConversa.
  // Mantemos `tema` como objeto pra não quebrar todas as referências espalhadas no JSX.
  const ehClaro = true; // mantido pra compat com if's existentes
  const tema = {
    sidebarBg:    "#F7FAF9",
    headerBg:     "#ffffff",
    listaItem:    "#F7FAF9",
    listaItemSel: "#FFFFFF",
    chatBg:       "#F3F6F5",
    inputBg:      "#ffffff",
    inputBgAlt:   "#F7FAF9",
    bordaSutil:   "#E6ECEA",
    bordaForte:   "#CBD5E1",
    textoForte:   "#0F172A",
    textoNormal:  "#475569",
    textoFraco:   "#94A3B8",
    bolha:        "#ffffff",
    bolhaMinha:   "#ECFDF5",
    bolhaSistema: "#fef3c7",
    accent:       "#059669",
    accentHover:  "#047857",
  };

  // 🆕 ═══════════════════════════════════════════════════════════════════════
  // FILTRO DE TEMPO — "tudo" / "sem_resposta" / "ultima_hora" / "ultimos_15min"
  // ═══════════════════════════════════════════════════════════════════════
  // - "tudo"            → comportamento atual (não filtra por tempo)
  // - "sem_resposta"    → atendimentos onde a ÚLTIMA mensagem foi do cliente (de='cliente')
  //                       e ainda não houve resposta humana/bot. Critério prático: usa
  //                       `visualizado_em` como proxy — se for null E status pendente, é não respondido.
  //                       Para precisão real, faz query adicional (deixei query async).
  // - "ultima_hora"     → atendimentos com updated_at ≥ now-1h
  // - "ultimos_15min"   → atendimentos com updated_at ≥ now-15min
  const [filtroTempo, setFiltroTempo] = useState<"tudo" | "sem_resposta" | "ultima_hora" | "ultimos_15min">("tudo");
  // 📅 Data do lead (quando o atendimento entrou): hoje, ontem, 7/30 dias ou período escolhido
  const [filtroDataLead, setFiltroDataLead] = useState<"todas" | "hoje" | "ontem" | "7d" | "30d" | "periodo">("todas");
  const [dataLeadDe, setDataLeadDe] = useState("");
  const [dataLeadAte, setDataLeadAte] = useState("");

  // 🆕 ═══════════════════════════════════════════════════════════════════════
  // BOTÃO ATUALIZAR — feedback visual de carregamento
  // ═══════════════════════════════════════════════════════════════════════
  // Antes só chamava fetchAtendimentos sem feedback, dava sensação que não funcionava.
  // Agora: estado `atualizando` controla animação de spin do emoji 🔄, e a função
  // `atualizarManual` recarrega TUDO: lista de atendimentos + histórico do chat ativo +
  // canais e usuários (caso tenham mudado).
  const [atualizando, setAtualizando] = useState(false);

  // ═══════════════════════════════════════════════════════════════════════
  // 💬 RESPONDER / EDITAR MENSAGEM
  // ═══════════════════════════════════════════════════════════════════════
  // respondendoMsg: msg que está sendo respondida. Quando setada, banner aparece
  //                 acima do input. WhatsApp recebe a referência nativa da mensagem.
  // editandoMsg:    mensagem editada no WhatsApp Web. O histórico só muda depois
  //                 que o servidor confirma a edição nativa.
  // hoverMsgIdx:    índice da msg sob hover — controla aparição do botão ⋮.
  // menuMsgIdx:     índice da msg com menu aberto.
  type MensagemHist = typeof historico extends Array<infer T> ? T : never;
  const [respondendoMsg, setRespondendoMsg] = useState<any | null>(null);
  const [editandoMsg, setEditandoMsg] = useState<any | null>(null);
  const [hoverMsgIdx, setHoverMsgIdx] = useState<number | null>(null);
  const [menuMsgIdx, setMenuMsgIdx] = useState<number | null>(null);
  const [apagandoMsgId, setApagandoMsgId] = useState<number | null>(null);

  const marcarParaResponder = (msg: any) => {
    setRespondendoMsg(msg);
    setEditandoMsg(null);
    setMenuMsgIdx(null);
  };

  const marcarParaEditar = (msg: any) => {
    setEditandoMsg(msg);
    setRespondendoMsg(null);
    // Tira o cabeçalho "*Nome*\n" do início (se tiver) pra editar só o conteúdo real
    const textoSemCabecalho = String(msg.mensagem || "").replace(/^↪️ \*[^*]+\*: "[\s\S]+?"\n\n/, "").replace(/^\*[^*]+\*\n/, "");
    // Tira marcador "*(editado)*" se já tiver (evita ficar concatenando)
    const textoLimpo = textoSemCabecalho.replace(/\s*\*\(editado\)\*\s*$/, "");
    setMensagem(textoLimpo);
    setMenuMsgIdx(null);
  };

  const cancelarRespostaOuEdicao = () => {
    if (editandoMsg) setMensagem("");
    setRespondendoMsg(null);
    setEditandoMsg(null);
  };

  // Helper: pode editar? (só msgs próprias do atendente, enviadas há < 15min)
  const podeEditarMsg = (msg: any): boolean => {
    if (!msg || msg.de === "cliente" || msg.de === "bot" || msg.de === "sistema") return false;
    if (!msg.id || !msg.provider_message_id) return false;
    const canalMensagem = canais.find(c => Number(c.id) === Number(msg.canal_id || atendimentoAtivo?.canal_id));
    if (canalMensagem?.tipo !== "webjs") return false;
    if (/^\[(?:img|image|audio|video|file|document):/i.test(String(msg.mensagem || ""))) return false;
    if (!msg.created_at) return false;
    const idade = Date.now() - new Date(msg.created_at).getTime();
    return idade < 15 * 60 * 1000; // 15 minutos
  };


  // ═══════════════════════════════════════════════════════════════════════
  // Substitui os alert() nativos do browser (que mostram "app.wolfgyn.com.br diz...")
  // por toasts bonitos no canto da tela. Mais profissional pro cliente final ver.
  type ToastTipo = "sucesso" | "erro" | "aviso" | "info";
  type Toast = { id: number; msg: string; tipo: ToastTipo; subMsg?: string };
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastIdRef = useRef(0);

  const notify = (msg: string, tipo: ToastTipo = "info", subMsg?: string) => {
    const id = ++toastIdRef.current;
    setToasts(prev => [...prev, { id, msg, tipo, subMsg }]);
    // Toast some sozinho depois de X segundos (erros ficam mais tempo)
    const duracao = tipo === "erro" ? 6000 : tipo === "aviso" ? 5000 : 3500;
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, duracao);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // 🌐 TRADUTOR DE ERROS TÉCNICOS → MENSAGEM AMIGÁVEL EM PT-BR
  // ═══════════════════════════════════════════════════════════════════════
  // Recebe a string crua do erro (axios, fetch, supabase, Meta API) e devolve
  // algo que cliente entenda. Se não casar com nenhum padrão, devolve a string
  // original (mas sanitizada — sem stack trace nem JSON).
  const traduzirErro = (err: any): string => {
    if (!err) return "Erro desconhecido. Tente novamente.";
    let msg = typeof err === "string" ? err : (err.message || err.error || JSON.stringify(err));
    // Trava de atribuição: a mensagem do servidor já diz com quem o lead está.
    const textoAtribuicao = String(msg);
    const posAtribuicao = textoAtribuicao.indexOf("Este atendimento ");
    if (posAtribuicao >= 0 && /^Este atendimento (está|ainda|não)/.test(textoAtribuicao.slice(posAtribuicao))) return textoAtribuicao.slice(posAtribuicao).split("\n")[0].replace(/["}\]]+$/, "");
    msg = String(msg).toLowerCase();

    // WhatsApp WebJS / Chromium zumbi
    if (msg.includes("canal webjs desconectado") || msg.includes("client not ready")) {
      return "WhatsApp desconectado — reconecte o canal em Conexões.";
    }
    if (msg.includes("detached frame") || msg.includes("session closed") || msg.includes("target closed")) {
      return "WhatsApp travou momentaneamente. Tente novamente em ~20 segundos.";
    }
    if (msg.includes("protocoltimeout") || msg.includes("execution context was destroyed")) {
      return "WhatsApp lento agora. Tente novamente em alguns instantes.";
    }

    // Meta API (Facebook/Instagram/WABA) — códigos comuns
    if (msg.includes("(#100)") || msg.includes("formato não aceito") || msg.includes("attachment")) {
      return "Formato de arquivo não aceito pela Meta. Use PDF, imagem, vídeo ou áudio.";
    }
    if (msg.includes("(#190)") || msg.includes("oauthexception") || msg.includes("access token")) {
      return "Token do Facebook expirou. Reconecte o canal em Conexões.";
    }
    if (msg.includes("(#10)") || msg.includes("permission")) {
      return "Permissão negada pela Meta. Verifique as configurações do canal.";
    }
    if (msg.includes("(#131047)") || msg.includes("re-engagement") || msg.includes("24 hour")) {
      return "A Meta recusou: janela de conversa expirada. Envie um template aprovado.";
    }
    if (msg.includes("(#131056)") || msg.includes("blocked")) {
      return "Cliente bloqueou mensagens neste número.";
    }
    if (msg.includes("(#131051)") || msg.includes("message type")) {
      return "Tipo de mensagem não suportado pelo canal.";
    }

    // HTTP genérico
    if (msg.includes("vps 500") || msg.includes("internal server error") || msg.includes("status 500")) {
      return "Erro no servidor. Tente novamente em alguns instantes.";
    }
    if (msg.includes("503") || msg.includes("service unavailable")) {
      return "Servidor temporariamente indisponível. Tente novamente.";
    }
    if (msg.includes("504") || msg.includes("gateway timeout") || msg.includes("timeout")) {
      return "Servidor demorou pra responder. Tente novamente.";
    }
    if (msg.includes("401") || msg.includes("unauthorized")) {
      return "Sessão expirada. Faça login novamente.";
    }
    if (msg.includes("403") || msg.includes("forbidden")) {
      return "Você não tem permissão para esta ação.";
    }
    if (msg.includes("404") || msg.includes("not found")) {
      return "Recurso não encontrado.";
    }
    if (msg.includes("network") || msg.includes("failed to fetch") || msg.includes("fetch failed") || msg.includes("err_internet")) {
      return "Falha de conexão. Verifique sua internet.";
    }

    // Permissões do navegador
    if (msg.includes("microfone") || msg.includes("microphone") || msg.includes("permission denied")) {
      return "Não foi possível acessar o microfone. Verifique as permissões do navegador.";
    }
    if (msg.includes("popup") || msg.includes("blocked")) {
      return "Pop-up bloqueado pelo navegador. Permita pop-ups deste site.";
    }

    // Default: devolve a mensagem original limpa (sem JSON, sem stack)
    const original = typeof err === "string" ? err : (err.message || err.error || "Erro desconhecido");
    // Tira JSON cru, status codes, prefixos técnicos
    return String(original)
      .replace(/VPS \d+: /, "")
      .replace(/^.*"error":"([^"]+)".*$/, "$1")
      .replace(/^\{.*\}$/, "Erro desconhecido. Tente novamente.")
      .slice(0, 200);
  };

  const IS = { width: "100%", background: "#ffffff", border: "1px solid #E6ECEA", borderRadius: 8, padding: "10px 14px", color: "#0F172A", fontSize: 13, boxSizing: "border-box" as const };
  const inputSm = { ...IS, padding: "7px 10px", fontSize: 12 };

  // 🆕 ═══════════════════════════════════════════════════════════════════
  // RESPOSTAS RÁPIDAS — buscadas do banco (tabela respostas_rapidas)
  // ═══════════════════════════════════════════════════════════════════════
  // 🔄 v2: Removido fallback hardcoded que confundia ("/oi", "/planos", etc).
  //   Quando workspace tinha respostas no banco mas a query falhava silenciosamente
  //   OU rodava antes do wsKey chegar, caía no fallback e o atendente nunca via as
  //   respostas cadastradas pela empresa.
  // 👥 v2: Agora respeita o equipe_id da resposta:
  //   - equipe_id=NULL    → geral, todo mundo vê
  //   - equipe_id setado  → só atendentes daquela equipe veem
  //   - Dono/Admin (chat_todos) → vê TODAS
  // 📡 v2: Realtime — admin cria/edita/remove → atendente atualiza na hora.
  const [respostasRapidasDB, setRespostasRapidasDB] = useState<{ atalho: string; mensagem: string; equipe_id?: string | null; midia_url?: string | null; midia_nome?: string | null }[]>([]);
  // 👥 Equipes que o atendente pertence (pra filtrar respostas)
  const [equipesDoUser, setEquipesDoUser] = useState<string[]>([]);

  // 🔒 Mesma fórmula de chave usada no RespostasRapidasSection — multi-tenant consistente
  useEffect(() => {
    const wsKey = workspace?.username || workspace?.id?.toString() || wsId;
    if (!wsKey) return;

    const fetchRespostas = async () => {
      try {
        const { data, error } = await supabase
          .from("respostas_rapidas")
          .select("atalho, mensagem, equipe_id, midia_url, midia_nome")
          .eq("workspace_id", wsKey)   // 🔒 multi-tenant
          .order("created_at", { ascending: true });
        if (error) {
          console.warn("[ChatSection] erro ao buscar respostas_rapidas:", error.message);
          setRespostasRapidasDB([]);
          return;
        }
        setRespostasRapidasDB(data || []);
      } catch (e: any) {
        console.warn("[ChatSection] exceção ao buscar respostas_rapidas:", e?.message || e);
        setRespostasRapidasDB([]);
      }
    };

    // 👥 Carrega equipes do atendente logado pra filtrar respostas por equipe
    const fetchEquipesDoUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.email) return;
      const { data: u } = await supabase
        .from("usuarios_workspace")
        .select("equipes_acesso")
        .eq("email", user.email)
        .eq("workspace_id", wsKey)    // 🔒 multi-tenant
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      setEquipesDoUser(Array.isArray(u?.equipes_acesso) ? u!.equipes_acesso : []);
    };

    fetchRespostas();
    fetchEquipesDoUser();

    // 📡 Realtime: admin cria/edita/remove → atualiza na hora
    const sub = supabase
      .channel(`respostas_rapidas_${wsKey}`)
      .on("postgres_changes",
        { event: "*", schema: "public", table: "respostas_rapidas", filter: `workspace_id=eq.${wsKey}` },
        () => fetchRespostas()
      )
      .subscribe();

    return () => { supabase.removeChannel(sub); };
  }, [workspace, wsId]);

  // 👥 Filtra respostas pela equipe do atendente:
  //    - Dono/Admin com chat_todos → vê TODAS
  //    - Senão → vê gerais (equipe_id=NULL) + as da própria equipe
  const respostasRapidas = (() => {
    const ehDonoOuAdmin = isDono || permissoes.chat_todos;
    if (ehDonoOuAdmin) return respostasRapidasDB;
    return respostasRapidasDB.filter(r => {
      if (!r.equipe_id) return true;                  // geral
      return equipesDoUser.includes(r.equipe_id);     // da minha equipe
    });
  })();

  // 🎯 ═══════════════════════════════════════════════════════════════════════
  // ETAPAS DO FUNIL CONFIGURADAS NO WORKSPACE (multi-vertical)
  // ═══════════════════════════════════════════════════════════════════════
  // Lê a MESMA config que o Funil de Vendas usa (proposta_campos_padrao_config +
  // proposta_campos_customizados → montarCamposUnificados). Acha o campo de status
  // (o salvo na config do funil em localStorage, ou por heurística), pega as opções
  // dele e classifica cada uma em ganho/perdido/pipeline. Assim a aba "Funil" do
  // contato fala a MESMA língua do Funil de Vendas. Se nada estiver configurado,
  // a aba cai no fallback fixo (Novo Lead, etc).
  const REGEX_GANHO_FUNIL = /instalad|ganho|conclu|fechad|aprovad|pago|ativ|sucesso|vendid|efetiv|finaliz|entregue/i;
  const REGEX_PERDIDO_FUNIL = /cancel|perd|recus|reprovad|inativ|desist|inadimpl/i;
  useEffect(() => {
    if (!wsId) return;
    let cancel = false;
    (async () => {
      try {
        await carregarVertical(wsId); // etapas e nomes do ramo do workspace
        const [respConfig, respCustom] = await Promise.all([
          supabase.from("proposta_campos_padrao_config").select("*").eq("workspace_id", wsId),
          supabase.from("proposta_campos_customizados").select("*").eq("workspace_id", wsId).eq("ativo", true).order("ordem", { ascending: true }),
        ]);
        const configs: ConfigCampoPadrao[] = (respConfig.data || []).map((c: any) => ({
          id: c.id, campo_slug: c.campo_slug, label_custom: c.label_custom,
          obrigatorio: c.obrigatorio, visivel: c.visivel, ordem: c.ordem,
          opcoes: Array.isArray(c.opcoes) ? c.opcoes : (typeof c.opcoes === "string" && c.opcoes ? JSON.parse(c.opcoes) : null),
          placeholder_custom: c.placeholder_custom,
        }));
        const customs: CampoCustom[] = (respCustom.data || []).map((c: any) => ({
          id: c.id, slug: c.slug, label: c.label, tipo: c.tipo,
          obrigatorio: c.obrigatorio, ordem: c.ordem,
          opcoes: Array.isArray(c.opcoes) ? c.opcoes : (typeof c.opcoes === "string" ? JSON.parse(c.opcoes) : []),
          placeholder: c.placeholder, ativo: c.ativo,
        }));
        const campos = montarCamposUnificados(configs, customs) as any[];
        let cfg: any = null;
        try { const raw = localStorage.getItem(`funil_config_v1__${wsId}`); cfg = raw ? JSON.parse(raw) : null; } catch {}
        const dropdowns = campos.filter(c => c.tipo === "dropdown" && c.visivel !== false);
        const statusField =
          (cfg?.campoStatus && campos.find(c => c.slug === cfg.campoStatus)) ||
          dropdowns.find(c => /status|situac|fase|etapa|estagio|estágio/i.test(c.slug) || /status|situac|fase|etapa/i.test(c.label)) ||
          dropdowns[0];
        const opcoes: string[] = (statusField?.opcoes || []) as string[];
        const ganho: string[] = cfg?.statusGanho || [];
        const perdido: string[] = cfg?.statusPerdido || [];
        const etapas = opcoes.map(o => {
          const tipo: "ganho" | "perdido" | "pipeline" =
            (ganho.includes(o) || (ganho.length === 0 && REGEX_GANHO_FUNIL.test(o))) ? "ganho" :
            (perdido.includes(o) || (perdido.length === 0 && REGEX_PERDIDO_FUNIL.test(o))) ? "perdido" :
            "pipeline";
          return { opcao: o, tipo };
        });
        if (!cancel) setFunilEtapas(etapas);
      } catch (e) {
        console.warn("[ChatSection] não consegui carregar etapas do funil (usa fallback fixo):", e);
      }
    })();
    return () => { cancel = true; };
  }, [wsId]);

  // 🆕 Backend wolf-meta — usado pra Instagram/Messenger (rotas /send/*)

  // 🆕 Áudio com OU sem transcrição
  //    Formato do backend: "[audio:filename]"  ou  "[audio:filename]\n📝 transcrição..."
  //    Detecta áudio só pelo PREFIXO [audio:NOME]. O que vem depois é transcrição opcional.
  const matchAudio = (txt: string) => {
    if (typeof txt !== "string") return null;
    const m = txt.match(/^\[audio:([^\]]+)\](?:\n📝\s*([\s\S]+))?$/);
    return m ? { filename: m[1], transcricao: m[2] || null } : null;
  };
  const isAudioMsg = (txt: string) => matchAudio(txt) !== null;
  const audioFilename = (txt: string) => matchAudio(txt)?.filename || "";
  const audioTranscricao = (txt: string) => matchAudio(txt)?.transcricao || null;

  // 🔔 ═══════════════════════════════════════════════════════════════════════════
  // FUNÇÕES DE NOTIFICAÇÃO SONORA
  // ═══════════════════════════════════════════════════════════════════════════
  // Cria/recupera o AudioContext (browser limita - precisa ser criado após user interaction).
  // Usado tanto pro som de chat NOVO quanto de mensagem em chat existente.
  const getAudioCtx = (): AudioContext | null => {
    if (typeof window === "undefined") return null;
    if (!audioCtxRef.current) {
      try {
        // @ts-ignore — webkitAudioContext pra Safari
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        if (!Ctx) return null;
        audioCtxRef.current = new Ctx();
      } catch { return null; }
    }
    // 🔓 AUTOPLAY POLICY: navegadores criam o AudioContext em estado "suspended" se o user
    // ainda não interagiu com a página. Aqui forçamos o resume() — funciona depois do
    // primeiro clique em qualquer botão da página. Sem isso, o som NUNCA toca.
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  // 🆕 ═══════════════════════════════════════════════════════════════════
  // BUSCA POR MENSAGEM — dispara query no banco quando user digita 3+ chars
  // ═══════════════════════════════════════════════════════════════════════
  // Comportamento:
  //   - Busca SÓ em mensagens (deixa nome/número pra busca client-side)
  //   - Debounce de 500ms (espera user parar de digitar)
  //   - Cache: se repete a mesma busca, reusa resultado
  //   - Limit 200 atendimentos pra não estourar memória
  //   - Loading visual quando tá buscando (buscandoMsgs)
  useEffect(() => {
    if (!wsId) return;

    // Busca curta ou vazia = limpa o filtro de mensagens
    const buscaTrim = busca.trim();
    if (buscaTrim.length < 3) {
      setAtendimentosComMatch(null);
      setBuscandoMsgs(false);
      return;
    }

    // Cache hit
    const cacheKey = `${wsId}::${buscaTrim.toLowerCase()}`;
    const cached = cacheBuscaRef.current.get(cacheKey);
    if (cached) {
      setAtendimentosComMatch(cached);
      setBuscandoMsgs(false);
      return;
    }

    // Debounce — espera 500ms sem digitar antes de buscar
    setBuscandoMsgs(true);
    const timeoutId = setTimeout(async () => {
      try {
        // 🆕 Escapa caracteres especiais do ILIKE: % e _ são curingas no Postgres.
        const buscaEscapada = buscaTrim.replace(/[\\%_]/g, "\\$&");

        // Query: busca mensagens cujo texto contenha a busca.
        // ⚠️ FIX: tabela mensagens NÃO tem atendimento_id — relação é só por numero+canal_id.
        // Multi-tenant (workspace_id obrigatório) + ILIKE pra busca case-insensitive.
        console.log(`🔍 [Busca] Procurando "${buscaTrim}" em mensagens do workspace ${wsId}`);
        const { data, error } = await supabase
          .from("mensagens")
          .select("numero, canal_id, mensagem")
          .eq("workspace_id", wsId)
          .ilike("mensagem", `%${buscaEscapada}%`)
          .order("created_at", { ascending: false })
          .limit(1000);

        if (error) {
          console.error("❌ [Busca] Erro:", error);
          setAtendimentosComMatch(new Set());
        } else {
          console.log(`🔍 [Busca] ${(data || []).length} mensagem(ns) bate(m) com "${buscaTrim}"`);
          if ((data || []).length > 0) {
            // Loga as 3 primeiras pra debug
            (data || []).slice(0, 3).forEach((m: any) => {
              console.log(`   → numero=${m.numero} canal=${m.canal_id} msg="${String(m.mensagem || "").slice(0, 60)}"`);
            });
          }
          // 🆕 Junta numero + canal_id pra montar chave única
          //    (mesmo número em canais diferentes é atendimento diferente)
          const matches = new Set<string>();
          (data || []).forEach((m: any) => {
            if (m.numero) {
              matches.add(`num:${m.numero}`);
              if (m.canal_id) matches.add(`numcanal:${m.numero}:${m.canal_id}`);
            }
          });

          // Salva no cache (max 20 entradas pra não vazar memória)
          if (cacheBuscaRef.current.size > 20) {
            const firstKey = cacheBuscaRef.current.keys().next().value;
            if (firstKey) cacheBuscaRef.current.delete(firstKey);
          }
          cacheBuscaRef.current.set(cacheKey, matches);

          setAtendimentosComMatch(matches);
        }
      } catch (e) {
        console.error("Erro inesperado na busca:", e);
        setAtendimentosComMatch(new Set());
      } finally {
        setBuscandoMsgs(false);
      }
    }, 500);

    // Cancela busca pendente se user continuar digitando
    return () => clearTimeout(timeoutId);
  }, [busca, wsId]);

  // 🔓 Listener global: na primeira interação do user com a página (clique/tecla/touch),
  // força resume do AudioContext. Garante que o som funcione mesmo se o user nunca clicou
  // num botão que chame getAudioCtx antes da primeira mensagem chegar.
  useEffect(() => {
    const desbloquear = () => {
      const ctx = getAudioCtx();
      if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
    };
    window.addEventListener("click", desbloquear, { once: true });
    window.addEventListener("keydown", desbloquear, { once: true });
    window.addEventListener("touchstart", desbloquear, { once: true });
    return () => {
      window.removeEventListener("click", desbloquear);
      window.removeEventListener("keydown", desbloquear);
      window.removeEventListener("touchstart", desbloquear);
    };
  }, []);

  // Toca som tipo "ding-DONG" — 2 tons em sequência. Usado pra ATENDIMENTO NOVO (chat inédito).
  // Mais alto e perceptível pra atendente nunca perder.
  const tocarSomChatNovo = () => {
    if (!somAtivoRef.current) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      // Tom 1: 880Hz (A5) — agudo e atencional
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.frequency.value = 880;
      osc1.type = "sine";
      gain1.gain.setValueAtTime(0, ctx.currentTime);
      gain1.gain.linearRampToValueAtTime(0.25, ctx.currentTime + 0.02);
      gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
      osc1.connect(gain1).connect(ctx.destination);
      osc1.start(ctx.currentTime);
      osc1.stop(ctx.currentTime + 0.2);

      // Tom 2: 1320Hz (E6) — mais agudo, dá a sensação "ding-DONG"
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.frequency.value = 1320;
      osc2.type = "sine";
      gain2.gain.setValueAtTime(0, ctx.currentTime + 0.18);
      gain2.gain.linearRampToValueAtTime(0.28, ctx.currentTime + 0.20);
      gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
      osc2.connect(gain2).connect(ctx.destination);
      osc2.start(ctx.currentTime + 0.18);
      osc2.stop(ctx.currentTime + 0.45);
    } catch (e) { console.warn("Erro ao tocar som de chat novo:", e); }
  };

  // Toca som tipo "ding" curto — 1 tom só, suave. Usado pra MENSAGEM em chat existente.
  // Mais discreto pra não cansar o atendente que recebe muitas msgs.
  const tocarSomMsgExistente = () => {
    if (!somAtivoRef.current) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 660; // E5 — médio, suave
      osc.type = "sine";
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.20);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.22);
    } catch (e) { console.warn("Erro ao tocar som de msg existente:", e); }
  };

  // Carrega preferência de som do localStorage no mount
  // Chave por usuário pra cada atendente ter sua própria configuração
  useEffect(() => {
    if (typeof window === "undefined" || !user?.email) return;
    try {
      const key = `wolf_som_ativo_${user.email}`;
      const saved = localStorage.getItem(key);
      // Default = true (ligado). Só desativa se EXPLICITAMENTE salvou "false".
      if (saved === "false") setSomAtivo(false);
      else setSomAtivo(true);
    } catch {}
  }, [user?.email]);

  // 📲 Push: notificação no aparelho mesmo com o navegador fechado
  const [pushEstado, setPushEstado] = useState<EstadoPush>("indisponivel");
  useEffect(() => {
    if (!wsId) return;
    estadoPush().then((e) => { setPushEstado(e); if (e === "ativo") void renovarPush(wsId); }).catch(() => {});
  }, [wsId]);
  const alternarPush = async () => {
    if (!wsId) return;
    try {
      if (pushEstado === "ativo") {
        if (confirm("Desligar as notificações de novas mensagens neste aparelho?")) setPushEstado(await desativarPush(wsId));
        return;
      }
      const e = await ativarPush(wsId);
      setPushEstado(e);
      if (e === "ativo") alert("Pronto! Este aparelho vai avisar de novas mensagens e novos leads, mesmo com o navegador fechado. 🔔");
      else if (e === "iphone_instalar") alert("No iPhone, as notificações só funcionam com o Wolf na tela inicial:\n\n1. No Safari, toque em Compartilhar (quadrado com a seta)\n2. Toque em \"Adicionar à Tela de Início\"\n3. Abra o Wolf pelo ícone novo e toque em 📲 Notificar de novo.");
      else if (e === "bloqueado") alert("As notificações estão bloqueadas para este site. Libere nas configurações do navegador (cadeado ao lado do endereço → Notificações → Permitir) e tente de novo.");
      else if (e === "indisponivel") alert("Este navegador não aceita notificações. No celular, use o Chrome (Android) ou o Safari com o Wolf na tela inicial (iPhone).");
    } catch (err: any) { alert("Não foi possível ativar as notificações: " + (err?.message || err)); }
  };

  // Toggle do som — também salva no localStorage
  const toggleSom = () => {
    setSomAtivo(prev => {
      const novo = !prev;
      try {
        if (user?.email) {
          localStorage.setItem(`wolf_som_ativo_${user.email}`, String(novo));
        }
      } catch {}
      return novo;
    });
  };
  // ═══════════════════════════════════════════════════════════════════════════

  const pareceBase64MidiaBruta = (valor: unknown): boolean => {
    const texto = typeof valor === "string" ? valor.trim() : "";
    if (!texto) return false;
    if (/^data:(?:image|video|audio|application)\/[\w.+-]+;base64,/i.test(texto)) return true;

    const prefixos = ["/9j/", "iVBORw0KGgo", "R0lGOD", "UklGR"];
    return prefixos.some((prefixo) => {
      const indice = texto.indexOf(prefixo);
      if (indice < 0) return false;
      const candidato = texto.slice(indice).replace(/\s+/g, "");
      return candidato.length >= 512 && /^[A-Za-z0-9+/]+={0,2}$/.test(candidato);
    });
  };

  const placeholderBase64Midia = "⚠️ Mídia recebida, mas este registro antigo foi salvo em formato inválido.";
  // 🆕 Parsers de mídia nova (img/video/file) — formato: "[tipo:filename]" ou "[tipo:filename]\nlegenda"
  const parseMidia = (txt: string): { tipo: "img" | "video" | "file" | null; filename: string; legenda: string } => {
    if (typeof txt !== "string") return { tipo: null, filename: "", legenda: "" };
    const match = txt.match(/^\[(img|video|file):([^\]]+)\](\n([\s\S]*))?$/);
    if (!match) return { tipo: null, filename: "", legenda: "" };
    return {
      tipo: match[1] as "img" | "video" | "file",
      filename: match[2],
      legenda: pareceBase64MidiaBruta(match[4] || "") ? "" : (match[4] || "")
    };
  };

  // Ícone baseado na extensão do arquivo (pra tipo=file)
  const iconePorExtensao = (filename: string): string => {
    const ext = (filename.split(".").pop() || "").toLowerCase();
    if (["pdf"].includes(ext)) return "📕";
    if (["xls", "xlsx", "csv"].includes(ext)) return "📊";
    if (["doc", "docx", "rtf"].includes(ext)) return "📄";
    if (["ppt", "pptx"].includes(ext)) return "📽️";
    if (["zip", "rar", "7z"].includes(ext)) return "🗜️";
    if (["txt"].includes(ext)) return "📝";
    return "📎";
  };
  // 🆕 URL pública de mídia — detecta canal pra usar a base certa.
  // - Canais Wolf Meta (tipo='meta'/'instagram'/'messenger') → ${META_BASE}/midia/<filename>
  // - Canais WhatsApp (tipo='webjs'/'waba') → ${WA_BASE}/audios/<filename>
  // O nome `audioUrl` foi mantido pra não quebrar chamadas existentes.
  const audioUrl = (filename: string, canalId?: number | string | null) => {
    if (canalId !== undefined && canalId !== null) {
      const canal = canais.find(c => String(c.id) === String(canalId));
      const tipo = canal?.tipo;
      if (tipo === "meta" || tipo === "instagram" || tipo === "messenger") {
        return `/api/meta?rota=midia&filename=${encodeURIComponent(filename)}&workspaceId=${encodeURIComponent(wsId || "")}`;
      }
    }
    return `/api/whatsapp-media?filename=${encodeURIComponent(filename)}&workspaceId=${encodeURIComponent(wsId || "")}`;
  };

  const wa = async (rota: string, body?: object) => {
    if (body !== undefined) {
      const resp = await fetch(`/api/whatsapp?rota=${rota}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return resp.json();
    }
    const resp = await fetch(`/api/whatsapp?rota=${rota}`);
    return resp.json();
  };

  const apagarMensagemParaTodos = async (msg: Mensagem) => {
    setMenuMsgIdx(null);
    if (!msg.id) {
      notify("N\u00e3o foi poss\u00edvel identificar esta mensagem.", "aviso");
      return;
    }

    const canalId = Number(msg.canal_id || atendimentoAtivo?.canal_id || 0);
    const tipoCanal = canais.find(c => Number(c.id) === canalId)?.tipo;
    if (tipoCanal !== "webjs") {
      notify("A API oficial da Meta n\u00e3o permite apagar uma mensagem j\u00e1 enviada para todos.", "aviso", "A op\u00e7\u00e3o funciona em canais conectados pelo WhatsApp Web.");
      return;
    }
    if (!msg.provider_message_id) {
      notify("Esta mensagem antiga n\u00e3o possui o identificador necess\u00e1rio para apagar para todos.", "aviso");
      return;
    }
    if (!window.confirm("Apagar esta mensagem para todos no WhatsApp?")) return;

    setApagandoMsgId(msg.id);
    try {
      const resposta = await wa("apagar-mensagem", { mensagemId: msg.id, canalId, workspaceId: wsId });
      if (!resposta?.success) throw new Error(resposta?.error || "N\u00e3o foi poss\u00edvel apagar a mensagem.");
      setHistorico(atual => atual.map(item => item.id === msg.id ? { ...item, mensagem: "[Mensagem apagada]" } : item));
      notify("Mensagem apagada para todos.", "sucesso");
    } catch (error: any) {
      notify(error?.message || "N\u00e3o foi poss\u00edvel apagar a mensagem.", "erro");
    } finally {
      setApagandoMsgId(null);
    }
  };

  const nomeDoAtendente = (emailOrBot: string): string => {
    if (!emailOrBot) return "—";
    if (emailOrBot === "BOT") return "BOT";
    if (emailOrBot === "sistema") return "Sistema";
    const u = usuariosWs.find(u => u.email?.toLowerCase() === emailOrBot.toLowerCase());
    if (u?.nome) return u.nome;
    return emailOrBot.split("@")[0];
  };

  const nomeDoCanal = (canalId?: number, origem?: string | null): string => {
    if (!canalId) return "—";
    const c = canais.find(ch => ch.id === canalId);
    if (!c) return `Canal ${canalId}`;
    // 🆕 Canal Meta: mostra "Instagram" ou "Messenger" baseado na origem
    if (c.tipo === "meta" && origem === "instagram") return "Instagram";
    if (c.tipo === "meta" && origem === "messenger") return "Messenger";
    if (c.tipo === "instagram") return "Instagram";
    if (c.tipo === "messenger") return "Messenger";
    return c.nome;
  };

  const iconeCanal = (canalId?: number, origem?: string | null): string => {
    if (!canalId) return "📱";
    const c = canais.find(ch => ch.id === canalId);
    if (!c) return "📱";
    // 🆕 Canal Meta: ícone baseado em origem
    if (c.tipo === "meta" && origem === "instagram") return "📷";
    if (c.tipo === "meta" && origem === "messenger") return "💬";
    if (c.tipo === "instagram") return "📷";
    if (c.tipo === "messenger") return "💬";
    if (c.tipo === "waba") return "🔗";
    if (c.tipo === "meta") return "📲"; // canal meta sem origem ainda
    return "📱";
  };

  const fetchCanais = async () => {
    if (!wsId) return;
    const { data } = await supabase.from("conexoes").select("id, nome, tipo, modulos").eq("workspace_id", wsId);
    const lista = (data || []) as CanalInfo[];
    canaisExclusivosValidacaoRef.current = new Set(
      lista
        .filter(c => Array.isArray(c.modulos) && c.modulos.includes("validacao_numeros"))
        .map(c => Number(c.id))
    );
    // Canal de consulta não aparece como canal de atendimento no chat.
    setCanais(lista.filter(c => !canaisExclusivosValidacaoRef.current.has(Number(c.id))));
  };

  // 🆕 LIMITE DE ATENDIMENTOS NÃO RESOLVIDOS — quando o workspace tem mais que LIMITE_ATIVOS
  // atendimentos não-resolvidos, a gente auto-resolve os mais antigos pra manter o banco
  // enxuto (e o frontend rápido). Configurado pra 5000.
  // Definido fora da função pra ficar fácil de ajustar no futuro.
  const LIMITE_ATIVOS = 5000;

  // 🆕 Auto-limpeza: chamada ao fim do fetchAtendimentos.
  // Se total de não-resolvidos > LIMITE_ATIVOS, resolve os excedentes (mais antigos por updated_at).
  // Insere mensagem de sistema explicando.
  // Roda ASYNC e em background — não bloqueia a UI.
  const autoLimparExcedentes = async () => {
    if (!wsId) return;
    try {
      // Conta total de não-resolvidos
      const { count } = await supabase
        .from("atendimentos")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", wsId)
        .neq("status", "resolvido");

      const total = count || 0;
      if (total <= LIMITE_ATIVOS) return; // dentro do limite, nada a fazer

      const excedentes = total - LIMITE_ATIVOS;
      console.log(`🧹 Auto-limpeza: ${total} não-resolvidos > ${LIMITE_ATIVOS}, resolvendo os ${excedentes} mais antigos`);

      // Pega os mais antigos (updated_at ASC) — usa range pra trazer só os excedentes
      // Pra ser seguro: nunca processa mais que 1000 por vez (se passou muito do limite, faz aos poucos)
      const qtdAResolver = Math.min(excedentes, 1000);
      const { data: alvos } = await supabase
        .from("atendimentos")
        .select("id, numero, canal_id")
        .eq("workspace_id", wsId)
        .neq("status", "resolvido")
        .order("updated_at", { ascending: true, nullsFirst: true })
        .limit(qtdAResolver);

      if (!alvos || alvos.length === 0) return;

      // Resolve em batch
      const ids = alvos.map(a => a.id);
      const LOTE = 200;
      for (let i = 0; i < ids.length; i += LOTE) {
        const lote = ids.slice(i, i + LOTE);
        await supabase.from("atendimentos").update({ status: "resolvido" })
          .in("id", lote)
          .eq("workspace_id", wsId);
      }

      // Insere mensagens de sistema explicando
      const mensagensSistema = alvos.map(a => ({
        numero: a.numero,
        mensagem: `Atendimento encerrado automaticamente — limite de ${LIMITE_ATIVOS} atendimentos ativos atingido (workspace mantém os mais recentes)`,
        de: "sistema",
        workspace_id: wsId,
        canal_id: a.canal_id || null,
      }));
      for (let i = 0; i < mensagensSistema.length; i += LOTE) {
        const lote = mensagensSistema.slice(i, i + LOTE);
        await supabase.from("mensagens").insert(lote);
      }

      console.log(`✅ Auto-limpeza concluída: ${alvos.length} atendimento(s) resolvidos`);
    } catch (e) {
      console.error("❌ Erro na auto-limpeza:", e);
      // não mostra alert pro user — é processo de manutenção em background
    }
  };

  // ⚡ Desempenho: antes, a cada 5s e a cada mudança em qualquer atendimento, cada
  // tela de chat baixava TODOS os atendimentos do workspace (até 5000, ~700 KB por
  // 1000). Quando uma carga demorava mais que 5s, as cargas se empilhavam e o chat
  // inteiro ficava lento. Agora: uma carga por vez (as chamadas no meio se juntam
  // numa só), carga completa no máximo a cada 60s e, entre elas, só os
  // atendimentos alterados (updated_at recente) são buscados e mesclados.
  const cacheAtendimentosRef = useRef<{ ws: string; lista: Atendimento[]; ultimaCompleta: number; ultimaLimpeza: number; rodando: boolean; pendente: boolean; completaPendente: boolean; esperando: (() => void)[] }>(
    { ws: "", lista: [], ultimaCompleta: 0, ultimaLimpeza: 0, rodando: false, pendente: false, completaPendente: false, esperando: [] });
  // Lista igual campo a campo → mantém a anterior e a tela não redesenha 5000 cartões à toa.
  const mesmaListaAtendimentos = (a: Atendimento[], b: Atendimento[]) => {
    if (a === b) return true;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i] as any, y = b[i] as any;
      if (x === y) continue;
      const kx = Object.keys(x), ky = Object.keys(y);
      if (kx.length !== ky.length) return false;
      for (const k of kx) if (x[k] !== y[k] && (typeof x[k] !== "object" || JSON.stringify(x[k]) !== JSON.stringify(y[k]))) return false;
    }
    return true;
  };
  const ordenarPorAtualizacao = (lista: Atendimento[]) =>
    [...lista].sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));

  const fetchAtendimentos = async (completa = false): Promise<void> => {
    if (!wsId) return;
    if (cacheAtendimentosRef.current.ws !== wsId) {
      cacheAtendimentosRef.current = { ws: wsId, lista: [], ultimaCompleta: 0, ultimaLimpeza: 0, rodando: false, pendente: false, completaPendente: false, esperando: [] };
    }
    const cache = cacheAtendimentosRef.current;
    if (cache.rodando) {
      cache.pendente = true;
      if (completa) cache.completaPendente = true;
      return new Promise<void>(resolve => { cache.esperando.push(resolve); });
    }
    cache.rodando = true;
    try {
      await carregarAtendimentos(cache, completa);
    } finally {
      cache.rodando = false;
      if (cache.pendente && cacheAtendimentosRef.current === cache) {
        const esperando = cache.esperando.splice(0);
        const repetirCompleta = cache.completaPendente;
        cache.pendente = false;
        cache.completaPendente = false;
        void fetchAtendimentos(repetirCompleta).finally(() => esperando.forEach(r => r()));
      } else {
        cache.esperando.splice(0).forEach(r => r());
      }
    }
  };

  // Aplica na hora o atendimento que chegou pelo realtime; a busca incremental confirma.
  const aplicarMudancaAtendimento = (payload: any) => {
    const cache = cacheAtendimentosRef.current;
    if (cache.ws !== wsId || !cache.lista.length) return;
    if (payload?.eventType === "DELETE") {
      const id = payload.old?.id;
      if (id !== undefined) cache.lista = cache.lista.filter(a => a.id !== id);
      return;
    }
    const novo = payload?.new as Atendimento | undefined;
    if (!novo?.id) return;
    const existe = cache.lista.some(a => a.id === novo.id);
    cache.lista = ordenarPorAtualizacao(existe ? cache.lista.map(a => a.id === novo.id ? { ...a, ...novo } : a) : [novo, ...cache.lista]);
  };

  const carregarAtendimentos = async (cache: typeof cacheAtendimentosRef.current, completa: boolean) => {
    if (indiceMensagensRef.current?.workspaceId !== wsId) {
      indiceMensagensRef.current = { workspaceId: wsId, indice: criarIndiceUltimasMensagens(supabase, wsId) };
    }
    const indiceAtual = indiceMensagensRef.current;
    if (!veTudoCanais && canaisPermissoesLoading) {
      setAtendimentos([]);
      return;
    }
    // 🆕 Paginação — Supabase corta em 1000 por query. Pra pegar até LIMITE_ATIVOS (5000),
    // faz 5 queries de 1000 em 1000 ordenadas por updated_at desc.
    // Antes só trazia 1000, então atendimentos antigos sumiam da lista mesmo estando no banco.
    const PAGE_SIZE = 1000;
    const TOTAL_LIMITE = LIMITE_ATIVOS; // 5000
    let lista: Atendimento[] = [];
    const maisRecente = cache.lista.reduce((max, a) => (a.updated_at && a.updated_at > max ? a.updated_at : max), "");
    const usarIncremental = !completa && cache.lista.length > 0 && !!maisRecente && Date.now() - cache.ultimaCompleta < 60_000;
    let incrementalOk = false;
    if (usarIncremental) {
      // Margem de 2 min cobre relógios diferentes e gravações quase simultâneas.
      const corte = new Date(Date.parse(maisRecente) - 120_000).toISOString();
      const { data: alterados, error } = await supabase.from("atendimentos").select("*")
        .eq("workspace_id", wsId)
        .gte("updated_at", corte)
        .order("updated_at", { ascending: false })
        .limit(PAGE_SIZE);
      if (!error && alterados && alterados.length < PAGE_SIZE) {
        const porId = new Map(cache.lista.map(a => [a.id, a] as const));
        (alterados as Atendimento[]).forEach(a => porId.set(a.id, { ...porId.get(a.id), ...a }));
        lista = ordenarPorAtualizacao([...porId.values()]).slice(0, TOTAL_LIMITE);
        incrementalOk = true;
      } else if (error) {
        console.warn("Busca incremental de atendimentos falhou; fazendo carga completa:", error);
      }
    }
    if (!incrementalOk) {
      let offset = 0;
      let completou = true;
      while (offset < TOTAL_LIMITE) {
        const { data: pagina, error } = await supabase.from("atendimentos").select("*")
          .eq("workspace_id", wsId)
          .order("updated_at", { ascending: false, nullsFirst: false })
          .range(offset, offset + PAGE_SIZE - 1);
        if (error) {
          console.error("Erro fetchAtendimentos paginado:", error);
          completou = false;
          break;
        }
        if (!pagina || pagina.length === 0) break; // chegou no fim
        lista = lista.concat(pagina as Atendimento[]);
        if (pagina.length < PAGE_SIZE) break; // última página tinha menos = chegou no fim
        offset += PAGE_SIZE;
      }
      if (!completou && cache.lista.length) return; // mantém a lista atual se a carga falhar no meio
      cache.ultimaCompleta = Date.now();
    }
    if (cacheAtendimentosRef.current !== cache) return;
    cache.lista = lista;

    // 🔔 DETECÇÃO DE ATENDIMENTO NOVO — pra tocar som distinto
    // Lógica: se um atendimento aparece agora mas o ID NÃO estava no Set de conhecidos,
    // é um chat novo. Toca som "ding-DONG".
    // Na PRIMEIRA carga (F5/login) ignora — só popula o Set sem tocar som.
    if (primeiraCargaAtendimentosRef.current) {
      lista.forEach(a => atendimentosConhecidosRef.current.add(a.id));
      primeiraCargaAtendimentosRef.current = false;
    } else {
      const novos = lista.filter(a => !atendimentosConhecidosRef.current.has(a.id));
      // Só toca som se tem novos E o user pode ver eles (respeita filtro de permissão)
      // Pra atendentes comuns: só toca se chat foi atribuído pra eles ou tá na fila deles
      if (novos.length > 0) {
        // Filtra novos que esse atendente vai conseguir ver
        const novosVisiveis = novos.filter(a => deveNotificarAtendimento(a, { ...contextoNotificacaoRef.current, canaisExcluidos: canaisExclusivosValidacaoRef.current }));
        if (novosVisiveis.length > 0) {
          tocarSomChatNovo();
        }
        // Adiciona os novos no Set (todos, mesmo os não visíveis — pra não tocar de novo se ficar visível depois)
        novos.forEach(a => atendimentosConhecidosRef.current.add(a.id));
      }
    }

    // 📡 TRAVA DE CANAIS — atendente só vê atendimentos dos canais que o usuário/grupo libera
    //    Dono / Super Admin / usuários com permissoes.chat_todos → veTudoCanais=true (ignora a trava)
    //    Atendentes restritos → só vê canais que estão em (usuarios_workspace.canais_acesso ∪ grupos_permissao.canais_acesso)
    // Registros antigos criados indevidamente por canais exclusivos de
    // validação também ficam fora do chat. Nada é apagado do banco.
    let listaFinal = lista.filter(a => !canaisExclusivosValidacaoRef.current.has(Number(a.canal_id)));
    if (!veTudoCanais) {
      listaFinal = canaisPermitidos
        ? listaFinal.filter(a => {
            // Atendimento sem canal_id → fica de fora (não tem como decidir, mais seguro esconder)
            if (a.canal_id === null || a.canal_id === undefined) return false;
            return canaisPermitidos.has(Number(a.canal_id));
          })
        : [];
    }

    // Mostra a lista na hora; a última mensagem de cada conversa chega logo depois (antes esperava tudo: ~20 s).
    if (listaFinal.some(a => !indiceAtual.indice.jaCarregou(a))) {
      const provisoria = indiceAtual.indice.provisorio(listaFinal);
      setAtendimentos(anterior => mesmaListaAtendimentos(anterior, provisoria) ? anterior : provisoria);
    }
    try {
      const atualizados = await indiceAtual.indice.carregar(listaFinal);
      if (indiceMensagensRef.current !== indiceAtual) return;
      setAtendimentos(anterior => mesmaListaAtendimentos(anterior, atualizados) ? anterior : atualizados);
    } catch (erro) {
      console.error("Falha ao consultar última mensagem dos atendimentos:", erro);
      if (indiceMensagensRef.current !== indiceAtual) return;
      const aplicados = indiceAtual.indice.aplicar(listaFinal);
      setAtendimentos(anterior => mesmaListaAtendimentos(anterior, aplicados) ? anterior : aplicados);
    }

    // 🆕 Dispara auto-limpeza em background (não aguarda).
    // Só dono/supervisor dispara — atendente comum não tem permissão de fazer update em massa.
    // A contagem para limpeza não precisa rodar a cada atualização: no máximo a cada 5 min.
    if ((isDono || permissoes.chat_todos) && Date.now() - cache.ultimaLimpeza > 300_000) {
      cache.ultimaLimpeza = Date.now();
      autoLimparExcedentes();
    }
  };

  // Mantem a lista sincronizada tambem quando a mensagem sai do atendente.
  // O backend atualiza updated_at ao receber do cliente, mas alguns provedores nao
  // atualizam o atendimento no envio. Sem isto, o chat so subia na resposta seguinte.
  const refletirAtividadeAtendimento = (
    alvo: { id?: number; numero: string; canalId?: number },
    resumo: string,
    instante = new Date().toISOString(),
    persistir = false,
  ) => {
    const corresponde = (a: Atendimento) => {
      if (alvo.id) return a.id === alvo.id;
      return a.numero === alvo.numero &&
        (!alvo.canalId || !a.canal_id || Number(a.canal_id) === Number(alvo.canalId));
    };
    const atualizar = (a: Atendimento): Atendimento =>
      corresponde(a) && Date.parse(instante) >= Date.parse(a.ultima_mensagem_em || a.created_at)
        ? { ...a, mensagem: resumo, ultima_mensagem_em: instante, updated_at: instante } : a;

    setAtendimentos(prev => [...prev.map(atualizar)].sort((a, b) =>
      new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime()
    ));
    setAtendimentoAtivo(prev => prev && corresponde(prev) ? atualizar(prev) : prev);

    if (persistir && alvo.id && wsId) {
      void (async () => {
        const { error } = await supabase.from("atendimentos")
          .update({ mensagem: resumo, updated_at: instante })
          .eq("id", alvo.id)
          .eq("workspace_id", wsId);
        if (error) console.warn("Nao foi possivel persistir atividade do atendimento:", error.message);
      })();
    }
  };

  const fetchHistorico = async (numero: string, canalId?: number) => {
    const sessao = sincronizadorHistoricoRef.current;
    if (sessao && sessao.workspace === String(wsId) && sessao.numero === String(numero) && sessao.canal === canalId) {
      await sessao.atualizar();
    }
  };

  // 🆕 Atualizar manualmente — chamado pelo botão 🔄 da toolbar.
  // Recarrega lista de atendimentos + histórico do chat ativo (se tiver) + canais/usuários.
  // Mostra feedback visual via state `atualizando` (animação de spin no emoji).
  // Tempo mínimo de 600ms pro feedback ser perceptível mesmo se a query for instantânea.
  const atualizarManual = async () => {
    if (atualizando) return; // evita clique duplo
    setAtualizando(true);
    const t0 = Date.now();
    try {
      const tarefas: Promise<any>[] = [fetchAtendimentos()];
      if (atendimentoAtivo) {
        tarefas.push(fetchHistorico(atendimentoAtivo.numero, atendimentoAtivo.canal_id));
      }
      await Promise.all(tarefas);
    } catch (e) {
      console.error("Erro ao atualizar:", e);
    }
    // Garante que o spin dura no mínimo 600ms (UX — pra o usuário ver que aconteceu)
    const passou = Date.now() - t0;
    if (passou < 600) await new Promise(r => setTimeout(r, 600 - passou));
    setAtualizando(false);
  };

  const fetchEtiquetasWorkspace = async () => {
    if (!wsId) return;
    const { data } = await supabase.from("etiquetas").select("*").eq("workspace_id", wsId).order("nome", { ascending: true });
    setEtiquetasWorkspace(data || []);
  };

  // 🆕 Carrega o mapa de etiquetas por atendimento DO WORKSPACE INTEIRO.
  // Por que: a lista de atendimentos precisa mostrar as tags coloridas embaixo do nome (LUANA,
  // VENDAS, VIVO, etc). Antes a gente só carregava as etiquetas do atendimento ATIVO (quando
  // abria), então a lista nunca conseguia mostrar.
  // 
  // Estratégia: como atendimento_etiquetas pode ter milhares de linhas em workspaces grandes,
  // a gente filtra por atendimentos do workspace via .in() em batches. Os atendimentos já
  // foram carregados (até 5000) então o array `atendimentos` é a fonte certa.
  const fetchEtiquetasPorAtendimento = async () => {
    if (!wsId || atendimentos.length === 0) return;
    try {
      // Pega os IDs em batches de 500 pra evitar URL muito longa
      const ids = atendimentos.map(a => a.id);
      const LOTE = 500;
      const mapa: Record<number, number[]> = {};
      for (let i = 0; i < ids.length; i += LOTE) {
        const lote = ids.slice(i, i + LOTE);
        const { data } = await supabase
          .from("atendimento_etiquetas")
          .select("atendimento_id, etiqueta_id")
          .in("atendimento_id", lote);
        (data || []).forEach(rel => {
          if (!mapa[rel.atendimento_id]) mapa[rel.atendimento_id] = [];
          mapa[rel.atendimento_id].push(rel.etiqueta_id);
        });
      }
      setEtiquetasPorAtendimento(mapa);
    } catch (e) {
      console.error("Erro ao carregar mapa de etiquetas:", e);
    }
  };

  const fetchEtiquetasAtendimento = async (atendimentoId: number) => {
    const { data } = await supabase.from("atendimento_etiquetas").select("etiqueta_id").eq("atendimento_id", atendimentoId);
    setEtiquetasAtendimento((data || []).map(d => d.etiqueta_id));
  };

  const fetchUsuariosWorkspace = async () => {
    if (!wsId) return;
    const subs: UsuarioWs[] = [];
    // 🆕 Traz fila também — necessário pra regra de visibilidade multi-fila funcionar.
    // Frontend filtra atendimento por: usuario.fila contém a fila do atendimento (CSV).
    const { data } = await supabase.from("usuarios_workspace").select("email, nome, fila").eq("workspace_id", wsId);
    if (data) subs.push(...data);
    if (workspace?.owner_email) {
      const ehProprioDono = user?.email?.toLowerCase() === workspace.owner_email.toLowerCase();
      const nomePessoalDono = ehProprioDono
        ? String(user?.user_metadata?.nome || "").trim()
        : "";
      subs.push({
        email: workspace.owner_email,
        // Nome da pessoa assina a mensagem; workspace.nome continua sendo o nome da empresa.
        nome: nomePessoalDono || workspace.nome || "Dono",
      });
    }
    setUsuariosWs(subs);
    if (user?.email) {
      const eu = subs.find(s => s.email?.toLowerCase() === user.email?.toLowerCase());
      if (eu?.nome) setMeuNome(eu.nome);
      else setMeuNome(user.email.split("@")[0]);
    }
  };

  const toggleEtiqueta = async (etiquetaId: number) => {
    if (!atendimentoAtivo) return;
    const jaTem = etiquetasAtendimento.includes(etiquetaId);
    setSalvandoContato(true);
    try {
      if (jaTem) {
        await supabase.from("atendimento_etiquetas").delete().eq("atendimento_id", atendimentoAtivo.id).eq("etiqueta_id", etiquetaId);
        setEtiquetasAtendimento(prev => prev.filter(id => id !== etiquetaId));
        // 🔧 FIX: atualiza mapa da lista lateral imediatamente (sem esperar realtime)
        setEtiquetasPorAtendimento(prev => ({
          ...prev,
          [atendimentoAtivo.id]: (prev[atendimentoAtivo.id] || []).filter(id => id !== etiquetaId)
        }));
      } else {
        await supabase.from("atendimento_etiquetas").insert([{ atendimento_id: atendimentoAtivo.id, etiqueta_id: etiquetaId }]);
        setEtiquetasAtendimento(prev => [...prev, etiquetaId]);
        // 🔧 FIX: atualiza mapa da lista lateral imediatamente (sem esperar realtime)
        setEtiquetasPorAtendimento(prev => ({
          ...prev,
          [atendimentoAtivo.id]: [...(prev[atendimentoAtivo.id] || []), etiquetaId]
        }));
      }
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
    setSalvandoContato(false);
  };

  const inserirMensagemSistema = async (numero: string, texto: string, canalId?: number) => {
    try {
      const payload: any = { numero, mensagem: texto, de: "sistema", workspace_id: wsId };
      if (canalId) payload.canal_id = canalId;
      await supabase.from("mensagens").insert([payload]);
    } catch (e) { console.error("Erro ao inserir mensagem de sistema:", e); }
  };

  // 🆕 Encerra em massa atendimentos pendentes/aguardando antigos.
  // - dias: corte de antiguidade (1, 2, 3 ou 7 dias)
  // - critério: status=pendente E updated_at antes de [hoje - X dias]
  // - ação: status=resolvido + mensagem do sistema "Encerrado por inatividade"
  //
  // ⚠️ IMPORTANTE: busca TODOS os candidatos no banco em paginação (1000 em 1000).
  // Antes filtrava só o array em memória, mas como o array tá limitado a 1000, em
  // workspaces grandes (RM TELECOM com 5000+ pendentes) o filtro nem via os antigos.
  // Agora busca direto do banco com .lt("updated_at", corte) e pagina até trazer tudo.
  const encerrarAtendimentosAntigos = async (dias: 1 | 2 | 3 | 7) => {
    if (!wsId) return;
    setEncerrandoAntigos(true);
    try {
      const corteDate = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();

      // 1) Busca TODOS os candidatos paginando (1000 em 1000) — sem isso, em workspaces grandes
      //    o Supabase corta na primeira query e a gente só limpa parte.
      // 🔧 FIX: usa OR com fallback pra created_at quando updated_at é NULL (leads antigos
      //          criados em versões sem trigger de updated_at). Sem isso, ficavam zumbis
      //          eternos — o botão "Limpar" deixava eles pra trás porque NULL < x = NULL.
      const PAGE_SIZE = 1000;
      let alvos: Array<{ id: number; numero: string; canal_id: number | null }> = [];
      let offset = 0;
      let temMais = true;
      let iter = 0;
      while (temMais && iter < 50) { // safety: máx 50.000 atendimentos por chamada
        iter++;
        const { data: lote, error } = await supabase
          .from("atendimentos")
          .select("id, numero, canal_id")
          .eq("workspace_id", wsId)
          .eq("status", "pendente")
          .or(`updated_at.lt.${corteDate},and(updated_at.is.null,created_at.lt.${corteDate})`)
          .order("id", { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);
        if (error) throw error;
        if (!lote || lote.length === 0) {
          temMais = false;
        } else {
          alvos = alvos.concat(lote as any);
          if (lote.length < PAGE_SIZE) temMais = false;
          else offset += PAGE_SIZE;
        }
      }

      if (alvos.length === 0) {
        notify(`Nenhum atendimento pendente há mais de ${dias} dia(s).`, "info");
        setEncerrandoAntigos(false);
        setShowEncerrarAntigos(false);
        return;
      }

      // 2) Update em batch — Supabase aceita .in("id", [...]) pra atualizar várias linhas
      // Faz em lotes de 200 ids pra evitar query muito grande
      const ids = alvos.map(a => a.id);
      const LOTE = 200;
      for (let i = 0; i < ids.length; i += LOTE) {
        const lote = ids.slice(i, i + LOTE);
        await supabase.from("atendimentos").update({ status: "resolvido" })
          .in("id", lote)
          .eq("workspace_id", wsId); // 🔒 defesa em profundidade — confirma workspace
      }

      // 3) Mensagens de sistema — insere em batch também
      const meuNome = user?.email ? user.email.split("@")[0] : "Sistema";
      const mensagensSistema = alvos.map(a => ({
        numero: a.numero,
        mensagem: `Atendimento encerrado por inatividade (${dias} dia${dias > 1 ? "s" : ""} sem nova interação) — ação de ${meuNome}`,
        de: "sistema",
        workspace_id: wsId,
        canal_id: a.canal_id || null,
      }));
      for (let i = 0; i < mensagensSistema.length; i += LOTE) {
        const lote = mensagensSistema.slice(i, i + LOTE);
        await supabase.from("mensagens").insert(lote);
      }

      // 4) Finaliza sessões de fluxo se existirem
      try {
        // Pra evitar query gigante, processa em lotes
        const numeros = alvos.map(a => a.numero);
        for (let i = 0; i < numeros.length; i += LOTE) {
          const lote = numeros.slice(i, i + LOTE);
          await supabase.from("fluxo_sessoes").update({ status: "finalizado" })
            .in("numero", lote)
            .eq("workspace_id", wsId)
            .eq("status", "ativo");
        }
      } catch (e) { /* ignora — pode não ter sessões */ }

      notify(`${alvos.length} atendimento(s) encerrado(s) por inatividade.`, "sucesso");
      await fetchAtendimentos();
      setShowEncerrarAntigos(false);
    } catch (e: any) {
      console.error("Erro ao encerrar antigos:", e);
      notify(traduzirErro(e), "erro");
    }
    setEncerrandoAntigos(false);
  };

  // 🆕 Quantos pendentes existem com mais de N dias — usa o state alimentado pelo banco.
  // O state é atualizado pelo useEffect abaixo via query count: "exact" do Supabase.
  const contarPendentesAntigos = (dias: 1 | 2 | 3 | 7): number => {
    return pendentesAntigosCount[dias] || 0;
  };

  // 🆕 useEffect — busca contagens REAIS do banco (não limitado a 1000)
  // Roda: ao montar, ao mudar de workspace, e a cada vez que atendimentos é atualizado
  // (depois de encerrar antigos, depois de fetchAtendimentos, etc).
  // 🔧 FIX: leads antigos podem ter updated_at = NULL (criados em versões antigas do sistema
  //         sem trigger). Antes, .lt("updated_at", corte) ignorava silenciosamente esses
  //         caras (PostgreSQL: NULL < x sempre é NULL ≈ falso). Resultado: usuário via
  //         "4 pendentes há +2 dias" mas tinha dezenas. Agora usa OR com fallback pra
  //         created_at quando updated_at é null — mesmo critério do badge "18d" do card.
  useEffect(() => {
    if (!wsId) return;
    let cancelado = false;

    const carregarCounts = async () => {
      const novosCounts: { [dias: number]: number } = {};
      for (const dias of [1, 2, 3, 7]) {
        const corte = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();
        const { count } = await supabase
          .from("atendimentos")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", wsId)
          .eq("status", "pendente")
          .or(`updated_at.lt.${corte},and(updated_at.is.null,created_at.lt.${corte})`);
        if (cancelado) return;
        novosCounts[dias] = count || 0;
      }
      if (!cancelado) setPendentesAntigosCount(novosCounts);
    };

    carregarCounts();

    return () => { cancelado = true; };
  }, [wsId, atendimentos.length]); // recarrega quando a lista muda (após limpeza, novo lead, etc)

  useEffect(() => {
    if (!wsId) return;
    // Primeiro identifica os canais exclusivos; depois carrega os chats para
    // que nem a primeira renderização exiba atendimentos desses canais.
    void (async () => {
      await fetchCanais();
      await fetchAtendimentos();
    })();
    fetchEtiquetasWorkspace();
    fetchUsuariosWorkspace();

    // 🆕 Busca config da roleta (pra saber se botão "Parar BOT/IA" aparece)
    const fetchRoleta = async () => {
      const { data } = await supabase.from("roleta_config").select("ativa").eq("workspace_id", wsId).maybeSingle();
      setRoletaAtiva(!!data?.ativa);
    };
    fetchRoleta();

    const ch = supabase.channel("atendimentos_chat_rt_" + wsId)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "mensagens", filter: `workspace_id=eq.${wsId}` }, payload => {
        const m = payload.new as Mensagem;
        if (m.de === "sistema" || !m.created_at) return;
        if (indiceMensagensRef.current?.workspaceId === wsId) indiceMensagensRef.current.indice.registrar({ ...m, created_at: m.created_at });
        refletirAtividadeAtendimento({ numero: m.numero, canalId: m.canal_id }, m.mensagem, m.created_at);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "atendimentos", filter: `workspace_id=eq.${wsId}` }, payload => { aplicarMudancaAtendimento(payload); void fetchAtendimentos(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "etiquetas", filter: `workspace_id=eq.${wsId}` }, () => fetchEtiquetasWorkspace())
      .on("postgres_changes", { event: "*", schema: "public", table: "usuarios_workspace", filter: `workspace_id=eq.${wsId}` }, () => fetchUsuariosWorkspace())
      .on("postgres_changes", { event: "*", schema: "public", table: "conexoes", filter: `workspace_id=eq.${wsId}` }, () => fetchCanais())
      // 🆕 Atualiza em tempo real se o dono ligar/desligar a roleta
      .on("postgres_changes", { event: "*", schema: "public", table: "roleta_config", filter: `workspace_id=eq.${wsId}` }, () => fetchRoleta())
      .subscribe();
    const polling = setInterval(() => fetchAtendimentos(), 5000);
    return () => { supabase.removeChannel(ch); clearInterval(polling); };
  }, [
    wsId,
    workspace?.owner_email,
    user?.email,
    veTudoCanais,
    canaisPermissoesLoading,
    canaisPermitidos,
  ]);

  // 🆕 useEffect próprio pro mapa de etiquetas por atendimento.
  // Roda quando: lista de atendimentos muda OU alguma relação atendimento_etiqueta muda no banco.
  // Realtime: subscribe na tabela atendimento_etiquetas (sem filtro de workspace porque a tabela
  // não tem essa coluna — o filtro acontece via .in(ids) na função).
  useEffect(() => {
    if (!wsId) return;
    fetchEtiquetasPorAtendimento();

    const ch = supabase.channel("etiq_atend_rt_" + wsId)
      .on("postgres_changes", { event: "*", schema: "public", table: "atendimento_etiquetas" }, () => fetchEtiquetasPorAtendimento())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // Dependência em atendimentos.length pra recarregar quando lista muda (novo atendimento entrou/saiu)
  }, [wsId, atendimentos.length]);

  // 🔔 ═══════════════════════════════════════════════════════════════════════════
  // useEffect: COMPUTA NÃO LIDAS + TOCA SOM EM MSG NOVA  (VERSÃO 3 — PAGINAÇÃO)
  // ═══════════════════════════════════════════════════════════════════════════
  // Histórico das tentativas:
  // V1: 1 query gigante → falhava porque Supabase corta em 1000 linhas
  // V2: 1 query por atendimento → estourava rate limit do Supabase (503 Service Unavailable)
  // V3 (atual): query paginada — pega 1000 em 1000 até trazer tudo, em poucas queries
  //
  // Como funciona:
  // - Pega só as msgs dos últimos 7 dias do workspace, do tipo "cliente"
  // - Pagina de 1000 em 1000 (range do Supabase)
  // - Junta no frontend, comparra com visualizado_em de cada atendimento
  //
  // Resultado: ~3-5 queries totais ao invés de 555. Não estoura rate limit.
  useEffect(() => {
    if (!wsId || atendimentos.length === 0) {
      setNaoLidasPorAtendimento({});
      return;
    }

    let cancelado = false;

    (async () => {
      try {
        // Pega só msgs dos últimos 7 dias (suficiente — chats mais antigos raramente recebem msg)
        const seteDiasAtras = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

        // Paginação: pega de 1000 em 1000 até cobrir tudo
        const PAGE_SIZE = 1000;
        const todasMsgs: Array<{ numero: string; canal_id: number | null; created_at: string }> = [];
        let offset = 0;
        let temMais = true;

        while (temMais && !cancelado) {
          const { data, error } = await supabase
            .from("mensagens")
            .select("numero, canal_id, created_at")
            .eq("workspace_id", wsId)
            .eq("de", "cliente")
            .gte("created_at", seteDiasAtras)
            .order("created_at", { ascending: false })
            .range(offset, offset + PAGE_SIZE - 1);

          if (error) {
            console.warn("Erro ao buscar mensagens pra contar não lidas:", error);
            break;
          }
          if (!data || data.length === 0) {
            temMais = false;
            break;
          }
          todasMsgs.push(...data);
          if (data.length < PAGE_SIZE) {
            temMais = false; // veio menos de 1000 = chegamos no fim
          } else {
            offset += PAGE_SIZE;
          }
          // Limite de segurança: nunca passar de 10 páginas (10 mil mensagens em 7 dias é absurdo)
          if (offset >= 10000) {
            temMais = false;
          }
        }

        if (cancelado) return;

        // Agora calcula não lidas pra cada atendimento usando os dados em memória
        const novoMap: Record<number, number> = {};
        const ativos = atendimentos.filter(a => a.status !== "resolvido");

        for (const a of ativos) {
          const threshold = a.visualizado_em || a.created_at;
          const thresholdMs = new Date(threshold).getTime();

          const count = todasMsgs.filter(m =>
            m.numero === a.numero &&
            (!a.canal_id || m.canal_id === a.canal_id) &&
            new Date(m.created_at).getTime() > thresholdMs
          ).length;

          if (count > 0) novoMap[a.id] = count;
        }

        if (cancelado) return;

        // 🔔 DETECÇÃO DE MENSAGEM NOVA — toca som "ding" se aumentou desde último cálculo
        const ultimas = ultimaQtdNaoLidasRef.current;
        let teveAumento = false;
        for (const id in novoMap) {
          const idNum = parseInt(id);
          const antes = ultimas[idNum] || 0;
          const agora = novoMap[idNum];
          const atendimento = ativos.find(a => a.id === idNum);
          if (agora > antes && idNum !== atendimentoAtivo?.id && atendimento && deveNotificarAtendimento(atendimento, { ...contextoNotificacaoRef.current, canaisExcluidos: canaisExclusivosValidacaoRef.current })) {
            teveAumento = true;
          }
        }
        const primeiraVez = !contagemNotificacoesInicializadaRef.current;
        contagemNotificacoesInicializadaRef.current = true;
        if (teveAumento && !primeiraVez) {
          tocarSomMsgExistente();
        }
        ultimaQtdNaoLidasRef.current = novoMap;
        setNaoLidasPorAtendimento(novoMap);
      } catch (err) {
        console.warn("Erro no cálculo de não lidas:", err);
      }
    })();

    return () => { cancelado = true; };
  }, [atendimentos, wsId, user?.email, atendimentoAtivo?.id]);

  // 🔔 Atualiza title da aba do navegador com (N) Wolf System quando tem não lidas
  useEffect(() => {
    if (typeof document === "undefined") return;
    // Soma TODAS as não lidas (incluindo as não visíveis ao user atual — title é global)
    // Filtra: só conta as que o user pode ver (atendentes comuns só vêem os deles)
    let total = 0;
    for (const a of atendimentos) {
      const count = naoLidasPorAtendimento[a.id];
      if (!count) continue;
      // Mesma regra literal da lista: chat_todos vê tudo; chat_proprio só os próprios.
      const podeVer = (isDono || permissoes.chat_todos) ||
                      (!!permissoes.chat_proprio && a.atendente?.toLowerCase() === user?.email?.toLowerCase());
      if (podeVer) total += count;
    }
    document.title = total > 0 ? `(${total > 99 ? "99+" : total}) Wolf System` : "Wolf System";
    return () => {
      // Restaura title quando componente desmonta (ex: navegou pra outra página)
      if (typeof document !== "undefined") document.title = "Wolf System";
    };
  }, [naoLidasPorAtendimento, atendimentos, isDono, permissoes.chat_proprio, permissoes.chat_todos, user?.email]);

  useEffect(() => {
    setHistorico([]);
    if (!wsId || !atendimentoAtivo) { setEtiquetasAtendimento([]); return; }
    let ativo = true;
    const num = atendimentoAtivo.numero;
    const cId = atendimentoAtivo.canal_id;
    const pertence = (m: Partial<Mensagem>, parcial = false) =>
      (parcial && m.workspace_id == null || String(m.workspace_id) === String(wsId)) &&
      (parcial && m.numero == null || String(m.numero) === String(num)) &&
      (!cId || parcial && m.canal_id == null || String(m.canal_id) === String(cId));
    const sincronizador = criarSincronizadorHistorico(
      async (inicial, signal) => {
        const mensagens: Mensagem[] = [];
        // Sincronizações seguintes só precisam do fim da conversa (novas + recibos recentes).
        const tamanho = inicial ? 500 : 60;
        // Na abertura pagina todo o histórico. Nas sincronizações busca as mais
        // recentes, evitando o limite que antes escondia o fim de chats longos.
        for (let inicio = 0; ; inicio += tamanho) {
          let query = supabase.from("mensagens").select("*")
            .eq("numero", num).eq("workspace_id", wsId);
          if (cId) query = query.eq("canal_id", cId);
          const { data, error } = await query.order("created_at", { ascending: false })
            .order("id", { ascending: false }).range(inicio, inicio + tamanho - 1).abortSignal(signal);
          if (error) throw error;
          if (signal.aborted) return [];
          mensagens.push(...(data || []) as Mensagem[]);
          if (!inicial || (data || []).length < tamanho) break;
        }
        return mensagens.filter(m => pertence(m));
      },
      mensagens => setHistorico(anterior => ativo ? mesclarHistorico(anterior, mensagens) : anterior),
      erro => console.warn("Falha ao sincronizar mensagens; nova tentativa automática:", erro),
    );
    sincronizadorHistoricoRef.current = { workspace: String(wsId), numero: String(num), canal: cId, atualizar: sincronizador.atualizar };
    setStickyFundo(true);
    setTemMensagemNova(false);
    void sincronizador.atualizar();
    fetchEtiquetasAtendimento(atendimentoAtivo.id);
    const ch = supabase.channel(`msgs_${wsId}_${num}_${Date.now()}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "mensagens", filter: `workspace_id=eq.${wsId}` }, payload => {
        const m = payload.new as Mensagem;
        if (!ativo || !pertence(m)) return;
        setHistorico(anterior => ativo ? mesclarHistorico(anterior, [m]) : anterior);
        if (m.de !== "sistema") refletirAtividadeAtendimento({ numero: m.numero, canalId: m.canal_id }, m.mensagem, m.created_at || new Date().toISOString());
        if (!stickyFundoRef.current) setTemMensagemNova(true);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "mensagens", filter: `workspace_id=eq.${wsId}` }, payload => {
        const m = payload.new as Partial<Mensagem>;
        if (!ativo || !pertence(m, true)) return;
        // Eventos parciais são aplicados apenas a IDs já presentes neste chat.
        setHistorico(anterior => ativo ? atualizarRecibo(anterior, m) : anterior);
      }).subscribe(status => {
        if (!ativo) return;
        if (status === "SUBSCRIBED") void sincronizador.atualizar();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("Realtime de mensagens indisponível; sincronização automática permanece ativa.", status);
        }
      });
    // O realtime entrega as mensagens na hora; a consulta periódica é só a rede de segurança.
    const polling = setInterval(() => { void sincronizador.atualizar(); }, 2500);
    const atualizarAoRetornar = () => { if (document.visibilityState === "visible") void sincronizador.atualizar(); };
    window.addEventListener("focus", atualizarAoRetornar);
    document.addEventListener("visibilitychange", atualizarAoRetornar);
    return () => {
      ativo = false;
      sincronizador.encerrar();
      sincronizadorHistoricoRef.current = null;
      void supabase.removeChannel(ch);
      clearInterval(polling);
      window.removeEventListener("focus", atualizarAoRetornar);
      document.removeEventListener("visibilitychange", atualizarAoRetornar);
    };
  }, [wsId, atendimentoAtivo?.numero, atendimentoAtivo?.id, atendimentoAtivo?.canal_id]);
// 🔧 FIX: SINCRONIZA atendimentoAtivo COM DADOS MAIS RECENTES DO ARRAY atendimentos
  // Antes: ao clicar "Parar BOT", "Assumir", etc, o DB atualizava e fetchAtendimentos()
  // trazia os dados novos pro array, MAS atendimentoAtivo era um state separado que ficava
  // com dados antigos (stale). Header mostrava atendente=BOT mesmo após assumir → F5 pra ver.
  // Agora: sincroniza automaticamente sempre que atendimentos muda.
  useEffect(() => {
    if (!atendimentoAtivo) return;
    const atualizado = atendimentos.find(a => a.id === atendimentoAtivo.id);
    if (!atualizado) return;
    const camposChave: (keyof Atendimento)[] = [
      'status', 'atendente', 'fila', 'nome', 'mensagem', 'bloqueado_ia', 'bloqueado_fluxo',
      'bloqueado_typebot', 'bloqueado_contato', 'bloqueado_ate', 'atendente_finalizou',
      'funil_etapa', 'kanban_coluna', 'demanda', 'valor', 'email', 'notas', 'avaliacao',
      'origem', 'updated_at', 'equipe_id'
    ];
    const mudou = camposChave.some(campo => atualizado[campo] !== atendimentoAtivo[campo]);
    if (mudou) {
      setAtendimentoAtivo(prev => prev ? { ...prev, ...atualizado } : prev);
    }
  }, [atendimentos]);

  // 🆕 Ref que espelha o state de stickyFundo — necessário porque o listener do realtime
  // é criado uma vez e capturaria o valor inicial de stickyFundo no closure (stale state).
  const stickyFundoRef = useRef(stickyFundo);
  useEffect(() => { stickyFundoRef.current = stickyFundo; }, [stickyFundo]);

  // 🆕 Handler do scroll — detecta se o user está "colado" no fundo do chat
  // (tolerância de 120px pra não virar cacete quando dá um leve overshoot)
  const onScrollChat = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanciaDoFundo = el.scrollHeight - el.scrollTop - el.clientHeight;
    const estaNoFundo = distanciaDoFundo < 120;
    stickyFundoRef.current = estaNoFundo;
    if (estaNoFundo !== stickyFundo) setStickyFundo(estaNoFundo);
    if (estaNoFundo && temMensagemNova) setTemMensagemNova(false);
  };

  // 🆕 Scroll automático SÓ se o usuário estiver colado ao fundo (sticky=true).
  // Se ele tá lendo msg antiga lá em cima, o polling de 3s NÃO vai mais arrastar ele de volta.
  useEffect(() => {
    if (!stickyFundo) return;
    const timer = setTimeout(() => {
      const el = scrollContainerRef.current;
      if (el && stickyFundoRef.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }, 80);
    return () => clearTimeout(timer);
  }, [historico, stickyFundo]);

  // 🆕 Função pro botão "↓ Nova mensagem" — leva o user pro fundo manualmente e limpa o badge
  const irParaFundo = () => {
    setStickyFundo(true);
    setTemMensagemNova(false);
    const el = scrollContainerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const filas = [...new Set(atendimentos.map(a => a.fila))].filter(Boolean);
  const atendentesEmails = [...new Set(atendimentos.map(a => a.atendente))].filter(Boolean);
  const podeVerTudo = isDono || permissoes.chat_todos;

  const classificarAba = (a: Atendimento): "automatico" | "aguardando" | "abertos" | "finalizados" => {
    if (a.status === "resolvido") return "finalizados";
    if (a.atendente === "BOT") return "automatico";
    // 🆕 Se já tem um atendente real atribuído (ex: vindo da roleta), vai direto pra "Abertos".
    // Antes caía em "Aguardando" porque status ainda era "pendente" — agora respeita o atendente real.
    const atendenteEhReal = !!a.atendente && !["BOT", "Humano"].includes(a.atendente);
    if (atendenteEhReal) return "abertos";
    if (a.status === "pendente") return "aguardando";
    return "abertos";
  };

  // 🆕 ═══════════════════════════════════════════════════════════════════════
  // VISIBILIDADE ESTRITA POR FILA — atendente comum só vê atendimentos das filas dele
  // ═══════════════════════════════════════════════════════════════════════
  // Antes: aba "Aguardando" / "Automático" mostrava TODOS os pendentes — atendente da
  // fila SKY via leads da fila FLIX e podia pegar (caos operacional).
  //
  // Agora: usuário em FILA1,FILA2 só vê atendimentos dessas filas em TODAS as abas.
  // Quem tem permissão "chat_todos" (dono/supervisor/grupos personalizados com flag)
  // mantém visão geral.
  //
  // Edge cases tratados:
  // - Atendimento SEM fila → todos veem (não é fluxo principal, leads recém-chegados
  //   sem classificar pelo bot; melhor ficar visível do que sumir)
  // - Usuário SEM fila configurada → vê tudo (compatibilidade com configurações antigas
  //   que não tinham campo fila preenchido — não quero quebrar workspaces existentes)
  // - Usuário com 1 fila ("FLIX") → funciona igual antes (retrocompatível com formato antigo)
  // - Usuário com N filas ("FLIX,SKY,POSPAGO") → vê atendimentos de qualquer uma das 3
  const minhasFilas = (() => {
    if (!user?.email) return [];
    const meu = usuariosWs.find(u => u.email?.toLowerCase() === user.email?.toLowerCase());
    if (!meu?.fila) return [];
    return meu.fila.split(",").map(f => f.trim()).filter(Boolean);
  })();

  // Verifica se a fila do atendimento bate com alguma fila do usuário
  const minhaFilaAtende = (filaAtendimento: string | null | undefined): boolean => {
    // Atendimento sem fila → todos veem (lead novo sem classificação ainda)
    if (!filaAtendimento) return true;
    // Usuário sem fila configurada → vê tudo (compatibilidade com configs antigas)
    if (minhasFilas.length === 0) return true;
    // Caso normal: chega aqui se atendente tem fila E atendimento tem fila
    return minhasFilas.includes(filaAtendimento);
  };

  const podeVerAtendimento = (a: Atendimento, aba: string): boolean => {
    if (aba === "automatico" && esconderAutomatico) return false;
    // Quem tem chat_todos (dono/supervisor/permissão elevada) vê tudo, em qualquer aba
    if (podeVerTudo) {
      // Exceção: aba finalizados pra quem é dono/supervisor — toggle de "ver só os meus"
      if (aba === "finalizados" && !mostrarTodosFinalizados) {
        return a.atendente?.toLowerCase() === user?.email?.toLowerCase();
      }
      return true;
    }

    // Atendente comum: fila/canal são recortes adicionais.
    if (!minhaFilaAtende(a.fila)) return false;
    if (!permissoes.chat_proprio) return false;

    // 🐛 FIX: "automatico" (BOT) e "aguardando" (pendente sem atendente) são leads
    // NÃO reivindicados — a fila já limita quem pode ver, e o botão "Parar BOT"/pegar
    // atendimento existe justamente pra qualquer atendente da fila puxar um desses.
    // Antes, exigir atendente === meu email aqui significava que um lead sem atendente
    // (BOT ou vazio) NUNCA batia com ninguém — a aba inteira ficava invisível pra
    // qualquer atendente sem chat_todos, mesmo estando na fila certa.
    if (aba === "automatico" || aba === "aguardando") return true;

    // "abertos"/"finalizados": aqui sim, "somente os meus".
    return a.atendente?.toLowerCase() === user?.email?.toLowerCase();
  };

  // 🆕 FILTROS DO PAINEL (fila/atendente/canal/etiqueta/equipe/tempo) — extraído pra função
  //    reutilizável. Antes só era aplicado na lista (atendimentosFiltrados); os badges
  //    numéricos das abas (contadoresAbas) ignoravam esses filtros e sempre mostravam o
  //    total, mesmo com um filtro ativo. Agora os dois usam a mesma regra.
  const passaPeloFiltroPainel = (a: Atendimento) => {
    if (filtroFila !== "todas" && a.fila !== filtroFila) return false;
    if (filtroAtendente !== "todos" && a.atendente !== filtroAtendente) return false;
    if (filtroCanal !== "todos" && String(a.canal_id) !== filtroCanal) return false;
    // Etiqueta: etiquetasPorAtendimento é Record<atendimento_id, etiqueta_id[]>; filtroEtiqueta vem
    // do <select> (sempre string, ex: "12"), por isso compara como string.
    if (filtroEtiqueta !== "todas" && !(etiquetasPorAtendimento[a.id] || []).some(id => String(id) === filtroEtiqueta)) return false;
    // 👥 Equipe — mostra os da equipe selecionada + os SEM equipe (pool não atribuído).
    if (equipeId && a.equipe_id && a.equipe_id !== equipeId) return false;
    // Tempo — aplicado por último, mesmo critério usado na lista
    if (filtroTempo !== "tudo") {
      const dataRef = a.updated_at || a.created_at;
      if (!dataRef) return false;
      const ts = new Date(dataRef).getTime();
      const agora = Date.now();
      if (filtroTempo === "ultima_hora" && (agora - ts) > 60 * 60 * 1000) return false;
      if (filtroTempo === "ultimos_15min" && (agora - ts) > 15 * 60 * 1000) return false;
      if (filtroTempo === "sem_resposta" && !(a.status === "pendente" && (!a.visualizado_em || a.atendente === "BOT" || !a.atendente))) return false;
    }
    // 📅 Data do lead = quando o atendimento foi criado
    if (filtroDataLead !== "todas") {
      if (!a.created_at) return false;
      const ts = new Date(a.created_at).getTime();
      const hoje0 = new Date(); hoje0.setHours(0, 0, 0, 0);
      const dia = 86400000;
      let de = -Infinity, ate = Infinity;
      if (filtroDataLead === "hoje") de = hoje0.getTime();
      else if (filtroDataLead === "ontem") { de = hoje0.getTime() - dia; ate = hoje0.getTime(); }
      else if (filtroDataLead === "7d") de = hoje0.getTime() - 6 * dia;
      else if (filtroDataLead === "30d") de = hoje0.getTime() - 29 * dia;
      else if (filtroDataLead === "periodo") {
        if (dataLeadDe) de = new Date(dataLeadDe + "T00:00:00").getTime();
        if (dataLeadAte) ate = new Date(dataLeadAte + "T00:00:00").getTime() + dia;
      }
      if (ts < de || ts >= ate) return false;
    }
    return true;
  };

  const contadoresAbas = { automatico: 0, aguardando: 0, abertos: 0, finalizados: 0 };
  atendimentos.forEach(a => {
    const aba = classificarAba(a);
    if (!podeVerAtendimento(a, aba)) return;
    // 🆕 respeita os filtros do painel (fila/atendente/canal/etiqueta/equipe/tempo) —
    //    mesma regra usada na lista, mas avaliada pela ABA REAL de cada atendimento
    //    (não pela abaConversa selecionada), pra cada badge contar certo a sua própria aba.
    if (!passaPeloFiltroPainel(a)) return;
    contadoresAbas[aba]++;
  });

  // 🆕 Log detalhado da busca quando ativa (DEBUG — remover depois de validar)
  if (busca.trim().length >= 3 && atendimentosComMatch !== null && atendimentosComMatch.size > 0) {
    const matchNumeros = Array.from(atendimentosComMatch).filter(k => k.startsWith("num:")).map(k => k.slice(4));
    console.log(`🔍 [Filtro] Busca "${busca}" → atendimentosComMatch=${atendimentosComMatch.size} (numeros únicos: ${matchNumeros.length})`);
    console.log(`   → Numeros que bateram: ${matchNumeros.slice(0, 5).join(", ")}${matchNumeros.length > 5 ? "..." : ""}`);
    console.log(`   → atendimentos.length=${atendimentos.length} (carregados em memória)`);
    // Verifica se algum atendimento atual tem esse número
    const candidatos = atendimentos.filter(a => matchNumeros.includes(String(a.numero)));
    console.log(`   → Candidatos na lista atendimentos: ${candidatos.length} (${candidatos.slice(0, 3).map(a => `${a.numero}(${a.nome})`).join(", ")})`);
  }

  const atendimentosFiltrados = ordenarAtendimentos(atendimentos
    // A busca respeita a aba selecionada. A busca global antiga misturava atendimentos
    // finalizados em "Abertos" e "Aguardando", inclusive exibindo o botão "Reabrir"
    // no meio das conversas ativas.
    .filter(a => classificarAba(a) === abaConversa)
    // As permissões continuam sendo avaliadas pela aba selecionada, que agora
    // coincide obrigatoriamente com a aba real do atendimento.
    .filter(a => podeVerAtendimento(a, abaConversa))
    // 🆕 BUSCA: nome OU número OU mensagem (atendimentosComMatch é Set vindo do banco)
    //    Se busca curta (<3) ou vazia: filtro padrão por nome/número
    //    Se busca >= 3: ALÉM de nome/número, considera atendimentos com match em mensagens
    .filter(a => {
      if (!busca) return true;
      const buscaLower = busca.toLowerCase();
      // Match local: nome ou número
      if (a.nome?.toLowerCase().includes(buscaLower)) return true;
      if (a.numero?.includes(busca)) return true;
      // Match em mensagens: testa por numero (preferindo match com canal_id)
      // Tabela mensagens não tem atendimento_id — relação é só por numero+canal
      if (atendimentosComMatch) {
        if (a.canal_id && atendimentosComMatch.has(`numcanal:${a.numero}:${a.canal_id}`)) return true;
        if (atendimentosComMatch.has(`num:${a.numero}`)) return true;
      }
      return false;
    })
    .filter(passaPeloFiltroPainel), ordemAtendimentos, conversasFixadas);

  const contextoLista = JSON.stringify([abaConversa, ordemAtendimentos, busca, filtroFila, filtroAtendente, filtroEtiqueta, filtroCanal, filtroTempo, filtroDataLead, dataLeadDe, dataLeadAte, equipeId, wsId]);
  const contextoListaRef = useRef(contextoLista);
  useLayoutEffect(() => {
    const lista = listaAtendimentosRef.current;
    if (!lista) return;
    if (contextoListaRef.current !== contextoLista) {
      lista.scrollTop = 0;
      contextoListaRef.current = contextoLista;
    } else if (posicaoListaRef.current) {
      restaurarPosicaoLista(lista, posicaoListaRef.current);
    }
    posicaoListaRef.current = capturarPosicaoLista(lista, atendimentoAtivo?.id);
  });

  const temFiltroAtivo = filtroFila !== "todas" || filtroAtendente !== "todos" || filtroEtiqueta !== "todas" || filtroCanal !== "todos" || filtroTempo !== "tudo" || filtroDataLead !== "todas";

  const enviarMensagem = async (texto?: unknown) => {
    const textoEnviar = typeof texto === "string" ? texto : mensagem;
    if (!textoEnviar || !atendimentoAtivo) return;
    if (enviandoMsgRef.current) return;
    if (typeof texto !== "string" && /^\/\S+$/.test(textoEnviar.trim())) {
      const atalho = textoEnviar.trim().replace(/^\//, "").toLowerCase();
      const resposta = permissoes.respostas_rapidas ? respostasRapidas.find(r => r.atalho.trim().replace(/^\//, "").toLowerCase() === atalho) : undefined;
      if (!resposta) { notify("Resposta rapida nao encontrada para este atalho.", "aviso"); return; }
      await aplicarRespostaRapida(resposta, true);
      return;
    }
    if (!atendimentoAtivo.canal_id) { notify("Atendimento sem canal. Não é possível enviar.", "aviso"); return; }
    if (respondendoMsg && !respondendoMsg.id) { notify("Aguarde a mensagem aparecer no historico antes de responder.", "aviso"); return; }
    if (enviandoMsgRef.current) return;
    enviandoMsgRef.current = true;
    if (editandoMsg && editandoMsg.id) {
      setEnviandoMsg(true);
      try {
        const nomeHeader = meuNome ? `*${meuNome}*\n` : "";
        const novoTexto = nomeHeader + textoEnviar.trim();
        const resultado = await wa("editar-mensagem", { mensagemId: editandoMsg.id, canalId: atendimentoAtivo.canal_id, workspaceId: wsId, numero: atendimentoAtivo.numero, mensagem: novoTexto });
        if (!resultado?.success || resultado.edicaoNativa !== true) throw new Error(resultado?.error || "O WhatsApp não confirmou a edição.");
        setHistorico(h => h.map(m => m.id === editandoMsg.id ? { ...m, mensagem: resultado.mensagem } : m));
        notify(resultado.persisted === false ? "Edição confirmada no WhatsApp; o histórico interno demorou para atualizar." : "Mensagem editada no WhatsApp.", resultado.persisted === false ? "aviso" : "sucesso");
        setMensagem(""); setEditandoMsg(null);
      } catch (e: any) { notify(traduzirErro(e), "erro"); }
      setEnviandoMsg(false);
      enviandoMsgRef.current = false;
      return;
    }
    setEnviandoMsg(true);
    try {
      const nomeHeader = meuNome ? `*${meuNome}*\n` : "";
      let mensagemFinal = nomeHeader + textoEnviar;
      if (respondendoMsg && respondendoMsg.mensagem) {
        const autorQuote = respondendoMsg.de === "cliente" ? (atendimentoAtivo.nome || "Cliente") : respondendoMsg.de === "bot" ? "BOT" : "Atendente";
        const trechoCru = String(respondendoMsg.mensagem).replace(/^\*[^*]+\*\n/, "").replace(/\s*\*\(editado\)\*\s*$/, "");
        const trecho = trechoCru.length > 100 ? trechoCru.slice(0, 100) + "..." : trechoCru;
        mensagemFinal = `↪️ *${autorQuote}*: "${trecho}"\n\n${nomeHeader}${textoEnviar}`;
      }
      const canalAtual = canais.find(c => c.id === atendimentoAtivo.canal_id);
      const tipoCanal = canalAtual?.tipo;
      let resp: any;
      if (tipoCanal === "meta" || tipoCanal === "instagram" || tipoCanal === "messenger") {
        let origem: string | undefined;
        if (tipoCanal === "instagram") origem = "instagram";
        else if (tipoCanal === "messenger") origem = "messenger";
        else if (atendimentoAtivo.origem) origem = atendimentoAtivo.origem;
        else {
          const ultimaCliente = [...historico].reverse().find(m => m.de === "cliente" && m.origem);
          if (ultimaCliente?.origem) origem = ultimaCliente.origem;
          else origem = "messenger";
        }
        const r = await fetch("/api/meta?rota=send/texto", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId: wsId, canalId: atendimentoAtivo.canal_id, recipientId: atendimentoAtivo.numero, texto: mensagemFinal, atendimentoId: atendimentoAtivo.id, origem: origem })
        });
        const data = await r.json();
        resp = data.sucesso ? { success: true } : { success: false, error: data.erro || "Erro no envio" };
      } else {
        resp = await wa("enviar", { numero: atendimentoAtivo.numero, mensagem: nomeHeader + textoEnviar, responderMensagemId: respondendoMsg?.id, canalId: atendimentoAtivo.canal_id, workspaceId: wsId });
      }
      if (respondendoMsg && tipoCanal !== "meta" && tipoCanal !== "instagram" && tipoCanal !== "messenger" && resp.success && resp.respostaNativa !== true) {
        notify("O servidor nao confirmou a citacao nativa. Confira o WhatsApp antes de reenviar.", "aviso");
        setEnviandoMsg(false); enviandoMsgRef.current = false;
        return;
      }
      if (!resp.success) { notify(traduzirErro(resp.error || "Erro ao enviar"), "erro"); }
      else {
        refletirAtividadeAtendimento(
          { id: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id },
          mensagemFinal,
          new Date().toISOString(),
          true,
        );
        setMensagem("");
        setRespondendoMsg(null);
        if (mensagemTextareaRef.current) { mensagemTextareaRef.current.style.height = "auto"; }
      }
    }
    catch { notify("Falha ao enviar mensagem. Tente novamente.", "erro"); }
    setEnviandoMsg(false);
    enviandoMsgRef.current = false;
  };

  const aplicarRespostaRapida = async (r: (typeof respostasRapidas)[number], enviarAgora = false) => {

    setShowRespostas(false);
    // Variáveis na resposta rápida: {nome} = primeiro nome do cliente, {vendedor} = quem está atendendo.
    const primeiroNome = (() => { const n = String(atendimentoAtivo?.nome || '').trim(); return !n || /^\+?\d[\d\s()-]*$/.test(n) ? '' : n.split(/\s+/)[0].charAt(0).toUpperCase() + n.split(/\s+/)[0].slice(1).toLowerCase(); })();
    const meuNome = String(usuariosWs.find((u) => u.email?.toLowerCase() === user?.email?.toLowerCase())?.nome || user?.email?.split('@')[0] || '');
    const textoRR = String(r.mensagem || '').replace(/\{nome\}/gi, primeiroNome).replace(/\{vendedor\}/gi, meuNome).replace(/ ,/g, ',').replace(/Oi !/g, 'Oi!');

    // Se houver mídia, o texto será enviado somente como legenda.
    // Nunca o mantenha simultaneamente no composer.
    if (r.midia_url && atendimentoAtivo) {
      setMensagem("");
      if (!atendimentoAtivo.canal_id) { notify("Atendimento sem canal.", "aviso"); return; }
      // 🔒 MULTI-TENANT: workspaceId obrigatório — validado no backend também
      if (enviandoMsgRef.current) return;
      enviandoMsgRef.current = true; setEnviandoMsg(true);
      try {
        const resp = await fetch("/api/whatsapp?rota=enviar-midia-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            midiaUrl: r.midia_url,
            midiaNome: r.midia_nome || "",
            numero: atendimentoAtivo.numero,
            canalId: String(atendimentoAtivo.canal_id),
            workspaceId: wsId,
            legenda: textoRR || "",
          }),
        });
        const data = await resp.json();
        if (!data.success) {
          // Se a mídia falhar, restaura o texto para envio manual.
          setMensagem(textoRR || "");
          notify("Erro ao enviar mídia da resposta rápida: " + (data.error || "desconhecido"), "erro");
        } else {
          refletirAtividadeAtendimento(
            { id: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id },
            textoRR || r.midia_nome || "Mídia enviada",
            new Date().toISOString(),
            true,
          );
        }
      } catch (e: any) {
        setMensagem(textoRR || "");
        notify("Erro ao enviar mídia da resposta rápida: " + (e?.message || "desconhecido"), "erro");
      } finally { enviandoMsgRef.current = false; setEnviandoMsg(false); }
    } else {
      // Sem mídia, mantém o comportamento de preencher para revisão.
      if (enviarAgora) await enviarMensagem(textoRR || "");
      else setMensagem(textoRR || "");
    }
  };

  const inserirEmoji = (emoji: string) => { setMensagem(prev => prev + emoji); };

  const emojisVisiveis = (() => {
    const cat = EMOJIS_CATEGORIAS.find(c => c.id === emojiCategoria);
    if (!cat) return [];
    if (!emojiBusca.trim()) return cat.emojis;
    return cat.emojis.filter(e => e.includes(emojiBusca));
  })();

  const prepararArquivoParaEnvio = (file: File) => {
    const canalAtual = canais.find(c => c.id === atendimentoAtivo?.canal_id);
    const tipoCanal = canalAtual?.tipo;
    const ehCanalMeta = tipoCanal === "meta" || tipoCanal === "instagram" || tipoCanal === "messenger";
    const ehVideo = file.type.startsWith("video/");
    const ehImagem = file.type.startsWith("image/");
    const ehAudio = file.type.startsWith("audio/");
    const ehDocumento = !ehVideo && !ehImagem && !ehAudio;
    if (ehCanalMeta && ehDocumento) {
      let origemAtendimento: string | undefined;
      if (tipoCanal === "instagram") origemAtendimento = "instagram";
      else if (tipoCanal === "messenger") origemAtendimento = "messenger";
      else if (atendimentoAtivo?.origem) origemAtendimento = atendimentoAtivo.origem;
      else { const ultimaCliente = [...historico].reverse().find(m => m.de === "cliente" && m.origem); origemAtendimento = ultimaCliente?.origem; }
      if (origemAtendimento === "instagram") {
        const nomeLower = file.name.toLowerCase();
        const ehPdf = nomeLower.endsWith(".pdf") || file.type === "application/pdf";
        if (!ehPdf) {
          notify("Instagram só aceita PDF como documento.", "aviso", "Word/Excel/ZIP não podem ser enviados. Converta pra PDF, ou envie como imagem.");
          if (fileUploadRef.current) fileUploadRef.current.value = ""; return;
        }
      }
    }
    let limiteMB: number; let tipoLabel: string; let dica: string;
    if (ehCanalMeta) {
      limiteMB = 25;
      tipoLabel = ehVideo ? "vídeo" : ehImagem ? "imagem" : ehAudio ? "áudio" : "documento";
      dica = ehVideo ? "Comprima o vídeo ou envie um link no texto." : ehImagem ? "Reduza a resolução ou converta pra JPEG." : "Reduza o tamanho do arquivo.";
    } else {
      if (ehVideo) { limiteMB = 16; tipoLabel = "vídeo"; dica = "Comprima o vídeo (apps como Video Compressor) ou envie um link do YouTube/Drive."; }
      else if (ehImagem) { limiteMB = 5; tipoLabel = "imagem"; dica = "Reduza a resolução ou converta pra JPEG."; }
      else if (ehAudio) { limiteMB = 16; tipoLabel = "áudio"; dica = "Áudio muito longo? Divida em partes ou envie como documento."; }
      else { limiteMB = 100; tipoLabel = "documento"; dica = "Reduza o tamanho do arquivo ou envie pelo Google Drive."; }
    }
    if (file.size > limiteMB * 1024 * 1024) {
      const tamanhoMB = (file.size / 1024 / 1024).toFixed(1);
      notify(`${tipoLabel.charAt(0).toUpperCase() + tipoLabel.slice(1)} muito grande (${tamanhoMB} MB).`, "aviso", `Limite do WhatsApp pra ${tipoLabel}: ${limiteMB} MB. ${dica}`);
      if (fileUploadRef.current) fileUploadRef.current.value = ""; return;
    }
    if (arquivoPreviewUrl) URL.revokeObjectURL(arquivoPreviewUrl);
    setArquivoSelecionado(file);
    if (file.type.startsWith("image/") || file.type.startsWith("video/")) { const url = URL.createObjectURL(file); setArquivoPreviewUrl(url); }
    else { setArquivoPreviewUrl(""); }
    setLegendaArquivo("");
    if (fileUploadRef.current) fileUploadRef.current.value = "";
  };

  const handleArquivoSelecionado = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) prepararArquivoParaEnvio(file);
  };

  const handleColarImagem = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const item = Array.from(e.clipboardData.items).find(item => item.kind === "file" && item.type.startsWith("image/"));
    const imagem = item?.getAsFile() || Array.from(e.clipboardData.files).find(file => file.type.startsWith("image/"));
    if (!imagem || !atendimentoAtivo) return;
    e.preventDefault();
    if (enviandoMidia || arquivoSelecionado) {
      notify("Envie ou cancele o anexo atual antes de colar outra imagem.", "aviso");
      return;
    }
    const extensao = imagem.type === "image/jpeg" ? "jpg" : imagem.type.split("/")[1] || "png";
    const arquivo = imagem.name ? imagem : new File([imagem], "recorte-" + Date.now() + "." + extensao, { type: imagem.type });
    prepararArquivoParaEnvio(arquivo);
    setShowEmojiPicker(false);
  };

  const cancelarEnvioArquivo = () => {
    if (arquivoPreviewUrl) URL.revokeObjectURL(arquivoPreviewUrl);
    setArquivoSelecionado(null); setArquivoPreviewUrl(""); setLegendaArquivo("");
  };

  const enviarMidia = async () => {
    if (!arquivoSelecionado || !atendimentoAtivo) return;
    if (!atendimentoAtivo.canal_id) { notify("Atendimento sem canal.", "aviso"); return; }
    setEnviandoMidia(true); setStickyFundo(true); setTemMensagemNova(false);
    try {
      const lerRespostaEnvio = async (resposta: Response) => {
        const texto = await resposta.text();
        let dados: any = {};
        try { dados = texto ? JSON.parse(texto) : {}; }
        catch {
          if (resposta.status === 413 || /request entity too large|payload too large/i.test(texto)) {
            throw new Error("O arquivo excedeu o limite do servidor de envio.");
          }
          throw new Error(texto.trim().slice(0, 240) || `Erro HTTP ${resposta.status}`);
        }
        if (!resposta.ok && !dados?.error && !dados?.erro) dados.error = `Erro HTTP ${resposta.status}`;
        return dados;
      };
      const canalAtual = canais.find(c => c.id === atendimentoAtivo.canal_id);
      const tipoCanal = canalAtual?.tipo;
      const ehCanalMeta = tipoCanal === "meta" || tipoCanal === "instagram" || tipoCanal === "messenger";
      if (ehCanalMeta) {
        let origem: string | undefined;
        if (tipoCanal === "instagram") origem = "instagram";
        else if (tipoCanal === "messenger") origem = "messenger";
        else if (atendimentoAtivo.origem) origem = atendimentoAtivo.origem;
        else { const ultimaCliente = [...historico].reverse().find(m => m.de === "cliente" && m.origem); if (ultimaCliente?.origem) origem = ultimaCliente.origem; else origem = "messenger"; }
        const fd = new FormData();
        fd.append("arquivo", arquivoSelecionado);
        fd.append("recipientId", atendimentoAtivo.numero);
        fd.append("canalId", String(atendimentoAtivo.canal_id));
        fd.append("workspaceId", String(wsId));
        fd.append("atendimentoId", String(atendimentoAtivo.id));
        fd.append("origem", origem);
        if (legendaArquivo) fd.append("legenda", legendaArquivo);
        const r = await fetch("/api/meta?rota=send/enviar-midia-arquivo", { method: "POST", body: fd });
        const data = await lerRespostaEnvio(r);
        if (!(data.success || data.sucesso)) { notify(traduzirErro(data.erro || data.error || "Erro ao enviar arquivo"), "erro"); }
        else {
          refletirAtividadeAtendimento(
            { id: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id },
            legendaArquivo.trim() || arquivoSelecionado.name,
            new Date().toISOString(),
            true,
          );
          cancelarEnvioArquivo();
        }
      } else {
        // Arquivos maiores que ~4,5 MB nao podem atravessar uma Function da Vercel.
        // Sobe direto no Storage do workspace e envia ao backend somente a URL.
        const nomeSeguro = arquivoSelecionado.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const storagePath = `${wsId}/${Date.now()}_chat_${nomeSeguro}`;
        const bucket = supabase.storage.from("respostas-rapidas-midia");
        const { error: uploadError } = await bucket.upload(storagePath, arquivoSelecionado, {
          upsert: false,
          contentType: arquivoSelecionado.type || "application/octet-stream",
        });
        if (uploadError) throw new Error(`Nao foi possivel preparar o arquivo: ${uploadError.message}`);
        try {
          const { data: publicData } = bucket.getPublicUrl(storagePath);
          const resp = await fetch("/api/whatsapp?rota=enviar-midia-url", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              midiaUrl: publicData.publicUrl,
              midiaNome: arquivoSelecionado.name,
              numero: atendimentoAtivo.numero,
              canalId: String(atendimentoAtivo.canal_id),
              workspaceId: String(wsId),
              legenda: legendaArquivo || "",
            }),
          });
          const data = await lerRespostaEnvio(resp);
          if (!data.success) notify(traduzirErro(data.error || "Erro ao enviar arquivo"), "erro");
          else {
            refletirAtividadeAtendimento(
              { id: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id },
              legendaArquivo.trim() || arquivoSelecionado.name,
              new Date().toISOString(),
              true,
            );
            cancelarEnvioArquivo();
          }
        } finally {
          // A URL serve apenas como ponte de upload; o backend ja salvou a copia usada no chat.
          await bucket.remove([storagePath]).catch(() => undefined);
        }
      }
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
    setEnviandoMidia(false);
  };

  const canalAtivo = canais.find(c => c.id === atendimentoAtivo?.canal_id);
  const ehCanalWaba = canalAtivo?.tipo === "waba";

  // Janela da Meta (WABA): lead que chegou mandando a primeira mensagem (tráfego,
  // anúncio Click-to-WhatsApp) tem 72h; conversa que começou por um disparo nosso, 24h.
  const { janelaExpirada, horasDesdeUltimaMsgCliente, janelaHoras } = (() => {
    if (!ehCanalWaba || historico.length === 0) { return { janelaExpirada: false, horasDesdeUltimaMsgCliente: 0, janelaHoras: 24 }; }
    const msgsCliente = historico.filter(m => m.de === "cliente");
    if (msgsCliente.length === 0) { return { janelaExpirada: true, horasDesdeUltimaMsgCliente: 9999, janelaHoras: 24 }; }
    const primeira = historico.find(m => m.de !== "sistema");
    const janelaHoras = primeira?.de === "cliente" ? 72 : 24;
    const ultimaMsgCliente = msgsCliente[msgsCliente.length - 1];
    const criadaEm = ultimaMsgCliente.created_at;
    if (!criadaEm) { return { janelaExpirada: true, horasDesdeUltimaMsgCliente: 9999, janelaHoras }; }
    const tempoMs = Date.now() - new Date(criadaEm).getTime();
    const horas = tempoMs / (1000 * 60 * 60);
    return { janelaExpirada: horas > janelaHoras, horasDesdeUltimaMsgCliente: horas, janelaHoras };
  })();

  const abrirModalTemplate = async () => {
    if (!atendimentoAtivo?.canal_id || !wsId) return;
    setShowTemplateModal(true);
    const { data } = await supabase.from("templates_waba").select("*").eq("workspace_id", wsId).eq("canal_id", atendimentoAtivo.canal_id).eq("status", "aprovado").order("created_at", { ascending: false });
    setTemplatesDoCanal(data || []);
    setTemplateEscolhido(null); setTemplateVars({});
  };

  const variaveisDoTemplate = (() => {
    if (!templateEscolhido) return [] as string[];
    const vars = new Set<string>();
    for (const comp of templateEscolhido.componentes || []) {
      if ((comp.type === "BODY" && comp.text) || (comp.type === "HEADER" && comp.format === "TEXT" && comp.text)) {
        const matches = comp.text.matchAll(/\{\{(\d+)\}\}/g);
        for (const m of matches) vars.add(m[1]);
      }
    }
    return Array.from(vars).sort((a, b) => parseInt(a) - parseInt(b));
  })();

  const enviarTemplateWaba = async () => {
    if (!templateEscolhido || !atendimentoAtivo) return;
    const faltando = variaveisDoTemplate.filter(v => !templateVars[v]?.trim());
    if (faltando.length > 0) {
      if (!confirm(`⚠️ Variáveis sem valor: ${faltando.map(v => `{{${v}}}`).join(", ")}.\n\nElas vão ser enviadas literalmente. Continuar?`)) return;
    }
    setEnviandoTemplate(true);
    try {
      const resp = await wa("enviar-template", { numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id, templateId: templateEscolhido.id, variaveis: templateVars, workspaceId: wsId });
      if (!resp.success) { notify(traduzirErro(resp.error || "Erro ao enviar template"), "erro"); }
      else {
        refletirAtividadeAtendimento(
          { id: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id },
          "Template enviado: " + (templateEscolhido.nome || templateEscolhido.name || "WhatsApp"),
          new Date().toISOString(),
          true,
        );
        setShowTemplateModal(false); setTemplateEscolhido(null); setTemplateVars({}); setStickyFundo(true);
      }
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
    setEnviandoTemplate(false);
  };

  const iniciarGravacao = async () => {
    if (!atendimentoAtivo) return;
    try {
      // Captura direta evita filtros de supressão que podem cortar a voz.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
      audioStreamRef.current = stream;
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState !== "live") throw new Error("Microfone sem sinal");
      track.onmute = () => notify("O microfone ficou sem sinal.", "aviso", "Verifique o dispositivo e as permissões antes de enviar.");
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : MediaRecorder.isTypeSupported("audio/ogg;codecs=opus") ? "audio/ogg;codecs=opus" : "";
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];
      audioChunksRef.current = chunks;
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      recorder.start();
      setGravando(true); setTempoGravacao(0);
      timerRef.current = setInterval(() => setTempoGravacao(t => t + 1), 1000);
    } catch (err: any) { pararStream(); notify("Não foi possível acessar o microfone.", "erro", "Verifique as permissões do navegador."); }
  };

  const pararStream = () => {
    if (audioStreamRef.current) { audioStreamRef.current.getTracks().forEach(t => t.stop()); audioStreamRef.current = null; }
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  };

  const cancelarGravacao = () => {
    try { mediaRecorderRef.current?.stop(); } catch {}
    audioChunksRef.current = []; pararStream(); setGravando(false); setTempoGravacao(0);
  };

  const enviarAudioGravado = async () => {
    if (!atendimentoAtivo || !mediaRecorderRef.current) return;
    if (!atendimentoAtivo.canal_id) { notify("Atendimento sem canal. Não é possível enviar áudio.", "aviso"); return; }
    const recorder = mediaRecorderRef.current;
    if (recorder.state === "inactive") return;
    setEnviandoAudio(true);
    await new Promise<void>((resolve) => { recorder.onstop = () => resolve(); try { recorder.stop(); } catch { resolve(); } });
    pararStream(); setGravando(false);
    try {
      const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || audioChunksRef.current[0]?.type || "application/octet-stream" });
      await validarGravacaoAudio(blob);
      const canalAtual = canais.find(c => c.id === atendimentoAtivo.canal_id);
      const tipoCanal = canalAtual?.tipo;
      const ehCanalMeta = tipoCanal === "meta" || tipoCanal === "instagram" || tipoCanal === "messenger";
      if (ehCanalMeta) {
        let origem: string | undefined;
        if (tipoCanal === "instagram") origem = "instagram";
        else if (tipoCanal === "messenger") origem = "messenger";
        else if (atendimentoAtivo.origem) origem = atendimentoAtivo.origem;
        else { const ultimaCliente = [...historico].reverse().find(m => m.de === "cliente" && m.origem); origem = ultimaCliente?.origem || "messenger"; }
        audioChunksRef.current = [];
        const fd = new FormData();
        const file = new File([blob], nomeArquivoAudio(blob.type), { type: blob.type });
        fd.append("arquivo", file);
        fd.append("recipientId", atendimentoAtivo.numero);
        fd.append("canalId", String(atendimentoAtivo.canal_id));
        fd.append("workspaceId", String(wsId));
        fd.append("atendimentoId", String(atendimentoAtivo.id));
        fd.append("origem", origem);
        const r = await fetch("/api/meta?rota=send/enviar-midia-arquivo", { method: "POST", body: fd });
        await lerRespostaAudio(r);
        refletirAtividadeAtendimento(
          { id: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id },
          "Áudio enviado",
          new Date().toISOString(),
          true,
        );
      } else {
        audioChunksRef.current = [];
        const form = new FormData();
        form.append("audio", blob, nomeArquivoAudio(blob.type));
        form.append("numero", atendimentoAtivo.numero);
        form.append("canalId", String(atendimentoAtivo.canal_id));
        form.append("workspaceId", String(wsId));
        const resp = await fetch("/api/whatsapp-audio", { method: "POST", body: form });
        await lerRespostaAudio(resp);
        refletirAtividadeAtendimento(
          { id: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id },
          "Áudio enviado",
          new Date().toISOString(),
          true,
        );
      }
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
    setEnviandoAudio(false); setTempoGravacao(0);
  };

  const assumirChatDaLista = async (e: React.MouseEvent, a: Atendimento) => {
    e.stopPropagation();
    if (!user?.email) { notify("Usuário não identificado. Recarregue a página.", "aviso"); return; }
    try {
      const resposta = await wa("assumir", { atendimentoId: a.id, numero: a.numero, canalId: a.canal_id, workspaceId: wsId });
      if (!resposta?.success) throw new Error(resposta?.error || "Não foi possível assumir o atendimento.");
      await inserirMensagemSistema(a.numero, `Chat assumido por: ${meuNome}`, a.canal_id);
      await fetchAtendimentos();
    } catch (err: any) { notify(traduzirErro(err), "erro"); }
  };

  const pararBotDaLista = async (e: React.MouseEvent, a: Atendimento) => {
    e.stopPropagation();
    if (!user?.email) { notify("Usuário não identificado. Recarregue a página.", "aviso"); return; }
    if (!confirm(`Parar o BOT para ${a.nome}?\n\nO BOT vai parar de responder automaticamente. Você assume o atendimento.`)) return;
    try {
      const resposta = await wa("assumir", { atendimentoId: a.id, numero: a.numero, canalId: a.canal_id, workspaceId: wsId });
      if (!resposta?.success) throw new Error(resposta?.error || "Não foi possível assumir o atendimento.");
      await inserirMensagemSistema(a.numero, `BOT interrompido. Chat assumido por: ${meuNome}`, a.canal_id);
      await fetchAtendimentos();
      setAbaConversa("abertos");
      notify("BOT parado. Você assumiu o atendimento.", "sucesso", "Vá na aba 💬 Abertos pra continuar.");
    } catch (err: any) { notify(traduzirErro(err), "erro"); }
  };

  const assumirChat = async (numero: string, canalId?: number) => {
    if (!user?.email) { notify("Usuário não identificado. Recarregue a página.", "aviso"); return; }
    try {
      const atendimentoId = atendimentoAtivo?.numero === numero && (!canalId || atendimentoAtivo.canal_id === canalId)
        ? atendimentoAtivo.id
        : atendimentos.find(a => a.numero === numero && (!canalId || a.canal_id === canalId))?.id;
      if (!atendimentoId) throw new Error("Atendimento não identificado. Atualize a lista e tente novamente.");
      const resposta = await wa("assumir", { atendimentoId, numero, canalId, workspaceId: wsId });
      if (!resposta?.success) throw new Error(resposta?.error || "Não foi possível assumir o atendimento.");
      await inserirMensagemSistema(numero, `Chat assumido por: ${meuNome}`, canalId);
      await fetchAtendimentos();
      setAbaConversa("abertos");
    } catch (err: any) { notify(traduzirErro(err), "erro"); }
  };
  const finalizarChat = async (numero: string, canalId?: number) => {
    if (!isDono && !permissoes.finalizar_chat) { notify("Você não tem permissão para finalizar atendimentos.", "erro"); return; }
    if (!wsId) { notify("Workspace não carregado. Recarregue a página.", "erro"); return; }

    const canalFinalizacao = canalId || (atendimentoAtivo?.numero === numero ? atendimentoAtivo.canal_id : undefined);
    if (!canalFinalizacao) { notify("Atendimento sem canal. Nao foi possivel finalizar.", "erro"); return; }
    try {
      const resposta = await wa("finalizar", { numero, canalId: canalFinalizacao, workspaceId: wsId, quemFinalizou: user?.email });
      if (!resposta?.success) throw new Error(resposta?.error || "Nao foi possivel confirmar a finalizacao e o bloqueio.");
      await inserirMensagemSistema(numero, `Chat finalizado por: ${meuNome}`, canalFinalizacao);
      await fetchAtendimentos();
      // Mantém a aba e a lista montada para preservar a posição de rolagem.
      setAtendimentoAtivo(null);
      setHistorico([]);
      notify("Atendimento finalizado.", "sucesso");
    } catch (e: any) {
      console.error("Erro ao finalizar atendimento:", e);
      notify(traduzirErro(e), "erro");
    }
  };
  const devolverBot = async (numero: string, canalId?: number) => {
    await wa("devolver", { numero, canalId, workspaceId: wsId });
    await inserirMensagemSistema(numero, `Chat devolvido ao BOT por: ${meuNome}`, canalId);
    fetchAtendimentos();
  };

  const pararBotIA = async () => {
    if (!atendimentoAtivo) return;
    if (!user?.email) { notify("Usuário não identificado. Recarregue a página.", "aviso"); return; }
    const ehMeu = atendimentoAtivo.atendente === user.email;
    if (!ehMeu) {
      const nomeDono = usuariosWs.find(u => u.email === atendimentoAtivo.atendente)?.nome || atendimentoAtivo.atendente;
      if (!confirm(`Esse chat foi atribuído pela roleta a ${nomeDono}.\n\nDeseja assumir mesmo assim? (${nomeDono} vai perder o lead)`)) return;
    }
    try {
      await supabase.from("atendimentos").update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, atendente: user.email, status: "aberto" }).eq("id", atendimentoAtivo.id).eq("workspace_id", wsId);
      const resposta = await wa("assumir", { atendimentoId: atendimentoAtivo.id, numero: atendimentoAtivo.numero, canalId: atendimentoAtivo.canal_id, workspaceId: wsId });
      if (!resposta?.success) throw new Error(resposta?.error || "Não foi possível assumir o atendimento.");
      await inserirMensagemSistema(atendimentoAtivo.numero, `🛑 BOT/IA interrompido. Chat assumido por: ${meuNome}`, atendimentoAtivo.canal_id);
      await fetchAtendimentos();
      setAbaConversa("abertos");
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
  };
  const transferirParaFila = async (fila: string) => {
    if (!atendimentoAtivo) return;
    if (!isDono && !permissoes.transferir_chat) { notify("Você não tem permissão para transferir conversas.", "erro"); return; }
    try {
      await supabase.from("atendimentos").update({ fila }).eq("id", atendimentoAtivo.id).eq("workspace_id", wsId);
      await inserirMensagemSistema(atendimentoAtivo.numero, `Chat transferido para fila: ${fila}, por: ${meuNome}`, atendimentoAtivo.canal_id);
      await fetchAtendimentos(); setShowTransferir(false);
      notify(`Transferido para fila ${fila}.`, "sucesso");
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
  };

  const transferirParaAtendente = async (emailDestino: string, nomeDestino: string) => {
    if (!atendimentoAtivo) return;
    if (!emailDestino) { notify("Atendente sem email válido.", "aviso"); return; }
    if (!isDono && !permissoes.transferir_chat) { notify("Você não tem permissão para transferir conversas.", "erro"); return; }
    try {
      await supabase.from("atendimentos").update({ atendente: emailDestino, status: "aberto", bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true }).eq("id", atendimentoAtivo.id).eq("workspace_id", wsId);
      await inserirMensagemSistema(atendimentoAtivo.numero, `Chat transferido para: ${nomeDestino}, por: ${meuNome}`, atendimentoAtivo.canal_id);
      await fetchAtendimentos();
      setShowTransferir(false);
      notify(`Transferido para ${nomeDestino}.`, "sucesso");
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
  };

  const reabrirChat = async (a: Atendimento) => {
    if (!user?.email) { notify("Usuário não identificado. Recarregue a página.", "aviso"); return; }
    if (!confirm(`Reabrir atendimento de ${a.nome}?\n\nO chat volta para a aba "Abertos" e você passa a ser o atendente.`)) return;
    try {
      await supabase.from("atendimentos").update({ status: "aberto", atendente: user.email, bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true }).eq("id", a.id).eq("workspace_id", wsId);
      await inserirMensagemSistema(a.numero, `Atendimento REABERTO por: ${meuNome}`, a.canal_id);
      await fetchAtendimentos();
      setAbaConversa("abertos");
      setAtendimentoAtivo({ ...a, status: "aberto", atendente: user.email });
      notify("Atendimento reaberto. Você é o atendente agora.", "sucesso");
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
  };

  const limparFiltros = () => { setFiltroFila("todas"); setFiltroAtendente("todos"); setFiltroEtiqueta("todas"); setFiltroCanal("todos"); setFiltroTempo("tudo"); setFiltroDataLead("todas"); setDataLeadDe(""); setDataLeadAte(""); };
  // 📅 "08/12 09:14" (com ano se não for o ano atual)
  const dataDoLead = (iso?: string | null) => {
    if (!iso) return "";
    const d = new Date(iso); if (isNaN(d.getTime())) return "";
    const mesmoAno = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", ...(mesmoAno ? {} : { year: "2-digit" }) }) + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  };

  const abrirAtendimento = async (a: Atendimento) => {
    setAtendimentoAtivo(a);
    setHistorico([]);
    setNaoLidasPorAtendimento(prev => { const novo = { ...prev }; delete novo[a.id]; return novo; });
    if (ultimaQtdNaoLidasRef.current[a.id]) { ultimaQtdNaoLidasRef.current = { ...ultimaQtdNaoLidasRef.current, [a.id]: 0 }; }
    try {
      await supabase.from("atendimentos").update({ visualizado_em: new Date().toISOString() }).eq("id", a.id).eq("workspace_id", wsId);
      setAtendimentos(prev => prev.map(x => x.id === a.id ? { ...x, visualizado_em: new Date().toISOString() } : x));
    } catch (e) { console.warn("Falha ao marcar visualizado_em (não bloqueia uso):", e); }
  };

  // Abre a conversa pedida no endereço (?numero=…): botão "Abrir conversa" da pasta da venda e toque na notificação.
  const numeroPedidoRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const n = new URLSearchParams(window.location.search).get("numero");
    if (n) numeroPedidoRef.current = n.replace(/\D/g, "");
  }, []);
  useEffect(() => {
    const pedido = numeroPedidoRef.current;
    if (!pedido || !atendimentos.length) return;
    const fim = pedido.slice(-8), ddd = (pedido.startsWith("55") && pedido.length >= 12 ? pedido.slice(2) : pedido).slice(0, 2);
    const alvo = atendimentos.find((a) => { const d = String(a.numero || "").replace(/\D/g, ""); const semPais = d.startsWith("55") && d.length >= 12 ? d.slice(2) : d; return d.endsWith(fim) && semPais.slice(0, 2) === ddd; });
    if (alvo) { numeroPedidoRef.current = null; void abrirAtendimento(alvo); }
  }, [atendimentos]); // eslint-disable-line react-hooks/exhaustive-deps

  const tempoRelativo = (data: string) => { const d = Math.floor((Date.now() - new Date(data).getTime()) / 60000); return d < 1 ? "agora" : d < 60 ? `${d}min` : d < 1440 ? `${Math.floor(d/60)}h` : `${Math.floor(d/1440)}d`; };
  const horaMsg = (data: string) => new Date(data).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const dataHoraMsg = (data: string) => new Date(data).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  // 📅 Separador de dia no chat (estilo WhatsApp): Hoje, Ontem, dia da semana ou data.
  const chaveDia = (data?: string | null) => {
    if (!data) return "";
    const d = new Date(data);
    return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  };
  const rotuloDia = (data: string) => {
    const d = new Date(data);
    const inicio = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const dias = Math.round((inicio(new Date()) - inicio(d)) / 86400000);
    if (dias === 0) return "Hoje";
    if (dias === 1) return "Ontem";
    if (dias > 1 && dias < 7) {
      const s = d.toLocaleDateString("pt-BR", { weekday: "long" });
      return s.charAt(0).toUpperCase() + s.slice(1);
    }
    return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
  };
  const separadorDia = (i: number) => {
    const atual = historico[i];
    const dia = chaveDia(atual?.created_at);
    if (!dia || (i > 0 && chaveDia(historico[i - 1]?.created_at) === dia)) return null;
    return (
      <div style={{ display: "flex", justifyContent: "center", margin: "8px 0 4px", position: "sticky", top: 0, zIndex: 2 }}>
        <span style={{ background: "#ffffff", color: "#475569", fontSize: 12, fontWeight: 700, padding: "5px 14px", borderRadius: 999, boxShadow: "0 1px 3px rgba(16,24,40,.08)" }}>
          {rotuloDia(atual.created_at as string)}
        </span>
      </div>
    );
  };
  const formatTempo = (s: number) => `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`;

  const salvarCampoContato = async (campo: string, valor: any) => {
    if (!atendimentoAtivo) return;
    setSalvandoContato(true);
    try {
      const { error } = await supabase.from("atendimentos").update({ [campo]: valor }).eq("id", atendimentoAtivo.id).eq("workspace_id", wsId);
      if (error) { notify(traduzirErro(error), "erro"); setSalvandoContato(false); return; }
      setAtendimentoAtivo({ ...atendimentoAtivo, [campo]: valor });
      setAtendimentos(prev => prev.map(a => a.id === atendimentoAtivo.id ? { ...a, [campo]: valor } : a));
    } catch (e: any) { notify(traduzirErro(e), "erro"); }
    setSalvandoContato(false);
  };

  const exportarPDF = () => {
    if (!atendimentoAtivo) return;
    const janela = window.open("", "_blank", "width=800,height=600");
    if (!janela) { notify("Pop-up bloqueado pelo navegador. Permita pop-ups deste site.", "aviso"); return; }
    const linhas = historico.filter(m => m.de !== "sistema" || podeVerTudo).map(m => {
      const cls = m.de === "cliente" ? "cliente" : m.de === "bot" ? "bot" : m.de === "sistema" ? "sistema" : "atendente";
      const quem = m.de === "cliente" ? "Cliente" : m.de === "bot" ? "BOT" : m.de === "sistema" ? "Sistema" : "Atendente";
      const corpo = isAudioMsg(m.mensagem) ? "🎤 [Áudio]" : (m.mensagem || "").replace(/</g, "&lt;");
      const quando = m.created_at ? new Date(m.created_at).toLocaleString("pt-BR") : "";
      return `<div class="msg ${cls}"><div>${corpo}</div><div class="meta">${quem} • ${quando}</div></div>`;
    }).join("");
    const html = `<html><head><title>Histórico ${atendimentoAtivo.nome}</title><style>body{font-family:Arial;padding:20px}h1{color:#059669}.msg{padding:10px;margin:5px 0;border-radius:8px;max-width:60%}.cliente{background:#E6ECEA;margin-right:auto}.atendente{background:#D1FAE5;margin-left:auto;text-align:right}.bot{background:#D1FAE5;margin-left:auto;text-align:right}.sistema{background:#F1F5F4;margin:10px auto;text-align:center;font-style:italic;color:#64748B}.meta{font-size:10px;color:#64748B}</style></head><body><h1>Histórico — ${atendimentoAtivo.nome}</h1><p><b>Número:</b> ${atendimentoAtivo.numero}<br><b>Canal:</b> ${nomeDoCanal(atendimentoAtivo.canal_id)}<br><b>Fila:</b> ${atendimentoAtivo.fila || "—"}<br><b>Exportado em:</b> ${new Date().toLocaleString("pt-BR")}</p><hr>${linhas}</body></html>`;
    janela.document.write(html); janela.document.close();
    setTimeout(() => janela.print(), 500);
  };

  const numeroSanitizado = (num: string) => (num || "").replace(/\D/g, "");
  const etiquetasAplicadas = etiquetasWorkspace.filter(e => etiquetasAtendimento.includes(e.id));

  const abas = [
    ...(esconderAutomatico ? [] : [{ key: "automatico", label: "Automático", icon: "🤖", color: "var(--w-600)", count: contadoresAbas.automatico }]),
    { key: "aguardando", label: "Aguardando", icon: "⏳", color: "#f59e0b", count: contadoresAbas.aguardando },
    { key: "abertos", label: "Abertos", icon: "💬", color: "var(--w-600)", count: contadoresAbas.abertos },
    { key: "finalizados", label: "Finalizados", icon: "✅", color: "var(--w-600)", count: contadoresAbas.finalizados },
  ];

  const renderBotaoAcaoLista = (a: Atendimento) => {
    const aba = classificarAba(a);
    if (aba === "automatico") return <button onClick={(e) => pararBotDaLista(e, a)} title="Parar BOT e assumir" style={{ background: "#FEF2F2", color: "#B91C1C", border: "none", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, cursor: "pointer", fontWeight: 800, whiteSpace: "nowrap" }}>Parar bot</button>;
    if (aba === "aguardando") return <button onClick={(e) => assumirChatDaLista(e, a)} title="Assumir atendimento" style={{ background: "linear-gradient(140deg, var(--w-500), var(--w-600))", color: "#FFFFFF", border: "none", borderRadius: 999, padding: "5px 14px", fontSize: 11.5, cursor: "pointer", fontWeight: 800, whiteSpace: "nowrap", boxShadow: "0 4px 10px -4px rgba(5,150,105,.8)" }}>Atender</button>;
    if (aba === "finalizados") return <button onClick={(e) => { e.stopPropagation(); reabrirChat(a); }} title="Reabrir esta conversa" style={{ background: "var(--w-50)", color: "var(--w-700)", border: "none", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, cursor: "pointer", fontWeight: 800, whiteSpace: "nowrap" }}>Reabrir</button>;
    return null;
  };

  const acaoPainel: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, width: "100%", height: 46, padding: "0 16px", background: "#FFFFFF", color: "#0F172A", border: "none", borderRadius: 14, fontSize: 13.5, fontWeight: 700, cursor: "pointer", boxShadow: "0 1px 2px rgba(16,24,40,.04), 0 8px 20px -14px rgba(16,24,40,.2)" };
  const botaoComp: React.CSSProperties = { width: 40, height: 40, flexShrink: 0, borderRadius: 12, border: 0, background: "#FFFFFF", color: "#475569", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", boxShadow: "0 1px 3px rgba(16,24,40,.08)", padding: 0 };
  const botaoToolbar = (cor: string = "#475569") => ({
    background: cor === "#475569" || cor === "#64748B" ? "#F3F6F5" : `${cor}14`,
    border: "none",
    color: cor, cursor: "pointer" as const, fontSize: 15, width: 40, height: 40, padding: 0, borderRadius: 11,
    display: "flex" as const, alignItems: "center" as const, justifyContent: "center" as const, transition: "all 0.15s" as const,
  });

  return (
    <div className="a2-chat-cartao" style={{ display: "flex", flex: 1, height: "100%", minHeight: 0, width: "100%", minWidth: 0, overflow: "hidden", background: "#FFFFFF", borderRadius: isMobile ? 0 : 20, boxShadow: isMobile ? "none" : "0 1px 2px rgba(16,24,40,.05), 0 12px 32px -12px rgba(16,24,40,.14)" }}>
      {/* 🔔 CSS de animação da bolinha azul piscando (notificação não lida) */}
      <style>{`
        @keyframes pulseBlue {
          0%, 100% { opacity: 1; transform: translateY(-50%) scale(1); }
          50% { opacity: 0.5; transform: translateY(-50%) scale(1.4); }
        }
        @keyframes spin-icon {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>

      {/* LISTA ESQUERDA — mobile: 100% largura quando nenhum chat aberto, esconde quando chat aberto */}
      <div style={{ width: isMobile ? "100%" : 340, background: tema.sidebarBg, borderRight: `1px solid ${tema.bordaSutil}`, display: isMobile && atendimentoAtivo ? "none" : "flex", flexDirection: "column" }}>
        <div style={{ padding: isMobile ? "14px 14px 10px 58px" : "18px 16px 10px", background: tema.sidebarBg, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h1 style={{ margin: 0, marginRight: "auto", fontSize: 22, fontWeight: 800, letterSpacing: "-.01em", color: "#0F172A" }}>Conversas</h1>
          {/* 📲 Notificação no celular/computador mesmo com o navegador fechado (push) */}
          <button onClick={alternarPush} title={pushEstado === "ativo" ? "Notificações no aparelho ligadas (clique para desligar)" : "Receber notificação de novas mensagens neste aparelho, mesmo com o navegador fechado"}
            style={{ height: 36, borderRadius: 11, background: pushEstado === "ativo" ? "var(--w-50)" : "#FFFFFF", border: "none", boxShadow: "0 1px 2px rgba(16,24,40,.06), inset 0 0 0 1px #EEF2F1", color: pushEstado === "ativo" ? "var(--w-600)" : "#64748B", cursor: "pointer", padding: "0 10px", display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 800, whiteSpace: "nowrap" }}>
            <span style={{ fontSize: 15 }}>📲</span>{pushEstado === "ativo" ? "" : "Notificar"}
          </button>
          {/* 🔔 Toggle de som das notificações — preferência salva no localStorage por usuário */}
          <button onClick={toggleSom} title={somAtivo ? "Som ligado (clique pra silenciar)" : "Som silenciado (clique pra ativar)"}
            style={{ width: 36, height: 36, borderRadius: 11, background: somAtivo ? "var(--w-50)" : "#FFFFFF", border: "none", boxShadow: "0 1px 2px rgba(16,24,40,.06), inset 0 0 0 1px #EEF2F1", color: somAtivo ? "var(--w-600)" : "#64748B", cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" }}>
            <Icone nome={somAtivo ? "sino" : "sinoMudo"} tamanho={16} />
          </button>
          {/* 🆕 Atualizar — agora com feedback visual de spin (animação CSS spin-icon) */}
          <button onClick={atualizarManual} title="Atualizar lista e mensagens" disabled={atualizando}
            style={{ width: 36, height: 36, borderRadius: 11, background: atualizando ? "var(--w-50)" : "#FFFFFF", border: "none", boxShadow: "0 1px 2px rgba(16,24,40,.06), inset 0 0 0 1px #EEF2F1", color: atualizando ? "var(--w-600)" : "#64748B", cursor: atualizando ? "wait" : "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" }}>
            <span style={{ display: "inline-flex", animation: atualizando ? "spin-icon 0.6s linear infinite" : "none" }}><Icone nome="atualizar" tamanho={16} /></span>
          </button>
          {/* 🆕 Botão de filtros — visual tech, badge laranja se ativo */}
          <button onClick={() => setShowFiltros(!showFiltros)} title="Filtros"
            style={{ width: 36, height: 36, borderRadius: 11, background: temFiltroAtivo || showFiltros ? "var(--w-50)" : "#FFFFFF", border: "none", boxShadow: "0 1px 2px rgba(16,24,40,.06), inset 0 0 0 1px #EEF2F1", color: temFiltroAtivo || showFiltros ? "var(--w-600)" : "#64748B", cursor: "pointer", padding: 0, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" }}>
            <Icone nome="filtro" tamanho={16} />{temFiltroAtivo && <span style={{ position: "absolute", top: 5, right: 5, width: 8, height: 8, background: "#f59e0b", borderRadius: "50%", boxShadow: "0 0 0 2px #ffffff" }} />}
          </button>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, background: "#FFFFFF", borderRadius: 12, padding: "0 12px", height: 42, color: "#64748B", boxShadow: "0 1px 2px rgba(16,24,40,.06), inset 0 0 0 1px #EEF2F1" }}>
            <Icone nome="busca" tamanho={16} />
            <input
              aria-label="Buscar conversa"
              placeholder="Buscar por nome, número ou mensagem"
              value={busca}
              onChange={e => setBusca(e.target.value)}
              className="a2-input-limpo"
              style={{ border: 0, outline: "none", background: "transparent", fontSize: 14, width: "100%", minWidth: 0, color: "#0F172A", padding: 0 }}
            />
            {buscandoMsgs && <span style={{ width: 14, height: 14, flexShrink: 0, border: `2px solid ${tema.accent}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin-icon 0.6s linear infinite" }} />}
          </label>
        </div>

        {/* 👥 Seletor de equipe — só pra quem vê tudo (dono/supervisor) */}
        {podeVerTudo && (
          <div style={{ padding: "0 16px 10px", background: tema.sidebarBg, display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}><EquipeSelector /></div>
          </div>
        )}

        {showFiltros && (
          <div style={{ background: "#FFFFFF", margin: "0 12px 10px", borderRadius: 14, boxShadow: "0 1px 2px rgba(16,24,40,.05), 0 10px 24px -14px rgba(16,24,40,.25)", padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: tema.textoFraco, fontSize: 11, fontWeight: "bold" }}>Filtros</span>
              {temFiltroAtivo && <button onClick={limparFiltros} style={{ background: "none", border: "none", color: "#dc2626", fontSize: 11, cursor: "pointer" }}>Limpar</button>}
            </div>
            {/* 🆕 FILTRO DE TEMPO — primeira opção, mais usado */}
            <select value={filtroTempo} onChange={e => setFiltroTempo(e.target.value as any)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }}>
              <option value="tudo">Mostrar tudo (sem filtro de tempo)</option>
              <option value="sem_resposta">Não respondidos ainda</option>
              <option value="ultima_hora">Última hora</option>
              <option value="ultimos_15min">Últimos 15 minutos</option>
            </select>
            {/* 📅 Data do lead (quando entrou) */}
            <select value={filtroDataLead} onChange={e => setFiltroDataLead(e.target.value as any)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }}>
              <option value="todas">📅 Leads de qualquer data</option>
              <option value="hoje">📅 Leads de hoje</option>
              <option value="ontem">📅 Leads de ontem</option>
              <option value="7d">📅 Leads dos últimos 7 dias</option>
              <option value="30d">📅 Leads dos últimos 30 dias</option>
              <option value="periodo">📅 Escolher período…</option>
            </select>
            {filtroDataLead === "periodo" && (
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <label style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3, fontSize: 11, color: tema.textoFraco, fontWeight: 700 }}>De
                  <input type="date" value={dataLeadDe} max={dataLeadAte || undefined} onChange={e => setDataLeadDe(e.target.value)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }} />
                </label>
                <label style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3, fontSize: 11, color: tema.textoFraco, fontWeight: 700 }}>Até
                  <input type="date" value={dataLeadAte} min={dataLeadDe || undefined} onChange={e => setDataLeadAte(e.target.value)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }} />
                </label>
              </div>
            )}
            {canais.length > 1 && (
              <select value={filtroCanal} onChange={e => setFiltroCanal(e.target.value)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }}>
                <option value="todos">Todos os canais</option>
                {canais.map(c => <option key={c.id} value={String(c.id)}>{c.tipo === "waba" ? "🔗" : "📱"} {c.nome}</option>)}
              </select>
            )}
            <select value={filtroFila} onChange={e => setFiltroFila(e.target.value)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }}>
              <option value="todas">Todas as filas</option>
              {filas.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
            {podeVerTudo && (
              <select value={filtroAtendente} onChange={e => setFiltroAtendente(e.target.value)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }}>
                <option value="todos">Todos os atendentes</option>
                {atendentesEmails.map(a => <option key={a} value={a}>{a === "BOT" ? "🤖 BOT" : "👤 " + nomeDoAtendente(a)}</option>)}
              </select>
            )}
            <select value={filtroEtiqueta} onChange={e => setFiltroEtiqueta(e.target.value)} style={{ ...inputSm, background: ehClaro ? "#ffffff" : "#D1FAE5", border: ehClaro ? `1px solid ${tema.bordaSutil}` : "none", color: tema.textoForte }}>
              <option value="todas">Todas as etiquetas</option>
              {etiquetasWorkspace.map(et => <option key={et.id} value={et.id.toString()}>{et.icone} {et.nome}</option>)}
            </select>
          </div>
        )}

        {/* 🎨 ABAS com ícones em containers coloridos — visual tech consistente com editor de fluxos */}
        <div role="tablist" aria-label="Situação das conversas" style={{ display: "flex", gap: 3, background: "#EEF2F1", padding: 4, borderRadius: 12, margin: "0 12px 8px" }}>
          {abas.map(t => {
            const ativa = abaConversa === t.key;
            const badgeLabel = t.count > 999 ? "999+" : String(t.count);
            return (
              <button key={t.key} role="tab" aria-selected={ativa} onClick={() => setAbaConversa(t.key as any)} title={t.label}
                style={{ flex: 1, minWidth: 0, border: 0, background: ativa ? "#FFFFFF" : "transparent", borderRadius: 9, padding: "7px 2px", fontSize: 11.5, letterSpacing: "-.01em", fontWeight: ativa ? 800 : 600, color: ativa ? "#0F172A" : "#64748B", cursor: "pointer", boxShadow: ativa ? "0 2px 6px rgba(16,24,40,.1)" : "none", display: "flex", flexDirection: "column", alignItems: "center", gap: 1, transition: "all 0.15s", whiteSpace: "nowrap" }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>{t.label}</span>
                <span style={{ fontSize: 11.5, fontWeight: 800, color: ativa ? "var(--w-600)" : "#94A3B8" }}>{badgeLabel}</span>
              </button>
            );
          })}
        </div>

        {abaConversa === "finalizados" && podeVerTudo && (
          <div style={{ background: "#FFFFFF", margin: "0 12px 8px", borderRadius: 14, boxShadow: "0 1px 2px rgba(16,24,40,.05), inset 0 0 0 1px #EEF2F1", padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ color: "#0F172A", fontSize: 12.5, fontWeight: 800, margin: 0 }}>
                {mostrarTodosFinalizados ? "Todos os finalizados" : "Só os meus finalizados"}
              </p>
              <p style={{ color: "#64748B", fontSize: 11, margin: "2px 0 0", fontWeight: 500 }}>
                {mostrarTodosFinalizados ? "Visualizando de todos os atendentes" : "Ative pra ver os de outros atendentes"}
              </p>
            </div>
            <button onClick={() => setMostrarTodosFinalizados(!mostrarTodosFinalizados)}
              style={{ width: 40, height: 22, background: mostrarTodosFinalizados ? "var(--w-600)" : "#CBD5E1", borderRadius: 11, cursor: "pointer", border: "none", position: "relative", flexShrink: 0, boxShadow: "inset 0 1px 2px rgba(0,0,0,0.08)" }}>
              <div style={{ width: 16, height: 16, background: "white", borderRadius: "50%", position: "absolute", top: 3, left: mostrarTodosFinalizados ? 21 : 3, transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
            </button>
          </div>
        )}

        {/* 🆕 Aba Aguardando — botão pra limpar pendentes antigos (só dono/supervisor pode) */}
        {abaConversa === "aguardando" && podeVerTudo && (() => {
          const qtde2dias = contarPendentesAntigos(2);
          if (qtde2dias === 0) return null;
          return (
            <div style={{ background: "#FFF7ED", margin: "0 12px 8px", borderRadius: 14, padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ color: "#9A3412", fontSize: 12.5, fontWeight: 800, margin: 0 }}>
                  {qtde2dias} pendente(s) há +2 dias
                </p>
                <p style={{ color: tema.textoFraco, fontSize: 12, margin: "2px 0 0" }}>
                  Encerra atendimentos sem interação recente
                </p>
              </div>
              <button onClick={() => setShowEncerrarAntigos(true)}
                style={{ background: "#EA580C", color: "#FFFFFF", border: "none", borderRadius: 999, padding: "6px 14px", fontSize: 11.5, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>
                Limpar
              </button>
            </div>
          );
        })()}

        {/* 🆕 Badge informativa: avisa que está buscando em mensagens */}
        {busca.trim().length >= 3 && atendimentosComMatch !== null && (
          <div style={{ padding: "8px 14px", background: ehClaro ? "#D1FAE5" : "#1e3a5f", borderBottom: `1px solid ${tema.bordaSutil}`, fontSize: 11, color: ehClaro ? "#065F46" : "#6EE7B7" }}>
            Busca por <b>"{busca}"</b> — {atendimentosFiltrados.length} atendimento(s) encontrado(s) nesta aba
          </div>
        )}
        {busca.trim().length > 0 && busca.trim().length < 3 && (
          <div style={{ padding: "8px 14px", background: ehClaro ? "#fef3c7" : "#3a2e0a", borderBottom: `1px solid ${tema.bordaSutil}`, fontSize: 11, color: ehClaro ? "#92400e" : "#fcd34d" }}>
            Digite 3+ caracteres pra buscar também nas mensagens
          </div>
        )}

        <div style={{ padding: "0 16px 6px", background: tema.sidebarBg }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, color: "#64748B", fontSize: 12, fontWeight: 600 }}>
            Última mensagem
            <select aria-label="Ordenar atendimentos pela última mensagem enviada ou recebida" value={ordemAtendimentos}
              onChange={e => setOrdemAtendimentos(e.target.value as OrdemAtendimentos)}
              style={{ ...inputSm, flex: 1, minWidth: 0, border: "none", background: "transparent", fontWeight: 700, color: "#334155", padding: "4px 2px", cursor: "pointer" }}>
              <option value="recentes">Mais novos primeiro</option>
              <option value="antigos">Mais antigos primeiro</option>
            </select>
          </label>
        </div>
        <div ref={listaAtendimentosRef}
          onScroll={e => { posicaoListaRef.current = capturarPosicaoLista(e.currentTarget, atendimentoAtivo?.id); }}
          style={{ overflowY: "auto", flex: 1, minHeight: 0, overflowAnchor: "none", background: tema.listaItem, padding: "6px 10px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
          {atendimentosFiltrados.length === 0 ? (
            <div style={{ padding: 32, textAlign: "center" }}>
              <span style={{ width: 52, height: 52, borderRadius: 16, background: "var(--w-50)", color: "var(--w-600)", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: 10 }}><Icone nome="chat" tamanho={24} /></span>
              <p style={{ color: tema.textoFraco, fontSize: 13 }}>{temFiltroAtivo ? "Nenhum resultado para os filtros" : `Nenhum atendimento em ${abas.find(a => a.key === abaConversa)?.label.toLowerCase()}`}</p>
            </div>
          ) : atendimentosFiltrados.map(a => {
            const aba = classificarAba(a);
            const naoLidas = naoLidasPorAtendimento[a.id] || 0;
            const temNaoLidas = naoLidas > 0 && atendimentoAtivo?.id !== a.id;
            return (
              <div key={a.id} data-atendimento-id={a.id} onClick={() => abrirAtendimento(a)}
                className={`a2-chat-item${atendimentoAtivo?.id === a.id ? " sel" : ""}`}
                style={{ padding: "12px 12px", borderRadius: 16, cursor: "pointer", flexShrink: 0, background: atendimentoAtivo?.id === a.id ? "#FFFBEB" : "#FFFFFF", boxShadow: atendimentoAtivo?.id === a.id ? "0 2px 4px rgba(16,24,40,.04), 0 10px 24px -14px rgba(217,119,6,.35), inset 0 0 0 1.5px #FDE68A" : "0 1px 2px rgba(16,24,40,.05), 0 6px 16px -10px rgba(16,24,40,.18)", position: "relative", transition: "background .12s, box-shadow .12s" }}>
                {temNaoLidas && (
                  <span style={{ position: "absolute", left: 3, top: "50%", transform: "translateY(-50%)", width: 6, height: 6, background: tema.accent, borderRadius: "50%", animation: "pulseBlue 1.5s ease-in-out infinite", zIndex: 1 }} />
                )}
                <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                  <div style={{ width: 44, height: 44, borderRadius: 14, background: corAvatar(a.nome || a.numero).bg, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: corAvatar(a.nome || a.numero).fg, fontWeight: 800, fontSize: 14 }}>
                    {iniciaisNome(a.nome || a.numero)}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 2, gap: 8 }}>
                      <span style={{ color: "#0F172A", fontSize: 14, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>{a.nome}</span>
                      <span style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
                        <span style={{ color: temNaoLidas ? "var(--w-700)" : "#64748B", fontSize: 12, fontWeight: temNaoLidas ? 800 : 600 }}>{tempoRelativo(dataUltimaMensagem(a))}</span>
                        <button type="button" title={conversasFixadas.has(a.id) ? "Desafixar conversa" : "Fixar conversa"}
                          aria-label={conversasFixadas.has(a.id) ? "Desafixar conversa" : "Fixar conversa"}
                          aria-pressed={conversasFixadas.has(a.id)} disabled={!fixadasCarregadas}
                          onClick={e => {
                            e.stopPropagation();
                            if (!alternarConversaFixada(a.id)) notify("Não foi possível salvar a conversa fixada neste navegador.", "aviso");
                          }}
                          style={{ width: 26, height: 26, padding: 4, borderRadius: 6, border: "none", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", color: conversasFixadas.has(a.id) ? tema.accent : tema.textoFraco, background: conversasFixadas.has(a.id) ? `${tema.accent}22` : "transparent" }}>
                          <svg width="15" height="15" viewBox="0 0 24 24" fill={conversasFixadas.has(a.id) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M8 3h8l-1 7 4 4v2H5v-2l4-4-1-7Z" /><path d="M12 16v6" />
                          </svg>
                        </button>
                      </span>
                    </div>
                    <p style={{ color: "#94A3B8", fontSize: 11.5, margin: "0 0 3px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {numeroSanitizado(a.numero)}{a.canal_id && <span style={{ color: "#64748B" }}> • {iconeCanal(a.canal_id, a.origem)} {nomeDoCanal(a.canal_id, a.origem)}</span>}
                    </p>
                    {a.created_at && (
                      <p title={`Lead entrou em ${new Date(a.created_at).toLocaleString("pt-BR")}`} style={{ margin: "0 0 3px", fontSize: 11.5, color: "#475569", fontWeight: 700, display: "flex", alignItems: "center", gap: 4 }}>
                        <span aria-hidden="true">📅</span> Lead: {dataDoLead(a.created_at)}
                      </p>
                    )}
                    <p style={{ color: temNaoLidas ? "#0F172A" : "#475569", fontSize: 13, fontWeight: temNaoLidas ? 700 : 500, margin: "0 0 6px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {isAudioMsg(a.mensagem) ? "Mensagem de áudio" : a.mensagem}
                    </p>
                    {(() => {
                      const ids = etiquetasPorAtendimento[a.id] || [];
                      if (ids.length === 0) return null;
                      const etiqs = etiquetasWorkspace.filter(e => ids.includes(e.id));
                      if (etiqs.length === 0) return null;
                      return (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 6 }}>
                          {etiqs.map(et => (
                            <span key={et.id} style={{ background: et.cor || "var(--w-600)", color: "#FFFFFF", fontSize: 11.5, padding: "3px 9px", borderRadius: 999, fontWeight: 800, whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: 4, boxShadow: "0 2px 6px -2px rgba(15,23,42,.35)", textShadow: "0 1px 1px rgba(0,0,0,.18)" }}>
                              {et.icone && <span style={{ fontSize: 12, lineHeight: 1 }}><IconeEmoji e={et.icone} /></span>}{et.nome}
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                    <div style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                        {a.fila && <span style={{ background: "#F1F5F4", color: "#475569", fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999 }}>{a.fila}</span>}
                        {aba === "automatico" && <span style={{ background: "var(--w-50)", color: "var(--w-700)", fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999 }}>BOT</span>}
                        {aba === "aguardando" && <span style={{ background: "#FFF7ED", color: "#C2410C", fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999 }}>Aguardando</span>}
                        {(aba === "abertos" || aba === "finalizados") && a.atendente && a.atendente !== "BOT" && (
                          <>
                            <span style={{ background: "var(--w-50)", color: "var(--w-700)", fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999 }}>{nomeDoAtendente(a.atendente)}</span>
                          </>
                        )}
                        {temNaoLidas && (
                          <span style={{ background: "linear-gradient(140deg, var(--w-500), var(--w-600))", color: "#FFFFFF", fontSize: 11, fontWeight: 800, padding: "0 6px", minWidth: 20, height: 20, borderRadius: 999, display: "inline-flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 10px -4px rgba(5,150,105,.8)" }}>
                            {naoLidas > 99 ? "99+" : naoLidas}
                          </span>
                        )}
                      </div>
                      {renderBotaoAcaoLista(a)}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ÁREA DO CHAT — mobile: esconde quando nenhum chat aberto (mostra só a lista) */}
      <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden", display: isMobile && !atendimentoAtivo ? "none" : "flex", flexDirection: "column", background: tema.chatBg, backgroundImage: `var(--nicho-padrao-chat, ${WA_BG_A2})`, backgroundRepeat: "repeat", backgroundSize: "260px 260px", position: "relative", width: isMobile ? "100%" : "auto" }}>
        {atendimentoAtivo ? (
          <>
            <div style={{ padding: isMobile ? "8px 8px 8px 56px" : "14px 22px", borderBottom: "1px solid #EEF2F1", background: tema.headerBg, display: "flex", justifyContent: "space-between", alignItems: "center", gap: isMobile ? 6 : 12, flexShrink: 0, position: "relative", zIndex: 5 }}>
              {isMobile && (
                <button onClick={() => setAtendimentoAtivo(null)} title="Voltar para a lista"
                  style={{ background: "none", border: "none", color: "#475569", cursor: "pointer", fontSize: 24, padding: "4px 8px", marginLeft: -8, flexShrink: 0, lineHeight: 1 }}>←</button>
              )}
              <div onClick={() => setShowPainelContato(true)}
                style={{ display: "flex", gap: 12, alignItems: "center", flex: 1, minWidth: 0, cursor: "pointer", padding: "4px 8px", margin: "-4px -8px", borderRadius: 8, transition: "background 0.15s" }}
                onMouseEnter={e => (e.currentTarget.style.background = "#F1F5F4")}
                onMouseLeave={e => (e.currentTarget.style.background = "transparent")}>
                <div style={{ width: 44, height: 44, borderRadius: 14, background: "linear-gradient(140deg, var(--w-100), var(--w-200))", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--w-800)", fontWeight: 800, fontSize: 14 }}>
                  {iniciaisNome(atendimentoAtivo.nome || atendimentoAtivo.numero)}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h3 style={{ color: "#0F172A", fontSize: 16, fontWeight: 800, margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{atendimentoAtivo.nome}</h3>
                  <p style={{ color: "#64748B", fontSize: 12.5, fontWeight: 500, margin: "1px 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {atendimentoAtivo.fila || "—"} · {atendimentoAtivo.numero}
                    {atendimentoAtivo.canal_id && canais.length > 1 && <> • {iconeCanal(atendimentoAtivo.canal_id, atendimentoAtivo.origem)} {nomeDoCanal(atendimentoAtivo.canal_id, atendimentoAtivo.origem)}</>}
                    {atendimentoAtivo.atendente && atendimentoAtivo.atendente !== "BOT" && <> · atendido por {nomeDoAtendente(atendimentoAtivo.atendente)}</>}
                  </p>
                  {atendimentoAtivo.status === "resolvido" && atendimentoAtivo.bloqueado_ate && (() => {
                    const fim = new Date(atendimentoAtivo.bloqueado_ate).getTime();
                    const agora = Date.now();
                    if (agora >= fim) return null;
                    const minutosRest = Math.ceil((fim - agora) / 60000);
                    const horas = Math.floor(minutosRest / 60);
                    const min = minutosRest % 60;
                    const tempoFmt = horas > 0 ? `${horas}h${min > 0 ? ` ${min}min` : ""}` : `${minutosRest}min`;
                    const dataLib = new Date(fim).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
                    return (
                      <div style={{ marginTop: 5, background: "#dc262611", border: "1px solid #dc262633", borderRadius: 6, padding: "3px 8px", display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                        <span style={{ color: "#dc2626", fontWeight: "bold" }}>Bloqueado por {tempoFmt}</span>
                        <span style={{ color: "#94A3B8" }}>· libera {dataLib}</span>
                      </div>
                    );
                  })()}
                  {etiquetasAplicadas.length > 0 && (
                    <div style={{ display: "flex", gap: 4, marginTop: 4, flexWrap: "wrap" }}>
                      {etiquetasAplicadas.slice(0, 3).map(et => (
                        <span key={et.id} style={{ background: et.cor, color: "#FFFFFF", fontWeight: 800, fontSize: 12, padding: "2px 9px", borderRadius: 999, display: "inline-flex", alignItems: "center", gap: 4, boxShadow: "0 2px 6px -2px rgba(15,23,42,.35)" }}>
                          <span>{<IconeEmoji e={et.icone} />}</span> {et.nome}
                        </span>
                      ))}
                      {etiquetasAplicadas.length > 3 && <span style={{ color: "#64748B", fontSize: 12 }}>+{etiquetasAplicadas.length - 3}</span>}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: "flex", gap: 4, alignItems: "center", position: "relative", flexShrink: 0 }}>
                {permissoes.voip_usar !== false && (
                  <button onClick={() => iniciarChamada(atendimentoAtivo.numero, atendimentoAtivo.nome)} title="Ligar pro lead via softphone"
                    style={botaoToolbar("#059669")}><Icone nome="telefone" tamanho={17} /></button>
                )}
                {!isMobile && (
                  <button onClick={() => setShowPainelContato(true)} title="Ver dados do contato" style={botaoToolbar()}><Icone nome="usuario" tamanho={17} /></button>
                )}
                {!isMobile && (
                  <button onClick={() => fetchHistorico(atendimentoAtivo.numero, atendimentoAtivo.canal_id)} title="Atualizar mensagens" style={botaoToolbar()}><Icone nome="atualizar" tamanho={17} /></button>
                )}
                {atendimentoAtivo.status === "resolvido" ? (
                  <button onClick={() => reabrirChat(atendimentoAtivo)} title="Reabrir esta conversa — volta pra aba Abertos"
                    style={{ background: "linear-gradient(140deg, var(--w-500), var(--w-600))", border: "none", color: "#FFFFFF", cursor: "pointer", fontSize: 13, fontWeight: 800, height: 40, padding: "0 16px", borderRadius: 11, display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", marginLeft: 4, boxShadow: "0 8px 18px -8px rgba(5,150,105,.75)" }}>
                    Reabrir Conversa
                  </button>
                ) : (
                  <>
                    {(() => {
                      const atendenteEhEmailReal = !!atendimentoAtivo.atendente && !["BOT", "Humano"].includes(atendimentoAtivo.atendente);
                      const botAtivo = !atendimentoAtivo.bloqueado_ia && !atendimentoAtivo.bloqueado_fluxo;
                      if (atendimentoAtivo.atendente === "BOT" || (!atendenteEhEmailReal && atendimentoAtivo.status === "pendente")) {
                        return <button onClick={() => assumirChat(atendimentoAtivo.numero, atendimentoAtivo.canal_id)} title="Assumir atendimento (parar o bot)" style={{ ...botaoToolbar(), width: "auto", padding: "0 14px", gap: 6, fontSize: 13, fontWeight: 700, color: "#334155" }}><Icone nome="usuario" tamanho={16} /> Assumir</button>;
                      }
                      if (atendenteEhEmailReal && botAtivo) {
                        return <button onClick={pararBotIA} title="Parar BOT/IA e assumir a conversa" style={{ ...botaoToolbar("#dc2626"), width: "auto", padding: "0 14px", gap: 6, fontSize: 13, fontWeight: 700 }}><Icone nome="robo" tamanho={16} /> Parar bot</button>;
                      }
                      return <button onClick={() => devolverBot(atendimentoAtivo.numero, atendimentoAtivo.canal_id)} title="Devolver para o BOT" style={botaoToolbar()}><Icone nome="robo" tamanho={17} /></button>;
                    })()}
                    {!isMobile && (isDono || permissoes.transferir_chat) && (
                      <button onClick={() => setShowTransferir(!showTransferir)} title="Encaminhar para fila ou atendente"
                        style={{ ...botaoToolbar(), width: "auto", padding: "0 14px", gap: 6, fontSize: 13, fontWeight: 700, color: "#334155", background: showTransferir ? "var(--w-50)" : "#F3F6F5" }}>Transferir</button>
                    )}
                    {dadosRev && (
                      <button onClick={() => { setShowDadosRev(!showDadosRev); setShowTransferir(false); }}
                        title="Ver os dados do contrato que o cliente já passou e gerar a proposta"
                        style={{ background: showDadosRev ? "var(--w-100)" : "var(--w-50)", border: "none", color: "var(--w-700)", cursor: "pointer", fontSize: 13, fontWeight: 800, height: 40, padding: isMobile ? "0 10px" : "0 14px", borderRadius: 11, display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                        <Icone nome="raio" tamanho={15} />{!isMobile && "Gerar proposta"}
                        {dadosRev.faltando.length > 0 && <span style={{ background: "#FEF3C7", color: "#92400E", borderRadius: 99, fontSize: 11, fontWeight: 800, padding: "1px 7px" }}>{dadosRev.faltando.length}</span>}
                      </button>
                    )}
                    {dadosRev && (
                      <button onClick={() => { setShowRetorno(!showRetorno); setShowDadosRev(false); setShowTransferir(false); if (!showRetorno) { setFormRetorno({ dia: "", hora: "10:00", nota: "" }); atalhoRetorno(1); } }}
                        title={retornoDaConversa ? `Retorno marcado: ${quandoRetorno(retornoDaConversa.quando)}${retornoDaConversa.nota ? ` — ${retornoDaConversa.nota}` : ""}` : "Agendar retorno: você recebe um aviso no horário para chamar o cliente"}
                        style={{ background: retornoDaConversa ? "#FEF3C7" : "#F3F6F5", border: "none", color: retornoDaConversa ? "#92400E" : "#334155", cursor: "pointer", fontSize: 12.5, fontWeight: 800, height: 40, padding: "0 12px", borderRadius: 11, display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                        ⏰{!isMobile && (retornoDaConversa ? quandoRetorno(retornoDaConversa.quando) : "Retorno")}
                      </button>
                    )}
                    {(() => {
                      // 5.9 (versão simples): ligar pelo celular do vendedor ou pedir para o cliente ligar (grátis para a empresa).
                      const dig = numeroSanitizado(atendimentoAtivo.numero).replace(/\D/g, "");
                      if (dig.length < 10 || dig.length > 13 || /@g\.us/.test(String(atendimentoAtivo.numero))) return null;
                      const fone = dig.length <= 11 ? `55${dig}` : dig;
                      return (
                        <div style={{ position: "relative" }}>
                          <button onClick={() => setShowLigar((v) => !v)} title="Ligar para o cliente"
                            style={{ background: showLigar ? "var(--w-50)" : "#F3F6F5", border: "none", color: "#334155", cursor: "pointer", fontSize: 14, fontWeight: 800, height: 40, padding: "0 12px", borderRadius: 11, display: "flex", alignItems: "center", gap: 6 }}>
                            📞{!isMobile && <span style={{ fontSize: 12.5 }}>Ligar</span>}
                          </button>
                          {showLigar && (
                            <>
                              <div onClick={() => setShowLigar(false)} style={{ position: "fixed", inset: 0, zIndex: 109 }} />
                              <div style={{ position: "absolute", top: 46, right: 0, zIndex: 110, width: 290, background: "#fff", borderRadius: 14, boxShadow: "0 18px 40px -12px rgba(16,24,40,.35)", padding: 8, display: "flex", flexDirection: "column", gap: 4 }}>
                                {ehCanalWaba && (
                                  <button onClick={() => { setLigacaoWaba({ numero: fone, nome: atendimentoAtivo.nome, canalId: atendimentoAtivo.canal_id ?? "" }); setShowLigar(false); }}
                                    style={{ textAlign: "left", border: "1px solid #BBF7D0", cursor: "pointer", color: "#0F172A", padding: "10px 12px", borderRadius: 10, background: "#F0FDF4", fontSize: 13 }}>
                                    <b>🟢 Ligar pelo WhatsApp</b><div style={{ fontSize: 11.5, color: "#64748B" }}>Manda o pedido de autorização; quando o cliente permitir, a ligação começa aqui pelo computador</div>
                                  </button>
                                )}
                                <a href={`tel:+${fone}`} onClick={() => setShowLigar(false)} style={{ textDecoration: "none", color: "#0F172A", padding: "10px 12px", borderRadius: 10, background: "#F7FAF9", fontSize: 13 }}>
                                  <b>📱 Ligar pelo celular</b><div style={{ fontSize: 11.5, color: "#64748B" }}>Abre a ligação no seu celular (no PC, pelo app Vincular ao Celular)</div>
                                </a>
                                <button onClick={() => { setMensagem("Se preferir, pode me ligar aqui pelo WhatsApp mesmo: é só tocar no ícone do telefone 📞 no alto desta conversa. Fico no aguardo!"); setShowLigar(false); }}
                                  style={{ textAlign: "left", border: "none", cursor: "pointer", color: "#0F172A", padding: "10px 12px", borderRadius: 10, background: "#F7FAF9", fontSize: 13 }}>
                                  <b>💬 Pedir para o cliente ligar</b><div style={{ fontSize: 11.5, color: "#64748B" }}>Ligação que o cliente faz pelo WhatsApp não custa nada para a empresa</div>
                                </button>
                                <button onClick={() => { void navigator.clipboard?.writeText(`+${fone}`); setShowLigar(false); }}
                                  style={{ textAlign: "left", border: "none", cursor: "pointer", color: "#334155", padding: "8px 12px", borderRadius: 10, background: "transparent", fontSize: 12.5 }}>
                                  Copiar número +{fone}
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })()}                    {!dadosRev && !isMobile && (permissoes.vendas_proprio || permissoes.vendas_equipe) && atendimentoAtivo.atendente !== "BOT" && atendimentoAtivo.status !== "pendente" && (
                      <button onClick={() => window.open(`/crm/proposta?nome=${encodeURIComponent(atendimentoAtivo.nome)}&numero=${encodeURIComponent(numeroSanitizado(atendimentoAtivo.numero))}`, "_blank")}
                        title="Finalizar venda — abre a tela de proposta em nova aba"
                        style={{ background: "var(--w-50)", border: "none", color: "var(--w-700)", cursor: "pointer", fontSize: 13, fontWeight: 800, height: 40, padding: "0 14px", borderRadius: 11, display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                        Finalizar Venda
                      </button>
                    )}
                    {!isMobile && (isDono || permissoes.finalizar_chat) && (
                      <button onClick={() => { if (confirm(`Finalizar atendimento de ${atendimentoAtivo.nome}?`)) finalizarChat(atendimentoAtivo.numero, atendimentoAtivo.canal_id); }}
                        title="Finalizar atendimento" style={{ background: "linear-gradient(140deg, var(--w-500), var(--w-600))", border: "none", color: "#FFFFFF", cursor: "pointer", fontSize: 13, fontWeight: 800, height: 40, padding: "0 16px", borderRadius: 11, whiteSpace: "nowrap", boxShadow: "0 8px 18px -8px rgba(5,150,105,.75)" }}>Finalizar</button>
                    )}
                  </>
                )}
                {isMobile && atendimentoAtivo.status !== "resolvido" && (
                  <button onClick={() => setShowMenuMobileChat(!showMenuMobileChat)} title="Mais opções"
                    style={{ ...botaoToolbar(), fontSize: 20, fontWeight: "bold", background: showMenuMobileChat ? "var(--w-50)" : "#F3F6F5" }}>⋮</button>
                )}
                {isMobile && showMenuMobileChat && atendimentoAtivo.status !== "resolvido" && (
                  <>
                    <div onClick={() => setShowMenuMobileChat(false)} style={{ position: "fixed", inset: 0, zIndex: 109 }} />
                    <div style={{ position: "absolute", top: 48, right: 0, background: "#FFFFFF", borderRadius: 14, padding: 6, zIndex: 110, minWidth: 220, boxShadow: "0 2px 4px rgba(16,24,40,.06), 0 20px 40px -12px rgba(16,24,40,.28)" }}>
                      <button onClick={() => { setShowPainelContato(true); setShowMenuMobileChat(false); }}
                        style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#0F172A", padding: "10px 14px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6 }}
                        onMouseEnter={e => e.currentTarget.style.background = "#F3F6F5"} onMouseLeave={e => e.currentTarget.style.background = "none"}>
                        <span style={{ fontSize: 16 }}>👁️</span> Ver dados do contato
                      </button>
                      <button onClick={() => { fetchHistorico(atendimentoAtivo.numero, atendimentoAtivo.canal_id); setShowMenuMobileChat(false); }}
                        style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#0F172A", padding: "10px 14px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6 }}
                        onMouseEnter={e => e.currentTarget.style.background = "#F3F6F5"} onMouseLeave={e => e.currentTarget.style.background = "none"}>
                        <span style={{ fontSize: 16 }}>🔄</span> Atualizar mensagens
                      </button>
                      {(isDono || permissoes.transferir_chat) && (
                        <button onClick={() => { setShowTransferir(true); setShowMenuMobileChat(false); }}
                          style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#0F172A", padding: "10px 14px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6 }}
                          onMouseEnter={e => e.currentTarget.style.background = "#F3F6F5"} onMouseLeave={e => e.currentTarget.style.background = "none"}>
                          <span style={{ fontSize: 16 }}>↗️</span> Encaminhar
                        </button>
                      )}
                      {!dadosRev && (permissoes.vendas_proprio || permissoes.vendas_equipe) && atendimentoAtivo.atendente !== "BOT" && atendimentoAtivo.status !== "pendente" && (
                        <button onClick={() => { window.open(`/crm/proposta?nome=${encodeURIComponent(atendimentoAtivo.nome)}&numero=${encodeURIComponent(numeroSanitizado(atendimentoAtivo.numero))}`, "_blank"); setShowMenuMobileChat(false); }}
                          style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "#16a34a22", border: "none", color: "var(--w-600)", padding: "10px 14px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6, fontWeight: "bold", marginTop: 4 }}
                          onMouseEnter={e => e.currentTarget.style.background = "#16a34a44"} onMouseLeave={e => e.currentTarget.style.background = "#16a34a22"}>
                          <span style={{ fontSize: 16 }}>💰</span> Finalizar Venda
                        </button>
                      )}
                      {(isDono || permissoes.finalizar_chat) && (
                        <button onClick={() => { if (confirm(`Finalizar atendimento de ${atendimentoAtivo.nome}?`)) { finalizarChat(atendimentoAtivo.numero, atendimentoAtivo.canal_id); setShowMenuMobileChat(false); } }}
                          style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#dc2626", padding: "10px 14px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6, fontWeight: "bold", marginTop: 4, borderTop: "1px solid #2a3942" }}
                          onMouseEnter={e => e.currentTarget.style.background = "#dc262622"} onMouseLeave={e => e.currentTarget.style.background = "none"}>
                          <span style={{ fontSize: 16 }}>✓</span> Finalizar atendimento
                        </button>
                      )}
                    </div>
                  </>
                )}
                {showRetorno && (
                  <>
                    <div onClick={() => setShowRetorno(false)} style={{ position: "fixed", inset: 0, zIndex: 109 }} />
                    <div style={{ position: "absolute", top: 48, right: 0, background: "#FFFFFF", borderRadius: 14, padding: 14, zIndex: 110, width: 300, maxHeight: 480, overflowY: "auto", boxShadow: "0 2px 4px rgba(16,24,40,.06), 0 20px 40px -12px rgba(16,24,40,.28)" }}>
                      <div style={{ fontSize: 13.5, fontWeight: 800, color: "#0F172A" }}>Agendar retorno</div>
                      <p style={{ margin: "2px 0 10px", fontSize: 11.5, color: "#64748B" }}>No horário você recebe um aviso para chamar {String(atendimentoAtivo?.nome || "o cliente").split(" ")[0]}.</p>
                      {retornoDaConversa && (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, background: "#FFFBEB", borderRadius: 10, padding: "8px 10px", marginBottom: 10, fontSize: 12, color: "#92400E" }}>
                          <span style={{ flex: 1 }}>Marcado: <b>{quandoRetorno(retornoDaConversa.quando)}</b>{retornoDaConversa.nota ? ` · ${retornoDaConversa.nota}` : ""}</span>
                          <button onClick={() => apagarRetorno(retornoDaConversa.id)} style={{ border: 0, background: "none", color: "#B45309", cursor: "pointer", fontSize: 12, fontWeight: 800 }}>Tirar</button>
                        </div>
                      )}
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                        {[["Amanhã", () => atalhoRetorno(1)], ["Em 2 dias", () => atalhoRetorno(2)], ["Sexta", proximaSexta], ["Semana que vem", () => atalhoRetorno(7)]].map(([r, f]: any) => (
                          <button key={r} onClick={f} style={{ border: 0, background: "#F3F6F5", color: "#334155", borderRadius: 99, padding: "5px 10px", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}>{r}</button>
                        ))}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                        <input type="date" value={formRetorno.dia} onChange={(e) => setFormRetorno({ ...formRetorno, dia: e.target.value })} style={{ flex: 1, height: 36, borderRadius: 9, border: "1px solid #E2E8F0", padding: "0 8px", fontSize: 13 }} />
                        <input type="time" value={formRetorno.hora} onChange={(e) => setFormRetorno({ ...formRetorno, hora: e.target.value })} style={{ width: 92, height: 36, borderRadius: 9, border: "1px solid #E2E8F0", padding: "0 8px", fontSize: 13 }} />
                      </div>
                      <input value={formRetorno.nota} onChange={(e) => setFormRetorno({ ...formRetorno, nota: e.target.value })} maxLength={300} placeholder="Anotação (ex.: vai ver com a esposa)"
                        style={{ width: "100%", boxSizing: "border-box", height: 36, borderRadius: 9, border: "1px solid #E2E8F0", padding: "0 10px", fontSize: 13, marginBottom: 10 }} />
                      <button onClick={salvarRetorno} disabled={salvandoRetorno}
                        style={{ width: "100%", background: "linear-gradient(140deg, var(--w-500), var(--w-600))", border: "none", color: "#FFFFFF", cursor: "pointer", fontSize: 13, fontWeight: 800, height: 38, borderRadius: 10, opacity: salvandoRetorno ? 0.6 : 1 }}>
                        {salvandoRetorno ? "Salvando…" : retornoDaConversa ? "Remarcar" : "Agendar"}
                      </button>
                      {retornos.filter((r) => Date.parse(r.quando) > Date.now() - 3600000 && r.id !== retornoDaConversa?.id).length > 0 && (
                        <div style={{ marginTop: 12 }}>
                          <div style={{ fontSize: 11, fontWeight: 800, color: "#94A3B8", letterSpacing: 0.4, marginBottom: 4 }}>SEUS PRÓXIMOS RETORNOS</div>
                          {retornos.filter((r) => Date.parse(r.quando) > Date.now() - 3600000 && r.id !== retornoDaConversa?.id).slice(0, 8).map((r) => (
                            <button key={r.id} onClick={() => { setShowRetorno(false); window.open(`/chatbot?numero=${encodeURIComponent(r.numero)}`, "_self"); }}
                              style={{ display: "flex", width: "100%", gap: 8, border: 0, borderTop: "1px solid #F1F5F4", background: "none", padding: "6px 0", cursor: "pointer", textAlign: "left", fontSize: 12 }}>
                              <b style={{ color: "#0F172A", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.nome || r.numero}</b>
                              <span style={{ color: "#64748B", whiteSpace: "nowrap" }}>{quandoRetorno(r.quando)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
                {showDadosRev && dadosRev && (() => {
                  const { d, faltando } = dadosRev;
                  const campos: CampoRev[] = ["tipo", "nome", "documento", "banco", "valor_financiado", "parcela_atual", "prazo", "pagas", "atrasadas", ...(d.tipo === "veiculo" ? ["modelo", "ano"] as CampoRev[] : []), "data_contrato"];
                  const mostrar = (k: CampoRev) => {
                    const v = d[k];
                    if (v === undefined || v === "") return null;
                    if (k === "valor_financiado" || k === "parcela_atual") return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
                    if (k === "tipo") return v === "veiculo" ? "Veículo" : v === "imovel" ? "Imóvel" : "Empréstimo";
                    if (k === "data_contrato") { const [a, m] = String(v).split("-"); return `${m}/${a}`; }
                    return String(v);
                  };
                  const pedir = mensagemPedirFaltantes(d);
                  return (
                    <>
                      <div onClick={() => setShowDadosRev(false)} style={{ position: "fixed", inset: 0, zIndex: 109 }} />
                      <div style={{ position: "absolute", top: 48, right: 0, background: "#FFFFFF", borderRadius: 14, padding: 14, zIndex: 110, width: 300, maxHeight: 480, overflowY: "auto", boxShadow: "0 2px 4px rgba(16,24,40,.06), 0 20px 40px -12px rgba(16,24,40,.28)" }}>
                        <div style={{ display: "flex", alignItems: "center", marginBottom: 4 }}>
                          <span style={{ fontSize: 13.5, fontWeight: 800, color: "#0F172A" }}>Dados do cliente</span>
                          <span style={{ marginLeft: "auto", fontSize: 11, fontWeight: 800, borderRadius: 99, padding: "2px 8px", background: faltando.length ? "#FEF3C7" : "var(--w-50)", color: faltando.length ? "#92400E" : "var(--w-700)" }}>
                            {faltando.length ? `falta ${faltando.length}` : "completo"}
                          </span>
                        </div>
                        <p style={{ margin: "0 0 10px", fontSize: 11.5, color: "#64748B" }}>Lido da conversa. Você confere tudo antes de gerar.</p>
                        {campos.map((k) => {
                          const v = mostrar(k);
                          return (
                            <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", borderTop: "1px solid #F1F5F4", fontSize: 12.5 }}>
                              <span style={{ width: 16, height: 16, borderRadius: 99, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 900, background: v ? "var(--w-500)" : "#E2E8F0", color: v ? "#FFFFFF" : "#94A3B8" }}>{v ? "✓" : "–"}</span>
                              <span style={{ color: "#64748B" }}>{ROTULOS[k]}</span>
                              <b style={{ marginLeft: "auto", color: v ? "#0F172A" : "#CBD5E1", textAlign: "right", maxWidth: 150, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v || "—"}</b>
                            </div>
                          );
                        })}
                        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12 }}>
                          <button onClick={() => { window.open(`/crm/propostas-revisional?pre=${codificarPre(d)}`, "_blank"); setShowDadosRev(false); }}
                            style={{ background: "linear-gradient(140deg, var(--w-500), var(--w-600))", border: "none", color: "#FFFFFF", cursor: "pointer", fontSize: 13, fontWeight: 800, height: 38, borderRadius: 10, boxShadow: "0 8px 18px -8px rgba(5,150,105,.75)" }}>
                            Abrir proposta preenchida
                          </button>
                          {pedir && (
                            <button onClick={() => { setMensagem(pedir); setShowDadosRev(false); }} title="Coloca no campo de mensagem uma pergunta pedindo só o que falta (você revisa e envia)"
                              style={{ background: "#F3F6F5", border: "none", color: "#334155", cursor: "pointer", fontSize: 12.5, fontWeight: 700, height: 36, borderRadius: 10 }}>
                              Pedir o que falta ao cliente
                            </button>
                          )}
                          {d.tipo !== "imovel" && Number(d.valor_financiado) > 0 && Number(d.parcela_atual) > 0 && Number(d.prazo) > 0 && !calcRev && (
                            <button onClick={() => simularRev(d)} title="Calcula na hora, com a taxa média do Banco Central, quanto o cliente pode economizar"
                              style={{ background: "#F3F6F5", border: "none", color: "#334155", cursor: "pointer", fontSize: 12.5, fontWeight: 700, height: 36, borderRadius: 10 }}>
                              🧮 Simular economia agora
                            </button>
                          )}
                          {calcRev?.carregando && <div style={{ fontSize: 12, color: "#64748B", textAlign: "center", padding: 8 }}>Calculando…</div>}
                          {calcRev?.erro && <div style={{ fontSize: 12, color: "#B91C1C", background: "#FEF2F2", borderRadius: 10, padding: "8px 10px" }}>{calcRev.erro}</div>}
                          {calcRev?.r && (() => {
                            const r = calcRev.r;
                            const R = (n: number) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
                            const pct = (n: number | null) => n == null ? "—" : `${n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% a.m.`;
                            const linhas: [string, string][] = [
                              ["Taxa do contrato", pct(r.taxa_contratada)],
                              [`Média do Banco Central${calcRev.ref ? ` (${calcRev.ref})` : ""}`, pct(r.taxa_media_mensal)],
                              ...(r.vezes_media ? [["Acima da média", `${Number(r.vezes_media).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}x`] as [string, string]] : []),
                              ["Parcela hoje", R(calcRev.parcela || 0)],
                              ["Parcela revisada", R(r.parcela_corrigida)],
                              ["Economia total", R(r.economia_total)],
                            ];
                            const nome = String(d.nome || "").trim().split(/\s+/)[0];
                            const texto = r.economia_total > 0
                              ? `${nome ? `${nome}, ` : ""}fiz uma simulação rápida do seu contrato 👇\n\n• Taxa que o banco está cobrando: *${pct(r.taxa_contratada)}*\n• Média do Banco Central: *${pct(r.taxa_media_mensal)}*\n• Sua parcela hoje: *${R(calcRev.parcela || 0)}*\n• Parcela revisada: *${R(r.parcela_corrigida)}*\n• Economia estimada: *${R(r.economia_total)}*\n\nÉ uma estimativa. Posso te mandar a proposta completa?`
                              : `${nome ? `${nome}, ` : ""}fiz uma simulação rápida e a taxa do seu contrato está perto da média do Banco Central. Posso olhar com mais calma se você me mandar o contrato?`;
                            return (
                              <div style={{ background: r.economia_total > 0 ? "var(--w-50)" : "#F8FAFC", borderRadius: 12, padding: 10 }}>
                                {linhas.map(([k, v]) => (
                                  <div key={k} style={{ display: "flex", fontSize: 12, padding: "3px 0" }}>
                                    <span style={{ color: "#64748B" }}>{k}</span>
                                    <b style={{ marginLeft: "auto", color: k === "Economia total" ? "var(--w-700)" : "#0F172A" }}>{v}</b>
                                  </div>
                                ))}
                                <p style={{ margin: "6px 0 8px", fontSize: 10.5, color: "#94A3B8" }}>Estimativa rápida. A proposta oficial confere tudo.</p>
                                <div style={{ display: "flex", gap: 6 }}>
                                  <button onClick={() => { setMensagem(texto); setShowDadosRev(false); }} title="Coloca o resultado no campo de mensagem (você revisa e envia)"
                                    style={{ flex: 1, background: "var(--w-600)", border: "none", color: "#FFFFFF", cursor: "pointer", fontSize: 12, fontWeight: 800, height: 32, borderRadius: 9 }}>Mandar resultado</button>
                                  <button onClick={() => setCalcRev(null)} style={{ background: "#FFFFFF", border: "none", color: "#64748B", cursor: "pointer", fontSize: 12, fontWeight: 700, height: 32, borderRadius: 9, padding: "0 10px" }}>Fechar</button>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    </>
                  );
                })()}
                {showTransferir && (
                  <div style={{ position: "absolute", top: 48, right: 0, background: "#FFFFFF", borderRadius: 14, padding: 12, zIndex: 110, width: 270, maxHeight: 440, overflowY: "auto", boxShadow: "0 2px 4px rgba(16,24,40,.06), 0 20px 40px -12px rgba(16,24,40,.28)" }}>
                    <p style={{ color: "var(--w-700)", fontSize: 12, fontWeight: "bold", margin: "0 0 8px", letterSpacing: 0.5 }}>Encaminhar para fila</p>
                    {filas.length === 0 ? (
                      <p style={{ color: "#64748B", fontSize: 11, fontStyle: "italic", margin: "0 0 10px" }}>Nenhuma fila cadastrada.</p>
                    ) : (
                      filas.map(f => (
                        <button key={"fila-" + f} onClick={() => transferirParaFila(f)}
                          style={{ display: "block", width: "100%", background: "#F7FAF9", border: "none", borderRadius: 9, padding: "9px 12px", color: "#0F172A", fontSize: 13, fontWeight: 600, cursor: "pointer", textAlign: "left", marginBottom: 4 }}>{f}</button>
                      ))
                    )}
                    <div style={{ height: 1, background: "#F1F5F4", margin: "12px 0" }} />
                    <p style={{ color: "var(--w-700)", fontSize: 12, fontWeight: "bold", margin: "0 0 8px", letterSpacing: 0.5 }}>Encaminhar para atendente</p>
                    {(() => {
                      const outrosAtendentes = usuariosWs.filter(u => u.email && u.email.toLowerCase() !== user?.email?.toLowerCase());
                      if (outrosAtendentes.length === 0) { return <p style={{ color: "#64748B", fontSize: 11, fontStyle: "italic", margin: "0 0 8px" }}>Nenhum outro atendente no workspace.</p>; }
                      return outrosAtendentes.map((u, idx) => (
                        <button key={"user-" + u.email + idx} onClick={() => transferirParaAtendente(u.email, u.nome || u.email.split("@")[0])}
                          style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", background: "#F7FAF9", border: "none", borderRadius: 9, padding: "8px 12px", color: "#0F172A", fontSize: 12, cursor: "pointer", textAlign: "left", marginBottom: 4 }}>
                          <div style={{ width: 26, height: 26, borderRadius: 8, background: "var(--w-100)", color: "var(--w-800)", fontWeight: 800, fontSize: 11, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                            {(u.nome || u.email).charAt(0).toUpperCase()}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <p style={{ color: "#0F172A", fontSize: 12, margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{u.nome || u.email.split("@")[0]}</p>
                            <p style={{ color: "#64748B", fontSize: 11, margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{u.email}</p>
                          </div>
                        </button>
                      ));
                    })()}
                    <button onClick={() => setShowTransferir(false)} style={{ background: "none", color: "#64748B", border: "none", padding: "6px", fontSize: 11, cursor: "pointer", width: "100%", marginTop: 6 }}>Cancelar</button>
                  </div>
                )}
              </div>
            </div>

            {temRev && posVendaRev && (() => {
              const pv = posVendaRev;
              const dias = Math.floor((Date.now() - Date.parse(pv.assinado_em)) / 86400000);
              const vendedorNome = String(usuariosWs.find((u) => u.email?.toLowerCase() === user?.email?.toLowerCase())?.nome || "");
              const b = (rotulo: string, texto: string, dica: string) => (
                <button onClick={() => setMensagem(texto)} title={dica}
                  style={{ border: "none", cursor: "pointer", fontSize: 12, fontWeight: 800, height: 30, padding: "0 12px", borderRadius: 9, whiteSpace: "nowrap", background: "#FFFFFF", color: "#047857", boxShadow: "inset 0 0 0 1px #A7F3D0" }}>{rotulo}</button>
              );
              return (
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: isMobile ? "8px 10px" : "8px 16px", background: "#ECFDF5", borderBottom: "1px solid #A7F3D0", color: "#047857", fontSize: 12.5, flexShrink: 0 }}>
                  <span style={{ fontSize: 14 }}>✍️</span>
                  <span style={{ flex: "1 1 220px", minWidth: 0 }}><b>Contrato assinado</b> {dias <= 0 ? "hoje" : dias === 1 ? "ontem" : `há ${dias} dias`} · pós-venda</span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {b("👋 Boas-vindas", msgBoasVindas(pv.cfg, pv.cliente, vendedorNome, pv.empresa), "Próximos passos para o cliente se sentir seguro (você revisa e envia)")}
                    {b("🎁 Pedir indicação", msgIndicacao(pv.cfg, pv.cliente, pv.whatsapp), "Link para o cliente indicar amigos; a conversa do indicado chega marcada como Indicação")}
                    {b("⭐ Pedir avaliação", msgAvaliacao(pv.cfg, pv.cliente), "Nota de 0 a 10 e link de avaliação no Google")}
                  </div>
                </div>
              );
            })()}
            {temRev && !posVendaRev && propsRev[0] && (() => {
              const p = propsRev[0];
              const ha = (iso?: string | null) => {
                if (!iso) return "";
                const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
                return min < 1 ? "agora" : min < 60 ? `há ${min} min` : min < 1440 ? `há ${Math.round(min / 60)}h` : `há ${Math.round(min / 1440)} dia${min >= 2880 ? "s" : ""}`;
              };
              const vence = (() => { const m = Math.round((Date.parse(p.expira_em) - Date.now()) / 60000); return m <= 0 ? "" : m < 60 ? `vence em ${m} min` : m < 2880 ? `vence em ${Math.round(m / 60)}h` : `vence em ${Math.round(m / 1440)} dias`; })();
              const e = p.status === "aceita"
                ? { cor: "#047857", fundo: "#ECFDF5", borda: "#A7F3D0", icone: "✅", texto: <>Proposta nº {p.numero} <b>aceita</b> {ha(p.respondida_em)}{p.contrato_gerado ? " · contrato já gerado" : ""}</> }
                : p.status === "recusada"
                ? { cor: "#B91C1C", fundo: "#FEF2F2", borda: "#FECACA", icone: "✋", texto: <>Proposta nº {p.numero} <b>recusada</b> {ha(p.respondida_em)}{p.motivo_recusa ? ` — “${String(p.motivo_recusa).slice(0, 80)}”` : ""}</> }
                : p.status === "expirada"
                ? { cor: "#92400E", fundo: "#FFFBEB", borda: "#FDE68A", icone: "⌛", texto: <>Proposta nº {p.numero} <b>venceu</b>{p.visualizada_em ? ` · o cliente abriu ${p.visualizacoes > 1 ? p.visualizacoes + " vezes" : "1 vez"}` : " sem o cliente abrir"}</> }
                : p.status === "cancelada"
                ? { cor: "#475569", fundo: "#F8FAFC", borda: "#E2E8F0", icone: "🚫", texto: <>Proposta nº {p.numero} cancelada</> }
                : p.visualizada_em
                ? { cor: "#1D4ED8", fundo: "#EFF6FF", borda: "#BFDBFE", icone: "👀", texto: <>Proposta nº {p.numero} <b>aberta pelo cliente</b>{p.visualizacoes > 1 ? ` ${p.visualizacoes} vezes` : ""} · {ha(p.visualizada_em)}{vence ? ` · ${vence}` : ""}</> }
                : { cor: "#475569", fundo: "#F8FAFC", borda: "#E2E8F0", icone: "📨", texto: <>Proposta nº {p.numero} enviada {ha(p.created_at)} · <b>cliente ainda não abriu</b>{vence ? ` · ${vence}` : ""}</> };
              const btn = (rotulo: string, onClick: () => void, forte = false, off = false) => (
                <button onClick={onClick} disabled={off} style={{ border: "none", cursor: off ? "default" : "pointer", fontSize: 12, fontWeight: 800, height: 30, padding: "0 12px", borderRadius: 9, whiteSpace: "nowrap", opacity: off ? 0.6 : 1, background: forte ? "linear-gradient(140deg, var(--w-500), var(--w-600))" : "#FFFFFF", color: forte ? "#FFFFFF" : e.cor, boxShadow: forte ? "0 6px 14px -8px rgba(5,150,105,.8)" : `inset 0 0 0 1px ${e.borda}` }}>{rotulo}</button>
              );
              return (
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: isMobile ? "8px 10px" : "8px 16px", background: e.fundo, borderBottom: `1px solid ${e.borda}`, color: e.cor, fontSize: 12.5, flexShrink: 0 }}>
                  <span style={{ fontSize: 14 }}>{e.icone}</span>
                  <span style={{ flex: "1 1 220px", minWidth: 0 }}>{e.texto}{propsRev.length > 1 && <span style={{ opacity: 0.7 }}> · +{propsRev.length - 1} anterior{propsRev.length > 2 ? "es" : ""}</span>}</span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {p.status === "aceita" && !p.contrato_gerado && p.pode_mexer && btn("Gerar contrato", () => window.open(`/crm/contratos?revisional=${p.id}`, "_blank"), true)}
                    {(p.status === "expirada" || p.status === "cancelada") && p.pode_mexer && btn(acaoRev === p.id ? "Renovando…" : "Renovar e reenviar", () => void renovarPropostaRev(p), true, acaoRev === p.id)}
                    {["enviada", "visualizada"].includes(p.status) && btn("Copiar link", () => { void navigator.clipboard?.writeText(p.link); })}
                    {["enviada", "visualizada"].includes(p.status) && btn("💬 Lembrar", () => setMensagem(msgLembrete(p.cliente_nome, p.link, (Date.parse(p.expira_em) - Date.now()) / 3600_000, p.visualizacoes > 0)))}
                    {p.status === "recusada" && btn("💡 Tentar reverter", () => setMensagem(respostaRecusa(p.motivo_recusa, p.cliente_nome, String(usuariosWs.find((u) => u.email?.toLowerCase() === user?.email?.toLowerCase())?.nome || ""))), true)}
                    {/* Não abre o link do cliente aqui: contaria como se o cliente tivesse visto. */}
                    {btn("Ver no painel", () => window.open(`/crm/propostas-revisional`, "_blank"))}
                  </div>
                </div>
              );
            })()}

            <div ref={scrollContainerRef} onScroll={onScrollChat} style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: isMobile ? "12px 10px" : "24px clamp(16px, 4vw, 48px)", display: "flex", flexDirection: "column", gap: 10 }}>
              {historico.length === 0
                ? <div style={{ textAlign: "center", padding: 40 }}><p style={{ color: "#64748B", fontSize: 13 }}>Nenhuma mensagem ainda</p></div>
                : historico.map((msg, i) => {
                    const sepDia = separadorDia(i);
                    const corpo = ((): ReactNode => {
                    if (msg.de === "sistema") {
                      return (
                        <div key={chaveMensagem(msg)} style={{ display: "flex", justifyContent: "center", margin: "4px 0" }}>
                          <div style={{ background: "#FFFBEB", color: "#78350F", boxShadow: "0 1px 2px rgba(16,24,40,.05)", fontSize: 12, fontWeight: 600, padding: "7px 14px", borderRadius: 12, maxWidth: "80%", textAlign: "center" }}>
                            {msg.mensagem}
                            {msg.created_at && <div style={{ fontSize: 12, color: "#54656f", fontWeight: 600, marginTop: 3 }}>{dataHoraMsg(msg.created_at)}</div>}
                          </div>
                        </div>
                      );
                    }
                    const isCliente = msg.de === "cliente"; const isBot = msg.de === "bot";
                    const ehAudio = isAudioMsg(msg.mensagem);
                    const midia = parseMidia(msg.mensagem);
                    const ehMidia = midia.tipo !== null;
                    const maxWidth = ehAudio ? 340 : midia.tipo === "img" || midia.tipo === "video" ? 320 : midia.tipo === "file" ? 300 : "65%";
                    let quoteAutor: string | null = null;
                    let quoteTexto: string | null = null;
                    let msgTextoLimpo: string = msg.mensagem;
                    if (!ehAudio && !ehMidia && typeof msg.mensagem === "string") {
                      const m = msg.mensagem.match(/^↪️ \*([^*]+)\*: "([\s\S]+?)"\n\n([\s\S]*)$/);
                      if (m) { quoteAutor = m[1]; quoteTexto = m[2]; msgTextoLimpo = m[3]; }
                    }
                    if (!ehAudio && !ehMidia && pareceBase64MidiaBruta(msgTextoLimpo)) {
                      msgTextoLimpo = placeholderBase64Midia;
                    }
                    const foiEditada = typeof msgTextoLimpo === "string" && /\*\(editado\)\*\s*$/.test(msgTextoLimpo);
                    if (foiEditada) msgTextoLimpo = msgTextoLimpo.replace(/\s*\*\(editado\)\*\s*$/, "");
                    const mensagemApagada = msgTextoLimpo === "[Mensagem apagada]";
                    // A2: mensagem de texto enviada por nós = bolha verde com texto branco.
                    const bolhaVerde = !isCliente && !ehAudio && !ehMidia;
                    return (
                      <div key={chaveMensagem(msg)} onMouseEnter={() => setHoverMsgIdx(i)} onMouseLeave={() => { setHoverMsgIdx(prev => prev === i ? null : prev); }}
                        style={{ display: "flex", justifyContent: isCliente ? "flex-start" : "flex-end", position: "relative" }}>
                        <div style={{ maxWidth, padding: ehMidia ? "5px 5px 8px" : "11px 15px 9px", borderRadius: isCliente ? "6px 18px 18px 18px" : "18px 6px 18px 18px", background: isCliente ? "#ffffff" : bolhaVerde ? (isBot ? "linear-gradient(140deg, var(--w-400), var(--w-500) 60%, var(--w-600))" : "linear-gradient(140deg, var(--w-500), var(--w-600) 60%, var(--w-700))") : "#ECFDF5", boxShadow: bolhaVerde ? "0 12px 24px -12px rgba(5,150,105,.7)" : "0 1px 2px rgba(16,24,40,.05), 0 8px 20px -12px rgba(16,24,40,.18)", position: "relative" }}>
                          {!isCliente && !ehAudio && !ehMidia && <p style={{ color: "rgba(255,255,255,.82)", fontSize: 12, margin: "0 0 3px", fontWeight: 800, letterSpacing: 0.15 }}>{isBot ? "BOT" : "Voc\u00ea"}</p>}
                          {quoteAutor && quoteTexto && (
                            <div style={{ background: bolhaVerde ? "rgba(255,255,255,0.18)" : "#F3F6F5", borderLeft: `3px solid ${bolhaVerde ? "#FFFFFF" : "#059669"}`, padding: "6px 8px", borderRadius: 8, marginBottom: 6 }}>
                              <p style={{ fontSize: 11, fontWeight: "bold", color: bolhaVerde ? "#FFFFFF" : "var(--w-700)", margin: 0 }}>{quoteAutor}</p>
                              <p style={{ fontSize: 12, color: bolhaVerde ? "rgba(255,255,255,.85)" : "#475569", margin: "2px 0 0", whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 60, overflow: "hidden" }}>{quoteTexto}</p>
                            </div>
                          )}
                          {hoverMsgIdx === i && (
                            <button onClick={(e) => { e.stopPropagation(); setMenuMsgIdx(menuMsgIdx === i ? null : i); }} title="Opções da mensagem"
                              style={{ position: "absolute", top: 4, right: 4, background: "rgba(255,255,255,0.92)", color: "#54656f", border: "1px solid rgba(84,101,111,0.16)", borderRadius: "50%", width: 24, height: 24, fontSize: 14, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, fontWeight: "bold", boxShadow: "0 2px 6px rgba(0,0,0,0.12)", transition: "all 0.15s", paddingTop: 2 } as any}
                              onMouseEnter={(e) => { e.currentTarget.style.transform = "scale(1.1)"; e.currentTarget.style.boxShadow = "0 4px 10px rgba(0,0,0,0.18)"; }}
                              onMouseLeave={(e) => { e.currentTarget.style.transform = "scale(1)"; e.currentTarget.style.boxShadow = "0 2px 6px rgba(0,0,0,0.12)"; }}>⌄</button>
                          )}
                          {menuMsgIdx === i && (
                            <div onMouseLeave={() => setMenuMsgIdx(null)}
                              style={{ position: "absolute", top: 30, right: 4, background: "#ffffff", border: "1px solid #E6ECEA", borderRadius: 10, boxShadow: "0 10px 25px rgba(0,0,0,0.12), 0 4px 10px rgba(0,0,0,0.06)", zIndex: 100, overflow: "hidden", minWidth: 170, padding: 4 } as any}>
                              <button onClick={() => marcarParaResponder(msg)}
                                style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#0F172A", padding: "9px 12px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6, fontWeight: 500 }}
                                onMouseEnter={(e) => e.currentTarget.style.background = "#F1F5F4"} onMouseLeave={(e) => e.currentTarget.style.background = "none"}>
                                <span style={{ width: 22, display: "inline-flex", justifyContent: "center" }}>↪️</span> Responder
                              </button>
                              {podeEditarMsg(msg) && (
                                <button onClick={() => marcarParaEditar(msg)}
                                  style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#0F172A", padding: "9px 12px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6, fontWeight: 500 }}
                                  onMouseEnter={(e) => e.currentTarget.style.background = "#F1F5F4"} onMouseLeave={(e) => e.currentTarget.style.background = "none"}>
                                  <span style={{ width: 22, display: "inline-flex", justifyContent: "center" }}>✏️</span> Editar
                                </button>
                              )}
                              <button onClick={() => { navigator.clipboard.writeText(msgTextoLimpo || ""); setMenuMsgIdx(null); notify("Mensagem copiada.", "sucesso"); }}
                                style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#0F172A", padding: "9px 12px", fontSize: 13, cursor: "pointer", textAlign: "left", borderRadius: 6, fontWeight: 500 }}
                                onMouseEnter={(e) => e.currentTarget.style.background = "#F1F5F4"} onMouseLeave={(e) => e.currentTarget.style.background = "none"}>
                                <span style={{ width: 22, display: "inline-flex", justifyContent: "center" }}>📋</span> Copiar
                              </button>
                              {!isCliente && !mensagemApagada && (
                                <button onClick={() => apagarMensagemParaTodos(msg)} disabled={apagandoMsgId === msg.id}
                                  style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", background: "none", border: "none", color: "#dc2626", padding: "9px 12px", fontSize: 13, cursor: apagandoMsgId === msg.id ? "wait" : "pointer", textAlign: "left", borderRadius: 6, fontWeight: 600, opacity: apagandoMsgId === msg.id ? 0.65 : 1 }}
                                  onMouseEnter={(e) => e.currentTarget.style.background = "#fef2f2"} onMouseLeave={(e) => e.currentTarget.style.background = "none"}>
                                  <span style={{ width: 22, display: "inline-flex", justifyContent: "center" }}>{"\uD83D\uDDD1\uFE0F"}</span>
                                  {apagandoMsgId === msg.id ? "Apagando..." : "Apagar para todos"}
                                </button>
                              )}
                            </div>
                          )}
                          {ehAudio && (
                            <>
                              <AudioPlayer src={audioUrl(audioFilename(msg.mensagem), msg.canal_id)} isOwn={!isCliente} />
                              {audioTranscricao(msg.mensagem) && (
                                <div style={{
                                  marginTop: 6, padding: "6px 10px",
                                  background: isCliente ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.55)",
                                  borderLeft: `3px solid ${isCliente ? "#059669" : "#059669"}`,
                                  borderRadius: 4,
                                  fontSize: 12, lineHeight: 1.45,
                                  color: "#0F172A", fontStyle: "italic",
                                  whiteSpace: "pre-wrap", wordBreak: "break-word",
                                }}>
                                  <span style={{ fontWeight: 700, color: "#64748B", fontSize: 12, marginRight: 6 }}>Transcrição</span>
                                  {audioTranscricao(msg.mensagem)}
                                </div>
                              )}
                            </>
                          )}
                          {midia.tipo === "img" && (
                            <div>
                              <a href={audioUrl(midia.filename, msg.canal_id)} target="_blank" rel="noreferrer">
                                <img src={audioUrl(midia.filename, msg.canal_id)} alt={midia.filename} style={{ display: "block", maxWidth: "100%", maxHeight: 320, borderRadius: 6, cursor: "pointer", objectFit: "cover" }} />
                              </a>
                              {midia.legenda && <p style={{ color: "#0F172A", fontSize: 13.5, margin: "6px 6px 0", lineHeight: 1.4, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{midia.legenda}</p>}
                            </div>
                          )}
                          {midia.tipo === "video" && (
                            <div>
                              <video src={audioUrl(midia.filename, msg.canal_id)} controls preload="metadata" style={{ display: "block", maxWidth: "100%", maxHeight: 320, borderRadius: 6 }} />
                              {midia.legenda && <p style={{ color: "#0F172A", fontSize: 13.5, margin: "6px 6px 0", lineHeight: 1.4, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{midia.legenda}</p>}
                            </div>
                          )}
                          {midia.tipo === "file" && (
                            <div>
                              <a href={audioUrl(midia.filename, msg.canal_id)} target="_blank" rel="noreferrer"
                                style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "rgba(255,255,255,0.72)", border: "1px solid rgba(84,101,111,0.16)", borderRadius: 7, textDecoration: "none" }}>
                                <span style={{ fontSize: 32 }}>{iconePorExtensao(midia.filename)}</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <p style={{ color: "#0F172A", fontSize: 13, fontWeight: "bold", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{midia.filename.replace(/^midia_\d+_[a-z0-9]+_/, "")}</p>
                                  <p style={{ color: "#54656f", fontSize: 11, fontWeight: 600, margin: "2px 0 0" }}>{(midia.filename.split(".").pop() || "arquivo").toUpperCase()} · clique p/ baixar</p>
                                </div>
                              </a>
                              {midia.legenda && <p style={{ color: "#0F172A", fontSize: 13.5, margin: "6px 6px 0", lineHeight: 1.4, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{midia.legenda}</p>}
                            </div>
                          )}
                          {!ehAudio && !ehMidia && (
                            <p style={{ color: bolhaVerde ? (mensagemApagada ? "rgba(255,255,255,.75)" : "#FFFFFF") : mensagemApagada ? "#64748B" : "#0F172A", fontSize: 14, margin: 0, lineHeight: 1.55, fontStyle: mensagemApagada ? "italic" : "normal", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{mensagemApagada ? "Esta mensagem foi apagada" : msgTextoLimpo}</p>
                          )}
                          {msg.created_at && (
                            <p title={dataHoraMsg(msg.created_at)} style={{ color: bolhaVerde ? "var(--w-100)" : "#94A3B8", fontSize: 11, fontWeight: 600, margin: "4px 0 0", textAlign: "right", lineHeight: 1 }}>
                              {foiEditada && <span style={{ fontStyle: "italic", marginRight: 6, opacity: 0.85 }}>editada</span>}
                              {horaMsg(msg.created_at)}{!isCliente && (() => {
                                const entrega = statusLeituraMensagem(msg.status_entrega);
                                return <span title={entrega.titulo} aria-label={entrega.titulo} style={{ color: entrega.falhou ? (bolhaVerde ? "#FECACA" : "#dc2626") : entrega.lida ? (bolhaVerde ? "#FFFFFF" : "var(--w-600)") : (bolhaVerde ? "rgba(255,255,255,.65)" : "#94A3B8"), fontWeight: 900, marginLeft: 3 }}>{entrega.falhou ? "!" : "\u2713\u2713"}</span>;
                              })()}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                    })();
                    // Avisos do sistema (transferências, "BOT interrompido"…) só para dono/supervisor (chat_todos).
                    if (msg.de === "sistema" && !podeVerTudo) return <Fragment key={chaveMensagem(msg)}>{sepDia}</Fragment>;
                    return <Fragment key={chaveMensagem(msg)}>{sepDia}{corpo}</Fragment>;
                  })}
              <div ref={chatBottomRef} />
            </div>

            {!stickyFundo && (
              <button onClick={irParaFundo} title={temMensagemNova ? "Nova mensagem recebida — clique pra ver" : "Ir para a última mensagem"}
                style={{ position: "absolute", right: isMobile ? 68 : 92, bottom: 90, width: 42, height: 42, borderRadius: "50%", background: temMensagemNova ? "var(--w-600)" : "#FFFFFF", border: "none", color: temMensagemNova ? "#FFFFFF" : "#334155", fontSize: 18, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 8px 20px -8px rgba(16,24,40,.35)", zIndex: 10, fontWeight: "bold" }}>
                <Icone nome="baixo" tamanho={18} espessura={2.2} />{temMensagemNova && <span style={{ position: "absolute", top: -4, right: -4, width: 12, height: 12, background: "#dc2626", borderRadius: "50%", border: "2px solid #ffffff" }} />}
              </button>
            )}

            {(respondendoMsg || editandoMsg) && !gravando && (
              <div style={{ background: "#FFFFFF", borderTop: "1px solid #EEF2F1", padding: "10px 20px", display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ color: "var(--w-600)", display: "inline-flex" }}><Icone nome={editandoMsg ? "editar" : "voltar"} tamanho={18} /></span>
                <div style={{ flex: 1, paddingLeft: 10, minWidth: 0 }}>
                  <p style={{ color: "var(--w-700)", fontSize: 11, fontWeight: "bold", margin: 0 }}>
                    {editandoMsg ? "Editando sua mensagem" : `Respondendo a ${(respondendoMsg?.de === "cliente" ? (atendimentoAtivo?.nome || "Cliente") : respondendoMsg?.de === "bot" ? "BOT" : "Atendente")}`}
                  </p>
                  <p style={{ color: "#475569", fontSize: 12, margin: "2px 0 0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {(() => { const m = editandoMsg || respondendoMsg; if (!m) return ""; const t = String(m.mensagem || "").replace(/^↪️ \*[^*]+\*: "[\s\S]+?"\n\n/, "").replace(/^\*[^*]+\*\n/, "").replace(/\s*\*\(editado\)\*\s*$/, ""); return t.length > 80 ? t.slice(0, 80) + "..." : t; })()}
                  </p>
                  {editandoMsg && <p style={{ color: "#B45309", fontSize: 12, margin: "3px 0 0", fontStyle: "italic" }}>Edição apenas no histórico interno — cliente já recebeu a versão original.</p>}
                </div>
                <button onClick={cancelarRespostaOuEdicao} title="Cancelar" style={{ background: "none", color: "#64748B", border: "none", fontSize: 22, cursor: "pointer", padding: "4px 8px", lineHeight: 1, fontWeight: "bold" }}>×</button>
              </div>
            )}

            {showRespostas && permissoes.respostas_rapidas && !gravando && (
              <div style={{ background: "#FFFFFF", borderTop: "1px solid #EEF2F1", padding: "10px 20px", maxHeight: 200, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4 }}>
                {respostasRapidas.length === 0 ? (
                  <div style={{ background: "#fff", border: "1px dashed #94a3b8", borderRadius: 8, padding: "12px 14px", textAlign: "center" }}>
                    <p style={{ color: "#475569", fontSize: 12, margin: 0, fontWeight: 600 }}>
                      Nenhuma resposta rápida cadastrada
                    </p>
                    <p style={{ color: "#64748b", fontSize: 11, margin: "4px 0 0", lineHeight: 1.4 }}>
                      O administrador do workspace pode cadastrar em<br/>
                      <b>Chatbot → Respostas Rápidas</b>
                    </p>
                  </div>
                ) : respostasRapidas.map((r, i) => (
                  <button type="button" key={i} onClick={() => aplicarRespostaRapida(r)}
                    style={{ background: "#F7FAF9", border: "none", borderRadius: 10, padding: "8px 12px", color: "#0F172A", fontSize: 12.5, cursor: "pointer", textAlign: "left", display: "flex", gap: 10, alignItems: "center" }}>
                    <span style={{ background: "var(--w-50)", color: "var(--w-700)", fontWeight: 800, borderRadius: 999, padding: "2px 10px", whiteSpace: "nowrap" }}>{r.atalho}</span>
                    <span style={{ color: "#475569", flex: 1 }}>{r.mensagem}</span>
                    {r.midia_url && (
                      <span title={r.midia_nome || "mídia"} style={{ fontSize: 16, flexShrink: 0 }}>
                        {r.midia_url.match(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i) ? "🖼️"
                          : r.midia_url.match(/\.(mp4|mov|webm)(\?|$)/i) ? "🎬"
                          : r.midia_url.match(/\.(mp3|ogg|wav|m4a)(\?|$)/i) ? "🎵"
                          : "📄"}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {gravando ? (
              <div style={{ background: "#FFFFFF", borderTop: "1px solid #EEF2F1", padding: "14px 20px 18px", display: "flex", gap: 12, alignItems: "center" }}>
                <button onClick={cancelarGravacao} disabled={enviandoAudio} title="Cancelar gravação"
                  style={{ background: "#FEF2F2", color: "#DC2626", border: "none", borderRadius: 12, width: 42, height: 42, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Icone nome="x" tamanho={18} /></button>
                <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 10, background: "#F7FAF9", borderRadius: 14, padding: "11px 18px", boxShadow: "inset 0 0 0 1px #EEF2F1" }}>
                  <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#dc2626", animation: "pulse 1s infinite" }} />
                  <span style={{ color: "#0F172A", fontSize: 14, fontWeight: "bold" }}>Gravando...</span>
                  <span style={{ color: "#64748B", fontSize: 13, fontFamily: "monospace", marginLeft: "auto" }}>{formatTempo(tempoGravacao)}</span>
                </div>
                <button onClick={enviarAudioGravado} disabled={enviandoAudio} title="Enviar áudio"
                  style={{ background: "linear-gradient(140deg, var(--w-500), var(--w-600))", color: "#FFFFFF", border: "none", borderRadius: 12, width: 42, height: 42, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", opacity: enviandoAudio ? 0.7 : 1, boxShadow: "0 8px 16px -8px rgba(5,150,105,.8)" }}>{enviandoAudio ? "…" : <Icone nome="enviar" tamanho={18} />}</button>
                <style>{`@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }`}</style>
              </div>
            ) : (
              <>
                {ehCanalWaba && janelaExpirada && (
                  <div style={{ background: "#FFF7ED", borderTop: "1px solid #FED7AA", padding: "10px 20px", display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ color: "#EA580C", display: "inline-flex" }}><Icone nome="alerta" tamanho={18} /></span>
                    <div style={{ flex: 1 }}>
                      <p style={{ color: "#9A3412", fontSize: 12.5, margin: 0, fontWeight: 800 }}>Janela de {janelaHoras}h expirada</p>
                      <p style={{ color: "#C2410C", fontSize: 11.5, margin: "2px 0 0" }}>
                        {horasDesdeUltimaMsgCliente > 9000 ? "Esse contato nunca te enviou mensagem." : `Última mensagem do cliente há ${Math.floor(horasDesdeUltimaMsgCliente)}h.`} Só é possível enviar via Template aprovado.
                      </p>
                    </div>
                    <button onClick={abrirModalTemplate} style={{ background: "#EA580C", color: "#FFFFFF", border: "none", borderRadius: 10, padding: "8px 14px", fontSize: 12.5, cursor: "pointer", fontWeight: 800, whiteSpace: "nowrap" }}>Enviar template</button>
                  </div>
                )}
                {showEmojiPicker && (
                  <div style={{ background: "#FFFFFF", borderTop: "1px solid #EEF2F1", maxHeight: 320, display: "flex", flexDirection: "column" }}>
                    <div style={{ display: "flex", gap: 2, borderBottom: "1px solid #EEF2F1", padding: "6px 12px", overflowX: "auto" }}>
                      {EMOJIS_CATEGORIAS.map(cat => (
                        <button key={cat.id} onClick={() => setEmojiCategoria(cat.id)} title={cat.label}
                          style={{ background: emojiCategoria === cat.id ? "var(--w-50)" : "transparent", border: "none", borderRadius: 8, padding: "6px 10px", fontSize: 18, cursor: "pointer", flexShrink: 0, borderBottom: emojiCategoria === cat.id ? "2px solid var(--w-600)" : "2px solid transparent" }}>
                          {cat.icone}
                        </button>
                      ))}
                      <input placeholder="Buscar..." value={emojiBusca} onChange={e => setEmojiBusca(e.target.value)}
                        style={{ flex: 1, minWidth: 100, background: "#F7FAF9", border: "1px solid #EEF2F1", borderRadius: 9, padding: "6px 10px", color: "#0F172A", fontSize: 12, marginLeft: 8 }} />
                    </div>
                    <div style={{ flex: 1, overflowY: "auto", padding: 8, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(36px, 1fr))", gap: 2 }}>
                      {emojisVisiveis.length === 0 ? (
                        <div style={{ gridColumn: "1 / -1", textAlign: "center", color: "#64748B", fontSize: 12, padding: 20 }}>Nenhum emoji encontrado</div>
                      ) : emojisVisiveis.map((emoji, i) => (
                        <button key={`${emojiCategoria}-${i}`} onClick={() => inserirEmoji(emoji)}
                          style={{ background: "none", border: "none", fontSize: 22, padding: 4, cursor: "pointer", borderRadius: 4, lineHeight: 1 }}
                          onMouseEnter={e => e.currentTarget.style.background = "#F3F6F5"} onMouseLeave={e => e.currentTarget.style.background = "none"}>{emoji}</button>
                      ))}
                    </div>
                  </div>
                )}
                <div style={{ background: "#FFFFFF", borderTop: "1px solid #EEF2F1", padding: isMobile ? "10px" : "14px 20px 18px" }}>
                <div style={{ display: "flex", gap: 6, alignItems: "center", background: "#F7FAF9", borderRadius: 16, padding: 6, boxShadow: "inset 0 0 0 1px #EEF2F1" }}>
                  {permissoes.respostas_rapidas && (
                    <button onClick={() => setShowRespostas(!showRespostas)} title="Respostas rápidas"
                      style={{ ...botaoComp, background: showRespostas ? "var(--w-50)" : "#FFFFFF", color: showRespostas ? "var(--w-600)" : "#475569" }}><Icone nome="raio" tamanho={18} /></button>
                  )}
                  <button onClick={() => setShowEmojiPicker(!showEmojiPicker)} title="Emoji"
                    style={{ ...botaoComp, background: showEmojiPicker ? "var(--w-50)" : "#FFFFFF", color: showEmojiPicker ? "var(--w-600)" : "#475569" }}><Icone nome="sorriso" tamanho={18} /></button>
                  <input ref={fileUploadRef} type="file" accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar" onChange={handleArquivoSelecionado} style={{ display: "none" }} />
                  <button onClick={() => fileUploadRef.current?.click()} title="Anexar arquivo"
                    style={botaoComp}><Icone nome="clipe" tamanho={18} /></button>
                  {ehCanalWaba && (
                    <button onClick={abrirModalTemplate} title={janelaExpirada ? `Enviar template (janela ${janelaHoras}h expirada)` : "Enviar template aprovado"}
                      style={{ ...botaoComp, background: janelaExpirada ? "#EA580C" : "#FFFFFF", color: janelaExpirada ? "#FFFFFF" : "#475569", animation: janelaExpirada ? "pulse 2s infinite" : "none" }}><Icone nome="documento" tamanho={18} /></button>
                  )}
                  <textarea onPaste={handleColarImagem} ref={mensagemTextareaRef} placeholder={isMobile ? "Mensagem" : (meuNome ? `Mensagem (vai com *${meuNome}* no topo)` : "Mensagem")} value={mensagem}
                    onChange={e => {
                      setMensagem(e.target.value);
                      if (e.target.value === "/" && permissoes.respostas_rapidas) setShowRespostas(true);
                      else if (!e.target.value) setShowRespostas(false);
                      const ta = e.target; ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
                    }}
                    onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviarMensagem(); } }}
                    onFocus={() => setShowEmojiPicker(false)} rows={1}
                    className="a2-input-limpo"
                    style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", borderRadius: 10, padding: "10px 8px", color: "#0F172A", fontSize: 14, resize: "none", fontFamily: "inherit", lineHeight: "1.4", maxHeight: 140, overflowY: "auto", outline: "none" }} />
                  {mensagem ? (
                    <button onClick={enviarMensagem} disabled={enviandoMsg} title="Enviar"
                      style={{ ...botaoComp, width: 42, height: 42, background: "linear-gradient(140deg, var(--w-500), var(--w-600))", color: "#FFFFFF", boxShadow: "0 8px 16px -8px rgba(5,150,105,.8)" }}>{enviandoMsg ? "…" : <Icone nome="enviar" tamanho={18} />}</button>
                  ) : (
                    <button onClick={iniciarGravacao} title="Gravar áudio"
                      style={{ ...botaoComp, width: 42, height: 42 }}><Icone nome="microfone" tamanho={18} /></button>
                  )}
                </div>
                </div>
              </>
            )}
          </>
        ) : (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 18, background: "transparent" }}>
            <div style={{ width: 96, height: 96, borderRadius: 22, background: "var(--w-50)", color: "var(--w-600)", display: "flex", alignItems: "center", justifyContent: "center" }}><IconeEmoji e={"💬"} tamanho={30} /></div>
            <h2 style={{ color: "#0F172A", fontSize: 26, fontWeight: 700, margin: 0, letterSpacing: -0.3 }}>Wolf Chatbot</h2>
            <p style={{ color: "#64748B", fontSize: 14, margin: 0, maxWidth: 400, textAlign: "center", lineHeight: 1.5 }}>Selecione uma conversa à esquerda pra começar a atender</p>
            {meuNome && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 14px", background: "#22c55e15", border: "1px solid #22c55e40", borderRadius: 20 }}>
                <span style={{ fontSize: 13 }}>👋</span>
                <span style={{ color: "var(--w-700)", fontSize: 12, fontWeight: 600 }}>Olá, {meuNome}!</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 🆕 MODAL PREVIEW DE ARQUIVO — aparece antes de enviar pra user ver preview + adicionar legenda */}
      {arquivoSelecionado && (
        <div onClick={() => !enviandoMidia && cancelarEnvioArquivo()}
          style={{ position: "fixed", inset: 0, background: "#000e", zIndex: 3000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: "#ffffff", borderRadius: 12, width: "100%", maxWidth: 520, maxHeight: "90vh", display: "flex", flexDirection: "column", border: "1px solid #2a3942", overflow: "hidden" }}>
            <div style={{ padding: "14px 20px", borderBottom: "1px solid #2a3942", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ color: "#0F172A", fontSize: 15, fontWeight: "bold", margin: 0 }}>Enviar arquivo</h3>
              <button onClick={cancelarEnvioArquivo} disabled={enviandoMidia}
                style={{ background: "none", border: "none", color: "#64748B", fontSize: 22, cursor: enviandoMidia ? "not-allowed" : "pointer" }}>✕</button>
            </div>
            <div style={{ padding: 20, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, background: "#F3F6F5" }}>
              {arquivoPreviewUrl && arquivoSelecionado.type.startsWith("image/") ? (
                <img src={arquivoPreviewUrl} alt="preview" style={{ maxWidth: "100%", maxHeight: 320, borderRadius: 8, objectFit: "contain" }} />
              ) : arquivoPreviewUrl && arquivoSelecionado.type.startsWith("video/") ? (
                <video src={arquivoPreviewUrl} controls style={{ maxWidth: "100%", maxHeight: 320, borderRadius: 8 }} />
              ) : (
                <div style={{ background: "#F1F5F4", borderRadius: 8, padding: 30, textAlign: "center", width: "100%" }}>
                  <p style={{ fontSize: 56, margin: 0 }}>
                    {arquivoSelecionado.type.startsWith("audio/") ? "🎵"
                      : arquivoSelecionado.name.match(/\.pdf$/i) ? "📕"
                      : arquivoSelecionado.name.match(/\.(xlsx?|csv)$/i) ? "📊"
                      : arquivoSelecionado.name.match(/\.(docx?|rtf)$/i) ? "📄"
                      : arquivoSelecionado.name.match(/\.(pptx?)$/i) ? "📽️"
                      : arquivoSelecionado.name.match(/\.(zip|rar|7z)$/i) ? "🗜️"
                      : "📎"}
                  </p>
                </div>
              )}
              <div style={{ textAlign: "center", color: "#0F172A" }}>
                <p style={{ fontSize: 14, fontWeight: "bold", margin: "0 0 2px", wordBreak: "break-all" }}>{arquivoSelecionado.name}</p>
                <p style={{ fontSize: 11, color: "#64748B", margin: 0 }}>
                  {(arquivoSelecionado.size / 1024 / 1024).toFixed(2)} MB · {arquivoSelecionado.type || "tipo desconhecido"}
                </p>
              </div>
            </div>
            <div style={{ padding: "12px 16px", background: "var(--w-100)", display: "flex", gap: 8, alignItems: "center" }}>
              <textarea
                placeholder="Adicione uma legenda (opcional)"
                value={legendaArquivo}
                onChange={e => {
                  setLegendaArquivo(e.target.value);
                  const ta = e.target; ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 100) + "px";
                }}
                onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !enviandoMidia) { e.preventDefault(); enviarMidia(); } }}
                disabled={enviandoMidia}
                rows={1}
                style={{ flex: 1, background: "#F1F5F4", border: "none", borderRadius: 20, padding: "10px 16px", color: "#0F172A", fontSize: 14, resize: "none", fontFamily: "inherit", lineHeight: "1.4", maxHeight: 100, overflowY: "auto" }}
              />
              <button onClick={enviarMidia} disabled={enviandoMidia}
                style={{ background: enviandoMidia ? "var(--w-700)" : "#00a884", color: "#0F172A", border: "none", borderRadius: "50%", width: 44, height: 44, fontSize: 18, cursor: enviandoMidia ? "not-allowed" : "pointer", fontWeight: "bold" }}>
                {enviandoMidia ? "…" : "➤"}
              </button>
            </div>
          </div>
        </div>
      )}

      {ligacaoWaba && <LigacaoWaba numero={ligacaoWaba.numero} nome={ligacaoWaba.nome} canalId={ligacaoWaba.canalId} workspaceId={wsId} onFechar={() => setLigacaoWaba(null)} />}
      {/* 🆕 MODAL TEMPLATE WABA — escolher template aprovado + preencher variáveis + enviar */}
      {showTemplateModal && atendimentoAtivo && (
        <div onClick={() => !enviandoTemplate && setShowTemplateModal(false)}
          style={{ position: "fixed", inset: 0, background: "#000e", zIndex: 3000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: "#ffffff", borderRadius: 12, width: "100%", maxWidth: 600, maxHeight: "90vh", display: "flex", flexDirection: "column", border: "1px solid #2a3942", overflow: "hidden" }}>
            <div style={{ padding: "14px 20px", borderBottom: "1px solid #2a3942", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ color: "#0F172A", fontSize: 15, fontWeight: "bold", margin: 0 }}>Enviar Template WABA</h3>
              <button onClick={() => setShowTemplateModal(false)} disabled={enviandoTemplate}
                style={{ background: "none", border: "none", color: "#64748B", fontSize: 22, cursor: enviandoTemplate ? "not-allowed" : "pointer" }}>✕</button>
            </div>
            {janelaExpirada && (
              <div style={{ padding: "10px 20px", background: "#f59e0b22", borderBottom: "1px solid #f59e0b44" }}>
                <p style={{ color: "#fbbf24", fontSize: 12, margin: 0 }}>
                  Janela de {janelaHoras}h expirada. O template vai reabrir a conversa (custo da Meta aplica).
                </p>
              </div>
            )}
            <div style={{ padding: 20, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ color: "#64748B", fontSize: 11, display: "block", marginBottom: 4, fontWeight: "bold" }}>
                  Template aprovado ({templatesDoCanal.length} disponíveis)
                </label>
                {templatesDoCanal.length === 0 ? (
                  <div style={{ background: "var(--w-100)", borderRadius: 8, padding: 16, textAlign: "center" }}>
                    <p style={{ color: "#f59e0b", fontSize: 13, margin: "0 0 8px" }}>Nenhum template aprovado pra esse canal</p>
                    <p style={{ color: "#64748B", fontSize: 11, margin: 0 }}>
                      Cria templates em <b>Chatbot → Templates</b> e aguarda aprovação da Meta.
                    </p>
                  </div>
                ) : (
                  <select value={templateEscolhido?.id || ""}
                    onChange={e => { const t = templatesDoCanal.find(tpl => tpl.id === parseInt(e.target.value)); setTemplateEscolhido(t || null); setTemplateVars({}); }}
                    style={{ width: "100%", background: "#F1F5F4", border: "1px solid #374045", borderRadius: 8, padding: "10px 12px", color: "#0F172A", fontSize: 13 }}>
                    <option value="">— Selecione um template —</option>
                    {templatesDoCanal.map(t => (
                      <option key={t.id} value={t.id}>{t.nome_amigavel || t.meta_template_name} ({t.categoria}, {t.idioma})</option>
                    ))}
                  </select>
                )}
              </div>
              {templateEscolhido && (
                <div style={{ background: "var(--w-100)", borderRadius: 10, padding: 14 }}>
                  <p style={{ color: "#64748B", fontSize: 12, fontWeight: "bold", margin: "0 0 8px" }}>Preview</p>
                  {(templateEscolhido.componentes || []).map((c: any, i: number) => {
                    if (c.type === "HEADER" && c.format === "TEXT") return <p key={i} style={{ color: "var(--w-300)", fontSize: 12, margin: "0 0 6px", fontWeight: "bold" }}>{c.text}</p>;
                    if (c.type === "HEADER") return <p key={i} style={{ color: "#64748B", fontSize: 11, margin: "0 0 6px" }}>{c.format}</p>;
                    if (c.type === "BODY") return <p key={i} style={{ color: "#0F172A", fontSize: 13, margin: "0 0 6px", whiteSpace: "pre-wrap" }}>{c.text}</p>;
                    if (c.type === "FOOTER") return <p key={i} style={{ color: "#64748B", fontSize: 11, margin: "0 0 6px", fontStyle: "italic" }}>{c.text}</p>;
                    if (c.type === "BUTTONS") return <div key={i} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                      {(c.buttons || []).map((b: any, j: number) => (
                        <span key={j} style={{ background: "#00a88422", color: "#00a884", fontSize: 11, padding: "3px 10px", borderRadius: 6 }}>{b.text}</span>
                      ))}
                    </div>;
                    return null;
                  })}
                </div>
              )}
              {templateEscolhido && variaveisDoTemplate.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <label style={{ color: "#64748B", fontSize: 11, fontWeight: "bold" }}>
                    Variáveis ({variaveisDoTemplate.length})
                  </label>
                  {variaveisDoTemplate.map(v => (
                    <div key={v}>
                      <label style={{ color: "#64748B", fontSize: 11, display: "block", marginBottom: 2 }}>{`{{${v}}}`}</label>
                      <input value={templateVars[v] || ""} onChange={e => setTemplateVars(p => ({ ...p, [v]: e.target.value }))}
                        placeholder={`Valor pra {{${v}}}`}
                        style={{ width: "100%", background: "#F1F5F4", border: "1px solid #374045", borderRadius: 8, padding: "8px 12px", color: "#0F172A", fontSize: 13, boxSizing: "border-box" }} />
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div style={{ padding: "12px 20px", borderTop: "1px solid #2a3942", background: "var(--w-100)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <p style={{ color: "#64748B", fontSize: 11, margin: 0 }}>
                Para: <b style={{ color: "#00a884", fontFamily: "monospace" }}>{atendimentoAtivo.numero}</b>
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setShowTemplateModal(false)} disabled={enviandoTemplate}
                  style={{ background: "#F1F5F4", color: "#64748B", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, cursor: enviandoTemplate ? "not-allowed" : "pointer" }}>Cancelar</button>
                <button onClick={enviarTemplateWaba} disabled={enviandoTemplate || !templateEscolhido}
                  style={{ background: (enviandoTemplate || !templateEscolhido) ? "var(--w-700)" : "#00a884", color: "#0F172A", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 13, cursor: (enviandoTemplate || !templateEscolhido) ? "not-allowed" : "pointer", fontWeight: "bold" }}>
                  {enviandoTemplate ? "⏳ Enviando..." : "🚀 Enviar Template"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PAINEL DADOS DO CONTATO — mobile: fullscreen overlay; desktop: sidebar 340px */}
      {atendimentoAtivo && showPainelContato && (
        <div style={{ width: isMobile ? "100%" : 330, background: "#FBFCFB", borderLeft: "1px solid #EEF2F1", display: "flex", flexDirection: "column", overflow: "hidden", position: isMobile ? "fixed" : "relative", top: isMobile ? 0 : "auto", left: isMobile ? 0 : "auto", right: isMobile ? 0 : "auto", bottom: isMobile ? 0 : "auto", zIndex: isMobile ? 100 : "auto", height: isMobile ? "100vh" : "auto" }}>
          <div style={{ padding: "18px 18px 12px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h3 style={{ color: "#0F172A", fontSize: 15, fontWeight: 800, margin: 0 }}>Dados do contato</h3>
              <p style={{ color: salvandoContato ? "var(--w-700)" : "#94A3B8", fontSize: 11.5, margin: "2px 0 0", fontWeight: 600 }}>{salvandoContato ? "Salvando..." : "Salvo automaticamente"}</p>
            </div>
            <button onClick={() => setShowPainelContato(false)} title="Fechar" style={{ background: "#F3F6F5", border: "none", color: "#475569", cursor: "pointer", width: 34, height: 34, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center" }}><Icone nome="x" tamanho={16} /></button>
          </div>

          {/* 🎨 ABAS DO PAINEL — visual tech com containers coloridos */}
          <div role="tablist" aria-label="Seções do contato" style={{ display: "flex", background: "#EEF2F1", padding: 4, gap: 2, borderRadius: 12, margin: "0 16px 6px" }}>
            {[
              { key: "perfil",    icon: "usuario",   label: "Perfil" },
              { key: "midia",     icon: "pasta",     label: "Mídia" },
              { key: "protocolo", icon: "documento", label: "Protocolo" },
              { key: "funil",     icon: "funil",     label: "Funil" },
              { key: "etiquetas", icon: "tag",       label: "Etiquetas" },
              { key: "ia",        icon: "robo",      label: "Automação" },
              { key: "utils",     icon: "config",    label: "Ações" },
            ].map(a => {
              const ativa = abaPainel === a.key;
              return (
                <button key={a.key} role="tab" aria-selected={ativa} onClick={() => setAbaPainel(a.key as any)} title={a.label}
                  style={{ flex: 1, height: 34, background: ativa ? "#FFFFFF" : "transparent", border: "none", borderRadius: 9, cursor: "pointer", position: "relative", display: "flex", alignItems: "center", justifyContent: "center", color: ativa ? "var(--w-600)" : "#64748B", boxShadow: ativa ? "0 2px 6px rgba(16,24,40,.1)" : "none", transition: "all 0.15s" }}>
                  <Icone nome={a.icon} tamanho={16} />
                  {a.key === "etiquetas" && etiquetasAtendimento.length > 0 && (
                    <span style={{ position: "absolute", top: 1, right: 1, background: "var(--w-600)", color: "#ffffff", borderRadius: 999, minWidth: 14, height: 14, fontSize: 11, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, padding: "0 3px" }}>{etiquetasAtendimento.length}</span>
                  )}
                </button>
              );
            })}
          </div>
          <p style={{ margin: "0 18px 4px", color: "#94A3B8", fontSize: 11.5, fontWeight: 700 }}>{({ perfil: "Perfil", midia: "Mídia da conversa", protocolo: "Protocolo e notas", funil: "Funil de vendas", etiquetas: "Etiquetas", ia: "Automação", utils: "Ações" } as Record<string, string>)[abaPainel] || ""}</p>

          <div style={{ flex: 1, overflowY: "auto", padding: "8px 16px 18px" }}>
            {abaPainel === "perfil" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, textAlign: "center", padding: "6px 0 2px" }}>
                  <div style={{ width: 72, height: 72, borderRadius: 22, background: "linear-gradient(140deg, var(--w-100), var(--w-300))", color: "var(--w-800)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, fontWeight: 800, boxShadow: "0 12px 24px -12px rgba(5,150,105,.6)" }}>{iniciaisNome(atendimentoAtivo.nome || atendimentoAtivo.numero)}</div>
                  <p style={{ color: "#0F172A", fontSize: 17, fontWeight: 800, margin: "4px 0 0" }}>{atendimentoAtivo.nome}</p>
                  <p style={{ color: "#64748B", fontSize: 13, margin: 0 }}>{atendimentoAtivo.created_at ? `Contato desde ${new Date(atendimentoAtivo.created_at).toLocaleDateString("pt-BR", { month: "short", year: "numeric" })}` : numeroSanitizado(atendimentoAtivo.numero)}</p>
                </div>
                {(atendimentoAtivo.funil_etapa || Number(atendimentoAtivo.valor) > 0) && (
                  <div style={{ position: "relative", overflow: "hidden", borderRadius: 18, padding: 18, color: "#FFFFFF", background: "linear-gradient(140deg, var(--w-600), var(--w-800))", boxShadow: "0 16px 32px -16px rgba(6,95,70,.7)", display: "flex", flexDirection: "column", gap: 6 }}>
                    <div aria-hidden="true" style={{ position: "absolute", right: -40, top: -40, width: 140, height: 140, borderRadius: "50%", background: "rgba(255,255,255,.1)" }} />
                    <span style={{ color: "rgba(255,255,255,.8)", fontSize: 12, fontWeight: 700 }}>Negócio aberto</span>
                    <span style={{ fontSize: 15, fontWeight: 800 }}>{funilEtapas.find(e => e.opcao === atendimentoAtivo.funil_etapa)?.opcao || atendimentoAtivo.funil_etapa || "Sem etapa"}</span>
                    {Number(atendimentoAtivo.valor) > 0 && <span style={{ fontSize: 26, fontWeight: 800 }}>{Number(atendimentoAtivo.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</span>}
                    <button onClick={() => setAbaPainel("funil")} style={{ position: "relative", marginTop: 6, height: 40, borderRadius: 11, border: 0, background: "#FFFFFF", color: "var(--w-800)", fontSize: 13, fontWeight: 800, cursor: "pointer" }}>Ver no funil</button>
                  </div>
                )}
                <PreviaBiblioteca mensagens={historico} urlMidia={audioUrl} onAbrir={() => { setAbaBiblioteca("midia"); setAbaPainel("midia"); }} />
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>Nome *</label>
                  <input value={atendimentoAtivo.nome || ""} onChange={e => setAtendimentoAtivo({ ...atendimentoAtivo, nome: e.target.value })} onBlur={e => salvarCampoContato("nome", e.target.value)} style={inputSm} />
                </div>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>Telefone</label>
                  <input value={atendimentoAtivo.numero || ""} disabled style={{ ...inputSm, opacity: 0.6 }} />
                </div>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>Canal</label>
                  <input value={atendimentoAtivo.canal_id ? nomeDoCanal(atendimentoAtivo.canal_id, atendimentoAtivo.origem) : "—"} disabled style={{ ...inputSm, opacity: 0.7 }} />
                </div>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>E-mail</label>
                  <input type="email" placeholder="contato@email.com" value={atendimentoAtivo.email || ""} onChange={e => setAtendimentoAtivo({ ...atendimentoAtivo, email: e.target.value })} onBlur={e => salvarCampoContato("email", e.target.value)} style={inputSm} />
                </div>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>Atendente</label>
                  <input value={atendimentoAtivo.atendente ? nomeDoAtendente(atendimentoAtivo.atendente) : "—"} disabled style={{ ...inputSm, opacity: 0.6 }} />
                </div>
              </div>
            )}

            {abaPainel === "midia" && (
              <BibliotecaMidia mensagens={historico} urlMidia={audioUrl} aba={abaBiblioteca} onAba={setAbaBiblioteca} />
            )}
            {abaPainel === "protocolo" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ background: "#FFFFFF", borderRadius: 16, padding: "14px 16px", boxShadow: "0 1px 2px rgba(16,24,40,.04), 0 8px 20px -14px rgba(16,24,40,.2)" }}>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700 }}>Número do protocolo</label>
                  <p style={{ color: "var(--w-700)", fontSize: 20, fontWeight: 800, margin: "4px 0 0", letterSpacing: ".02em" }}>#{String(atendimentoAtivo.id).padStart(6, "0")}</p>
                </div>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 6 }}>Avaliação</label>
                  <div style={{ display: "flex", gap: 6 }}>
                    {[1, 2, 3, 4, 5].map(n => (
                      <button key={n} onClick={() => salvarCampoContato("avaliacao", n)} title={`${n} estrela(s)`} style={{ background: (atendimentoAtivo.avaliacao || 0) >= n ? "#FEF3C7" : "#F3F6F5", color: (atendimentoAtivo.avaliacao || 0) >= n ? "#D97706" : "#CBD5E1", border: "none", borderRadius: 10, width: 40, height: 40, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Icone nome="estrela" tamanho={18} /></button>
                    ))}
                  </div>
                </div>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>Notas</label>
                  <textarea value={atendimentoAtivo.notas || ""} onChange={e => setAtendimentoAtivo({ ...atendimentoAtivo, notas: e.target.value })} onBlur={e => salvarCampoContato("notas", e.target.value)} rows={8} style={{ ...inputSm, resize: "vertical", minHeight: 100 }} />
                </div>
              </div>
            )}

            {abaPainel === "funil" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>Etapa</label>
                  <select value={atendimentoAtivo.funil_etapa || ""} onChange={e => salvarCampoContato("funil_etapa", e.target.value)} style={inputSm}>
                    <option value="">Sem etapa</option>
                    {funilEtapas.length > 0 ? (
                      funilEtapas.map(et => (
                        <option key={et.opcao} value={et.opcao}>
                          {et.opcao}{et.tipo === "ganho" ? " (ganho)" : et.tipo === "perdido" ? " (perdido)" : ""}
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="novo">Novo Lead</option>
                        <option value="contato">Primeiro Contato</option>
                        <option value="qualificacao">Qualificação</option>
                        <option value="proposta">Proposta</option>
                        <option value="negociacao">Negociação</option>
                        <option value="fechado_ganho">Fechado Ganho</option>
                        <option value="fechado_perdido">Fechado Perdido</option>
                      </>
                    )}
                  </select>
                  {funilEtapas.length > 0 ? (
                    <p style={{ color: "#94A3B8", fontSize: 12, margin: "6px 0 0", lineHeight: 1.4 }}>
                      Etapas sincronizadas com o seu <b>Funil de {vocabularioDoWorkspace(wsId).itens}</b> (definidas no Editor de Proposta).
                    </p>
                  ) : (
                    <p style={{ color: "#94A3B8", fontSize: 12, margin: "6px 0 0", lineHeight: 1.4 }}>
                      Configure um campo de status no <b>Editor de Proposta / Funil</b> pra estas etapas virarem as do seu negócio.
                    </p>
                  )}
                </div>
                <div>
                  <label style={{ color: "#64748B", fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 }}>Valor (R$)</label>
                  <input type="number" step="0.01" value={atendimentoAtivo.valor || 0} onChange={e => setAtendimentoAtivo({ ...atendimentoAtivo, valor: parseFloat(e.target.value) || 0 })} onBlur={e => salvarCampoContato("valor", parseFloat(e.target.value) || 0)} style={inputSm} />
                </div>
              </div>
            )}

            {abaPainel === "etiquetas" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {etiquetasWorkspace.length === 0 ? (
                  <div style={{ background: "#F7FAF9", border: "1px dashed #CBD5E1", borderRadius: 10, padding: 24, textAlign: "center" }}>
                    <p style={{ color: "#64748B", fontSize: 12, margin: 0 }}>Nenhuma etiqueta criada. Vá em Cadastros → Etiquetas.</p>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {etiquetasWorkspace.map(et => {
                      const marcada = etiquetasAtendimento.includes(et.id);
                      return (
                        <button key={et.id} onClick={() => toggleEtiqueta(et.id)}
                          style={{ background: marcada ? `${et.cor}12` : "#ffffff", border: `1px solid ${marcada ? et.cor : "#EEF2F1"}`, borderRadius: 12, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer", transition: "all 0.15s", boxShadow: marcada ? `0 2px 6px ${et.cor}25` : "0 1px 2px rgba(0,0,0,0.03)" }}
                          onMouseEnter={(e) => { if (!marcada) { e.currentTarget.style.background = "#F7FAF9"; e.currentTarget.style.borderColor = "#CBD5E1"; } }}
                          onMouseLeave={(e) => { if (!marcada) { e.currentTarget.style.background = "#ffffff"; e.currentTarget.style.borderColor = "#E6ECEA"; } }}>
                          <div style={{ background: marcada ? et.cor : `${et.cor}20`, borderRadius: 7, width: 30, height: 30, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, flexShrink: 0, transition: "background 0.15s" }}>
                            <span style={{ color: marcada ? "#FFFFFF" : et.cor, display: "inline-flex" }}><Icone nome="tag" tamanho={15} /></span>
                          </div>
                          <span style={{ flex: 1, color: marcada ? et.cor : "#0F172A", fontSize: 13, fontWeight: marcada ? 700 : 600, textAlign: "left" }}>{et.nome}</span>
                          {marcada && <span style={{ background: et.cor, color: "#ffffff", borderRadius: "50%", width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, boxShadow: `0 2px 6px ${et.cor}50` }}>✓</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {abaPainel === "ia" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {[{ key: "bloqueado_ia", label: "ChatGPT / IA", cor: "#059669" }, { key: "bloqueado_typebot", label: "TypeBOT", cor: "#059669" }].map(item => {
                  const bloqueado = !!(atendimentoAtivo as any)[item.key];
                  return (
                    <div key={item.key} style={{ background: "#FFFFFF", borderRadius: 16, padding: "14px 16px", boxShadow: "0 1px 2px rgba(16,24,40,.04), 0 8px 20px -14px rgba(16,24,40,.2)" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div><p style={{ color: "#0F172A", fontSize: 13.5, fontWeight: 800, margin: 0 }}>{item.label}</p><p style={{ color: bloqueado ? "#B91C1C" : "var(--w-700)", fontSize: 12, fontWeight: 600, margin: "2px 0 0" }}>{bloqueado ? "Desligado nesta conversa" : "Ligado nesta conversa"}</p></div>
                        <button onClick={() => salvarCampoContato(item.key, !bloqueado)} aria-label={bloqueado ? "Ligar" : "Desligar"} style={{ width: 44, height: 24, background: bloqueado ? "#CBD5E1" : item.cor, borderRadius: 12, cursor: "pointer", border: "none", position: "relative" }}>
                          <div style={{ width: 18, height: 18, background: "white", borderRadius: "50%", position: "absolute", top: 3, left: bloqueado ? 23 : 3, transition: "left 0.2s" }} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {abaPainel === "utils" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <button onClick={exportarPDF} style={acaoPainel}><Icone nome="download" tamanho={17} /> Exportar histórico em PDF</button>
                <button onClick={() => { navigator.clipboard.writeText(numeroSanitizado(atendimentoAtivo.numero)); notify("Número copiado.", "sucesso"); }} style={acaoPainel}><Icone nome="copiar" tamanho={17} /> Copiar número</button>
                <button onClick={() => window.open(`https://wa.me/${numeroSanitizado(atendimentoAtivo.numero)}`, "_blank")} style={acaoPainel}><Icone nome="whatsapp" tamanho={17} /> Abrir no WhatsApp Web</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 🆕 MODAL — Encerrar atendimentos antigos por inatividade */}
      {showEncerrarAntigos && (
        <div onClick={() => !encerrandoAntigos && setShowEncerrarAntigos(false)}
          style={{ position: "fixed", inset: 0, background: "#000000aa", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: ehClaro ? "#ffffff" : "#111b21", borderRadius: 12, width: "100%", maxWidth: 480, padding: 24, border: `1px solid ${tema.bordaSutil}` }}>
            <div style={{ marginBottom: 16 }}>
              <h2 style={{ color: tema.textoForte, fontSize: 18, fontWeight: "bold", margin: "0 0 6px" }}>Encerrar atendimentos antigos</h2>
              <p style={{ color: tema.textoFraco, fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                Vai marcar como <b>resolvido</b> todos os atendimentos pendentes que estão sem nova interação há mais tempo que o limite escolhido.
              </p>
            </div>
            <p style={{ color: tema.textoNormal, fontSize: 12, fontWeight: "bold", margin: "0 0 8px" }}>Encerrar pendentes há mais de:</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8, marginBottom: 16 }}>
              {[1, 2, 3, 7].map(d => {
                const qtde = contarPendentesAntigos(d as 1 | 2 | 3 | 7);
                const ativo = diasAntiguidade === d;
                return (
                  <button key={d} onClick={() => setDiasAntiguidade(d as 1 | 2 | 3 | 7)}
                    style={{ background: ativo ? "#f59e0b22" : (ehClaro ? "#F1F5F4" : "#0F172A"), border: `2px solid ${ativo ? "#f59e0b" : tema.bordaForte}`, borderRadius: 10, padding: "12px 8px", cursor: "pointer", textAlign: "center" }}>
                    <p style={{ color: ativo ? "#f59e0b" : tema.textoForte, fontSize: 14, fontWeight: "bold", margin: "0 0 4px" }}>{d} {d === 1 ? "dia" : "dias"}</p>
                    <p style={{ color: tema.textoFraco, fontSize: 12, margin: 0 }}>{qtde} {qtde === 1 ? "atend." : "atend."}</p>
                  </button>
                );
              })}
            </div>
            {(() => {
              const qtde = contarPendentesAntigos(diasAntiguidade);
              return (
                <div style={{ background: qtde > 0 ? "#f59e0b22" : (ehClaro ? "#F1F5F4" : "#0F172A"), border: `1px solid ${qtde > 0 ? "#f59e0b66" : tema.bordaSutil}`, borderRadius: 8, padding: 14, marginBottom: 16 }}>
                  <p style={{ color: qtde > 0 ? "#f59e0b" : tema.textoFraco, fontSize: 13, margin: 0, fontWeight: "bold" }}>
                    {qtde > 0 ? `⚠️ ${qtde} atendimento(s) será(ão) encerrado(s)` : "✅ Nenhum atendimento atende esse critério"}
                  </p>
                  <p style={{ color: tema.textoFraco, fontSize: 11, margin: "4px 0 0", lineHeight: 1.4 }}>
                    Cada atendimento receberá uma mensagem de sistema explicando o motivo do encerramento. Ação irreversível — mas você pode reabrir manualmente depois se precisar.
                  </p>
                </div>
              );
            })()}
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button onClick={() => setShowEncerrarAntigos(false)} disabled={encerrandoAntigos}
                style={{ background: "none", color: tema.textoNormal, border: `1px solid ${tema.bordaForte}`, borderRadius: 8, padding: "10px 18px", fontSize: 13, cursor: encerrandoAntigos ? "wait" : "pointer" }}>Cancelar</button>
              <button onClick={() => encerrarAtendimentosAntigos(diasAntiguidade)} disabled={encerrandoAntigos || contarPendentesAntigos(diasAntiguidade) === 0}
                style={{ background: encerrandoAntigos || contarPendentesAntigos(diasAntiguidade) === 0 ? "#64748B" : "#f59e0b", color: "#0F172A", border: "none", borderRadius: 8, padding: "10px 22px", fontSize: 13, fontWeight: "bold", cursor: encerrandoAntigos || contarPendentesAntigos(diasAntiguidade) === 0 ? "not-allowed" : "pointer" }}>
                {encerrandoAntigos ? "⏳ Encerrando..." : `🧹 Encerrar ${contarPendentesAntigos(diasAntiguidade)}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🔔 TOAST CONTAINER */}
      <div style={{ position: "fixed", bottom: 24, right: 24, zIndex: 99999, display: "flex", flexDirection: "column", gap: 10, pointerEvents: "none" }}>
        {toasts.map(t => {
          const cores = {
            sucesso: { bg: "#065f46", border: "#10b981", icone: "✅" },
            erro:    { bg: "#7f1d1d", border: "#ef4444", icone: "❌" },
            aviso:   { bg: "#78350f", border: "#f59e0b", icone: "⚠️" },
            info:    { bg: "#065F46", border: "#059669", icone: "ℹ️" },
          }[t.tipo];
          return (
            <div key={t.id} onClick={() => setToasts(prev => prev.filter(x => x.id !== t.id))}
              style={{ background: cores.bg, border: `1px solid ${cores.border}`, borderLeft: `4px solid ${cores.border}`, color: "#0F172A", padding: "14px 18px", borderRadius: 10, minWidth: 300, maxWidth: 420, boxShadow: "0 10px 25px rgba(0,0,0,0.4)", display: "flex", alignItems: "flex-start", gap: 12, pointerEvents: "auto", cursor: "pointer", animation: "wolfToastIn 0.25s ease-out" }}
              title="Clique pra fechar">
              <span style={{ fontSize: 18, lineHeight: 1, flexShrink: 0 }}>{<IconeEmoji e={cores.icone} />}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>{t.msg}</p>
                {t.subMsg && <p style={{ margin: "4px 0 0", fontSize: 12, opacity: 0.85, lineHeight: 1.4 }}>{t.subMsg}</p>}
              </div>
              <span style={{ color: "#0F172A", opacity: 0.5, fontSize: 16, lineHeight: 1, flexShrink: 0, fontWeight: "bold" }}>×</span>
            </div>
          );
        })}
        <style>{`
          @keyframes wolfToastIn {
            from { opacity: 0; transform: translateX(20px); }
            to   { opacity: 1; transform: translateX(0); }
          }
        `}</style>
      </div>
    </div>
  );
}
