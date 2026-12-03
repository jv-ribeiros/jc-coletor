// Quantidade como conta, igual à calculadora da contagem de inventário: soma de termos, cada termo pode ser multiplicação
// (5×40 + 3×12 + 7). A expressão usa * e + por dentro; na tela aparece com × e vírgula (bonito).
export const termos = (expr: string) => expr.replace(/,/g, ".").split("+").filter((t) => t !== "");
export function valorTermo(t: string) {
  const f = t.split("*");
  if (f.some((x) => x === "" || isNaN(Number(x)))) return NaN;
  return f.reduce((m, x) => m * Number(x), 1);
}
export function total(expr: string) {
  if (!expr) return NaN;
  const ts = termos(expr);
  if (!ts.length || /[+*]$/.test(expr)) return NaN;
  return Math.round(ts.reduce((a, t) => a + valorTermo(t), 0) * 1e4) / 1e4;
}
export const bonito = (t: string) => t.replace(/\*/g, " × ").replace(/\./g, ",");
// uma tecla do teclado da conta (7 8 9 × / 4 5 6 + / 1 2 3 ⌫ / , 0 C)
export function tecla(v: string, k: string) {
  if (k === "⌫") return v.slice(0, -1);
  if (k === "C") return "";
  if (k === "×" || k === "+") { const o = k === "×" ? "*" : "+"; return !v || /[+*]$/.test(v) ? v : v + o; }
  if (k === ",") return /(^|[+*])[^+*]*[.,][^+*]*$/.test(v) ? v : v + k;
  return (v + k).slice(0, 60);
}
