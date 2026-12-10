"use client";
// Coletor › Etiquetas › Recebimento › produto: folhas dos paletes (meia A4) do que chegou. k = o grupo (produto + validade/lote).
// A quantidade é a final do recebimento; a validade é a lida no recebimento (alterável só nesta impressão).
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FolhasPaletes, type DadosFolha } from "@/components/folhas-paletes";
import { api, fdata, type Row } from "@/lib/client";

export default function FolhasRecebimento() {
  const { id, k } = useParams<{ id: string; k: string }>(), router = useRouter();
  const [d, setD] = useState<DadosFolha | null>(null), [erro, setErro] = useState(""), [chave, setChave] = useState("");
  const quem = (x?: Row) => (x ? `${x.usuario} já imprimiu ${x.folhas} ${x.folhas === 1 ? "folha" : "folhas"} deste produto em ${fdata(x.em)}.` : null);

  useEffect(() => {
    api<Row>(`etiquetas/recebimento/${id}`).then((r) => {
      const g = r.grupos?.[Number(k)];
      if (!g) throw new Error("Produto não encontrado neste recebimento.");
      setChave(g.chave);
      setD({
        impresso: quem(g.impresso),
        codpro: g.codpro, nompro: g.nompro, unipro: g.unipro, qtd: Number(g.qtd), ean: g.ean, palete: g.palete,
        validade: g.validade,
        origem: (iso) => (iso === g.validade ? "Lida no recebimento. Pode alterar só nesta impressão." : null),
        semValidade: "O recebimento não tem a validade deste produto. Digite a validade (dia/mês/ano ou mês/ano).",
        guardada: "Vale só para esta impressão; o recebimento continua igual.",
        faixa: `Pedido ${r.pedido}${r.nota ? ` · NF ${r.nota}` : ""} · ${r.fornecedor || ""} · ${fdata(String(r.em || "").slice(0, 10))}`,
        rodape: [[g.codpro, g.lote && `LOTE ${g.lote}`, `REC. ${fdata(String(r.em || "").slice(0, 10))}`].filter(Boolean).join(" · "),
          [r.fornecedor, `PC ${r.pedido}`, r.nota && `NF ${r.nota}`].filter(Boolean).join(" · ")],
      });
    }).catch((e) => setErro((e as Error).message));
  }, [id, k]);

  return <FolhasPaletes funcao="recebimento" titulo="Folhas dos paletes" d={d} erro={erro}
    voltar={() => { if (window.history.length > 1) router.back(); else router.push("/coletor/etiquetas?aba=recebimento"); }}
    recebimento={{ id: Number(id), chave, qtd: d?.qtd ?? 0 }}
    jaImpresso={async () => { const r = await api<Row>(`etiquetas/recebimento/${id}`); return quem((r.grupos as Row[]).find((x) => x.chave === chave)?.impresso); }}
    registrar={async (iso, folhas, peloAparelho) => { await api(`etiquetas/recebimento/${id}`, { codpro: d?.codpro, nompro: d?.nompro, validade: iso, folhas, chave, qtd: d?.qtd, marcar: peloAparelho }); }} />;
}
