"use client";
import { FormKit } from "@/components/movimentos";
import { TelaComHistorico } from "@/components/historico";
export default function Pagina() { return <TelaComHistorico titulo="Kit" tipo="kit" form={(p) => <FormKit {...p} />} />; }
