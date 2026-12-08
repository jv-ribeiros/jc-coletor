"use client";
import { FormTransformacao } from "@/components/movimentos";
import { TelaComHistorico } from "@/components/historico";
export default function Pagina() { return <TelaComHistorico titulo="Transformação" tipo="transformacao" form={(p) => <FormTransformacao {...p} />} />; }
