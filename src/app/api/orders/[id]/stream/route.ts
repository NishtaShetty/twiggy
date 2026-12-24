import { NextRequest } from "next/server";
import { requireRequestUser } from "@/core/http-auth";
import { handleApiError } from "@/core/http-commerce";
import { trackOrder } from "@/core/orders";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;

    // Verify order exists & belongs to user before opening stream
    const initial = await trackOrder(user, id);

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

        let lastStatus = initial.status;
        send(initial);

        if (lastStatus === "DELIVERED" || lastStatus === "CANCELLED") {
          cleanup();
          return;
        }

        interval = setInterval(async () => {
          if (closed) return;
          try {
            const current = await trackOrder(user, id);
            if (closed) return;
            if (current.status !== lastStatus) {
              lastStatus = current.status;
              send(current);
            }
            if (current.status === "DELIVERED" || current.status === "CANCELLED") {
              cleanup();
            }
          } catch {
            cleanup();
          }
        }, 5000);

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
