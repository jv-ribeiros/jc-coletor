// Peças do desenho de uma etiqueta, em mm. O servidor transforma em ZPL (Zebra) ou o driver do Windows desenha (Elgin, Argox...).
// Todo layout da pasta layouts/ monta a etiqueta só com estas peças.

export type Peca =
  | { k: "t"; x: number; y: number; h: number; w: number; s: string; l: number; al: "L" | "C"; inv: boolean } // texto: h = altura da letra, w = largura do bloco, l = linhas
  | { k: "v"; x: number; y: number; w: number; h: number; t: number; s: string } // texto deitado (lê de baixo para cima), centrado na caixa x,y,w,h; t = altura da letra
  | { k: "r"; x: number; y: number; w: number; h: number; b: number; r: number }; // caixa: b = espessura (b do tamanho da caixa = cheia); r = canto (0 a 8, como no ZPL)
export type Desenho = Peca[];

// Dados do pedido para o adesivo de volume (empresa do pedido, cliente e destino)
export type Adesivo = {
  pedido: number; volumes: number; codemp: number;
  empresa: string; razao: string; cidadeEmp: string; // empresa: nome fantasia (ou razão); cidadeEmp: "CIDADE - UF"
  cliente: string; fantasia: string; endereco: string; cidade: string; // fantasia: nome fantasia do cliente (ou o nome)
};

export const zs = (s: string) => s.replace(/[\^~\\]/g, " ").replace(/\s+/g, " ").trim();
export const LARG = 0.58; // largura média de uma letra da fonte 0 da Zebra, em alturas (a do driver é mais estreita: sobra folga)

export const texto = (x: number, y: number, h: number, larg: number, s: string, linhas = 1, al: "L" | "C" = "L", inverso = false): Peca =>
  ({ k: "t", x, y, h, w: larg, s, l: linhas, al, inv: inverso });
export const deitado = (x: number, y: number, w: number, h: number, t: number, s: string): Peca => ({ k: "v", x, y, w, h, t, s });
export const caixa = (x: number, y: number, w: number, h: number, b: number, r = 1): Peca => ({ k: "r", x, y, w, h, b, r });

// a maior letra que cabe numa linha (ou em "linhas" linhas, contando letras); se nem a menor couber, corta
export function caber(s: string, larg: number, alturas: number[], linhas: number) {
  const h = alturas.find((a) => s.length * LARG * a <= larg * linhas) ?? alturas[alturas.length - 1];
  return { h, s: s.slice(0, Math.floor((larg * linhas) / (LARG * h))) };
}

// Quebra em linhas por palavra, para a letra h na largura larg. null = alguma palavra não cabe inteira numa linha.
export function quebrar(s: string, larg: number, h: number): string[] | null {
  const max = Math.floor(larg / (LARG * h)), ls: string[] = [];
  for (const p of s.split(" ").filter(Boolean)) {
    if (p.length > max) return null;
    const u = ls.length ? ls[ls.length - 1] : null;
    if (u !== null && u.length + 1 + p.length <= max) ls[ls.length - 1] = `${u} ${p}`; else ls.push(p);
  }
  return ls.length ? ls : [""];
}
// A maior letra (de maxH para baixo) com que o texto cabe em até maxLinhas linhas, na largura e na altura dadas
export function maiorLetra(s: string, larg: number, alto: number, maxH: number, maxLinhas: number) {
  for (let h = maxH; h >= 2.5; h -= 0.25) {
    const ls = quebrar(s, larg, h);
    if (ls && ls.length <= maxLinhas && ls.length * h <= alto) return h;
  }
  return 2.5;
}
