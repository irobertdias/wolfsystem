import { NextResponse, type NextRequest } from "next/server";
import { CFB } from "xlsx";
import { respostaErroAcesso, segredoInternoWolf, supabaseServer } from "../../../../_auth";
import { acessoVendas, pastaVenda, registrarAcao, SEM_CACHE } from "../../_vendas";
import { montarCelulas, type ClientePericia, type RevisionalPericia } from "../../../../../lib/pericia/model";
import { gerarExcel } from "../../../../../lib/pericia/excel";
import { certificadoHtml } from "../../../../../lib/revisional-certificado";

export const runtime = "nodejs";
export const maxDuration = 120;
const BACKEND = process.env.WHATSAPP_URL || process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_WHATSAPP_URL || "https://api.wolfgyn.com.br";
const seguro = (s: string) => String(s || "arquivo").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80);

async function baixar(url: string, headers: Record<string, string>) {
  try {
    const r = await fetch(url, { cache: "no-store", headers, signal: AbortSignal.timeout(40000) });
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  } catch { return null; }
}

/** Pasta completa da venda em ZIP: contrato, evidências, documentos, Pré-Venda e certificado. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const acesso = await acessoVendas(request);
    const id = Number((await ctx.params).id);
    const p = await pastaVenda(acesso, id);
    const zip = CFB.utils.cfb_new();
    const add = (nome: string, conteudo: Buffer | string) => CFB.utils.cfb_add(zip, nome, typeof conteudo === "string" ? Buffer.from(conteudo, "utf8") : conteudo);
    const segredoAss = process.env.WOLF_SIGNATURE_PROXY_SECRET || "";
    const faltou: string[] = [];
    const imagens: Record<string, string> = {}; // caminho no zip → para o certificado

    for (const c of p.contratos) {
      const pasta = `contrato-${seguro(c.contrato_nome || c.id.slice(0, 8))}`;
      if (c.status === "concluida") {
        const pdf = await baixar(`${BACKEND}/assinaturas-wolf/admin/${c.id}/arquivo?workspaceId=${encodeURIComponent(acesso.workspaceId)}`, { "X-Wolf-Signature-Proxy": segredoAss });
        if (pdf) add(`${pasta}/contrato-assinado.pdf`, pdf); else faltou.push(`${pasta}/contrato-assinado.pdf`);
      }
      for (const s of c.signatarios) {
        for (const tipo of ["selfie", "assinatura", "documento_frente", "documento_verso"] as const) {
          if (!s.tem[tipo]) continue;
          const arq = await baixar(`${BACKEND}/assinaturas-wolf/admin/${c.id}/evidencia?workspaceId=${encodeURIComponent(acesso.workspaceId)}&signatario=${s.id}&tipo=${tipo}`, { "X-Wolf-Signature-Proxy": segredoAss });
          const nome = `${pasta}/evidencias/${seguro(s.papel || "assinante")}-${tipo}.${tipo === "assinatura" ? "png" : "jpg"}`;
          if (arq) { add(nome, arq); imagens[`${c.id}:${s.id}:${tipo}`] = nome.slice(pasta.length + 1); } else faltou.push(nome);
        }
      }
      add(`${pasta}/certificado-de-assinatura.html`, certificadoHtml(p, c, (sid, tipo) => imagens[`${c.id}:${sid}:${tipo}`] || ""));
    }

    let n = 0;
    for (const d of p.documentos) {
      const arq = await baixar(`${BACKEND}/audios/${encodeURIComponent(d.arquivo)}`, { "x-wolf-internal-secret": segredoInternoWolf(), "ngrok-skip-browser-warning": "true" });
      const nome = `documentos-do-cliente/${String(++n).padStart(2, "0")}-${seguro(d.arquivo)}`;
      if (arq) add(nome, arq); else faltou.push(nome);
    }

    for (const a of p.anexos || []) {
      const { data } = await supabaseServer.storage.from("documentos-clientes").download(`${acesso.workspaceId}/vendas/${id}/${a.nome}`);
      if (data) add(`documentos-anexados/${seguro(a.nome)}`, Buffer.from(await data.arrayBuffer())); else faltou.push(`documentos-anexados/${a.nome}`);
    }

    if (p.pre_venda && p.proposta) {
      const { data: cli } = await supabaseServer.from("proposta").select("*").eq("workspace_id", acesso.workspaceId).eq("id", id).maybeSingle();
      try { const { cells } = montarCelulas(cli as ClientePericia, p.proposta as RevisionalPericia, p.cliente.vendedor); add("pre-venda.xlsx", await gerarExcel(cells)); }
      catch { faltou.push("pre-venda.xlsx"); }
    }

    const resumo = [
      `PASTA DA VENDA — ${p.cliente.nome}`,
      `CPF: ${p.cliente.cpf || "-"} · Telefone: ${p.cliente.telefone || "-"}`,
      `Vendedor: ${p.cliente.vendedor} · Situação: ${p.situacao.label}`,
      `Banco: ${p.cliente.banco || p.proposta?.dados?.banco || "-"}`,
      `Proposta: ${p.proposta ? `${p.proposta.numero} (${p.proposta.status})` : "-"}`,
      "", "CHECKLIST", ...p.checklist.map((c) => `${c.ok ? "[x]" : "[ ]"} ${c.label}`),
      "", `Gerado em ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} por ${acesso.email}`,
      ...(faltou.length ? ["", "Não foi possível incluir:", ...faltou.map((f) => `- ${f}`)] : []),
    ].join("\r\n");
    add("LEIA-ME.txt", resumo);
    // A biblioteca cria um arquivo interno de marcação; tira antes de gravar o ZIP.
    for (const caminho of [...zip.FullPaths]) if (caminho.includes("Sh33tJ5")) CFB.utils.cfb_del(zip, caminho);
    CFB.utils.cfb_gc(zip);
    const buf = Buffer.from(CFB.write(zip, { type: "buffer", fileType: "zip", compression: true }) as any);
    await registrarAcao(acesso, id, "baixou a pasta completa (ZIP)");
    return new NextResponse(new Uint8Array(buf), { headers: { ...SEM_CACHE, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="venda-${seguro(p.cliente.nome)}-${id}.zip"` } });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível montar a pasta." : message }, { status, headers: SEM_CACHE });
  }
}
