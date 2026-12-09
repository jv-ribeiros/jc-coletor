import type { MetadataRoute } from "next";
import { nomeEmpresa } from "@/lib/server/marca";

// App instalável: abre direto no coletor. Tela cheia é escolha do aparelho (Ajustes).
// Ícone e nome são da empresa desta instalação (logo do Lieto): com vários clientes no mesmo celular, "Coletor Lieto" confundia.
export const dynamic = "force-dynamic";
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const emp = await nomeEmpresa();
  return {
    id: "/coletor", name: emp ? `Coletor ${emp}` : "Coletor Lieto", short_name: "Coletor", start_url: "/coletor", scope: "/", display: "standalone",
    orientation: "portrait", background_color: "#273442", theme_color: "#273442", lang: "pt-BR",
    icons: [{ src: "/marca/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "/marca/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" }, { src: "/marca/icone-mask-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
  };
}
