// Conferência de expedição por pedido (a fila pode ser aberta por romaneio), gravada nas tabelas do próprio Lieto.
// Dois modos, do usuário (liberação "Conferência: ver quantidade e local"; administrador vê sempre), congelados na abertura. SEPARACAO: mostra local e quantidade, quem separa já confere, recusa leitura
// a mais e o que não tem fica como falta, esperando a gestão (encerrar ou cancelar). CEGA: não mostra nada e reconfere o que divergir:
//   1ª contagem (cega) -> QNTCON. O que divergir vai para reconferência (cega) -> QNTREC, com NUMREC = ordem.
//   Tudo certo: DATCON/HORCON/CODCON. Encerrar com divergência (gestão): DATENC/HORENC/CODENC.
// Por ROMANEIO: soma por produto só os pedidos ainda não conferidos (os já conferidos, ou em conferência, ficam de fora). Batendo,
// grava uma conferência POR PEDIDO, que é como o Lieto tem todas. A lista de pedidos é congelada na abertura.
// A contagem em andamento fica no SQLite; no fim grava tudo no Lieto numa transação. Não mexe em estoque nem na situação do pedido
// (só preenche PEDIDOS1.DATSEP e, conferido, DATCON/DATADI se estiverem vazios).
import { db } from "./db";
import * as erp from "./erp";
import { adicionais, cods, fatores } from "./cadastro";
import * as ddl from "./ddl";
import { ve } from "./permissoes";
import { Erro, agora, chave, evento, limparObs, obsErp, r4, type Usuario } from "./comum";
import { comConexao, consultar, dataDe, emTransacao, executar, hoje, iso, lerBlob, num, txt, type Conexao } from "./fb";
import { funcoes as funcoesImpressao } from "./impressao";
import { aplicarCorte, anotarPedido, corteIntacto, desfazerCorte, planoCorte, type PlanoCorte } from "./corte";
import { registrarPedido, resolverPedidos } from "./historico";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Ped = { pedido: number; itens: Record<string, number> };
type Item = { codpro: string; nompro: string; unipro: string; qtd: number; codigos: string[]; fatores?: Record<string, number>; con: number; rec: number; numrec: number; local?: string; falta?: boolean };
type Modo = "CEGA" | "SEPARACAO";
// antes era do Sistema (conferencia.modo); a migração 1.2.9 passou para a liberação de cada um
const modoDe = (u: Usuario): Modo => (ve(u, "conferencia_ver") ? "SEPARACAO" : "CEGA");
// Na separação: se o produto pode ser confirmado pela bipagem (nem toda empresa tem coletor). Sem isto, confirma na tela.
export const bipar = () => (db().prepare("SELECT valor FROM opcoes WHERE chave = 'conferencia.bipar'").get() as Row | undefined)?.valor === "S";
// Empresas que liberam o pedido pelo PCP do Lieto (PEDIDOS1.DATPCP). Nelas, só vai para a fila o pedido liberado; nas outras,
// pedido pendente já está pronto para separar. Nenhuma marcada = ninguém espera o PCP.
export const pcpEmpresas = (): number[] => { try { const v = JSON.parse((db().prepare("SELECT valor FROM opcoes WHERE chave = 'conferencia.pcp'").get() as Row | undefined)?.valor || "[]"); return Array.isArray(v) ? v.map(Number).filter(Boolean) : []; } catch { return []; } };
export const opcoes = async () => ({ bipar: bipar(), pcp: pcpEmpresas(), empresas: await erp.empresas() });
export async function salvarModo(b: Row, u: Usuario) {
  const existe = new Set((await erp.empresas()).map((e) => e.codemp)), pcp = [...new Set((Array.isArray(b.pcp) ? b.pcp : pcpEmpresas()).map(Number))].filter(Boolean).sort((x, y) => x - y);
  const nao = pcp.find((e) => !existe.has(e)); if (nao) throw new Erro(`A empresa ${nao} não existe no Lieto.`);
  const antes = pcpEmpresas();
  db().prepare("INSERT INTO opcoes (chave, valor) VALUES ('conferencia.bipar', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(b.bipar ? "S" : "N");
  db().prepare("INSERT INTO opcoes (chave, valor) VALUES ('conferencia.pcp', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(JSON.stringify(pcp));
  evento("sistema", "conferencia", u, "ALTEROU A CONFERÊNCIA", { bipar: !!b.bipar, ...(JSON.stringify(antes) !== JSON.stringify(pcp) ? { pcp } : {}) });
  return opcoes();
}
const separando = (c: Row) => c.modo === "SEPARACAO";
// ordem de andar no estoque: pelo local; sem local vai para o fim
const porLocal = (a: Item, b: Item) => Number(!a.local) - Number(!b.local) || (a.local || "").localeCompare(b.local || "", "pt-BR", { numeric: true }) || a.nompro.localeCompare(b.nompro);

const abertas = () => db().prepare("SELECT id, codfun, usuario, cliente, pedido, romaneio, pedidos, itens, modo, aguarda_em, criado_em FROM conferencias WHERE status IN ('CONTANDO','RECONTANDO')").all() as Row[];
// conferência em andamento que contém o pedido (sozinho ou dentro de um romaneio)
const abertaDe = (numped: number) => abertas().find((a) => a.pedido === numped || (a.pedidos && (JSON.parse(a.pedidos) as Ped[]).some((x) => x.pedido === numped)));
// pedidos em separação no coletor (sozinhos ou dentro de um romaneio): o do romaneio ainda não tem DATSEP no Lieto
export const pedidosAbertos = () => abertas().flatMap((a) => (a.pedido != null ? [Number(a.pedido)] : a.pedidos ? (JSON.parse(a.pedidos) as Ped[]).map((x) => x.pedido) : []));
const romaneioAberto =(rom: number) => abertas().find((a) => a.pedido == null && a.romaneio === rom);
const ler = (id: number) => {
  const c = db().prepare("SELECT * FROM conferencias WHERE id = ?").get(id) as Row | undefined;
  if (!c) throw new Erro("Conferência não encontrada.", 404);
  return { ...c, itens: JSON.parse(c.itens) as Item[] } as Row & { itens: Item[] };
};
const gravarItens = (id: number, itens: Item[], status: string) => db().prepare("UPDATE conferencias SET itens = ?, status = ? WHERE id = ?").run(JSON.stringify(itens), status, id);
const noLieto = async (t: Conexao, numped: number) => (await consultar(t, "select first 1 numide, datcon, datenc from conferencias1 where numped = ? order by numide desc", [numped]))[0];
const final = (i: Item) => (i.numrec > 0 ? i.rec : i.con);

// Linhas da fila: pedidos de um romaneio, um pedido, a busca ou a fila do coletor. Com entrega, cidade, tamanho e o PCP do Lieto (PEDIDOS1).
const dia = (v: unknown) => (v instanceof Date ? iso(v) : v ? String(v).slice(0, 10) : "");
// data e hora (o DATPCP é timestamp); meia-noite = o Lieto gravou só o dia
const diaHora = (v: unknown) => { if (!(v instanceof Date)) return v ? String(v).slice(0, 16).replace("T", " ") : ""; const h = v.getHours(), m = v.getMinutes(); return h || m ? `${iso(v)} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : iso(v); };
const CAMPOS = `a.numdoc, a.codemp, a.numrom, a.ordrom, a.sitdoc, a.datdoc, a.datent, a.datpcp, a.datsep, a.datcon, a.datfat, a.datexp, a.qntvol, a.pesbru, b.nomcli, b.cidcli, b.estcli,
  (select first 1 r.nomrot from rotas r where r.codrot = a.codrot) nomrot, (select count(*) from pedidos2 x where x.numdoc = a.numdoc and x.baiest = 'S') n,
  (select max(h.numide) from conferencias1 h where h.numped = a.numdoc) h`;
async function linhas(c: Conexao, where: string, args: unknown[], ordem = "a.datent, a.numrom, a.ordrom, a.numdoc") {
  const l = await consultar(c, `select first 300 ${CAMPOS} from pedidos1 a left join clientes b on b.codcli = a.codcli where ${where} order by ${ordem}`, args);
  const hs = l.map((x) => num(x.H)).filter(Boolean), est = new Map<number, Row>();
  if (hs.length) for (const h of await consultar(c, `select numide, datcon, datenc, codcon from conferencias1 where numide in (${hs.join(",")})`)) est.set(num(h.NUMIDE), h);
  const aqui = new Map((db().prepare("SELECT pedido, MAX(fim_em) fim, usuario FROM conferencias WHERE status = 'CONFERIDA' AND pedido IS NOT NULL GROUP BY pedido").all() as Row[]).map((x) => [x.pedido, x]));
  const pcp = new Set(pcpEmpresas());
  return l.map((x) => {
    const n = num(x.NUMDOC), a = abertaDe(n), h = est.get(num(x.H)), fe = aqui.get(n), usaPcp = pcp.has(num(x.CODEMP));
    return { pedido: n, romaneio: num(x.NUMROM), ordem: num(x.ORDROM), situacao: txt(x.SITDOC), data: x.DATDOC, entrega: dia(x.DATENT), cliente: txt(x.NOMCLI), cidade: [txt(x.CIDCLI), txt(x.ESTCLI)].filter(Boolean).join("/"), rota: txt(x.NOMROT),
      itens: num(x.N), volumes: num(x.QNTVOL), peso: num(x.PESBRU), codemp: num(x.CODEMP), usaPcp,
      // parado no PCP: empresa que libera pelo PCP, sem DATPCP e sem conferência (a que já começou segue na fila)
      aguardaPcp: usaPcp && !x.DATPCP && !a && !h, liberado: diaHora(x.DATPCP), numide: num(x.H), codfun: a ? num(a.codfun) : 0, pcp: { pcp: dia(x.DATPCP), sep: dia(x.DATSEP), con: dia(x.DATCON), fat: dia(x.DATFAT), exp: dia(x.DATEXP) },
      conferencia: a ? (a.aguarda_em ? "AGUARDA GESTÃO" : "EM ANDAMENTO") : h ? (h.DATCON ? "CONFERIDA" : h.DATENC ? "ENCERRADA" : "ABERTA NO LIETO") : "",
      usuario: a ? `${a.usuario}${a.pedido == null ? ` (romaneio ${a.romaneio})` : ""}` : fe?.usuario || "", desde: a?.criado_em || "", feito: a ? progresso(a) : null, id: a && a.pedido != null ? a.id : null, noRomaneio: !!a && a.pedido == null, conferidoAqui: !!fe };
  });
}
const progresso = (a: Row) => { const it = JSON.parse(a.itens) as Item[]; return separando(a) ? { feito: r4(it.reduce((s, i) => s + i.con, 0)), total: r4(it.reduce((s, i) => s + i.qtd, 0)) } : { feito: it.filter((i) => final(i) > 0).length, total: it.length }; };
// A fila do coletor (design/pages/conferencia-pedidos_v3.html): só o que é para conferir agora, na ordem do PCP.
// Fora: conferido (continua PED até faturar), encerrado e "aberta no Lieto" (qualquer CONFERENCIAS1), o parado no PCP nas empresas
// que liberam por ele, o que está com outra pessoa e o que espera a gestão. O que está com você vem primeiro.
// A busca (número, romaneio ou cliente) e o romaneio continuam mostrando tudo, com a situação de cada um.
export async function fila(q: URLSearchParams, u?: Usuario | null) {
  const rom = Number(q.get("romaneio") || 0), ped = Number(q.get("pedido") || 0), busca = (q.get("q") || "").trim();
  return comConexao(async (c) => {
    if (rom) return linhas(c, "a.numrom = ?", [rom]);
    if (ped) return linhas(c, "a.numdoc = ?", [ped]);
    if (/^\d+$/.test(busca)) return linhas(c, "(a.numdoc = ? or a.numrom = ?)", [Number(busca), Number(busca)]);
    if (busca.length > 1) return linhas(c, "a.sitdoc = 'PED' and a.datfat is null and upper(b.nomcli) containing ?", [busca.toUpperCase()]);
    // o filtro vai no SQL para os conferidos não comerem o limite de 300; o pedido que já começou aqui segue mesmo sem DATPCP
    const pcp = pcpEmpresas(), comecados = abertas().flatMap((a) => (a.pedido != null ? [Number(a.pedido)] : []));
    let w = "a.sitdoc = 'PED' and a.datfat is null and a.datcon is null and not exists (select 1 from conferencias1 h where h.numped = a.numdoc)";
    if (pcp.length) w += ` and (a.datpcp is not null or coalesce(a.codemp, 0) not in (${pcp.join(",")})${comecados.length ? ` or a.numdoc in (${comecados.join(",")})` : ""})`;
    const meu = (x: Row) => !!x.id && !!u && x.codfun === u.codfun;
    const l = (await linhas(c, w, [], "coalesce(a.datpcp, a.datent), a.numdoc"))
      .filter((x) => !x.aguardaPcp && !x.noRomaneio && !x.conferidoAqui && (!x.conferencia || (x.conferencia === "EM ANDAMENTO" && meu(x))));
    return l.sort((x, y) => Number(meu(y)) - Number(meu(x)));
  });
}

// Romaneios dos últimos 30 dias (ROMANEIOS: uma linha por produto; o cabeçalho é a primeira) com caminhão, motorista, rota e andamento.
export async function romaneios() {
  return comConexao(async (c) => {
    const cab = await consultar(c, `select r.numdoc, min(r.datdoc) datdoc, max(r.datfec) datfec, max(r.codmot) codmot, max(r.codcam) codcam from romaneios r where r.datdoc >= current_date - 30 group by r.numdoc order by r.numdoc desc`);
    if (!cab.length) return [];
    const ns = cab.map((x) => num(x.NUMDOC)), ps = await linhas(c, `a.numrom in (${ns.join(",")})`, []);
    const mot = new Map((await consultar(c, "select codmot, nommot from motoristas")).map((x) => [num(x.CODMOT), txt(x.NOMMOT)]));
    const cam = new Map((await consultar(c, "select codcam, nomcam, placam from caminhoes")).map((x) => [num(x.CODCAM), [txt(x.NOMCAM), txt(x.PLACAM)].filter(Boolean).join(" ")]));
    return cab.map((x) => { const l = ps.filter((p) => p.romaneio === num(x.NUMDOC)); return { romaneio: num(x.NUMDOC), saida: dia(x.DATDOC), fechado: !!x.DATFEC, motorista: mot.get(num(x.CODMOT)) || "", caminhao: cam.get(num(x.CODCAM)) || "",
      rotas: [...new Set(l.map((p) => p.rota).filter(Boolean))].join(", "), pedidos: l.length, conferidos: l.filter((p) => ["CONFERIDA", "ENCERRADA"].includes(p.conferencia)).length, andamento: l.filter((p) => ["EM ANDAMENTO", "AGUARDA GESTÃO"].includes(p.conferencia)).length }; }).filter((x) => x.pedidos);
  });
}

// Ficha do pedido antes de começar: cabeçalho, PCP, observação e itens em ordem de local. Não abre conferência.
export async function ficha(n: number) {
  return comConexao(async (c) => {
    const p = (await linhas(c, "a.numdoc = ?", [n]))[0];
    if (!p) throw new Erro(`Pedido ${n} não encontrado.`, 404);
    const cab = (await consultar(c, "select a.obsped, a.datdoc, v.nomven from pedidos1 a left join vendedores v on v.codven = a.codven where a.numdoc = ?", [n]))[0];
    const its = await consultar(c, "select b.codpro, max(p.nompro) nompro, max(p.unipro) unipro, max(p.locpro) locpro, sum(b.qntpro) q from pedidos2 b join produtos p on p.codpro = b.codpro where b.numdoc = ? and b.baiest = 'S' group by b.codpro", [n]);
    const itens = its.map((i) => ({ codpro: txt(i.CODPRO), nompro: txt(i.NOMPRO), unipro: txt(i.UNIPRO), local: txt(i.LOCPRO), qtd: r4(num(i.Q)) })).sort((a, b) => Number(!a.local) - Number(!b.local) || a.local.localeCompare(b.local, "pt-BR", { numeric: true }) || a.nompro.localeCompare(b.nompro));
    return { ...p, vendedor: txt(cab?.NOMVEN), obs: (await lerBlob(cab?.OBSPED)).trim(), criado: cab?.DATDOC ?? null, lista: itens, adesivo: !!funcoesImpressao().volume.impressora };
  });
}

// Conferência de volumes do romaneio: pedidos dele que foram separados ANTES (fora da separação somada do romaneio).
// Contou igual ao QNTVOL: confere. Diferente: só grava se pedirem para corrigir, e aí o QNTVOL do Lieto passa a ser o contado.
export async function volumes(rom: number) {
  const juntos = new Set((db().prepare("SELECT pedidos FROM conferencias WHERE pedido IS NULL AND romaneio = ? AND status = 'CONFERIDA'").all(rom) as Row[]).flatMap((x) => (JSON.parse(x.pedidos) as Ped[]).map((p) => p.pedido)));
  const l = (await comConexao((c) => linhas(c, "a.numrom = ?", [rom]))).filter((p) => p.conferencia === "CONFERIDA" && !juntos.has(p.pedido));
  const ult = new Map((db().prepare("SELECT pedido, contado, esperado, corrigido, usuario, em FROM conf_volumes WHERE romaneio = ? ORDER BY id").all(rom) as Row[]).map((x) => [x.pedido, x]));
  return { romaneio: rom, pedidos: l.map((p) => ({ pedido: p.pedido, cliente: p.cliente, esperado: p.volumes, por: p.usuario, ordem: p.ordem, conferido: ult.get(p.pedido) || null })).sort((a, b) => a.ordem - b.ordem || a.pedido - b.pedido) };
}
export async function conferirVolume(rom: number, b: Row, u: Usuario) {
  const pedido = Number(b.pedido), contado = Number(b.contado);
  if (!Number.isInteger(contado) || contado < 0 || contado > 9999) throw new Erro("Quantidade de volumes inválida.");
  const p = (await volumes(rom)).pedidos.find((x) => x.pedido === pedido);
  if (!p) throw new Erro("Este pedido não está na conferência de volumes deste romaneio.");
  if (contado !== p.esperado && !b.corrigir) return { diferente: true, esperado: p.esperado, contado };
  if (contado !== p.esperado) {
    await ddl.exigir("conferencia");
    await emTransacao((t) => executar(t, "update pedidos1 set qntvol = ? where numdoc = ?", [contado, pedido]));
    evento("conferencia", `romaneio ${rom}`, u, "CORRIGIU VOLUMES", { pedido, antes: p.esperado, contado });
  }
  db().prepare("INSERT INTO conf_volumes (romaneio, pedido, esperado, contado, corrigido, usuario, em) VALUES (?,?,?,?,?,?,?)").run(rom, pedido, p.esperado, contado, contado !== p.esperado ? 1 : 0, u.nome, agora());
  return volumes(rom);
}

// Por pedido, quem começa a separar marca DATSEP no PCP do Lieto (só se vazio). Banco fora do homologado: fica para o fim.
async function marcarSeparando(pedido: number, id: number, u: Usuario) {
  try {
    await ddl.exigir("conferencia");
    const marcou = await emTransacao(async (t) => {
      const p = (await consultar(t, "select datsep from pedidos1 where numdoc = ?", [pedido]))[0];
      if (!p || p.DATSEP) return false;
      await executar(t, "update pedidos1 set datsep = ? where numdoc = ? and datsep is null", [hoje(), pedido]);
      return true;
    });
    // quem marcou o "separado" foi esta conferência: o estorno que devolve à fila limpa de novo
    if (marcou) db().prepare("UPDATE conferencias SET antes = ? WHERE id = ?").run(JSON.stringify({ __sep: { [pedido]: true } }), id);
  }
  catch (e) { evento("conferencia", id, u, "DATSEP FICA PARA O FIM", (e as Error).message); }
}

// Em andamento com este usuário ("Você parou aqui")
export function minhas(u: Usuario) {
  return abertas().filter((a) => a.codfun === u.codfun && !a.aguarda_em).sort((a, b) => b.id - a.id).map((a) => {
    const it = JSON.parse(a.itens) as Item[], soma = (f: (i: Item) => number) => r4(it.reduce((s, i) => s + f(i), 0));
    return { id: a.id, pedido: a.pedido, romaneio: a.romaneio, cliente: a.cliente, ...(separando(a) ? { feito: soma((i) => i.con), total: soma((i) => i.qtd) } : { feito: it.filter((i) => final(i) > 0).length, total: it.length }) };
  });
}

// Na contagem cega o coletor não recebe as quantidades do pedido
function vista(c: Row & { itens: Item[] }, gestao = false) {
  const rec = c.status === "RECONTANDO", sep = separando(c);
  const itens = c.itens.filter((i) => gestao || !rec || i.numrec > 0).map((i) => ({ codpro: i.codpro, nompro: i.nompro, unipro: i.unipro, codigos: i.codigos, fatores: i.fatores || {}, contado: rec ? i.rec : i.con, ...(gestao || sep ? { qtd: i.qtd, local: i.local || "", falta: !!i.falta } : {}), ...(gestao ? { con: i.con, rec: i.rec, numrec: i.numrec } : {}) }));
  const ps = c.pedidos ? (JSON.parse(c.pedidos) as Ped[]).map((x) => x.pedido) : null;
  return { pedidos: ps, id: c.id, pedido: c.pedido, romaneio: c.romaneio, cliente: c.cliente, status: c.status, modo: sep ? "SEPARACAO" : "CEGA", bipar: !sep || bipar(), aguarda: !!c.aguarda_em, erro: c.erro, usuario: c.usuario, numide: c.numide, criado_em: c.criado_em, fim_em: c.fim_em, obs: c.obs || "", obs_fim: c.obs_fim || "", alterado: c.alterado ? JSON.parse(c.alterado) : null,
    corte: gestao && c.corte ? (({ linhas, total }: PlanoCorte) => ({ linhas: linhas.map(({ linha: _l, ...x }) => x), total }))(JSON.parse(c.corte)) : null,
    estornado: c.estornado_em ? { em: c.estornado_em, por: c.estornado_por, motivo: c.motivo_estorno } : null, itens };
}
export const obter = (id: number, gestao: boolean) => vista(ler(id), gestao);

// Acréscimo (ou redução) no pedido durante a conferência: a lista acompanha o Lieto e o que já foi contado fica.
// Produto novo entra com zero; quantidade nova vale na hora; produto que saiu do pedido some se nada foi contado (contado, fica
// com pedido 0 e aparece como divergência). Na reconferência cega, o que mudou e não bate entra na reconferência.
// Roda ao abrir/atualizar a conferência no coletor e na gestão, e antes de concluir ou encerrar.
export async function sincronizar(id: number, u: Usuario | null) {
  const c0 = ler(id);
  if (!["CONTANDO", "RECONTANDO"].includes(c0.status)) return null;
  const peds = c0.pedido != null ? [Number(c0.pedido)] : (JSON.parse(c0.pedidos || "[]") as Ped[]).map((x) => x.pedido);
  if (!peds.length) return null;
  const tem = new Set(c0.itens.map((i) => i.codpro));
  const d = await comConexao(async (t) => {
    const ls = await consultar(t, `select b.numdoc, b.codpro, p.nompro, p.unipro, p.codbar, p.coddum, p.eantri, p.locpro, b.qntpro from pedidos2 b join produtos p on p.codpro = b.codpro
      where b.numdoc in (${peds.join(",")}) and b.baiest = 'S'`);
    if (!ls.length) return null; // pedido sumiu ou ficou sem itens: não mexe (o fim da conferência avisa)
    return { ls, ad: ls.some((x) => !tem.has(txt(x.CODPRO))) ? await adicionais(t) : null };
  });
  if (!d) return null;
  const c = ler(id); // daqui até gravar não há await
  if (!["CONTANDO", "RECONTANDO"].includes(c.status)) return null;
  const porPed = new Map<number, Record<string, number>>(), tot = new Map<string, number>(), info = new Map<string, Row>();
  for (const x of d.ls) {
    const n = num(x.NUMDOC), cod = txt(x.CODPRO), q = num(x.QNTPRO), pe = porPed.get(n) || {};
    pe[cod] = r4((pe[cod] || 0) + q); porPed.set(n, pe); tot.set(cod, r4((tot.get(cod) || 0) + q)); info.set(cod, x);
  }
  const rec = c.status === "RECONTANDO", mud: string[] = [];
  let nr = c.itens.reduce((m, i) => Math.max(m, i.numrec || 0), 0);
  for (const i of c.itens) {
    const q = r4(tot.get(i.codpro) ?? 0);
    if (q === i.qtd) continue;
    mud.push(`${i.nompro}: ${i.qtd} > ${q}`);
    i.qtd = q;
    if (q > i.con) i.falta = false;
    if (rec && !(i.numrec > 0) && i.con !== q) { i.numrec = ++nr; i.rec = 0; }
  }
  c.itens = c.itens.filter((i) => i.qtd > 0 || i.con > 0 || i.rec > 0);
  for (const [cod, q] of tot) {
    if (c.itens.some((i) => i.codpro === cod)) continue;
    const x = info.get(cod)!;
    c.itens.push({ codpro: cod, nompro: txt(x.NOMPRO), unipro: txt(x.UNIPRO), qtd: q, con: 0, rec: 0, numrec: rec ? ++nr : 0, local: txt(x.LOCPRO),
      codigos: [cod, txt(x.CODBAR), txt(x.CODDUM), txt(x.EANTRI), ...cods(d.ad?.get(cod))].filter(Boolean), fatores: fatores(d.ad?.get(cod)) });
    mud.push(`novo ${txt(x.NOMPRO)}: ${q}`);
  }
  if (!mud.length) return null;
  gravarItens(id, c.itens, c.status);
  const extra = c.pedido == null ? JSON.stringify(peds.map((n) => ({ pedido: n, itens: porPed.get(n) || {} }))) : null;
  db().prepare(`UPDATE conferencias SET alterado = ?${extra ? ", pedidos = ?" : ""} WHERE id = ?`).run(JSON.stringify({ em: agora(), mud }), ...(extra ? [extra] : []), id);
  evento("conferencia", id, u, "PEDIDO ALTERADO NO LIETO", mud.join("; "));
  return mud;
}

export async function abrir(b: Row, u: Usuario) {
  const pedido = Number(b.pedido);
  if (!Number.isInteger(pedido) || pedido <= 0) throw new Erro("Pedido inválido.");
  const ja = abertaDe(pedido);
  if (ja) { if (ja.pedido == null) throw new Erro(`Este pedido está na conferência do romaneio ${ja.romaneio} (${ja.usuario}).`); return obter(ja.id, false); }
  const d = await comConexao(async (c) => {
    const p = (await consultar(c, "select a.numdoc, a.sitdoc, a.numrom, a.codemp, a.datpcp, b.nomcli from pedidos1 a left join clientes b on b.codcli = a.codcli where a.numdoc = ?", [pedido]))[0];
    if (!p) throw new Erro(`Pedido ${pedido} não encontrado.`, 404);
    if (!["PED", "FAT"].includes(txt(p.SITDOC))) throw new Erro(`Pedido na situação ${txt(p.SITDOC)}: só confere PED ou FAT.`);
    const h = await noLieto(c, pedido);
    if (h) throw new Erro(`Pedido já tem conferência no Lieto (nº ${num(h.NUMIDE)}, ${h.DATCON ? "conferida" : h.DATENC ? "encerrada" : "aberta"}).`);
    if (!p.DATPCP && pcpEmpresas().includes(num(p.CODEMP))) throw new Erro(`Pedido ${pedido} aguardando liberação no PCP.`);
    const ad = await adicionais(c);
    const its = await consultar(c, "select b.codpro, max(p.nompro) nompro, max(p.unipro) unipro, max(p.codbar) codbar, max(p.coddum) coddum, max(p.eantri) eantri, max(p.locpro) locpro, sum(b.qntpro) q from pedidos2 b join produtos p on p.codpro = b.codpro where b.numdoc = ? and b.baiest = 'S' group by b.codpro order by 2", [pedido]);
    if (!its.length) throw new Erro("Pedido sem itens.");
    return { rom: num(p.NUMROM), cli: txt(p.NOMCLI), itens: its.map((i): Item => ({ codpro: txt(i.CODPRO), nompro: txt(i.NOMPRO), unipro: txt(i.UNIPRO), qtd: r4(num(i.Q)), con: 0, rec: 0, numrec: 0, local: txt(i.LOCPRO),
      codigos: [txt(i.CODPRO), txt(i.CODBAR), txt(i.CODDUM), txt(i.EANTRI), ...cods(ad.get(txt(i.CODPRO)))].filter(Boolean), fatores: fatores(ad.get(txt(i.CODPRO))) })) };
  });
  const modo = modoDe(u), ja2 = abertaDe(pedido); if (ja2) { if (ja2.pedido == null) throw new Erro(`Este pedido está na conferência do romaneio ${ja2.romaneio}.`); return obter(ja2.id, false); }
  const id = Number(db().prepare("INSERT INTO conferencias (pedido, romaneio, cliente, itens, modo, status, codfun, usuario, criado_em) VALUES (?,?,?,?,?,'CONTANDO',?,?,?)").run(pedido, d.rom, d.cli, JSON.stringify(modo === "SEPARACAO" ? [...d.itens].sort(porLocal) : d.itens), modo, u.codfun, u.nome, agora()).lastInsertRowid);
  evento("conferencia", id, u, "ABRIU", { pedido, modo });
  await marcarSeparando(pedido, id, u);
  return obter(id, false);
}

// O que entra e o que fica de fora do romaneio (antes de abrir)
export async function romaneio(rom: number) {
  if (!Number.isInteger(rom) || rom <= 0) throw new Erro("Romaneio inválido.");
  const l = await fila(new URLSearchParams({ romaneio: String(rom) })), ab = romaneioAberto(rom);
  const motivo = (x: Row) => (!["PED", "FAT"].includes(x.situacao) ? `situação ${x.situacao}` : x.conferencia ? x.conferencia.toLowerCase() : x.aguardaPcp ? "aguardando PCP" : x.itens ? "" : "sem itens");
  const todos = l.map((x) => ({ pedido: x.pedido, cliente: x.cliente, motivo: motivo(x) }));
  return { romaneio: rom, aberta: ab ? { id: ab.id, usuario: ab.usuario } : null, entram: todos.filter((x) => !x.motivo), fora: todos.filter((x) => x.motivo) };
}

export async function abrirRomaneio(b: Row, u: Usuario) {
  const rom = Number(b.romaneio), r = await romaneio(rom);
  if (r.aberta) return obter(r.aberta.id, false);
  if (!r.entram.length) throw new Erro(r.fora.length ? "Todos os pedidos deste romaneio já foram conferidos (ou não podem ser)." : "Romaneio sem pedidos.");
  const d = await comConexao(async (c) => {
    const ns = r.entram.map((x) => x.pedido), ad = await adicionais(c);
    const ls = await consultar(c, `select a.numdoc, b.codpro, p.nompro, p.unipro, p.codbar, p.coddum, p.eantri, p.locpro, b.qntpro from pedidos1 a join pedidos2 b on b.numdoc = a.numdoc
      join produtos p on p.codpro = b.codpro where a.numdoc in (${ns.join(",")}) and b.baiest = 'S'`);
    const ps = new Map<number, Ped>(), it = new Map<string, Item>();
    for (const x of ls) {
      const n = num(x.NUMDOC), cod = txt(x.CODPRO), q = num(x.QNTPRO);
      const pe = ps.get(n) ?? { pedido: n, itens: {} }; pe.itens[cod] = r4((pe.itens[cod] || 0) + q); ps.set(n, pe);
      const i = it.get(cod) ?? { codpro: cod, nompro: txt(x.NOMPRO), unipro: txt(x.UNIPRO), qtd: 0, con: 0, rec: 0, numrec: 0, local: txt(x.LOCPRO), codigos: [cod, txt(x.CODBAR), txt(x.CODDUM), txt(x.EANTRI), ...cods(ad.get(cod))].filter(Boolean), fatores: fatores(ad.get(cod)) };
      i.qtd = r4(i.qtd + q); it.set(cod, i);
    }
    return { pedidos: [...ps.values()], itens: [...it.values()].sort((a, b) => a.nompro.localeCompare(b.nompro)) };
  });
  // daqui até o INSERT não há await: ninguém abre um destes pedidos no meio
  const ja = romaneioAberto(rom); if (ja) return obter(ja.id, false);
  const modo = modoDe(u), preso = d.pedidos.find((x) => abertaDe(x.pedido));
  if (preso) throw new Erro(`O pedido ${preso.pedido} acabou de entrar em conferência. Abra o romaneio de novo.`, 409);
  const id = Number(db().prepare("INSERT INTO conferencias (pedido, romaneio, cliente, itens, pedidos, modo, status, codfun, usuario, criado_em) VALUES (NULL,?,?,?,?,?,'CONTANDO',?,?,?)")
    .run(rom, `${d.pedidos.length} pedido(s)${r.fora.length ? `, ${r.fora.length} fora` : ""}`, JSON.stringify(modo === "SEPARACAO" ? [...d.itens].sort(porLocal) : d.itens), JSON.stringify(d.pedidos), modo, u.codfun, u.nome, agora()).lastInsertRowid);
  evento("conferencia", id, u, "ABRIU ROMANEIO", { romaneio: rom, pedidos: d.pedidos.map((x) => x.pedido), fora: r.fora.map((x) => x.pedido) });
  return obter(id, false);
}

// modo "soma" (leitura) ou "fixa" (digitado). uid evita contar duas vezes se a rede cair.
export function contar(id: number, b: Row, u: Usuario) {
  const c = ler(id);
  if (!["CONTANDO", "RECONTANDO"].includes(c.status)) throw new Erro("Conferência já finalizada.");
  const uid = String(b.uid || "").slice(0, 40), cod = chave(b.codigo), q = r4(b.qtd), rec = c.status === "RECONTANDO";
  if (!uid) throw new Erro("Leitura sem identificador.");
  if (db().prepare("SELECT 1 FROM conf_leituras WHERE uid = ?").get(uid)) return vista(c);
  if (c.aguarda_em) throw new Erro("Este pedido está esperando a gestão.");
  if (!Number.isFinite(q) || q < 0 || q > 999999 || (b.modo !== "fixa" && q <= 0)) throw new Erro("Quantidade inválida.");
  const i = c.itens.find((x) => x.codigos.some((y) => chave(y) === cod));
  if (!i) throw new Erro("Este produto não é deste pedido.");
  if (rec && !(i.numrec > 0)) throw new Erro(`${i.nompro} já está certo: não precisa reconferir.`);
  const k = rec ? "rec" : "con", novo = b.modo === "fixa" ? q : r4(i[k] + q);
  if (separando(c)) { if (novo > i.qtd) throw new Erro(`Passa do pedido: são ${i.qtd.toLocaleString("pt-BR")} ${i.unipro}.`); i.falta = false; }
  i[k] = novo;
  db().prepare("INSERT INTO conf_leituras (uid, conf_id, codpro, qtd, modo, usuario, em) VALUES (?,?,?,?,?,?,?)").run(uid, id, i.codpro, q, b.modo === "fixa" ? "FIXA" : "SOMA", u.nome, agora());
  gravarItens(id, c.itens, c.status);
  return vista(c);
}

// Com separação: "não tem" (o que já foi pego fica contado) e voltar a separar antes de a gestão decidir
export function falta(id: number, b: Row, u: Usuario) {
  const c = ler(id), i = c.itens.find((x) => x.codpro === String(b.codpro || ""));
  if (c.status !== "CONTANDO" || c.aguarda_em || !separando(c)) throw new Erro("Só vale na separação em andamento.");
  if (!i) throw new Erro("Este produto não é deste pedido.");
  i.falta = i.con < i.qtd;
  gravarItens(id, c.itens, c.status);
  evento("conferencia", id, u, "NÃO TEM", { codpro: i.codpro, pego: i.con, pedido: i.qtd });
  return vista(ler(id));
}
export function voltar(id: number, u: Usuario) {
  const c = ler(id);
  if (c.status !== "CONTANDO" || !c.aguarda_em || emAndamento.has(id)) throw new Erro("Este pedido não está esperando a gestão.");
  for (const i of c.itens) i.falta = false;
  gravarItens(id, c.itens, c.status);
  db().prepare("UPDATE conferencias SET aguarda_em = NULL WHERE id = ?").run(id);
  evento("conferencia", id, u, "VOLTOU A SEPARAR");
  return obter(id, false);
}

// Etiquetas › Volume: imprimir os adesivos já registra a quantidade de volumes no pedido (PEDIDOS1.QNTVOL), mesmo com a conferência
// em aberto. Pedido faturado não muda (a nota já saiu com os volumes dela). O fim da conferência pergunta de novo, já com este número.
export async function registrarVolumes(pedido: number, total: number, u: Usuario) {
  if (!Number.isInteger(total) || total < 1 || total > 9999) return null;
  await ddl.exigir("conferencia");
  const antes = await emTransacao(async (t) => {
    const p = (await consultar(t, "select qntvol, datfat from pedidos1 where numdoc = ?", [pedido]))[0];
    if (!p || p.DATFAT || num(p.QNTVOL) === total) return null;
    await executar(t, "update pedidos1 set qntvol = ? where numdoc = ?", [total, pedido]);
    return num(p.QNTVOL);
  });
  if (antes !== null) evento("conferencia", pedido, u, "VOLUMES PELA ETIQUETA", `${antes} > ${total}`);
  return antes;
}

const emAndamento = new Set<number>();
// Fecha a contagem: confere tudo certo -> grava; divergiu -> abre/continua a reconferência só dos divergentes
// Volumes (PEDIDOS1.QNTVOL) de cada pedido, pedidos no fim: sem eles não conclui. 428 = o coletor pergunta e chama de novo.
function lerVolumes(c: Row, v: unknown): Record<string, number> {
  const ps = c.pedido != null ? [c.pedido] : (JSON.parse(c.pedidos) as Ped[]).map((x) => x.pedido), m = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, out: Record<string, number> = {};
  for (const p of ps) { const n = Number(m[p]); if (!Number.isInteger(n) || n < 1 || n > 9999) throw new Erro("Informe os volumes.", 428); out[p] = n; }
  return out;
}
export async function fechar(id: number, u: Usuario, obs?: unknown, vols?: unknown) {
  await sincronizar(id, u);
  const c = ler(id);
  if (!["CONTANDO", "RECONTANDO"].includes(c.status)) throw new Erro("Conferência já finalizada.");
  if (c.aguarda_em) throw new Erro("Este pedido está esperando a gestão.");
  guardarObs(id, "obs", obs);
  const div = c.itens.filter((i) => final(i) !== i.qtd);
  if (div.length && separando(c)) {
    const sem = div.filter((i) => !i.falta).length;
    if (sem) throw new Erro(`Falta separar ${sem} item(ns).`);
    db().prepare("UPDATE conferencias SET aguarda_em = ? WHERE id = ?").run(agora(), id);
    evento("conferencia", id, u, "CONCLUIU COM FALTA", div.map((i) => `${i.codpro}: ${i.con} de ${i.qtd}`).join(", "));
    return { ...obter(id, false), divergentes: div.length };
  }
  if (div.length) {
    const primeira = c.status === "CONTANDO"; let n = 0;
    if (primeira) for (const i of div) i.numrec = ++n;
    else for (const i of div) i.rec = 0; // ainda errado: conta de novo
    gravarItens(id, c.itens, "RECONTANDO");
    evento("conferencia", id, u, primeira ? "FOI PARA RECONFERÊNCIA" : "RECONFERÊNCIA AINDA DIVERGENTE", div.map((i) => i.codpro).join(", "));
    return { ...obter(id, false), divergentes: div.length };
  }
  return finalizar(id, u, "CONFERIDA", lerVolumes(c, vols));
}
// Encerrar com divergência = cortar o pedido no Lieto (motivo por produto). cortes = { codpro: motivo }.
export const encerrar = async (id: number, u: Usuario, obs?: unknown, cortes?: unknown) => { await sincronizar(id, u); guardarObs(id, "obs_fim", obs); return finalizar(id, u, "ENCERRADA", undefined, (cortes && typeof cortes === "object" ? cortes : {}) as Record<string, string>); };
function guardarObs(id: number, campo: "obs" | "obs_fim", obs: unknown) {
  if (obs !== undefined) db().prepare(`UPDATE conferencias SET ${campo} = ? WHERE id = ? AND status IN ('CONTANDO','RECONTANDO')`).run(limparObs(obs) || null, id);
}

// A conferência não tem campo de observação no Lieto: vai para a observação INTERNA do pedido (OBSINT; a OBSPED pode ir para a NF-e),
// no fim do que já existe. Todo UPDATE em PEDIDOS1 dispara a compensação de estoque, que regrava a data dela: se o pedido já tem
// compensação e não ia ser alterado (DATSEP preenchido), não mexe e a observação fica só aqui.
async function obsInterna(t: Conexao, pedido: number, texto: string) {
  const p = (await consultar(t, "select datsep, obsint from pedidos1 where numdoc = ?", [pedido]))[0];
  if (!p) return false;
  if (p.DATSEP && (await consultar(t, "select first 1 codide from mestoque where obsest starting with ?", [`COMPENS ESTOQUE PEDIDO N.${pedido} `]))[0]) return false;
  const atual = (await lerBlob(p.OBSINT)).trimEnd();
  // consultar: não passa o texto que já existe para maiúsculas
  await consultar(t, `update pedidos1 set obsint = ?${p.DATSEP ? "" : ", datsep = ?"} where numdoc = ?`, [atual ? `${atual}\r\n${texto}` : texto, ...(p.DATSEP ? [] : [hoje()]), pedido]);
  return true;
}

async function finalizar(id: number, u: Usuario, como: "CONFERIDA" | "ENCERRADA", vols?: Record<string, number>, cortes?: Record<string, string>) {
  if (emAndamento.has(id)) throw new Erro("Já está gravando.");
  emAndamento.add(id);
  try {
    const c = ler(id);
    if (!["CONTANDO", "RECONTANDO"].includes(c.status)) throw new Erro("Conferência já finalizada.");
    const rom = c.pedido == null, ok = como === "CONFERIDA";
    if (rom && !ok) throw new Erro("Romaneio com divergência não encerra somado: não dá para saber de qual pedido é a diferença. Cancele e confira por pedido.");
    await ddl.exigir("conferencia");
    const peds: Ped[] = rom ? JSON.parse(c.pedidos) : [{ pedido: c.pedido, itens: Object.fromEntries(c.itens.map((x) => [x.codpro, x.qtd])) }];
    const antes = (c.numides ? JSON.parse(c.numides) : {}) as Record<string, number>;
    const soAqui: number[] = [];
    const numides = await emTransacao(async (t) => {
      const hs = new Map<number, number>();
      for (const x of peds) { const h = await noLieto(t, x.pedido); if (h) hs.set(x.pedido, num(h.NUMIDE)); }
      // queda depois do commit: são as nossas se os números batem todos
      if (hs.size === peds.length && peds.every((x) => antes[x.pedido] === hs.get(x.pedido))) return antes;
      if (hs.size) throw new Erro(`Já há conferência no Lieto para: ${[...hs.keys()].join(", ")}. Cancele e abra de novo.`, 409);
      // algum pedido mudou no Lieto durante a contagem?
      for (const x of peds) {
        const at = await consultar(t, "select codpro, sum(qntpro) q from pedidos2 where numdoc = ? and baiest = 'S' group by codpro", [x.pedido]);
        const cab = (await consultar(t, "select numrom, sitdoc from pedidos1 where numdoc = ?", [x.pedido]))[0];
        if (!cab || at.length !== Object.keys(x.itens).length || at.some((y) => x.itens[txt(y.CODPRO)] !== r4(num(y.Q)))) throw new Erro(`O pedido ${x.pedido} foi alterado no Lieto durante a conferência. Cancele e confira de novo.`, 409);
        if (rom && num(cab.NUMROM) !== c.romaneio) throw new Erro(`O pedido ${x.pedido} saiu deste romaneio. Cancele e abra de novo.`, 409);
      }
      let n = num((await consultar(t, "select coalesce(max(numide), 0) n from conferencias1"))[0].N);
      const ids: Record<string, number> = {}; for (const x of peds) ids[x.pedido] = ++n;
      db().prepare("UPDATE conferencias SET numides = ? WHERE id = ?").run(JSON.stringify(ids), id); // antes do commit: permite reconciliar
      const hora = agora().slice(11, 19), ini = new Date(Number(c.criado_em.slice(0, 4)), Number(c.criado_em.slice(5, 7)) - 1, Number(c.criado_em.slice(8, 10)));
      // PCP como estava ANTES de gravar: o estorno devolve exatamente isto
      const antesPcp: Record<string, Row> = {};
      for (const x of peds) { const p = (await consultar(t, "select datsep, datcon, funcon, datadi, qntvol from pedidos1 where numdoc = ?", [x.pedido]))[0]; antesPcp[x.pedido] = { datsep: p?.DATSEP ? iso(p.DATSEP as Date) : null, datcon: p?.DATCON ? iso(p.DATCON as Date) : null, funcon: p?.FUNCON ?? null, datadi: p?.DATADI ? iso(p.DATADI as Date) : null, qntvol: num(p?.QNTVOL) }; }
      // corte (encerrada, por pedido): o plano é feito aqui dentro, com o pedido travado na transação
      let corte: PlanoCorte | null = null;
      const fat = !ok && !rom ? (await consultar(t, "select sitdoc, datfat from pedidos1 where numdoc = ?", [c.pedido]))[0] : null;
      if (!ok && !rom && fat && !fat.DATFAT && txt(fat.SITDOC) === "PED") { // pedido já faturado encerra sem corte: a nota já saiu
        const fica = new Map(c.itens.map((i) => [i.codpro, { qtd: i.qtd, conferido: final(i), nompro: i.nompro, motivo: String(cortes?.[i.codpro] || "").trim().slice(0, 60) }]));
        corte = await planoCorte(t, c.pedido, fica);
        const sem = corte.linhas.filter((l) => !l.motivo);
        if (sem.length) throw new Erro(`Escolha o motivo do corte de: ${sem.map((l) => l.nompro).join(", ")}.`, 428);
      }
      const sep = (c.antes ? JSON.parse(c.antes) : {}).__sep;
      db().prepare("UPDATE conferencias SET antes = ?, corte = ? WHERE id = ?").run(JSON.stringify({ ...antesPcp, ...(sep ? { __sep: sep } : {}) }), corte?.linhas.length ? JSON.stringify(corte) : null, id);
      for (const x of peds) {
        const num1 = ids[x.pedido];
        await executar(t, "insert into conferencias1 (numide, numdoc, datdoc, hordoc, codfun, numped, numrom, datcon, horcon, codcon, datenc, horenc, codenc, volcon, nument) values (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, 0)",
          [num1, num1, ini, c.criado_em.slice(11, 19), c.codfun, x.pedido, ok ? hoje() : null, ok ? hora : null, ok ? u.codfun : null, ok ? null : hoje(), ok ? null : hora, ok ? null : u.codfun]);
        let k = 0;
        for (const i of c.itens) {
          const q = x.itens[i.codpro];
          if (q === undefined) continue;
          // romaneio: o total bateu, então cada pedido bate. Produto reconferido entra como reconferência (QNTCON 0 + QNTREC), padrão do Lieto.
          const v = rom ? (i.numrec > 0 ? { con: 0, rec: q, nr: ++k } : { con: q, rec: 0, nr: 0 }) : { con: i.con, rec: i.rec, nr: i.numrec }, visto = v.con > 0 || v.nr > 0;
          await executar(t, "insert into conferencias (numdoc, idepro, codpro, qntpro, qntsal, datcon, funcon, horcon, qntcon, numrom, nument, qntrec, idecon, numrec) values (?, 0, ?, ?, 0, ?, ?, ?, ?, 0, 0, ?, ?, ?)",
            [x.pedido, i.codpro, q, visto ? hoje() : null, visto ? u.codfun : null, visto ? hora.slice(0, 5) : null, v.con, v.rec, num1, v.nr]);
        }
        const o = obsErp([c.obs, c.obs_fim].filter(Boolean).join(" | "), 500);
        if (o && !(await obsInterna(t, x.pedido, `CONFERENCIA ${num1}: ${o}`))) soAqui.push(x.pedido);
        // PCP do Lieto: separado (se vazio) e, conferido, DATCON/FUNCON e DATADI (se vazios) e os volumes
        if (ok) await executar(t, "update pedidos1 set datsep = coalesce(datsep, ?), funcon = case when datcon is null then ? else funcon end, datcon = coalesce(datcon, ?), datadi = coalesce(datadi, ?), qntvol = ? where numdoc = ?", [hoje(), u.codfun, hoje(), hoje(), vols![x.pedido], x.pedido]);
        else await executar(t, "update pedidos1 set datsep = ? where numdoc = ? and datsep is null", [hoje(), x.pedido]);
        if (corte && corte.pedido === x.pedido) await aplicarCorte(t, corte, num1, u);
      }
      return ids;
    });
    const numide = Object.values(numides)[0];
    db().prepare("UPDATE conferencias SET status = ?, erro = NULL, numide = ?, fim_em = ?, fim_por = ? WHERE id = ?").run(como, numide, agora(), u.nome, id);
    evento("conferencia", id, u, como === "CONFERIDA" ? "CONFERIU" : "ENCERROU COM DIVERGÊNCIA", numides);
    const ct = ler(id).corte ? JSON.parse(ler(id).corte) as PlanoCorte : null;
    if (ct) evento("conferencia", id, u, "CORTOU O PEDIDO NO LIETO", ct.linhas.map((l) => `${l.codpro} ${l.antes} > ${l.depois} (${l.motivo})`).join("; "));
    if (soAqui.length) evento("conferencia", id, u, "OBSERVAÇÃO FICOU SÓ AQUI", soAqui.join(", "));
    return { ...obter(id, false), divergentes: 0 };
  } catch (e) {
    db().prepare("UPDATE conferencias SET erro = ? WHERE id = ?").run((e as Error).message, id);
    throw e;
  } finally { emAndamento.delete(id); }
}

export async function cancelar(id: number, u: Usuario, obs?: unknown) {
  if (emAndamento.has(id)) throw new Erro("Está gravando.");
  const c = ler(id);
  if (!["CONTANDO", "RECONTANDO"].includes(c.status)) throw new Erro("Conferência já finalizada.");
  const ids = Object.entries((c.numides ? JSON.parse(c.numides) : {}) as Record<string, number>);
  if (ids.length && num((await comConexao((t) => noLieto(t, Number(ids[0][0]))))?.NUMIDE) === ids[0][1]) throw new Erro("Esta conferência já está no Lieto: feche de novo para reconciliar.");
  db().prepare("UPDATE conferencias SET status = 'CANCELADA', fim_em = ?, fim_por = ?, obs_fim = ? WHERE id = ?").run(agora(), u.nome, limparObs(obs) || null, id);
  evento("conferencia", id, u, "CANCELOU", limparObs(obs));
}
export const listar = () => (db().prepare("SELECT * FROM conferencias ORDER BY id DESC LIMIT 1000").all() as Row[]).map((c) => {
  const it = JSON.parse(c.itens) as Item[];
  return { id: c.id, pedido: c.pedido, romaneio: c.romaneio, cliente: c.cliente, status: c.status, modo: c.modo || "CEGA", aguarda: !!c.aguarda_em, usuario: c.usuario, criado_em: c.criado_em, fim_em: c.fim_em, numide: c.numide, erro: c.erro, pedidos: c.pedidos ? (JSON.parse(c.pedidos) as Ped[]).length : 1, itens: it.length, divergentes: it.filter((i) => final(i) !== i.qtd).length };
});

// ---------- relatório da gestão (tela /conferencia) ----------
// Tudo sai das conferências gravadas aqui (conferencias + conf_leituras); só "na fila" lê o Lieto (a mesma fila do coletor).
// Período: de/ate (AAAA-MM-DD, padrão hoje) pelo início da conferência; "em aberto" é sempre agora.
const PARADA_MIN = 20;
const minutos = (a?: string | null, b?: string | null) => (a && b ? Math.max(0, (new Date(b.replace(" ", "T")).getTime() - new Date(a.replace(" ", "T")).getTime()) / 60000) : 0);
const diaOk = (s: unknown, padrao: string) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : padrao);
function periodo(q: URLSearchParams) {
  const hj = agora().slice(0, 10), de = diaOk(q.get("de"), hj), ate = diaOk(q.get("ate"), hj);
  return de <= ate ? { de, ate } : { de: ate, ate: de };
}
const doPeriodo = (q: URLSearchParams) => { const { de, ate } = periodo(q); return db().prepare("SELECT * FROM conferencias WHERE criado_em >= ? AND criado_em < date(?, '+1 day') ORDER BY id DESC").all(de, ate) as Row[]; };
const linhaLista = (c: Row) => {
  const it = JSON.parse(c.itens) as Item[];
  return { id: c.id, pedido: c.pedido, romaneio: c.romaneio, cliente: c.cliente, status: c.status, modo: c.modo || "CEGA", aguarda: !!c.aguarda_em, usuario: c.usuario, criado_em: c.criado_em, fim_em: c.fim_em, numide: c.numide, erro: c.erro,
    pedidos: c.pedidos ? (JSON.parse(c.pedidos) as Ped[]).length : 1, itens: it.length, divergentes: it.filter((i) => final(i) !== i.qtd).length, minutos: c.fim_em ? Math.round(minutos(c.criado_em, c.fim_em)) : null };
};
export const historico = (q: URLSearchParams) => doPeriodo(q).map(linhaLista);

export async function relatorio(q: URLSearchParams) {
  const { de, ate } = periodo(q), agoraTxt = agora(), conf = doPeriodo(q);
  // em aberto: esperando a gestão primeiro, depois a parada há mais tempo
  const ult = db().prepare("SELECT MAX(em) em FROM conf_leituras WHERE conf_id = ?");
  const abertasL = (db().prepare("SELECT * FROM conferencias WHERE status IN ('CONTANDO','RECONTANDO')").all() as Row[]).map((c) => {
    const it = JSON.parse(c.itens) as Item[], rec = c.status === "RECONTANDO", alvo = rec ? it.filter((i) => i.numrec > 0) : it;
    const ultima = (ult.get(c.id) as Row | undefined)?.em || null, semLer = minutos(ultima || c.criado_em, agoraTxt);
    return { ...linhaLista(c), lidos: alvo.filter((i) => (rec ? i.rec : i.con) > 0).length, total: alvo.length, ultima, minutos: Math.round(minutos(c.criado_em, agoraTxt)),
      semLer: Math.round(semLer), parada: !c.aguarda_em && semLer > PARADA_MIN };
  }).sort((a, b) => Number(b.aguarda) - Number(a.aguarda) || b.semLer - a.semLer);

  // faltas: item a item, só o que é definitivo ou está esperando decisão (cancelada não entra: a contagem foi descartada)
  const faltas: Row[] = [];
  for (const c of [...conf.filter((x) => x.status === "ENCERRADA" || x.status === "CONFERIDA"), ...(db().prepare("SELECT * FROM conferencias WHERE status = 'CONTANDO' AND aguarda_em IS NOT NULL").all() as Row[])]) {
    const esperando = c.status === "CONTANDO";
    // corte feito no Lieto ao encerrar: motivo e valor por produto (um produto pode ter mais de uma linha no pedido)
    const ct = new Map<string, Row>();
    if (c.corte) for (const l of (JSON.parse(c.corte) as PlanoCorte).linhas) { const x = ct.get(l.codpro) || { motivo: l.motivo, cortado: 0, valor: 0 }; x.cortado = r4(x.cortado + l.antes - l.depois); x.valor = Math.round((x.valor + (l.antes - l.depois) * l.prepro) * 100) / 100; ct.set(l.codpro, x); }
    for (const i of JSON.parse(c.itens) as Item[]) {
      const f = r4(i.qtd - final(i));
      if (f === 0) continue;
      const k = ct.get(i.codpro);
      faltas.push({ conf: c.id, quando: esperando ? c.aguarda_em : c.fim_em, pedido: c.pedido, romaneio: c.romaneio, cliente: c.cliente, codpro: i.codpro, nompro: i.nompro, unipro: i.unipro, qtd: i.qtd, conferido: final(i), falta: f, usuario: c.usuario,
        situacao: esperando ? "ESPERANDO" : k ? "CORTADO" : "ENCERRADA", motivo: k?.motivo || null, cortado: k?.cortado ?? null, valorCorte: k?.valor ?? null, cortadoPor: k ? c.fim_por : null });
    }
  }
  faltas.sort((a, b) => String(b.quando || "").localeCompare(String(a.quando || "")));
  const rk = new Map<string, Row>();
  for (const f of faltas) if (f.falta > 0) { const r = rk.get(f.codpro) || { codpro: f.codpro, nompro: f.nompro, unipro: f.unipro, vezes: 0, falta: 0 }; r.vezes++; r.falta = r4(r.falta + f.falta); rk.set(f.codpro, r); }
  const ranking = [...rk.values()].sort((a, b) => b.vezes - a.vezes || b.falta - a.falta);
  // cortes por motivo no período
  const pm = new Map<string, Row>();
  for (const f of faltas) if (f.situacao === "CORTADO") { const r = pm.get(f.motivo) || { motivo: f.motivo, vezes: 0, valor: 0 }; r.vezes++; r.valor = Math.round((r.valor + f.valorCorte) * 100) / 100; pm.set(f.motivo, r); }
  const cortes = [...pm.values()].sort((a, b) => b.valor - a.valor);

  // conferentes e números do período
  const fim = conf.filter((c) => c.status === "CONFERIDA" || c.status === "ENCERRADA");
  const pessoas = new Map<string, Row>();
  for (const c of conf) {
    if (!["CONFERIDA", "ENCERRADA", "CANCELADA"].includes(c.status)) continue;
    const p = pessoas.get(c.usuario) || { usuario: c.usuario, conferencias: 0, itens: 0, conferidas: 0, encerradas: 0, canceladas: 0, min: 0 };
    if (c.status === "CANCELADA") p.canceladas++;
    else { const n = (JSON.parse(c.itens) as Item[]).length; p.conferencias++; p.itens += n; p.min += minutos(c.criado_em, c.fim_em); if (c.status === "CONFERIDA") p.conferidas++; else p.encerradas++; }
    pessoas.set(c.usuario, p);
  }
  const conferentes = [...pessoas.values()].map((p) => ({ usuario: p.usuario, conferencias: p.conferencias, itens: p.itens, semDivergencia: p.conferencias ? Math.round((p.conferidas / p.conferencias) * 100) : null,
    comFalta: p.encerradas, canceladas: p.canceladas, tempoMedio: p.conferencias ? Math.round(p.min / p.conferencias) : null, itensHora: p.min > 0 ? Math.round(p.itens / (p.min / 60)) : null }))
    .sort((a, b) => b.conferencias - a.conferencias);

  let filaN: number | null = null, filaDesde: string | null = null;
  try { const f = await fila(new URLSearchParams()); filaN = f.length; filaDesde = f.map((x) => x.liberado).filter(Boolean).sort()[0] || null; } catch { /* Lieto fora: mostra "—" */ }
  const conferidas = fim.filter((c) => c.status === "CONFERIDA").length;
  return {
    de, ate, paradaMin: PARADA_MIN,
    numeros: { fila: filaN, filaDesde, emConferencia: abertasL.length, paradas: abertasL.filter((a) => a.parada).length, esperando: abertasL.filter((a) => a.aguarda).length,
      conferidos: fim.length, itens: fim.reduce((s, c) => s + (JSON.parse(c.itens) as Item[]).length, 0), semDivergencia: fim.length ? Math.round((conferidas / fim.length) * 100) : null, conferidas, encerradas: fim.length - conferidas,
      tempoMedio: fim.length ? Math.round(fim.reduce((s, c) => s + minutos(c.criado_em, c.fim_em), 0) / fim.length) : null },
    abertas: abertasL, faltas, ranking, cortes, conferentes,
  };
}

// ---------- motivos de corte (Sistema › Conferência) ----------
const MOTIVOS_PADRAO = ["Falta de estoque", "Avaria", "Vencido / validade curta", "Cliente cancelou o item"];
export function motivosCorte(): string[] {
  const v = (db().prepare("SELECT valor FROM opcoes WHERE chave = 'conferencia.motivos_corte'").get() as Row | undefined)?.valor;
  try { const l = v ? JSON.parse(v) : null; return Array.isArray(l) && l.length ? l : MOTIVOS_PADRAO; } catch { return MOTIVOS_PADRAO; }
}
export function salvarMotivosCorte(b: Row, u: Usuario) {
  const l = [...new Set((Array.isArray(b.motivos) ? b.motivos : []).map((x: unknown) => String(x ?? "").trim().replace(/\s+/g, " ").slice(0, 40)).filter((x: string) => x && !/^outro/i.test(x)))] as string[];
  if (!l.length) throw new Erro("Deixe ao menos um motivo.");
  db().prepare("INSERT INTO opcoes (chave, valor) VALUES ('conferencia.motivos_corte', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(JSON.stringify(l));
  evento("conferencia", "motivos", u, "ALTEROU MOTIVOS DE CORTE", l.join(", "));
  return l;
}

// Prévia do corte para o diálogo de "Encerrar com divergência": o que sai, o total, o peso e as parcelas antes e depois
export async function previaCorte(id: number, u: Usuario) {
  await sincronizar(id, u);
  const c = ler(id);
  if (!["CONTANDO", "RECONTANDO"].includes(c.status)) throw new Erro("Conferência já finalizada.");
  if (c.pedido == null) throw new Erro("Romaneio com divergência não encerra somado: cancele e confira por pedido.");
  const fica = new Map(c.itens.map((i) => [i.codpro, { qtd: i.qtd, conferido: final(i), nompro: i.nompro }]));
  const fat = await comConexao(async (t) => (await consultar(t, "select sitdoc, datfat from pedidos1 where numdoc = ?", [c.pedido]))[0]);
  if (fat && (fat.DATFAT || txt(fat.SITDOC) !== "PED")) return { faturado: true, pedido: c.pedido, linhas: [], amais: [], motivos: motivosCorte() };
  const p = await comConexao((t) => planoCorte(t, c.pedido, fica));
  const un = new Map(c.itens.map((i) => [i.codpro, i.unipro]));
  return { ...p, linhas: p.linhas.map(({ linha: _l, ...x }) => ({ ...x, unipro: un.get(x.codpro) || "" })), amais: p.amais.map((x) => ({ ...x, unipro: un.get(x.codpro) || "" })), motivos: motivosCorte() };
}

// ---------- estorno da conferência ----------
// Apaga a conferência no Lieto, devolve o PCP ao que era antes de gravar e desfaz o corte (se o pedido não foi mexido depois).
// Pedido faturado não estorna. Depois: "reabrir" (volta com o que foi contado, para corrigir só o errado) ou "fila" (do zero).
const pedidosDe = (c: Row) => (c.pedido != null ? [Number(c.pedido)] : (JSON.parse(c.pedidos || "[]") as Ped[]).map((x) => x.pedido));
const d10 = (v: unknown) => (v instanceof Date ? iso(v) : v ? String(v).slice(0, 10) : null);
async function planoEstorno(t: Conexao, c: Row) {
  const numides = (c.numides ? JSON.parse(c.numides) : {}) as Record<string, number>, antes = (c.antes ? JSON.parse(c.antes) : null) as Record<string, Row> | null;
  const corte = c.corte ? JSON.parse(c.corte) as PlanoCorte : null;
  const out: Row[] = [];
  for (const pedido of pedidosDe(c)) {
    const p = (await consultar(t, "select sitdoc, datfat, datsep, datcon, funcon, datadi, qntvol from pedidos1 where numdoc = ?", [pedido]))[0];
    const h = await noLieto(t, pedido), nosso = numides[pedido];
    let bloqueio = "";
    if (!p) bloqueio = `O pedido ${pedido} não existe mais no Lieto.`;
    else if (p.DATFAT || txt(p.SITDOC) !== "PED") bloqueio = `O pedido ${pedido} já foi faturado. Cancele ou devolva a nota no Lieto primeiro.`;
    else if (!h || num(h.NUMIDE) !== nosso) bloqueio = `A conferência do pedido ${pedido} no Lieto não é esta (já foi apagada ou refeita lá).`;
    const agoraP = { datsep: d10(p?.DATSEP), datcon: d10(p?.DATCON), funcon: p?.FUNCON ?? null, datadi: d10(p?.DATADI), qntvol: num(p?.QNTVOL) };
    // antes gravado (1.2.37 em diante); conferência antiga: volta só o que foi gravado no dia por esta conferência
    const fimDia = String(c.fim_em || "").slice(0, 10);
    const volta = antes?.[pedido] ?? (c.status === "CONFERIDA" && agoraP.datcon === fimDia ? { ...agoraP, datcon: null, funcon: null, datadi: agoraP.datadi === fimDia ? null : agoraP.datadi } : agoraP);
    const ct = corte && corte.pedido === pedido ? corte : null;
    const corteAviso = ct && !bloqueio ? await corteIntacto(t, ct) : "";
    out.push({ pedido, numConf: nosso, bloqueio, agora: agoraP, volta, sepFila: !!(antes as Row | null)?.__sep?.[pedido], corte: ct ? { linhas: ct.linhas.map(({ linha: _l, ...x }) => x), total: ct.total, desfaz: !corteAviso } : null, corteAviso, plano: ct });
  }
  return out;
}
export async function estornoInfo(id: number) {
  const c = ler(id);
  if (!["CONFERIDA", "ENCERRADA"].includes(c.status)) throw new Erro("Só estorna conferência terminada (conferida ou encerrada).");
  const l = await comConexao((t) => planoEstorno(t, c));
  const outra = pedidosDe(c).map((n) => abertaDe(n)).find(Boolean);
  return { id, status: c.status, pedidos: l.map(({ plano: _p, ...x }) => x), podeReabrir: !outra, outra: outra ? `${outra.usuario} já abriu outra conferência deste pedido` : "" };
}
export async function estornar(id: number, b: Row, u: Usuario) {
  const motivo = limparObs(b.motivo), depois = b.depois === "fila" ? "fila" : "reabrir";
  if (!motivo) throw new Erro("Escreva o motivo do estorno.");
  if (emAndamento.has(id)) throw new Erro("Já está gravando.");
  emAndamento.add(id);
  try {
    await ddl.exigir("conferencia");
    const c = ler(id);
    if (!["CONFERIDA", "ENCERRADA"].includes(c.status)) throw new Erro("Só estorna conferência terminada (conferida ou encerrada).");
    if (depois === "reabrir" && pedidosDe(c).some((n) => abertaDe(n))) throw new Erro("Já abriram outra conferência deste pedido: escolha devolver à fila.");
    const feito = await emTransacao(async (t) => {
      const l = await planoEstorno(t, c), bl = l.find((x) => x.bloqueio);
      if (bl) throw new Erro(bl.bloqueio, 409);
      const r: string[] = [];
      for (const x of l) {
        if (x.plano && !x.corteAviso) { await desfazerCorte(t, x.plano, x.numConf, motivo, u); r.push(`corte desfeito no pedido ${x.pedido}`); }
        else if (x.plano) r.push(`corte NÃO desfeito no pedido ${x.pedido}: ${x.corteAviso}`);
        await executar(t, "delete from conferencias where idecon = ?", [x.numConf]);
        await executar(t, "delete from conferencias1 where numide = ?", [x.numConf]);
        const v: Row = { ...(x.volta as Row), ...(depois === "fila" && x.sepFila ? { datsep: null } : {}) }; // devolvida à fila: o "separado" que a conferência marcou sai
        await consultar(t, "update pedidos1 set datsep = ?, datcon = ?, funcon = ?, datadi = ?, qntvol = ? where numdoc = ?",
          [v.datsep ? dataDe(v.datsep) : null, v.datcon ? dataDe(v.datcon) : null, v.funcon ?? null, v.datadi ? dataDe(v.datadi) : null, num(v.qntvol), x.pedido]);
        await anotarPedido(t, x.pedido, obsErp(`ESTORNO DA CONFERENCIA ${x.numConf} (${u.nome}): ${motivo}`, 500));
      }
      return r;
    });
    const quando = agora();
    if (depois === "reabrir") {
      const st = c.itens.some((i) => i.numrec > 0) ? "RECONTANDO" : "CONTANDO";
      db().prepare(`UPDATE conferencias SET status = ?, numide = NULL, numides = NULL, fim_em = NULL, fim_por = NULL, erro = NULL, aguarda_em = NULL, obs_fim = NULL,
        antes = NULL, corte = NULL, estornado_em = ?, estornado_por = ?, motivo_estorno = ? WHERE id = ?`).run(st, quando, u.nome, motivo, id);
    } else db().prepare("UPDATE conferencias SET status = 'ESTORNADA', estornado_em = ?, estornado_por = ?, motivo_estorno = ? WHERE id = ?").run(quando, u.nome, motivo, id);
    evento("conferencia", id, u, depois === "reabrir" ? "ESTORNOU E REABRIU" : "ESTORNOU (PEDIDO VOLTOU PARA A FILA)", [motivo, ...feito].join(" | "));
    resolverPedidos("conferencia", id, u);
    return { ...obter(id, false), estorno: feito };
  } finally { emAndamento.delete(id); }
}
export function pedirEstorno(id: number, b: Row, u: Usuario) {
  const c = ler(id);
  if (!["CONFERIDA", "ENCERRADA"].includes(c.status)) throw new Erro("Só pede estorno de conferência terminada.");
  return registrarPedido("conferencia", "conferencia", id, `${c.pedido ? `Pedido ${c.pedido}` : `Romaneio ${c.romaneio}`} · ${c.cliente || ""}`, b.motivo, u);
}
