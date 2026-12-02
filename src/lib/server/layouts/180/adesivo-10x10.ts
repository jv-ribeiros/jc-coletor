// Empresas 180 e 181 — adesivo de volume 10 × 10 (a 181 usa este mesmo arquivo: 181/adesivo-10x10.ts), para a Elgin de ribbon. Desenho aprovado: design/pages/impressoras_v4.html.
// O layout das etiquetas de palete: moldura e linhas finas, cantos retos, rótulos deitados na lateral, letra do tamanho da célula.
// Linhas: EMPRESA 16 mm · CLIENTE 27 · DESTINO 22 · CAIXA | PEDIDO o resto. Sem área preta (ribbon).
// Nome fantasia e cidade do cliente com a MESMA letra: a maior que cabe nos dois (até 2 linhas cada).
import { caber, caixa, deitado, maiorLetra, quebrar, texto, zs, type Adesivo, type Desenho } from "../desenho";

export const layout = {
  id: "180-adesivo-10x10",
  nome: "Adesivo 10 × 10",
  descricao: "Empresa em cima, CLIENTE e DESTINO grandes, CAIXA X/Y e pedido; sem área preta (ribbon)",
  empresas: [180, 181],
  largura: 100, altura: 100,
  desenhar(a: Adesivo, vol: number, total: number): Desenho {
    const M = 1.5, B = 0.5, F = 0.35, x0 = M + B, y0 = M + B, xf = 100 - M - B, yf = 100 - M - B, W = xf - x0;
    const LB = 4.6, xs = x0 + LB, pad = 1.6, tx = xs + F + pad, tw = xf - pad - tx;
    const y1 = y0 + 16, y2 = y1 + 27, y3 = y2 + 22, pw = W * 0.3, xp = xf - pw;
    const z: Desenho = [caixa(M, M, 100 - 2 * M, 100 - 2 * M, B, 0)];
    // linhas finas: entre as linhas, a coluna dos rótulos e a célula do pedido
    for (const y of [y1, y2, y3]) z.push(caixa(x0, y, W, F, F, 0));
    z.push(caixa(xs, y1, F, yf - y1, F, 0), caixa(xp, y3, F, yf - y3, F, 0));
    // empresa do pedido: nome fantasia grande, razão social · cidade miúdas
    const e = caber(zs(a.empresa).toUpperCase(), W - 2 * pad, [8, 7, 6, 5, 4.5], 1);
    z.push(texto(x0 + pad, y0 + 2.4, e.h, W - 2 * pad, e.s));
    const r = [zs(a.razao), zs(a.cidadeEmp).split(" - ")[0]].filter(Boolean).join(" · ").toUpperCase();
    z.push(texto(x0 + pad, y0 + 11.4, 2.4, W - 2 * pad, caber(r, W - 2 * pad, [2.4], 1).s));
    // rótulos deitados na lateral
    z.push(deitado(x0, y1, LB, y2 - y1, 2.2, "CLIENTE"), deitado(x0, y2, LB, y3 - y2, 2.2, "DESTINO"), deitado(x0, y3, LB, yf - y3, 2.2, "CAIXA"));
    // cliente e destino: a mesma letra, centrados na altura da linha
    const f = zs(a.fantasia || a.cliente || "-").toUpperCase(), c = zs(a.cidade || "-").toUpperCase();
    const h = Math.min(maiorLetra(f, tw, y2 - y1 - 3, 14, 2), maiorLetra(c, tw, y3 - y2 - 3, 14, 2));
    for (const [s, ya, yb] of [[f, y1, y2], [c, y2, y3]] as const) {
      const n = Math.min(2, (quebrar(s, tw, h) || [s]).length);
      z.push(texto(tx, ya + (yb - ya - n * h) / 2, h, tw, s, n));
    }
    // CAIXA 1/3 enorme, só contorno; o pedido na célula estreita ao lado
    const vs = `${vol}/${total}`, cw = xp - xs - F, ch = yf - y3, v = caber(vs, cw - 4, [24, 22, 20, 18, 16, 14, 12, 10], 1);
    z.push(texto(xs + F, y3 + (ch - v.h) / 2 + v.h * 0.06, v.h, cw, vs, 1, "C"));
    const ped = String(a.pedido), p = caber(ped, pw - 3, [6.4, 5.6, 5, 4.4], 1);
    z.push(texto(xp + F, y3 + ch / 2 - p.h / 2 - 1.2, 2.2, pw - F, "PEDIDO", 1, "C"), texto(xp + F, y3 + ch / 2 + 1.6, p.h, pw - F, p.s, 1, "C"));
    return z;
  },
};
