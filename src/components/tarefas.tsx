"use client";
// Fila livre de tarefas no coletor (design/pages/tarefas-coletor_v1.html, aprovado em 07/12/2026).
// O app aberto olha o servidor a cada 20 s. Tarefa nova: faixa no topo, vibração e som, em qualquer tela do coletor.
// Funciona no http:// de hoje. O aviso com a tela apagada (Web Push) vem depois, com o endereço HTTPS.
import Link from "next/link";
import { useEffect, useState } from "react";
import { ClipboardCheck, PackageCheck, Warehouse, X } from "lucide-react";
import { api, ls, sessao, type Row } from "@/lib/client";

// aviso com a tela apagada: só no HTTPS, com service worker e Push (Chrome do Android)
export const avisosSuportados = () => typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
export const ICONE: Record<string, typeof ClipboardCheck> = { conferencia: ClipboardCheck, recebimento: PackageCheck, inventario: Warehouse };
const INTERVALO = 20_000, FAIXA_MS = 8_000;

// Um leitor só para o coletor inteiro: a tela inicial e a faixa usam a mesma resposta
let atual: Row | null = null, erro = "", lendo: Promise<void> | null = null;
const subs = new Set<() => void>();
export function lerTarefas() {
  if (!sessao.token()) return Promise.resolve(); // sem sessão não pergunta (o 401 apagaria a sessão de quem está entrando)
  lendo ??= api("tarefas/resumo").then((d) => { atual = d; erro = ""; }).catch((e) => { erro = (e as Error).message; }).finally(() => { lendo = null; subs.forEach((f) => f()); });
  return lendo;
}
export function useTarefas() {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return { d: atual, erro };
}

// o que já foi visto, por usuário (o aparelho troca de mão)
const chave = (k: string) => `tarefas.${k}.${sessao.usuario()?.codfun ?? 0}`;
export const vistos = () => ls.get<Record<string, number>>(chave("visto"), {});
// Novas de um tipo desde a última vez que a pessoa abriu a fila dele. Primeira vez: tudo conta como visto.
export function novasDe(t: Row) {
  const v = vistos(), max = Math.max(0, ...(t.ids as number[]));
  if (v[t.tipo] == null) { ls.set(chave("visto"), { ...v, [t.tipo]: max }); return 0; }
  return (t.ids as number[]).filter((i) => i > v[t.tipo]).length;
}
export const marcarVisto = (t: Row) => ls.set(chave("visto"), { ...vistos(), [t.tipo]: Math.max(0, ...(t.ids as number[])) });

// para abrir direto a ficha da tarefa
export const hrefTarefa = (tipo: string, ref?: number) => (tipo === "conferencia" ? `/coletor/conferencia${ref ? `?pedido=${ref}` : ""}` : tipo === "recebimento" ? `/coletor/recebimento${ref ? `?pedido=${ref}` : ""}` : "/coletor/inventario");
export function tituloNova(tipo: string, x: Row) {
  if (tipo === "conferencia") return `Pedido ${x.ref} liberado para conferir`;
  if (tipo === "recebimento") return `Compra ${x.ref} para receber`;
  return `Inventário de hoje: ${x.descricao}`;
}

function bipar() {
  try { navigator.vibrate?.([200, 100, 200]); } catch {}
  if (!ls.get("som", true)) return;
  try {
    const c = new AudioContext();
    [0, 0.22].forEach((t) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.value = 0.15; o.connect(g).connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.15); });
    setTimeout(() => c.close(), 800);
  } catch {}
}

// Fica no layout do coletor: lê a cada 20 s e mostra a faixa quando aparece tarefa nova
export function AvisoTarefas() {
  const { d } = useTarefas(), [faixa, setFaixa] = useState<Row | null>(null);
  useEffect(() => {
    lerTarefas();
    const t = setInterval(() => { if (!document.hidden) lerTarefas(); }, INTERVALO);
    const volta = () => { if (!document.hidden) lerTarefas(); };
    document.addEventListener("visibilitychange", volta);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", volta); };
  }, []);
  useEffect(() => {
    if (!d) return;
    const tipos = d.tipos as Row[], ids = tipos.flatMap((t) => t.ids as number[]), max = Math.max(0, ...ids), ult = ls.get<number | null>(chave("ultimo"), null);
    if (ult == null || max < ult) { ls.set(chave("ultimo"), max); return; } // 1ª vez neste aparelho: o que já está na fila não é novidade
    if (max === ult) return;
    const t = tipos.filter((x) => x.nova && x.nova.id > ult).sort((a, b) => b.nova.id - a.nova.id)[0];
    ls.set(chave("ultimo"), max);
    if (!t) return;
    setFaixa({ tipo: t.tipo, x: t.nova, qtd: ids.filter((i) => i > ult).length });
    bipar();
  }, [d]);
  useEffect(() => { if (!faixa) return; const t = setTimeout(() => setFaixa(null), FAIXA_MS); return () => clearTimeout(t); }, [faixa]);
  if (!faixa) return null;
  const I = ICONE[faixa.tipo] || ClipboardCheck, x = faixa.x as Row;
  return (
    <div className="faixa" role="status">
      <I />
      <div><b>{faixa.qtd > 1 ? `${faixa.qtd} tarefas novas` : tituloNova(faixa.tipo, x)}</b><small>{faixa.qtd > 1 ? tituloNova(faixa.tipo, x) : [x.descricao, x.itens ? `${x.itens} ${x.itens === 1 ? "item" : "itens"}` : ""].filter(Boolean).join(" · ")}</small></div>
      <Link href={faixa.qtd > 1 ? "/coletor" : hrefTarefa(faixa.tipo, x.ref)} className="ver" onClick={() => setFaixa(null)}>Ver</Link>
      <button className="fx" onClick={() => setFaixa(null)} aria-label="Fechar"><X /></button>
    </div>
  );
}
