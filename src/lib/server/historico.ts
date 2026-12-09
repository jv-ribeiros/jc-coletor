// Histórico de lançamentos do coletor (design/pages/historico-coletor_v2.html): o que foi lançado em Produção, Perdas,
// Transferência, Transformação, Retorno e Kit, de TODOS que lançaram naquela rotina, para não lançar em dobro.
// Fonte: só o que o coletor gravou (producoes e movs). Lançamento feito direto no Lieto não aparece aqui.
//
// Pedido de estorno: quem lançou errado pede pelo coletor com o motivo; a gestão vê a pendência em Movimentos/Produção.
// Estornar, cancelar ou recusar fecha o pedido. Produção lançada e Retorno se desfazem no Lieto: a gestão marca "Feito".
import { db } from "./db";
import { Erro, agora, evento, limparObs, type Usuario } from "./comum";
import { comConexao, consultar, txt } from "./fb";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const TIPOS = ["producao", "perda", "transferencia", "transformacao", "retorno", "kit"] as const;
export type TipoH = (typeof TIPOS)[number];
export const ehTipo = (t: unknown): t is TipoH => TIPOS.includes(t as TipoH);

const dia = (d: Date) => d.toLocaleDateString("sv-SE");
function periodo(p: string): [string, string] {
  const h = new Date(), o = new Date(h); o.setDate(h.getDate() - 1);
  const s = new Date(h); s.setDate(h.getDate() - 6);
  if (p === "ontem") return [dia(o), dia(o)];
  if (p === "7") return [dia(s), dia(h)];
  return [dia(h), dia(h)];
}

// Pedidos de estorno ainda abertos, por lançamento
const abertos = (modulo: "producao" | "mov", ids: number[]) => ids.length
  ? new Map((db().prepare(`SELECT ref, id, motivo, usuario, em FROM estorno_pedidos WHERE modulo = ? AND situacao = 'PENDENTE' AND ref IN (${ids.map(() => "?").join(",")})`)
    .all(modulo, ...ids) as Row[]).map((r) => [Number(r.ref), r]))
  : new Map<number, Row>();
const ultimo = (modulo: "producao" | "mov", id: number) =>
  db().prepare("SELECT * FROM estorno_pedidos WHERE modulo = ? AND ref = ? ORDER BY id DESC LIMIT 1").get(modulo, id) as Row | undefined;

async function unidades(cods: string[]) {
  const m = new Map<string, string>(), l = [...new Set(cods)].filter(Boolean);
  if (!l.length) return m;
  await comConexao(async (c) => {
    for (let i = 0; i < l.length; i += 200) {
      const parte = l.slice(i, i + 200);
      for (const r of await consultar(c, `select codpro, unipro from produtos where codpro in (${parte.map(() => "?").join(",")})`, parte)) m.set(txt(r.CODPRO), txt(r.UNIPRO));
    }
  }).catch(() => {}); // sem Lieto o histórico sai sem a unidade
  return m;
}

// Situação única para a tela: LANCADA, PENDENTE, ERRO, CANCELADA (nunca entrou) e ESTORNADA (entrou e foi desfeito)
export async function listar(q: URLSearchParams, u: Usuario) {
  const tipo = q.get("tipo");
  if (!ehTipo(tipo)) throw new Erro("Rotina inválida.");
  const [de, ate] = periodo(String(q.get("dias") || "hoje")), meus = q.get("meus") === "1";
  const filtro = `date(criado_em) BETWEEN ? AND ?${meus ? " AND codfun = ?" : ""}`, args = [de, ate, ...(meus ? [u.codfun] : [])];
  if (tipo === "producao") {
    const l = db().prepare(`SELECT id, codpro, nompro, unipro, qtd, lote, data, obs, status, erro, numide, codfun, usuario, dispositivo, criado_em, lancado_em, cancelado_em, cancelado_por, motivo_cancel
      FROM producoes WHERE ${filtro} ORDER BY id DESC LIMIT 500`).all(...args) as Row[];
    return l.map((p) => ({ pe: ultimo("producao", p.id), p })).map(({ pe, p }) => ({
      id: p.id, tipo, criado_em: p.criado_em, codfun: p.codfun, usuario: p.usuario, status: pe?.situacao === "FEITO" ? "ESTORNADA" : p.status, erro: p.erro, numide: p.numide, obs: p.obs, lote: p.lote, data: p.data,
      titulo: p.nompro, itens: [{ codpro: p.codpro, nompro: p.nompro, qtd: p.qtd, un: p.unipro, entsai: "E" }], saem: [],
      fim: p.status === "CANCELADA" ? { em: p.cancelado_em, por: p.cancelado_por, motivo: p.motivo_cancel } : null,
      estornoPedido: pe || null,
    }));
  }
  const l = db().prepare(`SELECT m.*, (SELECT e.id FROM movs e WHERE e.estorno_de = m.id AND e.status = 'LANCADA') estorno
    FROM movs m WHERE tipo = ? AND m.estorno_de IS NULL AND ${filtro.replace(/criado_em/, "m.criado_em").replace("codfun", "m.codfun")} ORDER BY id DESC LIMIT 500`).all(tipo, ...args) as Row[];
  const ls: Row[] = l.map((m) => ({ ...m, linhas: JSON.parse(m.linhas) as Row[] })), un = await unidades(ls.flatMap((m) => m.linhas.map((x: Row) => x.codpro)));
  const it = (x: Row) => ({ codpro: x.codpro, nompro: x.nompro, qtd: x.qtd, un: un.get(x.codpro) || "", entsai: x.entsai, codset: x.codset ?? null, obs: x.obs });
  return ls.map((m) => {
    const pe = ultimo("mov", m.id); // retorno se desfaz no Lieto: "Já estornei no Lieto" conta como estornado
    // o "principal" é o que se lançou: na perda o que saiu; nas outras o que entrou (destino, kit, produto transformado, devolvido)
    const principal = m.linhas.filter((x: Row) => (tipo === "perda" ? x.entsai === "S" : x.entsai === "E")), resto = m.linhas.filter((x: Row) => !principal.includes(x));
    const extra = m.extra ? JSON.parse(m.extra) as Row : null;
    return {
      id: m.id, tipo, criado_em: m.criado_em, codfun: m.codfun, usuario: m.usuario, status: m.estorno || pe?.situacao === "FEITO" ? "ESTORNADA" : m.status, erro: m.erro, obs: m.obs, obs_fim: m.obs_fim,
      titulo: tipo === "perda" ? String(m.resumo || "").split(":")[0] : tipo === "transferencia" ? String(m.resumo || "").replace(/^.*?: /, "") : tipo === "retorno" ? [extra?.tipo, extra?.numero].filter(Boolean).join(" ") : "",
      resumo: m.resumo, itens: principal.map(it), saem: resto.map(it), estornoPedido: pe || null,
    };
  });
}

// ---------- pedido de estorno ----------
function alvo(tipo: TipoH, id: number) {
  if (tipo === "producao") {
    const p = db().prepare("SELECT id, status, nompro, qtd, unipro FROM producoes WHERE id = ?").get(id) as Row | undefined;
    if (!p) throw new Erro("Lançamento não encontrado.", 404);
    return { modulo: "producao" as const, status: p.status, resumo: `${p.qtd} ${p.unipro} ${p.nompro}` };
  }
  const m = db().prepare(`SELECT id, tipo, status, resumo, estorno_de, (SELECT e.id FROM movs e WHERE e.estorno_de = movs.id AND e.status = 'LANCADA') estorno FROM movs WHERE id = ?`).get(id) as Row | undefined;
  if (!m || m.tipo !== tipo || m.estorno_de) throw new Erro("Lançamento não encontrado.", 404);
  return { modulo: "mov" as const, status: m.estorno ? "ESTORNADA" : m.status, resumo: m.resumo };
}

export function pedirEstorno(b: Row, u: Usuario) {
  const tipo = b.tipo, id = Number(b.id), motivo = limparObs(b.motivo);
  if (!ehTipo(tipo)) throw new Erro("Rotina inválida.");
  if (!motivo) throw new Erro("Escreva o motivo: o que está errado e o que deveria ser.");
  const a = alvo(tipo, id);
  if (["CANCELADA", "ESTORNADA"].includes(a.status)) throw new Erro("Este lançamento já foi cancelado ou estornado.");
  if (abertos(a.modulo, [id]).size) throw new Erro("Já existe um pedido de estorno aberto para este lançamento.");
  const pid = Number(db().prepare("INSERT INTO estorno_pedidos (modulo, tipo, ref, resumo, motivo, codfun, usuario, em, situacao) VALUES (?,?,?,?,?,?,?,?,'PENDENTE')")
    .run(a.modulo, tipo, id, String(a.resumo || "").slice(0, 300), motivo, u.codfun, u.nome, agora()).lastInsertRowid);
  evento(a.modulo === "producao" ? "producao" : tipo, id, u, "PEDIU ESTORNO PELO COLETOR", motivo);
  return { id: pid };
}

// Pedido de estorno de outro módulo (conferência): mesma fila da gestão
export function registrarPedido(modulo: string, tipo: string, ref: number, resumo: string, motivo: unknown, u: Usuario) {
  const m = limparObs(motivo);
  if (!m) throw new Erro("Escreva o motivo: o que está errado.");
  if (db().prepare("SELECT 1 FROM estorno_pedidos WHERE modulo = ? AND ref = ? AND situacao = 'PENDENTE'").get(modulo, ref)) throw new Erro("Já existe um pedido de estorno aberto para isto.");
  const pid = Number(db().prepare("INSERT INTO estorno_pedidos (modulo, tipo, ref, resumo, motivo, codfun, usuario, em, situacao) VALUES (?,?,?,?,?,?,?,?,'PENDENTE')")
    .run(modulo, tipo, ref, resumo.slice(0, 300), m, u.codfun, u.nome, agora()).lastInsertRowid);
  evento(modulo, ref, u, "PEDIU ESTORNO PELO COLETOR", m);
  return { id: pid };
}

// Chamado quando a gestão estorna ou cancela: o pedido aberto daquele lançamento fecha sozinho
export function resolverPedidos(modulo: "producao" | "mov" | "conferencia", ref: number, u: Usuario, como = "FEITO") {
  db().prepare("UPDATE estorno_pedidos SET situacao = ?, resolvido_por = ?, resolvido_em = ? WHERE modulo = ? AND ref = ? AND situacao = 'PENDENTE'").run(como, u.nome, agora(), modulo, ref);
}

// Gestão: só os pedidos das rotinas que a pessoa trata (produção: producao_gestao; movimentos: estornar ou a própria rotina)
const tratados = (rotinas: string[]) => [...(rotinas.includes("producao_gestao") ? ["producao"] : []), ...(rotinas.includes("conferencia_gestao") ? ["conferencia"] : []), ...TIPOS.filter((t) => t !== "producao" && (rotinas.includes(t) || rotinas.includes("estornar")))];
export const pedidos = (rotinas: string[], q: URLSearchParams) => {
  const ts = tratados(rotinas), so = q.get("tipo");
  const l = so ? ts.filter((t) => so.split(",").includes(t)) : ts;
  return l.length ? db().prepare(`SELECT * FROM estorno_pedidos WHERE situacao = 'PENDENTE' AND tipo IN (${l.map(() => "?").join(",")}) ORDER BY id`).all(...l) : [];
};
export const doLancamento = (modulo: "producao" | "mov", ref: number) => ultimo(modulo, ref) || null;

export function responder(id: number, b: Row, como: "RECUSADO" | "FEITO", u: Usuario, rotinas: string[]) {
  const p = db().prepare("SELECT * FROM estorno_pedidos WHERE id = ?").get(id) as Row | undefined;
  if (!p) throw new Erro("Pedido não encontrado.", 404);
  if (!tratados(rotinas).includes(p.tipo)) throw new Erro("Seu usuário não trata os estornos desta rotina.", 403);
  if (p.situacao !== "PENDENTE") throw new Erro("Este pedido já foi respondido.");
  const resp = limparObs(b.resposta);
  if (como === "RECUSADO" && !resp) throw new Erro("Escreva por que o estorno foi recusado: quem pediu vai ler no coletor.");
  db().prepare("UPDATE estorno_pedidos SET situacao = ?, resposta = ?, resolvido_por = ?, resolvido_em = ? WHERE id = ?").run(como, resp || null, u.nome, agora(), id);
  evento(p.modulo === "producao" || p.modulo === "conferencia" ? p.modulo : p.tipo, p.ref, u, como === "RECUSADO" ? "RECUSOU O PEDIDO DE ESTORNO" : "MARCOU O ESTORNO COMO FEITO NO LIETO", resp || "");
}
