// How outgoing email is sent, read from the environment. Pure (env passed in) so it can be tested.

export type EmailTransport =
  | { kind: "resend"; apiKey: string }
  | { kind: "smtp"; host: string; port: number; secure: boolean; user: string; pass: string }
  /** Nothing configured: messages are printed to the server log (development). */
  | { kind: "console" };

type Env = Record<string, string | undefined>;

const GMAIL_HOST = "smtp.gmail.com";

/**
 * Resend when RESEND_API_KEY is set; otherwise SMTP when SMTP_USER and SMTP_PASSWORD are set
 * (SMTP_HOST defaults to Gmail, SMTP_PORT to 465 with TLS); otherwise the console fallback.
 */
export function resolveEmailTransport(env: Env): EmailTransport {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (apiKey) return { kind: "resend", apiKey };

  const user = env.SMTP_USER?.trim();
  const rawPass = env.SMTP_PASSWORD;
  if (user && rawPass?.trim()) {
    const host = env.SMTP_HOST?.trim() || GMAIL_HOST;
    const port = Number(env.SMTP_PORT?.trim() || 465);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error("SMTP_PORT is not a valid port.");
    // Google shows app passwords in groups of four ("abcd efgh ijkl mnop"); the spaces aren't part of it.
    const pass = host === GMAIL_HOST ? rawPass.replace(/\s+/g, "") : rawPass;
    // 465 is implicit TLS; other ports (587) upgrade with STARTTLS.
    return { kind: "smtp", host, port, secure: port === 465, user, pass };
  }

  return { kind: "console" };
}

/** EMAIL_FROM, or a default that the chosen transport can actually send from. */
export function resolveEmailFrom(env: Env, transport: EmailTransport, appName: string): string {
  const configured = env.EMAIL_FROM?.trim();
  if (configured) return configured;
  // Gmail only sends as the signed-in account (or its verified aliases).
  if (transport.kind === "smtp") return `${appName} <${transport.user}>`;
  return `${appName} <onboarding@resend.dev>`;
}
