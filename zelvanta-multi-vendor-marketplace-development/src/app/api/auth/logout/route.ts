import { clearSession } from "@/lib/auth";
import { requestSecurity } from "@/lib/security";

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 30);
  if (blocked) return blocked;
  await clearSession();
  return Response.json({ ok: true });
}
