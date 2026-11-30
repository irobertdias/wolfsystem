import { NextResponse, type NextRequest } from 'next/server';
import { respostaErroAcesso } from '../_auth';
import { acessoPericia, listarFichas, SEM_CACHE } from './_service';

export async function GET(request: NextRequest) {
  try {
    const acesso = await acessoPericia(request);
    const fichas = await listarFichas(acesso);
    return NextResponse.json({ fichas }, { headers: SEM_CACHE });
  } catch (error) {
    const { status, message } = respostaErroAcesso(error);
    return NextResponse.json({ error: status >= 500 ? 'Não foi possível carregar as fichas. Tente novamente.' : message }, { status, headers: SEM_CACHE });
  }
}
