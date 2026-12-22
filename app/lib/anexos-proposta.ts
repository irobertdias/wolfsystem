import { supabase } from "./supabase";

export type AnexoMeta = { url: string; nome: string; tipo: string; tamanho: number; enviado_em: string; privado?: boolean };

export function normalizarAnexos(valor: unknown): AnexoMeta[] {
  if (Array.isArray(valor)) return valor.filter(item => item && typeof item === "object") as AnexoMeta[];
  if (valor && typeof valor === "object" && "url" in valor) return [valor as AnexoMeta];
  if (typeof valor === "string") {
    try { return normalizarAnexos(JSON.parse(valor)); } catch { return []; }
  }
  return [];
}

async function tokenDaSessao() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sessão expirada. Entre novamente.");
  return session.access_token;
}

/** Envia o arquivo para a pasta privada da empresa e devolve o que fica salvo na proposta. */
export async function enviarAnexoProposta(workspaceId: string, file: File): Promise<AnexoMeta> {
  const resposta = await fetch("/api/propostas/anexos", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await tokenDaSessao()}` },
    body: JSON.stringify({ workspaceId, nome: file.name, tamanho: file.size }),
  });
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(dados.error || "Não foi possível preparar o envio");
  const tipo = file.type || "application/octet-stream";
  const { error } = await supabase.storage.from("propostas-anexos").uploadToSignedUrl(dados.path, dados.token, file, { contentType: tipo });
  if (error) throw error;
  return { url: dados.url, nome: file.name, tipo, tamanho: file.size, enviado_em: new Date().toISOString(), privado: true };
}

export async function abrirAnexoSeguro(anexo: AnexoMeta) {
  if (!anexo.privado) {
    window.open(anexo.url, "_blank", "noopener,noreferrer");
    return;
  }
  const response = await fetch(anexo.url, {
    cache: "no-store",
    headers: { Authorization: `Bearer ${await tokenDaSessao()}` },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: "Documento indisponível" }));
    throw new Error(data.error || "Documento indisponível");
  }
  const url = URL.createObjectURL(await response.blob());
  if (/^attachment/i.test(response.headers.get("content-disposition") || "")) {
    const link = document.createElement("a");
    link.href = url;
    link.download = anexo.nome || "anexo";
    link.click();
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
