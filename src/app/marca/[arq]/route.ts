// Ícones e logo da instalação (src/lib/server/marca.ts). Sem logo no Lieto: os ícones padrão do pacote; o topo responde 404.
// Público como qualquer ícone: o navegador e o Android pedem sem sessão.
import fs from "node:fs";
import path from "node:path";
import { ARQUIVOS, pastaMarca } from "@/lib/server/marca";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const PADRAO: Record<string, string> = { "icone-192.png": "icone-192.png", "icone-512.png": "icone-512.png", "icone-mask-512.png": "icone-512.png" };

export async function GET(_: Request, { params }: { params: Promise<{ arq: string }> }) {
  const { arq } = await params;
  if (!(ARQUIVOS as readonly string[]).includes(arq)) return new Response("não existe", { status: 404 });
  const dir = await pastaMarca(), arquivo = dir ? path.join(dir, arq) : PADRAO[arq] ? path.join(process.cwd(), "public", PADRAO[arq]) : null;
  if (!arquivo || !fs.existsSync(arquivo)) return new Response("sem logo", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(fs.readFileSync(arquivo)), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=600" } });
}
