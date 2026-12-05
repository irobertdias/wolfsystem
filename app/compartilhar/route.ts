import { NextResponse, type NextRequest } from "next/server";

// 6.2: destino do "Compartilhar → Wolf" do celular. Normalmente quem atende é o service worker
// (public/sw.js), que guarda o arquivo no aparelho. Se ele ainda não estiver ativo, o pedido chega
// aqui: o arquivo não é guardado no servidor, só voltamos para a simulação com o aviso.
export async function POST(request: NextRequest) {
  return NextResponse.redirect(new URL("/crm/propostas-revisional?compartilhado=semapp", request.url), 303);
}

export async function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/crm/propostas-revisional", request.url), 303);
}
