import type { MetadataRoute } from "next";

// Permite "Adicionar à tela inicial" (no iPhone, as notificações push só funcionam assim).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Wolf System",
    short_name: "Wolf",
    description: "Atendimento e CRM no WhatsApp",
    start_url: "/chatbot",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0F766E",
    icons: [
      { src: "/logo.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/favicon.ico", sizes: "any", type: "image/x-icon" },
    ],
  };
}
