// Aviso com a tela apagada (design/pages/tarefas-coletor_v1.html, estados aviso/ativar/ajustes/semhttps; produtividade_v1.html, aba Avisos).
// Cada aparelho se inscreve pelo coletor (endereço HTTPS). Tarefa nova: um aviso por tipo para quem tem a rotina e escolheu o tipo.
// Vários de uma vez viram um aviso só. Entregue = o próprio aparelho confirmou que recebeu (sw.js).
import crypto from "node:crypto";
import { db } from "./db";
import * as PUSH from "./push";
import { TIPOS, podeTipo, type Tipo } from "./tarefas";
import { Erro, agora, type Usuario } from "./comum";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const REAVISAR_MIN = 30, APAGAR_FALHA_DIAS = 7;
const SUB = "https://github.com/jv-ribeiros/jc-coletor"; // contato exigido pelo VAPID (sem dado pessoal)

// par de chaves VAPID: criado na 1ª vez e guardado no banco. Trocar a chave invalida todas as inscrições.
export function vapid(): PUSH.Vapid {
  const d = db(), r = d.prepare("SELECT valor FROM opcoes WHERE chave = 'avisos.vapid'").get() as Row | undefined;
  if (r) return JSON.parse(r.valor);
  const v = PUSH.novaVapid();
  d.prepare("INSERT OR IGNORE INTO opcoes (chave, valor) VALUES ('avisos.vapid', ?)").run(JSON.stringify(v));
  return JSON.parse((d.prepare("SELECT valor FROM opcoes WHERE chave = 'avisos.vapid'").get() as Row).valor);
}
export const chave = () => ({ publica: PUSH.publica(vapid()) });

const tiposDe = (u: Usuario) => TIPOS.filter((t) => podeTipo(u, t.id)).map((t) => ({ id: t.id, nome: t.nome }));
const hora = (s: unknown) => (typeof s === "string" && /^\d{2}:\d{2}$/.test(s) ? s : null);
const usuarioDe = (i: Row): Usuario => ({ codfun: i.codfun, nome: i.usuario, nomfun: i.usuario });

// ---------- coletor ----------
export function inscrever(b: Row, u: Usuario) {
  const ep = String(b.endpoint || ""), k = b.keys || {};
  if (!/^https:\/\//.test(ep) || !k.p256dh || !k.auth) throw new Erro("Inscrição inválida. Tente ligar os avisos de novo.");
  const pode = new Set(tiposDe(u).map((t) => t.id)), tipos = Array.isArray(b.tipos) ? b.tipos.filter((t: string) => pode.has(t as Tipo)) : [...pode];
  // o aparelho troca de mão: o aviso passa a ser de quem está logado nele
  db().prepare(`INSERT INTO avisos_inscricoes (codfun, usuario, endpoint, p256dh, auth, tipos, repetir, turno_ini, turno_fim, dispositivo, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET codfun = excluded.codfun, usuario = excluded.usuario, p256dh = excluded.p256dh, auth = excluded.auth, tipos = excluded.tipos, repetir = excluded.repetir,
    turno_ini = excluded.turno_ini, turno_fim = excluded.turno_fim, dispositivo = excluded.dispositivo, falha_desde = NULL, erro = NULL`)
    .run(u.codfun, u.nome, ep, String(k.p256dh), String(k.auth), JSON.stringify(tipos), b.repetir ? 1 : 0, hora(b.turnoIni), hora(b.turnoFim), String(b.dispositivo || "").slice(0, 80), agora());
  return minha(ep, u);
}
export function minha(endpoint: string, u: Usuario) {
  const i = endpoint ? db().prepare("SELECT * FROM avisos_inscricoes WHERE endpoint = ?").get(endpoint) as Row | undefined : undefined;
  return { tipos: tiposDe(u), inscricao: i && i.codfun === u.codfun ? { tipos: JSON.parse(i.tipos || "[]"), repetir: !!i.repetir, turnoIni: i.turno_ini, turnoFim: i.turno_fim, ultimoRecebido: i.ultimo_recebido, erro: i.falha_desde ? i.erro : null } : null };
}
export function desligar(endpoint: string) { db().prepare("DELETE FROM avisos_inscricoes WHERE endpoint = ?").run(endpoint); return { ok: true }; }
export async function testeMeu(endpoint: string, u: Usuario) {
  const i = db().prepare("SELECT * FROM avisos_inscricoes WHERE endpoint = ? AND codfun = ?").get(endpoint, u.codfun) as Row | undefined;
  if (!i) throw new Erro("Os avisos não estão ligados neste aparelho.");
  return mandarTeste(i);
}
// o aparelho confirma (sw.js): é o "entregue" da gestão. Rota pública: o uid é aleatório e só marca a hora.
export function recebido(uid: string) {
  const e = db().prepare("SELECT id, inscricao_id FROM avisos_envios WHERE uid = ? AND recebido_em IS NULL").get(uid) as Row | undefined;
  if (!e) return { ok: true };
  const h = agora();
  db().prepare("UPDATE avisos_envios SET recebido_em = ? WHERE id = ?").run(h, e.id);
  db().prepare("UPDATE avisos_inscricoes SET ultimo_recebido = ? WHERE id = ?").run(h, e.inscricao_id);
  return { ok: true };
}

// ---------- envio ----------
async function mandar(i: Row, msg: { t: string; b: string; url: string; tag: string }, tipo: string, tarefas: number[], teste = false) {
  const uid = crypto.randomBytes(12).toString("base64url"), h = agora();
  let r: { status: number; ok: boolean; erro: string };
  try { r = await PUSH.enviar(i as PUSH.Inscricao, { ...msg, uid }, vapid(), { sub: SUB, topico: msg.tag }); }
  catch (e) { r = { status: 0, ok: false, erro: `Sem conexão com o serviço de avisos: ${(e as Error).message}` }; }
  const d = db();
  d.prepare("INSERT INTO avisos_envios (uid, inscricao_id, usuario, tipo, tarefas, teste, em, status, erro) VALUES (?,?,?,?,?,?,?,?,?)").run(uid, i.id, i.usuario, tipo, JSON.stringify(tarefas), teste ? 1 : 0, h, r.status, r.erro || null);
  if (r.ok) d.prepare("UPDATE avisos_inscricoes SET ultimo_ok = ?, falha_desde = NULL, erro = NULL WHERE id = ?").run(h, i.id);
  else {
    const sumiu = r.status === 404 || r.status === 410;
    d.prepare("UPDATE avisos_inscricoes SET falha_desde = COALESCE(falha_desde, ?), erro = ? WHERE id = ?").run(h, sumiu ? "O aparelho não está mais inscrito (app reinstalado ou dados apagados). Ligue os avisos de novo no coletor." : r.erro || `Erro ${r.status}`, i.id);
  }
  return { ok: r.ok, status: r.status, erro: r.erro };
}
function mandarTeste(i: Row) {
  return mandar(i, { t: "Aviso de teste", b: "Se você está vendo isto, os avisos chegam neste coletor.", url: "/coletor", tag: "teste" }, "teste", [], true);
}
const noTurno = (i: Row) => { if (!i.turno_ini || !i.turno_fim) return true; const h = agora().slice(11, 16); return i.turno_ini <= i.turno_fim ? h >= i.turno_ini && h <= i.turno_fim : h >= i.turno_ini || h <= i.turno_fim; };
// inscrições vivas: as que falham há mais de 7 dias são apagadas (o aparelho já não existe)
function inscricoes() {
  db().prepare(`DELETE FROM avisos_inscricoes WHERE falha_desde IS NOT NULL AND falha_desde < datetime('now', 'localtime', '-${APAGAR_FALHA_DIAS} days')`).run();
  return db().prepare("SELECT * FROM avisos_inscricoes").all() as Row[];
}
const href = (tipo: string, ref?: number) => (tipo === "conferencia" ? `/coletor/conferencia${ref ? `?pedido=${ref}` : ""}` : tipo === "recebimento" ? `/coletor/recebimento${ref ? `?pedido=${ref}` : ""}` : "/coletor/inventario");
function texto(tipo: string, l: Row[], reaviso: boolean) {
  const x = l[0], n = l.length, itens = (t: Row) => (t.itens ? `${t.itens} ${t.itens === 1 ? "item" : "itens"}` : "");
  if (reaviso) return { t: n === 1 ? `Esperando há ${REAVISAR_MIN} min: ${tipo === "inventario" ? x.descricao : `${tipo === "conferencia" ? "pedido" : "compra"} ${x.ref}`}` : `${n} tarefas esperando há ${REAVISAR_MIN} min`, b: n === 1 ? x.descricao : l.map((t) => t.ref).join(", "), url: n === 1 ? href(tipo, x.ref) : "/coletor" };
  if (n === 1) {
    const t = tipo === "conferencia" ? `Pedido ${x.ref} liberado para conferir` : tipo === "recebimento" ? `Compra ${x.ref} para receber` : `Inventário de hoje: ${x.descricao}`;
    return { t, b: (tipo === "inventario" ? [x.detalhe] : [x.descricao, itens(x), x.detalhe]).filter(Boolean).join(" · "), url: href(tipo, x.ref) };
  }
  const t = tipo === "conferencia" ? `${n} pedidos liberados para conferir` : tipo === "recebimento" ? `${n} compras para receber` : `${n} inventários para hoje`;
  const refs = l.slice(0, 4).map((y) => y.ref).join(", ") + (n > 4 ? ` e mais ${n - 4}` : "");
  return { t, b: `${refs} · ${x.descricao}${n > 1 ? ` e mais ${n - 1}` : ""}`, url: href(tipo) };
}
async function avisar(tipo: Tipo, l: Row[], reaviso: boolean) {
  if (!l.length) return;
  const m = texto(tipo, l, reaviso), ids = l.map((x) => x.id);
  const alvo = inscricoes().filter((i) => (reaviso ? i.repetir : true) && JSON.parse(i.tipos || "[]").includes(tipo) && podeTipo(usuarioDe(i), tipo) && noTurno(i));
  await Promise.all(alvo.map((i) => mandar(i, { ...m, tag: `${tipo}${reaviso ? "-espera" : ""}` }, tipo, ids).catch((e) => console.error("[AVISOS]", e))));
}

// chamado pelo vigia (tarefas.ts) depois de cada passada: o que é novo e o que espera há 30 min sem ninguém pegar
let avisando = false;
export async function avisarPendentes() {
  if (avisando) return; avisando = true;
  try {
    const d = db(), h = agora();
    if (!(d.prepare("SELECT 1 FROM avisos_inscricoes LIMIT 1").get())) { d.prepare("UPDATE tarefas SET avisado_em = ? WHERE avisado_em IS NULL AND inicial = 0").run(h); return; }
    const livre = "pego_em IS NULL AND fim_em IS NULL AND saiu_em IS NULL AND inicial = 0";
    for (const t of TIPOS) {
      const novas = d.prepare(`SELECT * FROM tarefas WHERE tipo = ? AND ${livre} AND avisado_em IS NULL ORDER BY id`).all(t.id) as Row[];
      if (novas.length) { d.prepare(`UPDATE tarefas SET avisado_em = ? WHERE id IN (${novas.map((x) => x.id).join(",")})`).run(h); await avisar(t.id, novas, false); }
      const esperando = d.prepare(`SELECT * FROM tarefas WHERE tipo = ? AND ${livre} AND avisado_em IS NOT NULL AND reavisado_em IS NULL AND avisado_em < datetime(?, '-${REAVISAR_MIN} minutes') ORDER BY id`).all(t.id, h) as Row[];
      if (esperando.length) { d.prepare(`UPDATE tarefas SET reavisado_em = ? WHERE id IN (${esperando.map((x) => x.id).join(",")})`).run(h); await avisar(t.id, esperando, true); }
    }
  } finally { avisando = false; }
}

// ---------- gestão (aba Avisos) ----------
const diaOk = (s: unknown, padrao: string) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : padrao);
export function aparelhos(q: URLSearchParams) {
  const hj = agora().slice(0, 10), de = diaOk(q.get("de"), hj), ate = diaOk(q.get("ate"), hj), d = db();
  const env = d.prepare("SELECT inscricao_id, COUNT(*) n, SUM(recebido_em IS NOT NULL) rec, SUM(status BETWEEN 200 AND 299) aceitos FROM avisos_envios WHERE teste = 0 AND em >= ? AND em < date(?, '+1 day') GROUP BY inscricao_id").all(de, ate) as Row[];
  const por = new Map(env.map((x) => [x.inscricao_id, x]));
  const l = (d.prepare("SELECT * FROM avisos_inscricoes ORDER BY usuario").all() as Row[]).map((i) => {
    const e = por.get(i.id);
    return { id: i.id, usuario: i.usuario, dispositivo: i.dispositivo, tipos: (JSON.parse(i.tipos || "[]") as string[]).map((t) => TIPOS.find((x) => x.id === t)?.nome || t),
      repetir: !!i.repetir, turno: i.turno_ini && i.turno_fim ? `${i.turno_ini}–${i.turno_fim}` : null, criado: i.criado_em, ultimoRecebido: i.ultimo_recebido, ultimoOk: i.ultimo_ok,
      enviados: e?.n || 0, recebidos: e?.rec || 0, falhaDesde: i.falha_desde, erro: i.erro };
  });
  const tot = env.reduce((s, x) => ({ n: s.n + x.n, rec: s.rec + (x.rec || 0) }), { n: 0, rec: 0 });
  return { de, ate, aparelhos: l, enviados: tot.n, recebidos: tot.rec, falhando: l.filter((x) => x.falhaDesde).length };
}
export function testeGestao(id: number) {
  const i = db().prepare("SELECT * FROM avisos_inscricoes WHERE id = ?").get(id) as Row | undefined;
  if (!i) throw new Erro("Aparelho não encontrado.", 404);
  return mandarTeste(i);
}
// reação: do aviso que chegou no aparelho da pessoa até ela pegar a tarefa (minutos), por tarefa pega
export function reacoes(de: string, ate: string) {
  const l = db().prepare(`SELECT t.id, t.tipo, t.pego_por, t.pego_em, MIN(COALESCE(e.recebido_em, e.em)) aviso FROM tarefas t JOIN avisos_envios e ON e.teste = 0 AND e.usuario = t.pego_por AND e.status BETWEEN 200 AND 299
      AND EXISTS (SELECT 1 FROM json_each(e.tarefas) j WHERE j.value = t.id) WHERE t.pego_em >= ? AND t.pego_em < date(?, '+1 day') GROUP BY t.id`).all(de, ate) as Row[];
  return l.map((x) => ({ tipo: x.tipo as string, usuario: x.pego_por as string, min: Math.max(0, (new Date(x.pego_em.replace(" ", "T")).getTime() - new Date(x.aviso.replace(" ", "T")).getTime()) / 60000) }));
}
