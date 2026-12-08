"use client";
// Coletor: tarefas primeiro. O que a pessoa deixou aberto, depois o que espera, depois as rotinas.
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRightLeft, Bell, BellRing, Check, ChevronRight, Factory, LogOut, Settings, PackageOpen, PackageX, ClipboardCheck, PackageCheck, Printer, ShieldAlert, Tags, Undo2, Shuffle, Warehouse } from "lucide-react";
import { sair } from "@/components/acesso";
import { Cabecalho } from "@/components/coletor";
import { useConformidade, usePode } from "@/components/topo";
import { NOME_ETAPA, fq, ls, sessao, type Row } from "@/lib/client";
import { semRede, useCarga, useEspera } from "@/lib/carga";
import { ICONE, avisosSuportados, lerTarefas, marcarVisto, novasDe, useTarefas } from "@/components/tarefas";

const MODULOS = [
  { href: "/coletor/conferencia", icone: ClipboardCheck, nome: "Conferência", rotina: "conferencia" },
  { href: "/coletor/recebimento", icone: PackageCheck, nome: "Recebimento", rotina: "recebimento" },
  { href: "/coletor/inventario", icone: Warehouse, nome: "Inventário", rotina: "inventario" },
  { href: "/coletor/producao", icone: Factory, nome: "Produção", rotina: "producao" },
  { href: "/coletor/transferencia", icone: ArrowRightLeft, nome: "Transferência", rotina: "transferencia" },
  { href: "/coletor/transformacao", icone: Shuffle, nome: "Transformação", rotina: "transformacao" },
  { href: "/coletor/retorno", icone: Undo2, nome: "Retorno", rotina: "retorno" },
  { href: "/coletor/perda", icone: PackageX, nome: "Perdas", rotina: "perda" },
  { href: "/coletor/kit", icone: PackageOpen, nome: "Kit", rotina: "kit" },
  { href: "/coletor/cadastro", icone: Tags, nome: "Cadastro", rotina: "cadastro" },
  // Etiquetas avulsas: aparece para quem tem conferência, produção ou recebimento (cada caminho segue a sua liberação)
  { href: "/coletor/etiquetas", icone: Printer, nome: "Etiquetas", rotina: "etiquetas", rotinas: ["conferencia", "conferencia_gestao", "producao", "producao_gestao", "recebimento", "recebimento_gestao"] },
];

// Padrão Carregando (aprovado): cada bloco tem o lugar reservado desde a 1ª imagem; as rotinas vêm da última liberação guardada;
// a 1ª carga troca tudo de uma vez quando as respostas chegam (ou em 3 s); voltar mostra o último resultado na hora.
// a hora da liberação do PCP; de outro dia, com a data
const liberado = (s: string) => { const d = s.slice(0, 10) === new Date().toLocaleDateString("sv-SE") ? "" : `${s.slice(8, 10)}/${s.slice(5, 7)}`; return [d, s.slice(11, 16)].filter(Boolean).join(" "); };
// "Para fazer" (design/pages/tarefas-coletor_v1.html): a mais antiga de cada tipo, do jeito de cada rotina
const SUB: Record<string, (x: Row) => string> = {
  conferencia: (x) => `Mais antigo: ${x.ref} · ${x.liberado ? `liberado ${liberado(x.liberado)}` : x.descricao}`,
  recebimento: (x) => `Mais antigo: pedido ${x.ref} · ${x.descricao}`,
  inventario: (x) => `${x.descricao} · ${x.liberado === new Date().toLocaleDateString("sv-SE") ? "programado para hoje" : `atrasado, era ${String(x.liberado).slice(8, 10)}/${String(x.liberado).slice(5, 7)}`}`,
};
export default function ColetorInicio() {
  const u = sessao.usuario(), conf = useConformidade(), pode = usePode(), liberados = MODULOS.filter((m) => pode("rotinas" in m ? m.rotinas : [m.rotina]));
  const cf = pode(["conferencia"]), rb = pode(["recebimento"]), iv = pode(["inventario"]);
  const [invId, setInvId] = useState<number | null>(null), [dia, setDia] = useState(""), [convite, setConvite] = useState(false);
  // 1ª vez no endereço HTTPS: convida a ligar o aviso com a tela apagada (some depois de ligar ou de "Agora não")
  useEffect(() => { setConvite(avisosSuportados() && Notification.permission === "default" && !ls.get("avisos.dispensado", false)); }, []);
  useEffect(() => { setInvId(ls.get<number | null>("invId", null)); const d = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }); setDia(d[0].toUpperCase() + d.slice(1)); }, []);
  const minhas = useCarga<Row[]>(cf ? "conferencia/minhas" : null), info = useCarga<Row>(iv && invId ? "info" : null), minhasR = useCarga<Row[]>(rb ? "recebimento/minhas" : null);
  const tf = useTarefas(), tfPronto = !!tf.d || !!tf.erro;
  useEffect(() => { lerTarefas(); }, []);
  const cargas = [minhas, info, minhasR], todas = cargas.every((x) => x.pronto) && tfPronto, esp = useEspera(!todas), mostrar = todas || esp.tres;
  const ler = () => { cargas.forEach((x) => x.ler()); lerTarefas(); };
  const erro = cargas.map((x) => x.erro).find(Boolean) || "";
  const c = minhas.d?.[0], rc = minhasR.d?.[0], tipos = tf.d?.tipos as Row[] | undefined, comTarefa = tipos?.filter((t) => t.n > 0), inv = invId ? (info.d?.inventarios as Row[] | undefined)?.find((x) => x.id === invId) : undefined;
  const vagaHeroi = cf || rb || (iv && !!invId), heroiPronto = mostrar && minhas.pronto && info.pronto && minhasR.pronto && !(minhas.erro && !minhas.d) && !(info.erro && !info.d) && !(minhasR.erro && !minhasR.d);
  const sk = esp.esqueleto ? "sk" : "sk espera";
  return (
    <div className="tela">
      {todas && cargas.some((x) => x.ocupado) && <div className="fino" />}
      <Cabecalho titulo={u?.nome || "Coletor"} sub={dia} dir={<>{(cf || rb || iv) && <Link href="/coletor/avisos" className="ic" title="Avisos" aria-label="Avisos"><Bell /></Link>}<Link href="/coletor/ajustes" className="ic" title="Ajustes" aria-label="Ajustes"><Settings /></Link><button className="ic" onClick={sair} title="Sair" aria-label="Sair"><LogOut /></button></>} />
      <main className="corpo">
        {vagaHeroi && (heroiPronto ? (c ? <Link href={`/coletor/conferencia?id=${c.id}`} className="heroi"><small>Você parou aqui</small><b>{c.pedido ? `Pedido ${c.pedido}` : `Romaneio ${c.romaneio}`}</b><small>{c.cliente}</small><div className="barra"><i style={{ width: `${c.total ? (c.feito / c.total) * 100 : 0}%` }} /></div><span className="esp" /><div className="ir">Continuar<span className="tabular">{fq(c.feito)} / {fq(c.total)}</span></div></Link>
            : rc ? <Link href={`/coletor/recebimento?id=${rc.id}`} className="heroi"><small>Você parou aqui</small><b>Pedido {fq(rc.pedido)}</b><small>{rc.fornecedor} · {rc.recontagem ? "Recontagem" : "Recebimento"}</small><div className="barra"><i style={{ width: `${rc.total ? (rc.feito / rc.total) * 100 : 0}%` }} /></div><span className="esp" /><div className="ir">Continuar<span className="tabular">{rc.feito} / {rc.total}</span></div></Link>
            : inv ? <Link href={`/coletor/inventario?id=${inv.id}`} className="heroi"><small>Você parou aqui</small><b>{inv.descricao}</b><small>Inventário · {NOME_ETAPA[inv.etapa]}</small><span className="esp" /><div className="ir">Continuar<ChevronRight /></div></Link>
            : <div className="vazio vaga-heroi"><Check /><b>Nada pendente</b>Nada aberto com você.</div>)
          : erro ? <div className="aviso-e vaga-heroi"><div><b className="block text-[19px]">{semRede(erro) ? "Sem conexão com o servidor" : "Não foi possível carregar"}</b>{semRede(erro) ? "O que você já contou está guardado neste aparelho e vai quando a rede voltar." : erro}</div><button className="bt2 mt-3 w-full !bg-white" onClick={ler}>Tentar de novo</button></div>
          : esp.lento ? <div className="aviso-a vaga-heroi"><div><b className="block text-[19px]">O servidor está demorando</b>Continua tentando. As rotinas funcionam normalmente.</div><button className="bt2 mt-3 w-full !bg-white" onClick={ler}>Tentar de novo</button></div>
          : <span className={`${sk} vaga-heroi`} />)}
        {convite && (cf || rb || iv) && <Link href="/coletor/avisos" className="linha novo"><span className="icl"><BellRing /></span><div><b>Ligar avisos deste coletor</b><small>Tarefa nova chega mesmo com a tela apagada.</small></div><ChevronRight /></Link>}
        {(cf || rb || iv) && <>
          <div className="secao flex justify-between"><span>Para fazer</span>{comTarefa && comTarefa.length > 0 && <span className="tabular">{comTarefa.reduce((n, t) => n + t.n, 0)}</span>}</div>
          {mostrar && comTarefa ? (comTarefa.length
            ? comTarefa.map((t) => { const I = ICONE[t.tipo], novas = novasDe(t); return (
              <Link key={t.tipo} href={t.href} onClick={() => marcarVisto(t)} className={`linha${novas ? " novo" : ""}`}><span className="icl"><I /></span>
                <div><b>{t.nome}{novas > 0 && <span className="nv">{novas === 1 ? "1 novo" : `${novas} novos`}</span>}</b><small>{SUB[t.tipo](t.antiga)}</small></div><span className="qt tabular">{t.n}{t.n >= 300 ? "+" : ""}</span><ChevronRight /></Link>); })
            : <div className="linha"><div><b>Nada para fazer</b><small>Quando chegar tarefa nova, este coletor avisa.</small></div></div>)
            : tf.erro && !tipos ? <button className="linha" onClick={ler}><div><b>Tarefas não carregaram</b><small>Toque para tentar de novo.</small></div></button>
            : <span className={`${sk} linha`} />}</>}
        {pode.pronto && !liberados.length && <div className="vazio"><b>Nenhuma rotina liberada</b>Peça a um administrador.</div>}
        {(liberados.length > 0 || !pode.pronto) && <div className="secao">Rotinas</div>}
        <div className="grade">{pode.pronto ? liberados.map((m) => {
          const r = conf?.rotinas?.find((x: Row) => x.id === m.rotina), bloq = r && !r.ok;
          return <Link key={m.nome} href={m.href} className="modulo"><m.icone strokeWidth={1.8} />{m.nome}{bloq && <span><ShieldAlert />Bloqueado</span>}</Link>;
        }) : [0, 1, 2, 3].map((k) => <span key={k} className={`${sk} modulo`} />)}</div>
      </main>
    </div>
  );
}
