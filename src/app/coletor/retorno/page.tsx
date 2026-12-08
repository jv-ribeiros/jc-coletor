"use client";
import { FormRetorno } from "@/components/retorno";
import { TelaComHistorico } from "@/components/historico";
export default function Pagina() { return <TelaComHistorico titulo="Retorno de mercadorias" tipo="retorno" form={(p) => <FormRetorno {...p} />} />; }
