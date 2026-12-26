// Montagem do template no formato da Meta. A Meta recusa ("Invalid parameter")
// todo template com variável que não traga um exemplo de cada uma.
export type BotaoTemplate = { type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER"; text: string; url?: string; phone_number?: string };
export type FormTemplate = {
  headerTipo: "none" | "text" | "image" | "video" | "document";
  headerTexto: string; headerExemplo: string; headerHandle: string;
  body: string; bodyExemplos: Record<number, string>;
  footer: string; botoes: BotaoTemplate[];
};

/** Números das variáveis usadas no texto, sem repetir e em ordem. */
export function variaveisDoTexto(texto: string): number[] {
  const numeros = [...String(texto || "").matchAll(/\{\{([1-9]\d?)\}\}/g)].map((m) => Number(m[1]));
  return [...new Set(numeros)].sort((a, b) => a - b);
}

/** O que falta preencher para a Meta aceitar o envio. */
export function pendenciasDoTemplate(form: FormTemplate): string[] {
  const faltas: string[] = [];
  if (form.headerTipo === "text" && form.headerTexto) {
    const vars = variaveisDoTexto(form.headerTexto);
    if (vars.length > 1 || (vars.length === 1 && vars[0] !== 1)) faltas.push("O cabeçalho aceita só uma variável, e ela deve ser {{1}}.");
    else if (vars.length === 1 && !form.headerExemplo.trim()) faltas.push("Preencha o exemplo da variável {{1}} do cabeçalho.");
  }
  if (["image", "video", "document"].includes(form.headerTipo) && !form.headerHandle) faltas.push("Envie o arquivo de exemplo do cabeçalho, ou escolha “Sem cabeçalho”.");
  const semExemplo = variaveisDoTexto(form.body).filter((n) => !String(form.bodyExemplos[n] || "").trim());
  if (semExemplo.length) faltas.push(`Preencha o exemplo de ${semExemplo.map((n) => `{{${n}}}`).join(", ")} da mensagem.`);
  if (/\{\{/.test(form.footer)) faltas.push("O rodapé não aceita variável.");
  form.botoes.forEach((b, i) => {
    if (!b.text.trim()) faltas.push(`Preencha o texto do botão ${i + 1}.`);
    if (b.type === "URL" && !/^https?:\/\/[^\s{}]+$/i.test(b.url || "")) faltas.push(`O link do botão ${i + 1} deve começar com https:// e não ter variável.`);
    if (b.type === "PHONE_NUMBER" && !/^\+?\d{10,15}$/.test(b.phone_number || "")) faltas.push(`O telefone do botão ${i + 1} deve ter só números, com o 55 e o DDD.`);
  });
  return faltas;
}

export function montarComponentesTemplate(form: FormTemplate) {
  const comps: Record<string, unknown>[] = [];
  if (form.headerTipo === "text" && form.headerTexto) {
    comps.push({
      type: "HEADER", format: "TEXT", text: form.headerTexto,
      ...(variaveisDoTexto(form.headerTexto).length ? { example: { header_text: [form.headerExemplo.trim()] } } : {}),
    });
  } else if (["image", "video", "document"].includes(form.headerTipo) && form.headerHandle) {
    comps.push({ type: "HEADER", format: form.headerTipo.toUpperCase(), example: { header_handle: [form.headerHandle] } });
  }
  if (form.body) {
    const vars = variaveisDoTexto(form.body);
    comps.push({
      type: "BODY", text: form.body,
      ...(vars.length ? { example: { body_text: [vars.map((n) => String(form.bodyExemplos[n] || "").trim())] } } : {}),
    });
  }
  if (form.footer) comps.push({ type: "FOOTER", text: form.footer });
  if (form.botoes.length) {
    comps.push({
      type: "BUTTONS",
      buttons: form.botoes.map((b) => {
        if (b.type === "URL") return { type: "URL", text: b.text, url: b.url };
        if (b.type === "PHONE_NUMBER") return { type: "PHONE_NUMBER", text: b.text, phone_number: b.phone_number };
        return { type: "QUICK_REPLY", text: b.text };
      }),
    });
  }
  return comps;
}
