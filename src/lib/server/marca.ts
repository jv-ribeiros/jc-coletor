// Logo da empresa em cada instalação: o ícone do app (coletor e navegador), o topo da gestão e a tela de entrada.
// Vem do próprio Lieto do cliente (LOGO*.JPG/PNG/BMP na pasta do Lieto), nunca do pacote: o pacote é o mesmo para todos os
// clientes e a atualização sobrescreve a pasta public. "logo" no config.json aponta outro arquivo, se precisar.
//
// O logo do Lieto costuma ser largo e com muita margem branca. O servidor (sempre Windows) corta a margem e centraliza num
// quadrado branco usando o System.Drawing do próprio Windows: nenhuma biblioteca a instalar. Gera de novo quando o arquivo muda.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { getConfig } from "./db";
import * as erp from "./erp";

export const ARQUIVOS = ["icone-192.png", "icone-512.png", "icone-mask-512.png", "topo.png"] as const;
const dados = () => process.env.OPS_DATA || path.join(process.cwd(), "data");

export function acharLogo(): string | null {
  const c = getConfig() as { logo?: string; firebird?: { database?: string } };
  if (c.logo) return fs.existsSync(c.logo) ? c.logo : null;
  const pastas = new Set<string>(), banco = c.firebird?.database || "";
  if (/^[a-z]:[\\/]/i.test(banco)) { pastas.add(path.dirname(path.dirname(banco))); pastas.add(path.dirname(banco)); } // C:\Lieto\Dados\ERP.FDB → C:\Lieto
  pastas.add("C:\\Lieto");
  const ordem = (n: string) => [".jpg", ".jpeg", ".png", ".bmp"].indexOf(path.extname(n).toLowerCase());
  for (const p of pastas) {
    let l: string[] = [];
    try { l = fs.readdirSync(p).filter((n) => /^logo.*\.(jpe?g|png|bmp)$/i.test(n)); } catch { continue; }
    l.sort((a, b) => ordem(a) - ordem(b) || a.length - b.length || a.localeCompare(b)); // LOGO.JPG antes de Logo1.jpg; JPG antes de PNG
    if (l.length) return path.join(p, l[0]);
  }
  return null;
}

const CS = `using System; using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class MarcaOps {
  // o que não é branco nem transparente
  static Rectangle Recorte(Bitmap b) {
    int w = b.Width, h = b.Height; var d = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    int st = d.Stride; byte[] px = new byte[st * h]; Marshal.Copy(d.Scan0, px, 0, px.Length); b.UnlockBits(d);
    int x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
      int i = y * st + x * 4;
      if (px[i + 3] > 24 && (px[i] < 232 || px[i + 1] < 232 || px[i + 2] < 232)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    return x1 < 0 ? new Rectangle(0, 0, w, h) : Rectangle.FromLTRB(x0, y0, x1 + 1, y1 + 1);
  }
  static void Desenhar(Graphics g, Bitmap b, Rectangle r, Rectangle dst) {
    g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.SmoothingMode = SmoothingMode.HighQuality; g.CompositingQuality = CompositingQuality.HighQuality;
    using (var ia = new ImageAttributes()) { ia.SetWrapMode(WrapMode.TileFlipXY); g.DrawImage(b, dst, r.X, r.Y, r.Width, r.Height, GraphicsUnit.Pixel, ia); }
  }
  static void Quadrado(Bitmap b, Rectangle r, int n, double frac, string saida) {
    using (var o = new Bitmap(n, n)) using (var g = Graphics.FromImage(o)) {
      g.Clear(Color.White); double s = Math.Min(n * frac / r.Width, n * frac / r.Height);
      int w = Math.Max(1, (int)Math.Round(r.Width * s)), h = Math.Max(1, (int)Math.Round(r.Height * s));
      Desenhar(g, b, r, new Rectangle((n - w) / 2, (n - h) / 2, w, h)); o.Save(saida, ImageFormat.Png);
    }
  }
  static void Faixa(Bitmap b, Rectangle r, int alt, string saida) {
    int w = Math.Max(1, (int)Math.Round(r.Width * alt / (double)r.Height));
    if (w > alt * 6) { alt = Math.Max(1, (int)Math.Round(alt * 6.0 * alt / w)); w = (int)Math.Round(r.Width * alt / (double)r.Height); }
    using (var o = new Bitmap(w, alt)) using (var g = Graphics.FromImage(o)) { g.Clear(Color.Transparent); Desenhar(g, b, r, new Rectangle(0, 0, w, alt)); o.Save(saida, ImageFormat.Png); }
  }
  public static void Gerar(string src, string dir) {
    using (var orig = Image.FromFile(src)) using (var b = new Bitmap(orig)) {
      var r = Recorte(b);
      Quadrado(b, r, 192, 0.88, dir + "\\\\icone-192.png");
      Quadrado(b, r, 512, 0.88, dir + "\\\\icone-512.png");
      Quadrado(b, r, 512, 0.64, dir + "\\\\icone-mask-512.png"); // o Android recorta em círculo: o logo fica dentro da zona segura
      Faixa(b, r, 96, dir + "\\\\topo.png");
    }
  }
}`;

const g = globalThis as unknown as { __marca?: { chave: string; p: Promise<string | null> } };
// Pasta com os PNGs prontos do logo atual, ou null (sem logo, ou o Windows não conseguiu ler o arquivo)
export function pastaMarca(): Promise<string | null> {
  const src = acharLogo();
  if (!src) return Promise.resolve(null);
  let st: fs.Stats; try { st = fs.statSync(src); } catch { return Promise.resolve(null); }
  const chave = createHash("sha1").update(`${src}|${st.size}|${st.mtimeMs}`).digest("hex").slice(0, 16);
  if (g.__marca?.chave === chave) return g.__marca.p;
  const dir = path.join(dados(), "marca", chave);
  const p = (async () => {
    if (ARQUIVOS.every((a) => fs.existsSync(path.join(dir, a)))) return dir;
    fs.mkdirSync(dir, { recursive: true });
    const cs = path.join(dir, "marca.cs"); fs.writeFileSync(cs, CS);
    await new Promise<void>((ok, erro) => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
      "Add-Type -Path $env:MARCA_CS -ReferencedAssemblies System.Drawing; [MarcaOps]::Gerar($env:MARCA_SRC, $env:MARCA_DIR)"],
      { env: { ...process.env, MARCA_CS: cs, MARCA_SRC: src, MARCA_DIR: dir }, timeout: 60_000, windowsHide: true },
      (e, _o, se) => (e ? erro(new Error(String(se || e.message).trim().slice(0, 300))) : ok())));
    if (!ARQUIVOS.every((a) => fs.existsSync(path.join(dir, a)))) throw new Error("Os ícones não foram gerados.");
    return dir;
  })().catch((e) => { console.error("[MARCA] não gerou os ícones do logo", src, (e as Error).message); return null; });
  g.__marca = { chave, p };
  return p;
}

// Nome no app instalado: "Coletor OSSOCAO" (vários clientes no mesmo celular confundiam). config.empresa ou a 1ª empresa do Lieto.
let nomeCache: string | null = null;
export async function nomeEmpresa() {
  const c = String(getConfig().empresa || "").trim();
  if (c) return c;
  if (nomeCache !== null) return nomeCache;
  try { nomeCache = (await erp.empresas())[0]?.nomemp?.split(/\s+/).slice(0, 2).join(" ") || ""; } catch { return ""; }
  return nomeCache;
}
