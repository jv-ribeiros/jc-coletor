// Impressoras (Sistema › Impressoras) e o que sai em cada uma — design/pages/impressoras_v1.html e impressoras_v4.html.
// As etiquetas são layouts HTML (etiquetas.ts, pasta layouts\<ID da empresa>\). O servidor desenha o HTML e manda pronto, na língua da impressora:
//   ZPL    = Zebra · EPL = Elgin L42 Pro, Argox (PPLB/EPL) · DRIVER = qualquer outra, pelo driver do Windows (mais lento) · A4 = folha
//   PC   = no USB de outro computador, compartilhada no Windows dele: copy /b para \\PC\fila (o PC só repassa; precisa estar ligado).
//   REDE = impressora com IP: direto na porta (9100).
// Cada função (adesivo de volume, etiqueta de palete da produção e do recebimento) escolhe a impressora e o layout.
// Senha de PC nunca vai para o banco: fica no cofre do Windows do usuário do serviço (DPAPI em servico\rede\<pc>.bin e Gerenciador de
// Credenciais), como o acesso-rede.bat. Imprimir nunca trava a conferência: ela já gravou no Lieto antes e a falha volta como aviso.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { db } from "./db";
import { Erro, agora, evento, type Usuario } from "./comum";
import { comConexao, consultar, num, txt } from "./fb";
import { desenhar, pclA4, epl, layoutPorId, layoutTeste, layouts, png1bit, zpl, type Bitmap, type Funcao, type Layout } from "./etiquetas";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Tipo = "ZPL" | "EPL" | "DRIVER" | "A4";
type Config = { nome: string; onde: "PC" | "REDE"; pc: string; fila: string; ip: string; porta: number; tipo: Tipo; dpi: number; largura: number; altura: number };
export type Impressora = Config & { id: number; modelo?: string | null; ultimo_em: string | null; ultimo_ok: number | null; ultimo_msg: string | null };
const ETIQUETA = (t: Tipo) => t !== "A4";

const servico = () => `${os.hostname()}\\${os.userInfo().username}`;
const caminho = (i: Config) => (i.onde === "PC" ? `\\\\${i.pc}\\${i.fila}` : `${i.ip}:${i.porta}`);
function lerImp(id: number) {
  const x = db().prepare("SELECT * FROM impressoras WHERE id = ?").get(id) as Impressora | undefined;
  if (!x) throw new Erro("Impressora não encontrada.", 404);
  return x;
}

// ---------- o que sai em cada uma: função → impressora + layout ----------
export const FUNCOES: Record<string, { nome: string; layout: Funcao; dica: string }> = {
  volume: { nome: "Adesivo de volume", layout: "volume", dica: "um por volume, no fim da conferência e em Etiquetas › Volume" },
  producao: { nome: "Etiqueta de palete da produção", layout: "palete", dica: "Produção › apontamento › paletes. Numa impressora de folha A4, saem as meias folhas nela; sem impressora, pelo coletor" },
  recebimento: { nome: "Etiqueta de palete do recebimento", layout: "palete", dica: "Etiquetas › Recebimento. Numa impressora de folha A4, saem as meias folhas nela; sem impressora, pelo coletor" },
};
type CfgFuncao = { impressora: number | null; layout: string | null; auto: boolean };
const opc = (k: string) => { try { return JSON.parse((db().prepare("SELECT valor FROM opcoes WHERE chave = ?").get(k) as Row | undefined)?.valor || "null"); } catch { return null; } };
const gravarOpc = (k: string, v: unknown) => db().prepare("INSERT INTO opcoes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(k, JSON.stringify(v));
// layout das versões anteriores (o modelo ficava na impressora)
const ANTIGO: Record<string, string> = { COMPLETO: "142/volume-completo", "142-adesivo-completo": "142/volume-completo", SIMPLES: "180/volume-10x10", "180-adesivo-10x10": "180/volume-10x10" };
export function funcoes(): Record<string, CfgFuncao> {
  const v = (opc("impressao.funcoes") || {}) as Record<string, Partial<CfgFuncao>>, out: Record<string, CfgFuncao> = {};
  for (const k of Object.keys(FUNCOES)) out[k] = { impressora: Number(v[k]?.impressora) || null, layout: v[k]?.layout || null, auto: v[k]?.auto !== false };
  if (!opc("impressao.funcoes")) { // primeira vez: o adesivo vem da configuração antiga
    const a = (opc("impressao.adesivo") || {}) as Row, imp = Number(a.impressora) || null;
    const mod = imp ? (db().prepare("SELECT modelo FROM impressoras WHERE id = ?").get(imp) as Row | undefined)?.modelo : null;
    out.volume = { impressora: imp, layout: ANTIGO[mod || ""] || null, auto: a.auto !== false };
  }
  return out;
}
export function salvarFuncoes(b: Row, u: Usuario) {
  const atual = funcoes(), ls = layouts();
  for (const k of Object.keys(FUNCOES)) {
    const x = (b.funcoes || {})[k]; if (!x) continue;
    const imp = Number(x.impressora) || null, lay = x.layout ? String(x.layout) : null;
    // a folha A4 só serve para os paletes (as meias folhas); o adesivo de volume precisa de etiqueta
    if (imp && !ETIQUETA(lerImp(imp).tipo) && FUNCOES[k].layout !== "palete") throw new Erro(`${FUNCOES[k].nome}: escolha uma impressora de etiqueta.`);
    if (lay && !ls.some((l) => l.id === lay && l.funcao === FUNCOES[k].layout)) throw new Erro(`${FUNCOES[k].nome}: o layout ${lay} não existe na pasta.`);
    atual[k] = { impressora: imp, layout: lay, auto: x.auto !== false };
  }
  gravarOpc("impressao.funcoes", atual);
  evento("impressao", 0, u, "O QUE SAI EM CADA UMA", atual);
  return lista();
}
// impressora + layout de uma função, prontos para imprimir (ou o motivo de não dar)
function daFuncao(k: string): { i: Impressora; l: Layout } {
  const c = funcoes()[k];
  if (!c?.impressora) throw new Erro(`Nenhuma impressora escolhida para "${FUNCOES[k].nome}". Escolha em Sistema › Impressoras.`);
  const l = layoutPorId(c.layout) || layouts().find((x) => x.funcao === FUNCOES[k].layout);
  if (!l) throw new Erro(`Nenhum layout de "${FUNCOES[k].nome}" na pasta layouts do servidor.`);
  return { i: lerImp(c.impressora), l };
}
export const nomeDaFuncao = (k: string) => { const c = funcoes()[k]; return c?.impressora ? (db().prepare("SELECT nome FROM impressoras WHERE id = ?").get(c.impressora) as Row | undefined)?.nome || null : null; };

// ---------- cadastro ----------
export function lista() {
  const imps = db().prepare("SELECT * FROM impressoras ORDER BY nome").all() as Impressora[], fs_ = funcoes();
  return {
    impressoras: imps.map((i) => ({ ...i, caminho: caminho(i) })),
    funcoes: Object.entries(FUNCOES).map(([k, f]) => ({ id: k, ...f, ...fs_[k], funcao: f.layout })), // funcao: volume | palete (layout é o escolhido)
    layouts: layouts().map(({ id, pasta, funcao, nome, largura, altura }) => ({ id, pasta, funcao, nome, largura, altura })),
    pastaLayouts: path.join(process.cwd(), "layouts"),
    recentes: db().prepare("SELECT em, nome, oque, n, ok, msg, usuario FROM impressoes ORDER BY id DESC LIMIT 8").all(),
    servico: servico(),
  };
}

const NOME_PC = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
function validar(b: Row): Config {
  const nome = String(b.nome || "").trim().slice(0, 60);
  if (!nome) throw new Erro("Dê um nome à impressora.");
  const onde = b.onde === "REDE" ? "REDE" : "PC", tipo: Tipo = (["A4", "DRIVER", "EPL"] as Tipo[]).find((t) => t === b.tipo) || "ZPL";
  if (tipo === "DRIVER" && onde !== "PC") throw new Erro("Pelo driver, a impressora precisa estar compartilhada num computador.");
  let pc = "", fila = "", ip = "", porta = 9100;
  if (onde === "PC") {
    pc = String(b.pc || "").trim().replace(/^\\+/, "").toUpperCase(); fila = String(b.fila || "").trim();
    if (!NOME_PC.test(pc)) throw new Erro("Nome do computador inválido. Use só o nome dele, ex.: EXPEDICAO-PC.");
    if (!fila || /[\\/"]/.test(fila)) throw new Erro("Escolha a impressora compartilhada no computador (Procurar).");
  } else {
    ip = String(b.ip || "").trim(); porta = Math.trunc(Number(b.porta) || 9100);
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(ip)) throw new Erro("IP inválido.");
    if (porta < 1 || porta > 65535) throw new Erro("Porta inválida.");
  }
  const dpi = [203, 300, 600].includes(Number(b.dpi)) ? Number(b.dpi) : 203, largura = Number(b.largura) || 100, altura = Number(b.altura) || 62;
  if (ETIQUETA(tipo) && (largura < 30 || largura > 120 || altura < 20 || altura > 200)) throw new Erro("Tamanho da etiqueta fora do normal (largura de 30 a 120 mm, altura de 20 a 200 mm).");
  return { nome, onde, pc, fila, ip, porta, tipo, dpi, largura, altura };
}

export async function salvar(b: Row, u: Usuario) {
  const v = validar(b), id = Number(b.id) || 0;
  // compartilhamento que não é de impressora (uma pasta) receberia o arquivo em vez de imprimir: só salva o que o PC lista como impressora
  if (v.onde === "PC") {
    const r = await procurar(v.pc);
    if (r.erro) throw new Erro(r.erro);
    if (!r.filas!.some((f) => f.nome.toLowerCase() === v.fila.toLowerCase())) throw new Erro(`Não há impressora "${v.fila}" compartilhada em ${v.pc}. Clique em Procurar de novo.`);
  }
  const campos = [v.nome, v.onde, v.pc, v.fila, v.ip, v.porta, v.tipo, v.dpi, v.largura, v.altura, u.nome, agora()];
  let novo = id;
  if (id) { lerImp(id); db().prepare("UPDATE impressoras SET nome=?, onde=?, pc=?, fila=?, ip=?, porta=?, tipo=?, dpi=?, largura=?, altura=?, por=?, em=? WHERE id = ?").run(...campos, id); }
  else {
    novo = Number(db().prepare("INSERT INTO impressoras (nome, onde, pc, fila, ip, porta, tipo, dpi, largura, altura, por, em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(...campos).lastInsertRowid);
    const fs_ = funcoes(); if (ETIQUETA(v.tipo) && !fs_.volume.impressora) { fs_.volume.impressora = novo; gravarOpc("impressao.funcoes", fs_); } // a 1ª de etiqueta já faz o adesivo
  }
  evento("impressao", novo, u, id ? "ALTEROU IMPRESSORA" : "CADASTROU IMPRESSORA", `${v.nome} · ${caminho(v)}`);
  return lista();
}
export function excluir(id: number, u: Usuario) {
  const i = lerImp(id);
  db().prepare("DELETE FROM impressoras WHERE id = ?").run(id);
  const fs_ = funcoes(); let mudou = false;
  for (const k of Object.keys(fs_)) if (fs_[k].impressora === id) { fs_[k].impressora = null; mudou = true; }
  if (mudou) gravarOpc("impressao.funcoes", fs_);
  evento("impressao", id, u, "EXCLUIU IMPRESSORA", `${i.nome} · ${caminho(i)}`);
  return lista();
}

// ---------- Windows: impressoras compartilhadas de um PC e o cofre da senha (PowerShell, segredo só pelo stdin) ----------
const PS = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ms = New-Object IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($ms)
$d = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
Add-Type -AssemblyName System.Security
Add-Type -Language CSharp -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class JcImp {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI1 { public string nome; public uint tipo; public string obs; }
  [DllImport("Netapi32.dll", CharSet = CharSet.Unicode)] static extern int NetShareEnum(string srv, int nivel, out IntPtr buf, int max, out int lidos, out int total, ref int resume);
  [DllImport("Netapi32.dll")] static extern int NetApiBufferFree(IntPtr b);
  public static int Filas(string srv, List<string> l) {
    IntPtr b; int lidos, total, r = 0;
    int c = NetShareEnum(srv, 1, out b, -1, out lidos, out total, ref r);
    if (c != 0) return c;
    try { int t = Marshal.SizeOf(typeof(SI1)); for (int i = 0; i < lidos; i++) { var s = (SI1)Marshal.PtrToStructure(new IntPtr(b.ToInt64() + (long)i * t), typeof(SI1)); if ((s.tipo & 0xFF) == 1) { l.Add(s.nome); l.Add(s.obs ?? ""); } } }
    finally { NetApiBufferFree(b); }
    return 0;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct NR { public int a, dwType, c, d; public string local, remoto, e, f; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct CRED { public int Flags, Type; public string Target, Comment; public long Last; public int Size; public IntPtr Blob; public int Persist, Count; public IntPtr Attr; public string Alias, User; }
  [DllImport("mpr.dll", CharSet = CharSet.Unicode)] static extern int WNetAddConnection2(ref NR r, string s, string u, int f);
  [DllImport("mpr.dll", CharSet = CharSet.Unicode)] static extern int WNetCancelConnection2(string n, int f, bool forca);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredWrite(ref CRED c, int f);
  public static int Ligar(string remoto, string u, string s) { var r = new NR { dwType = 0, remoto = remoto }; return WNetAddConnection2(ref r, s, u, 0); }
  public static void Desligar(string remoto) { WNetCancelConnection2(remoto, 0, true); }
  public static int Guardar(string alvo, string u, string s) {
    IntPtr p = Marshal.StringToCoTaskMemUni(s);
    try { var c = new CRED { Type = 2, Target = alvo, User = u, Blob = p, Size = s.Length * 2, Persist = 3 }; return CredWrite(ref c, 0) ? 0 : Marshal.GetLastWin32Error(); }
    finally { Marshal.ZeroFreeCoTaskMemUnicode(p); }
  }
}
'@
function Msg($c) { (New-Object ComponentModel.Win32Exception ([int]$c)).Message }
$r = @{ codigo = 0 }
if ($d.acao -eq 'procurar') {
  $l = New-Object 'System.Collections.Generic.List[string]'
  $c = [JcImp]::Filas('\\' + $d.pc, $l)
  $r.codigo = $c
  if ($c -ne 0) { $r.mensagem = Msg $c } else { $f = @(); for ($i = 0; $i -lt $l.Count; $i += 2) { $f += @{ nome = $l[$i]; obs = $l[$i + 1] } }; $r.filas = $f }
} elseif ($d.acao -eq 'acesso') {
  $alvo = '\\' + $d.pc + '\IPC$'
  # tenta cada forma do usuario (PC\usuario, usuario puro) ate uma passar; so segue para a proxima se a recusa for de usuario/senha
  foreach ($u in @($d.usuarios)) {
    $c = [JcImp]::Ligar($alvo, $u, $d.senha)
    if ($c -eq 1219) { [JcImp]::Desligar($alvo); $c = [JcImp]::Ligar($alvo, $u, $d.senha) }
    $usr = $u
    if (@(5, 86, 1326) -notcontains $c) { break }
  }
  if ($c -ne 0 -and $c -ne 1219) { $r.codigo = $c; $r.mensagem = Msg $c }
  else {
    $r.usuario = $usr
    New-Item -ItemType Directory -Force $d.pasta | Out-Null
    $b = [Text.Encoding]::UTF8.GetBytes($usr + [char]10 + $d.senha)
    [IO.File]::WriteAllBytes((Join-Path $d.pasta ($d.pc.ToLower() + '.bin')), [Security.Cryptography.ProtectedData]::Protect($b, $null, 'CurrentUser'))
    $g = [JcImp]::Guardar($d.pc, $usr, $d.senha)
    if ($g -ne 0) { $r.aviso = 'O Gerenciador de Credenciais nao aceitou: ' + (Msg $g) }
    if ($c -eq 1219) { $r.aviso = 'Ja havia uma conexao aberta com ' + $d.pc + ', entao a senha foi guardada sem testar.' }
  }
}
$r | ConvertTo-Json -Compress -Depth 4
`;
// stderr do PowerShell vem em CLIXML (progresso, erros): fica só o texto dos erros
const semClixml = (s: string) => !/^#< CLIXML/.test(s.trim()) ? s.trim()
  : [...s.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map((m) => m[1].replace(/_x000D__x000A_/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")).join(" ").replace(/\s+/g, " ").trim();
function powershell(dados: Row, script = PS, ms = 40000, demorou = "O Windows do servidor não respondeu a tempo."): Promise<Row> {
  if (process.platform !== "win32") return Promise.reject(new Erro("Impressora compartilhada só funciona com o servidor no Windows."));
  return new Promise((ok, falha) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from("$ProgressPreference = 'SilentlyContinue'\n" + script, "utf16le").toString("base64")], { windowsHide: true });
    let out = "", err = "", fim = false;
    const acabar = (f: () => void) => { if (!fim) { fim = true; clearTimeout(t); f(); } };
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    // estourou o tempo: responde já (o Windows pode segurar o processo preso no spooler) e mata o PowerShell
    const t = setTimeout(() => { acabar(() => falha(new Erro(demorou))); p.kill(); }, ms);
    p.on("error", (e) => acabar(() => falha(new Erro(`Não consegui abrir o PowerShell: ${e.message}`))));
    p.on("close", () => acabar(() => {
      try { ok(JSON.parse(out.trim().split(/\r?\n/).pop() || "")); } catch { falha(new Erro(`O Windows não respondeu como esperado: ${(semClixml(err) || out.trim()).slice(0, 300) || "sem resposta"}`)); }
    }));
    p.stdin.end(JSON.stringify(dados));
  });
}

// 1272: o computador só libera como convidado sem senha, e o Windows do servidor bloqueia isso (política de segurança)
const SENHA = new Set([5, 86, 1272, 1326, 1327, 1330, 1331, 1907, 1909]), FORA = new Set([51, 53, 64, 67, 1231, 1722, 2250]);
export async function procurar(pcBruto: unknown): Promise<{ filas?: { nome: string; obs: string }[]; erro?: string; precisaSenha?: boolean; servico: string }> {
  const pc = String(pcBruto || "").trim().replace(/^\\+/, "").toUpperCase();
  if (!NOME_PC.test(pc)) throw new Erro("Informe só o nome do computador, ex.: EXPEDICAO-PC.");
  const r = await powershell({ acao: "procurar", pc });
  if (!r.codigo) return { filas: (r.filas || []) as { nome: string; obs: string }[], servico: servico() };
  if (SENHA.has(r.codigo)) return { erro: `${pc} recusou o usuário do servidor (${servico()}). Informe um usuário e senha daquele computador.`, precisaSenha: true, servico: servico() };
  if (FORA.has(r.codigo)) return { erro: `${pc} não respondeu: está desligado, fora da rede, ou o nome está errado.`, servico: servico() };
  return { erro: `${pc}: ${r.mensagem || `erro ${r.codigo}`}`, servico: servico() };
}
export async function acesso(b: Row, u: Usuario) {
  const pc = String(b.pc || "").trim().replace(/^\\+/, "").toUpperCase(), senha = String(b.senha ?? "");
  let usuario = String(b.usuario || "").trim();
  if (!NOME_PC.test(pc)) throw new Erro("Nome do computador inválido.");
  if (!usuario || !senha) throw new Erro("Informe o usuário e a senha daquele computador.");
  // sem domínio: PC\usuario (conta local daquele PC) e, se recusar, o usuário puro, como o Explorer manda.
  // Com IP no lugar do nome, "192.168.0.181\usuario" não é um domínio que o Windows conheça: aí vai só o usuário puro.
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(pc);
  const usuarios = /[\\@]/.test(usuario) ? [usuario] : ip ? [usuario] : [`${pc}\\${usuario}`, usuario];
  const r = await powershell({ acao: "acesso", pc, usuarios, senha, pasta: path.join(process.cwd(), "servico", "rede") });
  if (r.codigo) {
    const dica = SENHA.has(r.codigo) ? ` Se aquele computador entra com conta Microsoft (e-mail), use o e-mail e a senha da conta, não o PIN.` : "";
    throw new Erro(`${pc} recusou: ${r.mensagem || `erro ${r.codigo}`} Nada foi guardado.${dica}`);
  }
  usuario = String(r.usuario || usuario);
  evento("impressao", 0, u, "GUARDOU ACESSO A COMPUTADOR", `${pc} · ${usuario}`); // a senha não vai para o registro
  return { ...(await procurar(pc)), aviso: r.aviso || "" };
}

// ---------- envio ----------
const alcanca = (host: string, porta: number, ms: number) => new Promise<boolean>((ok) => {
  const s = net.connect({ host, port: porta }), t = setTimeout(() => { s.destroy(); ok(false); }, ms);
  s.on("connect", () => { clearTimeout(t); s.destroy(); ok(true); }); s.on("error", () => { clearTimeout(t); ok(false); });
});
const enviarRede = (ip: string, porta: number, dados: Buffer) => new Promise<void>((ok, falha) => {
  const s = net.connect({ host: ip, port: porta });
  // enviado: tudo já saiu daqui. Impressora que segura a conexão aberta enquanto imprime NÃO é falha: dizer que não saiu fazia a
  // pessoa mandar de novo e a folha sair duas vezes.
  let enviado = false;
  s.setTimeout(8000);
  s.on("connect", () => s.end(dados, () => { enviado = true; }));
  s.on("timeout", () => { if (enviado) ok(); s.destroy(); falha(new Erro(`${ip} não respondeu na porta ${porta}. A impressora desligou ou trocou de IP?`)); });
  s.on("error", (e) => falha(new Erro(`${ip} não respondeu na porta ${porta} (${(e as NodeJS.ErrnoException).code || e.message}). A impressora desligou ou trocou de IP?`)));
  s.on("close", (comErro) => { if (!comErro) ok(); });
});
// a resposta do cmd vem na página de código do console (850)
const CP850 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00AD±‗¾¶§÷¸°¨·¹³²■\u00A0";
const oem = (b: Buffer) => [...b].map((c) => (c < 128 || CP850.length !== 128 ? String.fromCharCode(c) : CP850[c - 128])).join("");
const copiar = (arq: string, destino: string) => new Promise<void>((ok, falha) =>
  execFile("cmd.exe", ["/d", "/c", "copy", "/b", arq, destino], { windowsHide: true, timeout: 45000, encoding: "buffer" }, (e, out, err) =>
    (e ? falha(new Error((oem(err as Buffer) + " " + oem(out as Buffer)).replace(/\s+/g, " ").trim() || e.message)) : ok())));

// Pelo driver (tipo DRIVER, só quando a impressora não entende ZPL nem EPL): o Windows do servidor põe cada etiqueta, já desenhada,
// numa página do tamanho dela e manda para a fila compartilhada. Precisa do driver daquela impressora no servidor. É o caminho lento.
const PS_DRIVER = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ms = New-Object IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($ms)
$d = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
$r = @{ codigo = 0 }
try {
  Add-Type -AssemblyName System.Drawing
  $doc = New-Object Drawing.Printing.PrintDocument
  $doc.PrinterSettings.PrinterName = $d.fila
  if (-not $doc.PrinterSettings.IsValid) { $r.codigo = 1 }
  else {
    $doc.PrintController = New-Object Drawing.Printing.StandardPrintController
    $doc.DocumentName = $d.nome
    $doc.DefaultPageSettings.PaperSize = New-Object Drawing.Printing.PaperSize('Lieto', [int][Math]::Round($d.largura / 0.254), [int][Math]::Round($d.altura / 0.254))
    $doc.DefaultPageSettings.Margins = New-Object Drawing.Printing.Margins(0, 0, 0, 0)
    $doc.DefaultPageSettings.Landscape = $false
    $script:n = 0
    $doc.add_PrintPage({ param($s, $e)
      $g = $e.Graphics
      $g.PageUnit = [Drawing.GraphicsUnit]::Millimeter
      $g.TranslateTransform([single](-$e.PageSettings.HardMarginX * 0.254), [single](-$e.PageSettings.HardMarginY * 0.254))
      $pw = $e.PageBounds.Width * 0.254; $ph = $e.PageBounds.Height * 0.254
      $k = [Math]::Min(1, [Math]::Min($pw / $d.largura, $ph / $d.altura)); if ($k -lt 0.97) { $g.ScaleTransform([single]$k, [single]$k) }
      $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
      $img = [Drawing.Image]::FromStream((New-Object IO.MemoryStream (,[Convert]::FromBase64String(@($d.imagens)[$script:n]))))
      $g.DrawImage($img, (New-Object Drawing.RectangleF(0, 0, [single]$d.largura, [single]$d.altura)))
      $img.Dispose()
      $script:n++
      $e.HasMorePages = $script:n -lt @($d.imagens).Count
    })
    $doc.Print()
  }
} catch { $x = $_.Exception; while ($x.InnerException) { $x = $x.InnerException }; $r.codigo = 2; $r.mensagem = $x.Message }
$r | ConvertTo-Json -Compress -Depth 4
`;
async function porDriver(i: Config, bs: Bitmap[], l: Layout, nome: string) {
  if (!(await alcanca(i.pc, 445, 4000))) throw new Erro(`${i.pc} não respondeu. O computador da impressora está ligado e na rede?`);
  const r = await powershell({ fila: caminho(i), nome, largura: l.largura, altura: l.altura, imagens: bs.map((b) => png1bit(b).toString("base64")) }, PS_DRIVER, 60000,
    `O Windows do servidor não conseguiu se ligar a ${caminho(i)} em 1 minuto. Se a impressora for Elgin ou Argox, mude o tipo dela para "EPL", que não usa driver.`);
  if (r.codigo === 1) throw new Erro(`O servidor não tem o driver de ${caminho(i)}. Se a impressora for Elgin ou Argox, mude o tipo dela para "EPL", que não precisa de driver.`);
  if (r.codigo) throw new Erro(`O Windows não imprimiu em ${caminho(i)}: ${r.mensagem || "erro"}`);
}

// manda as etiquetas já desenhadas, na língua da impressora
// Entrega crua (RAW) na fila do Windows: OpenPrinter("\\PC\fila") + WritePrinter, o mesmo que um programa faz, sem driver desenhar nada.
// É o caminho que funciona no Windows atual: o "copy /b" para um compartilhamento de impressora costuma voltar "Acesso negado" mesmo com a
// pasta abrindo sem senha. O programinha (servico\jc-cru.exe) é compilado uma vez pelo próprio Windows e depois só é chamado (~0,1 s).
const CRU_CS = String.raw`using System; using System.IO; using System.Runtime.InteropServices;
public static class JcCru {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public class DI { public string nome; public string arq; public string tipo; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinter(IntPtr h, int nivel, [In] DI d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int escritos);
  static int Erro() { int c = Marshal.GetLastWin32Error(); Console.WriteLine(c + " " + new System.ComponentModel.Win32Exception(c).Message); return 1; }
  public static int Main(string[] a) {
    try {
      byte[] d = File.ReadAllBytes(a[1]); IntPtr h;
      if (!OpenPrinter(a[0], out h, IntPtr.Zero)) return Erro();
      try {
        if (StartDocPrinter(h, 1, new DI { nome = a.Length > 2 ? a[2] : "Lieto", tipo = "RAW" }) == 0) return Erro();
        StartPagePrinter(h); int n; bool ok = WritePrinter(h, d, d.Length, out n); EndPagePrinter(h); EndDocPrinter(h);
        if (!ok) return Erro();
        Console.WriteLine("0"); return 0;
      } finally { ClosePrinter(h); }
    } catch (Exception e) { Console.WriteLine("-1 " + e.Message); return 1; }
  }
}`;
const PS_COMPILAR = String.raw`$ErrorActionPreference = 'Stop'
$ms = New-Object IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($ms)
$d = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
$r = @{ codigo = 0 }
try { Add-Type -TypeDefinition $d.fonte -OutputAssembly $d.exe -OutputType ConsoleApplication } catch { $r.codigo = 1; $r.mensagem = $_.Exception.Message }
$r | ConvertTo-Json -Compress
`;
const g2 = globalThis as unknown as { __cruExe?: Promise<string> };
function programaCru(): Promise<string> {
  const exe = path.join(process.cwd(), "servico", "jc-cru.exe"), ver = path.join(process.cwd(), "servico", "jc-cru.versao");
  const marca = String(CRU_CS.length);
  if (fs.existsSync(exe) && fs.existsSync(ver) && fs.readFileSync(ver, "utf8") === marca) return Promise.resolve(exe);
  return (g2.__cruExe ??= (async () => {
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    const r = await powershell({ fonte: CRU_CS, exe }, PS_COMPILAR, 60000, "O Windows do servidor demorou para preparar o envio das etiquetas.");
    if (r.codigo || !fs.existsSync(exe)) throw new Erro(`Não consegui preparar o envio das etiquetas no servidor: ${r.mensagem || "sem resposta"}`);
    fs.writeFileSync(ver, marca);
    return exe;
  })().finally(() => { g2.__cruExe = undefined; }));
}
const cru = (exe: string, fila: string, arq: string, nome: string) => new Promise<{ codigo: number; msg: string; demorou?: boolean }>((ok) =>
  execFile(exe, [fila, arq, nome.slice(0, 60)], { windowsHide: true, timeout: 60000 }, (e, out) => {
    const t = String(out || "").trim(), m = /^(-?\d+)\s*(.*)$/.exec(t);
    if (!m && (e as { killed?: boolean } | null)?.killed) return ok({ codigo: -1, msg: "", demorou: true });
    ok(m ? { codigo: Number(m[1]), msg: m[2] } : { codigo: -1, msg: t || (e as Error | null)?.message || "sem resposta" });
  }));

// manda as etiquetas já desenhadas, na língua da impressora
async function enviar(i: Config, bs: Bitmap[], l: Layout, nome = "Lieto") {
  if (i.tipo === "DRIVER") return porDriver(i, bs, l, nome);
  return entregar(i, i.tipo === "EPL" ? epl(bs) : zpl(bs), nome);
}
// entrega os bytes prontos: direto no IP ou crus na fila do Windows do PC
async function entregar(i: Config, buf: Buffer, nome: string) {
  if (i.onde === "REDE") return enviarRede(i.ip, i.porta, buf);
  if (!(await alcanca(i.pc, 445, 4000))) throw new Erro(`${i.pc} não respondeu. O computador da impressora está ligado e na rede?`);
  const arq = path.join(os.tmpdir(), `jc-impressao-${process.pid}-${Date.now()}.prn`);
  fs.writeFileSync(arq, buf);
  try {
    let r: { codigo: number; msg: string; demorou?: boolean } = { codigo: -1, msg: "" };
    try { r = await cru(await programaCru(), caminho(i), arq, nome); } catch (e) { r = { codigo: -1, msg: (e as Error).message }; }
    if (r.codigo === 0) return;
    // estourou o tempo no meio do envio: pode ter entrado na fila. Mandar de novo pelo outro caminho imprimiria duas vezes.
    if (r.demorou) throw new Erro(`${caminho(i)} demorou para responder. Veja se saiu na impressora antes de mandar de novo.`);
    // não foi pela fila: tenta o jeito antigo (cópia para o compartilhamento) antes de desistir
    try { await copiar(arq, caminho(i)); return; } catch { /* fica a resposta da fila, que é a mais útil */ }
    let motivo = "";
    try {
      const p = await procurar(i.pc);
      motivo = p.erro ? p.erro : !p.filas!.some((f) => f.nome.toLowerCase() === i.fila.toLowerCase()) ? `Não há impressora "${i.fila}" compartilhada em ${i.pc}. Clique em Procurar de novo.` : "";
    } catch { /* fica a mensagem do Windows */ }
    if (!motivo && r.codigo === 1272) motivo = `${i.pc} só libera a impressora como convidado sem senha, e o Windows do servidor bloqueia isso. Crie um usuário com senha em ${i.pc} e informe em Editar › Procurar.`;
    if (!motivo && r.codigo === 5) motivo = `${i.pc} recusou o usuário do servidor (${servico()}) na fila ${i.fila}. Em Editar › Procurar, informe um usuário e senha daquele computador; ou, nele, dê permissão de "Imprimir" para Todos na impressora (Propriedades › Segurança).`;
    throw new Erro(motivo || `O Windows não entregou em ${caminho(i)}: ${r.msg}`);
  } finally { fs.rmSync(arq, { force: true }); }
}
function registrar(i: Impressora | null, nome: string, oque: string, n: number, erro: string | null, u: Usuario | null) {
  db().prepare("INSERT INTO impressoes (em, impressora, nome, oque, n, ok, msg, usuario) VALUES (?,?,?,?,?,?,?,?)").run(agora(), i?.id ?? null, nome, oque, n, erro ? 0 : 1, erro, u?.nome ?? "SISTEMA");
  if (i) db().prepare("UPDATE impressoras SET ultimo_em = ?, ultimo_ok = ?, ultimo_msg = ? WHERE id = ?").run(agora(), erro ? 0 : 1, erro || oque, i.id);
}
// desenha e manda, contando o tempo de cada parte (vai para o log do serviço: é por ele que se acha a demora)
async function imprimir(i: Impressora, l: Layout, dados: Record<string, unknown>[], oque: string, u: Usuario | null, t0 = Date.now()) {
  const t1 = Date.now();
  try {
    const bs = await desenhar(l, dados, i.dpi || 203), t2 = Date.now();
    await enviar(i, bs, l, oque);
    const t3 = Date.now(), tempo = `dados ${t1 - t0} ms · desenho ${t2 - t1} ms · envio ${t3 - t2} ms`;
    console.log(`[IMPRESSAO] ${oque} · ${l.id} → ${i.nome} (${i.tipo}) · ${tempo}`);
    registrar(i, i.nome, oque, dados.length, null, u);
    return { ok: true as const, n: dados.length, impressora: i.nome, em: agora(), segundos: Math.round((t3 - t0) / 100) / 10 };
  } catch (e) {
    console.log(`[IMPRESSAO] ${oque} · ${l.id} → ${i.nome} (${i.tipo}) · FALHOU em ${Date.now() - t0} ms: ${(e as Error).message}`);
    registrar(i, i.nome, oque, dados.length, (e as Error).message, u);
    return { ok: false as const, n: dados.length, impressora: i.nome, erro: (e as Error).message };
  }
}

// ---------- dados do adesivo de volume ----------
const limpa = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();
async function dados(pedidos: number[]) {
  return comConexao(async (c) => {
    const l = await consultar(c, `select a.numdoc, a.qntvol, b.nomcli, b.endcli, b.numcli, b.comcli, b.baicli, b.cidcli, b.endent, b.nument, b.coment, b.baient, b.cident, b.nomfan fancli,
      a.codemp, e.nomfan, e.nomemp, e.cidemp, e.estemp from pedidos1 a left join clientes b on b.codcli = a.codcli left join empresas e on e.codemp = a.codemp where a.numdoc in (${pedidos.map(Number).filter(Boolean).join(",") || "0"})`);
    return new Map(l.map((x) => {
      const ent = !!txt(x.ENDENT), p = ent ? ["ENDENT", "NUMENT", "COMENT", "BAIENT"] : ["ENDCLI", "NUMCLI", "COMCLI", "BAICLI"];
      // o pedaço vazio some: "RUA X, 55 - CENTRO", sem o ", -"
      const endereco = [[txt(x[p[0]]), txt(x[p[1]]), txt(x[p[2]])].filter(Boolean).join(", "), txt(x[p[3]])].filter(Boolean).join(" - ");
      return [num(x.NUMDOC), {
        pedido: num(x.NUMDOC), volumes: num(x.QNTVOL), codemp: num(x.CODEMP),
        empresa: limpa(txt(x.NOMFAN) || txt(x.NOMEMP)), razao: limpa(txt(x.NOMEMP)), cidade_empresa: limpa(txt(x.CIDEMP)), uf_empresa: limpa(txt(x.ESTEMP)),
        cliente: limpa(txt(x.FANCLI) || txt(x.NOMCLI)), cliente_nome: limpa(txt(x.NOMCLI)), endereco: limpa(endereco), cidade: limpa((ent && txt(x.CIDENT)) || txt(x.CIDCLI)),
      }] as [number, Row];
    }));
  });
}

// ---------- o que as telas chamam ----------
export async function teste(b: Row, u: Usuario) {
  const salva = Number(b.id) ? lerImp(Number(b.id)) : null, i = b.nome ? validar(b) : salva;
  if (!i) throw new Erro("Impressora não encontrada.", 404);
  const reg = salva && b.nome ? { ...salva, ...i } : salva;
  try {
    if (i.tipo === "A4") { // folha: só confere se ela responde, sem gastar papel
      if (i.onde === "REDE") { if (!(await alcanca(i.ip, i.porta, 4000))) throw new Erro(`${i.ip} não respondeu na porta ${i.porta}. A impressora está ligada? O IP mudou?`); }
      else { const r = await procurar(i.pc); if (r.erro) return { ok: false, erro: r.erro, precisaSenha: !!r.precisaSenha }; }
      if (reg) registrar(reg, i.nome, "Teste de conexão", 0, null, u);
      return { ok: true, msg: i.onde === "REDE" ? `Respondeu na porta ${i.porta}.` : `${i.pc} respondeu.` };
    }
    const l = layoutTeste(i.largura, i.altura), a = Date.now();
    await enviar(i, await desenhar(l, [{ nome: i.nome, quando: agora().slice(0, 16).split(" ").map((x, k) => (k ? x : `${x.slice(8, 10)}/${x.slice(5, 7)}`)).join(" "), dpi: i.tipo === "DRIVER" ? "pelo driver" : `${i.tipo} ${i.dpi} dpi` }], i.dpi || 203), l, `Teste - ${i.nome}`);
    if (reg) registrar(reg, i.nome, "Etiqueta de teste", 1, null, u);
    return { ok: true, msg: `Teste enviado às ${agora().slice(11, 16)}, em ${((Date.now() - a) / 1000).toFixed(1)} s. Saiu uma etiqueta com a moldura inteira nas quatro bordas?` };
  } catch (e) {
    if (reg) registrar(reg, i.nome, "Teste", 0, (e as Error).message, u);
    return { ok: false, erro: (e as Error).message, precisaSenha: /recusou o usuário|convidado sem senha/.test((e as Error).message) };
  }
}

// adesivos de um ou mais pedidos (todos os volumes, ou só os escolhidos quando é um pedido só). Falha volta como resposta, não como erro.
// total: quantos volumes sai no adesivo (trocado no coletor); sem ele, o da conferência no Lieto. O Lieto não muda.
export async function imprimirAdesivos(lista: { pedido: number; volumes?: number[]; total?: number }[], u: Usuario | null) {
  const t0 = Date.now(), { i, l } = daFuncao("volume"), ds = await dados(lista.map((x) => x.pedido));
  const etq: Row[] = [], por: { pedido: number; n: number; total: number }[] = [];
  for (const x of lista) {
    const a = ds.get(Number(x.pedido));
    if (!a) throw new Erro(`Pedido ${x.pedido} não encontrado.`, 404);
    const total = Math.min(999, Math.max(1, Math.trunc(Number(x.total)) || a.volumes)), vs = (x.volumes?.length ? x.volumes.map(Number) : Array.from({ length: total }, (_, k) => k + 1)).filter((v) => v >= 1 && v <= total);
    for (const v of vs) etq.push({ ...a, caixa: v, total });
    por.push({ pedido: a.pedido, n: vs.length, total });
  }
  if (!etq.length) throw new Erro("Nenhum volume para imprimir.");
  const oque = lista.length === 1 ? `Adesivos do pedido ${lista[0].pedido} (${etq.length})` : `Adesivos de ${lista.length} pedidos (${etq.length})`;
  return { ...(await imprimir(i, l, etq, oque, u, t0)), pedidos: por };
}
// Coletor › Etiquetas › Volume: de quem é o pedido e quantos volumes, antes de imprimir
export async function previaAdesivo(pedido: number) {
  const a = (await dados([pedido])).get(pedido);
  if (!a) throw new Erro(`Pedido ${pedido} não encontrado.`, 404);
  return { pedido: a.pedido, cliente: a.cliente, cidade: a.cidade, volumes: a.volumes, impressora: nomeDaFuncao("volume") };
}
export const adesivoColetor = () => ({ impressora: nomeDaFuncao("volume"), auto: funcoes().volume.auto });

// fim da conferência: com a impressora do adesivo escolhida e "imprimir sozinho" ligado, os adesivos saem já
export async function aoConferir<T extends Row>(r: T, u: Usuario): Promise<T & { impressao?: Row }> {
  if (r.status !== "CONFERIDA") return r;
  const cfg = funcoes().volume, peds: number[] = r.pedidos || (r.pedido ? [r.pedido] : []);
  if (!cfg.impressora || !peds.length) return r;
  if (!cfg.auto) return { ...r, impressao: { manual: true, impressora: nomeDaFuncao("volume") } };
  try { return { ...r, impressao: await imprimirAdesivos(peds.map((p) => ({ pedido: p })), u) }; }
  catch (e) { return { ...r, impressao: { ok: false, erro: (e as Error).message } }; }
}

// Etiquetas de palete (produção e recebimento) na impressora de etiqueta. O coletor já fez a conta dos paletes e manda uma por palete.
// a4: a impressora da função é de folha (as meias folhas vão em PDF), não de etiqueta
export function configEtiquetas() {
  const fs_ = funcoes(), a4 = (k: string) => !!fs_[k]?.impressora && (db().prepare("SELECT tipo FROM impressoras WHERE id = ?").get(fs_[k].impressora) as Row | undefined)?.tipo === "A4";
  return { producao: nomeDaFuncao("producao"), recebimento: nomeDaFuncao("recebimento"), a4: { producao: a4("producao"), recebimento: a4("recebimento") } };
}

// Meias folhas A4 dos paletes na impressora de folha. O coletor manda a página montada (folhas-paletes.tsx); o Edge a desenha e ela vai
// crua para a impressora em PCL (imagem 300 dpi, ver pclA4). Sem driver no meio.
export async function imprimirFolhasA4(b: Row, u: Usuario) {
  const k = b.funcao === "recebimento" ? "recebimento" : b.funcao === "producao" ? "producao" : "";
  if (!k) throw new Erro("Função de impressão inválida.");
  const id = funcoes()[k].impressora;
  if (!id) throw new Erro(`Nenhuma impressora escolhida para "${FUNCOES[k].nome}". Escolha em Sistema › Impressoras.`);
  const i = lerImp(id);
  if (i.tipo !== "A4") throw new Erro(`${i.nome} é impressora de etiqueta, não de folha.`);
  const html = String(b.html || ""), n = Math.max(1, Math.trunc(Number(b.folhas)) || 1);
  if (!html || html.length > 8_000_000) throw new Erro("Página das folhas inválida.");
  const oque = `${FUNCOES[k].nome}: ${String(b.titulo || "").slice(0, 120)} (${n} ${n === 1 ? "folha" : "folhas"})`, t0 = Date.now();
  try {
    // a página vem do coletor: sem script (o Edge do servidor só desenha) e sem rede (--host-resolver-rules em pclA4)
    const paginas = Math.ceil(n / 2), pcl = await pclA4(html.replace(/<script[\s\S]*?<\/script\s*>/gi, "").replace(/<(?:script|iframe|object|embed)\b[^>]*>/gi, ""), paginas), t1 = Date.now();
    const pjl = (x: string) => Buffer.from(x, "latin1"), uel = "\x1b%-12345X";
    await entregar(i, Buffer.concat([pjl(`${uel}@PJL\r\n@PJL JOB NAME="Lieto"\r\n@PJL ENTER LANGUAGE=PCL\r\n`), pcl, pjl(`${uel}@PJL\r\n@PJL EOJ\r\n${uel}`)]), oque);
    console.log(`[IMPRESSAO] ${oque} → ${i.nome} (A4) · ${paginas} pág. desenhadas em ${t1 - t0} ms (${Math.round(pcl.length / 1024)} KB) · envio ${Date.now() - t1} ms`);
    registrar(i, i.nome, oque, n, null, u);
    return { ok: true as const, n, impressora: i.nome, segundos: Math.round((Date.now() - t0) / 100) / 10 };
  } catch (e) {
    console.log(`[IMPRESSAO] ${oque} → ${i.nome} (A4) · FALHOU em ${Date.now() - t0} ms: ${(e as Error).message}`);
    registrar(i, i.nome, oque, n, (e as Error).message, u);
    return { ok: false as const, n, impressora: i.nome, erro: (e as Error).message };
  }
}
export async function imprimirPaletes(b: Row, u: Usuario) {
  const k = b.funcao === "recebimento" ? "recebimento" : b.funcao === "producao" ? "producao" : "";
  if (!k) throw new Erro("Função de impressão inválida.");
  const folhas = (Array.isArray(b.folhas) ? b.folhas : []).slice(0, 200) as Row[];
  if (!folhas.length) throw new Erro("Nenhuma etiqueta para imprimir.");
  const { i, l } = daFuncao(k), s = (x: unknown) => String(x ?? "").slice(0, 200);
  const etq = folhas.map((f) => ({ produto: s(f.produto), codigo: s(f.codigo), unidade: s(f.unidade), validade: s(f.validade), quantidade: s(f.quantidade), palete: s(f.palete), rodape1: s(f.rodape1), rodape2: s(f.rodape2), ean: s(f.ean) }));
  return imprimir(i, l, etq, `${FUNCOES[k].nome}: ${s(b.titulo) || etq[0].produto} (${etq.length})`, u);
}
