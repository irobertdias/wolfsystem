import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// ═══════════════════════════════════════════════════════════════════════════
// 🔐 Troca de senha derruba os outros logins (só no servidor)
// ───────────────────────────────────────────────────────────────────────────
// - Quem trocou a própria senha: encerra todas as sessões MENOS a dele.
// - Admin trocou a senha de outro usuário: encerra TODAS as sessões do alvo
//   (o alvo entra de novo com a senha nova).
// As outras máquinas saem assim que a tela checa a sessão (AuthGuard) ou na
// próxima chamada à API.
// ═══════════════════════════════════════════════════════════════════════════

/** Encerra todas as sessões do dono do token, menos a do próprio token. */
export async function encerrarOutrasSessoes(banco: SupabaseClient, tokenDoUsuario: string): Promise<boolean> {
  const { error } = await banco.auth.admin.signOut(tokenDoUsuario, "others");
  if (error) console.error("[encerrar-sessoes] others:", error.message);
  return !error;
}

/**
 * Encerra todas as sessões de um usuário cuja senha acabou de ser trocada por outra pessoa.
 * Entra com a senha nova numa sessão descartável e usa o token dela pra sair "global".
 */
export async function encerrarTodasSessoes(banco: SupabaseClient, email: string, senhaNova: string): Promise<boolean> {
  try {
    const temporario = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await temporario.auth.signInWithPassword({ email, password: senhaNova });
    if (error || !data.session?.access_token) {
      console.error("[encerrar-sessoes] login temporário:", error?.message || "sem sessão");
      return false;
    }
    const { error: erroSair } = await banco.auth.admin.signOut(data.session.access_token, "global");
    if (erroSair) console.error("[encerrar-sessoes] global:", erroSair.message);
    return !erroSair;
  } catch (e) {
    console.error("[encerrar-sessoes] falhou:", (e as Error).message);
    return false;
  }
}
