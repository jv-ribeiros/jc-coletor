"use client";
// Peças do coletor: cabeçalho, abas fixas, campo e botão grande. Campo indisponível aparece desabilitado, nunca some.
// O visual (toque mínimo de 64 px) fica em globals.css, sob body.coletor.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { cx } from "@/components/ui";

export function Cabecalho({ titulo, sub, esq, dir }: { titulo: string; sub?: string; esq?: React.ReactNode; dir?: React.ReactNode }) {
  return <header className="cabec">{esq}<div><b>{titulo}</b>{sub && <small>{sub}</small>}</div>{dir}</header>;
}

export function BotaoG({ tom, className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tom?: "ok" }) {
  return <button {...p} className={cx("bt1", tom, className)} />;
}

// ---------- voltar do aparelho ----------
// O gesto/botão voltar do Android volta a TELA, não o módulo inteiro. Cada tela interna (as que têm voltar próprio: ficha, lista,
// teclado, validade…) põe uma entrada no histórico do navegador ao abrir; o voltar do aparelho tira essa entrada e chama o voltar da
// tela. Sem isto, só as páginas tinham histórico e o voltar caía no início do coletor.
// Contagem simples: cada entrada nossa no histórico é uma tela viva da pilha. Tela fechada por um botão do app devolve a entrada
// (history.back ignorado); tela que sumiu porque a pessoa mudou de página deixa a entrada para trás (a página nova é outra URL).
type Ent = { fn: () => void; vivo: boolean; href: string };
const pilha: Ent[] = [];
let ignorar = 0, ouvindo = false;
function empurrar(e: Ent) { pilha.push(e); window.history.pushState({ ...(window.history.state || {}) }, ""); }
function ouvir() {
  if (ouvindo) return;
  ouvindo = true;
  window.addEventListener("popstate", () => {
    if (ignorar) { ignorar--; return; }
    const e = pilha.pop();
    if (!e) return;
    e.fn(); // a tela fecha; se continuar aberta (passo interno), o efeito dela devolve a entrada depois de redesenhar
  });
}
export function useVoltarAparelho(voltar?: () => void) {
  const ref = useRef(voltar), ent = useRef<Ent | null>(null), tem = !!voltar;
  ref.current = voltar;
  useEffect(() => {
    if (!tem) return;
    ouvir();
    // remontagem imediata (modo estrito do React em desenvolvimento): a mesma entrada volta a valer, sem empurrar outra
    const velha = ent.current;
    if (velha && !velha.vivo && pilha.includes(velha)) velha.vivo = true;
    else { const n: Ent = { fn: () => ref.current?.(), vivo: true, href: window.location.href }; ent.current = n; empurrar(n); }
    const e = ent.current!;
    return () => {
      e.vivo = false;
      // decide depois: se remontou na hora, continua; se fechou de verdade, sai da pilha
      setTimeout(() => {
        if (e.vivo) return;
        if (ent.current === e) ent.current = null;
        const k = pilha.indexOf(e);
        if (k < 0) return; // já saiu pelo voltar
        pilha.splice(k, 1);
        if (window.location.href === e.href) { ignorar++; window.history.back(); } // fechou por um botão do app: devolve a entrada
      }, 0);
    };
  }, [tem]);
  // a mesma tela continua aberta depois do voltar (ex.: volumes "pedido 2 de 3" voltando para o 1): ela ganha a entrada de novo.
  // Roda depois de cada desenho desta tela; a que fechou já desmontou e não chega aqui.
  useEffect(() => { const e = ent.current; if (e && e.vivo && !pilha.includes(e) && window.location.href === e.href) empurrar(e); });
  // a seta da própria tela passa pelo histórico, para a entrada sair junto
  return useCallback(() => { const e = ent.current; if (e && pilha[pilha.length - 1] === e) window.history.back(); else ref.current?.(); }, []);
}

export function Tela({ titulo, sub, voltar, abas, aba, mudar, rodape, children }: { titulo: string; sub?: string; voltar?: () => void; abas?: { k: string; n: string; off?: boolean }[]; aba?: string; mudar?: (k: string) => void; rodape?: React.ReactNode; children: React.ReactNode }) {
  const volta = useVoltarAparelho(voltar);
  return (
    <div className="tela">
      <Cabecalho titulo={titulo} sub={sub} esq={voltar ? <button onClick={volta} className="ic" aria-label="Voltar"><ChevronLeft /></button> : <Link href="/coletor" className="ic" aria-label="Voltar"><ChevronLeft /></Link>} />
      {abas && <div className="abas" style={{ gridTemplateColumns: `repeat(${abas.length}, 1fr)` }}>
        {abas.map((a) => <button key={a.k} disabled={a.off} onClick={() => mudar?.(a.k)} className={cx(aba === a.k && "sel")}>{a.n}</button>)}
      </div>}
      <main className="corpo">{children}</main>
      {rodape && <div className="rodape">{rodape}</div>}
    </div>
  );
}

export const campoCol = "h-12 w-full border border-line bg-white px-3 text-[16px] outline-none focus:border-brand-600 disabled:bg-slate-100 disabled:text-slate-400";
export function Campo({ nome, children }: { nome: string; children: React.ReactNode }) {
  return <label className="block"><span className="rotulo">{nome}</span>{children}</label>;
}

// Padrão Carregando: linhas cinzas com a altura das de verdade, só depois de 0,2 s; passou de 8 s, avisa que está demorando.
export function Esqueleto({ n = 4, altura = 80, classe = "linha", raio }: { n?: number; altura?: number; classe?: string; raio?: number }) {
  const [t, setT] = useState(0);
  useEffect(() => { const a = setTimeout(() => setT(1), 200), b = setTimeout(() => setT(2), 8000); return () => { clearTimeout(a); clearTimeout(b); }; }, []);
  return <>{t === 2 && <div className="aviso-a">O servidor está demorando. Continua tentando.</div>}
    {Array.from({ length: n }, (_, k) => <span key={k} aria-hidden className={cx("sk", classe, !t && "espera")} style={{ minHeight: altura, height: altura, borderRadius: raio }} />)}</>;
}
