// Coletor: a faixa de tarefa nova aparece em qualquer tela (fila livre, design/pages/tarefas-coletor_v1.html)
import { AvisoTarefas } from "@/components/tarefas";

export default function ColetorLayout({ children }: { children: React.ReactNode }) {
  return <>{children}<AvisoTarefas /></>;
}
