"use client";
// Folhas dos paletes (meia A4 por palete, duas por página com linha de corte), impressas pelo coletor (impressora do Android).
// Desenho aprovado: design/pages/etiquetas-avulsas_v2.html — para ler do chão, a 5–6 m: NOME e CÓDIGO em cima (o código é o adesivado nas caixas), VALIDADE na faixa preta,
// QUANTIDADE e PALETE n/N, e o miúdo (código, lote, data, origem, EAN) no rodapé.
// Usada pela produção (Produção › apontamento › Folhas dos paletes) e pelo recebimento (Etiquetas › Recebimento).
// Divide pela montagem do cadastro (camadas × caixas por camada): N folhas cheias + a da sobra; só muda a quantidade e o nº do palete.
// Sem validade (e sem marcar "Produto sem validade") não imprime: folha sem validade no aéreo é o erro que a folha existe para evitar.
// Com impressora de etiqueta escolhida para a função (Sistema › Impressoras › O que sai em cada uma), sai uma etiqueta por palete nela,
// com o layout HTML da função; com impressora de folha A4, as meias folhas vão para ela pelo servidor (PDF, sem janela de impressão);
// sem nenhuma, sai a meia folha A4 pela impressora do Android, como antes.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, CircleAlert, LoaderCircle, Printer } from "lucide-react";
import { cx, useConfirm, useToast } from "@/components/ui";
import { useVoltarAparelho } from "@/components/coletor";
import { api, fq } from "@/lib/client";
import { fontePalete } from "@/lib/fonte-palete";
import { dividir, mascaraValidade, validadeIso, validadeTexto, validadeVencida } from "@/lib/paletes";

const LIMITE = 200;
const so = (s: string) => s.replace(/\D/g, "").slice(0, 6);
const hoje = () => new Date().toLocaleDateString("sv-SE");

export type DadosFolha = {
  codpro: string; nompro: string; unipro: string; qtd: number; ean?: string;
  palete: { camadas: number; caixas: number } | null;
  validade: string | null;              // inicial: "AAAA-MM-DD", "AAAA-MM", "sem" ou null
  origem?: (iso: string) => string | null; // de onde veio esta validade ("Do lote 1126 no Lieto. Pode alterar.")
  semValidade: string;                  // dica quando não há validade nenhuma
  guardada: string;                     // dica para validade digitada ("Fica guardada nesta produção…")
  faixa: string;                        // linha embaixo da conta (origem: produção nº, lote, data)
  rodape: string[];                     // as duas linhas miúdas da folha
  impresso?: string | null;             // já saiu antes (quem e quando): avisa na tela e pergunta antes de repetir
};

export function FolhasPaletes({ titulo, d, erro, voltar, registrar, funcao, recebimento, jaImpresso }: {
  titulo: string; d: DadosFolha | null; erro: string; voltar: () => void; funcao: "producao" | "recebimento";
  registrar: (iso: string, folhas: number, peloAparelho: boolean) => Promise<void>; // guarda a validade e deixa no histórico
  recebimento?: { id: number; chave: string; qtd: number }; // o que está sendo impresso: o servidor marca quando a impressora aceita
  jaImpresso?: () => Promise<string | null>; // confere na hora de imprimir (outro coletor pode ter impresso nesse meio-tempo)
}) {
  const { confirmar, dialogo } = useConfirm(), trava = useRef(false); // trava: dois toques seguidos não imprimem duas vezes
  const toast = useToast(), volta = useVoltarAparelho(voltar);
  const [por, setPor] = useState(""), [cam, setCam] = useState(""), [cx_, setCx] = useState(""), [salvar, setSalvar] = useState(true), [comSobra, setComSobra] = useState(true), [oc, setOc] = useState(false);
  const [val, setVal] = useState(""), [semVal, setSemVal] = useState(false), [cadSalvo, setCadSalvo] = useState<DadosFolha["palete"]>(null);
  // impressora desta função (null = folha A4 pelo coletor); a4 = é de folha: as meias folhas vão para ela pelo servidor
  const [impressora, setImpressora] = useState<string | null>(null), [a4, setA4] = useState(false), papel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api<{ producao: string | null; recebimento: string | null; a4?: Record<string, boolean> }>("etiquetas/config")
      .then((c) => { setImpressora(c[funcao] || null); setA4(!!c.a4?.[funcao]); }).catch(() => {});
  }, [funcao]);

  useEffect(() => {
    if (!d) return;
    if (d.palete) setPor(String(d.palete.camadas * d.palete.caixas));
    if (d.validade === "sem") setSemVal(true); else if (d.validade) setVal(validadeTexto(d.validade));
  }, [d]);

  const cad = d?.palete || cadSalvo;
  // com cadastro: "por palete" editável só nesta impressão. Sem: camadas × caixas digitados aqui.
  const porPalete = cad ? Number(por) : Number(cam) * Number(cx_);
  const div = d ? dividir(Number(d.qtd), porPalete) : null;
  const total = div?.folhas.length || 0;
  // nº do palete: os cheios são 1, 2, 3…; a sobra é o último
  const folhas = div ? div.folhas.map((f) => ({ ...f, pal: `${f.sobra ? total : f.n}/${total}` })).filter((f) => comSobra || !f.sobra || !div.cheios) : [];
  const demais = !!div && div.cheios > LIMITE;
  const mudouPor = !!cad && porPalete !== cad.camadas * cad.caixas;

  const iso = semVal ? "sem" : validadeIso(val);
  const textoVal = semVal ? "" : iso ? validadeTexto(iso) : "—";
  const falta = !d ? "" : !folhas.length ? (cad ? "Informe quantos vão por palete" : "Informe a montagem do palete")
    : demais ? `Mais de ${LIMITE} folhas: confira o “por palete”` : !iso ? (val ? "Validade incompleta" : "Informe a validade para imprimir") : "";
  // as folhas diferentes entre si (a cheia e a da sobra): a prévia e a medida das letras usam uma de cada
  const tipos = [...new Map(folhas.map((f) => [f.qtd, { qtd: f.qtd, pal: f.pal, n: folhas.filter((g) => g.qtd === f.qtd).length }])).values()];
  const { ref: medida, tam } = useTamanhos(`${d?.nompro}|${d?.codpro}|${d?.unipro}|${textoVal}|${total}|${tipos.map((t) => t.qtd).join(",")}`);

  async function imprimir() {
    if (!d || falta || !iso || trava.current) return;
    trava.current = true; setOc(true);
    let noAparelho = false;
    try {
      const ja = jaImpresso ? await jaImpresso().catch(() => d.impresso || null) : null;
      if (ja && !(await confirmar({ titulo: "Imprimir de novo?", texto: ja, acao: "Imprimir" }))) return;
      if (!cad && salvar) {
        try { await api(`cadastro/${encodeURIComponent(d.codpro)}/palete`, { camadas: Number(cam), caixas: Number(cx_) }); setCadSalvo({ camadas: Number(cam), caixas: Number(cx_) }); setPor(String(Number(cam) * Number(cx_))); toast("Montagem salva no cadastro."); }
        catch (e) { toast(`Não salvou no cadastro: ${(e as Error).message} As folhas saem do mesmo jeito.`, "erro"); }
      }
      try { await registrar(iso, folhas.length, !impressora); }
      catch (e) { toast(`Não registrou a impressão: ${(e as Error).message} As folhas saem do mesmo jeito.`, "erro"); }
      if (impressora && a4) {
        if (!papel.current) throw new Error("As folhas ainda não estão prontas. Tente de novo.");
        const r = await api<{ ok: boolean; n: number; erro?: string; segundos?: number }>("etiquetas/folhas-a4", { funcao, recebimento, titulo: d.nompro || d.codpro, folhas: folhas.length, html: await paginaA4(papel.current) });
        toast(r.ok ? `${r.n} ${r.n === 1 ? "folha enviada" : "folhas enviadas"} para ${impressora} em ${r.segundos} s.` : `Não saiu: ${r.erro}`, r.ok ? undefined : "erro");
        return;
      }
      if (impressora) {
        const r = await api<{ ok: boolean; n: number; erro?: string; segundos?: number }>("etiquetas/paletes", { funcao, recebimento, titulo: d.nompro, folhas: folhas.map((f) => ({
          produto: d.nompro || d.codpro, codigo: d.codpro, unidade: d.unipro, validade: textoVal, quantidade: fq(f.qtd), palete: f.pal, rodape1: d.rodape[0] || "", rodape2: d.rodape[1] || "", ean: d.ean || "" })) });
        toast(r.ok ? `${r.n} ${r.n === 1 ? "etiqueta enviada" : "etiquetas enviadas"} para ${impressora} em ${r.segundos} s.` : `Não saiu: ${r.erro}`, r.ok ? undefined : "erro");
        return;
      }
      noAparelho = true;
    } catch (e) { toast((e as Error).message, "erro"); return; } finally { if (!noAparelho) { trava.current = false; setOc(false); } }
    // dá tempo de o React desenhar as folhas antes de abrir a impressão; o botão só volta depois, para o 2º toque não abrir outra
    setTimeout(() => window.print(), 50);
    setTimeout(() => { trava.current = false; setOc(false); }, 3000);
  }

  // dica embaixo do campo: de onde veio a validade, ou o que falta
  const origem = iso && iso !== "sem" ? d?.origem?.(iso) : null;
  const dicaVal: [string, boolean] = semVal ? ["A folha sai sem a validade; a quantidade fica maior.", false]
    : val && !iso ? ["Validade incompleta. Use dia/mês/ano ou mês/ano (03/2028).", true]
    : iso && validadeVencida(iso, hoje()) ? ["Esta validade já passou. Confira antes de imprimir.", true]
    : origem ? [origem, false]
    : iso ? [d?.guardada || "", false]
    : [d?.semValidade || "Digite a validade (dia/mês/ano ou mês/ano).", true];

  const folha = (qtd: number, pal: string, t?: Tam | null) => d && <MeiaFolha d={d} qtd={qtd} pal={pal} validade={textoVal} tam={t} />;

  return (
    <>
      {/* a impressão usa A4 sem margem só nesta tela (as outras impressões continuam com a margem padrão) */}
      <style>{"@media print { @page { size: A4 portrait; margin: 0; } }"}</style>
      <div className="tela no-print">
        <header className="cabec">
          <button onClick={volta} className="ic" aria-label="Voltar"><ArrowLeft /></button>
          <div><b>{titulo}</b><small>{d ? `${d.codpro} · ${d.nompro}` : erro ? "" : "Carregando…"}</small></div>
        </header>
        <main className="corpo">
          {erro && <div className="flex items-start gap-2 rounded-3xl bg-rose-100 px-4 py-4 text-[16px] text-rose-800"><CircleAlert className="mt-0.5 size-5 shrink-0" />{erro}</div>}
          {!d && !erro && <LoaderCircle className="mx-auto mt-8 size-7 animate-spin text-muted" />}
          {d && <>
            {/* a conta fica à vista antes de imprimir: quem está no chão confere se 11 + 89 é o que está lá */}
            <div className={cx("rounded-3xl px-4 py-4", div?.folhas.length ? "bg-brand-700 text-white" : "bg-white")}>
              <div className="text-[19px] font-bold leading-tight">{fq(d.qtd)} {d.unipro}{div?.folhas.length ? ` = ${div.cheios ? `${div.cheios} ${div.cheios === 1 ? "palete" : "paletes"} de ${fq(porPalete)}` : "palete incompleto"}${div.cheios && div.sobra ? ` + ${fq(div.sobra)}` : ""}` : ""}</div>
              <div className="mt-1 text-[14px] opacity-90">{d.faixa}</div>
            </div>

            {d.impresso && <div className="aviso-a"><b className="block">Já foi impresso</b>{d.impresso}</div>}

            {/* validade primeiro: é o que mais importa na folha */}
            <label className="block"><span className="mb-1 block text-[14px] font-semibold text-muted">Validade</span>
              <input inputMode="numeric" autoComplete="off" placeholder="dd/mm/aaaa" disabled={semVal} value={semVal ? "" : val} onChange={(e) => setVal(mascaraValidade(e.target.value))}
                className={cx("w-full bg-white text-center text-[26px] font-bold tabular disabled:opacity-50", !semVal && !iso && "ring-2 ring-brand-700")} /></label>
            <p className={cx("px-1 text-[14px]", dicaVal[1] ? "text-amber-800" : "text-muted")}>{dicaVal[0]}</p>
            <label className="flex min-h-[60px] items-center gap-3 rounded-3xl bg-white px-4 text-[16px]"><input type="checkbox" className="size-6" checked={semVal} onChange={(e) => setSemVal(e.target.checked)} />Produto sem validade</label>

            {cad ? <>
              <label className="block"><span className="mb-1 block text-[14px] font-semibold text-muted">Por palete ({d.unipro})</span>
                <input inputMode="numeric" value={por} onChange={(e) => setPor(so(e.target.value))} className="w-full bg-white text-center text-[26px] font-bold tabular" /></label>
              <p className="px-1 text-[14px] text-muted">Cadastro: {cad.camadas} camadas × {cad.caixas} = {cad.camadas * cad.caixas} {d.unipro}.{mudouPor ? " Mudado só para esta impressão; o cadastro continua igual." : " Mudar aqui vale só para esta impressão."}</p>
            </> : <>
              {/* sem montagem: pede ali mesmo, em vez de mandar para o Cadastro e voltar */}
              <div className="rounded-3xl bg-amber-100 px-4 py-4 text-[15px] text-amber-900"><b>Este produto não tem a montagem do palete cadastrada.</b> Informe as camadas e quantos {d.unipro} vão em cada camada.</div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="mb-1 block text-[14px] font-semibold text-muted">Camadas</span><input inputMode="numeric" value={cam} onChange={(e) => setCam(so(e.target.value))} className="w-full bg-white text-center text-[22px] font-bold tabular" /></label>
                <label className="block"><span className="mb-1 block text-[14px] font-semibold text-muted">{d.unipro} por camada</span><input inputMode="numeric" value={cx_} onChange={(e) => setCx(so(e.target.value))} className="w-full bg-white text-center text-[22px] font-bold tabular" /></label>
              </div>
              <label className="flex min-h-[60px] items-center gap-3 rounded-3xl bg-white px-4 text-[16px]"><input type="checkbox" className="size-6" checked={salvar} onChange={(e) => setSalvar(e.target.checked)} />Salvar no cadastro do produto</label>
            </>}

            {div && div.sobra > 0 && div.cheios > 0 && <label className="flex min-h-[60px] items-center gap-3 rounded-3xl bg-white px-4 text-[16px]"><input type="checkbox" className="size-6" checked={comSobra} onChange={(e) => setComSobra(e.target.checked)} />Imprimir a folha dos {fq(div.sobra)} {d.unipro} que sobram</label>}
            {demais && <div className="rounded-3xl bg-rose-100 px-4 py-4 text-[15px] text-rose-800">Dá mais de {LIMITE} folhas. Confira o “por palete”.</div>}

            {!demais && tipos.map((t) => (
              <div key={t.qtd}>
                <div className="mb-1 px-1 text-[13px] font-semibold text-muted">{t.n} {t.n === 1 ? "folha" : "folhas"} de {fq(t.qtd)} {d.unipro}</div>
                <Previa>{folha(t.qtd, t.pal, tam)}</Previa>
              </div>
            ))}
          </>}
        </main>
        {d && (
          <div className="rodape">
            <button onClick={imprimir} disabled={!!falta || oc} className="bt1 flex items-center justify-center gap-2">
              {oc ? <LoaderCircle className="size-6 animate-spin" /> : falta || <><Printer className="size-6" />{impressora ? `Imprimir ${folhas.length} ${a4 ? (folhas.length === 1 ? "folha" : "folhas") : folhas.length === 1 ? "etiqueta" : "etiquetas"} na ${impressora}` : `Imprimir ${folhas.length} ${folhas.length === 1 ? "folha" : "folhas"}`}</>}
            </button>
          </div>
        )}
        {dialogo}
      </div>

      {/* medida das letras: uma folha de cada tipo, em tamanho real, fora da tela. O palete mede com o maior nº ("12/12"). */}
      {d && !demais && <div ref={medida} className={cx("fpal fpal-medida", fontePalete.variable)} aria-hidden>{tipos.map((t) => <div key={t.qtd}>{folha(t.qtd, `${total}/${total}`)}</div>)}</div>}

      {/* papel: A4 em pé, duas meias folhas de 210 × 148,5 mm. Só aparece na impressão. */}
      {d && !demais && !falta && (
        <div ref={papel} className={cx("fpal fpal-papel", fontePalete.variable)}>
          {Array.from({ length: Math.ceil(folhas.length / 2) }, (_, k) => (
            <div key={k} className="a4">{folhas.slice(2 * k, 2 * k + 2).map((f) => <div key={f.sobra ? "s" : f.n}>{folha(f.qtd, f.pal, tam)}</div>)}</div>
          ))}
        </div>
      )}
    </>
  );
}

// Página das meias folhas para a impressora de folha A4: as folhas como estão (letras já medidas), só o CSS delas e a fonte embutida
// (o Edge do servidor que faz o PDF não acessa a rede).
async function paginaA4(el: HTMLElement) {
  const nomes = fontePalete.style.fontFamily.split(",").map((x) => x.trim().replace(/^['"]|['"]$/g, ""));
  const classes = fontePalete.variable.split(/\s+/).filter(Boolean).map((c) => `.${c}`);
  const serve = (t: string) => t.includes("fpal") || classes.some((c) => t.includes(c));
  const embutir = async (css: string, base: string) => {
    let out = css;
    for (const m of [...css.matchAll(/url\((["']?)([^"')]+)\1\)/g)]) {
      if (m[2].startsWith("data:")) continue;
      const blob = await (await fetch(new URL(m[2], base))).blob();
      const dataUrl = await new Promise<string>((ok, falha) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => falha(r.error); r.readAsDataURL(blob); });
      out = out.replace(m[0], `url("${dataUrl}")`);
    }
    return out;
  };
  const varrer = async (rs: CSSRuleList, base: string): Promise<string> => {
    let out = "";
    for (const r of Array.from(rs)) {
      if (r instanceof CSSFontFaceRule) { if (nomes.includes(r.style.getPropertyValue("font-family").trim().replace(/^['"]|['"]$/g, ""))) out += await embutir(r.cssText, base); }
      else if (r instanceof CSSMediaRule) { const x = await varrer(r.cssRules, base); if (x) out += `@media ${r.conditionText}{${x}}`; }
      else if (r instanceof CSSSupportsRule) { const x = await varrer(r.cssRules, base); if (x) out += `@supports ${r.conditionText}{${x}}`; }
      else if (r instanceof CSSGroupingRule) out += await varrer(r.cssRules, base); // @layer: achatado
      else if (r instanceof CSSStyleRule && serve(r.selectorText)) out += r.cssText;
    }
    return out;
  };
  let css = "";
  for (const ss of Array.from(document.styleSheets)) {
    let rs: CSSRuleList; try { rs = ss.cssRules; } catch { continue; }
    css += await varrer(rs, ss.href || location.href);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4 portrait;margin:0}html,body{margin:0;padding:0;background:#fff}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${css}.fpal-papel{display:block!important}</style></head><body>${el.outerHTML}</body></html>`;
}

// tamanho das letras, em pt: nome, validade, palete e, por quantidade, a quantidade
type Tam = { nm: number; cd: number; va: number; pl: number; q: Record<string, number> };
const MAX = { nm: 72, cd: 96, va: 104, pl: 90, q: 100 };

// Cada texto cresce até encher a célula (nome em até 2 linhas; o resto numa linha). Mede nas folhas fora da tela, depois de a
// fonte carregar (senão mede a fonte reserva).
function useTamanhos(chave: string) {
  const ref = useRef<HTMLDivElement>(null), [tam, setTam] = useState<Tam | null>(null), [fonte, setFonte] = useState(false);
  useEffect(() => {
    const f = fontePalete.style.fontFamily;
    Promise.all([document.fonts.load(`700 40pt ${f}`), document.fonts.load(`400 10pt ${f}`)]).catch(() => {}).finally(() => setFonte(true));
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !fonte) return;
    const um = (sel: string, max: number, linha: boolean) => { const e = el.querySelector<HTMLElement>(sel); return e ? caber(e, max, linha) : max; };
    const q: Record<string, number> = {};
    for (const fo of el.querySelectorAll<HTMLElement>(".fo")) { const e = fo.querySelector<HTMLElement>(".qt .valor"); if (e) q[fo.dataset.q!] = caber(e, MAX.q, true); }
    setTam({ cd: um(".cd .valor", MAX.cd, true), nm: um(".nm", MAX.nm, false), va: um(".va .valor", MAX.va, true), pl: um(".pl .valor", MAX.pl, true), q });
  }, [chave, fonte]);
  return { ref, tam };
}

// maior tamanho (pt) que cabe. Linha única mede só a largura: com altura de linha < 1, o navegador conta a parte de baixo da
// letra como transbordo e a medida de altura mentiria (a altura da célula já comporta o teto).
function caber(el: HTMLElement, max: number, linha: boolean) {
  const alvo = linha ? el : (el.parentElement as HTMLElement);
  const passa = (pt: number) => { el.style.fontSize = `${pt}pt`; return el.scrollWidth > el.clientWidth + 1 || (!linha && el.scrollHeight > alvo.clientHeight + 1); };
  if (!passa(max)) return max;
  let ok = 12, ruim = max;
  while (ruim - ok > 1) { const m = (ok + ruim) >> 1; if (passa(m)) ruim = m; else ok = m; }
  el.style.fontSize = `${ok}pt`;
  return ok;
}

// prévia na tela: a meia folha em tamanho real, reduzida para a largura do aparelho
function Previa({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), [s, setS] = useState(0.42);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setS(el.clientWidth / 793.7)); // 210 mm a 96 dpi
    ro.observe(el); return () => ro.disconnect();
  }, []);
  return <div ref={ref} className={cx("fpal overflow-hidden rounded-2xl bg-white shadow-[0_1px_0_var(--color-line)]", fontePalete.variable)} style={{ height: 561.3 * s }}><div style={{ transform: `scale(${s})`, transformOrigin: "0 0", width: "210mm" }}>{children}</div></div>;
}

function MeiaFolha({ d, qtd, pal, validade, tam }: { d: DadosFolha; qtd: number; pal: string; validade: string; tam?: Tam | null }) {
  const pt = (n?: number) => (tam && n ? { fontSize: `${n}pt` } : undefined);
  return (
    <div className={cx("fo", !validade && "sv")} data-q={qtd}>
      <div className="g">
        <div className="pr"><div className="nm" style={pt(tam?.nm)}>{d.nompro || d.codpro}</div><div className="cd"><span className="lb">Código</span><div className="valor" style={pt(tam?.cd)}>{d.codpro}</div></div></div>
        <div className="va"><span className="lb">Validade</span><div className="valor" style={pt(tam?.va)}>{validade}</div></div>
        <div className="qp">
          <div className="qt"><span className="lb">Qtd</span><div className="valor" style={pt(tam?.q[String(qtd)])}>{fq(qtd)}<small>{d.unipro}</small></div></div>
          <div className="pl"><span className="lb">Palete</span><div className="valor" style={pt(tam?.pl)}>{pal}</div></div>
        </div>
        <div className="rp"><div className="mi">{d.rodape.map((x, k) => <span key={k}>{x}</span>)}</div>{d.ean && <div className="ean"><Ean13 c={d.ean} />{d.ean}</div>}</div>
      </div>
    </div>
  );
}

// EAN-13 em SVG (só o leitor usa: fica pequeno, no canto). Código inválido não desenha barras.
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const PAR = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
const inv = (s: string) => [...s].map((b) => (b === "1" ? "0" : "1")).join("");
function Ean13({ c }: { c: string }) {
  if (!/^\d{13}$/.test(c)) return null;
  const n = [...c].map(Number), dv = (10 - (n.slice(0, 12).reduce((s, x, k) => s + x * (k % 2 ? 3 : 1), 0) % 10)) % 10;
  if (dv !== n[12]) return null;
  let b = "101";
  for (let k = 1; k <= 6; k++) b += PAR[n[0]][k - 1] === "L" ? L[n[k]] : [...inv(L[n[k]])].reverse().join("");
  b += "01010";
  for (let k = 7; k <= 12; k++) b += inv(L[n[k]]);
  b += "101";
  // um traço só com todas as barras (cada barra larga numa peça), em vez de ~60 retângulos: trabalho de impressão mais leve
  const d = [...b.matchAll(/1+/g)].map((m) => `M${m.index} 0h${m[0].length}v10h-${m[0].length}z`).join("");
  return <svg viewBox={`0 0 ${b.length} 10`} preserveAspectRatio="none" shapeRendering="crispEdges"><path d={d} /></svg>;
}
