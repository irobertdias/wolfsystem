// Distância rodoviária (km) da base da empresa até a cidade da obra, só no servidor.
// Geocodifica com o Nominatim (OpenStreetMap) e mede a rota de carro com o OSRM.
// Resultado guardado em memória; se a consulta falhar, devolve null (sem cobrar).

const cache = new Map<string, number | null>();
const UA = { "User-Agent": "WolfSystem/1.0 (calculo de deslocamento)", "Accept-Language": "pt-BR" };

async function coordenadas(lugar: string): Promise<[number, number] | null> {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(lugar)}`, { headers: UA, signal: AbortSignal.timeout(8000), cache: "no-store" });
  const j = await r.json().catch(() => []);
  const p = Array.isArray(j) ? j[0] : null;
  return p ? [Number(p.lon), Number(p.lat)] : null;
}

export async function distanciaKm(origem: string, cidade: string, uf?: string): Promise<number | null> {
  const destino = [cidade, uf, "Brasil"].filter(Boolean).join(", ");
  const chave = `${origem}|${destino}`.toLowerCase();
  if (cache.has(chave)) return cache.get(chave)!;
  try {
    const [a, b] = await Promise.all([coordenadas(origem), coordenadas(destino)]);
    if (!a || !b) { cache.set(chave, null); return null; }
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a[0]},${a[1]};${b[0]},${b[1]}?overview=false`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const j = await r.json().catch(() => null);
    const m = Number(j?.routes?.[0]?.distance);
    const km = Number.isFinite(m) && m > 0 ? Math.round(m / 1000) : null;
    cache.set(chave, km);
    return km;
  } catch { return null; }
}
