import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

// Configuração lida a cada chamada: editar o config.json não exige rebuild.
export type Config = {
  empresa: string;
  admins?: number[];
  firebird: { host: string; port: number; database: string; user: string; password: string; encoding?: string };
  estoque: { modest: number; calculo?: "auto" | "procedure" | "sql"; pedent?: string };
  cadastro?: { codfor?: number; aceitarSemTrigger?: boolean; campoCaixa?: "QNTCAI" | "LOTECO" };
  xml?: { importadas?: string };
  producao?: { lancamentoAutomatico?: boolean; bloquearSaldoNegativo?: boolean };
  regras: { toleranciaQtd: number; toleranciaPct: number; exigirLocal: boolean };
  lancamento: { codfun: number | null; obs: string };
};
// OPS_CONFIG: outro arquivo de configuração (ex.: base de teste) sem mexer no config.json
export const getConfig = (): Config => JSON.parse(fs.readFileSync(process.env.OPS_CONFIG || path.join(process.cwd(), "config.json"), "utf8"));

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS inventarios (
  id INTEGER PRIMARY KEY, descricao TEXT NOT NULL, etapa TEXT NOT NULL DEFAULT 'CONTAGEM',
  origem TEXT, codemp INTEGER, nomemp TEXT, data_saldo TEXT, snapshot_em TEXT, criado_por TEXT,
  tol_qtd REAL, tol_pct REAL, parecer TEXT, parecer_por TEXT, parecer_em TEXT,
  lancado_em TEXT, lancado_por TEXT, lancado_modo TEXT, encerrado_em TEXT, encerrado_por TEXT);
CREATE TABLE IF NOT EXISTS itens (
  inv_id INTEGER, codpro TEXT, codint TEXT, nompro TEXT, unipro TEXT, codbar TEXT, coddum TEXT, eantri TEXT,
  grupo TEXT, subgrupo TEXT, local_erp TEXT, precus REAL, saldo REAL,
  c1 REAL, c2 REAL, c3 REAL, final REAL, situacao TEXT, justificativa TEXT, auditado_por TEXT, auditado_em TEXT,
  PRIMARY KEY (inv_id, codpro));
CREATE TABLE IF NOT EXISTS codigos (inv_id INTEGER, chave TEXT, codpro TEXT, PRIMARY KEY (inv_id, chave));
CREATE TABLE IF NOT EXISTS leituras (
  id INTEGER PRIMARY KEY, uid TEXT UNIQUE, inv_id INTEGER, etapa INTEGER, local TEXT, codpro TEXT, codigo TEXT,
  qtd REAL, usuario TEXT, dispositivo TEXT, lido_em TEXT, recebido_em TEXT,
  cancelada INTEGER DEFAULT 0, cancelada_por TEXT, cancelada_em TEXT);
CREATE INDEX IF NOT EXISTS ix_leit ON leituras (inv_id, etapa, codpro);
CREATE TABLE IF NOT EXISTS lancamentos (
  id INTEGER PRIMARY KEY, inv_id INTEGER, codpro TEXT, saldo REAL, atual REAL, final REAL,
  ajuste REAL, entsai TEXT, precus REAL, valor REAL, codide INTEGER, em TEXT, usuario TEXT);
CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY, inv_id INTEGER, em TEXT, usuario TEXT, acao TEXT, detalhe TEXT);
CREATE TABLE IF NOT EXISTS eventos (id INTEGER PRIMARY KEY, em TEXT, modulo TEXT, ref TEXT, codfun INTEGER, usuario TEXT, acao TEXT, detalhe TEXT);
CREATE INDEX IF NOT EXISTS ix_eventos ON eventos (modulo, ref);
CREATE TABLE IF NOT EXISTS producoes (
  id INTEGER PRIMARY KEY, uid TEXT UNIQUE, codpro TEXT NOT NULL, nompro TEXT, unipro TEXT, qtd REAL NOT NULL, lote TEXT, data TEXT NOT NULL, obs TEXT,
  status TEXT NOT NULL DEFAULT 'PENDENTE', erro TEXT, insumos TEXT, custo REAL,
  codfun INTEGER, usuario TEXT, dispositivo TEXT, criado_em TEXT,
  numide INTEGER, lancado_em TEXT, lancado_por TEXT, tentativas INTEGER DEFAULT 0,
  cancelado_em TEXT, cancelado_por TEXT, motivo_cancel TEXT);
CREATE INDEX IF NOT EXISTS ix_prod_status ON producoes (status, data);
CREATE TABLE IF NOT EXISTS movs (
  id INTEGER PRIMARY KEY, uid TEXT UNIQUE, tipo TEXT NOT NULL, resumo TEXT, linhas TEXT NOT NULL, pedido INTEGER, item INTEGER, qtd REAL, estorno_de INTEGER,
  status TEXT NOT NULL, erro TEXT, codfun INTEGER, usuario TEXT, criado_em TEXT, lancado_em TEXT);
CREATE INDEX IF NOT EXISTS ix_movs ON movs (tipo, item);
CREATE TABLE IF NOT EXISTS auditoria (id INTEGER PRIMARY KEY, trace TEXT UNIQUE, em TEXT, origem TEXT, rota TEXT, ref TEXT, codfun INTEGER, usuario TEXT, ip TEXT, dispositivo TEXT, dados TEXT);
CREATE TABLE IF NOT EXISTS auditoria_fim (trace TEXT PRIMARY KEY, em TEXT, status INTEGER, erro TEXT, resultado TEXT, ms INTEGER);
CREATE TABLE IF NOT EXISTS auditoria_erp (id INTEGER PRIMARY KEY, tx TEXT, trace TEXT, em TEXT, origem TEXT, codfun INTEGER, usuario TEXT, operacao TEXT, tabela TEXT, sql TEXT, params TEXT, antes TEXT);
CREATE TABLE IF NOT EXISTS auditoria_tx (tx TEXT PRIMARY KEY, em TEXT, estado TEXT, erro TEXT);
CREATE INDEX IF NOT EXISTS ix_aud_em ON auditoria (em);
CREATE INDEX IF NOT EXISTS ix_aud_erp ON auditoria_erp (trace);
CREATE INDEX IF NOT EXISTS ix_aud_tx ON auditoria_erp (tx);
CREATE TRIGGER IF NOT EXISTS auditoria_nao_update BEFORE UPDATE ON auditoria BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_nao_delete BEFORE DELETE ON auditoria BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_fim_nao_update BEFORE UPDATE ON auditoria_fim BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_fim_nao_delete BEFORE DELETE ON auditoria_fim BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_erp_nao_update BEFORE UPDATE ON auditoria_erp BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_erp_nao_delete BEFORE DELETE ON auditoria_erp BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_tx_nao_update BEFORE UPDATE ON auditoria_tx BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_tx_nao_delete BEFORE DELETE ON auditoria_tx BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TABLE IF NOT EXISTS auditoria_limpeza (id INTEGER PRIMARY KEY, em TEXT, codfun INTEGER, usuario TEXT, antes TEXT, acoes INTEGER, erp INTEGER, motivo TEXT, copia TEXT, sha TEXT);
CREATE TRIGGER IF NOT EXISTS auditoria_limpeza_nao_update BEFORE UPDATE ON auditoria_limpeza BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_limpeza_nao_delete BEFORE DELETE ON auditoria_limpeza BEGIN SELECT RAISE(ABORT, 'Auditoria não pode ser alterada nem apagada'); END;
CREATE TABLE IF NOT EXISTS observacoes (id INTEGER PRIMARY KEY, modulo TEXT, ref TEXT, texto TEXT, por TEXT, em TEXT);
CREATE TABLE IF NOT EXISTS opcoes (chave TEXT PRIMARY KEY, valor TEXT);
-- fila livre de tarefas (src/lib/server/tarefas.ts): o vigia registra quando cada uma apareceu, foi pega e concluída
-- pedido de estorno feito no coletor (src/lib/server/historico.ts): a gestão estorna, cancela, recusa ou marca feito no Lieto
CREATE TABLE IF NOT EXISTS estorno_pedidos (id INTEGER PRIMARY KEY, modulo TEXT NOT NULL, tipo TEXT NOT NULL, ref INTEGER NOT NULL, resumo TEXT, motivo TEXT,
  codfun INTEGER, usuario TEXT, em TEXT, situacao TEXT NOT NULL, resposta TEXT, resolvido_por TEXT, resolvido_em TEXT);
CREATE INDEX IF NOT EXISTS ix_estped ON estorno_pedidos (modulo, ref);
CREATE TABLE IF NOT EXISTS tarefas (id INTEGER PRIMARY KEY, tipo TEXT NOT NULL, ref INTEGER NOT NULL, descricao TEXT, detalhe TEXT, itens INTEGER, liberado TEXT,
  disponivel_em TEXT NOT NULL, disp_lieto INTEGER NOT NULL DEFAULT 0, visto_em TEXT NOT NULL, inicial INTEGER NOT NULL DEFAULT 0,
  pego_em TEXT, pego_por TEXT, codfun INTEGER, fim_em TEXT, saiu_em TEXT);
CREATE INDEX IF NOT EXISTS ix_tarefas_abertas ON tarefas (tipo, ref) WHERE fim_em IS NULL AND saiu_em IS NULL;
CREATE INDEX IF NOT EXISTS ix_tarefas_pego ON tarefas (pego_em);
-- Web Push (src/lib/server/avisos.ts): um aparelho inscrito por linha; cada envio registrado (entregue = o aparelho confirmou)
CREATE TABLE IF NOT EXISTS avisos_inscricoes (id INTEGER PRIMARY KEY, codfun INTEGER, usuario TEXT, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  tipos TEXT, repetir INTEGER NOT NULL DEFAULT 0, turno_ini TEXT, turno_fim TEXT, dispositivo TEXT, criado_em TEXT, ultimo_ok TEXT, ultimo_recebido TEXT, falha_desde TEXT, erro TEXT);
CREATE TABLE IF NOT EXISTS avisos_envios (id INTEGER PRIMARY KEY, uid TEXT UNIQUE, inscricao_id INTEGER, usuario TEXT, tipo TEXT, tarefas TEXT, teste INTEGER NOT NULL DEFAULT 0,
  em TEXT, status INTEGER, erro TEXT, recebido_em TEXT);
CREATE INDEX IF NOT EXISTS ix_avisos_envios_em ON avisos_envios (em);
CREATE TABLE IF NOT EXISTS xmls (chave TEXT PRIMARY KEY, arquivo TEXT, conteudo TEXT, numero INTEGER, serie TEXT, emissao TEXT, valor REAL, recebido_em TEXT);
CREATE TABLE IF NOT EXISTS xml_cancelados (chave TEXT PRIMARY KEY, em TEXT);
CREATE TABLE IF NOT EXISTS xml_depara (emitente TEXT, cprod TEXT, un TEXT, codpro TEXT, fator REAL, por TEXT, em TEXT, PRIMARY KEY (emitente, cprod, un));
CREATE TABLE IF NOT EXISTS xml_kit (emitente TEXT, cprod TEXT, un TEXT, codpro TEXT, qtd REAL, PRIMARY KEY (emitente, cprod, un, codpro));
CREATE TABLE IF NOT EXISTS xml_linhas (chave TEXT, n INTEGER, peds TEXT, PRIMARY KEY (chave, n));
CREATE TABLE IF NOT EXISTS paletes (codpro TEXT PRIMARY KEY, camadas INTEGER, caixas INTEGER, obs TEXT, por TEXT, em TEXT);
CREATE TABLE IF NOT EXISTS permissoes (codfun INTEGER, rotina TEXT, PRIMARY KEY (codfun, rotina));
CREATE TABLE IF NOT EXISTS conferencias (id INTEGER PRIMARY KEY, pedido INTEGER, romaneio INTEGER, cliente TEXT, itens TEXT NOT NULL, status TEXT NOT NULL, erro TEXT, numide INTEGER,
  codfun INTEGER, usuario TEXT, criado_em TEXT, fim_em TEXT, fim_por TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS ux_conf_aberta ON conferencias (pedido) WHERE status IN ('CONTANDO','RECONTANDO');
CREATE UNIQUE INDEX IF NOT EXISTS ux_conf_rom ON conferencias (romaneio) WHERE pedido IS NULL AND status IN ('CONTANDO','RECONTANDO');
CREATE TABLE IF NOT EXISTS conf_volumes (id INTEGER PRIMARY KEY, romaneio INTEGER, pedido INTEGER, esperado INTEGER, contado INTEGER, corrigido INTEGER, usuario TEXT, em TEXT);
CREATE TABLE IF NOT EXISTS conf_leituras (uid TEXT PRIMARY KEY, conf_id INTEGER, codpro TEXT, qtd REAL, modo TEXT, usuario TEXT, em TEXT);
-- recebimento de compra: a contagem fica aqui (nada é gravado no Lieto); a nota de entrada é vinculada depois, no painel
CREATE TABLE IF NOT EXISTS recebimentos (id INTEGER PRIMARY KEY, pedido INTEGER NOT NULL, codfor INTEGER, fornecedor TEXT, pedfor TEXT, itens TEXT NOT NULL, modo TEXT NOT NULL, status TEXT NOT NULL,
  codfun INTEGER, usuario TEXT, criado_em TEXT, fechado_em TEXT, rec_por TEXT, rec_em TEXT, fim_em TEXT, fim_por TEXT, obs_fim TEXT, restante INTEGER DEFAULT 0, origem INTEGER,
  chave_nfe TEXT, nota_numdoc INTEGER, nota TEXT, nota_como TEXT, nota_por TEXT, nota_em TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS ux_rec_aberto ON recebimentos (pedido) WHERE status IN ('CONTANDO','RECONTANDO');
CREATE UNIQUE INDEX IF NOT EXISTS ux_rec_nota ON recebimentos (nota_numdoc) WHERE nota_numdoc IS NOT NULL AND status <> 'CANCELADO';
CREATE TABLE IF NOT EXISTS rec_leituras (uid TEXT PRIMARY KEY, rec_id INTEGER, codpro TEXT, codigo TEXT, qtd REAL, modo TEXT, validade TEXT, lote TEXT, etapa INTEGER, usuario TEXT, em TEXT);
CREATE TABLE IF NOT EXISTS rec_impressoes (id INTEGER PRIMARY KEY, rec_id INTEGER NOT NULL, chave TEXT NOT NULL, qtd REAL, folhas INTEGER, usuario TEXT, em TEXT);
CREATE TABLE IF NOT EXISTS sem_validade (codpro TEXT PRIMARY KEY, por TEXT, em TEXT);
CREATE TABLE IF NOT EXISTS sessoes (token TEXT PRIMARY KEY, codfun INTEGER, nome TEXT, nomfun TEXT, criado_em TEXT, visto_em TEXT);
CREATE TABLE IF NOT EXISTS inv_fixas (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, regra TEXT NOT NULL, inicio TEXT NOT NULL, ultima TEXT, codemp INTEGER, nomemp TEXT, escopo TEXT,
  etapa TEXT, responsavel TEXT, antecipar INTEGER DEFAULT 1, obs TEXT, ativa INTEGER DEFAULT 1, criada_por TEXT, criada_em TEXT, encerrada_por TEXT, encerrada_em TEXT);
CREATE TABLE IF NOT EXISTS impressoras (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, onde TEXT NOT NULL, pc TEXT, fila TEXT, ip TEXT, porta INTEGER, tipo TEXT NOT NULL, dpi INTEGER, largura REAL, altura REAL,
  ultimo_em TEXT, ultimo_ok INTEGER, ultimo_msg TEXT, por TEXT, em TEXT);
CREATE TABLE IF NOT EXISTS impressoes (id INTEGER PRIMARY KEY, em TEXT, impressora INTEGER, nome TEXT, oque TEXT, n INTEGER, ok INTEGER, msg TEXT, usuario TEXT);
-- integração de pedidos por API (src/lib/server/integracao.ts)
CREATE TABLE IF NOT EXISTS api_chaves (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, prefixo TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
  webhook TEXT, segredo TEXT, ativa INTEGER NOT NULL DEFAULT 1, criada_em TEXT, criada_por TEXT, revogada_em TEXT, revogada_por TEXT, ultimo_uso TEXT);
CREATE TABLE IF NOT EXISTS api_pedidos (id INTEGER PRIMARY KEY, chave_id INTEGER NOT NULL, numero TEXT NOT NULL, dados TEXT NOT NULL,
  situacao TEXT NOT NULL DEFAULT 'RECEBIDO', recebido_em TEXT, atualizado_em TEXT, versoes INTEGER NOT NULL DEFAULT 1,
  fatura TEXT, faturado_em TEXT, faturado_por TEXT, seq INTEGER, cancelado_em TEXT, cancelado_por TEXT, motivo TEXT,
  envio TEXT, envio_tentativas INTEGER NOT NULL DEFAULT 0, envio_erro TEXT, enviado_em TEXT,
  UNIQUE (chave_id, numero));
-- vínculo do código do parceiro (por origem, vale para todas as chaves dela) com o cadastro do Lieto
CREATE TABLE IF NOT EXISTS api_depara (origem TEXT NOT NULL, tipo TEXT NOT NULL, codigo TEXT NOT NULL, unidade TEXT NOT NULL DEFAULT '', destino TEXT NOT NULL, nome TEXT,
  fator REAL NOT NULL DEFAULT 1, por TEXT, em TEXT, PRIMARY KEY (origem, tipo, codigo, unidade));
`;

// colunas adicionadas depois da 1ª versão (bancos existentes são atualizados)
const COLUNAS = ["ALTER TABLE api_pedidos ADD COLUMN nfe TEXT", "ALTER TABLE api_pedidos ADD COLUMN evento TEXT", "ALTER TABLE api_chaves ADD COLUMN nomemp TEXT", "ALTER TABLE api_chaves ADD COLUMN codemp INTEGER", "ALTER TABLE api_pedidos ADD COLUMN numdoc INTEGER", "ALTER TABLE api_pedidos ADD COLUMN lancado_em TEXT", "ALTER TABLE api_pedidos ADD COLUMN erro_lieto TEXT",
      "ALTER TABLE api_chaves ADD COLUMN origem TEXT", "ALTER TABLE api_chaves ADD COLUMN codven INTEGER", "ALTER TABLE api_chaves ADD COLUMN nomven TEXT",
      "ALTER TABLE api_pedidos ADD COLUMN codcli INTEGER", "ALTER TABLE api_pedidos ADD COLUMN nomcli TEXT", "ALTER TABLE conferencias ADD COLUMN modo TEXT", "ALTER TABLE conferencias ADD COLUMN aguarda_em TEXT", "ALTER TABLE eventos ADD COLUMN trace TEXT", "ALTER TABLE inventarios ADD COLUMN uid TEXT", "ALTER TABLE movs ADD COLUMN obs TEXT", "ALTER TABLE movs ADD COLUMN obs_fim TEXT", "ALTER TABLE conferencias ADD COLUMN obs TEXT", "ALTER TABLE conferencias ADD COLUMN obs_fim TEXT", "ALTER TABLE xmls ADD COLUMN obs TEXT", "ALTER TABLE inventarios ADD COLUMN obs_lanc TEXT", "ALTER TABLE movs ADD COLUMN codemp INTEGER", "ALTER TABLE producoes ADD COLUMN codemp INTEGER", "ALTER TABLE codigos ADD COLUMN fator REAL DEFAULT 1", "ALTER TABLE conferencias ADD COLUMN pedidos TEXT", "ALTER TABLE conferencias ADD COLUMN numides TEXT", "ALTER TABLE movs ADD COLUMN extra TEXT", "ALTER TABLE xmls ADD COLUMN status TEXT", "ALTER TABLE xmls ADD COLUMN arquivado TEXT", "ALTER TABLE xmls ADD COLUMN erro TEXT", "ALTER TABLE xmls ADD COLUMN pedido INTEGER", "ALTER TABLE xmls ADD COLUMN importado_em TEXT", "ALTER TABLE inventarios ADD COLUMN escopo TEXT", "ALTER TABLE itens ADD COLUMN marca TEXT", "ALTER TABLE itens ADD COLUMN tipo TEXT", "ALTER TABLE itens ADD COLUMN sit_ant TEXT",
      "ALTER TABLE itens ADD COLUMN decisao TEXT", "ALTER TABLE inventarios ADD COLUMN data_prevista TEXT", "ALTER TABLE inventarios ADD COLUMN antecipar INTEGER DEFAULT 1", "ALTER TABLE inventarios ADD COLUMN responsavel TEXT",
      "ALTER TABLE inventarios ADD COLUMN obs TEXT", "ALTER TABLE inventarios ADD COLUMN etapa_inicial TEXT", "ALTER TABLE inventarios ADD COLUMN origem_inv INTEGER",
      "ALTER TABLE inventarios ADD COLUMN motivo_cancel TEXT", "ALTER TABLE inventarios ADD COLUMN etapa_cancel TEXT", "ALTER TABLE inventarios ADD COLUMN fixa_id INTEGER", "ALTER TABLE producoes ADD COLUMN validade TEXT",
      "CREATE UNIQUE INDEX IF NOT EXISTS ux_fixa_pendente ON inventarios (fixa_id) WHERE etapa = 'PROGRAMADO' AND fixa_id IS NOT NULL", "ALTER TABLE xmls ADD COLUMN no_lieto TEXT", "ALTER TABLE impressoras ADD COLUMN modelo TEXT",
      "ALTER TABLE itens ADD COLUMN separado REAL", "ALTER TABLE inventarios ADD COLUMN separados TEXT",
      "ALTER TABLE tarefas ADD COLUMN avisado_em TEXT", "ALTER TABLE tarefas ADD COLUMN reavisado_em TEXT",
      "ALTER TABLE api_pedidos ADD COLUMN revisar INTEGER NOT NULL DEFAULT 0", "ALTER TABLE api_pedidos ADD COLUMN estornado_em TEXT", "ALTER TABLE api_pedidos ADD COLUMN estornado_por TEXT", "ALTER TABLE conferencias ADD COLUMN alterado TEXT", "ALTER TABLE conferencias ADD COLUMN antes TEXT", "ALTER TABLE conferencias ADD COLUMN corte TEXT", "ALTER TABLE conferencias ADD COLUMN estornado_em TEXT", "ALTER TABLE conferencias ADD COLUMN estornado_por TEXT", "ALTER TABLE conferencias ADD COLUMN motivo_estorno TEXT"];

const g = globalThis as unknown as { __invDb?: DatabaseSync; __invSchema?: string };
export function db(): DatabaseSync {
  if (!g.__invDb) {
    // getBuiltinModule evita que o bundler tente empacotar o node:sqlite
    const { DatabaseSync: Db } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const dir = process.env.OPS_DATA || path.join(process.cwd(), "data"); // OPS_DATA: SQLite separado para testes
    fs.mkdirSync(dir, { recursive: true });
    g.__invDb = new Db(path.join(dir, "operacoes.db"));
  }
  // Aplica tabelas e colunas novas ao abrir E quando mudam: no servidor de desenvolvimento a conexão sobrevive ao hot reload.
  const versao = SCHEMA + COLUNAS.join();
  if (g.__invSchema !== versao) {
    g.__invDb.exec(SCHEMA);
    for (const sql of COLUNAS) { try { g.__invDb.exec(sql); } catch (e) { if (!/duplicate column/i.test((e as Error).message)) throw e; } }
    migrar(g.__invDb);
    g.__invSchema = versao;
  }
  return g.__invDb;
}

// Migrações de dados, uma vez cada (marca em opcoes).
function migrar(d: DatabaseSync) {
  const feita = (k: string) => !!d.prepare("SELECT 1 FROM opcoes WHERE chave = ?").get(`migracao.${k}`);
  const marcar = (k: string) => d.prepare("INSERT OR IGNORE INTO opcoes (chave, valor) VALUES (?, datetime('now','localtime'))").run(`migracao.${k}`);
  // 1.2.36: contar no coletor durante a auditoria deixou de ser "auditado". Os itens marcados sozinhos pela contagem (justificativa
  // padrão do coletor) nos inventários ainda em auditoria voltam para "Auditar", com a contagem como sugestão de quantidade final.
  if (!feita("auditoria_coletor")) {
    d.prepare(`UPDATE itens SET situacao = 'AUDITAR', justificativa = NULL, auditado_por = NULL, auditado_em = NULL
      WHERE situacao = 'AUDITADO' AND justificativa = 'Contagem física do auditor (coletor)' AND COALESCE(decisao, 'ACERTAR') = 'ACERTAR'
      AND inv_id IN (SELECT id FROM inventarios WHERE etapa = 'AUDITORIA')`).run();
    marcar("auditoria_coletor");
  }
  // 1.2.9: o modo da expedição passa a ser do usuário ("ver quantidade e local"). Ninguém muda de modo: se o Sistema estava em
  // Separação (ou nunca foi mudado), quem confere ganha a liberação; se estava em Cega, ninguém ganha.
  if (!feita("conferencia_ver")) {
    const modo = (d.prepare("SELECT valor FROM opcoes WHERE chave = 'conferencia.modo'").get() as { valor?: string } | undefined)?.valor;
    d.exec("BEGIN IMMEDIATE");
    try {
      if (modo !== "CEGA") d.prepare("INSERT OR IGNORE INTO permissoes (codfun, rotina) SELECT codfun, 'conferencia_ver' FROM permissoes WHERE rotina = 'conferencia'").run();
      marcar("conferencia_ver"); d.exec("COMMIT");
    } catch (e) { d.exec("ROLLBACK"); throw e; }
  }
}

export function tx<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try { const r = fn(); d.exec("COMMIT"); return r; } catch (e) { d.exec("ROLLBACK"); throw e; }
}
