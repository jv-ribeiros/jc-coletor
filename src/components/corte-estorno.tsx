"use client";
// Gestão › Conferência: corte ao encerrar com divergência e estorno da conferência terminada
// (design/pages/conferencia-corte-estorno_v1.html, aprovado em 09/12/2026).
import { useEffect, useState } from "react";
import { Button, Card, Modal, inputCls, useToast } from "@/components/ui";
import { api, fdata, fq, frs, type Row } from "@/lib/client";

const OUTRO = "Outro…";
const th = "whitespace-nowrap px-3 py-2 font-medium", td = "whitespace-nowrap px-3 py-2", tdn = td + " text-right tabular";

// ---------- corte ----------
export function DialogoCorte({ id, aberto, fechar, feito, obs }: { id: number; aberto: boolean; fechar: () => void; feito: () => void; obs: string }) {
  const [p, setP] = useState<Row | null>(null), [erro, setErro] = useState(""), [mot, setMot] = useState<Record<string, string>>({}), [outro, setOutro] = useState<Record<string, string>>({});
  const [conf, setConf] = useState(""), [oc, setOc] = useState(false), toast = useToast();
  useEffect(() => {
    if (!aberto) return;
    setP(null); setErro(""); setConf("");
    api<Row>(`conferencia/${id}/corte`).then((x) => { setP(x); setMot(Object.fromEntries((x.linhas as Row[]).map((l) => [l.codpro, x.motivos[0]]))); }).catch((e) => setErro((e as Error).message));
  }, [aberto, id]);
  const linhas = (p?.linhas || []) as Row[], corta = linhas.length > 0;
  const motivoDe = (c: string) => (mot[c] === OUTRO ? `Outro: ${(outro[c] || "").trim()}` : mot[c]);
  const falta = linhas.find((l) => mot[l.codpro] === OUTRO && !(outro[l.codpro] || "").trim());
  async function confirmar() {
    setOc(true);
    try { await api(`conferencia/${id}/encerrar`, { obs, cortes: Object.fromEntries(linhas.map((l) => [l.codpro, motivoDe(l.codpro)])) }); toast(corta ? "Encerrada e cortada no Lieto." : "Encerrada."); feito(); }
    catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  return (
    <Modal aberto={aberto} onClose={fechar} largura="max-w-5xl" titulo={`Encerrar com divergência${corta ? " e cortar" : ""} o pedido ${p?.pedido ?? ""}`}
      descricao={p?.faturado ? "Pedido já faturado: encerra sem cortar (a nota já saiu)." : corta ? "Cada produto que veio a menos sai do pedido no Lieto. O pedido de antes fica no histórico de alterações do Lieto, com o motivo." : undefined}
      rodape={<><span className="mr-auto text-[13px] text-muted">{corta && <>Digite <b>CORTAR</b>: <input className={inputCls + " !inline-block !h-8 !w-28"} value={conf} onChange={(e) => setConf(e.target.value)} /></>}</span>
        <Button variant="secondary" onClick={fechar}>Voltar</Button>
        <Button variant="dark" loading={oc} disabled={!p || (corta && (conf.trim().toUpperCase() !== "CORTAR" || !!falta))} title={falta ? `Escreva o motivo de ${falta.nompro}` : ""} onClick={confirmar}>{corta ? "Encerrar e cortar no Lieto" : "Encerrar"}</Button></>}>
      {erro ? <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{erro}</p> : !p ? <p className="text-sm text-muted">Calculando o corte…</p> : <div className="space-y-4">
        {corta && <div className="max-h-[42vh] overflow-auto rounded-xl ring-1 ring-line"><table className="w-full text-[13px]">
          <thead className="sticky top-0 bg-white text-left text-[12px] text-muted"><tr className="border-b border-line"><th className={th}>Código</th><th className={th}>Produto</th><th className={th}>Un</th><th className={th + " text-right"}>Pedido</th><th className={th + " text-right"}>Fica</th><th className={th + " text-right"}>Corta</th><th className={th + " text-right"}>Valor</th><th className={th}>Motivo do corte</th></tr></thead>
          <tbody>{linhas.map((l) => <tr key={l.numide} className="border-b border-line last:border-0">
            <td className={td + " tabular"}>{l.codpro}</td><td className={td + " max-w-[300px] truncate"} title={l.nompro}>{l.nompro}</td><td className={td}>{l.unipro}</td>
            <td className={tdn}>{fq(l.antes)}</td><td className={tdn}>{l.depois ? fq(l.depois) : "—"}</td><td className={tdn + " font-semibold text-rose-700"}>−{fq(l.antes - l.depois)}{!l.depois && <span className="ml-1 text-[11px] font-normal">sai do pedido</span>}</td>
            <td className={tdn}>{frs((l.antes - l.depois) * l.prepro)}</td>
            <td className={td}><select className={inputCls + " !h-8 !w-auto"} value={mot[l.codpro] || ""} onChange={(e) => setMot({ ...mot, [l.codpro]: e.target.value })}>{[...(p.motivos as string[]), OUTRO].map((m) => <option key={m}>{m}</option>)}</select>
              {mot[l.codpro] === OUTRO && <input autoFocus className={inputCls + " ml-2 !inline-block !h-8 !w-48"} placeholder="Qual?" maxLength={40} value={outro[l.codpro] || ""} onChange={(e) => setOutro({ ...outro, [l.codpro]: e.target.value })} />}</td></tr>)}</tbody></table></div>}
        {(p.amais as Row[]).length > 0 && <p className="rounded-lg bg-sky-50 p-3 text-[13px] text-sky-900"><b>Veio a mais (não entra no pedido, separe e devolva ao estoque):</b> {(p.amais as Row[]).map((x) => `${x.nompro} +${fq(x.conferido - x.qtd)}`).join(" · ")}</p>}
        {corta && <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[["Total do pedido", frs(p.total[0]), frs(p.total[1])], ["Peso bruto", `${fq(p.pesbru[0])} kg`, `${fq(p.pesbru[1])} kg`], [`Parcelas (${p.parcelas.length})`, (p.parcelas as Row[]).map((x) => frs(x.antes)).join(" + ") || "—", (p.parcelas as Row[]).map((x) => frs(x.depois)).join(" + ") || "—"], ["Itens", p.itens[0], p.itens[1]]].map(([t, a, b]) => (
          <div key={String(t)} className="rounded-xl border border-line px-3 py-2"><span className="block text-[12px] text-muted">{t}</span><span className="text-[13px] text-muted line-through">{a}</span> <b className="tabular">{b}</b></div>))}</div>}
        {!corta && !p.faturado && <p className="text-sm text-muted">Nada veio a menos: encerra sem corte.</p>}
      </div>}
    </Modal>
  );
}

export function CorteFeito({ corte }: { corte: Row }) {
  const ls = corte.linhas as Row[];
  return (
    <div className="rounded-xl bg-amber-50 p-3 text-[13px] ring-1 ring-amber-200">
      <b className="text-amber-900">Corte no Lieto:</b> {ls.length} produto(s), {frs(corte.total[0] - corte.total[1])} a menos (de {frs(corte.total[0])} para {frs(corte.total[1])}). O pedido de antes está no histórico de alterações do Lieto.
      <table className="mt-2 w-full"><tbody>{ls.map((l) => <tr key={l.numide} className="border-t border-amber-200"><td className="py-1.5 pr-2">{l.nompro}</td><td className="text-right tabular">{fq(l.antes)} → {l.depois ? fq(l.depois) : "sai"}</td><td className="pl-3 text-amber-900">{l.motivo}</td></tr>)}</tbody></table>
    </div>
  );
}

// ---------- estorno ----------
const dt = (s?: string | null) => (s ? fdata(s) : "vazio");
export function DialogoEstorno({ id, aberto, fechar, feito }: { id: number; aberto: boolean; fechar: () => void; feito: () => void }) {
  const [d, setD] = useState<Row | null>(null), [erro, setErro] = useState(""), [motivo, setMotivo] = useState(""), [depois, setDepois] = useState<"reabrir" | "fila">("reabrir");
  const [conf, setConf] = useState(""), [oc, setOc] = useState(false), toast = useToast();
  useEffect(() => { if (!aberto) return; setD(null); setErro(""); setConf(""); api<Row>(`conferencia/${id}/estorno`).then((x) => { setD(x); if (!x.podeReabrir) setDepois("fila"); }).catch((e) => setErro((e as Error).message)); }, [aberto, id]);
  const bl = (d?.pedidos as Row[] | undefined)?.find((x) => x.bloqueio);
  async function confirmar() {
    setOc(true);
    try { const r = await api(`conferencia/${id}/estornar`, { motivo, depois }); toast(depois === "reabrir" ? "Estornada e reaberta." : "Estornada: o pedido voltou para a fila."); if ((r.estorno as string[])?.some((x) => x.includes("NÃO"))) toast((r.estorno as string[]).join(" · "), "erro"); feito(); }
    catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  const linha = (t: string, a: React.ReactNode, b: React.ReactNode) => <tr className="border-b border-line"><td className="py-1.5 pr-3 text-muted">{t}</td><td className="pr-3">{a}</td><td className="font-semibold">{b}</td></tr>;
  return (
    <Modal aberto={aberto} onClose={fechar} largura="max-w-4xl" titulo="Estornar a conferência" descricao="Apaga a conferência no Lieto, devolve o PCP ao que era antes e desfaz o corte."
      rodape={<><span className="mr-auto text-[13px] text-muted">Digite <b>ESTORNAR</b>: <input className={inputCls + " !inline-block !h-8 !w-28"} value={conf} onChange={(e) => setConf(e.target.value)} /></span>
        <Button variant="secondary" onClick={fechar}>Voltar</Button>
        <Button variant="danger" loading={oc} disabled={!d || !!bl || !motivo.trim() || conf.trim().toUpperCase() !== "ESTORNAR"} title={bl ? bl.bloqueio : !motivo.trim() ? "Escreva o motivo" : ""} onClick={confirmar}>{depois === "reabrir" ? "Estornar e reabrir" : "Estornar"}</Button></>}>
      {erro ? <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{erro}</p> : !d ? <p className="text-sm text-muted">Conferindo no Lieto…</p> : <div className="space-y-4 text-[13px]">
        {(d.pedidos as Row[]).map((x) => <div key={x.pedido}>
          <b className="text-[14px]">Pedido {x.pedido} · conferência nº {x.numConf} no Lieto</b>
          {x.bloqueio ? <p className="mt-1 rounded-lg bg-rose-50 p-3 text-rose-800"><b>Não dá para estornar:</b> {x.bloqueio}</p> : <table className="mt-1 w-full"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line"><th className="py-1.5"></th><th>Agora</th><th>Volta para</th></tr></thead><tbody>
            {linha("Conferência no Lieto", `nº ${x.numConf}`, "excluída")}
            {linha("PCP · Separado em", dt(x.agora.datsep), depois === "fila" && x.sepFila ? "vazio" : dt(x.volta.datsep))}
            {linha("PCP · Conferido em", dt(x.agora.datcon), dt(x.volta.datcon))}
            {linha("PCP · Data ADI", dt(x.agora.datadi), dt(x.volta.datadi))}
            {linha("Volumes", fq(x.agora.qntvol), `${fq(x.volta.qntvol)} (adesivos já impressos continuam colados)`)}
            {x.corte && linha("Corte", `${x.corte.linhas.length} produto(s) · ${frs(x.corte.total[1])}`, x.corte.desfaz ? `desfeito: ${(x.corte.linhas as Row[]).map((l) => `${l.nompro.slice(0, 22)} ${fq(l.antes)}`).join(", ")} · ${frs(x.corte.total[0])}` : <span className="text-amber-800">não é desfeito: {x.corteAviso}</span>)}
            {linha("Observação interna", "fica", "+ ESTORNO DA CONFERENCIA, com o motivo")}
          </tbody></table>}
        </div>)}
        <div><b className="text-[14px]">Depois do estorno</b>
          {[["reabrir", "Reabrir com o que foi contado", d.podeReabrir ? "Volta para quem conferiu, com as contagens: corrige só o produto errado e conclui de novo." : d.outra], ["fila", "Devolver à fila", "As contagens são descartadas; quem pegar o pedido confere tudo de novo."]].map(([k, t, s]) => (
            <label key={k} className={"mt-2 flex cursor-pointer items-start gap-3 rounded-xl border p-3 " + (depois === k ? "border-ink bg-slate-50" : "border-line")}>
              <input type="radio" className="mt-1" disabled={k === "reabrir" && !d.podeReabrir} checked={depois === k} onChange={() => setDepois(k as "reabrir" | "fila")} /><span><b>{t}</b><span className="block text-muted">{s}</span></span></label>))}</div>
        <label className="block">Motivo do estorno (obrigatório)<textarea className={inputCls + " mt-1 !h-16 py-2"} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: conferente bipou a farinha no lugar da farofa" /></label>
      </div>}
    </Modal>
  );
}

// ---------- Sistema › motivos de corte ----------
export function MotivosCorte({ pode }: { pode: boolean }) {
  const [l, setL] = useState<string[] | null>(null), [novo, setNovo] = useState(""), [oc, setOc] = useState(false), toast = useToast();
  useEffect(() => { api<string[]>("conferencia/motivos-corte").then(setL).catch(() => setL([])); }, []);
  async function salvar(x: string[]) { setOc(true); try { setL(await api<string[]>("conferencia/motivos-corte", { motivos: x })); setNovo(""); toast("Motivos salvos."); } catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); } }
  return (
    <Card className="mt-4 p-5">
      <h2 className="font-semibold">Motivos de corte</h2>
      <p className="mt-1 text-sm text-muted">Escolhidos por produto ao encerrar a conferência com divergência. &quot;Outro&quot; sempre existe e pede o texto na hora.</p>
      <ul className="mt-3 divide-y divide-line text-sm">{(l || []).map((m, k) => <li key={m} className="flex items-center justify-between py-2"><span>{m}{k === 0 && <span className="ml-2 text-[12px] text-muted">padrão</span>}</span>
        {pode && <button className="text-[13px] text-rose-700 hover:underline disabled:opacity-40" disabled={oc || l!.length < 2} onClick={() => salvar(l!.filter((y) => y !== m))}>remover</button>}</li>)}</ul>
      {pode ? <div className="mt-2 flex gap-2"><input className={inputCls} placeholder="Novo motivo" maxLength={40} value={novo} onChange={(e) => setNovo(e.target.value)} /><Button loading={oc} disabled={!novo.trim()} onClick={() => salvar([...(l || []), novo])}>Incluir</Button></div>
        : <p className="mt-2 text-[12px] text-muted">Só quem tem a gestão da conferência altera.</p>}
    </Card>
  );
}
