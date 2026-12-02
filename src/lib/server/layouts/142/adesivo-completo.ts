// Empresa 142 — adesivo de volume COMPLETO, o da foto (Word, 10 × 6,22 cm). Desenho: design/pages/impressoras_v1.html.
// Cabeçalho da empresa numa caixa, cliente, endereço, documento, o volume em branco na caixa preta e a cidade grande.
import { LARG, caber, caixa, texto, zs, type Adesivo, type Desenho } from "../desenho";

export const layout = {
  id: "142-adesivo-completo",
  nome: "Adesivo completo",
  descricao: "Empresa, cliente, endereço, documento, volume (caixa preta) e cidade",
  empresas: [142],
  largura: 100, altura: 62,
  desenhar(a: Adesivo, vol: number, total: number, L: number, A: number): Desenho {
    const m = 2.5, w = L - 2 * m, z: Desenho = [];
    z.push(caixa(m, m, w, 15, 0.5));
    const e = caber(zs(a.empresa).toUpperCase(), w - 4, [4.6, 4, 3.4], 1);
    z.push(texto(m + 2, m + 2, e.h, w - 4, e.s));
    z.push(texto(m + 2, m + 7.6, 2.6, w - 4, caber(zs(a.razao).toUpperCase(), w - 4, [2.6], 1).s));
    z.push(texto(m + 2, m + 11, 2.6, w - 4, caber(zs(a.cidadeEmp).toUpperCase(), w - 4, [2.6], 1).s));
    let y = m + 16.2;
    z.push(texto(m, y, 2.3, w, "CLIENTE")); y += 2.8;
    const c1 = a.cliente.length * LARG * 3.9 <= w ? { h: 3.9, s: a.cliente, l: 1 } : { ...caber(a.cliente, w, [3.3, 3], 2), l: 2 };
    z.push(texto(m, y, c1.h, w, c1.s, c1.l)); y += c1.l * c1.h * 1.05 + 0.8;
    z.push(texto(m, y, 2.3, w, "ENDEREÇO")); y += 2.8;
    const e1 = a.endereco.length * LARG * 3.2 <= w ? { h: 3.2, s: a.endereco, l: 1 } : { ...caber(a.endereco, w, [2.7, 2.4], 2), l: 2 };
    z.push(texto(m, y, e1.h, w, e1.s, e1.l));
    const cid = caber(a.cidade, w, [5.8, 5, 4.4, 3.8], 1), yc = A - m - cid.h;
    z.push(texto(m, yc, cid.h, w, cid.s));
    const bh = 15, bw = 30, by = yc - 1 - bh, vs = `${vol}/${total}`, v = caber(vs, bw - 2, [12, 10, 8.5, 7, 6], 1);
    z.push(caixa(L - m - bw, by, bw, bh, bh));
    z.push(texto(L - m - bw, by + (bh - v.h) / 2 + v.h * 0.1, v.h, bw, vs, 1, "C", true));
    z.push(texto(m, by + bh - 8.6 - 2.8, 2.3, w - bw - 2, "DOCUMENTO"));
    z.push(texto(m, by + bh - 8.6, 8.6, w - bw - 2, String(a.pedido)));
    return z;
  },
};
