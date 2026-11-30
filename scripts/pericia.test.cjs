const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const XLSX = require('xlsx');
const ROOT = path.resolve(__dirname, '..');

function load(relative, stubs = {}) {
  const filename = path.join(ROOT, relative);
  const mod = new Module(filename, module);
  mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = id => {
    if (Object.hasOwn(stubs, id)) return stubs[id];
    if (id.startsWith('.')) {
      const full = path.resolve(path.dirname(filename), id) + '.ts';
      if (fs.existsSync(full)) return load(path.relative(ROOT, full), stubs);
    }
    return original(id);
  };
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
  return mod.exports;
}
const model = load('app/lib/pericia/model.ts');
const excel = load('app/lib/pericia/excel.ts');
const usuarios = [{ nome: 'Ana Silva', email: 'ana@example.test' }, { nome: 'Bruno Lima', email: 'bruno@example.test' }];
const rev = { id: '11111111-1111-4111-8111-111111111111', workspace_id: 'aproveconsultoria', status: 'aceita', numero: 'REV-TESTE', tipo: 'veiculo', cliente_nome: 'CLIENTE TESTE', consultor_nome: 'Ana Silva', consultor_email: 'ana@example.test', respondida_em: '2026-11-30T14:00:00Z', dados: { crm_proposta_id: 1, banco: 'Banco de teste', valor_financiado: 50000, prazo: 48, pagas: 6, atrasadas: 0, parcela_atual: 1500, modelo: 'Modelo de teste', ano: '2020' }, resultado: { parcela_corrigida: 1000 } };
const crm = { id: 1, workspace_id: 'aproveconsultoria', vendedor: 'Ana Silva', nome: 'CLIENTE TESTE', cpf: '00100200304', rg: '00123456', email: 'cliente@example.test', data_nascimento: '1990-02-01', endereco: 'Rua de teste', telefone1: '11999990000', dados_customizados: {} };

test('seller isolation includes direct-download ownership, transfers, duplicate names and workspaces', () => {
  assert.equal(model.podeLerFicha('ana@example.test', false, crm, rev, usuarios), true);
  assert.equal(model.podeLerFicha('bruno@example.test', false, crm, rev, usuarios), false);
  assert.equal(model.podeLerFicha('ana@example.test', false, { ...crm, vendedor: 'Bruno Lima' }, rev, usuarios), false);
  assert.equal(model.podeLerFicha('bruno@example.test', false, { ...crm, vendedor: 'Bruno Lima' }, rev, usuarios), true);
  assert.equal(model.podeLerFicha('ana@example.test', false, crm, rev, [...usuarios, { nome: 'Ana Silva', email: 'outra@example.test' }]), false);
  assert.equal(model.podeLerFicha('ana@example.test', false, { ...crm, vendedor: 'Nome desconhecido' }, rev, usuarios), false);
  assert.equal(model.podeLerFicha('ana@example.test', true, { ...crm, workspace_id: 'clickconsultoria' }, rev, usuarios), false);
  assert.equal(model.podeLerFicha('ana@example.test', true, crm, { ...rev, status: 'recusada' }, usuarios), false);
});
test('missing data stays blank; zeros and identifiers keep their meanings', () => {
  const { cells, pendentes } = model.montarCelulas(crm, rev, 'Ana Silva');
  assert.equal(cells.B34, 0); assert.equal(cells.B6, '00100200304'); assert.equal(cells.F6, '00123456');
  assert.equal(cells.B12, ''); assert.equal(cells.B46, null); assert.ok(pendentes.some(c => c.id === 'B46'));
  assert.equal(model.numero('1.234,56'), 1234.56); assert.equal(model.numero('1.234'), 1.234);
  assert.equal(model.dataExcel('2026-02-30'), null); assert.equal(model.dataExcel(''), null);
  assert.equal(model.situacaoContrato(undefined), 'Sem contrato no sistema');
  assert.equal(model.situacaoContrato({ status: 'concluida' }), 'Assinado');
  assert.equal(model.situacaoContrato({ status: 'revogada' }), 'Revogado');
});
test('xlsx preserves layout and validation, never retains sample client, escapes formula injection', () => {
  const template = fs.readFileSync(path.join(ROOT, 'app/lib/pericia/ficha-modelo.xlsx'));
  const { cells } = model.montarCelulas({ ...crm, nome: '=HYPERLINK("https://invalid.test","x") & <CLIENTE>' }, rev, 'Ana Silva');
  const output = excel.preencherModelo(template, cells);
  const wb = XLSX.read(output, { type: 'buffer', cellStyles: true });
  const sheet = wb.Sheets.Plan1;
  assert.deepEqual(wb.SheetNames, ['Plan1', 'Plan2', 'Plan3']);
  assert.equal(sheet.B5.t, 's'); assert.equal(sheet.B5.f, undefined); assert.equal(sheet.B5.v, cells.B5);
  assert.equal(sheet.B34.v, 0); assert.equal(sheet.B6.v, '00100200304'); assert.equal(sheet.B30.t, 'n');
  assert.equal(sheet.B12?.v ?? '', ''); assert.equal(sheet.C20.v, 'COMPLEMENTO'); assert.equal(sheet.C25.v, 'QUITAÇÃO');
  assert.equal(sheet.E37.v, 'DOCUMENTAÇÃO'); assert.equal(sheet.E38.v, 'DADOS FICHA');
  const before = XLSX.CFB.read(template, { type: 'buffer' }); const after = XLSX.CFB.read(output, { type: 'buffer' });
  const xml = String(Buffer.from(XLSX.CFB.find(after, '/xl/worksheets/sheet1.xml').content));
  const xmlBefore = String(Buffer.from(XLSX.CFB.find(before, '/xl/worksheets/sheet1.xml').content));
  const merges = /<(?:x:)?mergeCells[\s\S]*?<\/(?:x:)?mergeCells>/;
  const validations = /<(?:x:)?dataValidations[\s\S]*?<\/(?:x:)?dataValidations>/;
  assert.ok(xmlBefore.match(merges)); assert.ok(xmlBefore.match(validations));
  assert.equal(xml.match(merges)?.[0], xmlBefore.match(merges)?.[0]);
  assert.equal(xml.match(validations)?.[0], xmlBefore.match(validations)?.[0]);
  assert.equal(new Set(after.FullPaths).size, after.FullPaths.length);
  for (const entry of after.FileIndex) if (entry.content) assert.doesNotMatch(Buffer.from(entry.content).toString(), /Elisandro|993\.392\.850|LAURA|QJX3E08|Elisandromerencia/i);
  fs.mkdirSync(path.join(ROOT, 'tmp/pericia-qa'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'tmp/pericia-qa/ficha-teste.xlsx'), excel.preencherModelo(template, model.montarCelulas(crm, rev, 'Ana Silva').cells));
});

function fakeDb(tables) {
  return { from(table) {
    let rows = [...(tables[table] || [])]; let single = false; let patch;
    const q = {
      select() { return q; },
      update(value) { patch = value; return q; },
      is(k, v) { rows = rows.filter(r => (r[k] ?? null) === v); return q; },
      eq(k, v) { rows = rows.filter(r => k === 'dados_customizados' ? JSON.stringify(r[k]) === v : r[k] === v); return q; },
      in(k, v) { rows = rows.filter(r => v.includes(r[k])); return q; },
      order(k, options) { rows.sort((a, b) => String(a[k]).localeCompare(String(b[k])) * (options?.ascending === false ? -1 : 1)); return q; },
      range(a, b) { rows = rows.slice(a, b + 1); return q; }, limit(n) { rows = rows.slice(0, n); return q; },
      maybeSingle() { single = true; return q; }, single() { single = true; return q; },
      then(resolve, reject) {
        if (patch) rows.forEach(row => Object.assign(row, patch));
        return Promise.resolve({ data: single ? rows[0] || null : rows, error: null }).then(resolve, reject);
      },
    }; return q;
  } };
}
const acesso = { workspaceId: 'aproveconsultoria', email: 'ana@example.test', isDono: false, isSuperAdmin: false, isAdministrador: true, permissoes: { vendas_equipe: true } };
const db = fakeDb({ usuarios_workspace: usuarios.map(u => ({ ...u, workspace_id: 'aproveconsultoria' })), workspaces: [{ username: 'aproveconsultoria', owner_email: 'owner@example.test' }], proposta: [crm, { ...crm, id: 2, vendedor: 'Bruno Lima' }], revisional_propostas: [rev, { ...rev, id: '22222222-2222-4222-8222-222222222222', dados: { ...rev.dados, crm_proposta_id: 2 } }], assinatura_wolf_sessoes: [] });
const service = load('app/api/pericia/_service.ts', { '../_auth': { supabaseServer: db, autenticarWorkspace: async () => acesso, exigirPermissao() {} } });
test('server list and download deny another seller even for administrator/group-wide sales permission', async () => {
  const rows = await service.listarFichas(acesso); assert.equal(rows.length, 1); assert.equal(rows[0].clienteId, 1);
  assert.equal((await service.buscarFicha(acesso, rev.id)).cliente.id, 1);
  await assert.rejects(() => service.buscarFicha(acesso, '22222222-2222-4222-8222-222222222222'), e => e.statusCode === 404);
  await assert.rejects(() => service.buscarFicha({ ...acesso, workspaceId: 'clickconsultoria' }, rev.id), e => e.statusCode === 404);
  assert.equal((await service.listarFichas({ ...acesso, isDono: true })).length, 2);
});
module.exports = { load };

test('manual completion accepts only missing fields of the assigned seller and feeds the Excel', async () => {
  await assert.rejects(() => service.complementarFicha({ ...acesso, email: 'bruno@example.test' }, rev.id, { F7: 'Engenheira' }), e => e.statusCode === 404);
  await assert.rejects(() => service.complementarFicha(acesso, rev.id, { B6: '123' }), e => e.statusCode === 409);
  await assert.rejects(() => service.complementarFicha(acesso, rev.id, { B46: 'texto' }), e => e.statusCode === 400);
  const ficha = await service.complementarFicha(acesso, rev.id, { F7: 'Engenheira', B46: '1200,50' });
  assert.ok(!ficha.camposPendentes.some(c => ['F7', 'B46'].includes(c.id)));
  const ctx = await service.buscarFicha(acesso, rev.id);
  const { cells } = model.montarCelulas(ctx.cliente, ctx.revisional, ctx.vendedor);
  const sheet = XLSX.read(await excel.gerarExcel(cells)).Sheets.Plan1;
  assert.equal(sheet.F7.v, 'Engenheira');
  assert.equal(sheet.B46.v, 1200.5);
});

test('contract status is shown without blocking pending or missing signatures', () => {
  assert.equal(model.situacaoContrato(), 'Sem contrato no sistema');
  assert.equal(model.situacaoContrato(undefined, true), 'Gerado · assinatura não registrada');
  assert.equal(model.situacaoContrato({ status: 'pendente' }), 'Aguardando assinatura');
  assert.equal(model.situacaoContrato({ status: 'concluida' }), 'Assinado');
  assert.equal(model.montarCelulas(crm, { ...rev, respondida_em: '2026-12-01T01:00:00Z' }, 'Ana').cells.G2, model.dataExcel('2026-11-30'));
});

test('both HTTP endpoints reject unauthenticated access before fetching a client', async () => {
  const stubs = {
    '../_auth': { respostaErroAcesso: e => ({ status: e.statusCode, message: e.message }) },
    '../../../_auth': { respostaErroAcesso: e => ({ status: e.statusCode, message: e.message }) },
    './_service': { acessoPericia: async () => { throw Object.assign(new Error('Não autenticado'), { statusCode: 401 }); }, SEM_CACHE: service.SEM_CACHE },
    '../../_service': { acessoPericia: async () => { throw Object.assign(new Error('Não autenticado'), { statusCode: 401 }); }, SEM_CACHE: service.SEM_CACHE },
  };
  for (const route of ['app/api/pericia/route.ts', 'app/api/pericia/[id]/arquivo/route.ts']) {
    const response = await load(route, stubs).GET({}, { params: Promise.resolve({ id: rev.id }) });
    assert.equal(response.status, 401);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
  }
});

test('reads fields from a signed model PDF and keeps existing CRM values', async () => {
  const { jsPDF } = require('jspdf');
  const { extractText } = await import('unpdf');
  const { lerCamposContrato, celulasContrato } = load('app/lib/pericia/contrato.ts');
  const modelo = [
    '{cliente_nome}, {cliente_estado_civil}, inscrito(a) no CPF sob o nº {cliente_cpf}, residente e domiciliado(a) à {cliente_endereco} – CEP: {cliente_cep}, doravante denominado(a) CONTRATANTE;',
    'CLÁUSULA 2ª: O CONTRATANTE pagará a importância de {honorarios_valor} ({honorarios_valor_extenso}) à CONTRATADA, que serão pagos nas seguintes condições:',
    '- {forma_pagamento}.',
    'PARÁGRAFO ÚNICO: Texto.',
  ].join('\n');
  const conteudo = modelo
    .replace('{cliente_nome}', 'CLIENTE TESTE').replace('{cliente_estado_civil}', 'casada')
    .replace('{cliente_cpf}', '001.002.003-04').replace('{cliente_endereco}', 'Rua das Flores, 12 - Goiânia/GO')
    .replace('{cliente_cep}', '74000-000').replace('{honorarios_valor}', 'R$ 1.500,00')
    .replace('{honorarios_valor_extenso}', 'mil e quinhentos reais').replace('{forma_pagamento}', 'Pix à vista');
  const pdf = new jsPDF();
  pdf.text(pdf.splitTextToSize(conteudo, 175), 15, 25);
  const { text } = await extractText(new Uint8Array(pdf.output('arraybuffer')), { mergePages: true });
  const lidos = lerCamposContrato(text, [modelo], 'CLIENTE TESTE');
  const contrato = { nome_signatario: 'Cliente Teste', email_signatario: 'assinatura@example.test', numero: '5562999991111', status: 'concluida' };
  const fallback = celulasContrato(crm, rev, contrato, lidos);
  const { cells, pendentes } = model.montarCelulas(crm, rev, 'Ana Silva', fallback);
  assert.equal(cells.B7, 'cliente@example.test');
  assert.equal(cells.B9, 'casada');
  assert.equal(cells.B12, 'Cliente Teste');
  assert.equal(cells.B13, '00100200304');
  assert.equal(cells.B20, '12');
  assert.equal(cells.F21, '74000-000');
  assert.equal(cells.B46, 1500);
  assert.equal(cells.A43, 'Pix');
  assert.equal(cells.E43, 1);
  assert.ok(!pendentes.some(c => ['B9', 'B12', 'B13', 'B20', 'F21', 'B46'].includes(c.id)));
  const outro = celulasContrato(crm, rev, { ...contrato, nome_signatario: 'Outro contratante' }, lidos);
  assert.equal(outro.B7, undefined);
  assert.equal(outro.B12, 'Outro contratante');
});
