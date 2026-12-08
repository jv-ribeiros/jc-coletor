"use client";
// Produtividade (design/pages/produtividade_v1.html, aprovado em 07/12/2026). Fila livre se mede pela espera até alguém pegar
// e pelo tempo para fazer. Abas Agora (sempre agora), Pessoas e Tipos (do período) e Avisos (os coletores com aviso ligado).
import { useCallback, useEffect, useState } from "react";
import { Topo } from "@/components/topo";
import { Abas, Badge, Button, Card, Carregando, Gaveta, cx, inputCls, usePaginacao, useToast } from "@/components/ui";
import { api, fdata, fq, type Row } from "@/lib/client";

type Aba = "agora" | "pessoas" | "tipos" | "avisos";
const pad = (n: number) => String(n).padStart(2, "0");
const diaDe = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const menos = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return diaDe(d); };
const fmin = (m?: number | null) => (m == null ? "—" : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${pad(m % 60)}` : `${Math.floor(m / 1440)} dia${m >= 2880 ? "s" : ""}`);
const hora = (s?: string | null) => (s ? s.slice(11, 16) : "—");
const th = "whitespace-nowrap px-4 py-2.5 font-medium", td = "whitespace-nowrap px-4 py-2.5", tdn = td + " text-right tabular";
const TIPOS = [["", "Todos os tipos"], ["conferencia", "Conferir pedidos"], ["recebimento", "Receber compras"], ["inventario", "Contar inventário"]];

export default function Pagina() {
  const [de, setDe] = useState(menos(0)), [ate, setAte] = useState(menos(0)), [aba, setAba] = useState<Aba>("agora"), [tipo, setTipo] = useState("");
  const [r, setR] = useState<Row | null>(null), [erro, setErro] = useState(""), [quem, setQuem] = useState<string | null>(null);
  const ler = useCallback(() => {
    api<Row>(`produtividade?de=${de}&ate=${ate}${tipo ? `&tipo=${tipo}` : ""}`).then((x) => { setR(x); setErro(""); }).catch((e) => setErro(e.message));
  }, [de, ate, tipo]);
  useEffect(() => { ler(); const t = setInterval(ler, 30_000); return () => clearInterval(t); }, [ler]);
  const atalho = (n: number) => { setDe(menos(n)); setAte(menos(0)); };
  const ativo = (n: number) => de === menos(n) && ate === menos(0);
  const n = r?.numeros;
  return (
    <><Topo /><main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold">Produtividade</h1>
        {/* o período vale para os números, Pessoas e Tipos; "Agora" é sempre agora */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <div className="inline-flex overflow-hidden rounded-lg border border-line bg-white">{[[0, "Hoje"], [6, "7 dias"], [29, "30 dias"]].map(([d, t]) => <button key={t} onClick={() => atalho(Number(d))} className={cx("px-3.5 py-2 text-[13px]", ativo(Number(d)) ? "bg-brand-50 font-semibold text-ink" : "text-muted hover:text-ink")}>{t}</button>)}</div>
          <input type="date" className={inputCls + " !h-9 !w-auto"} value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /> a <input type="date" className={inputCls + " !h-9 !w-auto"} value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} />
        </div></div>
      {erro && <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">Não foi possível carregar: {erro}. <button className="font-medium underline" onClick={ler}>Tentar de novo</button></p>}

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        {!n ? Array.from({ length: 5 }, (_, i) => <div key={i} className="h-[92px] animate-pulse rounded-2xl border border-line bg-white" />) : <>
          <Num t="Na fila agora" v={n.naFila} s={n.filaPorTipo.filter((x: Row) => x.n).map((x: Row) => `${x.n} ${x.nome.toLowerCase()}`).join(" · ") || "nada esperando"} ir={() => setAba("agora")} />
          <Num t="Espera até alguém pegar" v={fmin(n.esperaMedia)} s={n.esperaMedia == null ? "nada pego no período" : `média do período · maior ${fmin(n.esperaMaior)}`} alerta={(n.esperaMedia ?? 0) > r!.esperaAlta} ir={() => setAba("tipos")} />
          <Num t="Tarefas feitas" v={n.feitas} s={n.feitasPorTipo.filter((x: Row) => x.n).map((x: Row) => `${x.n} ${x.nome.toLowerCase()}`).join(" · ") || "nenhuma no período"} ir={() => setAba("pessoas")} />
          <Num t="Tempo médio para fazer" v={fmin(n.tempoMedio)} s="de pegar até concluir" ir={() => setAba("tipos")} />
          <Num t="Avisos entregues" v={n.avisos.enviados ? `${Math.round((n.avisos.recebidos / n.avisos.enviados) * 100)}%` : "—"} s={!n.avisos.aparelhos ? "nenhum coletor com aviso ligado" : n.avisos.enviados ? `${n.avisos.recebidos} de ${n.avisos.enviados}${n.avisos.falhando ? ` · ${n.avisos.falhando} coletor(es) falhando` : ""}` : `${n.avisos.aparelhos} coletor(es) · nada enviado no período`} alerta={n.avisos.falhando > 0} ir={() => setAba("avisos")} />
        </>}
      </div>

      <Abas className="mt-6" ativa={aba} mudar={setAba} abas={[{ k: "agora", n: "Agora", cont: n?.naFila }, { k: "pessoas", n: "Pessoas" }, { k: "tipos", n: "Tipos" }, { k: "avisos", n: "Avisos", cont: n?.avisos.falhando, alerta: true }]} />
      <Card className="rounded-t-none border-t-0">
        {!r ? <div className="p-6"><Carregando /></div>
          : aba === "agora" ? <Agora r={r} />
          : aba === "pessoas" ? <Pessoas l={r.pessoas} tipo={tipo} setTipo={setTipo} abrir={setQuem} />
          : aba === "tipos" ? <Tipos r={r} tipo={tipo} setTipo={setTipo} />
          : <Avisos de={de} ate={ate} />}
      </Card>
      {aba === "pessoas" && r && <p className="mt-3 text-[12.5px] text-muted"><b>Tempo médio</b>: de pegar até concluir. <b>Itens por hora</b>: itens ÷ tempo dentro das tarefas (não conta o tempo entre uma e outra). <b>Espera das que pegou</b>: quanto as tarefas que a pessoa pegou estavam esperando na fila. <b>Reação ao aviso</b>: do aviso chegar no coletor da pessoa até ela pegar a tarefa avisada ("—": sem aviso ligado ou nenhuma tarefa avisada). Inventário conta, por pessoa e dia, do primeiro ao último bipe.</p>}
      <Gaveta aberto={!!quem} onClose={() => setQuem(null)}>{quem && <DiaPessoa key={quem} usuario={quem} de={de} ate={ate} />}</Gaveta>
    </main></>
  );
}

function Num({ t, v, s, alerta, ir }: { t: string; v: React.ReactNode; s: string; alerta?: boolean; ir?: () => void }) {
  return (
    <button onClick={ir} className={cx("rounded-2xl border bg-white px-4 py-3.5 text-left transition hover:border-brand-200", alerta ? "border-rose-200 bg-rose-50" : "border-line")}>
      <span className="block text-[12px] text-muted">{t}</span>
      <span className={cx("mt-1 block text-[28px] font-semibold leading-tight tabular", alerta && "text-rose-700")}>{v}</span>
      <span className="block truncate text-[12px] text-muted">{s}</span>
    </button>
  );
}

function Agora({ r }: { r: Row }) {
  const { itens, controles } = usePaginacao(r.com as Row[], 25);
  return (
    <div className="grid xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="min-w-0 xl:border-r xl:border-line">
        <div className="border-b border-line px-4 py-3.5"><h2 className="text-[15px] font-semibold">Na fila</h2><p className="text-[12.5px] text-muted">ninguém pegou ainda</p></div>
        <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Tipo", "Na fila", "A mais antiga", "Esperando há", "Sendo feitas"].map((h, i) => <th key={h} className={th + (i === 1 || i >= 3 ? " text-right" : "")}>{h}</th>)}</tr></thead>
          <tbody>{(r.fila as Row[]).map((x) => { const alta = !!x.antiga && x.antiga.exato && x.antiga.minutos > 120; return (
            <tr key={x.tipo} className={cx("border-b border-line last:border-0", alta && "bg-amber-50/60")}>
              <td className={td + " font-semibold"}>{x.nome}</td><td className={tdn}>{x.n}</td>
              <td className={td}>{x.antiga ? <>{x.antiga.ref} · {x.antiga.descricao}</> : <span className="text-muted">—</span>}</td>
              <td className={tdn}>{!x.antiga ? "—" : x.antiga.exato ? <span className={cx(alta && "font-semibold text-amber-800")}>{fmin(x.antiga.minutos)}</span> : <span className="text-muted" title="Já estava na fila quando a contagem começou">antes de {fdata(x.antiga.desde).slice(0, 10)}</span>}</td>
              <td className={tdn}>{x.sendo}</td></tr>); })}</tbody></table></div>
      </div>
      <div className="min-w-0 border-t border-line xl:border-t-0">
        <div className="border-b border-line px-4 py-3.5"><h2 className="text-[15px] font-semibold">Quem está com o quê</h2><p className="text-[12.5px] text-muted">agora · e quem já fez algo hoje</p></div>
        {!itens.length ? <p className="p-8 text-center text-sm text-muted">Ninguém com tarefa aberta e nada feito hoje.</p> : <>
          <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Pessoa", "Tarefa", "Andamento", "Desde"].map((h, i) => <th key={h} className={th + (i === 3 ? " text-right" : "")}>{h}</th>)}</tr></thead>
            <tbody>{itens.map((x, i) => { const parado = x.tarefa && x.parado != null && x.parado > r.paradaMin; return (
              <tr key={`${x.usuario}-${i}`} className={cx("border-b border-line last:border-0", parado && "bg-amber-50/60")}>
                <td className={td + " font-semibold"}>{x.usuario}</td>
                {x.tarefa ? <>
                  <td className={td}>{x.tarefa}</td>
                  <td className={td + " tabular"}>{x.total ? <><span className="mr-2 inline-block h-1.5 w-24 overflow-hidden rounded-full bg-slate-100 align-middle"><i className="block h-full bg-brand-600" style={{ width: `${Math.round((x.feito / x.total) * 100)}%` }} /></span>{x.feito} de {x.total}</> : `${x.feito} produtos`}
                    {x.aguarda ? <span className="ml-2"><Badge v="AUDITAR">com falta · esperando a gestão</Badge></span> : parado ? <span className="ml-2"><Badge v="RECONTAR">parado {fmin(x.parado)}</Badge></span> : null}</td>
                  <td className={tdn}>{hora(x.desde)}</td></>
                  : <><td className={td + " text-muted"}>nada aberto</td><td className={td + " text-muted"}>última: {x.ultima} às {hora(x.ultimaEm)}</td><td className={tdn}></td></>}
              </tr>); })}</tbody></table></div>
          <div className="px-4">{controles}</div></>}
      </div>
    </div>
  );
}

function Pessoas({ l, tipo, setTipo, abrir }: { l: Row[]; tipo: string; setTipo: (t: string) => void; abrir: (u: string) => void }) {
  const { itens, controles } = usePaginacao(l, 25, tipo);
  return (<>
    <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
      <select className={inputCls + " !w-auto"} value={tipo} onChange={(e) => setTipo(e.target.value)}>{TIPOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <span className="text-[12.5px] text-muted">Compare pessoas dentro do mesmo tipo: um pedido de 3 itens não é um de 40.</span></div>
    {!l.length ? <p className="p-10 text-center text-sm text-muted">Nenhuma tarefa concluída no período.</p> : <>
      <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Pessoa", "Tarefas", "Conferências", "Compras", "Inventários", "Itens", "Tempo médio", "Itens por hora", "Sem divergência", "Espera das que pegou", "Reação ao aviso"].map((h, i) => <th key={h} className={th + (i ? " text-right" : "")}>{h}</th>)}</tr></thead>
        <tbody>{itens.map((x) => (
          <tr key={x.usuario} onClick={() => abrir(x.usuario)} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50">
            <td className={td + " font-semibold text-brand-700"}>{x.usuario}</td><td className={tdn}>{x.tarefas}</td><td className={tdn}>{x.conferencia}</td><td className={tdn}>{x.recebimento}</td><td className={tdn}>{x.inventario}</td>
            <td className={tdn}>{fq(x.itens)}</td><td className={tdn}>{fmin(x.tempoMedio)}</td><td className={tdn}>{x.itensHora ?? "—"}</td><td className={tdn}>{x.semDivergencia == null ? "—" : `${x.semDivergencia}%`}</td><td className={tdn}>{fmin(x.esperaPegou)}</td><td className={tdn}>{fmin(x.reacao)}</td>
          </tr>))}</tbody></table></div>
      <div className="px-4">{controles}</div></>}
  </>);
}

function Tipos({ r, tipo, setTipo }: { r: Row; tipo: string; setTipo: (t: string) => void }) {
  const h = r.porHora as Row[], max = Math.max(1, ...h.map((x) => x.n)), horas = Array.from({ length: 24 }, (_, i) => i).filter((i) => i >= Math.min(7, ...h.map((x) => x.hora)) && i <= Math.max(17, ...h.map((x) => x.hora)));
  return (
    <div className="grid xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="min-w-0 xl:border-r xl:border-line">
        <div className="border-b border-line px-4 py-3.5"><h2 className="text-[15px] font-semibold">Por tipo de tarefa</h2><p className="text-[12.5px] text-muted">no período</p></div>
        <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Tipo", "Feitas", "Espera média", "Maior espera", "Tempo médio para fazer", "Itens por tarefa"].map((x, i) => <th key={x} className={th + (i ? " text-right" : "")}>{x}</th>)}</tr></thead>
          <tbody>{(r.tipos as Row[]).map((x) => (
            <tr key={x.tipo} className={cx("border-b border-line last:border-0", (x.esperaMedia ?? 0) > r.esperaAlta && "bg-amber-50/60")}>
              <td className={td + " font-semibold"}>{x.nome}</td><td className={tdn}>{x.feitas}</td><td className={tdn}>{fmin(x.esperaMedia)}</td><td className={tdn}>{fmin(x.esperaMaior)}</td><td className={tdn}>{fmin(x.tempoMedio)}</td><td className={tdn}>{x.itensTarefa ?? "—"}</td></tr>))}</tbody></table></div>
        <p className="px-4 py-3 text-[12px] text-muted">A espera conta a partir desta versão. Conferência usa a hora da liberação do PCP; recebimento e inventário, a hora em que entraram na fila.</p>
      </div>
      <div className="min-w-0 border-t border-line xl:border-t-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3"><h2 className="text-[15px] font-semibold">Quando a fila acumula</h2>
          <select className={inputCls + " !h-9 !w-auto"} value={tipo || "conferencia"} onChange={(e) => setTipo(e.target.value)}>{TIPOS.slice(1).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
        {!h.length ? <p className="p-8 text-center text-sm text-muted">Nenhuma tarefa de {String(r.nomeTipoHora).toLowerCase()} entrou na fila no período.</p> : <>
          {/* barras = tarefas que entraram na fila em cada hora; em ocre a hora em que a espera média passou do limite */}
          <div className="flex h-[140px] items-end gap-1 px-4 pt-4">{horas.map((i) => { const x = h.find((y) => y.hora === i); return (
            <div key={i} className="flex h-full flex-1 flex-col justify-end" title={x ? `${pad(i)}h: ${x.n} tarefa(s), espera média ${fmin(x.espera)}` : `${pad(i)}h: nenhuma`}>
              <i className={cx("block rounded-t", x?.alta ? "bg-amber-600" : "bg-brand-600")} style={{ height: `${x ? Math.max(4, (x.n / max) * 100) : 0}%` }} /></div>); })}</div>
          <div className="flex gap-1 px-4 pb-1 pt-1">{horas.map((i) => <span key={i} className="flex-1 text-center text-[11px] text-muted tabular">{pad(i)}</span>)}</div>
          <p className="px-4 pb-4 text-[12.5px] text-muted">Tarefas que entraram na fila por hora. <b className="text-amber-700">Ocre</b>: hora em que a espera média passou de {r.esperaAlta} min. É ali que falta gente.</p></>}
      </div>
    </div>
  );
}

function DiaPessoa({ usuario, de, ate }: { usuario: string; de: string; ate: string }) {
  const [d, setD] = useState<Row | null>(null), [erro, setErro] = useState("");
  useEffect(() => { api<Row>(`produtividade/pessoa?usuario=${encodeURIComponent(usuario)}&de=${de}&ate=${ate}`).then(setD).catch((e) => setErro(e.message)); }, [usuario, de, ate]);
  // intervalos sem tarefa aberta entre uma e outra (no mesmo dia)
  const linhas: Row[] = [];
  (d?.linhas as Row[] | undefined)?.forEach((x, i, l) => {
    const ant = l[i - 1];
    if (ant && ant.fim.slice(0, 10) === x.ini.slice(0, 10) && x.ini > ant.fim) { const m = Math.round((new Date(x.ini.replace(" ", "T")).getTime() - new Date(ant.fim.replace(" ", "T")).getTime()) / 60000); if (m >= 5) linhas.push({ pausa: true, ini: ant.fim, fim: x.ini, minutos: m }); }
    linhas.push(x);
  });
  const { itens, controles } = usePaginacao(linhas, 25);
  return (
    <div>
      <h2 className="text-xl font-semibold">{usuario}</h2>
      {erro ? <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{erro}</p> : !d ? <div className="mt-4"><Carregando /></div> : <>
        <p className="text-sm text-muted">{de === ate ? fdata(de) : `${fdata(de)} a ${fdata(ate)}`} · {d.tarefas} tarefa(s) · {fq(d.itens)} itens · {fmin(d.minutos)} dentro de tarefas</p>
        <p className="mt-4 rounded-lg bg-brand-50 px-3.5 py-3 text-[13px]">Cada tarefa: quando pegou, quanto levou e quanto estava esperando na fila. Cinza: intervalo sem tarefa aberta.</p>
        {!linhas.length ? <p className="p-8 text-center text-sm text-muted">Nenhuma tarefa concluída no período.</p> : <>
          <div className="ml-1.5 mt-4 border-l-2 border-line pl-4">{itens.map((x, i) => x.pausa
            ? <div key={i} className="relative py-1.5 text-[13px] text-muted before:absolute before:-left-[23px] before:top-3 before:size-2.5 before:rounded-full before:bg-slate-300">{hora(x.ini)}–{hora(x.fim)} · {fmin(x.minutos)} sem tarefa</div>
            : <div key={i} className="relative py-1.5 text-[13px] before:absolute before:-left-[23px] before:top-3 before:size-2.5 before:rounded-full before:bg-brand-600">
                <b className="tabular">{de === ate ? "" : `${x.ini.slice(8, 10)}/${x.ini.slice(5, 7)} `}{hora(x.ini)}–{hora(x.fim)}</b> {x.descricao} · {fq(x.itens)} {x.tipo === "inventario" ? "produtos" : "itens"} · {fmin(x.minutos)}
                {x.semDiv === true && <span className="ml-1.5"><Badge v="LANCADA">sem divergência</Badge></span>}{x.obs && <span className="ml-1.5"><Badge v="RECONTAR">{x.obs}</Badge></span>}
                {x.espera != null && <span className="block text-[12px] text-muted">estava na fila havia {fmin(x.espera)}</span>}</div>)}</div>
          <div>{controles}</div></>}
      </>}
    </div>
  );
}

// Coletores com aviso ligado: é aqui que se descobre "o coletor do DIEGO não recebe"
function Avisos({ de, ate }: { de: string; ate: string }) {
  const [d, setD] = useState<Row | null>(null), [erro, setErro] = useState(""), [oc, setOc] = useState<number | null>(null), toast = useToast();
  const ler = useCallback(() => { api<Row>(`avisos/aparelhos?de=${de}&ate=${ate}`).then((x) => { setD(x); setErro(""); }).catch((e) => setErro(e.message)); }, [de, ate]);
  useEffect(() => { ler(); }, [ler]);
  const { itens, controles } = usePaginacao((d?.aparelhos as Row[]) || [], 25);
  async function teste(id: number) {
    setOc(id);
    try { const r = await api<Row>(`avisos/${id}/teste`, {}); toast(r.ok ? "Aviso de teste enviado." : `O serviço de avisos recusou (${r.status}): ${r.erro || "sem detalhe"}`, r.ok ? undefined : "erro"); ler(); }
    catch (e) { toast((e as Error).message, "erro"); } finally { setOc(null); }
  }
  if (erro) return <p className="p-6 text-sm text-rose-700">{erro}</p>;
  if (!d) return <div className="p-6"><Carregando /></div>;
  return (<>
    <div className="border-b border-line px-4 py-3.5"><h2 className="text-[15px] font-semibold">Coletores com aviso</h2><p className="text-[12.5px] text-muted">O aviso com a tela apagada passa pelo serviço do Google: o servidor e o coletor precisam de internet. Entregue = o coletor confirmou que recebeu.</p></div>
    {!itens.length ? <p className="p-10 text-center text-sm text-muted">Nenhum coletor com aviso ligado. No coletor (endereço HTTPS), toque no sino e em <b>Ligar avisos</b>.</p> : <>
      <div className="scroll-fino overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-left text-[12px] text-muted"><tr className="border-b border-line">{["Pessoa", "Aparelho", "Avisa de", "Último aviso entregue", "Entregues (período)", "Situação", ""].map((h, i) => <th key={i} className={th + (i === 4 ? " text-right" : "")}>{h}</th>)}</tr></thead>
        <tbody>{itens.map((x) => (
          <tr key={x.id} className={cx("border-b border-line last:border-0", x.falhaDesde && "bg-amber-50/60")}>
            <td className={td + " font-semibold"}>{x.usuario}</td><td className={td}>{x.dispositivo || "—"}</td>
            <td className={td}>{x.tipos.join(" · ") || "—"}{x.repetir && <span className="text-muted"> · repete em 30 min</span>}{x.turno && <span className="text-muted"> · {x.turno}</span>}</td>
            <td className={td + " tabular"}>{x.ultimoRecebido ? fdata(x.ultimoRecebido) : <span className="text-muted">nenhum</span>}</td>
            <td className={tdn}>{x.enviados ? `${x.recebidos} de ${x.enviados}` : "—"}</td>
            <td className={td}>{x.falhaDesde ? <span title={x.erro || ""}><Badge v="ERRO">Falhando desde {fdata(x.falhaDesde)}</Badge></span> : x.ultimoRecebido ? <Badge v="LANCADA">Recebendo</Badge> : <Badge v="PENDENTE">Sem aviso recebido ainda</Badge>}</td>
            <td className={td}><Button size="sm" variant="ghost" loading={oc === x.id} onClick={() => teste(x.id)}>Mandar teste</Button></td>
          </tr>))}</tbody></table></div>
      <div className="px-4">{controles}</div></>}
    <p className="px-4 pb-4 text-[12px] text-muted">&quot;Falhando&quot;: o Google respondeu que o aparelho não existe mais (app reinstalado, dados apagados) ou o servidor está sem internet. A pessoa liga os avisos de novo no coletor. Depois de 7 dias falhando, o aparelho sai da lista.</p>
  </>);
}
