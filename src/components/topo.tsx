"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Boxes, ChevronDown, Menu, ClipboardCheck, FileCode2, History, KeyRound, Plug, Gauge, Undo2, PackageOpen, PackageCheck, Factory, LayoutGrid, LogOut, ScanBarcode, ShieldAlert, ShieldCheck, Shuffle, Warehouse } from "lucide-react";
import { sair, useEmpresa } from "@/components/acesso";
import { cx } from "@/components/ui";
import { LogoEmpresa } from "@/components/logo";
import { api, ls, sessao, type Row } from "@/lib/client";

// Usuário logado (código e senha do Lieto). Mantém a assinatura antiga: [nome, setter sem efeito].
export function useResponsavel() {
  const [nome, setNome] = useState("");
  useEffect(() => { const f = () => setNome(sessao.usuario()?.nome || ""); f(); window.addEventListener("sessao", f); return () => window.removeEventListener("sessao", f); }, []);
  return [nome, (_: string) => {}] as const; // eslint-disable-line @typescript-eslint/no-unused-vars
}

// Rotinas liberadas para o usuário logado (a trava de verdade é no servidor).
// Padrão Carregando, O1: desenha na hora com a última liberação guardada no aparelho para este funcionário e confere em silêncio.
let permCache: { token: string; s: Row | null } = { token: "", s: null };
const permGuardada = (): Row | null => { const g = ls.get<{ codfun: number; s: Row } | null>("perm", null), u = sessao.usuario(); return g && u && g.codfun === u.codfun ? g.s : null; };
export function usePode() {
  const [s, setS] = useState<Row | null>(() => (permCache.token && permCache.token === sessao.token() ? permCache.s : null));
  useEffect(() => {
    let vivo = true;
    if (!(permCache.token && permCache.token === sessao.token())) { const g = permGuardada(); if (g) setS(g); }
    const ler = () => {
      const token = sessao.token(), u = sessao.usuario();
      if (!token) { if (vivo) setS(null); return; }
      api("sessao").then((r) => { permCache = { token, s: r }; if (u) ls.set("perm", { codfun: u.codfun, s: { admin: r.admin, rotinas: r.rotinas } }); if (vivo) setS(r); }).catch(() => {});
    };
    ler(); window.addEventListener("sessao", ler);
    return () => { vivo = false; window.removeEventListener("sessao", ler); };
  }, []);
  return Object.assign((rs?: string[]) => !rs || (!!s && (s.admin || rs.some((r) => s.rotinas?.includes(r)))), { pronto: !!s });
}

// Status de conformidade do banco do Lieto (compartilhado entre telas, recarrega a cada 2 min)
let cache: { em: number; s: Row | null } = { em: 0, s: null };
export function useConformidade() {
  const [s, setS] = useState<Row | null>(cache.s);
  useEffect(() => {
    let vivo = true;
    const ler = () => api("sistema/ddl").then((r) => { cache = { em: Date.now(), s: r }; if (vivo) setS(r); }).catch(() => {});
    if (Date.now() - cache.em > 30_000) ler();
    const t = setInterval(ler, 120_000);
    return () => { vivo = false; clearInterval(t); };
  }, []);
  return s;
}

const PERM: Record<string, string[]> = { "/inventario": ["inventario", "inventario_gestao", "inventario_lancar"], "/producao": ["producao", "producao_gestao"], "/movimentos": ["transferencia", "transformacao", "kit", "retorno", "perda"], "/xml": ["xml"], "/permissoes": ["admin"], "/conferencia": ["conferencia_gestao"], "/recebimento": ["recebimento_gestao"], "/auditoria": ["auditoria"], "/integracao": ["pedidos_api"], "/produtividade": ["produtividade"] };
const MODULOS = [
  { href: "/", n: "Painel", icone: LayoutGrid, ativo: (r: string) => r === "/" },
  { href: "/inventario", n: "Inventário", icone: Warehouse, ativo: (r: string) => r.startsWith("/inventario") },
  { href: "/producao", n: "Produção", icone: Factory, ativo: (r: string) => r.startsWith("/producao") },
  { href: "/movimentos", n: "Movimentos", icone: ArrowRightLeft, ativo: (r: string) => r.startsWith("/movimentos") },
  { href: "/conferencia", n: "Conferência", icone: ClipboardCheck, ativo: (r: string) => r.startsWith("/conferencia") },
  { href: "/recebimento", n: "Recebimento", icone: PackageCheck, ativo: (r: string) => r.startsWith("/recebimento") },
  { href: "/xml", n: "XML", icone: FileCode2, ativo: (r: string) => r.startsWith("/xml") },
  { href: "/integracao", n: "Pedidos API", icone: Plug, ativo: (r: string) => r.startsWith("/integracao") },
  { href: "/produtividade", n: "Produtividade", icone: Gauge, ativo: (r: string) => r.startsWith("/produtividade") },
  { href: "/auditoria", n: "Auditoria", icone: History, ativo: (r: string) => r.startsWith("/auditoria") },
  { href: "/permissoes", n: "Liberações", icone: KeyRound, ativo: (r: string) => r.startsWith("/permissoes") },
  { href: "/sistema", n: "Sistema", icone: ShieldCheck, ativo: (r: string) => r.startsWith("/sistema") },
];

export function Topo({ children }: { children?: React.ReactNode }) {
  const [nome] = useResponsavel(), rota = usePathname(), conf = useConformidade(), pode = usePode(), empresa = useEmpresa();
  const bloqueadas = (conf?.rotinas || []).filter((r: Row) => !r.ok);
  const alerta = conf && (conf.erro || !conf.homologado || bloqueadas.length > 0);
  return (
    <header className="no-print sticky top-0 z-30 border-b border-line bg-white/85 backdrop-blur">
      {alerta && (
        <Link href="/sistema" className="flex items-center justify-center gap-2 bg-rose-700 px-4 py-2 text-center text-[13px] font-semibold text-white hover:bg-rose-800">
          <ShieldAlert className="size-4 shrink-0" />
          {conf.erro ? "Não foi possível conferir a estrutura do banco do Lieto. Gravações bloqueadas."
            : !conf.homologado ? "Estrutura do banco do Lieto ainda não homologada: gravações no Lieto bloqueadas."
            : `O banco do Lieto mudou: ${bloqueadas.map((r: Row) => r.nome).join(", ")} bloqueado(s) para gravação.`}
          <span className="underline underline-offset-2">Ver detalhes</span>
        </Link>
      )}
      <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoEmpresa className="h-8 max-w-[120px] rounded-md" reserva={<span className="grid size-8 place-items-center rounded-lg bg-brand-800 text-white"><Boxes className="size-[18px]" /></span>} />
          <span className="hidden leading-tight sm:block">
            <span className="block text-[14px] font-semibold tracking-tight">Operações</span>
            <span className="block whitespace-nowrap text-[11px] text-muted">{empresa ? `Lieto · ${empresa}` : "Lieto"}</span>
          </span>
        </Link>
        <MenuModulos rota={rota} modulos={MODULOS.filter((m) => pode(PERM[m.href]))} />
        <div className="min-w-0 flex-1">{children}</div>
        <Link href="/coletor" className="inline-flex h-9 items-center gap-2 rounded-lg bg-ink px-3 text-[13px] font-medium text-white hover:bg-black">
          <ScanBarcode className="size-4" /><span className="hidden sm:inline">Coletor</span>
        </Link>
        <div className="flex items-center gap-2 border-l border-line pl-3">
          <span className="grid size-8 place-items-center rounded-full bg-brand-100 text-[12px] font-bold text-brand-800" title={sessao.usuario()?.nomfun || ""}>{nome.slice(0, 2)}</span>
          <span className="hidden max-w-[120px] truncate text-[13px] font-medium min-[1400px]:block">{nome}</span>
          <button onClick={sair} title="Sair" className="grid size-8 place-items-center rounded-lg text-muted hover:bg-slate-100 hover:text-ink"><LogOut className="size-4" /></button>
        </div>
      </div>
    </header>
  );
}

// Menu suspenso com os módulos liberados: o botão mostra onde você está; fecha ao escolher, clicar fora ou Esc.
function MenuModulos({ rota, modulos }: { rota: string; modulos: typeof MODULOS }) {
  const [aberto, setAberto] = useState(false), ref = useRef<HTMLDivElement>(null), atual = modulos.find((m) => m.ativo(rota)) || MODULOS.find((m) => m.ativo(rota));
  useEffect(() => setAberto(false), [rota]);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    document.addEventListener("mousedown", fora); window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); window.removeEventListener("keydown", esc); };
  }, [aberto]);
  const Icone = atual?.icone || Menu;
  return (
    <div ref={ref} className="relative ml-1 shrink-0">
      <button onClick={() => setAberto(!aberto)} aria-expanded={aberto} aria-haspopup="menu"
        className={cx("inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[13px] font-medium transition hover:bg-slate-50", aberto && "bg-slate-50")}>
        <Icone className="size-4 shrink-0" /><span className="max-w-[140px] truncate">{atual?.n || "Menu"}</span><ChevronDown className={cx("size-4 text-muted transition", aberto && "rotate-180")} />
      </button>
      {aberto && (
        <div role="menu" className="anim-entra absolute left-0 top-11 z-40 w-60 overflow-hidden rounded-xl border border-line bg-white py-1.5 shadow-xl">
          {modulos.map((m) => (
            <Link key={m.href} role="menuitem" href={m.href} onClick={() => setAberto(false)}
              className={cx("flex items-center gap-2.5 px-3.5 py-2 text-[13.5px] transition", m.ativo(rota) ? "bg-slate-100 font-semibold text-ink" : "text-slate-700 hover:bg-slate-50 hover:text-ink")}>
              <m.icone className="size-4 shrink-0" />{m.n}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
