"use client";
// Ligação pelo WhatsApp (API oficial): pede a autorização ao cliente e, quando ele aceita,
// liga com o áudio do navegador (WebRTC) — o atendente fala pelo microfone do computador.
import { useCallback, useEffect, useRef, useState } from "react";

type Etapa = "verificando" | "aguardando" | "ligando" | "tocando" | "em_andamento" | "encerrada" | "erro";

async function chamar(rota: string, body?: Record<string, unknown>, query?: Record<string, string>) {
  const qs = query ? "&" + new URLSearchParams(query).toString() : "";
  const resp = await fetch(`/api/whatsapp?rota=${rota}${qs}`, body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : { cache: "no-store" });
  const json = await resp.json().catch(() => ({ success: false, error: "Resposta inválida do servidor" }));
  if (!resp.ok || json.success === false) throw new Error(json.error || `Erro ${resp.status}`);
  return json;
}

const TEXTO: Record<Etapa, string> = {
  verificando: "Verificando autorização do cliente…",
  aguardando: "Pedido de autorização enviado. Aguardando o cliente tocar em permitir…",
  ligando: "Ligando…",
  tocando: "Chamando no WhatsApp do cliente…",
  em_andamento: "Em ligação",
  encerrada: "Ligação encerrada",
  erro: "Não foi possível ligar",
};

export default function LigacaoWaba({ numero, nome, canalId, workspaceId, onFechar }: { numero: string; nome: string; canalId: number | string; workspaceId: string; onFechar: () => void }) {
  const [etapa, setEtapa] = useState<Etapa>("verificando");
  const [erro, setErro] = useState("");
  const [mudo, setMudo] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const callIdRef = useRef<string>("");
  const vivoRef = useRef(true);
  const base = { canalId: String(canalId), numero, workspaceId };

  const limpar = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    pcRef.current?.close();
    pcRef.current = null; streamRef.current = null;
  }, []);

  const encerrar = useCallback(async () => {
    const id = callIdRef.current;
    limpar();
    setEtapa(e => (e === "erro" ? e : "encerrada"));
    if (id) { callIdRef.current = ""; try { await chamar("ligacao-waba/encerrar", { ...base, callId: id }); } catch { /* já encerrada */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limpar, canalId, numero, workspaceId]);

  const ligar = useCallback(async () => {
    setEtapa("ligando");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    streamRef.current = stream;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    pcRef.current = pc;
    stream.getTracks().forEach(t => pc.addTrack(t, stream));
    pc.ontrack = (ev) => { if (audioRef.current) { audioRef.current.srcObject = ev.streams[0]; void audioRef.current.play().catch(() => {}); } };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") { setErro("A conexão de áudio caiu."); void encerrar(); } };
    await pc.setLocalDescription(await pc.createOffer());
    // Espera juntar os caminhos de rede (ICE) para mandar a oferta completa.
    await new Promise<void>(ok => {
      if (pc.iceGatheringState === "complete") return ok();
      const t = setTimeout(ok, 2500);
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); ok(); } };
    });
    const r = await chamar("ligacao-waba/iniciar", { ...base, sdp: pc.localDescription?.sdp || "" });
    callIdRef.current = r.callId;
    setEtapa("tocando");
    let respondeu = false;
    while (vivoRef.current && callIdRef.current === r.callId) {
      await new Promise(ok => setTimeout(ok, 1000));
      let st: { status: string; sdp?: string | null };
      try { st = await chamar("ligacao-waba/chamada", undefined, { ...base, callId: r.callId }); } catch { continue; }
      if (st.sdp && !respondeu) { respondeu = true; await pc.setRemoteDescription({ type: "answer", sdp: st.sdp }); }
      if (st.status === "em_andamento" || (respondeu && st.status === "conectando")) setEtapa(e => (e === "em_andamento" ? e : "em_andamento"));
      if (st.status === "recusada") { setErro("O cliente recusou a ligação."); limpar(); callIdRef.current = ""; setEtapa("erro"); return; }
      if (st.status === "encerrada") { limpar(); callIdRef.current = ""; setEtapa("encerrada"); return; }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encerrar, limpar, canalId, numero, workspaceId]);

  // Ao abrir: confere a autorização; se não tiver, manda o pedido e espera o aceite para ligar sozinho.
  useEffect(() => {
    vivoRef.current = true;
    (async () => {
      try {
        const r = await chamar("ligacao-waba/permissao", base);
        if (r.status !== "aceita") {
          setEtapa("aguardando");
          const fim = Date.now() + 15 * 60 * 1000;
          while (vivoRef.current && Date.now() < fim) {
            await new Promise(ok => setTimeout(ok, 3000));
            try {
              const e = await chamar("ligacao-waba/estado", undefined, base);
              if (e.permissao?.status === "granted") break;
            } catch { /* tenta de novo */ }
          }
          if (!vivoRef.current) return;
          if (Date.now() >= fim) { setErro("O cliente não autorizou em 15 minutos. Tente de novo mais tarde."); setEtapa("erro"); return; }
        }
        await ligar();
      } catch (e) {
        if (!vivoRef.current) return;
        setErro(e instanceof Error ? e.message : String(e)); setEtapa("erro"); limpar();
      }
    })();
    return () => { vivoRef.current = false; void encerrar(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (etapa !== "em_andamento") return;
    const t = setInterval(() => setSegundos(s => s + 1), 1000);
    return () => clearInterval(t);
  }, [etapa]);

  const alternarMudo = () => {
    const novo = !mudo; setMudo(novo);
    streamRef.current?.getAudioTracks().forEach(t => { t.enabled = !novo; });
  };

  const ativa = etapa === "ligando" || etapa === "tocando" || etapa === "em_andamento";
  const cor = etapa === "erro" ? "#B42318" : etapa === "em_andamento" ? "#067647" : "#334155";
  const tempo = `${String(Math.floor(segundos / 60)).padStart(2, "0")}:${String(segundos % 60).padStart(2, "0")}`;

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 18, width: 340, maxWidth: "100%", padding: 22, boxShadow: "0 24px 60px -20px rgba(15,23,42,.5)", textAlign: "center" }}>
        <div style={{ width: 64, height: 64, borderRadius: "50%", background: etapa === "em_andamento" ? "#DCFCE7" : "#F1F5F9", margin: "0 auto 12px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28 }}>📞</div>
        <div style={{ fontWeight: 800, fontSize: 16, color: "#0F172A" }}>{nome || "Cliente"}</div>
        <div style={{ fontSize: 12.5, color: "#64748B", marginBottom: 12 }}>+{numero.replace(/\D/g, "")} · WhatsApp</div>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: cor, minHeight: 20 }}>{TEXTO[etapa]}{etapa === "em_andamento" ? ` · ${tempo}` : ""}</div>
        {erro && <div style={{ fontSize: 12.5, color: "#B42318", marginTop: 6 }}>{erro}</div>}
        {etapa === "aguardando" && <div style={{ fontSize: 12, color: "#64748B", marginTop: 6 }}>Assim que ele permitir, a ligação começa sozinha. Pode deixar esta janela aberta.</div>}
        <audio ref={audioRef} autoPlay playsInline />
        <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 18 }}>
          {ativa && <button onClick={alternarMudo} style={{ border: "none", borderRadius: 12, padding: "10px 16px", fontWeight: 800, cursor: "pointer", background: mudo ? "#FEF3C7" : "#F1F5F9", color: "#334155" }}>{mudo ? "🔇 Mudo" : "🎙️ Microfone"}</button>}
          {ativa
            ? <button onClick={() => void encerrar()} style={{ border: "none", borderRadius: 12, padding: "10px 18px", fontWeight: 800, cursor: "pointer", background: "#D92D20", color: "#fff" }}>Desligar</button>
            : <button onClick={() => { vivoRef.current = false; void encerrar(); onFechar(); }} style={{ border: "none", borderRadius: 12, padding: "10px 18px", fontWeight: 800, cursor: "pointer", background: "#F1F5F9", color: "#334155" }}>{etapa === "aguardando" || etapa === "verificando" ? "Cancelar" : "Fechar"}</button>}
        </div>
      </div>
    </div>
  );
}
