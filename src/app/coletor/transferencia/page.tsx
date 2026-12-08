"use client";
import { FormTransferencia } from "@/components/movimentos";
import { TelaComHistorico } from "@/components/historico";
export default function Pagina() { return <TelaComHistorico titulo="Transferência" tipo="transferencia" form={(p) => <FormTransferencia {...p} />} />; }
