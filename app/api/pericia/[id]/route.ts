import { NextResponse, type NextRequest } from 'next/server';
import { respostaErroAcesso } from '../../_auth';
import { acessoPericia, buscarFicha, complementarFicha, resumo, SEM_CACHE } from '../_service';

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const acesso = await acessoPericia(request);
    const { id } = await ctx.params;
    return NextResponse.json({ ficha: resumo(await buscarFicha(acesso, id)) }, { headers: SEM_CACHE });
  } catch (error) {
    const { status, message } = respostaErroAcesso(error);
    return NextResponse.json({ error: status >= 500 ? 'Não foi possível consultar a ficha.' : message }, { status, headers: SEM_CACHE });
  }
}

export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const acesso = await acessoPericia(request);
    const { id } = await ctx.params;
    const body = await request.json().catch(() => null);
    const ficha = await complementarFicha(acesso, id, body);
    return NextResponse.json({ ficha }, { headers: SEM_CACHE });
  } catch (error) {
    const { status, message } = respostaErroAcesso(error);
    return NextResponse.json({ error: status >= 500 ? 'Não foi possível salvar a ficha. Tente novamente.' : message }, { status, headers: SEM_CACHE });
  }
}
