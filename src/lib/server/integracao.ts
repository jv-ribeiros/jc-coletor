// Integração de pedidos por API (sem vínculo com o coletor): parceiros enviam pedidos com uma API key,
// a gestão vê o que chegou, casa os códigos com o Lieto e marca como faturado; o faturamento volta para o parceiro.
// Empresa: fixa, em Sistema › Empresa por rotina ("Pedidos da API"), como perdas e retornos.
// Uma chave por vendedor (a chave já diz qual vendedor do Lieto); as chaves da mesma ORIGEM compartilham os vínculos
// de produto e de condição (api_depara). Cliente: achado no Lieto pelo CPF/CNPJ.
// Tudo vinculado: o pedido é LANÇADO no Lieto sozinho, como digitado (SITDOC 'DIG': o Lieto finaliza, recalcula e passa para 'PED'), igual ao que o Lieto grava (PEDIDOS1/2/3/4).
// Eventos devolvidos ao parceiro (webhook + /faturados), cada um com seq novo:
//   pedido.faturado      -> DATFAT no Lieto (há pedido faturado sem nota)
//   pedido.nfe_emitida   -> nota ligada aos itens (NOTAS2.IDEPED) com chave (NFECHA) e protocolo (NFEPRO)
//   pedido.nfe_cancelada -> essa nota com NOTCAN = 'S' (motivo MOTCAN)
// Nada é marcado à mão.
// Situações: RECEBIDO (aguardando vínculo) -> LANCADO (no Lieto, NUMDOC) -> FATURADO | CANCELADO. Documentação: docs/API-PEDIDOS.md
import crypto from "node:crypto";
import { db, getConfig, tx } from "./db";
import * as ddl from "./ddl";
import { agora, Erro, evento, obsErp, type Usuario } from "./comum";
import { empresaDe } from "./empresas";
import { comConexao, consultar as fbConsultar, dataDe, emTransacao, executar, iso, num, txt, type Conexao } from "./fb";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const SITUACOES = ["RECEBIDO", "LANCADO", "FATURADO", "CANCELADO"];
const MAX_TENTATIVAS = 10;

// ---------------- autenticação (API key no cabeçalho X-API-Key) ----------------
// A chave só é mostrada uma vez, na criação; aqui fica o SHA-256. Muitas tentativas erradas do mesmo IP travam por 5 min.
const falhas = new Map<string, { n: number; desde: number }>();
export function autenticar(chave: string | null, ip: string): Row {
  const f = falhas.get(ip), agoraMs = Date.now();
  if (f && agoraMs - f.desde < 5 * 60_000 && f.n >= 20) throw new Erro("Muitas tentativas com chave inválida. Aguarde 5 minutos.", 429);
  const k = chave ? db().prepare("SELECT * FROM api_chaves WHERE hash = ? AND ativa = 1").get(sha(chave.trim())) as Row | undefined : undefined;
  if (!k) {
    const atual = f && agoraMs - f.desde < 5 * 60_000 ? f : { n: 0, desde: agoraMs };
    atual.n++; falhas.set(ip, atual);
    throw new Erro("API key ausente ou inválida (cabeçalho X-API-Key).", 401);
  }
  falhas.delete(ip);
  db().prepare("UPDATE api_chaves SET ultimo_uso = ? WHERE id = ?").run(agora(), k.id);
  return k;
}

// ---------------- o que o parceiro vê ----------------
const publico = (p: Row) => ({
  numero: p.numero, situacao: p.situacao, recebidoEm: p.recebido_em, atualizadoEm: p.atualizado_em,
  ...(p.situacao === "LANCADO" ? { lancadoEm: p.lancado_em } : {}),
  ...(p.situacao === "FATURADO" ? { faturadoEm: p.faturado_em, seq: p.seq, evento: p.evento || "pedido.faturado", fatura: JSON.parse(p.fatura || "{}"), nfe: p.nfe ? JSON.parse(p.nfe) : null } : {}),
  ...(p.situacao === "CANCELADO" ? { canceladoEm: p.cancelado_em, motivo: p.motivo } : {}),
});

// ---------------- schema do pedido: espelha as tabelas do Lieto (ERP.FDB) ----------------
// Cada campo aponta para a coluna onde o pedido vai morar no Lieto, com o mesmo tamanho e as mesmas casas decimais:
//   pedido -> PEDIDOS1 · itens -> PEDIDOS2 · parcelas -> PEDIDOS4 · cliente -> CLIENTES (achado pelo CGCCPF).
// Exceções: itens.codigo/unidade e condicao são os códigos DO PARCEIRO, casados pelo api_depara; o vendedor vem da chave.
// "col" é só referência interna: NUNCA sai na API, nas mensagens de erro nem na documentação do parceiro.
// Campos fora do schema são recusados. Documentação do parceiro: docs/API-PEDIDOS.md
type Campo = { t: "texto" | "data" | "hora" | "num" | "int" | "doc" | "uf" | "cep" | "obj" | "lista"; col?: string; max?: number; dec?: number; maxv?: number; obrig?: boolean; min?: number; maiorQue?: boolean; valores?: string[]; de?: Record<string, Campo>; maxItens?: number };
const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
export const SCHEMA_PEDIDO: Record<string, Campo> = {
  numero: { t: "texto", col: "PEDIDOS1.PEDCLI", max: 15, obrig: true },
  data: { t: "data", col: "PEDIDOS1.DATDOC", obrig: true },
  entrega: { t: "data", col: "PEDIDOS1.DATENT" },
  horaEntrega: { t: "hora", col: "PEDIDOS1.HORENT" },
  condicao: { t: "texto", col: "PEDIDOS1.CODCON (vínculo)", max: 20 },
  tipoFrete: { t: "texto", col: "PEDIDOS1.TIPFRE", valores: ["0", "1", "2", "3", "4", "9"] },
  total: { t: "num", col: "PEDIDOS1.TOTPED", dec: 2, maxv: 99999999.99 },
  observacao: { t: "texto", col: "PEDIDOS1.OBSPED", max: 2000 },
  cliente: { t: "obj", col: "CLIENTES", obrig: true, de: {
    documento: { t: "doc", col: "CLIENTES.CGCCPF", obrig: true },
    nome: { t: "texto", col: "CLIENTES.NOMCLI", max: 50, obrig: true },
    fantasia: { t: "texto", col: "CLIENTES.NOMFAN", max: 50 },
    ie: { t: "texto", col: "CLIENTES.INSNRG", max: 17 },
    email: { t: "texto", col: "CLIENTES.EMACLI", max: 150 },
    telefone: { t: "texto", col: "CLIENTES.TELCLI", max: 40 },
    celular: { t: "texto", col: "CLIENTES.CELCLI", max: 15 },
    endereco: { t: "obj", de: {
      logradouro: { t: "texto", col: "CLIENTES.ENDCLI", max: 50, obrig: true },
      numero: { t: "texto", col: "CLIENTES.NUMCLI", max: 10 },
      complemento: { t: "texto", col: "CLIENTES.COMCLI", max: 60 },
      bairro: { t: "texto", col: "CLIENTES.BAICLI", max: 35 },
      cidade: { t: "texto", col: "CLIENTES.CIDCLI", max: 35, obrig: true },
      ibge: { t: "texto", col: "CLIENTES.COCCLI", max: 7 },
      uf: { t: "uf", col: "CLIENTES.ESTCLI", obrig: true },
      cep: { t: "cep", col: "CLIENTES.CEPCLI" },
    } },
  } },
  itens: { t: "lista", col: "PEDIDOS2", obrig: true, maxItens: 500, de: {
    codigo: { t: "texto", col: "PEDIDOS2.CODPRO (vínculo)", max: 30, obrig: true },
    descricao: { t: "texto", col: "PEDIDOS2.NOMPRO", max: 50 },
    unidade: { t: "texto", col: "PEDIDOS2.UNIPRO (vínculo)", max: 6 },
    quantidade: { t: "num", col: "PEDIDOS2.QNTPRO", dec: 4, maxv: 99999999.9999, obrig: true, maiorQue: true },
    precoUnitario: { t: "num", col: "PEDIDOS2.PREPRO", dec: 5, maxv: 9999999999.99999, obrig: true },
    precoTabela: { t: "num", col: "PEDIDOS2.PREORI", dec: 5, maxv: 9999999999.99999 },
    frete: { t: "num", col: "PEDIDOS2.VALFRE", dec: 2, maxv: 99999999.99 },
    outras: { t: "num", col: "PEDIDOS2.VALOUT", dec: 2, maxv: 99999999.99 },
    itemPedido: { t: "int", col: "PEDIDOS2.ITECLI", min: 1 },
    observacao: { t: "texto", col: "PEDIDOS2.OBSPRO", max: 100 },
  } },
  parcelas: { t: "lista", col: "PEDIDOS4", maxItens: 99, de: {
    numero: { t: "texto", col: "PEDIDOS4.NUMPAR", max: 5, obrig: true },
    vencimento: { t: "data", col: "PEDIDOS4.DATVEN", obrig: true },
    valor: { t: "num", col: "PEDIDOS4.VALPAR", dec: 2, maxv: 99999999.99, obrig: true, maiorQue: true },
  } },
};

export function validarPedido(b: Row): string[] {
  const e: string[] = [];
  const casas = (v: number) => { const s = String(v); return s.includes("e-") ? 99 : (s.split(".")[1] || "").length; };
  const um = (v: unknown, c: Campo, nome: string) => {
    if (v == null || v === "") { if (c.obrig) e.push(`${nome}: obrigatório`); return; }
    switch (c.t) {
      case "texto":
        if (typeof v !== "string") return e.push(`${nome}: deve ser texto`);
        if (c.obrig && !v.trim()) return e.push(`${nome}: obrigatório`);
        if (c.max && v.length > c.max) e.push(`${nome}: até ${c.max} caracteres`);
        if (c.valores && !c.valores.includes(v)) e.push(`${nome}: um destes: ${c.valores.join(", ")}`);
        return;
      case "data":
        if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) e.push(`${nome}: data AAAA-MM-DD`);
        return;
      case "hora":
        if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) e.push(`${nome}: hora HH:MM`);
        return;
      case "int":
        if (!Number.isInteger(v)) return e.push(`${nome}: deve ser número inteiro`);
        if (c.min != null && (v as number) < c.min) e.push(`${nome}: no mínimo ${c.min}`);
        if ((v as number) > 2147483647) e.push(`${nome}: grande demais`);
        return;
      case "num": {
        if (typeof v !== "number" || !Number.isFinite(v)) return e.push(`${nome}: deve ser número (ponto decimal, sem aspas)`);
        if (c.maiorQue ? v <= 0 : v < 0) e.push(`${nome}: deve ser ${c.maiorQue ? "maior que 0" : "0 ou mais"}`);
        if (c.dec != null && casas(v) > c.dec) e.push(`${nome}: no máximo ${c.dec} casas decimais`);
        if (c.maxv != null && v > c.maxv) e.push(`${nome}: no máximo ${c.maxv}`);
        return;
      }
      case "doc": {
        const d = typeof v === "string" ? v.replace(/\D/g, "") : "";
        if (typeof v !== "string" || (d.length !== 11 && d.length !== 14)) e.push(`${nome}: CPF (11 dígitos) ou CNPJ (14 dígitos), em texto`);
        return;
      }
      case "uf":
        if (typeof v !== "string" || !UFS.includes(v)) e.push(`${nome}: sigla do estado em maiúsculas (ex.: MG)`);
        return;
      case "cep":
        if (typeof v !== "string" || v.replace(/\D/g, "").length !== 8) e.push(`${nome}: 8 dígitos, em texto`);
        return;
      case "obj":
        if (typeof v !== "object" || Array.isArray(v)) return e.push(`${nome}: deve ser objeto`);
        return grupo(v as Row, c.de!, nome + ".");
      case "lista":
        if (!Array.isArray(v)) return e.push(`${nome}: deve ser lista`);
        if (c.obrig && !v.length) return e.push(`${nome}: ao menos 1`);
        if (c.maxItens && v.length > c.maxItens) return e.push(`${nome}: no máximo ${c.maxItens}`);
        v.forEach((x, i) => (x && typeof x === "object" && !Array.isArray(x) ? grupo(x as Row, c.de!, `${nome}[${i}].`) : e.push(`${nome}[${i}]: deve ser objeto`)));
        return;
    }
  };
  const grupo = (o: Row, s: Record<string, Campo>, pre: string) => {
    for (const k of Object.keys(o)) if (!s[k]) e.push(`${pre}${k}: campo desconhecido`);
    for (const [k, c] of Object.entries(s)) um(o[k], c, pre + k);
  };
  if (!b || typeof b !== "object" || Array.isArray(b)) return ["corpo: deve ser objeto"];
  grupo(b, SCHEMA_PEDIDO, "");
  if (Array.isArray(b.itens)) {
    const vistos = new Set<number>();
    b.itens.forEach((i: Row, n: number) => { if (Number.isInteger(i?.itemPedido)) { if (vistos.has(i.itemPedido)) e.push(`itens[${n}].itemPedido: repetido`); vistos.add(i.itemPedido); } });
  }
  return e.slice(0, 50);
}

// POST /api/v1/pedidos — cria ou, enquanto não faturado, substitui o pedido (mesmo número = mesmo pedido)
export function receber(k: Row, b: Row) {
  const erros = validarPedido(b);
  if (erros.length) throw Object.assign(new Erro("Pedido fora do schema. Veja \"detalhes\".", 422), { detalhes: erros });
  const numero = String(b.numero).trim();
  const dados = JSON.stringify(b);
  if (dados.length > 1_000_000) throw new Erro("Pedido maior que 1 MB.", 413);
  return tx(() => {
    const ex = db().prepare("SELECT * FROM api_pedidos WHERE chave_id = ? AND numero = ?").get(k.id, numero) as Row | undefined;
    if (ex && !["RECEBIDO", "CANCELADO"].includes(ex.situacao)) throw new Erro(`Pedido ${numero} já está ${ex.situacao.toLowerCase()} e não pode ser alterado.`, 409);
    if (ex) {
      // cancelado e reenviado: volta para a fila, mas espera a gestão conferir antes de entrar no Lieto
      db().prepare(`UPDATE api_pedidos SET dados = ?, atualizado_em = ?, versoes = versoes + 1, codcli = NULL, nomcli = NULL,
        situacao = 'RECEBIDO', revisar = CASE WHEN situacao = 'CANCELADO' THEN 1 ELSE revisar END, cancelado_em = NULL, cancelado_por = NULL, motivo = NULL, erro_lieto = NULL WHERE id = ?`).run(dados, agora(), ex.id);
      evento("integracao", ex.id, null, "PEDIDO ATUALIZADO PELA API", `${k.nome}: ${numero}`);
      setTimeout(() => preparar(ex.id), 0);
      return { status: 200, corpo: publico(db().prepare("SELECT * FROM api_pedidos WHERE id = ?").get(ex.id) as Row) };
    }
    const r = db().prepare("INSERT INTO api_pedidos (chave_id, numero, dados, recebido_em, atualizado_em) VALUES (?,?,?,?,?)").run(k.id, numero, dados, agora(), agora());
    evento("integracao", Number(r.lastInsertRowid), null, "PEDIDO RECEBIDO PELA API", `${k.nome}: ${numero}`);
    setTimeout(() => preparar(Number(r.lastInsertRowid)), 0); // fora da transação; Lieto fora do ar não trava o recebimento
    return { status: 201, corpo: publico(db().prepare("SELECT * FROM api_pedidos WHERE id = ?").get(r.lastInsertRowid) as Row) };
  });
}

// GET /api/v1/pedidos/:numero
export function consultar(k: Row, numero: string) {
  const p = db().prepare("SELECT * FROM api_pedidos WHERE chave_id = ? AND numero = ?").get(k.id, numero) as Row | undefined;
  if (!p) throw new Erro("Pedido não encontrado.", 404);
  return publico(p);
}

// GET /api/v1/faturados?desde=<seq> — fila de faturados desta chave, em ordem; guarde o último "seq" e peça a partir dele
export function faturados(k: Row, desde: number, limite: number) {
  const l = db().prepare("SELECT * FROM api_pedidos WHERE chave_id = ? AND situacao = 'FATURADO' AND seq > ? ORDER BY seq LIMIT ?")
    .all(k.id, Math.max(0, desde || 0), Math.min(Math.max(1, limite || 100), 500)) as Row[];
  return { pedidos: l.map(publico), ultimoSeq: l.length ? l[l.length - 1].seq : Math.max(0, desde || 0) };
}

// ---------------- vínculos com o Lieto ----------------
const SEL_PED = "SELECT p.*, COALESCE(c.origem, 'CHAVE ' || c.id) origem, c.nome chave_nome, c.codven, c.nomven, c.codemp, c.nomemp, c.webhook FROM api_pedidos p JOIN api_chaves c ON c.id = p.chave_id";
const un = (v: unknown) => String(v ?? "").trim().toUpperCase();

// Cliente pelo CPF/CNPJ. Só leitura. Guarda o achado no pedido.
async function verificarCliente(id: number) {
  const p = db().prepare("SELECT dados, codcli FROM api_pedidos WHERE id = ?").get(id) as Row | undefined;
  if (!p || p.codcli) return;
  const d = String(JSON.parse(p.dados).cliente?.documento || "").replace(/\D/g, "");
  if (d.length !== 11 && d.length !== 14) return;
  // CGCCPF é VARCHAR(17) e guarda só os números: o CNPJ com pontuação (18) estoura a coluna no Firebird (-303)
  const r = await comConexao((c) => fbConsultar(c, "select first 1 CODCLI, NOMCLI from CLIENTES where CGCCPF = ? order by CODCLI", [d]));
  if (r[0]) db().prepare("UPDATE api_pedidos SET codcli = ?, nomcli = ? WHERE id = ?").run(Number(r[0].CODCLI), txt(r[0].NOMCLI), id);
}

// O que já está casado e o que falta. Só SQLite (o cliente achado fica gravado no pedido).
function analisar(p: Row) {
  const d = JSON.parse(p.dados);
  const dp = db().prepare("SELECT destino, nome, fator FROM api_depara WHERE origem = ? AND tipo = ? AND codigo = ? AND unidade = ?");
  const itens = (d.itens || []).map((i: Row, n: number) => {
    const v = dp.get(p.origem, "produto", String(i.codigo).trim(), un(i.unidade)) as Row | undefined;
    return { n, codigo: String(i.codigo).trim(), unidade: un(i.unidade), descricao: i.descricao || "", quantidade: i.quantidade, destino: v?.destino ?? null, nome: v?.nome ?? null, fator: v?.fator ?? 1 };
  });
  let condicao = null;
  if (d.condicao != null && d.condicao !== "") { const v = dp.get(p.origem, "condicao", String(d.condicao).trim(), "") as Row | undefined; condicao = { codigo: String(d.condicao).trim(), destino: v?.destino ?? null, nome: v?.nome ?? null }; }
  const faltas: string[] = [];
  const semItem = itens.filter((i: Row) => !i.destino).length;
  if (semItem) faltas.push(`${semItem} produto${semItem > 1 ? "s" : ""}`);
  if (condicao && !condicao.destino) faltas.push("condição");
  if (!p.codcli) faltas.push("cliente");
  if (!p.codven) faltas.push("vendedor da chave");
  return { itens, condicao, cliente: p.codcli ? { codcli: p.codcli, nome: p.nomcli } : null, documento: d.cliente?.documento || "",
    vendedor: p.codven ? { codven: p.codven, nome: p.nomven } : null, faltas };
}

// Empresa onde os pedidos da API entram (Sistema › Empresa por rotina), com o nome do Lieto
export async function empresaInfo() {
  let codemp = 0;
  try { codemp = empresaDe("pedidos_api"); } catch { return null; }
  try { const e = (await comConexao((c) => fbConsultar(c, "select nomemp from empresas where codemp = ?", [codemp])))[0]; return { codemp, nome: e ? txt(e.NOMEMP) : "" }; }
  catch { return { codemp, nome: "" }; }
}

export async function condicoesLieto() {
  const r = await comConexao((c) => fbConsultar(c, "select CODCON, NOMCON, CONATI from CONDICOES order by NOMCON"));
  return r.map((x) => ({ codcon: Number(x.CODCON), nome: txt(x.NOMCON), ativa: txt(x.CONATI) !== "N" }));
}
export async function vendedoresLieto() {
  const r = await comConexao((c) => fbConsultar(c, "select CODVEN, NOMVEN, VENATI from VENDEDORES order by NOMVEN"));
  return r.map((x) => ({ codven: Number(x.CODVEN), nome: txt(x.NOMVEN), ativo: txt(x.VENATI) !== "N" }));
}

export const vinculos = () => db().prepare("SELECT * FROM api_depara ORDER BY origem, tipo, codigo, unidade").all();

// body: { pedido, tipo: produto|condicao, codigo, unidade?, destino, nome, fator? } — a origem vem do pedido
export function vincular(b: Row, u: Usuario) {
  const p = db().prepare(SEL_PED + " WHERE p.id = ?").get(Number(b.pedido)) as Row | undefined;
  if (!p) throw new Erro("Pedido não encontrado.", 404);
  const tipo = String(b.tipo), codigo = String(b.codigo ?? "").trim(), destino = String(b.destino ?? "").trim();
  if (!["produto", "condicao"].includes(tipo)) throw new Erro("Tipo de vínculo inválido.");
  if (!codigo || !destino) throw new Erro("Escolha o cadastro do Lieto.");
  const fator = tipo === "produto" ? Number(b.fator ?? 1) : 1;
  if (!(fator > 0)) throw new Erro("O fator deve ser maior que 0.");
  const unidade = tipo === "produto" ? un(b.unidade) : "";
  db().prepare(`INSERT INTO api_depara (origem, tipo, codigo, unidade, destino, nome, fator, por, em) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT (origem, tipo, codigo, unidade) DO UPDATE SET destino = excluded.destino, nome = excluded.nome, fator = excluded.fator, por = excluded.por, em = excluded.em`)
    .run(p.origem, tipo, codigo, unidade, destino, String(b.nome ?? "").slice(0, 80), fator, u.nome, agora());
  evento("integracao", p.id, u, "VINCULOU CÓDIGO DO PARCEIRO", { origem: p.origem, tipo, codigo, unidade, destino, fator });
  return lancar(p.id).then(() => obter(p.id));
}

export function removerVinculo(b: Row, u: Usuario) { // pedido já lançado não muda: para refazer, estorne o pedido
  const r = db().prepare("DELETE FROM api_depara WHERE origem = ? AND tipo = ? AND codigo = ? AND unidade = ?").run(String(b.origem), String(b.tipo), String(b.codigo), String(b.unidade ?? ""));
  if (!r.changes) throw new Erro("Vínculo não encontrado.", 404);
  evento("integracao", "vinculo", u, "REMOVEU VÍNCULO", b);
}

// ---------------- gestão ----------------
export function listar(q: URLSearchParams) {
  const sit = q.get("situacao"), b = (q.get("q") || "").trim();
  const w: string[] = [], a: (string | number)[] = [];
  if (sit && SITUACOES.includes(sit)) { w.push("p.situacao = ?"); a.push(sit); }
  if (b) { w.push("(p.numero LIKE ? OR p.dados LIKE ?)"); a.push(`%${b}%`, `%${b}%`); }
  return (db().prepare(`${SEL_PED} ${w.length ? "WHERE " + w.join(" AND ") : ""} ORDER BY p.id DESC LIMIT 1000`).all(...a) as Row[]).map((p) => ({
    id: p.id, numero: p.numero, situacao: p.situacao, recebido_em: p.recebido_em, atualizado_em: p.atualizado_em, versoes: p.versoes, faturado_em: p.faturado_em,
    envio: p.envio, envio_erro: p.envio_erro, origem: p.origem, revisar: p.revisar, vendedor: p.nomven || p.chave_nome, numdoc: p.numdoc, erro_lieto: p.erro_lieto, faltas: p.situacao === "RECEBIDO" ? analisar(p).faltas : [] }));
}

export async function obter(id: number) {
  let p = db().prepare(SEL_PED + " WHERE p.id = ?").get(id) as Row | undefined;
  if (!p) throw new Erro("Pedido não encontrado.", 404);

  let erroLieto: string | null = null;
  if (!p.codcli && p.situacao === "RECEBIDO") {
    try { await verificarCliente(id); p = db().prepare(SEL_PED + " WHERE p.id = ?").get(id) as Row; } catch (e) { erroLieto = (e as Error).message; }
  }
  const { segredo: _s, ...resto } = p; void _s;
  return { ...resto, dados: JSON.parse(p.dados), fatura: p.fatura ? JSON.parse(p.fatura) : null, nfe: p.nfe ? JSON.parse(p.nfe) : null, webhook: !!p.webhook, analise: analisar(p), erroLieto, empresa: await empresaInfo() };
}

// "Tentar de novo" na gestão (o sincronizador também tenta sozinho a cada minuto)
export async function relancar(id: number, u: Usuario) {
  evento("integracao", id, u, "PEDIU NOVO LANÇAMENTO NO LIETO");
  db().prepare("UPDATE api_pedidos SET revisar = 0 WHERE id = ? AND situacao = 'RECEBIDO'").run(id);
  await verificarCliente(id);
  const p = db().prepare(SEL_PED + " WHERE p.id = ?").get(id) as Row | undefined;
  if (p?.situacao === "RECEBIDO" && analisar(p).faltas.length) throw new Erro(`Falta vincular: ${analisar(p).faltas.join(", ")}.`);
  await lancar(id);
  return obter(id);
}

export async function cancelar(id: number, b: Row, u: Usuario) {
  const motivo = String(b.motivo ?? "").trim().slice(0, 500);
  if (!motivo) throw new Erro("Informe o motivo.");
  const r = db().prepare("UPDATE api_pedidos SET situacao = 'CANCELADO', cancelado_em = ?, cancelado_por = ?, motivo = ? WHERE id = ? AND situacao = 'RECEBIDO'").run(agora(), u.nome, motivo, id);
  if (!r.changes) throw new Erro("Só pedido ainda não lançado no Lieto pode ser cancelado aqui. Lançado no Lieto: estorne primeiro (botão Estornar).");
  evento("integracao", id, u, "CANCELOU PEDIDO DA API", motivo);
  return obter(id);
}

// ---------------- estorno: tira o pedido do Lieto e devolve para a fila (para corrigir vínculo, preço ou quantidade) ----------------
// Só pedido em aberto (SITDOC 'DIG' ou 'PED', sem DATFAT) e que tenha sido lançado por nós (marca no OBSINT).
// No Lieto, excluir o pedido apaga em CASCATA movimento de estoque, lotes, despesas, comissões… Por isso só exclui se o pedido
// não tem NADA ligado além dos próprios itens (PEDIDOS2), PEDIDOS3 e parcelas (PEDIDOS4). Qualquer outra ligação: recusa e diz qual.
// O estoque reservado volta pelo próprio Lieto (TRG_COMPENSAESTOQUE_PEDIDOS2 no delete).
// Depois do estorno o pedido fica RECEBIDO com revisar = 1: não entra de novo sozinho, só pelo botão "Lançar no Lieto".
const LIGADOS: [string, string, "doc" | "ide"][] = [
  ["PEDIDOS5", "NUMDOC", "doc"], ["PEDIDOS6", "NUMDOC", "doc"], ["PEDIDOS7", "NUMDOC", "doc"], ["PEDIDOS8", "NUMDOC", "doc"], ["PEDIDOS9", "NUMDOC", "doc"],
  ["DESPESAS", "IDEPED", "doc"], ["FUNCIONARIOS1", "IDEPED", "doc"], ["RPEDIDOS3", "NUMDOC", "doc"], ["CCUSTOS1", "IDEPED", "doc"], ["DEVOLUCOES3", "NUMPED", "doc"],
  ["OFICINA1", "NUMPED", "doc"], ["ROMANEIOS", "NUMDOC", "doc"], ["CONFERENCIAS", "NUMDOC", "doc"], ["CONFERENCIAS1", "NUMPED", "doc"],
  ["MESTOQUE", "IDEPED", "ide"], ["LOTESSAIDAS", "IDEPED", "ide"], ["NOTAS2", "IDEPED", "ide"], ["FAC1", "IDEPRO", "ide"], ["COMPRAS2", "IDEPED", "ide"],
];
export async function estornar(id: number, b: Row, u: Usuario) {
  const motivo = String(b.motivo ?? "").trim().slice(0, 500);
  if (!motivo) throw new Erro("Informe o motivo do estorno.");
  const p = db().prepare(SEL_PED + " WHERE p.id = ?").get(id) as Row | undefined;
  if (!p) throw new Erro("Pedido não encontrado.", 404);
  if (!["LANCADO", "CANCELADO"].includes(p.situacao) || !p.numdoc) throw new Erro(p.situacao === "FATURADO" ? "Pedido já faturado no Lieto: cancele a nota/fatura no Lieto primeiro." : "Este pedido não está lançado no Lieto.");
  const { pedidosAbertos } = await import("./conferencia");
  if (pedidosAbertos().includes(Number(p.numdoc))) throw new Erro(`O pedido ${p.numdoc} está numa conferência em aberto no coletor. Cancele a conferência antes de estornar.`);
  await ddl.exigir("pedidos_api");
  const apagou = await emTransacao(async (t) => {
    // OBSINT é blob: a marca é conferida no próprio SQL
    const pd = (await fbConsultar(t, "select numdoc, datfat, sitdoc, case when obsint starting with ? then 1 else 0 end nossa from pedidos1 where numdoc = ?", [marca(id), p.numdoc]))[0];
    if (!pd) return false; // já excluído no Lieto: só devolve para a fila
    if (!num(pd.NOSSA)) throw new Erro(`O pedido ${p.numdoc} do Lieto não tem a marca "${marca(id)}": não foi lançado por aqui, não mexo nele.`);
    if (pd.DATFAT) throw new Erro(`O pedido ${p.numdoc} já foi faturado no Lieto. Estorne o faturamento no Lieto primeiro.`);
    if (txt(pd.SITDOC) && !["DIG", "PED"].includes(txt(pd.SITDOC))) throw new Erro(`O pedido ${p.numdoc} está com situação ${txt(pd.SITDOC)} no Lieto (não está mais em aberto).`);
    const ides = (await fbConsultar(t, "select numide from pedidos2 where numdoc = ?", [p.numdoc])).map((x) => num(x.NUMIDE));
    for (const [tab, col, tipo] of LIGADOS) {
      if (tipo === "ide" && !ides.length) continue;
      const sql = tipo === "doc" ? `select count(*) n from ${tab} where ${col} = ?` : `select count(*) n from ${tab} where ${col} in (${ides.map(() => "?").join(",")})`;
      let n = 0;
      try { n = num((await fbConsultar(t, sql, tipo === "doc" ? [p.numdoc] : ides))[0].N); }
      catch (e) { if (/Table unknown|Column unknown/i.test((e as Error).message)) continue; throw e; }
      if (n) throw new Erro(`O pedido ${p.numdoc} já tem registro ligado no Lieto (${tab}: ${n}). Estorne por lá; aqui só excluo pedido sem nada ligado.`);
    }
    await executar(t, "delete from pedidos4 where numdoc = ?", [p.numdoc]);
    await executar(t, "delete from pedidos3 where numdoc = ?", [p.numdoc]);
    await executar(t, "delete from pedidos2 where numdoc = ?", [p.numdoc]);
    await executar(t, "delete from pedidos1 where numdoc = ?", [p.numdoc]);
    return true;
  });
  db().prepare(`UPDATE api_pedidos SET situacao = 'RECEBIDO', revisar = 1, numdoc = NULL, lancado_em = NULL, erro_lieto = NULL, cancelado_em = NULL, cancelado_por = NULL,
    motivo = NULL, estornado_em = ?, estornado_por = ? WHERE id = ?`).run(agora(), u.nome, id);
  evento("integracao", id, u, "ESTORNOU PEDIDO DO LIETO", { numdoc: p.numdoc, excluidoNoLieto: apagou, motivo });
  return obter(id);
}

// Cancelado (aqui ou excluído no Lieto) volta para a fila, esperando conferência
export function reabrir(id: number, u: Usuario) {
  const r = db().prepare(`UPDATE api_pedidos SET situacao = 'RECEBIDO', revisar = 1, numdoc = NULL, lancado_em = NULL, erro_lieto = NULL, cancelado_em = NULL, cancelado_por = NULL, motivo = NULL
    WHERE id = ? AND situacao = 'CANCELADO'`).run(id);
  if (!r.changes) throw new Erro("Só pedido cancelado pode ser reaberto.");
  evento("integracao", id, u, "REABRIU PEDIDO DA API");
  return obter(id);
}

// ---------------- comparação: o que veio x o vínculo x o que temos no Lieto ----------------
// Por item: quantidade e preço deles, convertidos pelo fator para a unidade do Lieto, ao lado do nosso preço
// (tabela do cliente, se o produto estiver nela; senão o preço de venda do cadastro) e do custo.
// Lançado: a coluna do Lieto mostra o que ESTÁ no pedido do Lieto (PEDIDOS2), não o vínculo de hoje.
export async function comparar(id: number) {
  const p = db().prepare(SEL_PED + " WHERE p.id = ?").get(id) as Row | undefined;
  if (!p) throw new Erro("Pedido não encontrado.", 404);
  const an = analisar(p), d = JSON.parse(p.dados);
  return comConexao(async (c) => {
    const cli = p.codcli ? (await fbConsultar(c, "select codtab from clientes where codcli = ?", [p.codcli]))[0] : null, codtab = cli ? num(cli.CODTAB) || 1 : 0; // sem tabela no cliente: Tabela Ossocão (1), como no lançamento
    const lanc = p.numdoc ? await fbConsultar(c, "select idepro, codpro, nompro, unipro, qntpro, prepro from pedidos2 where numdoc = ? order by idepro", [p.numdoc]) : [];
    const doLieto = new Map(lanc.map((x) => [num(x.IDEPRO), x]));
    const cache = new Map<string, Row | null>();
    const produto = async (cod: string) => {
      if (!cache.has(cod)) {
        const pr = (await fbConsultar(c, "select codpro, nompro, unipro, prepro, precus from produtos where codpro = ?", [cod]))[0];
        const tb = pr && codtab ? (await fbConsultar(c, "select first 1 prepro, nomtab from tabelas1 where codtab = ? and codpro = ? and prepro > 0 and (datval is null or datval >= current_date) order by dattab desc, numide desc", [codtab, cod]))[0] : null;
        cache.set(cod, pr ? { codpro: txt(pr.CODPRO), nome: txt(pr.NOMPRO), un: txt(pr.UNIPRO), venda: num(pr.PREPRO), custo: num(pr.PRECUS), tabela: tb ? num(tb.PREPRO) : null, nomtab: tb ? txt(tb.NOMTAB) : null } : null);
      }
      return cache.get(cod)!;
    };
    const itens: Row[] = [];
    for (const [n, i] of (d.itens as Row[]).entries()) {
      const v = an.itens[n], l = doLieto.get(n + 1);
      const cod = l ? txt(l.CODPRO) : v.destino, fator = l ? (i.quantidade ? num(l.QNTPRO) / i.quantidade : v.fator) : v.fator;
      const pr = cod ? await produto(cod) : null;
      const qtd = l ? num(l.QNTPRO) : cod ? Math.round(i.quantidade * fator * 1e4) / 1e4 : null;
      const preco = l ? num(l.PREPRO) : cod ? r5(i.precoUnitario / fator) : null;
      const nosso = pr ? (pr.tabela ?? pr.venda) : null;
      itens.push({
        n, codigo: v.codigo, unidade: v.unidade, descricao: v.descricao, quantidade: i.quantidade, precoUnitario: i.precoUnitario, total: r2(i.quantidade * i.precoUnitario + (i.frete || 0) + (i.outras || 0)),
        destino: cod || null, nome: l ? txt(l.NOMPRO) : pr?.nome ?? v.nome, un: l ? txt(l.UNIPRO) : pr?.un ?? null, fator, qtd, preco,
        nosso, origemNosso: pr?.tabela != null ? `tabela ${pr.nomtab || codtab}` : pr ? "cadastro" : null, custo: pr?.custo ?? null,
        totalNosso: nosso != null && qtd != null ? r2(qtd * nosso) : null, dif: nosso && preco != null ? Math.round(((preco - nosso) / nosso) * 1000) / 10 : null,
        vinculoMudou: !!l && (v.destino !== txt(l.CODPRO) || Math.abs(v.fator - fator) > 1e-6), lancado: !!l,
      });
    }
    const soma = (k: string) => r2(itens.reduce((s, x) => s + (Number((x as Row)[k]) || 0), 0));
    return { itens, totais: { deles: soma("total"), nosso: soma("totalNosso"), declarado: d.total ?? null }, codtab, lancado: !!p.numdoc };
  });
}

export function reenviar(id: number, u: Usuario) {
  const r = db().prepare("UPDATE api_pedidos SET envio = 'PENDENTE', envio_tentativas = 0, envio_erro = NULL WHERE id = ? AND situacao = 'FATURADO' AND chave_id IN (SELECT id FROM api_chaves WHERE webhook IS NOT NULL)").run(id);
  if (!r.changes) throw new Erro("Só pedido faturado de uma chave com webhook pode ser reenviado.");
  evento("integracao", id, u, "REENVIOU FATURAMENTO (WEBHOOK)");
  return enviarPendentes().then(() => obter(id));
}

// ---------------- chaves (só administrador) ----------------
export const chaves = () => db().prepare(`SELECT c.id, c.nome, c.origem, c.codven, c.nomven, c.prefixo, c.webhook, c.ativa, c.criada_em, c.criada_por, c.revogada_em, c.revogada_por, c.ultimo_uso,
  (SELECT COUNT(*) FROM api_pedidos p WHERE p.chave_id = c.id) pedidos FROM api_chaves c ORDER BY c.ativa DESC, c.id DESC`).all();

function validarWebhook(v: unknown) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let url: URL;
  try { url = new URL(s); } catch { throw new Erro("URL do webhook inválida."); }
  if (!["https:", "http:"].includes(url.protocol)) throw new Erro("O webhook precisa ser http(s).");
  return url.toString();
}

export function criarChave(b: Row, u: Usuario) {
  const origem = un(b.origem).slice(0, 60), codven = Number(b.codven), nomven = String(b.nomven ?? "").trim().slice(0, 80);
  if (!origem) throw new Erro("Informe a origem (ex.: PROMOTORIA). Chaves da mesma origem usam os mesmos vínculos.");
  if (!Number.isInteger(codven) || codven < 1) throw new Erro("Escolha o vendedor do Lieto desta chave.");
  const nome = String(b.nome ?? "").trim().slice(0, 80) || nomven || `Vendedor ${codven}`;
  const webhook = validarWebhook(b.webhook);
  const chave = "lto_" + crypto.randomBytes(24).toString("base64url"), segredo = webhook ? "whs_" + crypto.randomBytes(24).toString("base64url") : null;
  const r = db().prepare("INSERT INTO api_chaves (nome, origem, codven, nomven, prefixo, hash, webhook, segredo, criada_em, criada_por) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(nome, origem, codven, nomven, chave.slice(0, 10), sha(chave), webhook, segredo, agora(), u.nome);
  evento("integracao", `chave ${r.lastInsertRowid}`, u, "CRIOU API KEY", { nome, origem, codven, webhook });
  return { id: Number(r.lastInsertRowid), nome, apiKey: chave, webhookSecret: segredo }; // única vez em que aparecem (nomes mascarados na auditoria)
}

export function alterarWebhook(id: number, b: Row, u: Usuario) {
  const webhook = validarWebhook(b.webhook);
  const k = db().prepare("SELECT segredo FROM api_chaves WHERE id = ? AND ativa = 1").get(id) as Row | undefined;
  if (!k) throw new Erro("Chave não encontrada ou revogada.", 404);
  const segredo = webhook && !k.segredo ? "whs_" + crypto.randomBytes(24).toString("base64url") : null;
  db().prepare("UPDATE api_chaves SET webhook = ?, segredo = COALESCE(?, segredo) WHERE id = ?").run(webhook, segredo, id);
  evento("integracao", `chave ${id}`, u, "ALTEROU WEBHOOK", webhook || "(sem webhook)");
  return { webhookSecret: segredo }; // só vem preenchido quando o segredo acabou de ser criado
}

export function revogarChave(id: number, u: Usuario) {
  const r = db().prepare("UPDATE api_chaves SET ativa = 0, revogada_em = ?, revogada_por = ? WHERE id = ? AND ativa = 1").run(agora(), u.nome, id);
  if (!r.changes) throw new Erro("Chave não encontrada ou já revogada.", 404);
  evento("integracao", `chave ${id}`, u, "REVOGOU API KEY");
}

// ---------------- lançamento no Lieto ----------------
// Pedido em aberto, com os mesmos valores dos pedidos digitados no Lieto (conferidos nos pedidos reais):
// SITDOC 'DIG' (digitado: o Lieto finaliza e recalcula impostos/totais), PEDORC 'P', TIPPDE '1', TIPPRE 'C', INDPRE '6'; portador, transportadora e tabela vêm do cadastro do cliente (sem tabela: 1, Ossocão).
// TIPFRE: 0 = CIF, também quando não vem ou vem 9 (o Lieto não conhece o 9 da NF-e: a tela mostra "-").
// Uma transação: ou entra tudo (cabeçalho, itens, parcelas) ou nada. OBSINT leva a marca "PEDIDO API #id" para reconciliar.
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100, r5 = (n: number) => Math.round((n + Number.EPSILON) * 1e5) / 1e5;
const cx = (s: unknown, n: number) => String(s ?? "").trim().slice(0, n);
const marca = (id: number) => `PEDIDO API #${id}`;
function inserir(t: Conexao, tabela: string, o: Row) {
  const ks = Object.keys(o).filter((k) => o[k] !== undefined);
  return executar(t, `insert into ${tabela} (${ks.join(", ")}) values (${ks.map(() => "?").join(", ")})`, ks.map((k) => o[k]));
}
// Fiscal do item (PEDIDOS2.IDENCM -> FISCAL2.NUMIDE), como o Lieto escolhe: NCM do produto (IDENBM -> NBM.CODIDE),
// tipo do cliente (CLIENTES.CODTIP: não contribuinte, contribuinte, interestadual...), UF do cliente, venda (VND) e empresa.
// Não usa "o primeiro do NCM" nem "o da última nota do produto": isso trazia a tributação de outro tipo de cliente.
async function fiscalDe(t: Conexao, pr: Row, cli: Row, codemp: number) {
  const ide = num(pr.IDENBM), tip = num(cli.CODTIP), uf = txt(cli.ESTCLI);
  if (!ide) throw new Erro(`Produto ${txt(pr.CODPRO)} sem NCM no Lieto.`);
  if (!tip) throw new Erro(`Cliente ${num(cli.CODCLI)} sem tipo de cliente no Lieto.`);
  const f = (await fbConsultar(t, "select first 1 numide from fiscal2 where codide = ? and codtip = ? and estcli = ? and tippro = 'VND' and codemp = ? order by numide", [ide, tip, uf, codemp]))[0];
  if (!f) throw new Erro(`NCM do produto ${txt(pr.CODPRO)} sem tributação no Lieto para cliente tipo ${tip}, UF ${uf}, empresa ${codemp}.`);
  return num(f.NUMIDE);
}
// Colunas de valor que o Lieto grava com 0 (nunca NULL) num pedido digitado; várias não podem ser nulas (VDEPED, PDEPED, CODVEN...).
// ALIICM, BASSUB e PORIVA vão 0: o Lieto recalcula ao finalizar o pedido (SITDOC 'DIG'). CHANFO fica vazio.
const zeros = (cs: string) => Object.fromEntries(cs.split(" ").map((c) => [c, 0]));
const vazios = (cs: string) => Object.fromEntries(cs.split(" ").map((c) => [c, ""]));
const ZERO_PED1 = { ...zeros("VALSUB VALACR VDENOR NUMROM NUMNET PDENOR PORCOM QNTVOL NUMVOL VALIPI VALPRM VALTRO CARMED VALOUT SINVAL FRECUS NUMORC ORDROM NUMLAT NUMLON"), ...vazios("PLAVEI ESTVEI ESPVOL MARVOL NOMRET HISALT") };
const VAZIO_PED2 = vazios("NUMLOT PARTOT PEDCLI TEMVDE OBSPRO CHANFO"), VAZIO_PED4 = vazios("TIPDOC AUTCAR");
const ZERO_PED2 = zeros("VACNOR VALCOE VDEUNI VALSUB BASSUB PDEDES VDEPED PDENOR MEDCHA LARGUR COMPRI PORCOM PORIVA PDEPED ALIIPI QNTCAI VALFCP VALDSO CODVEN NUMPRM ALIICM VALFRE VALOUT ITECLI");
const gen = async (t: Conexao, g: string) => num((await fbConsultar(t, `select gen_id(${g}, 1) n from rdb$database`))[0].N);

// um lançamento por vez em todo o processo
const gf = globalThis as unknown as { __apiFila?: Promise<unknown> };
export const lancar = (id: number): Promise<void> => { const p = (gf.__apiFila ?? Promise.resolve()).then(() => lancarAgora(id)); gf.__apiFila = p.catch(() => {}); return p; };
const preparar = (id: number) => verificarCliente(id).catch(() => {}).then(() => lancar(id)).catch(() => {});

async function lancarAgora(id: number) {
  const p = db().prepare(SEL_PED + " WHERE p.id = ?").get(id) as Row | undefined;
  if (!p || p.situacao !== "RECEBIDO" || p.revisar || analisar(p).faltas.length) return; // revisar: estornado/reaberto, só entra pelo botão
  const an = analisar(p), d = JSON.parse(p.dados), cfg = getConfig(), usu = cfg.lancamento.codfun || 1;
  try {
    const codemp = empresaDe("pedidos_api"); // sem empresa configurada: não lança (erro aparece no pedido)
    await ddl.exigir("pedidos_api");
    const numdoc = await emTransacao(async (t) => {
      // já lançado (queda depois do commit): só reconcilia
      const ja = (await fbConsultar(t, "select first 1 numdoc from pedidos1 where pedcli = ? and codven = ? and obsint starting with ? order by numdoc desc", [cx(p.numero, 15).toUpperCase(), p.codven, marca(id)]))[0];
      if (ja) return num(ja.NUMDOC);
      const cli = (await fbConsultar(t, "select * from clientes where codcli = ?", [p.codcli]))[0];
      if (!cli) throw new Erro(`Cliente ${p.codcli} não existe mais no Lieto.`);
      if (!(await fbConsultar(t, "select codven from vendedores where codven = ?", [p.codven]))[0]) throw new Erro(`Vendedor ${p.codven} da chave não existe no Lieto.`);
      const cond = (await fbConsultar(t, "select * from condicoes where codcon = ?", [an.condicao ? Number(an.condicao.destino) : num(cli.CODCON)]))[0];
      if (!cond) throw new Erro("Condição de pagamento não existe no Lieto (nem o pedido nem o cliente têm uma válida).");
      const agoraD = new Date(), hora = agora().slice(11, 19), datdoc = dataDe(d.data), codtab = num(cli.CODTAB) || 1, codcor = num(cli.CODCOR);
      const linhas: Row[] = [];
      for (const [n, i] of (d.itens as Row[]).entries()) {
        const v = an.itens[n], pr = (await fbConsultar(t, "select * from produtos where codpro = ?", [v.destino]))[0];
        if (!pr) throw new Erro(`Produto ${v.destino} (vinculado ao ${v.codigo}) não existe no Lieto.`);
        const idencm = await fiscalDe(t, pr, cli, codemp);
        const qtd = Math.round(i.quantidade * v.fator * 1e4) / 1e4, preco = r5(i.precoUnitario / v.fator), tab = r5((i.precoTabela ?? i.precoUnitario) / v.fator);
        linhas.push({ ...ZERO_PED2, ...VAZIO_PED2, CODPRO: txt(pr.CODPRO), CODINT: num(pr.CODINT), NOMPRO: cx(pr.NOMPRO, 50), UNIPRO: cx(pr.UNIPRO, 3), QNTPRO: qtd, PRECUS: num(pr.PRECUS), PREORI: tab, PREPRO: preco, VDENOR: preco, PRETAB: tab,
          TIPPRO: "VND", BAIEST: "S", SERPEC: "P", IDEPRO: n + 1, CODDES: 1, CODTAB: codtab, IDENCM: idencm, IDENBM: num(pr.IDENBM), VALFRE: r2(i.frete || 0), VALOUT: r2(i.outras || 0),
          ITECLI: i.itemPedido || 0, OBSPRO: cx(i.observacao, 100), HORPRO: hora, COMMAN: "A", _pb: num(pr.PESBRU) * qtd, _pl: num(pr.PESLIQ) * qtd, _tot: qtd * preco + r2(i.frete || 0) + r2(i.outras || 0) });
      }
      const total = r2(linhas.reduce((s, l) => s + l._tot, 0)), soma = (k: string) => Math.round(linhas.reduce((s, l) => s + l[k], 0) * 1e4) / 1e4;
      const numdoc = await gen(t, "gen_pedidos1");
      await inserir(t, "pedidos1", {
        ...ZERO_PED1, NUMDOC: numdoc, CODCLI: p.codcli, DATDOC: datdoc, NUMORC: 0, CODVEN: p.codven, CODCON: num(cond.CODCON), CODCOR: codcor, CODTRA: num(cli.CODTRA), TOTPED: total, PDEQNT: 100,
        TIPFRE: d.tipoFrete && d.tipoFrete !== "9" ? d.tipoFrete : "0", PESBRU: soma("_pb"), PESLIQ: soma("_pl"), PEDORC: "P", TIPPDE: "1", DATENT: d.entrega ? dataDe(d.entrega) : datdoc, TIPPRE: "C", CODEMP: codemp,
        FUNCON: usu, CODUSU: usu, HORENT: d.horaEntrega || hora.slice(0, 5), SITDOC: "DIG", DATALT: agoraD, COMMAN: "A", PESMAN: "A", MODNOT: "N", INDPRE: "6", BAIEST: "S", FRERED: "0",
        PEDCLI: cx(p.numero, 15), OBSPED: obsErp(d.observacao, 2000) || undefined, OBSINT: `${marca(id)} - ${obsErp(p.origem, 40)} - ${obsErp(p.chave_nome, 40)}`,
      });
      await inserir(t, "pedidos3", { NUMDOC: numdoc });
      for (const l of linhas) { const { _pb, _pl, _tot, ...x } = l; void _pb; void _pl; void _tot; await inserir(t, "pedidos2", { NUMIDE: await gen(t, "gen_pedidos2"), NUMDOC: numdoc, ...x }); }
      // parcelas: as do parceiro, se vieram; senão as da condição (como o Lieto gera)
      const parc: { n: string; ven: Date; valor: number }[] = [];
      if (Array.isArray(d.parcelas) && d.parcelas.length) for (const x of d.parcelas) parc.push({ n: cx(x.numero, 5), ven: dataDe(x.vencimento), valor: r2(x.valor) });
      else {
        const np = Math.max(1, num(cond.QNTPAR)), base = Math.floor((total * 100) / np) / 100;
        for (let q = 1; q <= np; q++) { const ven = new Date(datdoc); ven.setDate(ven.getDate() + num(cond["DIAS" + String(q).padStart(2, "0")])); parc.push({ n: String(q), ven, valor: q === np ? r2(total - base * (np - 1)) : base }); }
      }
      for (const x of parc) await inserir(t, "pedidos4", { ...VAZIO_PED4, NUMIDE: await gen(t, "gen_pedidos4"), NUMDOC: numdoc, NUMPAR: x.n, CODCOR: codcor, DATVEN: x.ven, VALPAR: x.valor, FATNOT: "F", PAGANT: "N" });
      return numdoc;
    });
    db().prepare("UPDATE api_pedidos SET situacao = 'LANCADO', numdoc = ?, lancado_em = ?, erro_lieto = NULL WHERE id = ? AND situacao = 'RECEBIDO'").run(numdoc, agora(), id);
    evento("integracao", id, null, "LANÇOU PEDIDO NO LIETO", `pedido ${numdoc}`);
  } catch (e) {
    const msg = (e as Error).message;
    if (msg !== p.erro_lieto) evento("integracao", id, null, "ERRO AO LANÇAR NO LIETO", msg);
    db().prepare("UPDATE api_pedidos SET erro_lieto = ? WHERE id = ?").run(msg, id);
  }
}

// ---------------- sincronização (a cada minuto) ----------------
// 1) pedidos recebidos: procura o cliente e lança o que ficou pronto (ex.: cliente cadastrado depois no Lieto)
// 2) pedidos lançados: faturado no Lieto (DATFAT) -> FATURADO; excluído no Lieto -> CANCELADO
// 3) faturados (até 60 dias): nota autorizada -> nfe_emitida; nota cancelada -> nfe_cancelada
// Cada evento ganha um seq novo (o parceiro vê de novo em /faturados) e vai para o webhook.
function emitir(id: number, evento: string, campos: Row) {
  tx(() => {
    const seq = ((db().prepare("SELECT MAX(seq) m FROM api_pedidos").get() as Row).m || 0) + 1;
    const ks = Object.keys(campos);
    db().prepare(`UPDATE api_pedidos SET ${ks.map((k) => `${k} = ?`).join(", ")}${ks.length ? "," : ""} seq = ?, evento = ?,
      envio = CASE WHEN (SELECT webhook FROM api_chaves c WHERE c.id = chave_id) IS NOT NULL THEN 'PENDENTE' END, envio_tentativas = 0, envio_erro = NULL WHERE id = ?`)
      .run(...ks.map((k) => campos[k]), seq, evento, id);
  });
  evento_(id, evento, campos);
}
const evento_ = (id: number, ev: string, campos: Row) => evento("integracao", id, null, ev.toUpperCase(), { ...campos, ...(campos.fatura ? { fatura: JSON.parse(campos.fatura) } : {}), ...(campos.nfe ? { nfe: JSON.parse(campos.nfe) } : {}) });

const SQL_NF = `select first 1 n.numnot, n.sernot, n.nfecha, n.nfepro, n.datemi, n.horemi, n.totnot, n.notcan, n.motcan, n.datcan from notas2 a join pedidos2 i on i.numide = a.ideped
  join notas1 n on n.numnot = a.numnot and n.sernot = a.sernot where i.numdoc = ? order by case when coalesce(n.notcan, 'N') = 'S' then 1 else 0 end, n.datemi desc, n.numnot desc`;
const horaDe = (v: unknown) => (v instanceof Date ? `${String(v.getHours()).padStart(2, "0")}:${String(v.getMinutes()).padStart(2, "0")}` : "");

let sincronizando = false;
export async function sincronizar() {
  if (sincronizando) return;
  sincronizando = true;
  try {
    for (const r of db().prepare("SELECT id FROM api_pedidos WHERE situacao = 'RECEBIDO' ORDER BY id LIMIT 200").all() as Row[]) await preparar(r.id);
    const ls = db().prepare(`SELECT id, numdoc, situacao, nfe FROM api_pedidos WHERE numdoc IS NOT NULL AND (situacao = 'LANCADO'
      OR (situacao = 'FATURADO' AND faturado_em >= datetime('now', '-60 days') AND (nfe IS NULL OR json_extract(nfe, '$.cancelada') IS NULL)))`).all() as Row[];
    if (!ls.length) return;
    let houve = false;
    await comConexao(async (t) => {
      for (const p of ls) {
        if (p.situacao === "LANCADO") {
          const pd = (await fbConsultar(t, "select datfat, totped from pedidos1 where numdoc = ?", [p.numdoc]))[0];
          if (!pd) {
            db().prepare("UPDATE api_pedidos SET situacao = 'CANCELADO', cancelado_em = ?, cancelado_por = 'LIETO', motivo = ? WHERE id = ? AND situacao = 'LANCADO'").run(agora(), "Pedido excluído no Lieto.", p.id);
            evento("integracao", p.id, null, "PEDIDO EXCLUÍDO NO LIETO", `pedido ${p.numdoc}`);
            continue;
          }
          if (!pd.DATFAT) continue;
          emitir(p.id, "pedido.faturado", { situacao: "FATURADO", faturado_em: agora(), faturado_por: "LIETO", fatura: JSON.stringify({ data: iso(pd.DATFAT as Date), valor: num(pd.TOTPED) }) });
          houve = true; p.nfe = null;
        }
        const nf = (await fbConsultar(t, SQL_NF, [p.numdoc]))[0];
        if (!nf) continue;
        const atual = p.nfe ? JSON.parse(p.nfe) : null, cancelada = txt(nf.NOTCAN) === "S";
        if (!atual && txt(nf.NFECHA) && txt(nf.NFEPRO) && !cancelada) {
          emitir(p.id, "pedido.nfe_emitida", { nfe: JSON.stringify({ numero: String(num(nf.NUMNOT)), serie: txt(nf.SERNOT), chave: txt(nf.NFECHA), protocolo: txt(nf.NFEPRO),
            emitidaEm: `${iso(nf.DATEMI as Date)}${horaDe(nf.HOREMI) ? " " + horaDe(nf.HOREMI) : ""}`, valor: num(nf.TOTNOT) }) });
          houve = true;
        } else if (atual && cancelada && String(num(nf.NUMNOT)) === atual.numero) {
          emitir(p.id, "pedido.nfe_cancelada", { nfe: JSON.stringify({ ...atual, cancelada: { em: nf.DATCAN ? iso(nf.DATCAN as Date) : agora().slice(0, 10), motivo: txt(nf.MOTCAN) || null } }) });
          houve = true;
        }
      }
    });
    if (houve) await enviarPendentes();
  } finally { sincronizando = false; }
}

// ---------------- webhook de faturamento ----------------
// POST no webhook da chave com o pedido faturado. Assinatura: X-Assinatura = hex(HMAC-SHA256(segredo, corpo)).
// Resposta 2xx = entregue; senão tenta de novo (a cada ~30 s, até 10 vezes). O parceiro também pode buscar em /faturados.
let enviando = false;
export async function enviarPendentes() {
  if (enviando) return;
  enviando = true;
  try {
    const l = db().prepare(`SELECT p.*, c.webhook, c.segredo FROM api_pedidos p JOIN api_chaves c ON c.id = p.chave_id
      WHERE p.envio IN ('PENDENTE','ERRO') AND p.envio_tentativas < ? AND c.webhook IS NOT NULL AND c.ativa = 1 ORDER BY p.seq LIMIT 50`).all(MAX_TENTATIVAS) as Row[];
    for (const p of l) {
      const ev = p.evento || "pedido.faturado", corpo = JSON.stringify({ evento: ev, pedido: publico(p) });
      let erro: string | null = null;
      try {
        const r = await fetch(p.webhook, { method: "POST", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json",
          "X-Evento": ev, "X-Assinatura": crypto.createHmac("sha256", p.segredo || "").update(corpo).digest("hex") }, body: corpo });
        if (!r.ok) erro = `HTTP ${r.status}`;
      } catch (e) { erro = (e as Error).message; }
      db().prepare("UPDATE api_pedidos SET envio = ?, envio_tentativas = envio_tentativas + 1, envio_erro = ?, enviado_em = CASE WHEN ? IS NULL THEN ? ELSE enviado_em END WHERE id = ?")
        .run(erro ? "ERRO" : "ENVIADO", erro, erro, agora(), p.id);
    }
  } finally { enviando = false; }
}
