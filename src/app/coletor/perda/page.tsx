"use client";
import { FormPerda } from "@/components/perda";
import { TelaComHistorico } from "@/components/historico";
export default function Pagina() { return <TelaComHistorico titulo="Perdas" tipo="perda" form={(p) => <FormPerda {...p} />} />; }
