import { NextResponse, type NextRequest } from "next/server";
import { taxaMediaBacen } from "../../../lib/revisional-bacen";

// Taxa média de mercado do Banco Central (SGS), em % ao mês, para comparar com o contrato.
// GET ?tipo=veiculo|imovel|emprestimo&modalidade=...&mes=AAAA-MM  (sem mês, ou mês ainda não divulgado → último disponível)

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  try {
    const t = await taxaMediaBacen(q.get("tipo"), q.get("modalidade"), q.get("mes") || "");
    if (!t) return NextResponse.json({ success: false, error: "Banco Central indisponível no momento" }, { status: 502 });
    return NextResponse.json({ success: true, ...t });
  } catch {
    return NextResponse.json({ success: false, error: "Banco Central indisponível no momento" }, { status: 502 });
  }
}
