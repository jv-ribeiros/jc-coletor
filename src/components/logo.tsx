"use client";
// Logo da empresa desta instalação (/marca/topo.png, do LOGO do Lieto). Sem logo, o ícone de sempre: nunca um quadro quebrado.
import { useState } from "react";
import { cx } from "@/components/ui";

export function LogoEmpresa({ className, reserva }: { className?: string; reserva: React.ReactNode }) {
  const [ok, setOk] = useState(true);
  // eslint-disable-next-line @next/next/no-img-element
  return ok ? <img src="/marca/topo.png" alt="" onError={() => setOk(false)} className={cx("w-auto object-contain", className)} /> : <>{reserva}</>;
}
