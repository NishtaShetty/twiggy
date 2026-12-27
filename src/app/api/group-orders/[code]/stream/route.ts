import { NextRequest } from "next/server";
import { getGroupOrderView } from "@/core/group-orders";
import { handleApiError } from "@/core/http-commerce";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const participantToken = req.nextUrl.searchParams.get("token") ?? undefined;
    const initial = await getGroupOrderView(code, participantToken);

    const encoder = new TextEncoder();
    let closed = false;
    let interval: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream({
      async start(controller) {
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (interval) {
            clearInterval(interval);
            interval = null;
          }
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        const send = (data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
          } catch {
            cleanup();
          }
        };

        let lastSnapshot = JSON.stringify({
          status: initial.status,
          totalPaise: initial.totalPaise,
          participants: initial.participants,
        });
        send(initial);

        if (initial.status !== "OPEN" || initial.isExpired) {
          cleanup();
          return;
        }

        interval = setInterval(async () => {
          if (closed) return;
          try {
            const current = await getGroupOrderView(code, participantToken);
            if (closed) return;
            const snap = JSON.stringify({
              status: current.status,
              totalPaise: current.totalPaise,
              participants: current.participants,
            });
            if (snap !== lastSnapshot) {
              lastSnapshot = snap;
              send(current);
            }
            if (current.status !== "OPEN" || current.isExpired) {
              cleanup();
            }
          } catch {
            cleanup();
          }
        }, 4000);

        req.signal.addEventListener("abort", cleanup);
      },
      cancel() {
        closed = true;
        if (interval) {
          clearInterval(interval);
          interval = null;
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
