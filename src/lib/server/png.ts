// Lê um PNG (o que o Edge salva na captura) e devolve a luminância de cada pixel (0 = preto, 255 = branco). Sem biblioteca:
// só os formatos que o navegador gera (8 bits por canal; cinza, RGB, cinza+alfa ou RGBA; sem entrelaçar).
import zlib from "node:zlib";

export function lerPng(b: Buffer): { w: number; h: number; lum: Uint8Array } {
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error("A imagem da etiqueta não é PNG.");
  let p = 8, w = 0, h = 0, prof = 0, cor = 0, entrelacado = 0;
  const idat: Buffer[] = [];
  while (p < b.length) {
    const n = b.readUInt32BE(p), tipo = b.toString("latin1", p + 4, p + 8), d = b.subarray(p + 8, p + 8 + n);
    if (tipo === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); prof = d[8]; cor = d[9]; entrelacado = d[12]; }
    else if (tipo === "IDAT") idat.push(d);
    else if (tipo === "IEND") break;
    p += 12 + n;
  }
  const canais = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[cor];
  if (prof !== 8 || !canais || entrelacado) throw new Error(`PNG em formato não suportado (profundidade ${prof}, cor ${cor}).`);
  const raw = zlib.inflateSync(Buffer.concat(idat)), linha = w * canais, px = new Uint8Array(linha * h), lum = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (linha + 1)], o = y * (linha + 1) + 1, a = y * linha, ant = a - linha;
    for (let x = 0; x < linha; x++) {
      const v = raw[o + x], esq = x >= canais ? px[a + x - canais] : 0, cima = y ? px[ant + x] : 0, ce = y && x >= canais ? px[ant + x - canais] : 0;
      let r = v;
      if (f === 1) r = v + esq;
      else if (f === 2) r = v + cima;
      else if (f === 3) r = v + ((esq + cima) >> 1);
      else if (f === 4) { const q = esq + cima - ce, pa = Math.abs(q - esq), pb = Math.abs(q - cima), pc = Math.abs(q - ce); r = v + (pa <= pb && pa <= pc ? esq : pb <= pc ? cima : ce); }
      px[a + x] = r & 255;
    }
    for (let x = 0; x < w; x++) {
      const i = a + x * canais;
      let l = canais < 3 ? px[i] : (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
      const alfa = canais === 2 ? px[i + 1] : canais === 4 ? px[i + 3] : 255;
      l = 255 - ((255 - l) * alfa) / 255; // transparente = papel (branco)
      lum[y * w + x] = l;
    }
  }
  return { w, h, lum };
}
