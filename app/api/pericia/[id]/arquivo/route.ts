import { NextResponse, type NextRequest } from 'next/server';
import { respostaErroAcesso } from '../../../_auth';
import { acessoPericia, buscarFicha, SEM_CACHE } from '../../_service';
import { montarCelulas } from '../../../../lib/pericia/model';
import { gerarExcel } from '../../../../lib/pericia/excel';

export const runtime = 'nodejs';
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const acesso = await acessoPericia(request);
    const { id } = await ctx.params;
    const ficha = await buscarFicha(acesso, id);
    const { cells } = montarCelulas(ficha.cliente, ficha.revisional, ficha.vendedor, ficha.dadosContrato);
    const arquivo = await gerarExcel(cells);
    const nome = ficha.cliente.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 70) || 'cliente';
    return new Response(new Uint8Array(arquivo), { headers: { ...SEM_CACHE,
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="pre-venda-${nome}-${ficha.cliente.id}.xlsx"`,
      ...(ficha.consultaContratoPendente ? { 'X-Wolf-Contrato-Pendente': '1' } : {}),
    } });
  } catch (error) {
    const { status, message } = respostaErroAcesso(error);
    return NextResponse.json({ error: status >= 500 ? 'Não foi possível gerar a planilha. Tente novamente.' : message }, { status, headers: SEM_CACHE });
  }
}
