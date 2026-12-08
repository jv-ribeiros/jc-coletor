// Produtividade (design/pages/produtividade_v1.html, aprovado em 07/12/2026).
// Fila livre se mede pela ESPERA (da tarefa aparecer até alguém pegar, da tabela tarefas) e pelo TEMPO PARA FAZER (de pegar até
// concluir, das próprias rotinas: conferências, recebimentos e leituras do inventário). Comparar pessoas só dentro do mesmo tipo.
import { db } from "./db";
import { TIPOS, nomeTipo, type Tipo } from "./tarefas";
import * as AV from "./avisos";
import { agora } from "./comum";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PARADA_MIN = 20, ESPERA_ALTA = 30;
const ms = (s: string) => new Date(String(s).replace(" ", "T")).getTime();
const minutos = (a?: string | null, b?: string | null) => (a && b ? Math.max(0, (ms(b) - ms(a)) / 60000) : 0);
const media = (l: number[]) => (l.length ? Math.round(l.reduce((s, x) => s + x, 0) / l.length) : null);
const diaOk = (s: unknown, padrao: string) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : padrao);
function periodo(q: URLSearchParams) {
  const hj = agora().slice(0, 10), de = diaOk(q.get("de"), hj), ate = diaOk(q.get("ate"), hj);
  return de <= ate ? { de, ate } : { de: ate, ate: de };
}
const len = (j: string) => { try { return (JSON.parse(j) as unknown[]).length; } catch { return 0; } };

// Uma tarefa feita, venha de onde vier: a base de Pessoas, Tipos e do dia de cada pessoa
type Feita = { tipo: Tipo; ref: number; descricao: string; usuario: string; ini: string; fim: string; itens: number; semDiv: boolean | null; obs: string };
function feitas(de: string, ate: string): Feita[] {
  const d = db(), l: Feita[] = [];
  for (const c of d.prepare("SELECT pedido, romaneio, pedidos, cliente, usuario, criado_em, fim_em, status, itens FROM conferencias WHERE status IN ('CONFERIDA','ENCERRADA') AND fim_em >= ? AND fim_em < date(?, '+1 day')").all(de, ate) as Row[])
    l.push({ tipo: "conferencia", ref: c.pedido ?? c.romaneio, descricao: c.pedido ? `Conferir ${c.pedido} · ${c.cliente || ""}` : `Conferir romaneio ${c.romaneio} (${len(c.pedidos)} pedidos)`, usuario: c.usuario, ini: c.criado_em, fim: c.fim_em, itens: len(c.itens),
      semDiv: c.status === "CONFERIDA", obs: c.status === "ENCERRADA" ? "com falta" : "" });
  for (const r of d.prepare("SELECT pedido, fornecedor, usuario, criado_em, COALESCE(rec_em, fechado_em, fim_em) fim, status, itens FROM recebimentos WHERE status IN ('CONFERIDO','DIFERENCA','ENCERRADO') AND COALESCE(rec_em, fechado_em, fim_em) >= ? AND COALESCE(rec_em, fechado_em, fim_em) < date(?, '+1 day')").all(de, ate) as Row[])
    l.push({ tipo: "recebimento", ref: r.pedido, descricao: `Receber pedido ${r.pedido} · ${r.fornecedor || ""}`, usuario: r.usuario, ini: r.criado_em, fim: r.fim, itens: len(r.itens), semDiv: r.status === "CONFERIDO", obs: r.status === "CONFERIDO" ? "" : "com diferença" });
  // inventário: cada pessoa, em cada inventário e dia, do 1º ao último bipe (vários contam o mesmo inventário juntos)
  for (const s of d.prepare(`SELECT l.usuario, l.inv_id, i.descricao, date(l.lido_em) dia, MIN(l.lido_em) ini, MAX(l.lido_em) fim, COUNT(DISTINCT l.codpro) itens FROM leituras l JOIN inventarios i ON i.id = l.inv_id
      WHERE l.cancelada = 0 AND l.lido_em >= ? AND l.lido_em < date(?, '+1 day') GROUP BY l.usuario, l.inv_id, date(l.lido_em)`).all(de, ate) as Row[])
    l.push({ tipo: "inventario", ref: s.inv_id, descricao: `Contar ${s.descricao}`, usuario: s.usuario, ini: s.ini, fim: s.fim, itens: s.itens, semDiv: null, obs: "" });
  return l.sort((a, b) => a.ini.localeCompare(b.ini));
}

// Espera de cada tarefa pega no período. A que já estava na fila na instalação só conta se o Lieto disse quando foi liberada.
const esperas = (de: string, ate: string) => (db().prepare(`SELECT tipo, ref, pego_por, pego_em, disponivel_em FROM tarefas WHERE pego_em >= ? AND pego_em < date(?, '+1 day') AND (inicial = 0 OR disp_lieto = 1)`).all(de, ate) as Row[])
  .map((t): Row => ({ ...t, min: minutos(t.disponivel_em, t.pego_em) }));

export function painel(q: URLSearchParams) {
  const { de, ate } = periodo(q), d = db(), h = agora(), tipoSel = (TIPOS.find((t) => t.id === q.get("tipo"))?.id || "") as Tipo | "";
  const fe = feitas(de, ate), es = esperas(de, ate);

  // AGORA: a fila de cada tipo e quem está com o quê
  const fila = TIPOS.map((t) => {
    const l = d.prepare("SELECT ref, descricao, disponivel_em, inicial, disp_lieto FROM tarefas WHERE tipo = ? AND pego_em IS NULL AND fim_em IS NULL AND saiu_em IS NULL ORDER BY disponivel_em, ref").all(t.id) as Row[];
    const sendo = (d.prepare("SELECT COUNT(*) n FROM tarefas WHERE tipo = ? AND pego_em IS NOT NULL AND fim_em IS NULL AND saiu_em IS NULL").get(t.id) as Row).n;
    const a = l[0];
    return { tipo: t.id, nome: t.nome, n: l.length, sendo, antiga: a ? { ref: a.ref, descricao: a.descricao, desde: a.disponivel_em, exato: !a.inicial || !!a.disp_lieto, minutos: Math.round(minutos(a.disponivel_em, h)) } : null };
  });
  const ult = d.prepare("SELECT MAX(em) em FROM conf_leituras WHERE conf_id = ?");
  const com: Row[] = [];
  for (const c of d.prepare("SELECT id, pedido, romaneio, usuario, criado_em, itens, status, aguarda_em FROM conferencias WHERE status IN ('CONTANDO','RECONTANDO')").all() as Row[]) {
    const it = JSON.parse(c.itens) as Row[], rec = c.status === "RECONTANDO", alvo = rec ? it.filter((i) => i.numrec > 0) : it, u = (ult.get(c.id) as Row | undefined)?.em || c.criado_em;
    com.push({ usuario: c.usuario, tipo: "conferencia", tarefa: c.pedido ? `Conferir ${c.pedido}` : `Conferir romaneio ${c.romaneio}`, feito: alvo.filter((i) => (rec ? i.rec : i.con) > 0).length, total: alvo.length, desde: c.criado_em,
      parado: c.aguarda_em ? null : Math.round(minutos(u, h)), aguarda: !!c.aguarda_em });
  }
  for (const r of d.prepare("SELECT pedido, usuario, criado_em, itens, status FROM recebimentos WHERE status IN ('CONTANDO','RECONTANDO')").all() as Row[]) {
    const it = JSON.parse(r.itens) as Row[], rec = r.status === "RECONTANDO", alvo = rec ? it.filter((i) => i.numrec > 0) : it;
    com.push({ usuario: r.usuario, tipo: "recebimento", tarefa: `Receber pedido ${r.pedido}`, feito: alvo.filter((i) => (rec ? i.rec : i.con) > 0).length, total: alvo.length, desde: r.criado_em, parado: null, aguarda: false });
  }
  const meiaHora = new Date(Date.now() - 30 * 60000), p2 = (n: number) => String(n).padStart(2, "0");
  const lim = `${meiaHora.getFullYear()}-${p2(meiaHora.getMonth() + 1)}-${p2(meiaHora.getDate())} ${p2(meiaHora.getHours())}:${p2(meiaHora.getMinutes())}:00`;
  for (const s of d.prepare(`SELECT l.usuario, i.descricao, MIN(l.lido_em) ini, MAX(l.lido_em) fim, COUNT(DISTINCT l.codpro) n FROM leituras l JOIN inventarios i ON i.id = l.inv_id
      WHERE l.cancelada = 0 AND i.etapa IN ('CONTAGEM','RECONTAGEM','AUDITORIA') AND l.lido_em >= ? GROUP BY l.usuario, l.inv_id`).all(lim) as Row[])
    com.push({ usuario: s.usuario, tipo: "inventario", tarefa: `Contar ${s.descricao}`, feito: s.n, total: null, desde: s.ini, parado: Math.round(minutos(s.fim, h)), aguarda: false });
  // quem fez algo hoje e está sem nada aberto: a última que fez
  const hoje = feitas(h.slice(0, 10), h.slice(0, 10)), ocupados = new Set(com.map((x) => x.usuario));
  for (const f of [...hoje].reverse()) if (!ocupados.has(f.usuario)) { ocupados.add(f.usuario); com.push({ usuario: f.usuario, tipo: f.tipo, tarefa: null, ultima: f.descricao.split(" · ")[0], ultimaEm: f.fim }); }
  com.sort((a, b) => Number(!a.tarefa) - Number(!b.tarefa) || String(a.usuario).localeCompare(String(b.usuario)));

  // PESSOAS: por pessoa (e por tipo, se filtrado)
  const base = tipoSel ? fe.filter((f) => f.tipo === tipoSel) : fe, pes = new Map<string, Row>();
  for (const f of base) {
    const p = pes.get(f.usuario) || { usuario: f.usuario, tarefas: 0, conferencia: 0, recebimento: 0, inventario: 0, itens: 0, min: 0, comDiv: 0, avaliadas: 0 };
    p.tarefas++; p[f.tipo]++; p.itens += f.itens; p.min += minutos(f.ini, f.fim);
    if (f.semDiv != null) { p.avaliadas++; if (!f.semDiv) p.comDiv++; }
    pes.set(f.usuario, p);
  }
  // reação ao aviso: do aviso no aparelho da pessoa até ela pegar a tarefa avisada
  const reacaoDe = new Map<string, number[]>();
  for (const x of AV.reacoes(de, ate)) if (!tipoSel || x.tipo === tipoSel) reacaoDe.set(x.usuario, [...(reacaoDe.get(x.usuario) || []), x.min]);
  const esperaDe = new Map<string, number[]>();
  for (const e of es) if (e.pego_por && (!tipoSel || e.tipo === tipoSel)) esperaDe.set(e.pego_por, [...(esperaDe.get(e.pego_por) || []), e.min]);
  const pessoas = [...pes.values()].map((p) => ({ usuario: p.usuario, tarefas: p.tarefas, conferencia: p.conferencia, recebimento: p.recebimento, inventario: p.inventario, itens: p.itens,
    tempoMedio: p.tarefas ? Math.round(p.min / p.tarefas) : null, itensHora: p.min > 0 ? Math.round(p.itens / (p.min / 60)) : null,
    semDivergencia: p.avaliadas ? Math.round(((p.avaliadas - p.comDiv) / p.avaliadas) * 100) : null, esperaPegou: media(esperaDe.get(p.usuario) || []), reacao: media(reacaoDe.get(p.usuario) || []) })).sort((a, b) => b.tarefas - a.tarefas || a.usuario.localeCompare(b.usuario));

  // TIPOS: espera e tempo para fazer de cada tipo; a fila por hora do dia (para o tipo escolhido)
  const tipos = TIPOS.map((t) => {
    const f = fe.filter((x) => x.tipo === t.id), e = es.filter((x) => x.tipo === t.id).map((x) => x.min);
    return { tipo: t.id, nome: t.nome, feitas: f.length, esperaMedia: media(e), esperaMaior: e.length ? Math.round(Math.max(...e)) : null, tempoMedio: media(f.map((x) => minutos(x.ini, x.fim))), itensTarefa: media(f.map((x) => x.itens)) };
  });
  const tHora = tipoSel || "conferencia";
  const porHora = (d.prepare(`SELECT CAST(strftime('%H', disponivel_em) AS INTEGER) hora, COUNT(*) n, AVG((julianday(COALESCE(pego_em, ?)) - julianday(disponivel_em)) * 1440) espera FROM tarefas
      WHERE tipo = ? AND disponivel_em >= ? AND disponivel_em < date(?, '+1 day') AND (inicial = 0 OR disp_lieto = 1) GROUP BY 1 ORDER BY 1`).all(h, tHora, de, ate) as Row[])
    .map((x) => ({ hora: x.hora, n: x.n, espera: Math.round(x.espera || 0), alta: (x.espera || 0) > ESPERA_ALTA }));

  // NÚMEROS do topo
  const av = AV.aparelhos(q);
  const naFila = fila.reduce((s, x) => s + x.n, 0), esperaMedia = media(es.map((x) => x.min)), tempoMedio = media(fe.map((x) => minutos(x.ini, x.fim)));
  return {
    de, ate, tipo: tipoSel, paradaMin: PARADA_MIN, esperaAlta: ESPERA_ALTA, tipoHora: tHora, nomeTipoHora: nomeTipo(tHora),
    numeros: { naFila, filaPorTipo: fila.map((x) => ({ nome: x.nome, n: x.n })), esperaMedia, esperaMaior: es.length ? Math.round(Math.max(...es.map((x) => x.min))) : null,
      feitas: fe.length, feitasPorTipo: TIPOS.map((t) => ({ nome: t.nome, n: fe.filter((x) => x.tipo === t.id).length })), tempoMedio,
      avisos: { aparelhos: av.aparelhos.length, enviados: av.enviados, recebidos: av.recebidos, falhando: av.falhando } },
    fila, com, pessoas, tipos, porHora,
  };
}

// O dia (ou período) de uma pessoa: cada tarefa com quando pegou, quanto levou e quanto ela esperou na fila
export function pessoa(q: URLSearchParams) {
  const { de, ate } = periodo(q), nome = String(q.get("usuario") || "");
  const fe = feitas(de, ate).filter((f) => f.usuario === nome), es = esperas(de, ate).filter((e) => e.pego_por === nome);
  const l = fe.map((f) => {
    const e = es.find((x) => x.tipo === f.tipo && x.ref === f.ref && x.pego_em === f.ini);
    return { tipo: f.tipo, descricao: f.descricao, ini: f.ini, fim: f.fim, minutos: Math.round(minutos(f.ini, f.fim)), itens: f.itens, semDiv: f.semDiv, obs: f.obs, espera: e ? Math.round(e.min) : null };
  });
  const min = l.reduce((s, x) => s + x.minutos, 0);
  return { de, ate, usuario: nome, tarefas: l.length, itens: l.reduce((s, x) => s + x.itens, 0), minutos: min, linhas: l };
}
