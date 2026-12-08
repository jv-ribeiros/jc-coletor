"use client";
// Gestão: pedidos que chegaram pela API (/api/v1), vínculos dos códigos do parceiro com o Lieto e as API keys (uma por vendedor).
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, X } from "lucide-react";
import { BuscaProduto } from "@/components/movimentos";
import { Topo, usePode } from "@/components/topo";
import { Abas, Badge, Button, Card, cx, Field, inputCls, Modal, Stat, useConfirm, usePaginacao, useToast } from "@/components/ui";
import { api, fdata, fpct, fq, frs, type Row } from "@/lib/client";

const frs5 = (n: unknown) => (n == null ? "—" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 }));

const SIT: Record<string, string> = { RECEBIDO: "Aguardando vínculo", LANCADO: "No Lieto", FATURADO: "Faturado", CANCELADO: "Cancelado" };
const COR: Record<string, string> = { RECEBIDO: "PENDENTE", LANCADO: "ABERTO", FATURADO: "OK", CANCELADO: "CANCELADA" };
const ENVIO: Record<string, string> = { PENDENTE: "Webhook pendente", ENVIADO: "Webhook enviado", ERRO: "Webhook com erro" };

export default function Pagina() {
  const pode = usePode(), [aba, setAba] = useState<"pedidos" | "vinculos" | "chaves">("pedidos"), [emp, setEmp] = useState<Row | null | undefined>(undefined);
  useEffect(() => { api<Row | null>("integracao/empresa").then(setEmp).catch(() => setEmp(null)); }, []);
  return (
    <><Topo /><main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
      <h1 className="text-2xl font-semibold">Pedidos da API</h1>
      <p className="mt-1 text-sm text-muted">Pedidos enviados pelos parceiros. Vinculado, o pedido entra sozinho no Lieto (em aberto); quando o Lieto fatura, a nota volta sozinha para o parceiro. Documentação: <code>docs/API-PEDIDOS.md</code></p>
      {emp !== undefined && <p className={"mt-2 text-sm " + (emp ? "" : "font-medium text-amber-700")}>{emp ? <>Os pedidos da API entram na empresa <b>{emp.codemp}{emp.nome ? ` · ${emp.nome}` : ""}</b> (Sistema › Empresa por rotina).</> : "Nenhuma empresa escolhida para os Pedidos da API: escolha em Sistema › Empresa por rotina. Até lá, nada entra no Lieto."}</p>}
      <Abas className="mt-4" abas={[{ k: "pedidos", n: "Pedidos" }, { k: "vinculos", n: "Vínculos" }, ...(pode(["admin"]) ? [{ k: "chaves" as const, n: "API keys" }] : [])]} ativa={aba} mudar={setAba} />
      {aba === "pedidos" ? <Pedidos /> : aba === "vinculos" ? <Vinculos /> : <Chaves />}
    </main></>
  );
}

function Pedidos() {
  const toast = useToast(), [l, setL] = useState<Row[]>([]), [st, setSt] = useState("RECEBIDO"), [b, setB] = useState(""), [sel, setSel] = useState<number | null>(null);
  const ler = useCallback(async () => { try { setL(await api<Row[]>(`integracao/pedidos?situacao=${st}`)); } catch (e) { toast((e as Error).message, "erro"); } }, [st, toast]);
  useEffect(() => { ler(); const t = setInterval(ler, 15_000); return () => clearInterval(t); }, [ler]);
  const q = b.trim().toUpperCase(), f = useMemo(() => l.filter((p) => !q || `${p.numero} ${p.origem} ${p.vendedor}`.toUpperCase().includes(q)), [l, q]);
  const { itens, controles } = usePaginacao(f, 25, st + q);
  return (
    <Card className="mt-4">
      <div className="flex flex-wrap gap-3 border-b border-line p-4">
        <input className={inputCls + " min-w-[220px] flex-1"} placeholder="Número do pedido, origem ou vendedor" value={b} onChange={(e) => setB(e.target.value)} />
        <select className={inputCls + " !w-auto"} value={st} onChange={(e) => setSt(e.target.value)}><option value="">Todas as situações</option>{Object.entries(SIT).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
      </div>
      <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]">
        <thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Pedido", "Origem", "Vendedor", "Recebido", "Atualizado", "Situação", "Lieto", "Faturado", ""].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
        <tbody>{itens.map((p) => (
          <tr key={p.id} onClick={() => setSel(p.id)} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50">
            <td className="px-4 py-2.5 font-medium tabular">{p.numero}</td><td className="px-4 py-2.5">{p.origem}</td><td className="px-4 py-2.5">{p.vendedor}</td>
            <td className="whitespace-nowrap px-4 py-2.5 tabular">{fdata(p.recebido_em)}</td><td className="whitespace-nowrap px-4 py-2.5 tabular">{p.versoes > 1 ? `${fdata(p.atualizado_em)} (${p.versoes}ª versão)` : "—"}</td>
            <td className="px-4 py-2.5"><Badge v={COR[p.situacao]}>{SIT[p.situacao]}</Badge></td>
            <td className="whitespace-nowrap px-4 py-2.5">{p.numdoc ? <span className="tabular">pedido {p.numdoc}</span> : p.situacao !== "RECEBIDO" ? "—" : p.faltas.length ? <span className="text-amber-700">falta: {p.faltas.join(", ")}</span> : p.erro_lieto ? <span className="text-rose-700" title={p.erro_lieto}>erro ao lançar</span> : <span className="text-muted">lançando…</span>}</td>
            <td className="whitespace-nowrap px-4 py-2.5 tabular">{p.faturado_em ? fdata(p.faturado_em) : "—"}</td>
            <td className={"px-4 py-2.5 text-[12px] " + (p.envio === "ERRO" ? "text-rose-700" : "text-muted")} title={p.envio_erro || ""}>{ENVIO[p.envio] || ""}</td>
          </tr>))}</tbody>
      </table></div>
      {!f.length && <p className="p-8 text-center text-sm text-muted">Nenhum pedido{st ? ` ${SIT[st].toLowerCase()}` : ""}.</p>}<div className="px-4">{controles}</div>
      {sel != null && <DialogoPedido fechar={() => setSel(null)}><Detalhe key={sel} id={sel} mudou={ler} fechar={() => setSel(null)} /></DialogoPedido>}
    </Card>
  );
}

// Pedido aberto num diálogo grande, no meio da tela: à esquerda o que veio do parceiro, à direita o vínculo no Lieto
// e o nosso preço, item a item e totalizado. Serve para ver na hora se o preço veio errado, se o vínculo está errado
// (produto ou fator) ou se algo está desproporcional. Lançado: a coluna do Lieto mostra o que ESTÁ no pedido do Lieto.
const LIM_DIF = 15; // % acima/abaixo do nosso preço que já merece olhar
// Diálogo grande no meio da tela (como os do inventário), não a gaveta lateral: a comparação precisa de largura
function DialogoPedido({ fechar, children }: { fechar: () => void; children: React.ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelectorAll("[data-modal]").length && fechar(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [fechar]);
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-2 backdrop-blur-[2px] sm:p-5" onMouseDown={(e) => e.target === e.currentTarget && fechar()}>
      <div className="anim-entra flex h-full w-full max-w-[1600px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">{children}</div>
    </div>, document.body);
}

function Detalhe({ id, mudou, fechar }: { id: number; mudou: () => void; fechar: () => void }) {
  const toast = useToast(), [p, setP] = useState<Row | null>(null), [cmp, setCmp] = useState<Row | null>(null), [erroCmp, setErroCmp] = useState(""), [oc, setOc] = useState(false), { confirmar, dialogo } = useConfirm();
  const [vinc, setVinc] = useState<Row | null>(null), [prods, setProds] = useState<Row[] | null>(null), [conds, setConds] = useState<Row[] | null>(null), [pedeMotivo, setPedeMotivo] = useState<"" | "cancelar" | "estornar">(""), [motivo, setMotivo] = useState(""), [aba, setAba] = useState<"produtos" | "totais" | "json">("produtos");
  useEffect(() => { if (vinc?.tipo === "produto" && !prods) api<Row[]>("integracao/produtos").then(setProds).catch((e) => toast(e.message, "erro")); if (vinc?.tipo === "condicao" && !conds) api<Row[]>("integracao/condicoes").then(setConds).catch((e) => toast(e.message, "erro")); }, [vinc, prods, conds, toast]);
  const lerCmp = useCallback(() => { setErroCmp(""); api<Row>(`integracao/pedidos/${id}/comparar`).then(setCmp).catch((e) => setErroCmp(e.message)); }, [id]);
  useEffect(() => { api(`integracao/pedidos/${id}`).then(setP).catch((e) => toast(e.message, "erro")); lerCmp(); }, [id, toast, lerCmp]);
  async function salvarVinculo(x: Row) {
    setOc(true);
    try { setP(await api("integracao/vinculos", { pedido: id, ...x })); setVinc(null); lerCmp(); toast("Vinculado. Vale para os próximos pedidos desta origem.", "ok"); mudou(); } catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  async function acao(a: string, body: Row = {}, ok = "Feito.") {
    setOc(true);
    try { setP(await api(`integracao/pedidos/${id}/${a}`, body)); lerCmp(); toast(ok, "ok"); mudou(); setPedeMotivo(""); setMotivo(""); return true; } catch (e) { toast((e as Error).message, "erro"); return false; } finally { setOc(false); }
  }
  const f = p?.fatura, an = p?.analise, aberto = p?.situacao === "RECEBIDO";
  // linhas: da comparação (com preços do Lieto); sem Lieto, só o que veio + vínculo
  const linhas: Row[] = useMemo(() => cmp?.itens || (p ? (p.analise.itens as Row[]).map((i) => { const d = p.dados.itens[i.n] || {}; return { ...i, precoUnitario: d.precoUnitario, total: (d.quantidade || 0) * (d.precoUnitario || 0), qtd: i.destino ? i.quantidade * i.fator : null, preco: i.destino ? d.precoUnitario / i.fator : null, un: null }; }) : []), [cmp, p]);
  if (!p) return <div className="p-10 text-center text-sm text-muted">Carregando…</div>;
  const semV = linhas.filter((i) => !i.destino).length, fora = linhas.filter((i) => i.dif != null && Math.abs(i.dif) > LIM_DIF).length, abaixo = linhas.filter((i) => i.preco != null && i.custo && i.preco < i.custo).length, mudouV = linhas.filter((i) => i.vinculoMudou).length;
  const tD = cmp?.totais.deles ?? linhas.reduce((s, i) => s + (i.total || 0), 0), tN = cmp?.totais.nosso, dif = tN ? ((tD - tN) / tN) * 100 : null;
  const btnV = (x: Row) => aberto && <Button size="sm" variant="ghost" onClick={() => setVinc(x)}>{x.destino ? "Trocar" : "Vincular"}</Button>;
  const corDif = (d: number | null) => (d == null ? "text-muted" : Math.abs(d) > 2 * LIM_DIF ? "font-semibold text-rose-700" : Math.abs(d) > LIM_DIF ? "font-semibold text-amber-700" : "text-emerald-700");
  // uma informação por coluna, uma linha por item: descrição corta com reticências (o texto inteiro fica no title)
  const th = "whitespace-nowrap bg-white px-2 py-1.5 font-medium", td = "whitespace-nowrap px-2 py-1.5", tdn = td + " text-right tabular", desc = td + " max-w-[260px] truncate", sep = " border-l border-line";
  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm">
      <div className="shrink-0 border-b border-line px-6 pb-3 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div><div className="flex items-center gap-2"><Badge v={COR[p.situacao]}>{SIT[p.situacao]}</Badge>{p.revisar ? <Badge v="PENDENTE">Conferir antes de lançar</Badge> : null}<span className="text-muted">{p.origem}</span></div>
            <h2 className="mt-1 text-lg font-semibold">Pedido {p.numero}{p.numdoc ? <span className="ml-2 text-base font-normal text-muted">→ Lieto {p.numdoc}</span> : null}
              <span className="ml-3 text-[13px] font-normal text-muted">recebido {fdata(p.recebido_em)}{p.versoes > 1 ? ` · ${p.versoes} versões` : ""}{p.estornado_em ? ` · estornado ${fdata(p.estornado_em)} por ${p.estornado_por}` : ""}</span></h2></div>
          <button onClick={fechar} className="rounded-lg p-1.5 text-muted hover:bg-slate-100" aria-label="Fechar"><X className="size-5" /></button>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
          <span><span className="text-muted">Cliente: </span>{an.cliente ? <b>{an.cliente.codcli} · {an.cliente.nome}</b> : <span className="text-amber-700">não cadastrado no Lieto ({an.documento} · {p.dados.cliente?.nome})</span>}</span>
          <span><span className="text-muted">Vendedor: </span>{an.vendedor ? <b>{an.vendedor.codven} · {an.vendedor.nome}</b> : <span className="text-amber-700">chave sem vendedor</span>}</span>
          <span className="inline-flex items-center gap-1"><span className="text-muted">Condição: </span>{an.condicao ? <>{an.condicao.codigo} → {an.condicao.destino ? <b>{an.condicao.destino} · {an.condicao.nome}</b> : <span className="text-amber-700">sem vínculo</span>}{btnV({ tipo: "condicao", codigo: an.condicao.codigo, destino: an.condicao.destino })}</> : <span>a do cliente</span>}</span>
          <span><span className="text-muted">Empresa: </span>{p.empresa ? <b>{p.empresa.codemp}{p.empresa.nome ? ` · ${p.empresa.nome}` : ""}</b> : <span className="text-amber-700">nenhuma (Sistema › Empresa por rotina)</span>}</span>
        </div>
        {p.erroLieto && <div className="mt-1 text-[12px] text-rose-700">Não consegui consultar o Lieto: {p.erroLieto}</div>}
        <div className="mt-2 space-y-2 empty:hidden">
          {f && <div className="rounded-lg bg-brand-50 px-3 py-2 text-brand-900"><b>Faturado no Lieto</b> · {fdata(f.data)}{f.valor != null ? ` · ${frs(f.valor)}` : ""}
            {p.nfe ? <span className={p.nfe.cancelada ? "text-rose-700" : ""}> · <b>NF-e {p.nfe.numero}/{p.nfe.serie}</b> · {p.nfe.emitidaEm}{p.nfe.cancelada ? ` · CANCELADA em ${fdata(p.nfe.cancelada.em)}` : ""}</span> : " · NF-e ainda não autorizada"}
            {" · "}aviso ao parceiro: {p.evento || "pedido.faturado"}{p.envio ? ` · ${ENVIO[p.envio]}` : ""}{p.envio_erro ? `: ${p.envio_erro}` : ""}</div>}
          {p.situacao === "CANCELADO" && <p className="rounded-lg bg-slate-100 px-3 py-2">Cancelado por {p.cancelado_por} em {fdata(p.cancelado_em)}: {p.motivo}</p>}
          {p.situacao === "LANCADO" && <p className="rounded-lg bg-brand-50 px-3 py-2 text-brand-900">No Lieto: <b>pedido {p.numdoc}</b>, lançado em {fdata(p.lancado_em)}. A coluna &quot;No Lieto&quot; é o que está lá.{mudouV ? <b className="text-amber-800"> {mudouV} item{mudouV > 1 ? "s" : ""} com vínculo diferente do lançado: estorne para relançar.</b> : " Errado? Estorne: sai do Lieto e volta para cá."}</p>}
          {aberto && (an.faltas.length ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Falta vincular: {an.faltas.join(", ")}.{p.revisar ? " Vinculado tudo, confira e clique em Lançar no Lieto." : " Vinculado tudo, o pedido entra sozinho no Lieto."}</p>
            : p.revisar ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Tudo vinculado. Pedido estornado/reaberto: <b>só entra no Lieto quando você clicar em &quot;Lançar no Lieto&quot;</b>.</p>
            : p.erro_lieto ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-900">Não entrou no Lieto: {p.erro_lieto}</p>
            : <p className="rounded-lg bg-brand-50 px-3 py-2 text-brand-900">Tudo vinculado. Lançando no Lieto…</p>)}
          {erroCmp && <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-900">Não consegui ler os preços do Lieto: {erroCmp} <Button size="sm" variant="ghost" onClick={lerCmp}>Tentar de novo</Button></p>}
        </div>
      </div>
      <Abas className="shrink-0 px-4" ativa={aba} mudar={setAba} abas={[{ k: "produtos", n: "Produtos", cont: linhas.length }, { k: "totais", n: <>Totais{dif != null ? <span className={"tabular " + corDif(dif)}>{dif > 0 ? "+" : ""}{fpct(dif)}</span> : null}</>, cont: fora + semV, alerta: true }, { k: "json", n: "JSON recebido" }]} />
      <div className="scroll-fino min-h-0 flex-1 overflow-auto">
        {aba === "produtos" ? <table className="w-full text-[12.5px]">
          <thead className="sticky top-0 z-10 text-left text-[12px] text-muted shadow-[0_1px_0_#e5e7eb]">
            <tr className="text-[11px] uppercase tracking-wide"><th colSpan={6} className="bg-slate-50 px-2 py-1 font-semibold">Veio do parceiro</th><th colSpan={6} className={"bg-brand-50 px-2 py-1 font-semibold text-brand-800" + sep}>{p.numdoc ? "No Lieto (lançado)" : "Vínculo no Lieto"}</th><th colSpan={4} className={"bg-emerald-50 px-2 py-1 font-semibold text-emerald-800" + sep}>Nosso preço</th><th className="bg-white" /></tr>
            <tr>
              <th className={th}>Código</th><th className={th}>Descrição</th><th className={th}>Un</th><th className={th + " text-right"}>Qtd</th><th className={th + " text-right"}>Preço</th><th className={th + " text-right"}>Total</th>
              <th className={th + sep}>Código</th><th className={th}>Produto</th><th className={th}>Un</th><th className={th + " text-right"}>Fator</th><th className={th + " text-right"}>Qtd</th><th className={th + " text-right"}>Preço</th>
              <th className={th + sep + " text-right"}>Nosso</th><th className={th + " text-right"}>Dif.</th><th className={th + " text-right"}>Custo</th><th className={th + " text-right"}>Total</th><th className={th} />
            </tr></thead>
          <tbody>{linhas.map((i) => { const ab = i.preco != null && i.custo && i.preco < i.custo; return (
            <tr key={i.n} className={cx("border-b border-line hover:bg-slate-50", !i.destino ? "bg-amber-50/60" : ab ? "bg-rose-50/60" : i.dif != null && Math.abs(i.dif) > LIM_DIF ? "bg-amber-50/40" : "")}>
              <td className={td + " font-semibold"}>{i.codigo}</td><td className={desc + " text-muted"} title={i.descricao}>{i.descricao}</td><td className={td}>{i.unidade}</td>
              <td className={tdn}>{fq(i.quantidade)}</td><td className={tdn}>{frs5(i.precoUnitario)}</td><td className={tdn + " font-medium"}>{frs(i.total)}</td>
              {i.destino ? <>
                <td className={td + sep + " font-semibold" + (i.vinculoMudou ? " text-amber-700" : "")} title={i.vinculoMudou ? "O vínculo de hoje é outro: estorne para relançar" : ""}>{i.destino}{i.vinculoMudou ? " ≠" : ""}</td>
                <td className={desc + " text-muted"} title={i.nome}>{i.nome}</td><td className={td}>{i.un}</td>
                <td className={tdn}>{i.fator === 1 ? "1" : fq(i.fator)}</td><td className={tdn}>{i.qtd != null ? fq(i.qtd) : ""}</td><td className={tdn}>{i.preco != null ? frs5(i.preco) : ""}</td>
              </> : <td colSpan={6} className={td + sep + " font-medium text-amber-700"}>sem vínculo</td>}
              <td className={tdn + sep} title={i.origemNosso || ""}>{i.nosso != null ? frs5(i.nosso) : <span className="text-muted">—</span>}</td>
              <td className={tdn + " " + corDif(i.dif)}>{i.dif == null ? "" : `${i.dif > 0 ? "+" : ""}${fpct(i.dif)}`}</td>
              <td className={tdn + (ab ? " font-semibold text-rose-700" : " text-muted")}>{i.custo ? frs5(i.custo) : ""}</td>
              <td className={tdn}>{i.totalNosso != null ? frs(i.totalNosso) : ""}</td>
              <td className={td + " py-0 text-right"}>{btnV({ tipo: "produto", codigo: i.codigo, unidade: i.unidade, descricao: i.descricao, destino: i.destino, fator: i.fator })}</td>
            </tr>); })}</tbody>
          <tfoot className="sticky bottom-0 bg-slate-50 font-semibold shadow-[0_-1px_0_#e5e7eb]"><tr><td className={td} colSpan={5}>Total · {linhas.length} itens</td><td className={tdn}>{frs(tD)}</td><td className={td + sep} colSpan={6} /><td className={tdn + sep} /><td className={tdn + " " + corDif(dif)}>{dif == null ? "" : `${dif > 0 ? "+" : ""}${fpct(dif)}`}</td><td /><td className={tdn}>{tN != null ? frs(tN) : ""}</td><td /></tr></tfoot>
        </table>
        : aba === "totais" ? <div className="space-y-4 p-6">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label="Total deles" value={frs(tD)} hint={cmp?.totais.declarado != null && Math.abs(cmp.totais.declarado - tD) > 0.05 ? <span className="text-amber-700">declarado no pedido: {frs(cmp.totais.declarado)}</span> : `${linhas.length} itens`} />
            <Stat label="Pelos nossos preços" value={tN != null ? frs(tN) : "—"} hint={cmp ? (cmp.codtab ? `tabela do cliente (${cmp.codtab}) ou cadastro` : "preço do cadastro") : erroCmp ? "Lieto fora do ar" : "carregando…"} />
            <Stat label="Diferença" value={dif == null ? "—" : <span className={corDif(dif)}>{frs(tD - (tN || 0))}</span>} hint={dif == null ? "" : `${dif > 0 ? "+" : ""}${fpct(dif)} sobre o nosso`} tone={dif != null && Math.abs(dif) > LIM_DIF ? "warn" : undefined} />
            <Stat label={`Preço fora de ±${LIM_DIF}%`} value={fora} hint={abaixo ? <span className="text-rose-700">{abaixo} abaixo do custo</span> : "nenhum abaixo do custo"} tone={fora || abaixo ? "warn" : undefined} />
            <Stat label="Sem vínculo" value={semV} hint={semV ? "não entra no Lieto" : "tudo casado"} tone={semV ? "warn" : undefined} />
          </div>
          <p className="text-[12.5px] text-muted">Preço do Lieto = preço deles ÷ fator. Nosso = tabela de preço do cliente, se o produto estiver nela; senão o preço de venda do cadastro. Dif. = preço deles convertido contra o nosso (âmbar acima de {LIM_DIF}%, vermelho acima de {2 * LIM_DIF}%).</p>
        </div>
        : <pre className="min-h-full bg-slate-900 p-4 text-[12px] text-slate-100">{JSON.stringify(p.dados, null, 2)}</pre>}
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line bg-white px-6 py-3">
        {p.situacao === "LANCADO" && <Button variant="danger" loading={oc} onClick={() => setPedeMotivo("estornar")}>Estornar do Lieto</Button>}
        {aberto && <Button variant="danger" loading={oc} onClick={() => setPedeMotivo("cancelar")}>Cancelar pedido</Button>}
        {p.situacao === "CANCELADO" && <Button variant="secondary" loading={oc} onClick={() => acao("reabrir", {}, "Reaberto. Confira e lance no Lieto.")}>Reabrir</Button>}
        {p.situacao === "FATURADO" && p.webhook && <Button variant="secondary" loading={oc} onClick={() => acao("reenviar")}>Reenviar ao parceiro</Button>}
        {aberto && (p.revisar || p.erro_lieto) && <Button loading={oc} disabled={!!an.faltas.length} title={an.faltas.length ? `Falta vincular: ${an.faltas.join(", ")}` : ""} onClick={async () => { if (await confirmar({ titulo: `Lançar o pedido ${p.numero} no Lieto?`, texto: `${linhas.length} itens · ${frs(tD)}${fora ? ` · ${fora} com preço fora de ±${LIM_DIF}%` : ""}` })) acao("lancar", {}, "Lançado no Lieto."); }}>Lançar no Lieto</Button>}
        <Button variant="secondary" onClick={fechar}>Fechar</Button>
      </div>
      <Modal aberto={!!pedeMotivo} onClose={() => !oc && setPedeMotivo("")} titulo={pedeMotivo === "estornar" ? `Estornar o pedido ${p.numdoc} do Lieto?` : `Cancelar o pedido ${p.numero}?`}
        descricao={pedeMotivo === "estornar" ? "O pedido é excluído do Lieto (o estoque reservado volta) e este pedido volta para cá, para corrigir vínculo ou preço. Ele só entra de novo quando você clicar em Lançar no Lieto. Pedido faturado, em conferência ou com qualquer outro registro ligado no Lieto não é estornado." : "Não entra no Lieto. Se o parceiro reenviar o mesmo número, ele volta para cá para conferir."}
        rodape={<><Button variant="secondary" onClick={() => setPedeMotivo("")}>Voltar</Button><Button variant="danger" loading={oc} disabled={!motivo.trim()} onClick={() => acao(pedeMotivo, { motivo }, pedeMotivo === "estornar" ? "Estornado. O pedido saiu do Lieto." : "Cancelado.")}>{pedeMotivo === "estornar" ? "Estornar" : "Cancelar pedido"}</Button></>}>
        <Field label="Motivo *"><input className={inputCls} value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus placeholder={pedeMotivo === "estornar" ? "Ex.: vínculo errado do 5535" : ""} /></Field>
      </Modal>
      <Modal aberto={!!vinc} onClose={() => setVinc(null)} titulo={vinc?.tipo === "produto" ? `Produto ${vinc.codigo}${vinc.unidade ? " " + vinc.unidade : ""} → Lieto` : `Condição ${vinc?.codigo} → Lieto`}
        descricao={`Vale para todos os pedidos da origem ${p.origem}.${vinc?.descricao ? " Descrição deles: " + vinc.descricao : ""}`}
        rodape={<><Button variant="secondary" onClick={() => setVinc(null)}>Voltar</Button><Button loading={oc} disabled={!vinc?.novo || (vinc.tipo === "produto" && !(Number(vinc.fator) > 0))} onClick={() => salvarVinculo({ tipo: vinc!.tipo, codigo: vinc!.codigo, unidade: vinc!.unidade, destino: vinc!.novo.cod, nome: vinc!.novo.nome, fator: vinc!.fator })}>Vincular</Button></>}>
        {vinc && <div className="space-y-3">
          {vinc.novo ? <div className="flex items-center justify-between gap-2 border border-line bg-white px-3 py-2 text-sm"><b>{vinc.novo.cod} · {vinc.novo.nome}</b><Button size="sm" variant="ghost" onClick={() => setVinc({ ...vinc, novo: null })}>Trocar</Button></div>
            : vinc.tipo === "produto" ? <BuscaProduto lista={prods} escolher={(x) => setVinc({ ...vinc, novo: { cod: x.codpro, nome: x.nompro, un: x.unipro } })} />
            : <select className={inputCls} value="" onChange={(e) => { const c = conds?.find((x) => String(x.codcon) === e.target.value); if (c) setVinc({ ...vinc, novo: { cod: String(c.codcon), nome: c.nome } }); }}>
                <option value="">{conds ? "Escolha a condição do Lieto…" : "Carregando…"}</option>{(conds || []).filter((c) => c.ativa).map((c) => <option key={c.codcon} value={c.codcon}>{c.codcon} · {c.nome}</option>)}</select>}
          {vinc.tipo === "produto" && <Field label={`Fator: 1 ${vinc.unidade || "unidade"} deles = quantos ${vinc.novo?.un || "no Lieto"}`} hint="Ex.: a caixa deles com 12 = 12. Mesma unidade = 1."><input inputMode="decimal" className={inputCls} value={vinc.fator ?? 1} onChange={(e) => setVinc({ ...vinc, fator: e.target.value.replace(",", ".") })} /></Field>}
        </div>}
      </Modal>{dialogo}
    </div>
  );
}

function Vinculos() {
  const toast = useToast(), [l, setL] = useState<Row[]>([]), [b, setB] = useState(""), { confirmar, dialogo } = useConfirm();
  const ler = useCallback(() => api<Row[]>("integracao/vinculos").then(setL).catch((e) => toast(e.message, "erro")), [toast]);
  useEffect(() => { ler(); }, [ler]);
  const q = b.trim().toUpperCase(), f = l.filter((v) => !q || `${v.origem} ${v.codigo} ${v.destino} ${v.nome}`.toUpperCase().includes(q)), pg = usePaginacao(f, 25, q);
  async function remover(v: Row) {
    if (!(await confirmar({ titulo: "Remover vínculo?", texto: `${v.origem}: ${v.codigo} → ${v.destino}. Pedidos ainda não lançados com esse código voltam a ficar pendentes. Pedido já lançado no Lieto não muda: para refazer, abra o pedido e clique em Estornar.`, perigo: true }))) return;
    try { await api("integracao/vinculos/remover", v); ler(); } catch (e) { toast((e as Error).message, "erro"); }
  }
  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-center gap-3 border-b border-line p-4"><input className={inputCls + " min-w-[220px] flex-1"} placeholder="Origem, código deles ou do Lieto" value={b} onChange={(e) => setB(e.target.value)} />
        <span className="text-sm text-muted">Criados ao vincular dentro do pedido. Valem para todas as chaves da origem.</span></div>
      <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]">
        <thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Origem", "Tipo", "Código deles", "No Lieto", "Fator", "Por", ""].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
        <tbody>{pg.itens.map((v) => (
          <tr key={`${v.origem}|${v.tipo}|${v.codigo}|${v.unidade}`} className="border-b border-line last:border-0">
            <td className="px-4 py-2.5">{v.origem}</td><td className="px-4 py-2.5">{v.tipo === "produto" ? "Produto" : "Condição"}</td>
            <td className="px-4 py-2.5 font-medium">{v.codigo}{v.unidade ? ` ${v.unidade}` : ""}</td><td className="px-4 py-2.5">{v.destino} · {v.nome}</td>
            <td className="px-4 py-2.5 tabular">{v.tipo === "produto" ? v.fator : "—"}</td><td className="whitespace-nowrap px-4 py-2.5">{v.por} · {fdata(v.em)}</td>
            <td className="px-4 py-2.5 text-right"><Button size="sm" variant="danger" onClick={() => remover(v)}>Remover</Button></td>
          </tr>))}</tbody>
      </table></div>
      {!f.length && <p className="p-8 text-center text-sm text-muted">{l.length ? "Nenhum vínculo com essa busca." : "Nenhum vínculo."}</p>}<div className="px-4">{pg.controles}</div>{dialogo}
    </Card>
  );
}

function Chaves() {
  const toast = useToast(), [l, setL] = useState<Row[]>([]), [nova, setNova] = useState<Row | null>(null), [criada, setCriada] = useState<Row | null>(null), [oc, setOc] = useState(false), { confirmar, dialogo } = useConfirm();
  const ler = useCallback(() => api<Row[]>("integracao/chaves").then(setL).catch((e) => toast(e.message, "erro")), [toast]), pg = usePaginacao(l, 25);
  useEffect(() => { ler(); }, [ler]);
  const [vends, setVends] = useState<Row[] | null>(null);
  useEffect(() => { if (nova && !vends) api<Row[]>("integracao/chaves/vendedores").then(setVends).catch((e) => toast(e.message, "erro")); }, [nova, vends, toast]);
  const origens = [...new Set(l.map((k) => k.origem).filter(Boolean))];
  const copiar = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Copiado.", "ok"), () => {});
  async function criar() {
    setOc(true);
    try { setCriada(await api("integracao/chaves", nova)); setNova(null); ler(); } catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  async function webhook(k: Row) {
    const url = window.prompt(`Webhook de faturamento para "${k.nome}" (vazio = sem webhook):`, k.webhook || "");
    if (url == null) return;
    try { const r = await api(`integracao/chaves/${k.id}/webhook`, { webhook: url }); if (r.webhookSecret) setCriada({ nome: k.nome, webhookSecret: r.webhookSecret }); else toast("Salvo.", "ok"); ler(); } catch (e) { toast((e as Error).message, "erro"); }
  }
  async function revogar(k: Row) {
    if (!(await confirmar({ titulo: `Revogar a chave de ${k.nome}?`, texto: "O parceiro perde o acesso na hora. Não dá para desfazer (crie outra chave).", perigo: true, palavra: "REVOGAR" }))) return;
    try { await api(`integracao/chaves/${k.id}/revogar`, {}); ler(); } catch (e) { toast((e as Error).message, "erro"); }
  }
  return (
    <Card className="mt-4">
      <div className="flex items-center justify-between border-b border-line p-4"><span className="text-sm text-muted">Uma chave por vendedor. Chaves da mesma origem usam os mesmos vínculos. A chave só aparece na criação.</span><Button onClick={() => setNova({ origem: origens[0] || "", codven: "", nomven: "", webhook: "" })}>Nova chave</Button></div>
      <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]">
        <thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Origem", "Vendedor no Lieto", "Chave", "Webhook", "Pedidos", "Último uso", "Criada", ""].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
        <tbody>{pg.itens.map((k) => (
          <tr key={k.id} className={"border-b border-line last:border-0 " + (k.ativa ? "" : "text-muted line-through")}>
            <td className="px-4 py-2.5">{k.origem || "—"}</td><td className="px-4 py-2.5 font-medium">{k.codven ? `${k.codven} · ${k.nomven || k.nome}` : k.nome}</td><td className="px-4 py-2.5 font-mono">{k.prefixo}…</td>
            <td className="max-w-[240px] truncate px-4 py-2.5" title={k.webhook || ""}>{k.webhook || "—"}</td><td className="px-4 py-2.5 tabular">{k.pedidos}</td>
            <td className="whitespace-nowrap px-4 py-2.5 tabular">{fdata(k.ultimo_uso)}</td><td className="whitespace-nowrap px-4 py-2.5">{fdata(k.criada_em)} · {k.criada_por}</td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right">{k.ativa ? <><Button size="sm" variant="ghost" onClick={() => webhook(k)}>Webhook</Button><Button size="sm" variant="danger" onClick={() => revogar(k)}>Revogar</Button></> : `revogada ${fdata(k.revogada_em)}`}</td>
          </tr>))}</tbody>
      </table></div>
      {!l.length && <p className="p-8 text-center text-sm text-muted">Nenhuma chave criada.</p>}<div className="px-4">{pg.controles}</div>
      <Modal aberto={!!nova} onClose={() => setNova(null)} titulo="Nova API key" rodape={<><Button variant="secondary" onClick={() => setNova(null)}>Voltar</Button><Button loading={oc} disabled={!nova?.origem?.trim() || !nova?.codven} onClick={criar}>Criar</Button></>}>
        {nova && <div className="space-y-3">
          <Field label="Origem *" hint="De onde vêm os pedidos (ex.: PROMOTORIA). Os vínculos de produto e condição são da origem."><input className={inputCls} list="origens-api" value={nova.origem} onChange={(e) => setNova({ ...nova, origem: e.target.value.toUpperCase() })} autoFocus /><datalist id="origens-api">{origens.map((o) => <option key={o} value={o} />)}</datalist></Field>
          <Field label="Vendedor do Lieto *" hint="Todo pedido enviado com esta chave é deste vendedor."><select className={inputCls} value={nova.codven} onChange={(e) => { const v = vends?.find((x) => String(x.codven) === e.target.value); setNova({ ...nova, codven: e.target.value, nomven: v?.nome || "" }); }}>
            <option value="">{vends ? "Escolha…" : "Carregando do Lieto…"}</option>{(vends || []).filter((v) => v.ativo).map((v) => <option key={v.codven} value={v.codven}>{v.codven} · {v.nome}</option>)}</select></Field>
          <Field label="Webhook de faturamento" hint="Opcional. Recebe um POST quando o pedido for faturado. Sem ele, o parceiro consulta GET /api/v1/faturados."><input className={inputCls} placeholder="https://..." value={nova.webhook} onChange={(e) => setNova({ ...nova, webhook: e.target.value })} /></Field>
        </div>}
      </Modal>
      <Modal aberto={!!criada} onClose={() => setCriada(null)} titulo={`Guarde agora: ${criada?.nome || ""}`} descricao="Isto não aparece de novo. Se perder, revogue e crie outra." rodape={<Button onClick={() => setCriada(null)}>Já guardei</Button>}>
        {criada && <div className="space-y-3">
          {criada.apiKey && <Field label="API key (cabeçalho X-API-Key)"><div className="flex gap-2"><input readOnly className={inputCls + " font-mono"} value={criada.apiKey} /><Button variant="secondary" onClick={() => copiar(criada.apiKey)}><Copy className="size-4" /></Button></div></Field>}
          {criada.webhookSecret && <Field label="Segredo do webhook (confere a assinatura X-Assinatura)"><div className="flex gap-2"><input readOnly className={inputCls + " font-mono"} value={criada.webhookSecret} /><Button variant="secondary" onClick={() => copiar(criada.webhookSecret)}><Copy className="size-4" /></Button></div></Field>}
        </div>}
      </Modal>{dialogo}
    </Card>
  );
}
