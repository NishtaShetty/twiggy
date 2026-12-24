"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChatMessage } from "@/components/ChatMessage";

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

const SUGGESTION_PILLS = [
  { label: "🔥 Spicy under ₹300", text: "Order something spicy under 300 in 30 minutes" },
  { label: "⭐ Top rated near me", text: "Show me top rated restaurants here" },
  { label: "⚡ Fast delivery", text: "Find the fastest delivery options under 25 minutes" },
  { label: "🍛 Popular mains", text: "Recommend a popular main course within my budget" },
];

export default function GeniePage() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [sessionAllergens, setSessionAllergens] = useState<string[]>([]);
  const [drawerOpen, setDrawerOpen] = useState<"cart" | "orders" | null>(null);
  const [input, setInput] = useState("");
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const convIdRef = useRef<string | undefined>(undefined);
  const prevCartCountRef = useRef<number>(0);
  convIdRef.current = conversationId;

  const refreshCartAndOrders = useCallback(async (autoOpenOnAdd = false) => {
    try {
      const [cRes, oRes] = await Promise.all([fetch("/api/cart"), fetch("/api/orders")]);
      if (cRes.ok) {
        const cJson = (await cRes.json()) as { cart: CartView };
        const nextCount = cJson.cart?.itemCount ?? 0;
        if (autoOpenOnAdd && nextCount > prevCartCountRef.current) {
          setDrawerOpen("cart");
        }
        prevCartCountRef.current = nextCount;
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
        await refreshCartAndOrders(false);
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
      void refreshCartAndOrders(true);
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
      prevCartCountRef.current = data.cart?.itemCount ?? 0;
      setCart(data.cart);
    }
  }

  async function handleClearCart() {
    const res = await fetch("/api/cart", { method: "DELETE" });
    if (res.ok) {
      const data = (await res.json()) as { cart: CartView };
      prevCartCountRef.current = 0;
      setCart(data.cart);
    }
  }

  async function handleCancelOrder(orderId: string) {
    const res = await fetch(`/api/orders/${orderId}`, { method: "POST" });
    if (res.ok) {
      await refreshCartAndOrders(false);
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

  const isBusy = status === "streaming" || status === "submitted";

  const lastMessage = messages[messages.length - 1];
  const hasPendingPreview = useMemo(() => {
    if (!lastMessage || lastMessage.role !== "assistant") return false;
    return lastMessage.parts.some(
      (p) =>
        isToolUIPart(p) &&
        (("toolName" in p && p.toolName === "preview_order") || p.type === "tool-preview_order") &&
        p.state === "output-available"
    );
  }, [lastMessage]);

  async function submitText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isBusy) return;
    setInput("");
    await sendMessage({ text: trimmed });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submitText(input);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitText(input);
    }
  }

  if (!authChecked || !user) {
    return (
      <div className="sunset-shell" style={{ alignItems: "center", justifyContent: "center", color: "#fff" }}>
        Loading Twiggy Genie...
      </div>
    );
  }

  const unsavedAllergens = sessionAllergens.filter((a) => !user.allergens.includes(a));
  const isEmpty = messages.length === 0;
  const cartCount = cart?.itemCount ?? 0;

  return (
    <div className="sunset-shell">
      {/* Slim Left Icon Sidebar */}
      <aside className="icon-sidebar" aria-label="Primary navigation">
        <div className="sidebar-group">
          <div className="sidebar-logo" title="Twiggy Genie">
            T
          </div>

          <button
            type="button"
            className="sidebar-icon-btn"
            title="New Chat"
            aria-label="New Chat"
            onClick={handleNewChat}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>

          <button
            type="button"
            className={`sidebar-icon-btn ${drawerOpen === "cart" ? "active" : ""}`}
            title="Live Cart"
            aria-label="Live Cart"
            onClick={() => setDrawerOpen((prev) => (prev === "cart" ? null : "cart"))}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="9" cy="21" r="1" />
              <circle cx="20" cy="21" r="1" />
              <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
            </svg>
            {cartCount > 0 && <span className="sidebar-badge">{cartCount}</span>}
          </button>

          <button
            type="button"
            className={`sidebar-icon-btn ${drawerOpen === "orders" ? "active" : ""}`}
            title="Order Tracking"
            aria-label="Order Tracking"
            onClick={() => setDrawerOpen((prev) => (prev === "orders" ? null : "orders"))}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="16" y1="13" x2="8" y2="13" />
              <line x1="16" y1="17" x2="8" y2="17" />
            </svg>
            {activeOrder && <span className="sidebar-dot" />}
          </button>
        </div>

        <div className="sidebar-bottom">
          <button
            type="button"
            className="sidebar-icon-btn bottom-btn"
            title="Log Out"
            aria-label="Log Out"
            onClick={handleLogout}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="workspace">
        {/* Transparent Top Header Bar */}
        <header className="glass-topbar">
          <div className="brand-title">Twiggy Genie</div>
          <div className="glass-pills">
            <span className="glass-pill">{user.city}</span>
            <span className="glass-pill">diet: {user.diet}</span>
            <span className="glass-pill">
              allergens: {user.allergens.length > 0 ? user.allergens.join(", ") : "none"}
            </span>
            <span className="glass-pill">budget: ₹{user.defaultBudgetPaise / 100}</span>
            <span className="glass-pill">
              <span className={`dot-live ${isBusy ? "pulsing" : ""}`} />
              {isBusy ? "Thinking…" : "Connected via MCP"}
            </span>
          </div>
        </header>

        {/* Main Chat Stage */}
        <main className={`chat-stage ${isEmpty ? "is-empty" : ""}`}>
          {unsavedAllergens.length > 0 && (
            <div className="session-banner">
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

          {isEmpty ? (
            <div className="hero-header">
              <h1 className="hero-title">What are you craving in {user.city}?</h1>
              <p className="hero-subtitle">
                Hi {user.name || "there"} — your {user.diet} diet
                {user.allergens.length > 0
                  ? ` and allergen filters (${user.allergens.join(", ")})`
                  : ""}{" "}
                is enforced automatically on every dish.
              </p>
            </div>
          ) : (
            <div className="chat-stream">
              {messages.map((m) => (
                <ChatMessage key={m.id} message={m} />
              ))}

              {isBusy && (
                <div className="msg-row msg-row-assistant">
                  <div className="avatar avatar-genie" aria-hidden="true">
                    G
                  </div>
                  <div className="msg-bubble msg-assistant">
                    <div className="typing-dots" aria-label="Genie is typing">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                </div>
              )}

              {error && <div className="error-box">{error.message}</div>}
              <div ref={chatEndRef} />
            </div>
          )}

          {/* Floating Glassmorphic Input Box + Single Suggestion Row */}
          <div className="composer-wrap">
            {hasPendingPreview && (
              <div className="suggestion-row">
                <button
                  type="button"
                  className="suggestion-pill confirm-pill"
                  disabled={isBusy}
                  onClick={() => void submitText("Yes, place my order")}
                >
                  ✓ Yes, place order
                </button>
              </div>
            )}

            <form
              className={`glass-prompt-box ${isEmpty ? "" : "docked"}`}
              onSubmit={onSubmit}
            >
              <textarea
                className="glass-textarea"
                rows={isEmpty ? 3 : 2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask Genie for food, edits, or say yes to confirm..."
              />
              <div className="prompt-toolbar">
                <div className="prompt-tools-left">
                  <button
                    type="button"
                    className="prompt-util-btn"
                    title="New Chat"
                    aria-label="New Chat"
                    onClick={handleNewChat}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="prompt-util-btn"
                    title="Open Cart & Preferences"
                    aria-label="Open Cart & Preferences"
                    onClick={() => setDrawerOpen("cart")}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="4" y1="21" x2="4" y2="14" />
                      <line x1="4" y1="10" x2="4" y2="3" />
                      <line x1="12" y1="21" x2="12" y2="12" />
                      <line x1="12" y1="8" x2="12" y2="3" />
                      <line x1="20" y1="21" x2="20" y2="16" />
                      <line x1="20" y1="12" x2="20" y2="3" />
                      <line x1="1" y1="14" x2="7" y2="14" />
                      <line x1="9" y1="8" x2="15" y2="8" />
                      <line x1="17" y1="16" x2="23" y2="16" />
                    </svg>
                  </button>
                </div>

                <button
                  type="submit"
                  className="send-square-btn"
                  aria-label="Send message"
                  disabled={!input.trim() || isBusy}
                >
                  {isBusy ? "…" : "↑"}
                </button>
              </div>
            </form>

            {isEmpty && (
              <div className="suggestion-row">
                {SUGGESTION_PILLS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className="suggestion-pill"
                    disabled={isBusy}
                    onClick={() => void submitText(s.text)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </main>

        <footer className="sunset-footer">
          Twiggy Genie can make mistakes. Check allergen &amp; order details.
        </footer>
      </div>

      {/* Slide-Out Drawer for Live Cart & Order Tracking */}
      {drawerOpen && (
        <div
          className="drawer-backdrop"
          onClick={() => setDrawerOpen(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <div className="drawer-tabs">
                <button
                  type="button"
                  className={`drawer-tab ${drawerOpen === "cart" ? "active" : ""}`}
                  onClick={() => setDrawerOpen("cart")}
                >
                  Live Cart {cartCount > 0 ? `(${cartCount})` : ""}
                </button>
                <button
                  type="button"
                  className={`drawer-tab ${drawerOpen === "orders" ? "active" : ""}`}
                  onClick={() => setDrawerOpen("orders")}
                >
                  Orders {orders.length > 0 ? `(${orders.length})` : ""}
                </button>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Close drawer"
                onClick={() => setDrawerOpen(null)}
              >
                ✕
              </button>
            </div>

            {drawerOpen === "cart" ? (
              <div className="drawer-body">
                {!cart || cart.items.length === 0 ? (
                  <div style={{ fontSize: 13.5, color: "var(--text-muted)" }}>
                    Your cart is empty. Ask Genie to search restaurants or add dishes!
                  </div>
                ) : (
                  <>
                    {cart.restaurant && (
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong>{cart.restaurant.name}</strong>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <span className="pill">
                            {cart.restaurant.isOpenNow ? "Open" : "Closed"}
                          </span>
                          <button type="button" className="btn btn-sm" onClick={handleClearCart}>
                            Clear
                          </button>
                        </div>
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

                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={isBusy}
                      onClick={() => {
                        setDrawerOpen(null);
                        void submitText("Preview my order");
                      }}
                    >
                      Preview Order in Chat
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="drawer-body">
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void refreshCartAndOrders(false)}
                  >
                    Refresh
                  </button>
                </div>

                {orders.length === 0 ? (
                  <div style={{ fontSize: 13.5, color: "var(--text-muted)" }}>
                    No orders yet.
                  </div>
                ) : (
                  orders.slice(0, 5).map((order) => {
                    const stepIdx = ORDER_STEPS.indexOf(
                      order.status as (typeof ORDER_STEPS)[number]
                    );
                    return (
                      <div
                        key={order.id}
                        style={{
                          paddingBottom: 14,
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
            )}
          </div>
        </div>
      )}
    </div>
  );
}
