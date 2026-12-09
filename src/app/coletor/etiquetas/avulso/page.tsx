"use client";
// Coletor › Etiquetas › Armazenamento avulso: etiqueta/folha de palete de qualquer produto, sem produção nem recebimento por trás
// (reorganizar o estoque, palete que perdeu a identificação). Escolhe o produto, diz a quantidade total; a divisão pelos paletes, a
// validade e a impressão são as mesmas da Produção e do Recebimento (folhas-paletes.tsx), na impressora de palete do Recebimento.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Delete } from "lucide-react";
import { BotaoG, Tela } from "@/components/coletor";
import { FolhasPaletes, type DadosFolha } from "@/components/folhas-paletes";
import { BuscaProduto, useProdutos } from "@/components/movimentos";
import { api, fq, type Row } from "@/lib/client";

const hojeBr = () => new Date().toLocaleDateString("pt-BR");

export default function Avulso() {
  const router = useRouter(), lista = useProdutos();
  const [p, setP] = useState<Row | null>(null), [q, setQ] = useState(""), [lote, setLote] = useState(""), [d, setD] = useState<DadosFolha | null>(null);
  const sair = () => (window.history.length > 2 ? router.back() : router.replace("/coletor/etiquetas"));
  useEffect(() => { setD(null); }, [p]);
  async function seguir() {
    const pal = await api<Row>(`cadastro/${encodeURIComponent(p!.codpro)}/palete`).catch(() => ({} as Row));
    setD({
      codpro: p!.codpro, nompro: p!.nompro, unipro: p!.unipro, qtd: Number(q.replace(",", ".")), ean: (p!.codigos as string[]).find((c) => /^\d{13}$/.test(c)) || "",
      palete: pal?.camadas ? { camadas: pal.camadas, caixas: pal.caixas } : null, validade: null,
      semValidade: "Digite a validade (dia/mês/ano ou mês/ano) ou marque que o produto não tem validade.",
      guardada: "Vale só para esta impressão.",
      faixa: `Armazenamento avulso · ${fq(Number(q.replace(",", ".")))} ${p!.unipro}${lote ? ` · lote ${lote}` : ""}`,
      rodape: [[p!.codpro, lote && `LOTE ${lote.toUpperCase()}`, `ARMAZ. ${hojeBr()}`].filter(Boolean).join(" · "), "ARMAZENAMENTO AVULSO"],
    });
  }
  if (d) return <FolhasPaletes funcao="recebimento" titulo="Armazenamento avulso" d={d} erro="" voltar={() => setD(null)}
    registrar={async (iso, folhas) => { await api("etiquetas/avulso", { codpro: d.codpro, nompro: d.nompro, qtd: d.qtd, lote, validade: iso, folhas }); }} />;
  if (p) return (
    <Tela titulo="Quantidade" sub={p.nompro} voltar={() => setP(null)}
      rodape={<BotaoG tom="ok" disabled={!(Number(q.replace(",", ".")) > 0)} onClick={seguir}>Dividir em paletes</BotaoG>}>
      <div className="secao">Quantidade total a etiquetar ({p.unipro})</div>
      <div className="visor tabular">{q || "0"}<small>{p.unipro}</small></div>
      <div className="teclas cp">{["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "⌫"].map((t) => <button key={t} onMouseDown={(e) => e.preventDefault()}
        onClick={() => setQ((x) => (t === "⌫" ? x.slice(0, -1) : t === "," ? (x.includes(",") ? x : `${x || "0"},`) : (x + t).slice(0, 9)))}>{t === "⌫" ? <Delete /> : t}</button>)}</div>
      <div className="campo-ic"><input placeholder="Lote (opcional)" value={lote} maxLength={20} onChange={(e) => setLote(e.target.value)} /></div>
    </Tela>
  );
  return (
    <Tela titulo="Armazenamento avulso" sub="Escolha o produto" voltar={sair}>
      <BuscaProduto lista={lista} escolher={(x) => { setP(x); setQ(""); setLote(""); }} />
      <p className="px-1 text-[14px] text-muted">Etiqueta de palete de qualquer produto, sem produção nem recebimento. Leia o código ou digite o nome.</p>
    </Tela>
  );
}
