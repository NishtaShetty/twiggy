import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  type UIMessage,
} from "ai";
import { and, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { extractSessionConstraints } from "@/agent/consent";
import { buildGenieSystemPrompt, createGenieMcpToolset, getGeminiModelChain } from "@/agent/genie";
import type { AuthenticatedUser } from "@/core/auth";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { getUserOrderMemory } from "@/core/orders";
import { getContextualSuggestions } from "@/core/suggestions";
import { getDb } from "@/db";
import { conversations, messages as messagesTable, type DietType } from "@/db/schema";

function stricterDiet(profileDiet: DietType, sessionDiet?: DietType | null): DietType {
  if (!sessionDiet) return profileDiet;
  const rank: Record<DietType, number> = { jain: 4, veg: 3, eggetarian: 2, nonveg: 1 };
  return rank[sessionDiet] > rank[profileDiet] ? sessionDiet : profileDiet;
}

function trimUiMessagesForContext(messages: UIMessage[]): UIMessage[] {
  return messages
    .slice(-6)
    .map((m) => {
      const kept: UIMessage["parts"] = [];
      for (const p of m.parts) {
        if (p.type === "text") {
          kept.push(p);
        } else if (
          (p.type === "tool-preview_order" ||
            ("toolName" in p && p.toolName === "preview_order")) &&
          "state" in p &&
          p.state === "output-available" &&
          "output" in p &&
          p.output &&
          typeof p.output === "object" &&
          "confirmationId" in p.output &&
          typeof (p.output as { confirmationId?: unknown }).confirmationId === "string"
        ) {
          kept.push({
            type: "text",
            text: `[Order preview generated: confirmation_id=${(p.output as { confirmationId: string }).confirmationId}]`,
          });
        }
      }
      return { ...m, parts: kept };
    })
    .filter((m) => m.parts.length > 0);
}

function getTextFromUIMessage(msg: UIMessage): string {
  return msg.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join(" ")
    .trim();
}

function extractPriorPreviewIds(dbMessages: Array<{ toolCalls: unknown[] | null }>): string[] {
  const ids: string[] = [];
  for (const m of dbMessages) {
    if (!Array.isArray(m.toolCalls)) continue;
    for (const tc of m.toolCalls) {
      if (tc && typeof tc === "object" && "confirmationId" in tc) {
        const cid = (tc as { confirmationId?: unknown }).confirmationId;
        if (typeof cid === "string") ids.push(cid);
      }
    }
  }
  return ids;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const db = getDb();

    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, user.id))
      .orderBy(desc(conversations.updatedAt))
      .limit(1);

    if (!conv) {
      return NextResponse.json({ conversation: null, messages: [] }, { status: 200 });
    }

    const history = await db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, conv.id))
      .orderBy(messagesTable.createdAt);

    return NextResponse.json({ conversation: conv, messages: history }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRequestUser(req);
    const body = (await req.json()) as {
      messages: UIMessage[];
      conversationId?: string;
    };

    const uiMessages = Array.isArray(body.messages) ? body.messages : [];
    const lastUserMsg = [...uiMessages].reverse().find((m) => m.role === "user");
    const lastUserText = lastUserMsg ? getTextFromUIMessage(lastUserMsg) : "";

    const db = getDb();
    let conv: typeof conversations.$inferSelect | undefined;

    if (body.conversationId) {
      const [found] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, body.conversationId), eq(conversations.userId, user.id)))
        .limit(1);
      conv = found;
    }

    if (!conv) {
      const [created] = await db
        .insert(conversations)
        .values({ userId: user.id, title: lastUserText.slice(0, 60) || "New order" })
        .returning();
      conv = created;
    }

    if (!conv) throw new Error("Failed to initialize conversation");

    // Detect mid-chat diet/allergy limits and apply in code for this session
    const detected = extractSessionConstraints(lastUserText);
    const mergedSessionAllergens = Array.from(
      new Set([...(conv.sessionAllergens ?? []), ...detected.detectedAllergens])
    );
    const mergedSessionDiet = detected.detectedDiet
      ? stricterDiet(conv.sessionDiet ?? user.diet, detected.detectedDiet)
      : conv.sessionDiet;

    await db
      .update(conversations)
      .set({
        sessionAllergens: mergedSessionAllergens,
        sessionDiet: mergedSessionDiet,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));

    if (lastUserText) {
      await db.insert(messagesTable).values({
        conversationId: conv.id,
        role: "user",
        content: lastUserText,
      });
    }

    const priorMsgs = await db
      .select({ toolCalls: messagesTable.toolCalls })
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, conv.id));
    const priorPreviewIds = extractPriorPreviewIds(priorMsgs);

    const effectiveUser: AuthenticatedUser = {
      ...user,
      diet: stricterDiet(user.diet, mergedSessionDiet),
      allergens: Array.from(new Set([...user.allergens, ...mergedSessionAllergens])),
    };

    const { tools, close } = await createGenieMcpToolset({
      user: effectiveUser,
      lastUserMessage: lastUserText,
      priorPreviewIds,
    });

    const [pastOrderMemory, contextualSuggestions] = await Promise.all([
      getUserOrderMemory(user.id),
      getContextualSuggestions({ city: effectiveUser.city }),
    ]);
    const modelMessages = await convertToModelMessages(trimUiMessagesForContext(uiMessages));
    const modelChain = getGeminiModelChain();

    const isRetryableProviderError = (err: unknown): boolean => {
      const s = err instanceof Error ? err.message : String(err);
      const code = (err as { statusCode?: number })?.statusCode;
      return (
        code === 429 ||
        code === 403 ||
        code === 404 ||
        code === 503 ||
        /rate limit|rate_limit_exceeded|429|tool call validation failed|tool_use_failed|quota|permission_denied|suspended|not_found|no longer available|unavailable|overloaded/i.test(
          s
        )
      );
    };

    const stream = createUIMessageStream({
      execute: async ({ writer }) => {
        try {
          let lastErr: unknown;
          for (const entry of modelChain) {
            let emitted = false;
            try {
              const result = streamText({
                model: entry.model,
                system: buildGenieSystemPrompt(
                  effectiveUser,
                  pastOrderMemory,
                  contextualSuggestions.summary
                ),
                messages: modelMessages,
                tools,
                maxOutputTokens: 1024,
                maxRetries: 1,
                stopWhen: stepCountIs(5),
                onFinish: async ({ text, steps }) => {
                  const toolSummaries: Array<Record<string, unknown>> = [];
                  for (const step of steps) {
                    for (const tr of step.toolResults) {
                      const output = tr.output as Record<string, unknown> | undefined;
                      toolSummaries.push({
                        toolName: tr.toolName,
                        confirmationId:
                          output && typeof output === "object" && "confirmationId" in output
                            ? output.confirmationId
                            : undefined,
                        orderId:
                          output && typeof output === "object" && "id" in output
                            ? output.id
                            : undefined,
                      });
                    }
                  }
                  await db.insert(messagesTable).values({
                    conversationId: conv.id,
                    role: "assistant",
                    content: text,
                    toolCalls: toolSummaries,
                  });
                },
              });

              const uiStream = result.toUIMessageStream();
              const reader = uiStream.getReader();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value.type === "error") {
                  throw new Error(value.errorText);
                }
                emitted = true;
                writer.write(value);
              }
              return;
            } catch (err) {
              lastErr = err;
              if (!emitted && isRetryableProviderError(err)) {
                console.warn(`Model error on ${entry.id}, falling back to next model...`);
                continue;
              }
              throw err;
            }
          }
          throw lastErr ?? new Error("All Gemini models failed or were rate-limited.");
        } finally {
          await close();
        }
      },
    });

    return createUIMessageStreamResponse({
      stream,
      headers: {
        "X-Conversation-Id": conv.id,
        "X-Session-Allergens": JSON.stringify(mergedSessionAllergens),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
