import { NextResponse, type NextRequest } from "next/server";
import { autenticarWorkspace, respostaErroAcesso } from "../../_auth";
import { SEM_CACHE, exigirRevisional } from "../_shared";
import { lerChaveCadastro } from "../../loja/_ia-chave";

// Lê o contrato do banco (foto ou PDF) e devolve os campos da simulação revisional.
// Usa a chave de IA do escritório (fin_config.config.ia_cadastro) ou a da plataforma.
// O arquivo não é guardado: só passa pela IA e volta o resultado para o vendedor conferir.
// Chamada direta por fetch (o projeto não tem o SDK instalado no ambiente de build).

export const runtime = "nodejs";
export const maxDuration = 90;
const LIMITE = 12 * 1024 * 1024;
const TIPOS = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/i;

const PROMPT = `Você lê contratos de financiamento e empréstimo de bancos brasileiros (CCB, contrato de alienação fiduciária, financiamento imobiliário, consignado).
Leia o documento e responda APENAS com um objeto JSON, sem texto antes ou depois, neste formato:
{"tipo":"veiculo | imovel | emprestimo","nome":"nome do cliente (emitente/devedor)","documento":"CPF ou CNPJ só com números","banco":"nome curto do banco/credor","numero_contrato":"","data_contrato":"AAAA-MM","valor_financiado":0,"parcela_atual":0,"prazo":0,"taxa_mensal":0,"taxa_anual":0,"sistema":"SAC | PRICE","modelo":"modelo do veículo","ano":"ano do veículo","modalidade_emprestimo":"pessoal | consignado"}
Regras:
- valor_financiado = valor total financiado/emprestado (com IOF e tarifas financiadas, se o contrato somar). Números em reais, ponto como decimal.
- parcela_atual = valor de cada parcela; prazo = quantidade de parcelas.
- taxa_mensal e taxa_anual em % (ex.: 1.89 e 25.2). Use a taxa de juros nominal/efetiva do contrato, não o CET.
- tipo: veiculo quando há veículo em garantia; imovel quando é financiamento habitacional/imóvel; senão emprestimo.
- Campo que não aparece no documento fica vazio ("" ou 0). Não invente.`;

function extrairJson(texto: string): Record<string, any> | null {
  const limpo = texto.replace(/```(?:json)?/gi, "");
  const i = limpo.indexOf("{"), f = limpo.lastIndexOf("}");
  if (i < 0 || f <= i) return null;
  try { return JSON.parse(limpo.slice(i, f + 1)); } catch {}
  try { return JSON.parse(limpo.slice(i, f + 1).replace(/,\s*([}\]])/g, "$1")); } catch { return null; }
}

async function comClaude(chave: string, base64: string, tipo: string) {
  const bloco = tipo === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
    : { type: "image", source: { type: "base64", media_type: tipo, data: base64 } };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "anthropic-beta": "server-side-fallback-2026-07-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-opus-5-5", max_tokens: 2000,
      output_config: { effort: "low" },
      fallbacks: "default",
      messages: [{ role: "user", content: [bloco, { type: "text", text: PROMPT }] }],
    }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `Claude ${r.status}`);
  if (j.stop_reason === "refusal") throw new Error("A IA não conseguiu ler este documento");
  return (j.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
}

async function comOpenAI(chave: string, base64: string, tipo: string, nome: string) {
  const parte = tipo === "application/pdf"
    ? { type: "file", file: { filename: nome || "contrato.pdf", file_data: `data:application/pdf;base64,${base64}` } }
    : { type: "image_url", image_url: { url: `data:${tipo};base64,${base64}` } };
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST", headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-4.1-mini", response_format: { type: "json_object" }, messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, parte] }] }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `OpenAI ${r.status}`);
  return String(j.choices?.[0]?.message?.content || "");
}

const num = (v: unknown) => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^\d.,-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : undefined; };
const txt = (v: unknown, max = 120) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : undefined; };

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const acesso = await autenticarWorkspace(request, String(form.get("workspace") || ""));
    await exigirRevisional(acesso);
    const f = form.get("arquivo");
    if (!(f instanceof File)) return NextResponse.json({ success: false, error: "Escolha a foto ou o PDF do contrato." }, { status: 400 });
    if (f.size > LIMITE) return NextResponse.json({ success: false, error: "Arquivo maior que 12 MB." }, { status: 400 });
    const tipo = f.type === "image/jpg" ? "image/jpeg" : f.type;
    if (!TIPOS.test(tipo)) return NextResponse.json({ success: false, error: "Envie foto (JPG, PNG) ou PDF do contrato." }, { status: 400 });

    const propria = await lerChaveCadastro(acesso.workspaceId);
    const chave = propria || (process.env.ANTHROPIC_API_KEY ? { ia: "claude" as const, chave: process.env.ANTHROPIC_API_KEY } : process.env.OPENAI_API_KEY ? { ia: "gpt" as const, chave: process.env.OPENAI_API_KEY } : null);
    if (!chave) return NextResponse.json({ success: false, error: "Nenhuma IA configurada para ler contratos. Fale com o suporte." }, { status: 503 });

    const base64 = Buffer.from(await f.arrayBuffer()).toString("base64");
    const texto = chave.ia === "claude" ? await comClaude(chave.chave, base64, tipo) : await comOpenAI(chave.chave, base64, tipo, f.name);
    const j = extrairJson(texto);
    if (!j) return NextResponse.json({ success: false, error: "Não consegui ler os dados. Tente uma foto mais nítida, de frente e com boa luz." }, { status: 422 });

    const t = ["veiculo", "imovel", "emprestimo"].includes(j.tipo) ? j.tipo : undefined;
    const data = /^\d{4}-\d{2}/.test(String(j.data_contrato || "")) ? String(j.data_contrato).slice(0, 7) : undefined;
    const dados = {
      tipo: t, nome: txt(j.nome), documento: txt(String(j.documento || "").replace(/\D/g, ""), 14),
      banco: txt(j.banco, 60), valor_financiado: num(j.valor_financiado), parcela_atual: num(j.parcela_atual),
      prazo: num(j.prazo) ? Math.round(num(j.prazo)!) : undefined, data_contrato: data,
      modelo: txt(j.modelo, 60), ano: txt(String(j.ano || "").replace(/\D/g, ""), 4),
      modalidade_emprestimo: j.modalidade_emprestimo === "consignado" ? "consignado" : t === "emprestimo" ? "pessoal" : undefined,
      taxa_mensal: num(j.taxa_mensal), taxa_anual: num(j.taxa_anual),
      sistema: j.sistema === "PRICE" ? "PRICE" : j.sistema === "SAC" ? "SAC" : undefined,
      numero_contrato: txt(j.numero_contrato, 40),
    };
    console.log(`[Revisional] contrato lido por IA (${chave.ia}) — ${acesso.workspaceId}`);
    return NextResponse.json({ success: true, dados }, { headers: SEM_CACHE });
  } catch (e: any) {
    const { status, message } = respostaErroAcesso(e);
    if (status < 500) return NextResponse.json({ success: false, error: message }, { status });
    console.error("[Revisional] ler contrato:", e?.message || e);
    return NextResponse.json({ success: false, error: "A leitura do contrato falhou agora. Tente de novo ou preencha à mão." }, { status: 502 });
  }
}
