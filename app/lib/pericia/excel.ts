import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CFB } from 'xlsx';
import type { ValorCelula } from './model';

const escapar = (v: string) => v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const coluna = (ref: string) => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

/** Patch only data cells in the trusted, sanitized template. Keep merges, styles and validations intact. */
export function preencherModelo(template: Buffer, values: Record<string, ValorCelula>): Buffer {
  const zip = CFB.read(template, { type: 'buffer' });
  const entry = CFB.find(zip, '/xl/worksheets/sheet1.xml');
  if (!entry) throw new Error('Modelo de pré-venda indisponível');
  let xml = Buffer.from(entry.content).toString('utf8');
  // The template exporter uses a namespace prefix; retain its namespace on new cells.
  const prefix = xml.match(/<([\w]+:)?worksheet\b/)?.[1] || '';
  for (const [ref, value] of Object.entries(values)) {
    if (!/^[A-G]\d{1,2}$/.test(ref)) throw new Error('Célula inválida');
    const cellRegex = new RegExp(`<${prefix}c\\b[^>]*\\br="${ref}"[^>]*?(?:\\/>|>[\\s\\S]*?<\\/${prefix}c>)`);
    const old = xml.match(cellRegex)?.[0];
    const style = old?.match(/\bs="(\d+)"/)?.[1];
    const attrs = `r="${ref}"${style ? ` s="${style}"` : ''}`;
    const cell = value === null || value === '' ? `<${prefix}c ${attrs}/>`
      : typeof value === 'number' && Number.isFinite(value) ? `<${prefix}c ${attrs} t="n"><${prefix}v>${value}</${prefix}v></${prefix}c>`
      : `<${prefix}c ${attrs} t="inlineStr"><${prefix}is><${prefix}t xml:space="preserve">${escapar(String(value))}</${prefix}t></${prefix}is></${prefix}c>`;
    if (old) { xml = xml.replace(cellRegex, () => cell); continue; }
    const rowNumber = ref.match(/\d+/)![0];
    const rowRegex = new RegExp(`(<${prefix}row\\b[^>]*\\br="${rowNumber}"[^>]*>)([\\s\\S]*?)(<\\/${prefix}row>)`);
    let inserted = false;
    xml = xml.replace(rowRegex, (_whole: string, open: string, content: string, close: string) => {
      const next = [...content.matchAll(new RegExp(`<${prefix}c\\b[^>]*\\br="([A-Z]+\\d+)"`, 'g'))].find(m => coluna(m[1]) > coluna(ref));
      inserted = true;
      return open + (next ? content.slice(0, next.index) + cell + content.slice(next.index) : content + cell) + close;
    });
    if (!inserted) throw new Error(`Linha ausente no modelo: ${rowNumber}`);
  }
  CFB.utils.cfb_add(zip, '/xl/worksheets/sheet1.xml', Buffer.from(xml));
  return Buffer.from(CFB.write(zip, { type: 'buffer', fileType: 'zip', compression: true }));
}

export async function gerarExcel(values: Record<string, ValorCelula>) {
  const template = await readFile(path.join(process.cwd(), 'app/lib/pericia/ficha-modelo.xlsx'));
  return preencherModelo(template, values);
}
