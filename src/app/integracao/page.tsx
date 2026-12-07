"use client";
// Gestão: pedidos que chegaram pela API (/api/v1), vínculos dos códigos do parceiro com o Lieto e as API keys (uma por vendedor).
import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { BuscaProduto } from "@/components/movimentos";
import { Topo, usePode } from "@/components/topo";
import { Abas, Badge, Button, Card, Field, Gaveta, inputCls, Modal, useConfirm, usePaginacao, useToast } from "@/components/ui";
import { api, fdata, frs, type Row } from "@/lib/client";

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
      <Gaveta aberto={sel != null} onClose={() => setSel(null)}>{sel != null && <Detalhe key={sel} id={sel} mudou={ler} />}</Gaveta>
    </Card>
  );
}

function Detalhe({ id, mudou }: { id: number; mudou: () => void }) {
  const toast = useToast(), [p, setP] = useState<Row | null>(null), [motivo, setMotivo] = useState(""), [oc, setOc] = useState(false), { confirmar, dialogo } = useConfirm();
  const [vinc, setVinc] = useState<Row | null>(null), [prods, setProds] = useState<Row[] | null>(null), [conds, setConds] = useState<Row[] | null>(null);
  useEffect(() => { if (vinc?.tipo === "produto" && !prods) api<Row[]>("integracao/produtos").then(setProds).catch((e) => toast(e.message, "erro")); if (vinc?.tipo === "condicao" && !conds) api<Row[]>("integracao/condicoes").then(setConds).catch((e) => toast(e.message, "erro")); }, [vinc, prods, conds, toast]);
  async function salvarVinculo(x: Row) {
    setOc(true);
    try { setP(await api("integracao/vinculos", { pedido: id, ...x })); setVinc(null); toast("Vinculado. Vale para os próximos pedidos desta origem.", "ok"); mudou(); } catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  useEffect(() => { api(`integracao/pedidos/${id}`).then(setP).catch((e) => toast(e.message, "erro")); }, [id, toast]);
  async function acao(a: string, body: Row = {}) {
    setOc(true);
    try { setP(await api(`integracao/pedidos/${id}/${a}`, body)); toast("Feito.", "ok"); mudou(); } catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  const pgI = usePaginacao(((p?.analise?.itens || []) as Row[]), 25, id);
  if (!p) return <p className="p-6 text-sm text-muted">Carregando…</p>;
  const f = p.fatura, an = p.analise, aberto = p.situacao === "RECEBIDO";
  const btnV = (x: Row) => aberto && <Button size="sm" variant="ghost" onClick={() => setVinc(x)}>{x.destino ? "Trocar" : "Vincular"}</Button>;
  return (
    <div className="space-y-4 p-6 text-sm">
      <div><div className="flex items-center gap-2"><Badge v={COR[p.situacao]}>{SIT[p.situacao]}</Badge><span className="text-muted">{p.origem}</span></div>
        <h2 className="mt-2 text-lg font-semibold">Pedido {p.numero}</h2>
        <div className="text-muted">Recebido {fdata(p.recebido_em)}{p.versoes > 1 ? ` · atualizado ${fdata(p.atualizado_em)} (${p.versoes} versões)` : ""}</div></div>
      {f && <div className="rounded-lg bg-brand-50 p-3 text-brand-900"><b>Faturado no Lieto</b> · {fdata(f.data)}{f.valor != null ? ` · ${frs(f.valor)}` : ""}
        {p.nfe ? <div className={"mt-1 " + (p.nfe.cancelada ? "text-rose-700" : "")}><b>NF-e {p.nfe.numero}/{p.nfe.serie}</b> · {p.nfe.emitidaEm} · {frs(p.nfe.valor)}{p.nfe.cancelada ? ` · CANCELADA em ${fdata(p.nfe.cancelada.em)}${p.nfe.cancelada.motivo ? ": " + p.nfe.cancelada.motivo : ""}` : ""}
          <div className="break-all text-[12px]">chave {p.nfe.chave} · protocolo {p.nfe.protocolo}</div></div> : <div className="mt-1 text-[12px]">NF-e ainda não autorizada (ou faturado sem nota).</div>}
        <div className="mt-1 text-[12px]">Último aviso ao parceiro: {p.evento || "pedido.faturado"}{p.envio ? ` · ${ENVIO[p.envio]}` : ""}{p.envio_erro ? `: ${p.envio_erro} (${p.envio_tentativas} tentativas)` : ""}{p.enviado_em ? ` · ${fdata(p.enviado_em)}` : ""}</div></div>}
      {p.situacao === "CANCELADO" && <p className="rounded-lg bg-slate-100 p-3">Cancelado por {p.cancelado_por} em {fdata(p.cancelado_em)}: {p.motivo}</p>}
      {p.numdoc && <p className="rounded-lg bg-brand-50 p-3 text-brand-900">No Lieto: <b>pedido {p.numdoc}</b>, lançado em {fdata(p.lancado_em)}.{p.situacao === "LANCADO" ? " Quando for faturado no Lieto, a nota volta sozinha para o parceiro." : ""}</p>}
      {aberto && (an.faltas.length ? <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Falta vincular: {an.faltas.join(", ")}. Vinculado tudo, o pedido entra sozinho no Lieto.</p>
        : p.erro_lieto ? <div className="rounded-lg bg-rose-50 p-3 text-rose-900">Não entrou no Lieto: {p.erro_lieto}<div className="mt-2"><Button size="sm" loading={oc} onClick={() => acao("lancar")}>Tentar de novo</Button></div></div>
        : <p className="rounded-lg bg-brand-50 p-3 text-brand-900">Tudo vinculado. Lançando no Lieto…</p>)}
      <div className="space-y-1.5">
        <div><span className="text-muted">{p.numdoc ? "Lançado na empresa: " : "Vai ser lançado na empresa: "}</span>{p.empresa ? <b>{p.empresa.codemp}{p.empresa.nome ? ` · ${p.empresa.nome}` : ""}</b> : <span className="text-amber-700">nenhuma: escolha em Sistema › Empresa por rotina › Pedidos da API</span>}</div>
        <div><span className="text-muted">Vendedor (pela chave): </span>{an.vendedor ? <b>{an.vendedor.codven} · {an.vendedor.nome}</b> : <span className="text-amber-700">a chave não tem vendedor do Lieto (crie outra chave)</span>}</div>
        <div><span className="text-muted">Cliente: </span>{an.cliente ? <b>{an.cliente.codcli} · {an.cliente.nome}</b> : <span className="text-amber-700">não cadastrado no Lieto ({an.documento} · {p.dados.cliente?.nome}). Cadastre no Lieto e abra o pedido de novo.</span>}
          {p.erroLieto && <div className="text-[12px] text-rose-700">Não consegui consultar o Lieto: {p.erroLieto}</div>}</div>
        {an.condicao && <div className="flex items-center gap-2"><span className="text-muted">Condição {an.condicao.codigo} → </span>{an.condicao.destino ? <b>{an.condicao.destino} · {an.condicao.nome}</b> : <span className="text-amber-700">sem vínculo</span>}{btnV({ tipo: "condicao", codigo: an.condicao.codigo, destino: an.condicao.destino })}</div>}
      </div>
      <div><div className="mb-1 font-medium">Itens</div>
        <div className="scroll-fino overflow-x-auto rounded-lg border border-line"><table className="w-full text-[12.5px]">
          <thead className="text-left text-muted"><tr className="border-b border-line"><th className="px-2 py-1.5 font-medium">Código deles</th><th className="px-2 py-1.5 font-medium">Qtd</th><th className="px-2 py-1.5 font-medium">Produto no Lieto</th><th /></tr></thead>
          <tbody>{pgI.itens.map((i: Row) => (
            <tr key={i.n} className="border-b border-line last:border-0 align-top">
              <td className="px-2 py-1.5"><b>{i.codigo}</b>{i.unidade ? ` ${i.unidade}` : ""}<div className="text-muted">{i.descricao}</div></td>
              <td className="px-2 py-1.5 tabular">{i.quantidade}{i.destino && i.fator !== 1 ? <div className="text-muted">× {i.fator} = {+(i.quantidade * i.fator).toFixed(4)}</div> : null}</td>
              <td className="px-2 py-1.5">{i.destino ? <>{i.destino} · {i.nome}</> : <span className="text-amber-700">sem vínculo</span>}</td>
              <td className="px-2 py-1.5 text-right">{btnV({ tipo: "produto", codigo: i.codigo, unidade: i.unidade, descricao: i.descricao, destino: i.destino, fator: i.fator })}</td>
            </tr>))}</tbody>
        </table></div>{pgI.controles}</div>
      <details><summary className="cursor-pointer font-medium">Dados recebidos (JSON)</summary><pre className="scroll-fino mt-1 max-h-[50vh] overflow-auto rounded-lg bg-slate-900 p-3 text-[12px] text-slate-100">{JSON.stringify(p.dados, null, 2)}</pre></details>
      {p.situacao === "RECEBIDO" && <Field label="Motivo (para cancelar)"><input className={inputCls} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Field>}
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" loading={oc} disabled={p.situacao !== "RECEBIDO" || !motivo.trim()} onClick={async () => { if (await confirmar({ titulo: "Cancelar pedido?", texto: `Pedido ${p.numero}`, perigo: true })) acao("cancelar", { motivo }); }}>Cancelar</Button>
        {p.situacao === "FATURADO" && p.webhook && <Button variant="secondary" loading={oc} onClick={() => acao("reenviar")}>Reenviar ao parceiro</Button>}
      </div>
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
    if (!(await confirmar({ titulo: "Remover vínculo?", texto: `${v.origem}: ${v.codigo} → ${v.destino}. Os pedidos abertos com esse código voltam a ficar pendentes.`, perigo: true }))) return;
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
