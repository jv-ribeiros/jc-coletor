"use client";
// Coletor › Avisos (sino do início). design/pages/tarefas-coletor_v1.html, estados ativar · ajustes · semhttps.
// Explica ANTES de o Android perguntar: quem nega sem entender só libera de novo nas configurações do Android.
import { useCallback, useEffect, useState } from "react";
import { BellRing, Check } from "lucide-react";
import { Tela } from "@/components/coletor";
import { useToast } from "@/components/ui";
import { api, ls, type Row } from "@/lib/client";
import { avisosSuportados } from "@/components/tarefas";

type Estado = "carregando" | "semhttps" | "negado" | "ativar" | "ajustes";
const chaveBytes = (s: string) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function registro() { await navigator.serviceWorker.register("/sw.js").catch(() => {}); return navigator.serviceWorker.ready; }
const aparelho = () => { const a = navigator.userAgent.match(/Android [\d.]+/)?.[0] || ""; return [ls.get("disp", ""), a].filter(Boolean).join(" · ") || "Este aparelho"; };

export default function Avisos() {
  const toast = useToast();
  const [st, setSt] = useState<Estado>("carregando"), [d, setD] = useState<Row | null>(null), [sub, setSub] = useState<PushSubscription | null>(null), [oc, setOc] = useState(false);
  const ler = useCallback(async () => {
    if (!avisosSuportados()) return setSt("semhttps");
    if (Notification.permission === "denied") return setSt("negado");
    const s = await (await registro()).pushManager.getSubscription(); setSub(s);
    const r = await api<Row>(`avisos/minha?endpoint=${encodeURIComponent(s?.endpoint || "")}`); setD(r);
    setSt(s && r.inscricao && Notification.permission === "granted" ? "ajustes" : "ativar");
  }, []);
  useEffect(() => { ler().catch((e) => { toast((e as Error).message, "erro"); setSt("ativar"); }); }, [ler, toast]);

  const salvar = async (s: PushSubscription, o: Row) => { const r = await api<Row>("avisos/inscrever", { ...s.toJSON(), ...o, dispositivo: aparelho() }); setD(r); return r; };
  async function ligar() {
    setOc(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") { setSt(Notification.permission === "denied" ? "negado" : "ativar"); return; }
      const reg = await registro(), { publica } = await api<Row>("avisos/chave");
      let s = await reg.pushManager.getSubscription();
      // inscrição de outra chave (ex.: servidor reinstalado): refaz
      if (s && s.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== publica) { await s.unsubscribe(); s = null; }
      s ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBytes(publica) });
      setSub(s); await salvar(s, { tipos: (d?.tipos as Row[] | undefined)?.map((t) => t.id) }); setSt("ajustes"); ls.set("avisos.dispensado", false);
      toast("Avisos ligados neste coletor.");
    } catch (e) { toast(`Não foi possível ligar: ${(e as Error).message}`, "erro"); } finally { setOc(false); }
  }
  async function mudar(o: Row) {
    if (!sub || !d?.inscricao) return;
    const i = d.inscricao, novo = { tipos: i.tipos, repetir: i.repetir, turnoIni: i.turnoIni, turnoFim: i.turnoFim, ...o };
    setD({ ...d, inscricao: { ...i, ...novo } });
    try { await salvar(sub, novo); } catch (e) { toast((e as Error).message, "erro"); ler(); }
  }
  async function testar() {
    setOc(true);
    try { const r = await api<Row>("avisos/teste", { endpoint: sub?.endpoint }); toast(r.ok ? "Aviso de teste enviado. Deve chegar em segundos." : `O serviço de avisos recusou (${r.status}): ${r.erro || "sem detalhe"}`, r.ok ? undefined : "erro"); }
    catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }
  async function desligar() {
    setOc(true);
    try { if (sub) { await api("avisos/desligar", { endpoint: sub.endpoint }); await sub.unsubscribe(); } setSub(null); setSt("ativar"); toast("Avisos desligados neste coletor."); }
    catch (e) { toast((e as Error).message, "erro"); } finally { setOc(false); }
  }

  const i = d?.inscricao as Row | undefined, tipos = (d?.tipos as Row[] | undefined) || [];
  return (
    <Tela titulo="Avisos" sub="Neste coletor">
      {st === "carregando" && <><span className="sk vaga-heroi" /><span className="sk linha" /></>}
      {st === "semhttps" && <>
        <div className="aviso-a"><div><b className="block text-[19px]">Aviso com a tela apagada indisponível</b>Este coletor está num endereço sem HTTPS. Aqui você só é avisado com o app aberto (faixa, vibração e som).</div></div>
        <div className="op"><div><span>Faixa com o app aberto</span><i className="chv on" /></div><div><span>Aviso com a tela apagada<small>Precisa do endereço HTTPS</small></span><i className="chv off" /></div></div>
        <p className="cxt">Abra o endereço novo (https://….coletor.portaljc.com.br/coletor) e instale o app por ele. Não precisa instalar certificado.</p>
      </>}
      {st === "negado" && <>
        <div className="aviso-a"><div><b className="block text-[19px]">O Android está bloqueando os avisos</b>Alguém tocou em "Não permitir". Só dá para liberar nas configurações do Android.</div></div>
        <p className="cxt">Configurações › Apps › Coletor (ou Chrome) › Notificações › <b>Permitir</b>. Depois volte aqui.</p>
        <button className="bt2" onClick={() => ler()}>Já liberei, conferir de novo</button>
      </>}
      {st === "ativar" && <>
        <div className="cxt grande"><BellRing className="mb-1 size-8" /><b>Avisar quando chegar tarefa</b>{tipos.length ? tipos.map((t) => t.nome.toLowerCase()).join(", ").replace(/^./, (c) => c.toUpperCase()) : "Pedido liberado, compra para receber e inventário do dia"}. Chega mesmo com a tela apagada.</div>
        {Notification.permission === "default" && <p className="cxt">Na próxima tela o Android vai perguntar <b>&quot;Permitir que o Coletor envie notificações?&quot;</b>. Toque em <b>Permitir</b>.</p>}
        {!tipos.length && d && <p className="cxt">Seu usuário não tem nenhuma rotina com tarefa (conferência, recebimento ou inventário). Peça a liberação.</p>}
        <span className="flex-1" />
        <button className="bt1" disabled={oc || (!!d && !tipos.length)} onClick={ligar}>{oc ? "Ligando…" : "Ligar avisos"}</button>
        <button className="bt2" onClick={() => { ls.set("avisos.dispensado", true); history.back(); }}>Agora não</button>
      </>}
      {st === "ajustes" && i && <>
        <div className={i.erro ? "aviso-e" : "cxt ok"}><div><b className="block text-[17px]">{i.erro ? "Os avisos estão falhando" : <><Check className="mr-1 inline size-5" />Avisos ligados</>}</b>{i.erro || (i.ultimoRecebido ? `Último aviso recebido: ${i.ultimoRecebido.slice(8, 10)}/${i.ultimoRecebido.slice(5, 7)} às ${i.ultimoRecebido.slice(11, 16)}.` : "Nenhum aviso recebido ainda.")}</div></div>
        <div className="op">
          {tipos.map((t) => { const on = (i.tipos as string[]).includes(t.id); return (
            <button key={t.id} onClick={() => mudar({ tipos: on ? i.tipos.filter((x: string) => x !== t.id) : [...i.tipos, t.id] })}><span>{t.nome}<small>{t.id === "conferencia" ? "Pedido liberado no PCP" : t.id === "recebimento" ? "Pedido de compra liberado" : "Programado para hoje"}</small></span><i className={`chv ${on ? "on" : ""}`} /></button>); })}
          <button onClick={() => mudar({ repetir: !i.repetir })}><span>Avisar de novo se ninguém pegar em 30 min</span><i className={`chv ${i.repetir ? "on" : ""}`} /></button>
          <button onClick={() => mudar(i.turnoIni ? { turnoIni: null, turnoFim: null } : { turnoIni: "07:00", turnoFim: "17:00" })}><span>Só no meu horário{i.turnoIni && <small>Fora dele o aviso não chega (a fila continua mostrando)</small>}</span><i className={`chv ${i.turnoIni ? "on" : ""}`} /></button>
          {i.turnoIni && <div className="flex items-center gap-2 py-3"><span className="!flex-none">Das</span><input type="time" className="hr" value={i.turnoIni} onChange={(e) => e.target.value && mudar({ turnoIni: e.target.value })} /><span className="!flex-none">às</span><input type="time" className="hr" value={i.turnoFim} onChange={(e) => e.target.value && mudar({ turnoFim: e.target.value })} /></div>}
        </div>
        <button className="bt2" disabled={oc} onClick={testar}>Mandar um aviso de teste</button>
        <button className="bt2 !min-h-[56px] !bg-transparent !text-[15px] text-muted" disabled={oc} onClick={desligar}>Desligar os avisos neste coletor</button>
      </>}
    </Tela>
  );
}
