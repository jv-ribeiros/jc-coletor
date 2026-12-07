// Fila livre de tarefas (design/pages/tarefas-coletor_v1.html, aprovado em 07/12/2026).
// Ninguém digita ordem de serviço: a tarefa nasce do que já existe. Pedido liberado no PCP vira conferência, pedido de compra
// liberado vira recebimento, inventário programado para hoje vira contagem.
// O vigia (a cada 30 s) compara as filas com a tabela tarefas. O que é novo entra. O que saiu da fila vira "pego" ou "concluído"
// pela rotina que fez, ou "saiu" (resolvido fora daqui, ex.: conferido na tela do Lieto ou faturado).
// É essa tabela que mede a espera até alguém pegar (produtividade.ts).
import { db, tx } from "./db";
import * as PM from "./permissoes";
import * as CF from "./conferencia";
import * as RB from "./recebimento";
import * as I from "./inventario";
import { agora, type Usuario } from "./comum";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Tipo = "conferencia" | "recebimento" | "inventario";
// rotinas: TODAS são exigidas (começar inventário programado no coletor pede "inventario" e "inventario_iniciar")
export const TIPOS: { id: Tipo; nome: string; rotinas: string[]; href: string }[] = [
  { id: "conferencia", nome: "Conferir pedidos", rotinas: ["conferencia"], href: "/coletor/conferencia" },
  { id: "recebimento", nome: "Receber compras", rotinas: ["recebimento"], href: "/coletor/recebimento" },
  { id: "inventario", nome: "Contar inventário", rotinas: ["inventario", "inventario_iniciar"], href: "/coletor/inventario" },
];
export const nomeTipo = (t: string) => TIPOS.find((x) => x.id === t)?.nome || t;
export const podeTipo = (u: Usuario, t: Tipo) => { if (PM.ehAdmin(u)) return true; const tem = new Set(PM.de(u)); return TIPOS.find((x) => x.id === t)!.rotinas.every((r) => tem.has(r)); };

type Disp = { ref: number; descricao: string; detalhe: string; itens: number; liberado: string; exato: string };
const LIMITE = 300; // as filas do Lieto vêm com no máximo 300: com a fila cheia, quem não veio não "saiu"
const NINGUEM: Usuario = { codfun: -1, nome: "", nomfun: "" };

// O que está na fila agora, de cada tipo, sem ninguém com ele
async function disponiveis(tipo: Tipo): Promise<Disp[]> {
  if (tipo === "conferencia")
    return (await CF.fila(new URLSearchParams(), null)).map((x) => ({ ref: x.pedido, descricao: x.cliente, detalhe: [x.romaneio > 0 ? `Rom. ${x.romaneio}` : "", x.cidade].filter(Boolean).join(" · "),
      itens: x.itens, liberado: x.liberado || "", exato: String(x.liberado || "").length > 10 ? `${x.liberado}:00` : "" })); // DATPCP com hora: a espera conta dela
  if (tipo === "recebimento")
    return (await RB.fila(new URLSearchParams(), NINGUEM)).filter((x) => !x.aberto).map((x) => ({ ref: x.pedido, descricao: x.fornecedor, detalhe: x.pedfor ? `Nº do fornecedor ${x.pedfor}` : "", itens: x.itens, liberado: x.liberado || "", exato: "" }));
  const hoje = agora().slice(0, 10);
  return (I.programados() as Row[]).filter((p) => p.data_prevista && p.data_prevista <= hoje)
    .map((p) => ({ ref: p.id, descricao: p.descricao, detalhe: [p.nomemp, p.itens].filter(Boolean).join(" · "), itens: 0, liberado: p.data_prevista, exato: "" }));
}

// Quem pegou e quando concluiu, pela própria rotina (só o que começou depois que a tarefa apareceu)
type Origem = { pego_em: string; pego_por: string; codfun: number | null; fim_em: string | null } | null;
function origem(t: Row): Origem {
  const d = db();
  if (t.tipo === "conferencia") {
    const c = d.prepare(`SELECT codfun, usuario, criado_em, fim_em, status FROM conferencias WHERE (pedido = ? OR (pedido IS NULL AND (pedidos LIKE ? OR pedidos LIKE ?)))
      AND criado_em >= datetime(?, '-2 minutes') ORDER BY id DESC LIMIT 1`).get(t.ref, `%"pedido":${t.ref},%`, `%"pedido":${t.ref}}%`, t.visto_em) as Row | undefined;
    if (!c || c.status === "CANCELADA") return null;
    return { pego_em: c.criado_em, pego_por: c.usuario, codfun: c.codfun ?? null, fim_em: ["CONFERIDA", "ENCERRADA"].includes(c.status) ? c.fim_em : null };
  }
  if (t.tipo === "recebimento") {
    const r = d.prepare("SELECT codfun, usuario, criado_em, status, COALESCE(rec_em, fechado_em, fim_em) fim FROM recebimentos WHERE pedido = ? AND criado_em >= datetime(?, '-2 minutes') ORDER BY id DESC LIMIT 1").get(t.ref, t.visto_em) as Row | undefined;
    if (!r || r.status === "CANCELADO") return null;
    return { pego_em: r.criado_em, pego_por: r.usuario, codfun: r.codfun ?? null, fim_em: ["CONFERIDO", "DIFERENCA", "ENCERRADO"].includes(r.status) ? r.fim : null };
  }
  const inv = d.prepare("SELECT etapa, encerrado_em FROM inventarios WHERE id = ?").get(t.ref) as Row | undefined;
  if (!inv || ["PROGRAMADO", "CANCELADO"].includes(inv.etapa)) return null;
  const ini = d.prepare("SELECT em, usuario FROM log WHERE inv_id = ? AND (acao LIKE 'INICIOU%' OR acao = 'ABERTURA') ORDER BY id LIMIT 1").get(t.ref) as Row | undefined;
  const fim = (d.prepare("SELECT em FROM log WHERE inv_id = ? AND acao = 'FECHOU CONTAGEM' ORDER BY id LIMIT 1").get(t.ref) as Row | undefined)?.em || (inv.etapa === "ENCERRADO" ? inv.encerrado_em : null);
  return { pego_em: ini?.em || t.visto_em, pego_por: ini?.usuario || "", codfun: null, fim_em: fim || null };
}

let rodando = false;
export async function vigiar() {
  if (rodando) return; rodando = true;
  try {
    for (const t of TIPOS) {
      let l: Disp[];
      try { l = await disponiveis(t.id); } catch { continue; } // Lieto fora: não mexe em nada deste tipo
      const d = db(), h = agora(), cheia = l.length >= LIMITE, naFila = new Map(l.map((x) => [x.ref, x]));
      const primeira = !d.prepare("SELECT 1 FROM tarefas WHERE tipo = ? LIMIT 1").get(t.id);
      const abertas = new Map((d.prepare("SELECT * FROM tarefas WHERE tipo = ? AND fim_em IS NULL AND saiu_em IS NULL").all(t.id) as Row[]).map((x) => [x.ref, x]));
      tx(() => {
        for (const a of [...abertas.values()]) {
          const f = naFila.get(a.ref);
          if (f && !a.pego_em) { if (a.descricao !== f.descricao || a.itens !== f.itens) d.prepare("UPDATE tarefas SET descricao = ?, detalhe = ?, itens = ? WHERE id = ?").run(f.descricao, f.detalhe, f.itens, a.id); continue; } // ninguém pegou
          const o = origem(a);
          if (o?.fim_em) { d.prepare("UPDATE tarefas SET pego_em = ?, pego_por = ?, codfun = ?, fim_em = ? WHERE id = ?").run(o.pego_em, o.pego_por, o.codfun, o.fim_em, a.id); abertas.delete(a.ref); }
          else if (o) { if (a.pego_em !== o.pego_em || a.pego_por !== o.pego_por) d.prepare("UPDATE tarefas SET pego_em = ?, pego_por = ?, codfun = ? WHERE id = ?").run(o.pego_em, o.pego_por, o.codfun, a.id); }
          else if (f) d.prepare("UPDATE tarefas SET pego_em = NULL, pego_por = NULL, codfun = NULL WHERE id = ?").run(a.id); // cancelaram: voltou para a fila
          else if (!cheia) { d.prepare("UPDATE tarefas SET saiu_em = ? WHERE id = ?").run(h, a.id); abertas.delete(a.ref); }
        }
        // a primeira passada só registra o que já estava na fila: não avisa ninguém nem conta espera (não se sabe desde quando)
        const ins = d.prepare("INSERT INTO tarefas (tipo, ref, descricao, detalhe, itens, liberado, disponivel_em, disp_lieto, visto_em, inicial) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        for (const x of l) if (!abertas.has(x.ref)) ins.run(t.id, x.ref, x.descricao, x.detalhe, x.itens, x.liberado, x.exato || h, x.exato ? 1 : 0, h, primeira ? 1 : 0);
      });
    }
  } finally { rodando = false; }
}

// Tela inicial do coletor: uma linha por tipo liberado para a pessoa. "ids" são as não-iniciais, para o coletor saber o que é novo.
export function resumo(u: Usuario) {
  const d = db(), q = d.prepare("SELECT id, ref, descricao, detalhe, itens, liberado, disponivel_em, inicial FROM tarefas WHERE tipo = ? AND pego_em IS NULL AND fim_em IS NULL AND saiu_em IS NULL ORDER BY disponivel_em, ref");
  const tipos = TIPOS.filter((t) => podeTipo(u, t.id)).map((t) => {
    const l = q.all(t.id) as Row[], novas = l.filter((x) => !x.inicial).sort((a, b) => b.id - a.id);
    const linha = (x?: Row) => (x ? { id: x.id, ref: x.ref, descricao: x.descricao, detalhe: x.detalhe, itens: x.itens, liberado: x.liberado, desde: x.disponivel_em } : null);
    return { tipo: t.id, nome: t.nome, href: t.href, n: l.length, antiga: linha(l[0]), nova: linha(novas[0]), ids: novas.map((x) => x.id) };
  });
  return { tipos, em: agora() };
}
