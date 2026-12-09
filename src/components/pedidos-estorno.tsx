"use client";
// Pedidos de estorno feitos no coletor (aba Histórico). A gestão vê a fila no topo de Movimentos e da Produção e trata na gaveta:
// estornar/cancelar fecham o pedido sozinhos; "Recusar" volta para quem pediu com o porquê; o que se desfaz no Lieto
// (produção lançada, retorno) é marcado "Já estornei no Lieto".
import { useCallback, useEffect, useState } from "react";
import { Undo2 } from "lucide-react";
import { Button, inputCls, useToast } from "@/components/ui";
import { api, fdata, type Row } from "@/lib/client";

const NOME: Record<string, string> = { producao: "Produção", perda: "Perdas", transferencia: "Transferência", transformacao: "Transformação", retorno: "Retorno", kit: "Kit", conferencia: "Conferência" };

export function usePedidosEstorno(tipos: string) {
  const [l, setL] = useState<Row[]>([]);
  const ler = useCallback(() => { if (tipos) api<Row[]>(`estornos/pedidos?tipo=${tipos}`).then(setL).catch(() => setL([])); else setL([]); }, [tipos]);
  useEffect(() => { ler(); }, [ler]);
  return { l, ler };
}

export function FaixaPedidos({ l, abrir }: { l: Row[]; abrir: (p: Row) => void }) {
  if (!l.length) return null;
  return (
    <div className="mt-4 rounded-xl bg-amber-50 p-4 ring-1 ring-amber-200">
      <div className="flex items-center gap-2 text-[15px] font-semibold text-amber-900"><Undo2 className="size-4" />{l.length === 1 ? "1 pedido de estorno do coletor" : `${l.length} pedidos de estorno do coletor`}</div>
      <div className="mt-2 divide-y divide-amber-200">{l.map((p) => (
        <button key={p.id} onClick={() => abrir(p)} className="flex w-full items-start gap-3 py-2 text-left text-[13px] hover:bg-amber-100/60">
          <span className="w-28 shrink-0 text-muted">{NOME[p.tipo]} nº {p.ref}</span>
          <span className="min-w-0 flex-1"><b className="block truncate">{p.resumo}</b><span className="text-amber-900">{p.usuario}: {p.motivo}</span></span>
          <span className="shrink-0 tabular text-muted">{fdata(p.em)}</span>
        </button>))}</div>
    </div>
  );
}

export function PedidoNoDetalhe({ p, manual, mudou }: { p?: Row; manual?: string; mudou: () => void }) {
  const [recusando, setRecusando] = useState(false), [resp, setResp] = useState(""), [oc, setOc] = useState(false), toast = useToast();
  if (!p) return null;
  async function responder(como: "recusar" | "feito") {
    setOc(true);
    try { await api(`estornos/pedidos/${p!.id}/${como}`, { resposta: resp }); toast(como === "recusar" ? "Pedido recusado." : "Pedido marcado como feito."); mudou(); } catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  return (
    <div className="rounded-xl bg-amber-50 p-4 text-sm ring-1 ring-amber-200">
      <b className="text-amber-900">Estorno pedido no coletor</b>
      <p className="mt-1"><b>{p.usuario}</b> · {fdata(p.em)}<br />{p.motivo}</p>
      <p className="mt-2 text-[12px] text-muted">{manual ? `${manual} Depois marque aqui.` : "Estornar ou cancelar fecha o pedido."}</p>
      {recusando ? <div className="mt-3 flex gap-2"><input autoFocus className={inputCls} placeholder="Por que não estornar (quem pediu vai ler)" value={resp} onChange={(e) => setResp(e.target.value)} />
        <Button variant="danger" disabled={!resp.trim()} loading={oc} onClick={() => responder("recusar")}>Recusar</Button></div>
        : <div className="mt-3 flex flex-wrap gap-2">
          {manual && <Button loading={oc} onClick={() => responder("feito")}>Já estornei no Lieto</Button>}
          <Button variant="secondary" disabled={oc} onClick={() => setRecusando(true)}>Recusar pedido</Button>
        </div>}
    </div>
  );
}
