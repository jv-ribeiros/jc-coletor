"use client";
// Sistema › Inventário: por empresa, se o saldo congelado desconta o pedido em separação ou conferido e não faturado.
// Independe do PCP da conferência (que só decide quem espera a liberação para separar).
import { useEffect, useState } from "react";
import { Button, Card, cx, useToast } from "@/components/ui";
import { api, type Row } from "@/lib/client";

const igual = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));
export function InventarioSistema({ admin }: { admin: boolean }) {
  const [salvo, setSalvo] = useState<Row | null>(null), [sep, setSep] = useState<number[]>([]), [erro, setErro] = useState(""), [oc, setOc] = useState(false), toast = useToast();
  const por = (r: Row) => { setSalvo(r); setSep(r.separados || []); };
  useEffect(() => { api("sistema/inventario").then(por).catch((e) => setErro((e as Error).message)); }, []);
  async function salvar() { setOc(true); try { por(await api("sistema/inventario", { separados: sep })); toast("Inventário salvo."); } catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); } }
  const mudou = !!salvo && !igual(sep, salvo.separados || []);
  return (
    <Card className="mt-4 p-5">
      <h2 className="font-semibold">Inventário</h2>
      <p className="mt-1 text-sm text-muted">Vale para os próximos inventários (e os programados que ainda não começaram). Os já abertos continuam com o saldo que congelaram.</p>
      {erro && <p className="mt-3 bg-rose-50 p-3 text-sm text-rose-800">{erro}</p>}
      <h3 className="mt-4 font-semibold">Pedido separado e não faturado</h3>
      <p className="mt-1 text-sm text-muted">Ligado: ao congelar o saldo de hoje, tira do saldo esperado os pedidos ainda sem faturar que já começaram a ser separados (data de separação no Lieto, conferidos ou em separação no coletor), de todas as empresas, porque já saíram da prateleira e ninguém conta. Não tem relação com a liberação pelo PCP da conferência.</p>
      {salvo && <div className="mt-2">{(salvo.empresas as Row[]).map((e) => { const on = sep.includes(e.codemp); return (
        <label key={e.codemp} className="flex items-center gap-3 border-b border-line py-3 text-sm">
          <span className="flex-1"><b>{e.codemp} · {e.nomemp}</b><span className="block text-muted">{on ? "O saldo congelado já vem sem o que está separado ou conferido e não faturado." : "O saldo congelado é o do Lieto, com os pedidos separados ainda dentro."}</span></span>
          <span className="text-[12.5px] font-semibold text-muted">Desconta separados</span>
          <input type="checkbox" className="peer sr-only" disabled={!admin} checked={on} onChange={(x) => setSep(x.target.checked ? [...sep, e.codemp] : sep.filter((y) => y !== e.codemp))} />
          <span aria-hidden className={cx("relative h-[22px] w-[38px] shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500", on ? "bg-brand-700" : "bg-slate-300", !admin && "opacity-60")}><i className={cx("absolute top-[3px] h-4 w-4 rounded-full bg-white transition-all", on ? "left-[19px]" : "left-[3px]")} /></span>
        </label>); })}</div>}
      <div className="mt-3">{admin ? <Button loading={oc} disabled={!salvo || !mudou} onClick={salvar}>Salvar</Button> : <p className="text-[12px] text-muted">Só administradores alteram.</p>}</div>
    </Card>
  );
}
