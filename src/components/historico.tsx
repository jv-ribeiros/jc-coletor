"use client";
// Histórico no coletor (design/pages/historico-coletor_v2.html, aprovado em 08/12/2026).
// Barra de baixo "Lançar | Histórico" nas rotinas de lançamento. O histórico é de TODOS que lançaram na rotina (o lançamento em
// dobro quase sempre é de outra pessoa); o seu aparece como "VOCÊ" em azul, sem faixa nem borda.
// No Confirmar, se o mesmo produto já foi lançado hoje na mesma rotina, pergunta antes (não bloqueia: produzir duas vezes é normal).
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, History, RefreshCw, ScanBarcode, Search } from "lucide-react";
import { Cabecalho, campoCol, useVoltarAparelho } from "@/components/coletor";
import { cx, useToast } from "@/components/ui";
import { api, fq, r4, sessao, type Row } from "@/lib/client";

export type TipoH = "producao" | "perda" | "transferencia" | "transformacao" | "retorno" | "kit";
const NOME_T: Record<TipoH, string> = { producao: "Produção", perda: "Perdas", transferencia: "Transferência", transformacao: "Transformação", retorno: "Retorno", kit: "Kit" };
const ST: Record<string, string> = { LANCADA: "Lançado", PENDENTE: "Pendente", ERRO: "Erro", CANCELADA: "Cancelado", ESTORNADA: "Estornado" };
const fora = (x: Row) => x.status === "CANCELADA" || x.status === "ESTORNADA";
const hojeIso = () => new Date().toLocaleDateString("sv-SE");
const quando = (s: string) => {
  const d = s.slice(0, 10), o = new Date(); o.setDate(o.getDate() - 1);
  return `${d === hojeIso() ? "" : d === o.toLocaleDateString("sv-SE") ? "Ontem " : `${s.slice(8, 10)}/${s.slice(5, 7)} `}${s.slice(11, 16)}`;
};
const motivo = (x: Row) => String(x.titulo || "").replace(/^BAIXA\s*-\s*/i, ""); // "BAIXA - PERDA/AVARIA": o "BAIXA" é igual em todos
const eu = (x: Row) => x.codfun === sessao.usuario()?.codfun;
// quantidade da linha: um item, ou a soma quando todos têm a mesma unidade
function qtdDe(x: Row) {
  const l = x.itens as Row[];
  if (l.length === 1) return `${fq(l[0].qtd)} ${l[0].un}`.trim();
  const un = new Set(l.map((i) => i.un));
  return un.size === 1 ? `${fq(r4(l.reduce((s, i) => s + i.qtd, 0)))} ${l[0].un}`.trim() : `${l.length} itens`;
}
function tituloDe(x: Row) {
  const l = x.itens as Row[], nome = l.length === 1 ? l[0].nompro : `${l.length} itens`;
  if (x.tipo === "perda") return `${motivo(x)} · ${nome}`;
  if (x.tipo === "retorno") return x.titulo ? `${x.titulo} · ${nome}` : nome;
  return nome;
}

// ---------- barra de baixo ----------
export function NavHistorico({ aba, mudar, nome = "Lançar", marca }: { aba: "lancar" | "hist"; mudar: (a: "lancar" | "hist") => void; nome?: string; marca?: boolean }) {
  return (
    <nav className="navh">
      <button className={cx(aba === "lancar" && "sel")} onClick={() => mudar("lancar")}><ScanBarcode />{nome}</button>
      <button className={cx(aba === "hist" && "sel")} onClick={() => mudar("hist")}><History />Histórico{marca && <i />}</button>
    </nav>
  );
}

// ---------- lista ----------
export function Historico({ tipo, ativo, lancarMais, extraFicha }: { tipo: TipoH; ativo: boolean; lancarMais?: (x: Row) => void; extraFicha?: (x: Row) => React.ReactNode }) {
  const [dias, setDias] = useState("hoje"), [meus, setMeus] = useState(false), [vista, setVista] = useState<"l" | "p">("l"), [busca, setBusca] = useState("");
  const [d, setD] = useState<Row[] | null>(null), [erro, setErro] = useState(""), [oc, setOc] = useState(false), [sel, setSel] = useState<number | null>(null);
  const ler = useCallback(async () => {
    setOc(true); setErro("");
    try { setD(await api<Row[]>(`coletor/historico/${tipo}?dias=${dias}&meus=${meus ? 1 : 0}`)); } catch (e) { setErro((e as Error).message); setD(null); } finally { setOc(false); }
  }, [tipo, dias, meus]);
  useEffect(() => { if (ativo) ler(); }, [ativo, ler]);
  const b = busca.trim().toUpperCase();
  const f = useMemo(() => (d || []).filter((x) => !b || (x.itens as Row[]).some((i) => `${i.nompro} ${i.codpro}`.toUpperCase().includes(b)) || String(x.titulo).toUpperCase().includes(b)), [d, b]);
  // por produto: soma o que entrou no Lieto; o resto aparece como selo
  const grupos = useMemo(() => {
    const m = new Map<string, Row>();
    for (const x of f) for (const i of x.itens as Row[]) {
      const g = m.get(i.codpro) || { codpro: i.codpro, nompro: i.nompro, un: i.un, qtd: 0, n: 0, quem: new Set<string>(), erro: 0, pend: 0, fora: 0 };
      if (fora(x)) g.fora++; else { g.n++; g.quem.add(eu(x) ? "VOCÊ" : x.usuario); if (x.status === "LANCADA") g.qtd = r4(g.qtd + i.qtd); else if (x.status === "ERRO") g.erro++; else g.pend++; }
      m.set(i.codpro, g);
    }
    return [...m.values()].sort((a, z) => Number(!a.n) - Number(!z.n) || a.nompro.localeCompare(z.nompro));
  }, [f]);
  const x = d?.find((y) => y.id === sel);
  const rot = dias === "hoje" ? `Hoje, ${hojeIso().slice(8, 10)}/${hojeIso().slice(5, 7)}` : dias === "ontem" ? "Ontem" : "Últimos 7 dias";
  return (
    <>
      <div className="chips">
        {[["hoje", "Hoje"], ["ontem", "Ontem"], ["7", "7 dias"]].map(([k, n]) => <button key={k} className={cx(dias === k && "sel")} onClick={() => setDias(k)}>{n}</button>)}
        <button className={cx("ml-auto", meus && "sel")} onClick={() => setMeus(!meus)}>Só meus</button>
      </div>
      <div className="abas2"><button className={cx(vista === "l" && "sel")} onClick={() => setVista("l")}>Lançamentos</button><button className={cx(vista === "p" && "sel")} onClick={() => setVista("p")}>Por produto</button></div>
      <div className="relative"><Search className="absolute left-3.5 top-3.5 size-5 text-muted" /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar produto" className={campoCol + " !h-12 rounded-2xl !border-0 !pl-11"} /></div>
      {erro ? <div className="aviso-e"><b className="block text-[18px]">Não foi possível carregar</b>{erro}. Antes de lançar de novo, confira quando a rede voltar.<button className="bt2 mt-3 w-full !min-h-[56px] !bg-white" onClick={ler}>Tentar de novo</button></div>
        : !d ? <p className="py-6 text-center text-muted">Carregando…</p>
        : !f.length ? <div className="vazio"><b>{b ? `Nada de "${busca.trim()}"` : dias === "hoje" ? "Nada lançado hoje" : "Nada lançado no período"}</b>{b ? <button className="mt-2 font-semibold text-brand-800 underline" onClick={() => setBusca("")}>Limpar a busca</button> : `Os lançamentos de ${NOME_T[tipo].toLowerCase()} aparecem aqui, de ${meus ? "você" : "todos que lançaram"}.`}</div>
        : <>
          <div className="secao flex justify-between !text-[14px]"><span>{vista === "l" ? rot : `Total por produto · ${rot.toLowerCase()}`}</span><span className="flex items-center gap-2">{vista === "l" ? `${f.length} lançamento${f.length > 1 ? "s" : ""}` : `${grupos.length} produto${grupos.length > 1 ? "s" : ""}`}<button onClick={ler} aria-label="Atualizar" className={cx(oc && "animate-spin")}><RefreshCw className="size-4" /></button></span></div>
          {vista === "l" ? f.map((y) => (
            <button key={y.id} className={cx("hi", fora(y) && "cn")} onClick={() => setSel(y.id)}>
              <div className="a"><b>{tituloDe(y)}</b><span className="q">{qtdDe(y)}</span></div>
              <div className="b"><span>{quando(y.criado_em)} · <span className={cx(eu(y) && "u")}>{eu(y) ? "VOCÊ" : y.usuario}</span>{y.numide ? ` · Lieto ${fq(y.numide)}` : y.tipo === "transferencia" ? ` · ${y.titulo}` : ""}</span>
                {y.estornoPedido?.situacao === "PENDENTE" && <span className="st PENDENTE">Estorno pedido</span>}<span className={cx("st", y.status)}>{ST[y.status]}</span></div>
            </button>))
          : grupos.map((g) => (
            <button key={g.codpro} className={cx("hi", !g.n && "cn")} onClick={() => { setBusca(g.nompro); setVista("l"); }}>
              <div className="a"><b>{g.nompro}</b><span className="q">{g.n ? `${fq(g.qtd)} ${g.un}`.trim() : "—"}</span></div>
              <div className="b"><span>{g.n ? `${g.n} lançamento${g.n > 1 ? "s" : ""} · ${[...g.quem].join(" e ")}` : "Cancelado ou estornado · não conta no total"}</span>
                {g.n > 1 && <span className="st PENDENTE">{g.n}×</span>}{g.erro > 0 && <span className="st ERRO">Erro</span>}{g.pend > 0 && <span className="st PENDENTE">Pendente</span>}</div>
            </button>))}
        </>}
      {x && <Ficha x={x} todos={d || []} fechar={() => setSel(null)} mudou={ler} lancarMais={lancarMais && ((y) => { setSel(null); lancarMais(y); })} extra={extraFicha?.(x)} />}
    </>
  );
}

// ---------- ficha ----------
function Ficha({ x, todos, fechar, mudou, lancarMais, extra }: { x: Row; todos: Row[]; fechar: () => void; mudou: () => void; lancarMais?: (x: Row) => void; extra?: React.ReactNode }) {
  const [pedir, setPedir] = useState(false), pe = x.estornoPedido as Row | null, aberto = pe?.situacao === "PENDENTE", volta = useVoltarAparelho(fechar);
  const cods = new Set((x.itens as Row[]).map((i) => i.codpro));
  const outros = todos.filter((y) => y.id !== x.id && !fora(y) && y.criado_em.slice(0, 10) === x.criado_em.slice(0, 10) && (y.itens as Row[]).some((i) => cods.has(i.codpro)));
  const motivoNao = fora(x) ? "Este lançamento já foi cancelado ou estornado." : aberto ? "Já há um pedido de estorno aguardando a gestão." : "";
  return (
    <div className="fixed inset-0 z-40 mx-auto flex max-w-[560px] flex-col bg-canvas">
      <Cabecalho titulo="Lançamento" sub={`${NOME_T[x.tipo as TipoH]} · ${x.criado_em.slice(8, 10)}/${x.criado_em.slice(5, 7)} ${x.criado_em.slice(11, 16)}`} esq={<button onClick={volta} className="ic" aria-label="Voltar"><ChevronLeft /></button>} />
      <main className="corpo">
        <div className="cx">
          {x.tipo === "perda" && <h3>Motivo: {motivo(x)}</h3>}
          {x.tipo === "transferencia" && <h3>{x.titulo}</h3>}
          {x.tipo === "retorno" && x.titulo && <h3>{x.titulo}</h3>}
          {(x.itens as Row[]).map((i, k) => <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line py-2 last:border-0"><b className="min-w-0 text-[17px] leading-tight">{i.nompro}</b><b className="shrink-0 text-[18px] tabular">{fq(i.qtd)} {i.un}</b></div>)}
          {(x.saem as Row[]).length > 0 && <><h3 className="!mt-3">{x.tipo === "transformacao" ? "Saiu" : x.tipo === "kit" ? "Itens que saíram" : "Também"}</h3>
            {(x.saem as Row[]).map((i, k) => <div key={k} className="flex items-baseline justify-between gap-3 py-1 text-[15px]"><span className="min-w-0">{i.nompro}</span><span className="shrink-0 tabular">{fq(i.qtd)} {i.un}</span></div>)}</>}
          <div className="kv">
            {x.lote && <><span>Lote</span><b>{x.lote}</b></>}
            <span>Lançado por</span><b className={cx(eu(x) && "text-[#2a4a8a]")}>{eu(x) ? "VOCÊ" : x.usuario}</b>
            <span>No Lieto</span><b>{ST[x.status]}{x.numide ? ` · nº ${fq(x.numide)}` : ""}</b>
            <span>Observação</span><b className="font-normal">{x.obs || "—"}</b>
            {x.fim && <><span>Cancelado</span><b className="font-normal">{x.fim.por}: {x.fim.motivo}</b></>}
            {x.obs_fim && <><span>Na gestão</span><b className="font-normal">{x.obs_fim}</b></>}
          </div>
          {x.erro && x.status === "ERRO" && <p className="mt-2 text-[14px] text-rose-700">{x.erro} A gestão reenvia: não lance de novo.</p>}
        </div>
        {outros.length > 0 && <div className="aviso-a !p-4"><b className="block">Mesmo produto lançado {x.criado_em.slice(0, 10) === hojeIso() ? "hoje" : "neste dia"}:</b>
          {outros.map((y) => <div key={y.id}>{y.criado_em.slice(11, 16)} · {eu(y) ? "VOCÊ" : y.usuario} · {qtdDe(y)}</div>)}</div>}
        {pe && <div className={pe.situacao === "RECUSADO" ? "aviso-e !p-4 !text-[15px]" : "cxt"}>
          <b className="block">{aberto ? "Estorno pedido · aguardando a gestão" : pe.situacao === "RECUSADO" ? `Estorno recusado por ${pe.resolvido_por}` : `Estorno feito por ${pe.resolvido_por}`}</b>
          {pe.situacao === "RECUSADO" ? pe.resposta : `${pe.usuario}: ${pe.motivo}`}</div>}
        {!fora(x) && !aberto && <div className="cxt"><b>Lançou errado?</b> Peça o estorno: a gestão confere e desfaz. Depois lance de novo com a quantidade certa.</div>}
        {extra}
      </main>
      <div className="rodape space-y-2">
        <button className="bt2 w-full !min-h-[60px]" disabled={!!motivoNao} onClick={() => setPedir(true)}>Pedir estorno</button>
        {motivoNao && <p className="text-center text-[13px] text-muted">{motivoNao}</p>}
        {lancarMais && x.tipo !== "retorno" && <button className="bt1 !min-h-[64px]" onClick={() => lancarMais(x)}>{(x.itens as Row[]).length > 1 ? "Lançar mais destes produtos" : "Lançar mais deste produto"}</button>}
      </div>
      {pedir && <PedirEstorno x={x} fechar={() => setPedir(false)} feito={() => { setPedir(false); mudou(); }} />}
    </div>
  );
}

function PedirEstorno({ x, fechar, feito }: { x: Row; fechar: () => void; feito: () => void }) {
  const [m, setM] = useState(""), [oc, setOc] = useState(false), [erro, setErro] = useState(""), toast = useToast();
  useVoltarAparelho(fechar);
  async function enviar() {
    setOc(true); setErro("");
    try { await api(`coletor/historico/${x.tipo}/${x.id}/estorno`, { motivo: m }); toast("Pedido enviado à gestão."); feito(); } catch (e) { setErro((e as Error).message); } finally { setOc(false); }
  }
  return (
    <div className="janela-baixo" onMouseDown={(e) => e.target === e.currentTarget && fechar()}><div>
      <b className="text-[19px]">Pedir estorno</b>
      <p className="text-[15px] text-muted">{tituloDe(x)} · {qtdDe(x)} · {quando(x.criado_em)}</p>
      <textarea autoFocus className={campoCol + " !h-28 rounded-2xl py-3"} maxLength={500} value={m} onChange={(e) => setM(e.target.value)} placeholder="O que está errado e o que deveria ser. Ex.: lancei 120, eram 12." />
      {erro && <p className="text-[14px] text-rose-700">{erro}</p>}
      <button className="bt1 !min-h-[64px]" disabled={!m.trim() || oc} onClick={enviar}>{oc ? "Enviando…" : "Enviar à gestão"}</button>
      <button className="bt2 w-full !min-h-[56px] !bg-transparent" onClick={fechar}>Voltar</button>
    </div></div>
  );
}

// ---------- "já lançado hoje" no Confirmar ----------
export type ItemConf = { codpro: string; nompro: string; qtd: number; un?: string };
export function useRepetido(tipo: TipoH, verHistorico: () => void) {
  const [ask, setAsk] = useState<{ itens: ItemConf[]; ant: Row[] } | null>(null), resp = useRef<(v: boolean) => void>(() => {});
  const conferir = useCallback(async (itens: ItemConf[]) => {
    let l: Row[];
    try { l = await api<Row[]>(`coletor/historico/${tipo}?dias=hoje`); } catch { return true; } // sem servidor não trava o lançamento (o próprio lançamento vai falhar)
    const cods = new Set(itens.map((i) => i.codpro)), ant = l.filter((y) => !fora(y) && (y.itens as Row[]).some((i) => cods.has(i.codpro)));
    if (!ant.length) return true;
    return new Promise<boolean>((ok) => { resp.current = ok; setAsk({ itens: itens.filter((i) => ant.some((y) => (y.itens as Row[]).some((j) => j.codpro === i.codpro))), ant }); });
  }, [tipo]);
  const fim = (v: boolean, hist = false) => { setAsk(null); resp.current(v); if (hist) verHistorico(); };
  const dialogo = ask && (
    <div className="janela-baixo"><div>
      <div className="aviso-a !p-4">
        <b className="block text-[19px] text-[#5a3d00]">Já lançado hoje</b>
        {ask.itens.map((i) => {
          const ls = ask.ant.flatMap((y) => (y.itens as Row[]).filter((j) => j.codpro === i.codpro).map((j) => ({ y, j }))), soma = r4(ls.reduce((s, { j }) => s + j.qtd, 0)), un = i.un || ls[0]?.j.un || "";
          return <div key={i.codpro} className="mt-2">
            <div className="font-semibold">{i.nompro}</div>
            {ls.map(({ y, j }) => <div key={y.id} className="flex justify-between gap-2 border-b border-[#f0dcae] py-1.5 text-[15px]"><span>{y.criado_em.slice(11, 16)} · {eu(y) ? "VOCÊ" : y.usuario}</span><b className="tabular">{fq(j.qtd)} {j.un}{y.numide ? ` · Lieto ${fq(y.numide)}` : y.status !== "LANCADA" ? ` · ${ST[y.status]}` : ""}</b></div>)}
            <div className="mt-1.5 text-[15px]">Confirmar agora <b>soma mais {fq(i.qtd)} {un}</b>: o dia fica com {fq(r4(soma + i.qtd))} {un}.</div>
          </div>;
        })}
      </div>
      <button className="bt2 w-full !min-h-[56px] !bg-white" onClick={() => fim(false, true)}>Ver o histórico</button>
      <button className="bt1 !min-h-[64px] !bg-[#7a5200]" onClick={() => fim(true)}>Lançar mesmo assim</button>
      <button className="bt2 w-full !min-h-[52px] !bg-transparent" onClick={() => fim(false)}>Voltar</button>
    </div></div>
  );
  return { conferir, dialogo };
}

// ---------- tela padrão das rotinas de movimento ----------
export type PropsForm = { inicial?: Row; antes: (itens: ItemConf[]) => Promise<boolean> };
export function TelaComHistorico({ titulo, tipo, form }: { titulo: string; tipo: TipoH; form: (p: PropsForm) => React.ReactNode }) {
  const [aba, setAba] = useState<"lancar" | "hist">("lancar"), [visto, setVisto] = useState(false), [ini, setIni] = useState<{ k: number; x: Row } | null>(null);
  const { conferir, dialogo } = useRepetido(tipo, () => mudar("hist"));
  const mudar = (a: "lancar" | "hist") => { setAba(a); if (a === "hist") setVisto(true); };
  const volta = useVoltarAparelho(aba === "hist" ? () => setAba("lancar") : undefined); // Histórico -> Lançar, depois o início
  return (
    <div className="tela">
      <Cabecalho titulo={titulo} sub={aba === "hist" ? "Histórico" : undefined} esq={aba === "hist" ? <button onClick={volta} className="ic" aria-label="Voltar"><ChevronLeft /></button> : <Link href="/coletor" className="ic" aria-label="Voltar"><ChevronLeft /></Link>} />
      <main className="corpo">
        <div key={ini?.k} className={cx(aba !== "lancar" && "hidden")}>{form({ inicial: ini?.x, antes: conferir })}</div>
        {visto && <div className={cx("flex flex-col gap-3", aba !== "hist" && "hidden")}><Historico tipo={tipo} ativo={aba === "hist"} lancarMais={(x) => { setIni({ k: Date.now(), x }); setAba("lancar"); }} /></div>}
      </main>
      <NavHistorico aba={aba} mudar={mudar} />
      {dialogo}
    </div>
  );
}

// produto da lista do formulário a partir do código (fator 1: a quantidade fica vazia, para ninguém repetir a mesma por engano)
export const produtoDe = (lista: Row[] | null, codpro: string) => { const p = lista?.find((y) => y.codpro === codpro); return p ? { ...p, fator: 1 } : null; };
