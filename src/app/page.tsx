"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface UserProfile {
  id: string;
  email: string | null;
  name: string | null;
  city: string;
  address: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  defaultBudgetPaise: number;
}

interface CartView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpenNow: boolean;
  } | null;
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPriceRupees: number;
    lineTotalPaise: number;
  }>;
  itemCount: number;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  totalRupees: number;
  requiresHighValueConfirmation: boolean;
}

interface OrderView {
  id: string;
  restaurantName: string;
  status:
    | "PLACED"
    | "ACCEPTED"
    | "PREPARING"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "CANCELLED";
  totalRupees: number;
  etaMinutes: number;
  deliveryAddress: string;
  items: Array<{ dishId: string; dishName: string; quantity: number; lineTotalPaise: number }>;
}

const ORDER_STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

const QUICK_PROMPTS = [
  "Order something spicy under 300 in 30 minutes",
  "Show me top rated restaurants here",
  "Make it two",
  "Preview my order",
];

export default function GeniePage() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [sessionAllergens, setSessionAllergens] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const convIdRef = useRef<string | undefined>(undefined);
  convIdRef.current = conversationId;

  const refreshCartAndOrders = useCallback(async () => {
    try {
      const [cRes, oRes] = await Promise.all([fetch("/api/cart"), fetch("/api/orders")]);
      if (cRes.ok) {
        const cJson = (await cRes.json()) as { cart: CartView };
        setCart(cJson.cart);
      }
      if (oRes.ok) {
        const oJson = (await oRes.json()) as { orders: OrderView[] };
        setOrders(oJson.orders);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    async function init() {
      const res = await fetch("/api/auth/profile");
      if (res.status === 401) {
        router.replace("/login");
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { user: UserProfile };
        setUser(data.user);
        await refreshCartAndOrders();
        const chatRes = await fetch("/api/chat");
        if (chatRes.ok) {
          const chatData = (await chatRes.json()) as {
            conversation: { id: string; sessionAllergens?: string[] } | null;
          };
          if (chatData.conversation) {
            setConversationId(chatData.conversation.id);
            setSessionAllergens(chatData.conversation.sessionAllergens ?? []);
          }
        }
      }
      setAuthChecked(true);
    }
    void init();
  }, [router, refreshCartAndOrders]);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: () => ({ conversationId: convIdRef.current }),
        fetch: async (url, init) => {
          const res = await fetch(url, init);
          const cid = res.headers.get("X-Conversation-Id");
          if (cid) setConversationId(cid);
          const sa = res.headers.get("X-Session-Allergens");
          if (sa) {
            try {
              setSessionAllergens(JSON.parse(sa) as string[]);
            } catch {
              // ignore
            }
          }
          return res;
        },
      }),
    []
  );

  const { messages, sendMessage, status, error, setMessages } = useChat({
    transport,
    onFinish: () => {
      void refreshCartAndOrders();
    },
  });

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  // Live SSE tracking for active orders with auto-reconnect
  const activeOrder = orders.find(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
  );
  const activeOrderId = activeOrder?.id;

  useEffect(() => {
    if (!activeOrderId) return;
    let closed = false;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      if (closed) return;
      es = new EventSource(`/api/orders/${activeOrderId}/stream`);
      es.onmessage = (ev) => {
        try {
          const updated = JSON.parse(ev.data) as OrderView;
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
          if (updated.status === "DELIVERED" || updated.status === "CANCELLED") {
            es?.close();
          }
        } catch {
          // ignore
        }
      };
      es.onerror = () => {
        es?.close();
        if (!closed) {
          retryTimer = setTimeout(connect, 3000);
        }
      };
    }

    connect();
    return () => {
      closed = true;
      es?.close();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [activeOrderId]);

  async function handleUpdateQty(dishId: string, quantity: number) {
    const res = await fetch("/api/cart", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dishId, quantity }),
    });
    if (res.ok) {
      const data = (await res.json()) as { cart: CartView };
      setCart(data.cart);
    }
  }

  async function handleClearCart() {
    const res = await fetch("/api/cart", { method: "DELETE" });
    if (res.ok) {
      const data = (await res.json()) as { cart: CartView };
      setCart(data.cart);
    }
  }

  async function handleCancelOrder(orderId: string) {
    const res = await fetch(`/api/orders/${orderId}`, { method: "POST" });
    if (res.ok) {
      await refreshCartAndOrders();
    }
  }

  async function handleSaveSessionAllergens() {
    if (!user) return;
    const merged = Array.from(new Set([...user.allergens, ...sessionAllergens]));
    const res = await fetch("/api/auth/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allergens: merged }),
    });
    if (res.ok) {
      const data = (await res.json()) as { user: UserProfile };
      setUser(data.user);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  function handleNewChat() {
    setConversationId(undefined);
    setSessionAllergens([]);
    setMessages([]);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || status === "streaming" || status === "submitted") return;
    setInput("");
    await sendMessage({ text });
  }

  if (!authChecked || !user) {
    return (
      <div className="app-shell" style={{ padding: 32, textAlign: "center" }}>
        Loading Twiggy Genie...
      </div>
    );
  }

  const unsavedAllergens = sessionAllergens.filter((a) => !user.allergens.includes(a));

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          Twiggy Genie
        </div>
        <div className="profile-pills">
          <span className="pill">{user.city}</span>
          <span className="pill pill-accent">diet: {user.diet}</span>
          <span className="pill">
            allergens: {user.allergens.length > 0 ? user.allergens.join(", ") : "none"}
          </span>
          <span className="pill">budget: ₹{user.defaultBudgetPaise / 100}</span>
          <button type="button" className="btn btn-sm" onClick={handleNewChat}>
            New Chat
          </button>
          <button type="button" className="btn btn-sm" onClick={handleLogout}>
            Log Out
          </button>
        </div>
      </header>

      <main className="main-grid">
        {/* LEFT COLUMN: STREAMING CHAT + VISIBLE TOOL TRACE */}
        <section className="panel chat-panel">
          <div className="panel-header">
            <h2 className="panel-title">Chat with Genie</h2>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
              {status === "streaming" ? "Thinking & calling tools..." : "Connected via MCP"}
            </span>
          </div>

          {unsavedAllergens.length > 0 && (
            <div className="banner">
              <span>
                Session allergy active: <strong>{unsavedAllergens.join(", ")}</strong>
              </span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={handleSaveSessionAllergens}
              >
                Save to profile
              </button>
            </div>
          )}

          <div className="chat-messages">
            {messages.length === 0 && (
              <div style={{ color: "var(--text-muted)", fontSize: 14 }}>
                Ask me to find food in {user.city}, filter by spice/price/ETA, edit your cart, or
                preview an order.
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`msg ${m.role === "user" ? "msg-user" : "msg-assistant"}`}
              >
                {m.parts.map((part, idx) => {
                  if (part.type === "text") {
                    return <div key={idx}>{part.text}</div>;
                  }
                  if (isToolUIPart(part)) {
                    const toolName =
                      "toolName" in part && typeof part.toolName === "string"
                        ? part.toolName
                        : part.type.replace(/^tool-/, "");
                    const isErr = part.state === "output-error";
                    return (
                      <details key={idx} className="tool-trace">
                        <summary>
                          <span className={`pill ${isErr ? "pill-danger" : "pill-accent"}`}>
                            {toolName}
                          </span>
                          <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                            {part.state}
                          </span>
                        </summary>
                        <pre>
                          {JSON.stringify(
                            {
                              input: part.input,
                              output: "output" in part ? part.output : undefined,
                              error: "errorText" in part ? part.errorText : undefined,
                            },
                            null,
                            2
                          )}
                        </pre>
                      </details>
                    );
                  }
                  return null;
                })}
              </div>
            ))}
            {error && <div className="error-box">{error.message}</div>}
            <div ref={chatEndRef} />
          </div>

          <div className="chips">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                className="chip"
                onClick={() => setInput(q)}
              >
                {q}
              </button>
            ))}
          </div>

          <form className="chat-form" onSubmit={onSubmit}>
            <input
              className="chat-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Order something spicy under 300..."
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!input.trim() || status === "streaming" || status === "submitted"}
            >
              Send
            </button>
          </form>
        </section>

        {/* RIGHT COLUMN: LIVE CART + LIVE ORDER TRACKING */}
        <div className="right-stack">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Live Cart</h2>
              {cart && cart.items.length > 0 && (
                <button type="button" className="btn btn-sm" onClick={handleClearCart}>
                  Clear
                </button>
              )}
            </div>
            <div className="cart-body">
              {!cart || cart.items.length === 0 ? (
                <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                  Your cart is empty.
                </div>
              ) : (
                <>
                  {cart.restaurant && (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong>{cart.restaurant.name}</strong>
                      <span className="pill">
                        {cart.restaurant.isOpenNow ? "Open" : "Closed"}
                      </span>
                    </div>
                  )}

                  {cart.items.map((item) => (
                    <div key={item.dishId} className="cart-item">
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 500 }}>{item.name}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          ₹{item.unitPriceRupees} × {item.quantity} = ₹{item.lineTotalPaise / 100}
                        </div>
                      </div>
                      <div className="qty-controls">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleUpdateQty(item.dishId, item.quantity - 1)}
                        >
                          -
                        </button>
                        <span style={{ fontSize: 13, minWidth: 18, textAlign: "center" }}>
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleUpdateQty(item.dishId, item.quantity + 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}

                  <div className="totals-row">
                    <span>Subtotal</span>
                    <span>₹{cart.subtotalPaise / 100}</span>
                  </div>
                  <div className="totals-row">
                    <span>Delivery Fee</span>
                    <span>₹{cart.deliveryFeePaise / 100}</span>
                  </div>
                  <div className="totals-row">
                    <span>Taxes</span>
                    <span>₹{cart.taxPaise / 100}</span>
                  </div>
                  <div className="totals-row total">
                    <span>Total</span>
                    <span>₹{cart.totalRupees}</span>
                  </div>

                  {cart.requiresHighValueConfirmation && (
                    <div className="pill pill-danger" style={{ textAlign: "center" }}>
                      Total exceeds ₹2,000 — requires second confirmation to place
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Order Tracking</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void refreshCartAndOrders()}
              >
                Refresh
              </button>
            </div>
            <div className="cart-body">
              {orders.length === 0 ? (
                <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                  No orders yet.
                </div>
              ) : (
                orders.slice(0, 3).map((order) => {
                  const stepIdx = ORDER_STEPS.indexOf(
                    order.status as (typeof ORDER_STEPS)[number]
                  );
                  return (
                    <div
                      key={order.id}
                      style={{
                        paddingBottom: 12,
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong style={{ fontSize: 14 }}>{order.restaurantName}</strong>
                        <span
                          className={`pill ${
                            order.status === "CANCELLED" ? "pill-danger" : "pill-accent"
                          }`}
                        >
                          {order.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                        ₹{order.totalRupees} · ETA {order.etaMinutes} min · {order.deliveryAddress}
                      </div>

                      {order.status !== "CANCELLED" && (
                        <div className="status-steps">
                          {ORDER_STEPS.map((s, i) => (
                            <div
                              key={s}
                              className={`status-step ${i <= stepIdx ? "active" : ""}`}
                            >
                              {s.replace(/_/g, " ")}
                            </div>
                          ))}
                        </div>
                      )}

                      {order.status !== "CANCELLED" &&
                        order.status !== "OUT_FOR_DELIVERY" &&
                        order.status !== "DELIVERED" && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleCancelOrder(order.id)}
                          >
                            Cancel Order
                          </button>
                        )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
