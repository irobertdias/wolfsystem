import { NextResponse, type NextRequest } from "next/server";
import { respostaErroAcesso } from "../../_auth";
import { acessoVendas, listarVendas, gestor, equipe, SEM_CACHE } from "./_vendas";
import { criarVenda } from "./_editar";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const acesso = await acessoVendas(request);
    const ehGestor = gestor(acesso);
    const [vendas, time] = await Promise.all([listarVendas(acesso), ehGestor ? equipe(acesso.workspaceId) : Promise.resolve([])]);
    return NextResponse.json({ vendas, gestor: ehGestor, equipe: time, eu: acesso.email }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível carregar as vendas." : message }, { status, headers: SEM_CACHE });
  }
}

// POST — lança uma venda nova à mão (cliente que fechou fora do link de proposta).
export async function POST(request: NextRequest) {
  try {
    const b = await request.json().catch(() => ({}));
    const acesso = await acessoVendas(request, String(b.workspace || ""));
    return NextResponse.json({ ok: true, id: await criarVenda(acesso, b) }, { headers: SEM_CACHE });
  } catch (e) {
    const { status, message } = respostaErroAcesso(e);
    return NextResponse.json({ error: status >= 500 ? "Não foi possível criar a venda." : message }, { status, headers: SEM_CACHE });
  }
}
