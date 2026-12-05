import type { MetadataRoute } from "next";

/** Permite "Adicionar à tela inicial" no celular (usado pelos apontadores da fábrica e da montagem). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Otimiza+ ERP",
    short_name: "Otimiza+",
    start_url: "/apontar",
    display: "standalone",
    background_color: "#F4F6F8",
    theme_color: "#1E3A5F",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
