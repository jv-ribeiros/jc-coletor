// API externa de pedidos (parceiros). Autenticação só por API key no cabeçalho X-API-Key; não usa a sessão do Lieto.
// Documentação: docs/API-PEDIDOS.md
import * as IN from "@/lib/server/integracao";
import { Erro } from "@/lib/server/comum";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(req: Request, ctx: { params: Promise<{ rota: string[] }> }) {
  const r = (await ctx.params).rota.map(decodeURIComponent), url = new URL(req.url);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
  try {
    const k = IN.autenticar(req.headers.get("x-api-key"), ip);
    const rota = `${req.method} ${r[0]}${r.length > 1 ? "/:n" : ""}`;
    if (rota === "POST pedidos" && r.length === 1) {
      if (!(req.headers.get("content-type") || "").includes("application/json")) throw new Erro("Envie Content-Type: application/json.", 415);
      const body = await req.json().catch(() => { throw new Erro("JSON inválido.", 400); });
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Erro("O corpo deve ser um objeto JSON (um pedido por chamada).", 400);
      const { status, corpo } = IN.receber(k, body);
      return Response.json(corpo, { status });
    }
    if (rota === "GET pedidos/:n" && r.length === 2) return Response.json(IN.consultar(k, r[1]));
    if (rota === "GET faturados" && r.length === 1) return Response.json(IN.faturados(k, Number(url.searchParams.get("desde") || 0), Number(url.searchParams.get("limite") || 100)));
    return Response.json({ erro: "Rota não encontrada." }, { status: 404 });
  } catch (e) {
    const err = e as Erro & { detalhes?: string[] };
    if (!err.status) console.error("[API v1]", e);
    return Response.json({ erro: err.status ? err.message : "Erro interno.", ...(err.detalhes ? { detalhes: err.detalhes } : {}) }, { status: err.status || 500 });
  }
}
export { handle as GET, handle as POST };
