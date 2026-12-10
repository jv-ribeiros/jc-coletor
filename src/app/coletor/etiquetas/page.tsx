"use client";
// Coletor › Etiquetas: imprimir avulso. Desenho: design/pages/etiquetas-avulsas_v2.html.
//   Volume       adesivo do pedido na Zebra (o mesmo do fim da conferência), todos ou só os volumes escolhidos.
//   Produção     escolhe o apontamento (últimos 7 dias, de todos) → folhas dos paletes em meia A4.
//   Recebimento  escolhe o recebimento terminado e o produto (por validade/lote) → folhas dos paletes em meia A4.
// Cada caminho segue a liberação do módulo de origem; sem ela, esmaece com o motivo.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ChevronRight, Factory, PackageCheck, Printer, Search, Tags, TriangleAlert, Warehouse } from "lucide-react";
import { Esqueleto, Tela } from "@/components/coletor";
import { usePode } from "@/components/topo";
import { cx } from "@/components/ui";
import { api, fdata, fq, type Row } from "@/lib/client";

export default function Pagina() { return <Suspense><Etiquetas /></Suspense>; }

const ABAS: Record<string, string> = { volume: "Volume", producao: "Produção", recebimento: "Recebimento" };

function Etiquetas() {
  const aba = useSearchParams().get("aba") || "", router = useRouter(), pode = usePode();
  const ir = (a: string) => router.push(a ? `/coletor/etiquetas?aba=${a}` : "/coletor/etiquetas");
  const lista = () => (window.history.length > 2 ? router.back() : router.replace("/coletor/etiquetas"));
  const ok = { volume: pode(["conferencia", "conferencia_gestao"]), producao: pode(["producao", "producao_gestao"]), recebimento: pode(["recebimento", "recebimento_gestao"]) };

  if (aba === "volume") return <Tela titulo="Volume" sub="Adesivo do pedido na Zebra" voltar={lista}><Volume /></Tela>;
  if (aba === "producao") return <Tela titulo="Produção" sub="Escolha o apontamento" voltar={lista}><Producao /></Tela>;
  if (aba === "recebimento") return <Tela titulo="Recebimento" sub="Escolha o recebimento" voltar={lista}><Recebimento /></Tela>;
  const op = (k: keyof typeof ok, Ic: typeof Tags, sub: string, motivo: string) => (
    <button key={k} className="linha" disabled={!ok[k]} onClick={() => ir(k)}>
      <Ic className="size-8 shrink-0" strokeWidth={1.8} /><div><b>{ABAS[k]}</b><small>{ok[k] ? sub : motivo}</small></div><ChevronRight />
    </button>);
  return (
    <Tela titulo="Etiquetas" sub="Imprimir avulso">
      {op("volume", Tags, "Adesivo do pedido na Zebra · todos ou alguns", "Precisa da liberação da Conferência")}
      {op("producao", Factory, "Folhas dos paletes do apontamento", "Precisa da liberação da Produção")}
      {op("recebimento", PackageCheck, "Folhas dos paletes do que chegou", "Precisa da liberação do Recebimento")}
      {/* armazenamento avulso: qualquer produto, sem produção nem recebimento por trás; mesma liberação da impressão de palete */}
      <button className="linha" disabled={!ok.producao && !ok.recebimento} onClick={() => router.push("/coletor/etiquetas/avulso")}>
        <Warehouse className="size-8 shrink-0" strokeWidth={1.8} /><div><b>Armazenamento avulso</b><small>{ok.producao || ok.recebimento ? "Palete de qualquer produto · escolha e imprima" : "Precisa da liberação da Produção ou do Recebimento"}</small></div><ChevronRight />
      </button>
    </Tela>
  );
}

// busca com espera: só pergunta ao servidor quando a pessoa para de digitar
function useBusca<T>(url: (q: string) => string | null) {
  const [q, setQ] = useState(""), [d, setD] = useState<T | null>(null), [erro, setErro] = useState("");
  useEffect(() => {
    const u = url(q.trim()); if (!u) return;
    let vivo = true;
    const t = setTimeout(() => api<T>(u).then((r) => { if (vivo) { setD(r); setErro(""); } }).catch((e) => vivo && setErro((e as Error).message)), q ? 350 : 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  return { q, setQ, d, erro };
}

function Campo({ valor, mudar, dica, numerico }: { valor: string; mudar: (v: string) => void; dica: string; numerico?: boolean }) {
  return <label className="campo-ic"><Search /><input value={valor} onChange={(e) => mudar(e.target.value)} placeholder={dica} inputMode={numerico ? "numeric" : "search"} autoComplete="off" /></label>;
}

// ---------- Volume ----------
function Volume() {
  const [num, setNum] = useState(""), [p, setP] = useState<Row | null>(null), [erro, setErro] = useState(""), [oc, setOc] = useState(false);
  const [esc, setEsc] = useState<number[] | null>(null), [r, setR] = useState<Row | null>(null), [tot, setTot] = useState(1);
  async function ver() {
    const n = Number(num.replace(/\D/g, "")); if (!n) return;
    setOc(true); setErro(""); setP(null); setR(null); setEsc(null);
    try { const x = await api<Row>(`etiquetas/volume/${n}`); setP(x); setTot(Math.max(1, Number(x.volumes) || 1)); } catch (e) { setErro((e as Error).message); } finally { setOc(false); }
  }
  async function imprimir(volumes?: number[]) {
    setOc(true);
    try { const x = await api("conferencia/adesivos", { pedidos: [p!.pedido], volumes, total }); setR(x); setEsc(null); if (x.ok && !x.avisoVolumes) setP((y) => y && { ...y, volumes: total }); } catch (e) { setR({ ok: false, erro: (e as Error).message }); } finally { setOc(false); }
  }
  // a quantidade de volumes vem do Lieto; trocar aqui e imprimir grava a nova quantidade no pedido (mesmo com a conferência aberta)
  const total = tot, doLieto = Number(p?.volumes) || 0;
  const mudarTot = (n: number) => { setTot(Math.min(999, Math.max(1, n))); setEsc(null); setR(null); };
  return <>
    <form onSubmit={(e) => { e.preventDefault(); ver(); }} className="space-y-3">
      <Campo valor={num} mudar={(v) => { setNum(v.replace(/\D/g, "")); setP(null); setR(null); setErro(""); }} dica="Nº do pedido" numerico />
      {!p && <button className="bt1" disabled={!num || oc}>{oc ? "Procurando…" : "Ver o pedido"}</button>}
    </form>
    {erro && <div className="aviso-a">{erro}</div>}
    {p && <>
      <div className="im"><div><Printer /><div><b>{p.cliente}</b><small>{p.cidade} · {doLieto ? `${doLieto} ${doLieto === 1 ? "volume" : "volumes"} no Lieto` : "sem volumes no Lieto"}</small></div></div>
        <small>Sai na {p.impressora || "impressora do adesivo (escolha em Sistema › Impressoras)"}</small></div>
      <div className="secao">Quantos volumes</div>
      <div className="vs" style={{ gridTemplateColumns: "1fr 1.3fr 1fr" }}>
        <button disabled={total <= 1} onClick={() => mudarTot(total - 1)} aria-label="Menos um">−</button>
        <input className="text-center text-[26px] font-bold rounded-[18px] bg-white" inputMode="numeric" value={total} onFocus={(e) => e.target.select()} onChange={(e) => mudarTot(Number(e.target.value.replace(/\D/g, "")) || 1)} />
        <button onClick={() => mudarTot(total + 1)} aria-label="Mais um">+</button>
      </div>
      {total !== doLieto && <small className="block px-1 text-[14px] text-[var(--color-muted)]">{doLieto ? `No Lieto são ${doLieto}.` : ""} Ao imprimir, o pedido passa a ter {total} {total === 1 ? "volume" : "volumes"} no Lieto.</small>}
      {r && (r.ok
        ? <div className="im sa"><div><Printer /><div><b>{r.n} {r.n === 1 ? "adesivo enviado" : "adesivos enviados"}</b><small>{r.impressora}{r.avisoVolumes ? "" : ` · ${total} ${total === 1 ? "volume registrado" : "volumes registrados"} no pedido`}</small></div></div>{r.avisoVolumes && <small className="text-[#7a5200]">Os volumes não foram gravados no Lieto: {r.avisoVolumes}</small>}</div>
        : <div className="im am"><div><TriangleAlert /><div><b>Os adesivos não saíram</b><small>{r.erro}</small></div></div></div>)}
      {esc ? <>
        <div className="secao">Toque nos volumes</div>
        <div className="vs">{Array.from({ length: total }, (_, k) => k + 1).map((v) => <button key={v} className={cx(esc.includes(v) && "on")} onClick={() => setEsc((x) => (x!.includes(v) ? x!.filter((y) => y !== v) : [...x!, v]))}>{v}/{total}</button>)}</div>
        <button className="bt1" disabled={!esc.length || oc} onClick={() => imprimir([...esc].sort((a, b) => a - b))}>{oc ? "Enviando…" : esc.length ? `Imprimir ${esc.length} ${esc.length === 1 ? "adesivo" : "adesivos"}` : "Escolha os volumes"}</button>
        <button className="bt2 w-full" onClick={() => setEsc(null)}>Voltar</button>
      </> : <>
        <button className="bt1" disabled={oc} onClick={() => imprimir()}>{oc ? "Enviando…" : r && !r.ok ? "Tentar de novo" : total === 1 ? "Imprimir o adesivo" : `Todos os ${total}`}</button>
        {total > 1 && <button className="bt2 w-full" onClick={() => setEsc([])}>Só alguns</button>}
      </>}
    </>}
  </>;
}

// ---------- Produção ----------
function Producao() {
  const b = useBusca<Row[]>((q) => `etiquetas/producoes?q=${encodeURIComponent(q)}`);
  return <>
    <Campo valor={b.q} mudar={b.setQ} dica="Produto, código, nº ou lote" />
    {b.erro && <div className="aviso-a">{b.erro}</div>}
    {!b.d && !b.erro ? <Esqueleto n={4} /> : b.d && !b.d.length ? <div className="vazio"><b>Nenhum apontamento</b>{b.q ? "A busca não achou nada." : "Nada apontado nos últimos 7 dias."}</div>
      : b.d?.map((p) => (
        <Link key={p.id} href={`/coletor/producao/${p.id}/paletes`} className="linha">
          <div><b>{p.nompro}</b><small>{fq(p.qtd)} {p.unipro}{p.lote ? ` · lote ${p.lote}` : ""} · {fdata(p.criado_em).slice(0, 5)} {String(p.criado_em).slice(11, 16)} · {p.usuario}</small></div><ChevronRight />
        </Link>))}
  </>;
}

// ---------- Recebimento ----------
function Recebimento() {
  // ?rec=: o recebimento aberto fica no endereço, para voltar da impressão na lista de produtos dele (e vir direto do fim do recebimento)
  const rec = Number(useSearchParams().get("rec") || 0), b = useBusca<Row[]>((q) => `etiquetas/recebimentos?q=${encodeURIComponent(q)}`), [sel, setSelEstado] = useState<Row | null>(rec ? { id: rec } : null), [g, setG] = useState<Row | null>(null), [erro, setErro] = useState("");
  const setSel = (r: Row | null) => { setSelEstado(r); window.history.replaceState(null, "", `/coletor/etiquetas?aba=recebimento${r ? `&rec=${r.id}` : ""}`); };
  useEffect(() => { setG(null); setErro(""); if (sel) api<Row>(`etiquetas/recebimento/${sel.id}`).then(setG).catch((e) => setErro((e as Error).message)); }, [sel]);
  if (sel) return <>
    <button className="linha" onClick={() => setSel(null)}><div><b>Pedido {(g || sel).pedido}</b><small>{(g || sel).fornecedor}{(g || sel).nota ? ` · NF ${(g || sel).nota}` : ""} · trocar</small></div></button>
    {erro && <div className="aviso-a">{erro}</div>}
    <div className="secao">Escolha o produto</div>
    {!g && !erro ? <Esqueleto n={3} /> : g?.grupos?.map((x: Row, k: number) => (
      <Link key={k} href={`/coletor/etiquetas/recebimento/${sel.id}/${k}`} className="linha">
        <span className="codp m">{x.codpro}</span>
        <div><b>{x.nompro}</b><small>{x.impresso ? `Já impresso ${x.impresso.em.slice(8, 10)}/${x.impresso.em.slice(5, 7)} ${x.impresso.em.slice(11, 16)} · ` : ""}{fq(x.qtd)} {x.unipro} · {x.validade === "sem" ? "sem validade" : x.validade ? `validade ${x.validade.split("-").reverse().join("/")}` : "validade não lida"}{x.lote ? ` · lote ${x.lote}` : ""}</small></div><ChevronRight />
      </Link>))}
  </>;
  return <>
    <Campo valor={b.q} mudar={b.setQ} dica="Pedido, fornecedor ou produto" />
    {b.erro && <div className="aviso-a">{b.erro}</div>}
    {!b.d && !b.erro ? <Esqueleto n={4} /> : b.d && !b.d.length ? <div className="vazio"><b>Nenhum recebimento</b>{b.q ? "A busca não achou nada." : "Nenhum recebimento terminado nos últimos 7 dias."}</div>
      : b.d?.map((r) => (
        <button key={r.id} className="linha" onClick={() => setSel(r)}>
          <div><b>Pedido {r.pedido} · {r.fornecedor}</b><small>{fdata(String(r.em).slice(0, 10))}{r.nota ? ` · NF ${r.nota}` : ""} · {r.produtos} {r.produtos === 1 ? "produto" : "produtos"}</small></div><ChevronRight />
        </button>))}
  </>;
}
