// Distância rodoviária (km) da base da empresa até a cidade da obra, só no servidor.
// Geocodifica com o Nominatim (OpenStreetMap) e mede a rota de carro com o OSRM.
// Resultado guardado em memória; se a consulta falhar, devolve null (sem cobrar).
// 21/12: "Bela Vista" (GO) caía numa Bela Vista de outro estado (476 km em vez de ~50).
// Agora a cidade só vale se o resultado for um município DO ESTADO informado; se não achar,
// tenta "<cidade> de <Estado>" (ex.: Bela Vista de Goiás).

const cache = new Map<string, number | null>();
const UA = { "User-Agent": "WolfSystem/1.0 (calculo de deslocamento)", "Accept-Language": "pt-BR" };

const NOME_UF: Record<string, string> = { AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins" };
const sa = (s: any) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

type Ponto = [number, number];

async function buscar(params: Record<string, string>): Promise<any[]> {
  const q = new URLSearchParams({ format: "json", addressdetails: "1", limit: "10", countrycodes: "br", ...params });
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: UA, signal: AbortSignal.timeout(8000), cache: "no-store" });
  const j = await r.json().catch(() => []);
  return Array.isArray(j) ? j : [];
}

/** Município dentro do estado pedido (não aceita bairro "Bela Vista" de outra cidade nem cidade de outro estado). */
async function municipio(cidade: string, uf?: string): Promise<Ponto | null> {
  const estado = uf ? NOME_UF[uf.toUpperCase()] : "";
  const tentativas = [cidade];
  if (estado && !sa(cidade).endsWith(sa(estado))) tentativas.push(`${cidade} de ${estado}`, `${cidade} do ${estado}`);
  for (const nome of tentativas) {
    const lista = await buscar(estado ? { city: nome, state: estado, country: "Brasil" } : { q: `${nome}, Brasil` });
    const ok = lista.find((p) => {
      const a = p.address || {};
      const noEstado = !estado || sa(a.state) === sa(estado);
      // só município (bairro/povoado "Bela Vista" de outra cidade não conta)
      const ehCidade = ["city", "town", "village", "municipality"].includes(String(p.addresstype || ""));
      const nomeBate = [a.city, a.town, a.village, a.municipality, p.name].some((x) => sa(x) === sa(nome));
      return noEstado && nomeBate && ehCidade;
    });
    if (ok) return [Number(ok.lon), Number(ok.lat)];
  }
  return null;
}

async function origemPonto(origem: string): Promise<Ponto | null> {
  // "Goiânia, GO" → cidade + UF
  const [c, u] = origem.split(",").map((x) => x.trim());
  if (c && u && NOME_UF[u.toUpperCase()]) return municipio(c, u);
  const lista = await buscar({ q: origem });
  return lista[0] ? [Number(lista[0].lon), Number(lista[0].lat)] : null;
}

export async function distanciaKm(origem: string, cidade: string, uf?: string): Promise<number | null> {
  const chave = `${origem}|${cidade}|${uf || ""}`.toLowerCase();
  if (cache.has(chave)) return cache.get(chave)!;
  try {
    const [a, b] = await Promise.all([origemPonto(origem), municipio(cidade, uf)]);
    if (!a || !b) { cache.set(chave, null); return null; }
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a[0]},${a[1]};${b[0]},${b[1]}?overview=false`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const j = await r.json().catch(() => null);
    const m = Number(j?.routes?.[0]?.distance);
    const km = Number.isFinite(m) && m > 0 ? Math.round(m / 1000) : null;
    cache.set(chave, km);
    return km;
  } catch { return null; }
}
