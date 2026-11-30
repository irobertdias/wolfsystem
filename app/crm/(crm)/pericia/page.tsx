'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useWorkspace } from '../../../hooks/useWorkspace';
import { usePermissao } from '../../../hooks/usePermissao';
import { supabase } from '../../../lib/supabase';
import { temPericia, type FichaPericia } from '../../../lib/pericia/model';
import styles from './pericia.module.css';

export default function PericiaPage() {
  const { wsId, loading: workspaceLoading } = useWorkspace();
  const { isSuperAdmin } = usePermissao();
  const [workspaceAdmin, setWorkspaceAdmin] = useState('aproveconsultoria');
  const workspace = isSuperAdmin ? workspaceAdmin : wsId;
  const [fichas, setFichas] = useState<FichaPericia[]>([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todos');
  const [baixando, setBaixando] = useState<string | null>(null);
  const [pagina, setPagina] = useState(1);
  const [atualizado, setAtualizado] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const [editando, setEditando] = useState<FichaPericia | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erroFicha, setErroFicha] = useState('');

  useEffect(() => {
    if (editando && !dialog.current?.open) dialog.current?.showModal();
  }, [editando]);

  const headers = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sua sessão expirou. Entre novamente.');
    return { Authorization: `Bearer ${session.access_token}` };
  };
  const carregar = useCallback(async (signal?: AbortSignal) => {
    if (!temPericia(workspace)) { setLoading(false); return; }
    try {
      const response = await fetch(`/api/pericia?workspace=${encodeURIComponent(workspace)}`, { headers: await headers(), signal, cache: 'no-store' });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Não foi possível carregar as fichas.');
      if (signal?.aborted) return;
      setFichas(json.fichas); setErro(''); setAtualizado(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
    } catch (e) {
      if (!signal?.aborted) { setErro(e instanceof Error ? e.message : 'Falha ao consultar as fichas.'); setFichas([]); }
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [workspace]);

  useEffect(() => {
    if (workspaceLoading && !isSuperAdmin) return;
    const controller = new AbortController();
    setFichas([]); setLoading(true); setPagina(1); setAtualizado('');
    void carregar(controller.signal);
    const refresh = () => { if (!document.hidden) void carregar(controller.signal); };
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [carregar, workspaceLoading, isSuperAdmin]);

  async function baixar(ficha: FichaPericia) {
    setBaixando(ficha.id); setErro('');
    try {
      const response = await fetch(`/api/pericia/${ficha.id}/arquivo?workspace=${encodeURIComponent(workspace)}`, { headers: await headers(), cache: 'no-store' });
      if (!response.ok) { const json = await response.json(); throw new Error(json.error || 'Não foi possível baixar a ficha.'); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url;
      a.download = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || `pre-venda-${ficha.clienteId}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível baixar a ficha.'); }
    finally { setBaixando(null); }
  }

  async function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editando || salvando) return;
    const preenchidos = Object.fromEntries([...new FormData(event.currentTarget)].filter(([, valor]) => String(valor).trim()));
    if (!Object.keys(preenchidos).length) { setErroFicha('Preencha pelo menos um campo.'); return; }
    setErroFicha('');
    setSalvando(true);
    try {
      const response = await fetch(`/api/pericia/${editando.id}?workspace=${encodeURIComponent(workspace)}`, {
        method: 'PATCH', headers: { ...await headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(preenchidos),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Não foi possível salvar a ficha.');
      setFichas(items => items.map(f => f.id === editando.id ? json.ficha : f));
      dialog.current?.close();
    } catch (e) {
      setErroFicha(e instanceof Error ? e.message : 'Não foi possível salvar a ficha.');
    } finally { setSalvando(false); }
  }

  const filtradas = useMemo(() => fichas.filter(f => {
    const texto = `${f.cliente} ${f.numero} ${f.vendedor}`.toLocaleLowerCase('pt-BR');
    return texto.includes(busca.trim().toLocaleLowerCase('pt-BR')) && (filtro === 'todos' || (filtro === 'assinados' ? f.contrato === 'Assinado' : f.contrato !== 'Assinado'));
  }), [fichas, busca, filtro]);
  const paginas = Math.max(1, Math.ceil(filtradas.length / 20));
  const paginaAtual = Math.min(pagina, paginas);
  const visiveis = filtradas.slice((paginaAtual - 1) * 20, paginaAtual * 20);

  if (!workspaceLoading && !isSuperAdmin && !temPericia(workspace)) return <div className={styles.empty}>PRÉ-VENDA não está disponível neste workspace.</div>;

  return <section className={styles.page}>
    <header className={styles.header}>
      <div><h1>PRÉ-VENDA</h1><p>Fichas cadastrais dos clientes com proposta aceita no CRM.</p></div>
      <div className={styles.actions}>
        {isSuperAdmin && <select aria-label="Workspace" value={workspaceAdmin} onChange={e => setWorkspaceAdmin(e.target.value)}><option value="aproveconsultoria">Aprove Consultoria</option><option value="clickconsultoria">Click Consultoria</option></select>}
        <button className={styles.secondary} disabled={loading} onClick={() => { setLoading(true); void carregar(); }}>{loading ? 'Atualizando…' : 'Atualizar'}</button>
      </div>
    </header>
    <div className={styles.notice}>As fichas aparecem automaticamente após o aceite e o vínculo com o CRM. O Excel é preenchido com o cadastro atualizado, mesmo quando o contrato ainda está aguardando assinatura.</div>
    <div className={styles.metrics}><div><span>Clientes disponíveis</span><strong>{fichas.length}</strong></div><div><span>Contratos assinados</span><strong>{fichas.filter(f => f.contrato === 'Assinado').length}</strong></div><div><span>Com dados a complementar</span><strong>{fichas.filter(f => f.camposPendentes.length > 0).length}</strong></div></div>
    <div className={styles.toolbar}><input aria-label="Buscar cliente, proposta ou vendedor" placeholder="Buscar cliente, proposta ou vendedor" value={busca} onChange={e => { setBusca(e.target.value); setPagina(1); }} /><select aria-label="Situação do contrato" value={filtro} onChange={e => { setFiltro(e.target.value); setPagina(1); }}><option value="todos">Todos os contratos</option><option value="assinados">Assinados</option><option value="pendentes">Ainda não assinados</option></select>{atualizado && <span>Atualizado às {atualizado}</span>}</div>
    {erro && <div className={styles.error} role="alert">{erro}</div>}
    {loading && !fichas.length ? <div className={styles.empty} role="status">Carregando fichas…</div> : !visiveis.length ? <div className={styles.empty}><h2>{busca || filtro !== 'todos' ? 'Nenhuma ficha corresponde à busca' : 'Nenhuma ficha disponível'}</h2><p>{busca || filtro !== 'todos' ? 'Ajuste os filtros para ver os outros clientes.' : 'As propostas aceitas e vinculadas ao seu cadastro de vendedor aparecerão aqui.'}</p></div> : <div className={styles.tableWrap}><table><thead><tr><th>Cliente / proposta</th><th>Vendedor</th><th>Aceite</th><th>Contrato</th><th>Ficha cadastral</th><th><span className={styles.srOnly}>Download</span></th></tr></thead><tbody>{visiveis.map(f => <tr key={f.id}>
      <td><strong>{f.cliente}</strong><small>{f.numero}</small></td><td>{f.vendedor}</td><td>{f.aceitaEm ? new Date(f.aceitaEm).toLocaleDateString('pt-BR') : '—'}</td>
      <td><span className={f.contrato === 'Assinado' ? styles.signed : styles.pending}>{f.contrato}</span></td>
      <td>{f.camposPendentes.length ? <><button className={styles.secondary} onClick={() => { setErroFicha(''); setEditando(f); }}>Preencher faltantes</button><small>{f.camposPendentes.length} campos em branco</small></> : <span className={styles.signed}>Dados preenchidos</span>}</td>
      <td><button className={styles.download} onClick={() => void baixar(f)} disabled={baixando !== null} aria-label={`Baixar Excel de ${f.cliente}`}>{baixando === f.id ? 'Gerando…' : 'Baixar Excel'}</button></td>
    </tr>)}</tbody></table></div>}
    {!!filtradas.length && <footer className={styles.footer}><span>{filtradas.length} clientes · página {paginaAtual} de {paginas}</span><div><button className={styles.secondary} disabled={paginaAtual <= 1} onClick={() => setPagina(paginaAtual - 1)}>Anterior</button><button className={styles.secondary} disabled={paginaAtual >= paginas} onClick={() => setPagina(paginaAtual + 1)}>Próxima</button></div></footer>}
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="campos-ficha"
      onClose={() => setEditando(null)} onCancel={e => { if (salvando) e.preventDefault(); }}>
      {editando && <form onSubmit={salvar} key={editando.id}>
        <header><h2 id="campos-ficha">Preencher dados faltantes</h2><p>{editando.cliente}</p></header>
        <p>Preencha os campos que se aplicam. Os demais podem ficar em branco.</p>
        <div className={styles.fields}>
          {editando.camposPendentes.map(c => <label key={c.id}>
            <span>{c.label}</span>
            <input name={c.id} type={c.tipo === 'number' ? 'text' : c.tipo}
              inputMode={c.tipo === 'number' ? 'decimal' : undefined} maxLength={c.id === 'B26' ? 1000 : 200} disabled={salvando} />
          </label>)}
        </div>
        {erroFicha && <div className={styles.error} role="alert">{erroFicha}</div>}
        <footer><button type="button" className={styles.secondary} disabled={salvando} onClick={() => dialog.current?.close()}>Cancelar</button>
          <button className={styles.download} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar na ficha'}</button></footer>
      </form>}
    </dialog>
  </section>;
}
