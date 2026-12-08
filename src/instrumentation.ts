// Roda uma vez quando o servidor sobe: confere a estrutura do banco do Lieto antes de qualquer rotina.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const ddl = await import("@/lib/server/ddl");
  const s = await ddl.verificar();
  const ruins = s.rotinas.filter((r) => !r.ok);
  if (s.erro) console.error("\n[CONFORMIDADE] Não foi possível ler a estrutura do Lieto:", s.erro, "\n");
  else if (!s.homologado) console.warn("\n[CONFORMIDADE] Estrutura do banco ainda NÃO homologada. Gravações no Lieto bloqueadas até homologar em /sistema.\n");
  else if (ruins.length) {
    console.error("\n" + "!".repeat(70) + "\n[CONFORMIDADE] O BANCO DO LIETO MUDOU. Rotinas BLOQUEADAS para gravação:");
    for (const r of ruins) console.error(`  - ${r.nome}: ${r.diferencas.map((d) => d.objeto).join(", ")}`);
    console.error("Confira em /sistema antes de homologar.\n" + "!".repeat(70) + "\n");
  } else console.log(`[CONFORMIDADE] OK: estrutura do Lieto (versão ${s.versaoLieto}) igual à homologada.`);
  // pasta de XML (com subpastas): lê a cada 10 s (sem pasta definida, não faz nada)
  const xml = await import("@/lib/server/xml");
  const imp = await import("@/lib/server/xmlimport");
  setInterval(() => { xml.varrer().catch((e) => console.error("[XML]", e)).then(() => imp.conferirNoLieto()).catch((e) => console.error("[XML]", e)).then(() => imp.processar()).catch((e) => console.error("[XML]", e)); }, 10_000).unref?.();
  // integração de pedidos: reenvia faturamentos pendentes para o webhook dos parceiros
  const integ = await import("@/lib/server/integracao");
  setInterval(() => integ.enviarPendentes().catch((e) => console.error("[INTEGRACAO]", e)), 30_000).unref?.();
  // lança no Lieto o que ficou pronto e traz o faturamento do Lieto de volta
  setInterval(() => integ.sincronizar().catch((e) => console.error("[INTEGRACAO]", e)), 60_000).unref?.();
  // fila livre de tarefas: descobre o que entrou e o que foi pego ou concluído (a 1ª passada logo ao subir)
  const tarefas = await import("@/lib/server/tarefas");
  // depois de cada passada, o aviso com a tela apagada (Web Push) do que é novo e do que espera há 30 min
  const avisos = await import("@/lib/server/avisos");
  const vigiar = () => tarefas.vigiar().catch((e) => console.error("[TAREFAS]", e)).then(() => avisos.avisarPendentes()).catch((e) => console.error("[AVISOS]", e));
  setTimeout(vigiar, 5_000); setInterval(vigiar, 30_000).unref?.();
  // reconfere a cada 10 minutos (alguém pode atualizar o Lieto com o sistema no ar)
  setInterval(() => ddl.verificar().catch(() => {}), 10 * 60_000).unref?.();
}
