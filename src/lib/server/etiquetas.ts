// Etiquetas em HTML. Os layouts são arquivos .html numa pasta por empresa (o ID dela no Lieto), na pasta do sistema:
//   layouts\142\volume-completo.html · layouts\180\volume-10x10.html · ...
// Trocar um layout = trocar o arquivo; não precisa de versão nova. Os que vêm com o sistema ficam em layouts-padrao\ e só são copiados
// para layouts\ quando ainda não existem lá (a atualização nunca apaga um layout mexido).
//
// Cada layout diz o que é numa tag no <head>:
//   <meta name="etiqueta" data-funcao="volume" data-nome="Adesivo 10 × 10" data-largura="100" data-altura="100">
//   funcao: volume (adesivo de volume) ou palete (etiqueta de palete da produção e do recebimento). Medidas em mm.
// Os campos entram como {{campo}} (o texto vai escapado). Ver CAMPOS abaixo.
//
// Para imprimir, o Edge do servidor (sem janela) abre o HTML e tira uma foto na resolução da impressora; a foto vira pontos pretos
// e brancos e vai pronta, na linguagem da impressora: ZPL (Zebra) ou EPL/PPLB (Elgin, Argox). Sem driver no meio.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { Erro } from "./comum";
import { lerPng } from "./png";

export type Funcao = "volume" | "palete";
export type Layout = { id: string; pasta: string; arquivo: string; funcao: Funcao; nome: string; largura: number; altura: number };
export type Bitmap = { w: number; h: number; bpr: number; bits: Buffer }; // bits: linha a linha, 1 = ponto preto, bpr bytes por linha

// Campos de cada função (o layout usa os que quiser)
export const CAMPOS: Record<Funcao, string[]> = {
  volume: ["empresa", "razao", "cidade_empresa", "uf_empresa", "cliente", "cliente_nome", "endereco", "cidade", "pedido", "caixa", "total"],
  palete: ["produto", "codigo", "unidade", "validade", "quantidade", "palete", "rodape1", "rodape2", "ean"],
};

const PASTA = () => path.join(process.cwd(), "layouts"), PADRAO = () => path.join(process.cwd(), "layouts-padrao");
const g = globalThis as unknown as { __etqCopiou?: boolean; __etqFila?: Promise<unknown> };

// copia os layouts que vêm com o sistema e ainda não existem na pasta (nunca sobrescreve)
function garantir() {
  if (g.__etqCopiou) return;
  g.__etqCopiou = true;
  const copiar = (de: string, para: string) => {
    if (!fs.existsSync(de)) return;
    fs.mkdirSync(para, { recursive: true });
    for (const x of fs.readdirSync(de, { withFileTypes: true })) {
      const a = path.join(de, x.name), b = path.join(para, x.name);
      if (x.isDirectory()) copiar(a, b); else if (!fs.existsSync(b)) fs.copyFileSync(a, b);
    }
  };
  try { copiar(PADRAO(), PASTA()); } catch (e) { console.error("[ETIQUETAS] não copiou os layouts padrão:", (e as Error).message); }
}

const atributo = (tag: string, nome: string) => new RegExp(`${nome}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1] ?? "";
export function layouts(): Layout[] {
  garantir();
  const out: Layout[] = [];
  let pastas: fs.Dirent[] = [];
  try { pastas = fs.readdirSync(PASTA(), { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d+$/.test(d.name)); } catch { return out; }
  for (const p of pastas) for (const f of fs.readdirSync(path.join(PASTA(), p.name)).filter((x) => /\.html?$/i.test(x)).sort()) {
    const html = fs.readFileSync(path.join(PASTA(), p.name, f), "utf8"), tag = /<meta\s+name\s*=\s*"etiqueta"[^>]*>/i.exec(html)?.[0];
    if (!tag) continue;
    const funcao = atributo(tag, "data-funcao") as Funcao, largura = Number(atributo(tag, "data-largura")), altura = Number(atributo(tag, "data-altura"));
    if (!CAMPOS[funcao] || !(largura > 0) || !(altura > 0)) continue;
    out.push({ id: `${p.name}/${f.replace(/\.html?$/i, "")}`, pasta: p.name, arquivo: path.join(PASTA(), p.name, f), funcao, nome: atributo(tag, "data-nome") || f, largura, altura });
  }
  return out.sort((a, b) => Number(a.pasta) - Number(b.pasta) || a.nome.localeCompare(b.nome));
}
export const layoutPorId = (id?: string | null) => layouts().find((l) => l.id === id) || null;

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
// preenche os {{campos}} e põe a base na pasta do layout (fontes e imagens com caminho relativo, ex.: ../fontes/...)
export function preencher(l: Layout, dados: Record<string, unknown>) {
  const html = fs.readFileSync(l.arquivo, "utf8").replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, k) => esc(dados[k.toLowerCase()]));
  const base = `<base href="${new URL(`file:///${path.dirname(l.arquivo).replace(/\\/g, "/")}/`).href}">`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => `${h}${base}`) : base + html;
}

// ---------- Edge sem janela ----------
function navegador() {
  const c = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).flatMap((p) => [
    path.join(p!, "Microsoft", "Edge", "Application", "msedge.exe"), path.join(p!, "Google", "Chrome", "Application", "chrome.exe")]);
  const x = c.find((p) => fs.existsSync(p));
  if (!x) throw new Erro("O servidor não tem o Microsoft Edge (nem o Chrome) para desenhar a etiqueta. Instale o Edge no servidor.");
  return x;
}
function capturar(exe: string, arqHtml: string, png: string, w: number, h: number, escala: number) {
  return new Promise<void>((ok, falha) => {
    const perfil = path.join(os.tmpdir(), "jc-etiquetas-edge");
    const p = spawn(exe, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
      "--allow-file-access-from-files", `--user-data-dir=${perfil}`, `--force-device-scale-factor=${escala}`, `--window-size=${w},${h}`,
      "--virtual-time-budget=4000", "--run-all-compositor-stages-before-draw", `--screenshot=${png}`, new URL(`file:///${arqHtml.replace(/\\/g, "/")}`).href], { windowsHide: true, stdio: "ignore" });
    const t = setTimeout(() => { p.kill(); falha(new Erro("O Edge do servidor não desenhou a etiqueta em 40 s.")); }, 40000);
    p.on("error", (e) => { clearTimeout(t); falha(new Erro(`Não consegui abrir o Edge do servidor: ${e.message}`)); });
    p.on("exit", () => { clearTimeout(t); fs.existsSync(png) ? ok() : falha(new Erro("O Edge do servidor não gerou a imagem da etiqueta.")); });
  });
}

// Desenha as etiquetas (uma por item de "dados") e devolve os pontos de cada uma, na resolução da impressora.
// Várias de uma vez, empilhadas numa página só (cada uma num iframe do tamanho da etiqueta): uma abertura do Edge por até 10 etiquetas.
export async function desenhar(l: Layout, dados: Record<string, unknown>[], dpi: number): Promise<Bitmap[]> {
  const fila = (g.__etqFila ?? Promise.resolve()).then(() => desenharAgora(l, dados, dpi));
  g.__etqFila = fila.catch(() => {});
  return fila;
}
async function desenharAgora(l: Layout, dados: Record<string, unknown>[], dpi: number): Promise<Bitmap[]> {
  // pontos por mm: 203 dpi = 8 exatos (Zebra, Elgin), 300 = 12, 600 = 24
  const pmm = ({ 203: 8, 300: 12, 600: 24 } as Record<number, number>)[dpi] || dpi / 25.4, escala = (pmm * 25.4) / 96;
  const exe = navegador(), wc = Math.round((l.largura / 25.4) * 96), hc = Math.round((l.altura / 25.4) * 96);
  const W = Math.ceil(Math.round(l.largura * pmm) / 8) * 8, H = Math.round(l.altura * pmm), bpr = W / 8;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jc-etq-")), out: Bitmap[] = [];
  try {
    for (let k = 0; k < dados.length; k += 10) {
      const lote = dados.slice(k, k + 10), html = path.join(dir, `p${k}.html`), png = path.join(dir, `p${k}.png`);
      fs.writeFileSync(html, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff;overflow:hidden}iframe{display:block;border:0;width:${wc}px;height:${hc}px;background:#fff}</style></head><body>${
        lote.map((d) => `<iframe scrolling="no" srcdoc="${esc(preencher(l, d))}"></iframe>`).join("")}</body></html>`);
      await capturar(exe, html, png, wc, hc * lote.length, escala);
      const im = lerPng(fs.readFileSync(png)), sx = im.w / W, sy = im.h / (H * lote.length);
      for (let e = 0; e < lote.length; e++) {
        const bits = Buffer.alloc(bpr * H);
        for (let y = 0; y < H; y++) {
          const yi = Math.min(im.h - 1, Math.floor((e * H + y + 0.5) * sy)) * im.w;
          for (let x = 0; x < W; x++) if (im.lum[yi + Math.min(im.w - 1, Math.floor((x + 0.5) * sx))] < 128) bits[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
        }
        out.push({ w: W, h: H, bpr, bits });
      }
    }
    return out;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------- linguagens ----------
// ZPL (Zebra): ^GFA em hexadecimal, 1 = preto
export const zpl = (bs: Bitmap[]) => Buffer.from(bs.map((b) => `^XA^PW${b.w}^LL${b.h}^LH0,0^FO0,0^GFA,${b.bits.length},${b.bits.length},${b.bpr},${b.bits.toString("hex").toUpperCase()}^FS^XZ\n`).join(""), "latin1");
// EPL / PPLB (Elgin L42 Pro, Argox): GW binário. Testado na Elgin em 02/12/2026: bit 1 = ponto preto. Q = altura e espaço entre etiquetas.
export function epl(bs: Bitmap[], espaco = 24) {
  const partes: Buffer[] = [];
  for (const b of bs) partes.push(Buffer.from(`\nN\nq${b.w}\nQ${b.h},${espaco}\nGW0,0,${b.bpr},${b.h},`, "latin1"), b.bits, Buffer.from("\nP1\n", "latin1"));
  return Buffer.concat(partes);
}
// PNG simples (1 bit) para o caminho pelo driver do Windows
export function png1bit(b: Bitmap) {
  const zl = (tipo: string, d: Buffer) => { const t = Buffer.from(tipo, "latin1"), n = Buffer.alloc(4); n.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, d])) >>> 0); return Buffer.concat([n, t, d, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(b.w, 0); ih.writeUInt32BE(b.h, 4); ih[8] = 1; ih[9] = 0;
  const raw = Buffer.alloc((b.bpr + 1) * b.h);
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.bpr; x++) raw[y * (b.bpr + 1) + 1 + x] = ~b.bits[y * b.bpr + x] & 255; // PNG cinza 1 bit: 1 = branco
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), zl("IHDR", ih), zl("IDAT", zlib.deflateSync(raw)), zl("IEND", Buffer.alloc(0))]);
}
const TAB = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc(b: Buffer) { let c = 0xffffffff; for (const x of b) c = TAB[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// etiqueta de teste (moldura inteira), desenhada como qualquer layout
export function layoutTeste(largura: number, altura: number): Layout {
  const arq = path.join(os.tmpdir(), "jc-etiqueta-teste.html");
  fs.writeFileSync(arq, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${largura}mm;height:${altura}mm;font-family:Arial,sans-serif;background:#fff}
.m{position:absolute;inset:1mm;border:0.8mm solid #000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2mm;text-align:center}b{font-size:7mm}span{font-size:3.4mm}</style></head>
<body><div class="m"><b>TESTE · {{nome}}</b><span>{{quando}} · ${largura} × ${altura} mm · {{dpi}}</span><span>a moldura tem que sair inteira</span></div></body></html>`);
  return { id: "teste", pasta: "", arquivo: arq, funcao: "volume", nome: "Teste", largura, altura };
}
