import { extractText, getDocumentProxy } from 'unpdf';
import { supabaseServer } from '../_auth';
import { modelosDoWorkspace, MODELO_PADRAO } from '../../lib/revisional-contrato';
import { celulasContrato, lerCamposContrato } from '../../lib/pericia/contrato';
import { objeto, type ClientePericia, type ContratoPericia, type RevisionalPericia } from '../../lib/pericia/model';

const BACKEND = process.env.WHATSAPP_URL || process.env.NEXT_PUBLIC_API_URL
  || process.env.NEXT_PUBLIC_WHATSAPP_URL || 'https://api.wolfgyn.com.br';
const LIMITE_PDF = 8_000_000;

// Called only after the seller and both linked records have been authorized.
export async function dadosDoContrato(cliente: ClientePericia, revisional: RevisionalPericia, contrato?: ContratoPericia) {
  if (!contrato) return { celulas: {}, pendente: false };
  const basico = celulasContrato(cliente, revisional, contrato, {});
  if (contrato.status !== 'concluida') return { celulas: basico, pendente: false };
  try {
    const segredo = process.env.WOLF_SIGNATURE_PROXY_SECRET || '';
    if (segredo.length < 32) return { celulas: basico, pendente: true };
    const url = `${BACKEND}/assinaturas-wolf/admin/${encodeURIComponent(contrato.id)}/arquivo?workspaceId=${encodeURIComponent(cliente.workspace_id)}`;
    const [response, config] = await Promise.all([
      fetch(url, {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'X-Wolf-Signature-Proxy': segredo, Accept: 'application/pdf' },
      }),
      supabaseServer.from('fin_config').select('config').eq('workspace_id', cliente.workspace_id).maybeSingle(),
    ]);
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > LIMITE_PDF) {
      await response.body?.cancel();
      return { celulas: basico, pendente: true };
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let tamanho = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > LIMITE_PDF) {
        await reader.cancel();
        return { celulas: basico, pendente: true };
      }
      chunks.push(value);
    }
    const pdf = await getDocumentProxy(new Uint8Array(Buffer.concat(chunks)), { maxImageSize: 16_000_000, enableXfa: false });
    try {
      if (pdf.numPages > 30) return { celulas: basico, pendente: true };
      const { text } = await extractText(pdf, { mergePages: true });
      const cfg = objeto(objeto(config.data?.config).revisional);
      const modelos = modelosDoWorkspace({
        modelo_contrato: typeof cfg.modelo_contrato === 'string' ? cfg.modelo_contrato : undefined,
        modelos_contrato: Array.isArray(cfg.modelos_contrato) ? cfg.modelos_contrato : undefined,
      }).map(m => m.texto);
      if (typeof cfg.modelo_contrato === 'string') modelos.push(cfg.modelo_contrato);
      const valores = lerCamposContrato(text, [...new Set([...modelos, MODELO_PADRAO])], contrato.nome_signatario || cliente.nome);
      return { celulas: celulasContrato(cliente, revisional, contrato, valores), pendente: !Object.keys(valores).length || !!config.error };
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch {
    return { celulas: basico, pendente: true };
  }
}
