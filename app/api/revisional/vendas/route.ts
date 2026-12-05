import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso } from "../../_auth";
import { acessoVendas, listarVendas, gestor, SEM_CACHE } from "./_vendas";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const acesso = await acessoVendas(request);
    return NextResponse.json({ vendas: await listarVendas(acesso), gestor: gestor(acesso) }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível carregar as vendas." : message }, { status, headers: SEM_CACHE });
  }
}
