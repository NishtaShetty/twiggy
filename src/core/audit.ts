import { getDb } from "@/db";
import { auditLogs } from "@/db/schema";

export type AuditAction = "PREVIEW" | "PLACE" | "CANCEL" | "BLOCKED";

export async function logAudit(params: {
  userId?: string | null;
  action: AuditAction;
  reasonCode?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const db = getDb();
    await db.insert(auditLogs).values({
      userId: params.userId ?? null,
      action: params.action,
      reasonCode: params.reasonCode ?? null,
      details: params.details ?? {},
    });
  } catch (err) {
    console.error("Audit log insert failed:", err);
  }
}
