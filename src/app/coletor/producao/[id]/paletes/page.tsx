"use client";
// Coletor › Produção › Folhas dos paletes (também em Etiquetas › Produção). A folha e a tela: src/components/folhas-paletes.tsx.
// Validade: a da última impressão desta produção; senão a do lote no Lieto; sempre alterável. Fica guardada na produção.
// Quem imprime é o coletor (impressora do Android); a gestão abre esta mesma tela pelo detalhe da produção.
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FolhasPaletes, type DadosFolha } from "@/components/folhas-paletes";
import { api, fdata, type Row } from "@/lib/client";

export default function FolhasProducao() {
  const { id } = useParams<{ id: string }>(), router = useRouter();
  const [d, setD] = useState<DadosFolha | null>(null), [erro, setErro] = useState("");

  useEffect(() => {
    api<Row>(`producao/${id}/paletes`).then((r) => setD({
      codpro: r.codpro, nompro: r.nompro, unipro: r.unipro, qtd: Number(r.qtd), ean: r.ean, palete: r.palete,
      validade: r.validade || r.validade_lote || null,
      origem: (iso) => (iso === r.validade ? "Usada na última impressão desta produção. Pode alterar." : iso === r.validade_lote ? `Do lote ${r.lote} no Lieto. Pode alterar.` : null),
      semValidade: r.lote ? `O lote ${r.lote} não tem validade no Lieto. Digite a validade (dia/mês/ano ou mês/ano).` : "A produção não tem lote com validade. Digite a validade (dia/mês/ano ou mês/ano).",
      guardada: "Fica guardada nesta produção para a próxima impressão.",
      faixa: `${r.numide ? `Produção nº ${r.numide}` : `Apontamento nº ${r.id}, ainda não lançado no Lieto`} · ${fdata(r.data)} · ${r.lote ? `lote ${r.lote}` : "sem lote"}`,
      rodape: [[r.codpro, r.lote && `LOTE ${r.lote}`, `FAB. ${fdata(r.data)}`].filter(Boolean).join(" · "), r.numide ? `PRODUÇÃO ${r.numide}` : `APONTAMENTO ${r.id}`],
    })).catch((e) => setErro((e as Error).message));
  }, [id]);

  return <FolhasPaletes funcao="producao" titulo="Folhas dos paletes" d={d} erro={erro}
    voltar={() => { if (window.history.length > 1) router.back(); else router.push("/coletor/producao"); }}
    registrar={async (iso, folhas) => { await api(`producao/${id}/paletes`, { validade: iso, folhas }); }} />;
}
