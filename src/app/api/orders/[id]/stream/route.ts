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
    const stream = new ReadableStream({
      async start(controller) {
        let lastStatus = initial.status;
        const send = (data: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        };

        send(initial);

        if (lastStatus === "DELIVERED" || lastStatus === "CANCELLED") {
          controller.close();
          return;
        }

        const interval = setInterval(async () => {
          try {
            const current = await trackOrder(user, id);
            if (current.status !== lastStatus) {
              lastStatus = current.status;
              send(current);
            }
            if (current.status === "DELIVERED" || current.status === "CANCELLED") {
              clearInterval(interval);
              controller.close();
            }
          } catch {
            clearInterval(interval);
            controller.close();
          }
        }, 5000);

        req.signal.addEventListener("abort", () => {
          clearInterval(interval);
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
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
