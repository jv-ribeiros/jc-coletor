"use client";
// Painel da gestão da conferência (design/pages/conferencia-gestao_v1.html, aprovado em 07/12/2026):
// período + seis números da situação geral; abas Em aberto (agora), Faltas, Conferentes e Histórico (do período). Toda tabela paginada.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Topo } from "@/components/topo";
import { Abas, Badge, Button, Card, Carregando, Gaveta, cx, inputCls, useConfirm, usePaginacao, useToast } from "@/components/ui";
import { Observacao } from "@/components/observacao";
import { CorteFeito, DialogoCorte, DialogoEstorno } from "@/components/corte-estorno";
import { FaixaPedidos, PedidoNoDetalhe, usePedidosEstorno } from "@/components/pedidos-estorno";
import { api, fdata, fq, frs, type Row } from "@/lib/client";

type Aba = "abertas" | "faltas" | "conferentes" | "historico";
const pad = (n: number) => String(n).padStart(2, "0");
const diaDe = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const menos = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return diaDe(d); };
const fmin = (m?: number | null) => (m == null ? "—" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)}`);
const hora = (s?: string | null) => (s ? s.slice(11, 16) : "—");
const SIT: Record<string, [string, string]> = { CONTANDO: ["CONTAGEM", "Contando"], RECONTANDO: ["RECONTAGEM", "Reconferência"], CONFERIDA: ["LANCADA", "Conferida"], ENCERRADA: ["ENCERRADO", "Encerrada"], CANCELADA: ["CANCELADO", "Cancelada"], ESTORNADA: ["CANCELADO", "Estornada"] };
const nomePed = (x: Row) => x.pedido ?? `Romaneio ${x.romaneio}`;
const th = "whitespace-nowrap px-4 py-2.5 font-medium", td = "whitespace-nowrap px-4 py-2.5", tdn = td + " text-right tabular";

export default function Pagina() {
  const [de, setDe] = useState(menos(0)), [ate, setAte] = useState(menos(0)), [aba, setAba] = useState<Aba>("abertas");
  const [r, setR] = useState<Row | null>(null), [hist, setHist] = useState<Row[] | null>(null), [erro, setErro] = useState(""), [sel, setSel] = useState<number | null>(null), toast = useToast();
  const ler = useCallback(() => {
    const q = `de=${de}&ate=${ate}`;
    api<Row>(`conferencia/relatorio?${q}`).then((x) => { setR(x); setErro(""); }).catch((e) => setErro(e.message));
    api<Row[]>(`conferencia/historico?${q}`).then(setHist).catch((e) => toast(e.message, "erro"));
  }, [de, ate, toast]);
  useEffect(() => { ler(); const t = setInterval(ler, 15_000); return () => clearInterval(t); }, [ler]);
  const pe = usePedidosEstorno("conferencia");
  const atalho = (n: number) => { setDe(menos(n)); setAte(menos(0)); };
  const ativo = (n: number) => de === menos(n) && ate === menos(0);
  const n = r?.numeros;
  return (
    <><Topo /><main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
      <FaixaPedidos l={pe.l} abrir={(p) => setSel(p.ref)} />
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold">Conferência de expedição</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <div className="inline-flex overflow-hidden rounded-lg border border-line bg-white">{[[0, "Hoje"], [6, "7 dias"], [29, "30 dias"]].map(([d, t]) => <button key={t} onClick={() => atalho(Number(d))} className={cx("px-3.5 py-2 text-[13px]", ativo(Number(d)) ? "bg-brand-50 font-semibold text-ink" : "text-muted hover:text-ink")}>{t}</button>)}</div>
          <input type="date" className={inputCls + " !h-9 !w-auto"} value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /> a <input type="date" className={inputCls + " !h-9 !w-auto"} value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} />
        </div></div>
      {erro && <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">Não foi possível carregar o relatório: {erro}. <button className="font-medium underline" onClick={ler}>Tentar de novo</button></p>}

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {!n ? Array.from({ length: 6 }, (_, i) => <div key={i} className="h-[92px] animate-pulse rounded-2xl border border-line bg-white" />) : <>
          <Num t="Na fila para conferir" v={n.fila == null ? "—" : n.fila} s={n.fila == null ? "Lieto sem resposta" : n.filaDesde ? `mais antigo liberado ${fdata(n.filaDesde)}` : "liberados para o coletor"} />
          <Num t="Em conferência agora" v={n.emConferencia} s={n.paradas ? `${n.paradas} parada(s) há mais de ${r!.paradaMin} min` : "nenhuma parada"} aviso={n.paradas > 0} ir={() => setAba("abertas")} />
          <Num t="Com falta, esperando você" v={n.esperando} s="encerrar ou cancelar" alerta={n.esperando > 0} ir={() => setAba("faltas")} />
          <Num t="Conferidos no período" v={n.conferidos} s={`${fq(n.itens)} itens`} ir={() => setAba("historico")} />
          <Num t="Sem divergência" v={n.semDivergencia == null ? "—" : `${n.semDivergencia}%`} s={n.conferidos ? `${n.conferidas} de ${n.conferidos} · ${n.encerradas} encerrado(s) com divergência` : "nada encerrado no período"} ir={() => setAba("faltas")} />
          <Num t="Tempo médio por pedido" v={fmin(n.tempoMedio)} s="do início ao fim" ir={() => setAba("conferentes")} />
        </>}
      </div>

      <Abas className="mt-6" ativa={aba} mudar={setAba} abas={[{ k: "abertas", n: "Em aberto", cont: r?.abertas.length }, { k: "faltas", n: "Faltas", cont: n?.esperando, alerta: true }, { k: "conferentes", n: "Conferentes" }, { k: "historico", n: "Histórico" }]} />
      <Card className="rounded-t-none border-t-0">
        {!r ? <div className="p-6"><Carregando /></div>
          : aba === "abertas" ? <Abertas l={r.abertas} fila={n?.fila} abrir={setSel} />
          : aba === "faltas" ? <Faltas l={r.faltas} ranking={r.ranking} cortes={r.cortes || []} abrir={setSel} />
          : aba === "conferentes" ? <Conferentes l={r.conferentes} />
          : <Historico l={hist} abrir={setSel} />}
      </Card>
      <Gaveta aberto={!!sel} onClose={() => setSel(null)}>{sel && <Detalhe key={sel} id={sel} mudou={() => { ler(); pe.ler(); }} pedido={pe.l.find((p) => p.ref === sel)} />}</Gaveta>
    </main></>
  );
}

function Num({ t, v, s, alerta, aviso, ir }: { t: string; v: React.ReactNode; s: string; alerta?: boolean; aviso?: boolean; ir?: () => void }) {
  return (
    <button onClick={ir} disabled={!ir} className={cx("rounded-2xl border bg-white px-4 py-3.5 text-left transition enabled:hover:border-brand-200", alerta ? "border-rose-200 bg-rose-50" : "border-line")}>
      <span className="block text-[12px] text-muted">{t}</span>
      <span className={cx("mt-1 block text-[28px] font-semibold leading-tight tabular", alerta && "text-rose-700")}>{v}</span>
      <span className={cx("block text-[12px]", aviso ? "font-medium text-amber-700" : "text-muted")}>{s}</span>
    </button>
  );
}

function Abertas({ l, fila, abrir }: { l: Row[]; fila?: number | null; abrir: (id: number) => void }) {
  const { itens, controles } = usePaginacao(l, 25);
  if (!l.length) return <p className="p-10 text-center text-sm text-muted">Ninguém está conferindo agora.{fila ? ` Há ${fila} pedido(s) na fila do coletor.` : ""}</p>;
  return (<>
    <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Pedido", "Cliente", "Conferente", "Modo", "Andamento", "Início", "Em conferência", "Última leitura", "Situação"].map((h, i) => <th key={h} className={th + (i >= 5 && i <= 7 ? " text-right" : "")}>{h}</th>)}</tr></thead>
      <tbody>{itens.map((x) => (
        <tr key={x.id} onClick={() => abrir(x.id)} className={cx("cursor-pointer border-b border-line last:border-0 hover:bg-slate-50", x.parada && "bg-amber-50/60")}>
          <td className={td + " font-semibold tabular"}>{nomePed(x)}{x.pedido == null && <span className="font-normal text-muted"> · {x.pedidos} pedidos</span>}</td>
          <td className={td}>{x.cliente || "—"}</td><td className={td}>{x.usuario}</td><td className={td}>{x.modo === "SEPARACAO" ? "Separação" : "Cega"}</td>
          <td className={td + " tabular"}><span className="mr-2 inline-block h-1.5 w-28 overflow-hidden rounded-full bg-slate-100 align-middle"><i className="block h-full bg-brand-600" style={{ width: `${x.total ? Math.round((x.lidos / x.total) * 100) : 0}%` }} /></span>{x.lidos}/{x.total}</td>
          <td className={tdn}>{hora(x.criado_em)}</td><td className={tdn}>{fmin(x.minutos)}</td>
          <td className={tdn + (x.parada ? " font-semibold text-amber-700" : "")}>{x.ultima ? `há ${fmin(x.semLer)}` : "nenhuma"}</td>
          <td className={td}>{x.aguarda ? <Badge v="AUDITAR">Com falta · esperando você</Badge> : x.parada ? <Badge v="RECONTAR">{SIT[x.status][1]} · parada</Badge> : <Badge v={SIT[x.status][0]}>{SIT[x.status][1]}</Badge>}</td>
        </tr>))}</tbody></table></div>
    <div className="px-4">{controles}</div></>);
}

// Faltas e cortes: o corte feito no Lieto ao encerrar (motivo e valor por produto) aparece na própria linha da falta
function Faltas({ l, ranking, cortes, abrir }: { l: Row[]; ranking: Row[]; cortes: Row[]; abrir: (id: number) => void }) {
  const th = "whitespace-nowrap px-3 py-2.5 font-medium", td = "whitespace-nowrap px-3 py-2.5", tdn = td + " text-right tabular"; // mais justo: cabe o corte sem rolar
  const [b, setB] = useState(""), [st, setSt] = useState(""), [quem, setQuem] = useState("");
  const q = b.trim().toUpperCase(), pessoas = useMemo(() => [...new Set(l.map((x) => x.usuario))].sort(), [l]);
  const f = l.filter((x) => (!st || x.situacao === st) && (!quem || x.usuario === quem) && (!q || `${x.codpro} ${x.nompro} ${x.pedido ?? ""} ${x.romaneio ?? ""} ${x.cliente ?? ""}`.toUpperCase().includes(q)));
  const { itens, controles } = usePaginacao(f, 25, q + st + quem), rk = usePaginacao(ranking, 10);
  return (
    <div className="grid gap-0 xl:grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)]">
      <div className="min-w-0 xl:border-r xl:border-line">
        <div className="flex flex-wrap gap-3 border-b border-line p-4"><input className={inputCls + " min-w-[200px] flex-1"} placeholder="Produto, pedido, cliente" value={b} onChange={(e) => setB(e.target.value)} />
          <select className={inputCls + " !w-auto"} value={st} onChange={(e) => setSt(e.target.value)}><option value="">Todas as situações</option><option value="ESPERANDO">Esperando você</option><option value="CORTADO">Cortado no Lieto</option><option value="ENCERRADA">Encerrado sem corte</option></select>
          <select className={inputCls + " !w-auto"} value={quem} onChange={(e) => setQuem(e.target.value)}><option value="">Todos os conferentes</option>{pessoas.map((p) => <option key={p}>{p}</option>)}</select></div>
        {!f.length ? <p className="p-10 text-center text-sm text-muted">{l.length ? "Nenhuma falta com esse filtro." : "Nenhuma falta no período."}</p> : <>
          <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Quando", "Pedido", "Produto", "Pedido", "Conferido", "Falta", "Conferente", "Situação", "Cortado"].map((h, i) => <th key={i} className={th + ((i >= 3 && i <= 5) || i === 8 ? " text-right" : "")}>{h}</th>)}</tr></thead>
            <tbody>{itens.map((x, i) => (
              <tr key={`${x.conf}-${x.codpro}-${i}`} onClick={() => abrir(x.conf)} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50">
                <td className={td + " tabular"}>{fdata(x.quando).slice(0, 5)} {hora(x.quando)}</td><td className={td + " font-semibold tabular"}>{nomePed(x)}</td><td className={td + " max-w-[200px] truncate"} title={`${x.codpro} · ${x.nompro}`}>{x.codpro} · {x.nompro}</td>
                <td className={tdn}>{fq(x.qtd)} <span className="text-muted">{x.unipro}</span></td><td className={tdn}>{fq(x.conferido)}</td>
                <td className={tdn + " font-semibold " + (x.falta > 0 ? "text-rose-700" : "text-sky-800")} title={x.falta < 0 ? "Sobrou: conferido maior que o pedido" : ""}>{fq(x.falta)}</td>
                <td className={td}>{x.usuario}</td><td className={td}>{x.situacao === "ESPERANDO" ? <Badge v="AUDITAR">Esperando você</Badge> : x.situacao === "CORTADO" ? <span title={x.cortadoPor ? `Cortado por ${x.cortadoPor}` : ""}><Badge v="RECONTAR">Cortado</Badge> <span className="text-[12px]">{x.motivo}</span></span> : <Badge v="ENCERRADO">Encerrado sem corte</Badge>}</td>
                <td className={tdn}>{x.valorCorte != null ? frs(x.valorCorte) : "—"}</td>
              </tr>))}</tbody></table></div>
          <div className="px-4">{controles}</div></>}
      </div>
      <div className="min-w-0 border-t border-line xl:border-t-0">
        <div className="border-b border-line px-4 py-3.5"><h2 className="text-[15px] font-semibold">Cortes por motivo</h2><p className="text-[12.5px] text-muted">no período · produtos cortados no Lieto e quanto saiu dos pedidos</p></div>
        {!cortes.length ? <p className="border-b border-line p-6 text-center text-sm text-muted">Nenhum corte no período.</p>
          : <table className="w-full border-b border-line text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line"><th className={th}>Motivo</th><th className={th + " text-right"}>Produtos</th><th className={th + " text-right"}>Valor</th></tr></thead>
            <tbody>{cortes.map((x) => <tr key={x.motivo} className="border-b border-line last:border-0"><td className="px-4 py-2.5">{x.motivo}</td><td className={tdn}>{x.vezes}</td><td className={tdn}>{frs(x.valor)}</td></tr>)}
              <tr className="font-semibold"><td className="px-4 py-2.5">Total</td><td className={tdn}>{cortes.reduce((s, x) => s + x.vezes, 0)}</td><td className={tdn}>{frs(cortes.reduce((s, x) => s + x.valor, 0))}</td></tr></tbody></table>}
        <div className="border-b border-line px-4 py-3.5"><h2 className="text-[15px] font-semibold">Produtos que mais faltam</h2><p className="text-[12.5px] text-muted">no período · vezes que faltou e quanto</p></div>
        {!ranking.length ? <p className="p-8 text-center text-sm text-muted">Nenhum produto faltou no período.</p> : <>
          <table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line"><th className={th}>Produto</th><th className={th + " text-right"}>Vezes</th><th className={th + " text-right"}>Falta</th></tr></thead>
            <tbody>{rk.itens.map((x) => <tr key={x.codpro} className="border-b border-line last:border-0"><td className="px-4 py-2.5">{x.codpro} · {x.nompro}</td><td className={tdn}>{x.vezes}</td><td className={tdn}>{fq(x.falta)} <span className="text-muted">{x.unipro}</span></td></tr>)}</tbody></table>
          <div className="px-4">{rk.controles}</div></>}
      </div>
    </div>
  );
}

function Conferentes({ l }: { l: Row[] }) {
  const { itens, controles } = usePaginacao(l, 25);
  if (!l.length) return <p className="p-10 text-center text-sm text-muted">Nenhuma conferência terminada no período.</p>;
  return (<>
    <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Conferente", "Conferências", "Itens", "Sem divergência", "Com falta", "Canceladas", "Tempo médio", "Itens/hora"].map((h, i) => <th key={h} className={th + (i ? " text-right" : "")}>{h}</th>)}</tr></thead>
      <tbody>{itens.map((x) => <tr key={x.usuario} className="border-b border-line last:border-0"><td className={td + " font-semibold"}>{x.usuario}</td><td className={tdn}>{x.conferencias}</td><td className={tdn}>{fq(x.itens)}</td><td className={tdn}>{x.semDivergencia == null ? "—" : `${x.semDivergencia}%`}</td><td className={tdn}>{x.comFalta}</td><td className={tdn}>{x.canceladas}</td><td className={tdn}>{fmin(x.tempoMedio)}</td><td className={tdn}>{x.itensHora ?? "—"}</td></tr>)}</tbody></table></div>
    <div className="px-4">{controles}</div></>);
}

function Historico({ l, abrir }: { l: Row[] | null; abrir: (id: number) => void }) {
  const [b, setB] = useState(""), [st, setSt] = useState(""), [quem, setQuem] = useState("");
  const lista = useMemo(() => l || [], [l]), pessoas = useMemo(() => [...new Set(lista.map((x) => x.usuario))].sort(), [lista]), q = b.trim().toUpperCase();
  const f = lista.filter((x) => (!st || (st === "FALTA" ? x.aguarda : x.status === st && !x.aguarda)) && (!quem || x.usuario === quem) && (!q || `${x.pedido ?? ""} ${x.romaneio ?? ""} ${x.cliente ?? ""} ${x.usuario}`.toUpperCase().includes(q)));
  const { itens, controles } = usePaginacao(f, 25, q + st + quem);
  if (!l) return <div className="p-6"><Carregando /></div>;
  return (<>
    <div className="flex flex-wrap gap-3 border-b border-line p-4"><input className={inputCls + " min-w-[220px] flex-1"} placeholder="Pedido, romaneio, cliente, conferente" value={b} onChange={(e) => setB(e.target.value)} />
      <select className={inputCls + " !w-auto"} value={st} onChange={(e) => setSt(e.target.value)}><option value="">Todas as situações</option><option value="CONTANDO">Contando</option><option value="RECONTANDO">Reconferência</option><option value="FALTA">Com falta</option><option value="CONFERIDA">Conferida</option><option value="ENCERRADA">Encerrada</option><option value="CANCELADA">Cancelada</option></select>
      <select className={inputCls + " !w-auto"} value={quem} onChange={(e) => setQuem(e.target.value)}><option value="">Todos os conferentes</option>{pessoas.map((p) => <option key={p}>{p}</option>)}</select></div>
    {!f.length ? <p className="p-10 text-center text-sm text-muted">{lista.length ? "Nenhuma conferência com esse filtro." : "Nenhuma conferência no período. Elas são abertas no coletor."}</p> : <>
      <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Pedido", "Romaneio", "Cliente", "Conferente", "Início", "Fim", "Duração", "Itens", "Diverg.", "Situação", "Nº Lieto"].map((h, i) => <th key={h} className={th + ([4, 5, 6, 7, 8, 10].includes(i) ? " text-right" : "")}>{h}</th>)}</tr></thead>
        <tbody>{itens.map((x) => <tr key={x.id} onClick={() => abrir(x.id)} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50">
          <td className={td + " font-semibold tabular"}>{x.pedido ?? `${x.pedidos} pedidos`}</td><td className={td + " tabular"}>{x.romaneio || "—"}</td><td className={td}>{x.cliente || "—"}</td><td className={td}>{x.usuario}</td>
          <td className={tdn}>{fdata(x.criado_em)}</td><td className={tdn}>{fdata(x.fim_em)}</td><td className={tdn}>{fmin(x.minutos)}</td><td className={tdn}>{x.itens}</td><td className={tdn}>{x.status === "CANCELADA" ? "—" : x.divergentes}</td>
          <td className={td}>{x.aguarda ? <Badge v="AUDITAR">Com falta</Badge> : <Badge v={SIT[x.status]?.[0] || ""}>{SIT[x.status]?.[1] || x.status}</Badge>}</td>
          <td className={tdn}>{["CONFERIDA", "ENCERRADA"].includes(x.status) ? (x.pedido ? x.numide : `${x.numide} a ${x.numide + x.pedidos - 1}`) : "—"}</td></tr>)}</tbody></table></div>
      <div className="px-4">{controles}</div></>}
  </>);
}

function Detalhe({ id, mudou, pedido }: { id: number; mudou: () => void; pedido?: Row }) {
  const [dlg, setDlg] = useState<"" | "corte" | "estorno">("");
  const [d, setD] = useState<Row | null>(null), [obs, setObs] = useState(""), [b, setB] = useState(""), [so, setSo] = useState(false), toast = useToast(), { confirmar, dialogo } = useConfirm();
  const ler = useCallback(() => api(`conferencia/${id}/gestao`).then(setD).catch((e) => toast(e.message, "erro")), [id, toast]);
  useEffect(() => { ler(); }, [ler]);
  const todos: Row[] = useMemo(() => ((d?.itens || []) as Row[]).map((i) => ({ ...i, fim: i.numrec > 0 ? i.rec : i.con })), [d]), q = b.trim().toUpperCase();
  const f = todos.filter((i: Row) => (!so || i.fim !== i.qtd) && (!q || `${i.codpro} ${i.nompro}`.toUpperCase().includes(q)));
  const { itens, controles } = usePaginacao(f, 25, q + so);
  if (!d) return <Carregando />;
  const viva = ["CONTANDO", "RECONTANDO"].includes(d.status), dif = todos.filter((i: Row) => i.fim !== i.qtd), faltaUn = dif.reduce((s: number, i: Row) => s + Math.max(0, i.qtd - i.fim), 0);
  async function acao(a: string, t: string, x: string) { if (!(await confirmar({ titulo: t, texto: x, perigo: true }))) return; try { await api(`conferencia/${id}/${a}`, { obs }); toast("Feito."); } catch (e) { toast((e as Error).message, "erro"); } ler(); mudou(); }
  return (
    <div className="space-y-4 p-6 text-sm"><h2 className="text-xl font-semibold">{d.pedidos ? `Romaneio ${d.romaneio}` : `Pedido ${d.pedido}`}</h2>{d.pedidos && <div className="text-muted">Pedidos: {d.pedidos.join(", ")}</div>}
      <div className="text-muted">{d.cliente} · {d.usuario} · {d.modo === "SEPARACAO" ? "com separação" : "cega"} · início {fdata(d.criado_em)}{d.fim_em ? ` · fim ${fdata(d.fim_em)}` : ""}</div>{d.erro && <p className="text-rose-700">{d.erro}</p>}
      {d.aguarda ? <p className="rounded-lg bg-rose-50 p-3 text-rose-800">Com falta, esperando você: {dif.length} produto(s), {fq(faltaUn)} unidade(s). Encerrar grava no Lieto como encerrada; cancelar devolve o pedido para a fila.</p>
        : <p className="text-muted">Situação: <b className="text-ink">{SIT[d.status]?.[1] || d.status}</b></p>}
      <div className="grid grid-cols-3 gap-3">{[["Itens", todos.length, false], ["Conferidos certo", todos.length - dif.length, false], ["Com diferença", dif.length, dif.length > 0]].map(([t, v, al]) => <div key={String(t)} className={cx("rounded-xl border px-3 py-2.5", al ? "border-rose-200 bg-rose-50" : "border-line")}><span className="block text-[12px] text-muted">{t}</span><b className={cx("text-xl tabular", al ? "text-rose-700" : "")}>{String(v)}</b></div>)}</div>
      <div className="flex flex-wrap gap-2"><input className={inputCls + " min-w-[160px] flex-1"} placeholder="Código ou produto" value={b} onChange={(e) => setB(e.target.value)} /><select className={inputCls + " !w-auto"} value={so ? "1" : ""} onChange={(e) => setSo(!!e.target.value)}><option value="">Todos os itens</option><option value="1">Só com diferença</option></select></div>
      <table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line"><th className="py-2 pr-3">Código</th><th>Produto</th><th className="text-right">Pedido</th><th className="text-right">Contagem</th><th className="text-right">Reconf.</th></tr></thead>
        <tbody>{itens.map((i: Row) => <tr key={i.codpro} className={"border-b border-line " + (i.fim !== i.qtd ? "bg-rose-50" : "")}><td className="py-2 pr-3 tabular">{i.codpro}</td><td>{i.nompro}</td><td className="text-right tabular">{fq(i.qtd)}</td><td className="text-right tabular">{fq(i.con)}</td><td className="text-right tabular">{i.numrec > 0 ? fq(i.rec) : "—"}</td></tr>)}</tbody></table>
      {!f.length && <p className="text-center text-muted">Nenhum item com esse filtro.</p>}{controles}
      <PedidoNoDetalhe p={pedido} mudou={() => { ler(); mudou(); }} />
      {d.corte && <CorteFeito corte={d.corte} />}
      {d.estornado && <p className="rounded-lg bg-slate-50 p-3 text-[13px]"><b>Estornada</b> por {d.estornado.por} em {fdata(d.estornado.em)}: {d.estornado.motivo}{viva ? " · reaberta com o que foi contado" : ""}</p>}
      {d.obs && <p className="whitespace-pre-wrap"><b>Observação</b><br />{d.obs}</p>}
      {d.obs_fim && <p className="whitespace-pre-wrap"><b>Observação do encerramento ou cancelamento</b><br />{d.obs_fim}</p>}
      <Observacao nome="Observação do encerramento ou cancelamento" valor={obs} mudar={setObs} off={!viva} />
      <div className="flex gap-2"><Button variant="dark" disabled={!viva || !!d.pedidos} title={!viva ? "Conferência já terminada" : d.pedidos ? "Romaneio com divergência: cancele e confira por pedido" : ""} onClick={() => setDlg("corte")}>Encerrar com divergência</Button><Button variant="danger" disabled={!viva} title={!viva ? "Conferência já terminada" : ""} onClick={() => acao("cancelar", "Cancelar conferência?", "A contagem é descartada e o pedido volta para a fila.")}>Cancelar</Button>{["CONFERIDA", "ENCERRADA"].includes(d.status) && <Button variant="danger" onClick={() => setDlg("estorno")}>Estornar conferência</Button>}</div>{dialogo}
      <DialogoCorte id={id} aberto={dlg === "corte"} obs={obs} fechar={() => setDlg("")} feito={() => { setDlg(""); ler(); mudou(); }} />
      <DialogoEstorno id={id} aberto={dlg === "estorno"} fechar={() => setDlg("")} feito={() => { setDlg(""); ler(); mudou(); }} /></div>
  );
}
