// Layouts prontos de etiqueta, uma pasta por empresa, com o ID dela no Lieto (CODEMP): 142/, 180/, 181/.
// Layout novo: um arquivo na pasta da empresa (copie um existente) e uma linha em LAYOUTS. Em Sistema › Impressoras,
// cada impressora escolhe o seu entre todos os desta lista.
import { layout as e142Completo } from "./142/adesivo-completo";
import { layout as e180Adesivo10x10 } from "./180/adesivo-10x10";
import { layout as e181Adesivo10x10 } from "./181/adesivo-10x10";
import type { Adesivo, Desenho } from "./desenho";

export type Layout = {
  id: string; nome: string; descricao: string; empresas: number[]; largura: number; altura: number;
  desenhar(a: Adesivo, vol: number, total: number, largura: number, altura: number): Desenho;
};

// a 181 reaproveita o arquivo da 180: entra uma vez só na lista
export const LAYOUTS: Layout[] = [...new Set<Layout>([e142Completo, e180Adesivo10x10, e181Adesivo10x10])];
export const PADRAO = e142Completo.id;

// nomes dos modelos antes da pasta de layouts
const ANTIGOS: Record<string, string> = { COMPLETO: e142Completo.id, SIMPLES: e180Adesivo10x10.id };
export const layoutPorId = (id?: string | null) => LAYOUTS.find((l) => l.id === (ANTIGOS[id || ""] || id)) || e142Completo;
export const resumo = () => LAYOUTS.map(({ id, nome, descricao, empresas, largura, altura }) => ({ id, nome, descricao, empresas, largura, altura }));
