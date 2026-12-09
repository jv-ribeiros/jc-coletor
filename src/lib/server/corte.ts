// Corte do pedido no Lieto ao encerrar a conferência com divergência, e o estorno dele (design/pages/conferencia-corte-estorno_v1.html).
//
// Grava como uma alteração feita pelo próprio Lieto: o pedido de ANTES vai para o histórico de alterações (DPEDIDOS1/DPEDIDOS2,
// TIPREG 'A', com o motivo em MOTDEL), a quantidade do item vira a conferida (item com zero sai do pedido) e o resto acompanha:
//   PEDIDOS2  QNTPRO; ST/FCP do item (VALSUB, BASSUB, VALFCP) na mesma proporção. Nenhum outro campo do item (VDEPED fica como está).
//   PEDIDOS1  TOTPED = antes − mercadoria − ST − IPI cortados (acréscimo e o resto ficam); PESBRU/PESLIQ pelo cadastro; VALSUB/VALIPI.
//   PEDIDOS4  parcelas na proporção do total novo; a última fecha os centavos.
//   Estoque   nada direto: o gatilho do Lieto (TRG_COMPENSAESTOQUE_PEDIDOS2) refaz a reserva quando o item muda.
// O que veio A MAIS não aumenta o pedido. As linhas mexidas são guardadas inteiras (o DPEDIDOS2 não tem todas as colunas do item):
// o estorno devolve exatamente o que era, se ninguém mexeu no pedido depois.
import { Erro, agora, obsErp, r4, type Usuario } from "./comum";
import { consultar, executar, hoje, lerBlob, num, txt, type Conexao } from "./fb";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const r2 = (x: number) => Math.round(x * 100) / 100;
export type LinhaCorte = { numide: number; codpro: string; nompro: string; antes: number; depois: number; motivo: string; prepro: number; linha: Row };
export type PlanoCorte = {
  pedido: number; linhas: LinhaCorte[]; amais: { codpro: string; nompro: string; qtd: number; conferido: number }[];
  total: [number, number]; pesbru: [number, number]; pesliq: [number, number]; valsub: [number, number]; valipi: [number, number];
  parcelas: { numide: number; antes: number; depois: number }[]; itens: [number, number];
};

// linha inteira do item em JSON (datas e horas com marca, para voltarem como data)
const guardar = (r: Row) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? { $d: v.toISOString() } : v]));
const voltar = (v: unknown) => (v && typeof v === "object" && "$d" in (v as Row) ? new Date((v as Row).$d) : v);

// fica[codpro] = quanto vai ficar (o conferido, no máximo o do pedido); nomes e motivos para a tela e o histórico
export async function planoCorte(t: Conexao, pedido: number, fica: Map<string, { qtd: number; conferido: number; nompro: string; motivo?: string }>): Promise<PlanoCorte> {
  const cab = (await consultar(t, "select numdoc, sitdoc, datfat, totped, pesbru, pesliq, valsub, valipi from pedidos1 where numdoc = ?", [pedido]))[0];
  if (!cab) throw new Erro(`Pedido ${pedido} não encontrado no Lieto.`, 404);
  if (cab.DATFAT || txt(cab.SITDOC) !== "PED") throw new Erro(`O pedido ${pedido} já foi faturado: não dá para cortar.`);
  const ls = await consultar(t, `select b.*, p.pesbru pbcad, p.pesliq plcad from pedidos2 b join produtos p on p.codpro = b.codpro where b.numdoc = ? and b.baiest = 'S' order by b.numide`, [pedido]);
  const todas = num((await consultar(t, "select count(*) n from pedidos2 where numdoc = ?", [pedido]))[0].N);
  const resto = new Map([...fica].map(([k, v]) => [k, Math.min(v.conferido, v.qtd)]));
  const linhas: LinhaCorte[] = [];
  let merc = 0, st = 0, ipi = 0, pb = 0, pl = 0;
  for (const l of ls) {
    const cod = txt(l.CODPRO), q = r4(num(l.QNTPRO));
    if (!resto.has(cod)) continue;
    const nova = r4(Math.max(0, Math.min(q, resto.get(cod)!)));
    resto.set(cod, r4(resto.get(cod)! - nova));
    if (nova === q) continue;
    const sai = r4(q - nova), f = q ? nova / q : 0, base = { ...l }; delete base.PBCAD; delete base.PLCAD;
    merc += sai * num(l.PREPRO); st += num(l.VALSUB) * (1 - f); ipi += (sai * num(l.PREPRO) * num(l.ALIIPI)) / 100; pb += sai * num(l.PBCAD); pl += sai * num(l.PLCAD);
    linhas.push({ numide: num(l.NUMIDE), codpro: cod, nompro: fica.get(cod)!.nompro, antes: q, depois: nova, motivo: fica.get(cod)!.motivo || "", prepro: num(l.PREPRO), linha: guardar(base) });
  }
  const amais = [...fica].filter(([, v]) => v.conferido > v.qtd).map(([codpro, v]) => ({ codpro, nompro: v.nompro, qtd: v.qtd, conferido: v.conferido }));
  const tot0 = r2(num(cab.TOTPED)), vipi0 = num(cab.VALIPI), tot1 = r2(tot0 - merc - st - (vipi0 > 0 ? ipi : 0));
  const parc = await consultar(t, "select numide, valpar from pedidos4 where numdoc = ? order by numide", [pedido]);
  const soma = r2(parc.reduce((s, p) => s + num(p.VALPAR), 0)), fr = tot0 ? tot1 / tot0 : 0;
  const novas = parc.map((p) => r2(num(p.VALPAR) * fr));
  if (novas.length && Math.abs(soma - tot0) < 0.05) novas[novas.length - 1] = r2(tot1 - novas.slice(0, -1).reduce((s, v) => s + v, 0));
  const saem = linhas.filter((l) => !l.depois).length;
  return {
    pedido, linhas, amais, total: [tot0, tot1], pesbru: [num(cab.PESBRU), Math.max(0, r2(num(cab.PESBRU) - pb))], pesliq: [num(cab.PESLIQ), Math.max(0, r2(num(cab.PESLIQ) - pl))],
    valsub: [num(cab.VALSUB), Math.max(0, r2(num(cab.VALSUB) - st))], valipi: [vipi0, vipi0 > 0 ? Math.max(0, r2(vipi0 - ipi)) : vipi0],
    parcelas: parc.map((p, k) => ({ numide: num(p.NUMIDE), antes: num(p.VALPAR), depois: novas[k] })), itens: [todas, todas - saem],
  };
}

// histórico de alterações do Lieto: copia o pedido como está agora (cabeçalho e itens), com o motivo
const cols = new Map<string, string>();
async function colunas(t: Conexao, de: string, para: string) {
  const k = `${de}>${para}`;
  if (!cols.has(k)) cols.set(k, (await consultar(t, `select trim(a.rdb$field_name) f from rdb$relation_fields a where a.rdb$relation_name = ? and exists
    (select 1 from rdb$relation_fields b where b.rdb$relation_name = ? and b.rdb$field_name = a.rdb$field_name) and trim(a.rdb$field_name) not in ('NUMDEL','DATDEL','HORDEL','CODDEL','MOTDEL','TIPREG')`, [de, para])).map((r) => txt(r.F)).join(", "));
  return cols.get(k)!;
}
export async function guardarHistorico(t: Conexao, pedido: number, motivo: string, u: Usuario) {
  const c1 = await colunas(t, "PEDIDOS1", "DPEDIDOS1"), c2 = await colunas(t, "PEDIDOS2", "DPEDIDOS2");
  const numdel = num((await consultar(t, "select gen_id(gen_dpedidos1, 1) n from rdb$database"))[0].N);
  await consultar(t, `insert into dpedidos1 (numdel, datdel, hordel, coddel, motdel, tipreg, ${c1}) select ?, ?, ?, ?, ?, 'A', ${c1} from pedidos1 where numdoc = ?`,
    [numdel, hoje(), agora().slice(11, 16), u.codfun, obsErp(motivo, 100), pedido]);
  await consultar(t, `insert into dpedidos2 (numdel, ${c2}) select ?, ${c2} from pedidos2 where numdoc = ?`, [numdel, pedido]);
  return numdel;
}

async function anotar(t: Conexao, pedido: number, texto: string) {
  const p = (await consultar(t, "select obsint from pedidos1 where numdoc = ?", [pedido]))[0];
  const atual = (await lerBlob(p?.OBSINT)).trimEnd();
  await consultar(t, "update pedidos1 set obsint = ? where numdoc = ?", [atual ? `${atual}\r\n${texto}` : texto, pedido]);
}

export async function aplicarCorte(t: Conexao, p: PlanoCorte, numConf: number, u: Usuario) {
  if (!p.linhas.length) return null;
  const mot = `CORTE CONF ${numConf}: ${p.linhas.map((l) => `${l.codpro} ${l.motivo}`).join("; ")}`;
  const numdel = await guardarHistorico(t, p.pedido, mot, u);
  for (const l of p.linhas) {
    if (!l.depois) { await executar(t, "delete from pedidos2 where numide = ?", [l.numide]); continue; }
    const f = l.antes ? l.depois / l.antes : 0, x = l.linha;
    await executar(t, "update pedidos2 set qntpro = ?, valsub = ?, bassub = ?, valfcp = ? where numide = ?", [l.depois, r2(num(x.VALSUB) * f), r2(num(x.BASSUB) * f), r2(num(x.VALFCP) * f), l.numide]);
  }
  await executar(t, "update pedidos1 set totped = ?, pesbru = ?, pesliq = ?, valsub = ?, valipi = ? where numdoc = ?", [p.total[1], p.pesbru[1], p.pesliq[1], p.valsub[1], p.valipi[1], p.pedido]);
  for (const x of p.parcelas) if (x.antes !== x.depois) await executar(t, "update pedidos4 set valpar = ? where numide = ?", [x.depois, x.numide]);
  await anotar(t, p.pedido, obsErp(`CORTE NA CONFERENCIA ${numConf} (${u.nome}): ${p.linhas.map((l) => `${l.codpro} ${l.antes}>${l.depois} ${l.motivo}`).join("; ")}`, 500));
  return numdel;
}

// O pedido continua como o corte deixou? (ninguém mexeu nele depois) — só então o estorno desfaz o corte
export async function corteIntacto(t: Conexao, p: PlanoCorte) {
  const cab = (await consultar(t, "select totped, datfat, sitdoc from pedidos1 where numdoc = ?", [p.pedido]))[0];
  if (!cab) return "O pedido não existe mais no Lieto.";
  if (cab.DATFAT || txt(cab.SITDOC) !== "PED") return "O pedido já foi faturado.";
  if (Math.abs(r2(num(cab.TOTPED)) - p.total[1]) > 0.009) return "O pedido foi alterado no Lieto depois do corte.";
  for (const l of p.linhas) {
    const x = (await consultar(t, "select qntpro from pedidos2 where numide = ?", [l.numide]))[0];
    if (l.depois ? !x || r4(num(x.QNTPRO)) !== l.depois : !!x) return "O pedido foi alterado no Lieto depois do corte.";
  }
  return "";
}

export async function desfazerCorte(t: Conexao, p: PlanoCorte, numConf: number, motivo: string, u: Usuario) {
  const numdel = await guardarHistorico(t, p.pedido, `ESTORNO CORTE CONF ${numConf}: ${motivo}`, u);
  for (const l of p.linhas) {
    const x = l.linha;
    if (!l.depois) {
      const ks = Object.keys(x);
      await consultar(t, `insert into pedidos2 (${ks.join(", ")}) values (${ks.map(() => "?").join(", ")})`, ks.map((k) => voltar(x[k])));
    } else await executar(t, "update pedidos2 set qntpro = ?, valsub = ?, bassub = ?, valfcp = ? where numide = ?", [l.antes, num(x.VALSUB), num(x.BASSUB), num(x.VALFCP), l.numide]);
  }
  await executar(t, "update pedidos1 set totped = ?, pesbru = ?, pesliq = ?, valsub = ?, valipi = ? where numdoc = ?", [p.total[0], p.pesbru[0], p.pesliq[0], p.valsub[0], p.valipi[0], p.pedido]);
  for (const x of p.parcelas) if (x.antes !== x.depois) await executar(t, "update pedidos4 set valpar = ? where numide = ?", [x.antes, x.numide]);
  return numdel;
}
export { anotar as anotarPedido };
