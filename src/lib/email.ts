export async function sendVerificationEmail(to: string, name: string, verificationUrl: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) return false;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        subject: "Verify your ZELVANTA email",
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#10213a"><h1>Welcome to ZELVANTA</h1><p>Hello ${escapeHtml(name)},</p><p>Confirm your email address to finish setting up your account.</p><p><a href="${escapeHtml(verificationUrl)}" style="display:inline-block;padding:14px 22px;background:#2859e8;color:white;text-decoration:none;border-radius:8px">Verify email</a></p><p>This link expires in 30 minutes. If you did not create this account, ignore this message.</p></div>`,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch (error) {
    console.error("Verification email could not be sent", error);
    return false;
  }
}

export async function sendPasswordResetEmail(to: string, name: string, resetUrl: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) return false;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        subject: "Reset your ZELVANTA password",
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#10213a"><h1>Password reset</h1><p>Hello ${escapeHtml(name)},</p><p>We received a request to reset your ZELVANTA password. Click the button below to choose a new password.</p><p><a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:14px 22px;background:#2859e8;color:white;text-decoration:none;border-radius:8px">Reset password</a></p><p>This link expires in 30 minutes and can be used only once. If you did not request this, you can safely ignore this message.</p></div>`,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch (error) {
    console.error("Password reset email could not be sent", error);
    return false;
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}
