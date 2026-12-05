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
    // 6.2: aparece como "Wolf" no Compartilhar do Android (foto/PDF do contrato → nova simulação).
    share_target: { action: "/compartilhar", method: "POST", enctype: "multipart/form-data", params: { title: "title", text: "text", files: [{ name: "arquivo", accept: ["image/*", "application/pdf", ".pdf"] }] } },
    icons: [
      { src: "/logo.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/favicon.ico", sizes: "any", type: "image/x-icon" },
    ],
  };
}
