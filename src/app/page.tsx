"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart } from "ai";
import {
  ChevronDown,
  Home,
  Mic,
  Send,
  Settings,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import {
  FriendlyToolBlock,
  shouldStripCardTextForTools,
  stripRedundantCardText,
} from "@/components/ChatCards";
import { useVoiceOrdering } from "@/hooks/useVoiceOrdering";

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

interface HostGroupOrderView {
  id: string;
  shareCode: string;
  status: "OPEN" | "LOCKED" | "PLACED" | "CANCELLED";
  isExpired: boolean;
  restaurant: { id: string; name: string };
  participants: Array<{
    participantName: string;
    subtotalRupees: number;
    items: Array<{ id: string; dishName: string; quantity: number; lineTotalRupees: number }>;
  }>;
  itemCount: number;
  totalRupees: number;
}

const ORDER_STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

const HERO_CHIPS = [
  {
    label: "Spicy under ₹300",
    sub: "Fast picks in 30 min",
    prompt: "Order something spicy under 300 in 30 minutes",
  },
  {
    label: "Top rated near me",
    sub: "Highest-rated kitchens",
    prompt: "Show me top rated restaurants here",
  },
  {
    label: "Fast delivery",
    sub: "Arrives under 25 min",
    prompt: "Find something quick that arrives under 25 minutes",
  },
  {
    label: "Popular mains",
    sub: "Within your budget",
    prompt: "Suggest popular main course dishes within my budget",
  },
];

const DIET_LABELS: Record<UserProfile["diet"], string> = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-Veg",
};

const ALLERGEN_LABELS: Record<string, string> = {
  tree_nut: "Tree Nuts",
  peanut: "Peanuts",
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  egg: "Egg",
  shellfish: "Shellfish",
};

const CHAT_QUICK_ACTIONS = [
  { label: "Preview order", prompt: "Preview my order" },
  { label: "Make it 2", prompt: "Make the quantity 2" },
  { label: "Less spicy", prompt: "Swap it for something less spicy" },
  { label: "Track order", prompt: "Track my latest order" },
];

function getInitials(name: string | null, email: string | null): string {
  const src = (name || email || "TG").trim();
  const parts = src.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function SkylineIllustration() {
  return (
    <svg viewBox="0 0 560 150" fill="none" className="skyline-box" aria-hidden="true">
      <defs>
        <radialGradient id="sunGlow" cx="50%" cy="55%" r="50%">
          <stop offset="0%" stopColor="#fed7aa" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#fed7aa" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="280" cy="82" r="64" fill="url(#sunGlow)" />
      {/* Birds */}
      <path d="M388 38c4-3 8-2 10 1 3-3 7-3 10 0" stroke="#94a3b8" strokeWidth="1.2" strokeLinecap="round" opacity="0.8" />
      <path d="M408 48c3-2 6-1 8 1 2-2 5-2 7 0" stroke="#94a3b8" strokeWidth="1.1" strokeLinecap="round" opacity="0.8" />
      {/* Horizon curve */}
      <path d="M30 132 Q280 112 530 132" stroke="#cbd5e1" strokeWidth="1.3" />
      {/* Minaret & domes left */}
      <g stroke="#64748b" strokeWidth="1.3" strokeLinejoin="round" opacity="0.72">
        <path d="M108 126V92l6-8 6 8v34" />
        <path d="M111 84c0-5 6-5 6 0" />
        <rect x="138" y="102" width="46" height="22" rx="1" />
        <path d="M148 102c0-10 26-10 26 0" />
        <path d="M156 94l5-6 5 6" />
        <path d="M188 98h50v26h-50z" />
        <path d="M196 98c4-14 30-14 34 0" />
        {/* India Gate center */}
        <path d="M250 123V58h60v65" />
        <path d="M246 58h68v-8h-68z" />
        <path d="M254 50h52v-6h-52z" />
        <path d="M266 123V86c0-12 28-12 28 0v37" />
        <path d="M258 68h44" opacity="0.6" />
        {/* Right structures & Qutub */}
        <rect x="318" y="96" width="54" height="28" />
        <path d="M326 96c0-13 38-13 38 0" />
        <path d="M376 105h36v20h-36z" />
        <path d="M430 127l5-66h8l5 66" />
        <path d="M432 82h14M431 102h16" opacity="0.7" />
        <circle cx="92" cy="118" r="8" />
        <circle cx="468" cy="120" r="7" />
      </g>
    </svg>
  );
}

export default function GeniePage() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [sessionAllergens, setSessionAllergens] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<"profile" | "diet" | "budget" | "location" | "account">("profile");
  const [editingProfile, setEditingProfile] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [orderPopupHidden, setOrderPopupHidden] = useState(false);
  const [allergyToastDismissed, setAllergyToastDismissed] = useState(false);
  const [editName, setEditName] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editCity, setEditCity] = useState("Bengaluru");
  const [editDiet, setEditDiet] = useState<UserProfile["diet"]>("veg");
  const [editAllergens, setEditAllergens] = useState<string[]>([]);
  const [editBudget, setEditBudget] = useState(500);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState<string | null>(null);
  const [groupOrder, setGroupOrder] = useState<HostGroupOrderView | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupCopied, setGroupCopied] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [cartActionError, setCartActionError] = useState<string | null>(null);
  const [dietQuickOpen, setDietQuickOpen] = useState(false);
  const [editingDrawerAddr, setEditingDrawerAddr] = useState(false);
  const [drawerAddrDraft, setDrawerAddrDraft] = useState("");
  const [savingDrawerAddr, setSavingDrawerAddr] = useState(false);
  const [contextualChips, setContextualChips] = useState<Array<{ label: string; prompt: string }>>([]);
  const [weatherBadge, setWeatherBadge] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const convIdRef = useRef<string | undefined>(undefined);
  convIdRef.current = conversationId;
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  const refreshCartAndOrders = useCallback(() => {
    if (refreshInFlightRef.current) return refreshInFlightRef.current;
    const run = (async () => {
      try {
        const [cRes, oRes, gRes] = await Promise.all([
          fetch("/api/cart"),
          fetch("/api/orders"),
          fetch("/api/group-orders"),
        ]);
        if (cRes.ok) {
          const cJson = (await cRes.json()) as { cart: CartView };
          setCart(cJson.cart);
        }
        if (oRes.ok) {
          const oJson = (await oRes.json()) as { orders: OrderView[] };
          setOrders(oJson.orders);
        }
        if (gRes.ok) {
          const gJson = (await gRes.json()) as { groupOrder: HostGroupOrderView | null };
          setGroupOrder(gJson.groupOrder);
        }
      } catch {
        // ignore transient errors
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = run;
    return run;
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
        setEditName(data.user.name ?? "");
        setEditAddress(data.user.address);
        setEditCity(data.user.city);
        setEditDiet(data.user.diet);
        setEditAllergens(data.user.allergens);
        setEditBudget(Math.round(data.user.defaultBudgetPaise / 100));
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

  useEffect(() => {
    if (!user?.city) return;
    let active = true;
    fetch("/api/suggestions")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { chips?: Array<{ label: string; prompt: string }>; weather?: { label: string } | null } | null) => {
        if (!active || !data) return;
        if (Array.isArray(data.chips)) setContextualChips(data.chips);
        setWeatherBadge(data.weather?.label ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.city]);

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
              setAllergyToastDismissed(false);
            } catch {
              // ignore
            }
          }
          return res;
        },
      }),
    []
  );

  const handleTranscript = useCallback((transcript: string) => {
    setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
  }, []);

  const {
    isRecording,
    isTranscribing,
    isSpeaking,
    voiceRepliesEnabled,
    setVoiceRepliesEnabled,
    voiceError,
    setVoiceError,
    toggleRecording,
    speak,
    stopSpeaking,
  } = useVoiceOrdering({ onTranscript: handleTranscript });

  const voiceRepliesRef = useRef(voiceRepliesEnabled);
  voiceRepliesRef.current = voiceRepliesEnabled;

  const { messages, sendMessage, status, error, setMessages } = useChat({
    transport,
    onFinish: ({ message }) => {
      void refreshCartAndOrders();
      if (voiceRepliesRef.current && message.role === "assistant") {
        const text = message.parts
          .filter((p): p is { type: "text"; text: string } => p.type === "text")
          .map((p) => p.text)
          .join(" ");
        if (text.trim()) {
          void speak(text);
        }
      }
    },
  });

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  const activeOrder = orders.find(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
  );
  const activeOrderId = activeOrder?.id;
  const activeGroupCode =
    groupOrder && groupOrder.status === "OPEN" && !groupOrder.isExpired
      ? groupOrder.shareCode
      : undefined;

  useEffect(() => {
    if (!activeGroupCode) return;
    const es = new EventSource(`/api/group-orders/${activeGroupCode}/stream`);
    es.onmessage = (ev) => {
      try {
        const updated = JSON.parse(ev.data) as HostGroupOrderView;
        setGroupOrder(updated);
      } catch {
        // ignore
      }
    };
    return () => {
      es.close();
    };
  }, [activeGroupCode]);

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

  async function handleStartGroupOrder() {
    setGroupBusy(true);
    setGroupError(null);
    try {
      const res = await fetch("/api/group-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: cart?.restaurant?.id }),
      });
      const data = (await res.json()) as {
        groupOrder?: HostGroupOrderView;
        error?: { message?: string };
      };
      if (!res.ok || !data.groupOrder) {
        setGroupError(data.error?.message ?? "Could not start group order.");
        return;
      }
      setGroupOrder(data.groupOrder);
    } finally {
      setGroupBusy(false);
    }
  }

  async function handleCopyGroupLink(code: string) {
    const url = `${window.location.origin}/group/${code}`;
    await navigator.clipboard.writeText(url);
    setGroupCopied(true);
    setTimeout(() => setGroupCopied(false), 2000);
  }

  async function handleImportGroupOrder(code: string) {
    setGroupBusy(true);
    setGroupError(null);
    try {
      const res = await fetch(`/api/group-orders/${code}/checkout`, { method: "POST" });
      const data = (await res.json()) as { cart?: CartView; error?: { message?: string } };
      if (!res.ok || !data.cart) {
        setGroupError(data.error?.message ?? "Could not import group items.");
        return;
      }
      setCart(data.cart);
      setGroupOrder(null);
    } finally {
      setGroupBusy(false);
    }
  }

  async function handleQuickAddDish(dishId: string) {
    setBusyDishId(dishId);
    setCartActionError(null);
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dishId, quantity: 1 }),
      });
      const data = (await res.json()) as { cart?: CartView; error?: { message?: string } };
      if (!res.ok || !data.cart) {
        setCartActionError(data.error?.message ?? "Could not add dish to cart.");
        return;
      }
      setCart(data.cart);
    } finally {
      setBusyDishId(null);
    }
  }

  async function handleQuickToggleAllergen(allergen: string) {
    if (!user) return;
    const next = user.allergens.includes(allergen)
      ? user.allergens.filter((a) => a !== allergen)
      : [...user.allergens, allergen];
    const res = await fetch("/api/auth/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allergens: next }),
    });
    if (res.ok) {
      const data = (await res.json()) as { user: UserProfile };
      setUser(data.user);
      setEditAllergens(data.user.allergens);
    }
  }

  async function handleQuickSetDiet(diet: UserProfile["diet"]) {
    const res = await fetch("/api/auth/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet }),
    });
    if (res.ok) {
      const data = (await res.json()) as { user: UserProfile };
      setUser(data.user);
      setEditDiet(data.user.diet);
    }
  }

  async function handleSaveDrawerAddress() {
    if (!drawerAddrDraft.trim()) return;
    setSavingDrawerAddr(true);
    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: drawerAddrDraft.trim() }),
      });
      if (res.ok) {
        const data = (await res.json()) as { user: UserProfile };
        setUser(data.user);
        setEditAddress(data.user.address);
        setEditingDrawerAddr(false);
      }
    } finally {
      setSavingDrawerAddr(false);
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
      setEditAllergens(data.user.allergens);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileError(null);
    setProfileSaved(null);
    try {
      let payload: Record<string, unknown> = {};
      if (profileTab === "profile") {
        payload = { name: editName.trim() || undefined };
      } else if (profileTab === "diet") {
        payload = { diet: editDiet, allergens: editAllergens };
      } else if (profileTab === "budget") {
        payload = { defaultBudgetRupees: editBudget };
      } else if (profileTab === "location") {
        payload = { city: editCity, address: editAddress.trim() || undefined };
      }

      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { user?: UserProfile; error?: { message?: string } };
      if (!res.ok || !data.user) {
        setProfileError(data.error?.message ?? "Failed to update profile.");
        return;
      }
      setUser(data.user);
      setEditName(data.user.name ?? "");
      setEditAddress(data.user.address);
      setEditCity(data.user.city);
      setEditDiet(data.user.diet);
      setEditAllergens(data.user.allergens);
      setEditBudget(Math.round(data.user.defaultBudgetPaise / 100));
      setEditingProfile(false);
      setProfileSaved("Saved!");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  function handleNewChat() {
    stopSpeaking();
    setVoiceError(null);
    setConversationId(undefined);
    setSessionAllergens([]);
    setAllergyToastDismissed(false);
    setMessages([]);
    setMenuOpen(false);
  }

  async function sendText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || status === "streaming" || status === "submitted") return;
    stopSpeaking();
    setVoiceError(null);
    setInput("");
    await sendMessage({ text: trimmed });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    await sendText(input);
  }

  if (!authChecked || !user) {
    return (
      <div className="studio-shell" style={{ alignItems: "center", justifyContent: "center" }}>
        Loading Twiggy Genie...
      </div>
    );
  }

  const unsavedAllergens = sessionAllergens.filter((a) => !user.allergens.includes(a));
  const initials = getInitials(user.name, user.email);
  const displayName = user.name || user.email?.split("@")[0] || "Friend";
  const isBusy = status === "streaming" || status === "submitted";

  return (
    <div className="studio-shell">
      {/* Subtle ambient slate/amber orbs & clean geometric waves */}
      <svg className="bg-decor" viewBox="0 0 1440 900" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <radialGradient id="orbOrange1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#cbd5e1" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#cbd5e1" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="orbOrange2" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fdba74" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#fdba74" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="380" cy="460" r="280" fill="url(#orbOrange1)" />
        <circle cx="1120" cy="240" r="260" fill="url(#orbOrange2)" />
        <path d="M0 0 H420 C310 90 190 145 0 210 Z" fill="#e2e8f0" opacity="0.42" />
        <path d="M1440 900 H820 C1020 775 1230 695 1440 650 Z" fill="#dbeafe" opacity="0.35" />
        <g stroke="#94a3b8" strokeWidth="1.2" fill="none" opacity="0.45">
          <path d="M85 885 C105 835 125 790 165 750" />
          <ellipse cx="122" cy="805" rx="18" ry="8" transform="rotate(-35 122 805)" />
          <ellipse cx="148" cy="775" rx="15" ry="7" transform="rotate(20 148 775)" />
          <ellipse cx="105" cy="840" rx="16" ry="7" transform="rotate(-40 105 840)" />
        </g>
      </svg>

      {/* Slim left icon sidebar */}
      <aside className="sidebar">
        <div className="sidebar-group">
          <div className="logo-mark" title="Twiggy Genie">
            <Sparkles size={20} strokeWidth={2.2} />
          </div>
          <button
            type="button"
            className={`nav-icon-btn ${!profileOpen ? "active" : ""}`}
            title="Home / Chat"
            aria-label="Home / Chat"
            onClick={() => setProfileOpen(false)}
          >
            <Home size={19} strokeWidth={2} />
          </button>
          <button
            type="button"
            className={`nav-icon-btn ${profileOpen ? "active" : ""}`}
            title="Profile & Preferences"
            aria-label="Profile & Preferences"
            onClick={() => {
              setProfileTab("profile");
              setProfileOpen(true);
            }}
          >
            <Settings size={19} strokeWidth={2} />
          </button>
        </div>
      </aside>

      <div className="workspace">
        {/* Top bar */}
        <header className="topbar">
          <div className="brand-title">Twiggy Genie</div>

          <div className="topbar-right">
            <div className="mcp-pill">
              <span className={`mcp-dot ${isBusy ? "busy" : ""}`} />
              <span>{isBusy ? "Thinking & calling tools..." : "Connected via MCP"}</span>
            </div>

            <button
              type="button"
              className="avatar-trigger"
              aria-label="Account menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <span className="avatar-circle">{initials}</span>
              <ChevronDown size={14} strokeWidth={2} />
            </button>

            {menuOpen && (
              <div className="avatar-menu">
                <div className="avatar-menu-head">
                  <span className="avatar-circle" style={{ width: 38, height: 38, fontSize: 13 }}>
                    {initials}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis" }}>
                      {displayName}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {user.email || `${user.city} · ${user.diet}`}
                    </div>
                    <div style={{ display: "flex", gap: 6, marginTop: 5 }}>
                      <span className="pill" style={{ fontSize: 10.5, padding: "2px 7px" }}>{user.city}</span>
                      <span className="pill pill-accent" style={{ fontSize: 10.5, padding: "2px 7px" }}>{user.diet}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="menu-item active"
                  onClick={() => {
                    setMenuOpen(false);
                    setProfileTab("profile");
                    setProfileOpen(true);
                  }}
                >
                  <span className="menu-item-left">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                    Profile &amp; Preferences
                  </span>
                </button>

                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setProfileTab("diet");
                    setProfileOpen(true);
                  }}
                >
                  <span className="menu-item-left">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    </svg>
                    Diet &amp; Allergies
                  </span>
                  {user.allergens.length > 0 && (
                    <span className="pill pill-danger" style={{ fontSize: 10.5, padding: "1px 6px" }}>
                      {user.allergens.length}
                    </span>
                  )}
                </button>

                <button type="button" className="menu-item" onClick={handleNewChat}>
                  <span className="menu-item-left">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                    New Chat
                  </span>
                </button>

                <div className="menu-divider" />

                <button
                  type="button"
                  className="menu-item danger"
                  onClick={() => void handleLogout()}
                >
                  <span className="menu-item-left">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                      <polyline points="16 17 21 12 16 7" />
                      <line x1="21" y1="12" x2="9" y2="12" />
                    </svg>
                    Log Out
                  </span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* MAIN WORKSPACE: PROFILE & PREFERENCES OR CHAT */}
        <main className="main-grid">
          {profileOpen ? (
            <section className="profile-shell">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                <div>
                  <h1 className="serif" style={{ margin: 0, fontSize: 32, fontWeight: 600 }}>
                    Profile &amp; Preferences
                  </h1>
                  <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--text-muted)" }}>
                    Personalize your experience with Twiggy Genie
                  </p>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => setProfileOpen(false)}>
                  Back to Chat
                </button>
              </div>

              {profileError && <div className="error-box" style={{ marginTop: 12 }}>{profileError}</div>}
              {profileSaved && (
                <div
                  className="pill"
                  style={{
                    marginTop: 12,
                    background: "var(--green-soft)",
                    color: "var(--green)",
                    borderColor: "#bbf7d0",
                    display: "inline-block",
                  }}
                >
                  {profileSaved}
                </div>
              )}

              <div className="profile-layout">
                <nav className="profile-nav">
                  {(
                    [
                      ["profile", "Profile"],
                      ["diet", "Diet & Allergies"],
                      ["budget", "Budget"],
                      ["location", "Location"],
                      ["account", "Account"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`profile-nav-btn ${profileTab === key ? "active" : ""}`}
                      onClick={() => {
                        setProfileTab(key);
                        setEditingProfile(false);
                        setProfileError(null);
                        setProfileSaved(null);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </nav>

                <form className="profile-card-inner" onSubmit={handleSaveProfile}>
                  {profileTab === "profile" && (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                          <span className="avatar-circle" style={{ width: 68, height: 68, fontSize: 22 }}>
                            {initials}
                          </span>
                          <div>
                            <h2 className="serif" style={{ margin: 0, fontSize: 24 }}>{displayName}</h2>
                            <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                              {user.email || "Demo account"}
                            </div>
                            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 3 }}>
                              Food explorer · Verified dietary guardrails
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setEditingProfile((v) => !v)}
                        >
                          {editingProfile ? "Cancel" : "Edit Profile"}
                        </button>
                      </div>

                      {editingProfile ? (
                        <div style={{ marginTop: 18 }}>
                          <div className="field">
                            <label>Name</label>
                            <input value={editName} onChange={(e) => setEditName(e.target.value)} />
                          </div>
                          <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                            {savingProfile ? "Saving..." : "Save Name"}
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="profile-info-grid">
                            <div className="profile-info-box">
                              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>City</div>
                              <div style={{ fontSize: 15, fontWeight: 600 }}>{user.city}</div>
                            </div>
                            <div className="profile-info-box">
                              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Delivery Address</div>
                              <div style={{ fontSize: 14, fontWeight: 600 }}>{user.address}</div>
                            </div>
                          </div>

                          <h3 className="serif" style={{ margin: "6px 0 10px", fontSize: 18 }}>
                            Quick Preferences
                          </h3>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                            <span className="pill pill-accent" style={{ padding: "5px 12px" }}>
                              {user.diet}
                            </span>
                            {user.allergens.map((a) => (
                              <span key={a} className="pill pill-danger" style={{ padding: "5px 12px" }}>
                                {a} allergy
                              </span>
                            ))}
                            <span className="pill" style={{ padding: "5px 12px" }}>
                              Budget: ₹{user.defaultBudgetPaise / 100}
                            </span>
                          </div>

                          <div className="profile-tip-bar">
                            <span>Your preferences are enforced in code on every search, cart add, and order.</span>
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {profileTab === "diet" && (
                    <>
                      <h3 className="serif" style={{ margin: "0 0 14px", fontSize: 22 }}>
                        Diet &amp; Allergies
                      </h3>
                      <div className="field">
                        <label>Diet</label>
                        <div className="diet-grid">
                          {DIETS.map((d) => (
                            <button
                              type="button"
                              key={d}
                              className={`diet-pill ${editDiet === d ? "active" : ""}`}
                              onClick={() => setEditDiet(d)}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="field" style={{ marginTop: 14 }}>
                        <label>Allergens</label>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {ALLERGENS.map((a) => (
                            <button
                              type="button"
                              key={a}
                              className={`pill ${editAllergens.includes(a) ? "pill-danger" : ""}`}
                              style={{ padding: "6px 12px" }}
                              onClick={() =>
                                setEditAllergens((prev) =>
                                  prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
                                )
                              }
                            >
                              {a}
                            </button>
                          ))}
                        </div>
                      </div>
                      <button type="submit" className="btn btn-primary" style={{ marginTop: 10 }} disabled={savingProfile}>
                        {savingProfile ? "Saving..." : "Save Diet & Allergies"}
                      </button>
                    </>
                  )}

                  {profileTab === "budget" && (
                    <>
                      <h3 className="serif" style={{ margin: "0 0 14px", fontSize: 22 }}>
                        Default Budget
                      </h3>
                      <div className="field">
                        <label>Budget (₹)</label>
                        <input
                          type="number"
                          min={50}
                          max={100000}
                          value={editBudget}
                          onChange={(e) => setEditBudget(Number(e.target.value))}
                        />
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
                        {[250, 500, 1000, 2000].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            className={`pill ${editBudget === amt ? "pill-accent" : ""}`}
                            onClick={() => setEditBudget(amt)}
                          >
                            ₹{amt}
                          </button>
                        ))}
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                        {savingProfile ? "Saving..." : "Save Budget"}
                      </button>
                    </>
                  )}

                  {profileTab === "location" && (
                    <>
                      <h3 className="serif" style={{ margin: "0 0 14px", fontSize: 22 }}>
                        Delivery Location
                      </h3>
                      <div className="field">
                        <label>City</label>
                        <select value={editCity} onChange={(e) => setEditCity(e.target.value)}>
                          {CITIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Delivery Address</label>
                        <input
                          required
                          value={editAddress}
                          onChange={(e) => setEditAddress(e.target.value)}
                        />
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                        {savingProfile ? "Saving..." : "Save Location"}
                      </button>
                    </>
                  )}

                  {profileTab === "account" && (
                    <>
                      <h3 className="serif" style={{ margin: "0 0 14px", fontSize: 22 }}>
                        Account
                      </h3>
                      <div className="profile-info-grid">
                        <div className="profile-info-box">
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Email</div>
                          <div style={{ fontSize: 14, fontWeight: 600 }}>{user.email || "Demo session"}</div>
                        </div>
                        <div className="profile-info-box">
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>User ID</div>
                          <div style={{ fontSize: 12, fontWeight: 600, wordBreak: "break-all" }}>{user.id}</div>
                        </div>
                      </div>
                      <button type="button" className="btn" onClick={() => void handleLogout()}>
                        Log Out
                      </button>
                    </>
                  )}
                </form>
              </div>
            </section>
          ) : (
            <section className="chat-column">
              {messages.length === 0 ? (
                <div className="hero-wrap">
                  <SkylineIllustration />
                  <div className="hero-kicker">Welcome back, {displayName}</div>
                  <h1 className="hero-title">
                    What are you craving in <span>{user.city}</span>?
                  </h1>

                  <div className="hero-diet-chips" aria-label="Active dietary preferences">
                    <button
                      type="button"
                      className="diet-chip diet-chip-primary"
                      onClick={() => {
                        setProfileTab("diet");
                        setProfileOpen(true);
                      }}
                      title="Edit dietary preference"
                    >
                      {DIET_LABELS[user.diet]}
                    </button>
                    {user.allergens.map((a) => (
                      <button
                        key={a}
                        type="button"
                        className="diet-chip diet-chip-allergen"
                        onClick={() => {
                          setProfileTab("diet");
                          setProfileOpen(true);
                        }}
                        title="Edit allergen exclusions"
                      >
                        No {ALLERGEN_LABELS[a] ?? a}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="diet-chip"
                      onClick={() => {
                        setProfileTab("budget");
                        setProfileOpen(true);
                      }}
                      title="Edit default budget"
                    >
                      Budget ≤ ₹{user.defaultBudgetPaise / 100}
                    </button>
                  </div>

                  <form className="prompt-card" onSubmit={onSubmit}>
                    <textarea
                      className="prompt-textarea"
                      rows={2}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void sendText(input);
                        }
                      }}
                      placeholder={
                        isRecording
                          ? "Listening (English / Hinglish)... tap mic to stop"
                          : isTranscribing
                            ? "Transcribing voice..."
                            : "Type or speak in English / Hinglish..."
                      }
                    />
                    <div className="prompt-actions">
                      <button
                        type="button"
                        className="chat-cart-btn"
                        onClick={() => {
                          void refreshCartAndOrders();
                          setCartOpen(true);
                        }}
                      >
                        <ShoppingBag size={15} strokeWidth={2} />
                        <span className="cart-btn-label">Cart</span>
                        {(cart?.itemCount ?? 0) > 0 && (
                          <span className="cart-badge">{cart?.itemCount}</span>
                        )}
                      </button>
                      <div className="composer-actions">
                        <button
                          type="button"
                          className={`icon-circle-btn ${voiceRepliesEnabled ? "active" : ""}`}
                          onClick={() => {
                            if (voiceRepliesEnabled) {
                              stopSpeaking();
                              setVoiceRepliesEnabled(false);
                            } else {
                              setVoiceRepliesEnabled(true);
                            }
                          }}
                          aria-label={voiceRepliesEnabled ? "Mute spoken replies" : "Enable spoken replies"}
                          title={isSpeaking ? "Speaking..." : voiceRepliesEnabled ? "Spoken replies On" : "Spoken replies Off"}
                        >
                          {voiceRepliesEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                        </button>
                        <button
                          type="button"
                          className={`mic-circle-btn ${isRecording ? "recording" : ""}`}
                          onClick={toggleRecording}
                          disabled={isBusy || isTranscribing}
                          aria-label={isRecording ? "Stop recording" : "Start voice input"}
                          title={isRecording ? "Stop recording" : "Speak in English or Hinglish"}
                        >
                          <Mic size={16} />
                        </button>
                        <button
                          type="submit"
                          className="send-circle-btn"
                          disabled={!input.trim() || isBusy || isRecording || isTranscribing}
                          aria-label="Send"
                        >
                          <Send size={15} />
                        </button>
                      </div>
                    </div>
                  </form>

                  {voiceError && (
                    <div className="error-box" style={{ maxWidth: 640, width: "100%", marginTop: 10 }}>
                      {voiceError}
                    </div>
                  )}

                  <div className="suggestion-grid">
                    {HERO_CHIPS.map((c) => (
                      <button
                        key={c.label}
                        type="button"
                        className="suggestion-card"
                        onClick={() => void sendText(c.prompt)}
                      >
                        <span className="suggestion-card-title">{c.label}</span>
                        <span className="suggestion-card-sub">{c.sub}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="chat-stream-panel">
                  <div className="panel-header chat-panel-header">
                    <div className="chat-header-meta">
                      <span className="chat-header-spark" aria-hidden="true">
                        <Sparkles size={15} strokeWidth={2.2} />
                      </span>
                      <div>
                        <h2 className="panel-title">Twiggy Genie</h2>
                        <div className="chat-header-sub">
                          {user.city} · {user.diet}
                          {user.allergens.length > 0 ? ` · ${user.allergens.length} allergen filter${user.allergens.length > 1 ? "s" : ""}` : ""}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className={`btn btn-sm inline-icon-btn ${dietQuickOpen ? "btn-primary" : ""}`}
                        onClick={() => setDietQuickOpen((v) => !v)}
                        title="View or edit dietary and allergy guardrails"
                      >
                        <SlidersHorizontal size={13} />
                        <span>
                          {user.diet}
                          {user.allergens.length > 0 ? ` · ${user.allergens.length}` : ""}
                        </span>
                      </button>
                      {groupOrder && (
                        <button
                          type="button"
                          className="btn btn-sm chat-group-pill"
                          onClick={() => {
                            void refreshCartAndOrders();
                            setCartOpen(true);
                          }}
                          title="Open active group order"
                        >
                          <Users size={13} />
                          <span>Group ({groupOrder.itemCount})</span>
                        </button>
                      )}
                      <button type="button" className="btn btn-sm" onClick={handleNewChat}>
                        New Chat
                      </button>
                    </div>
                  </div>

                  {dietQuickOpen && (
                    <div className="diet-quick-bar">
                      <div className="diet-quick-row">
                        <span className="diet-quick-label">Diet:</span>
                        {DIETS.map((d) => (
                          <button
                            key={d}
                            type="button"
                            className={`filter-pill ${user.diet === d ? "active" : ""}`}
                            onClick={() => void handleQuickSetDiet(d)}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                      <div className="diet-quick-row">
                        <span className="diet-quick-label">Allergens:</span>
                        {ALLERGENS.map((a) => {
                          const active = user.allergens.includes(a);
                          return (
                            <button
                              key={a}
                              type="button"
                              className={`filter-pill ${active ? "danger" : ""}`}
                              onClick={() => void handleQuickToggleAllergen(a)}
                            >
                              {a}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="chat-messages">
                    {messages.map((m) => {
                      const completedToolNames =
                        m.role === "assistant"
                          ? m.parts
                              .filter((p) => isToolUIPart(p) && p.state === "output-available")
                              .map((p) =>
                                "toolName" in p && typeof p.toolName === "string"
                                  ? p.toolName
                                  : p.type.replace(/^tool-/, "")
                              )
                          : [];
                      const shouldStripCardText =
                        m.role === "assistant" &&
                        shouldStripCardTextForTools(completedToolNames);

                      const hasSearchResults =
                        m.role === "assistant" &&
                        m.parts.some((p) => {
                          if (!isToolUIPart(p) || p.state !== "output-available") return false;
                          const name =
                            "toolName" in p && typeof p.toolName === "string"
                              ? p.toolName
                              : p.type.replace(/^tool-/, "");
                          if (name !== "search_restaurants") return false;
                          const out = "output" in p && p.output && typeof p.output === "object"
                            ? (p.output as { restaurants?: unknown[] })
                            : null;
                          return Array.isArray(out?.restaurants) && out.restaurants.length > 0;
                        });

                      return (
                      <div
                        key={m.id}
                        className={`msg ${m.role === "user" ? "msg-user" : "msg-assistant"}`}
                      >
                        {m.role === "assistant" && (
                          <div className="msg-sender-label">Genie</div>
                        )}
                        {m.parts.map((part, idx) => {
                          if (part.type === "text") {
                            if (m.role === "assistant") {
                              const displayText = shouldStripCardText
                                ? stripRedundantCardText(part.text)
                                : part.text;
                              if (!displayText) return null;
                              return <ChatMarkdown key={idx} text={displayText} />;
                            }
                            return <div key={idx}>{part.text}</div>;
                          }
                          if (isToolUIPart(part)) {
                            const toolName =
                              "toolName" in part && typeof part.toolName === "string"
                                ? part.toolName
                                : part.type.replace(/^tool-/, "");
                            if (
                              toolName === "search_restaurants" &&
                              part.state === "output-available"
                            ) {
                              if (completedToolNames.includes("get_menu")) {
                                return null;
                              }
                              if (hasSearchResults) {
                                const out =
                                  "output" in part && part.output && typeof part.output === "object"
                                    ? (part.output as { restaurants?: unknown[] })
                                    : null;
                                if (!Array.isArray(out?.restaurants) || out.restaurants.length === 0) {
                                  return null;
                                }
                              }
                            }
                            return (
                              <FriendlyToolBlock
                                key={idx}
                                toolName={toolName}
                                state={part.state}
                                input={part.input}
                                output={"output" in part ? part.output : undefined}
                                errorText={"errorText" in part ? part.errorText : undefined}
                                onAddDish={(dishId) => void handleQuickAddDish(dishId)}
                                onSendPrompt={(text) => void sendText(text)}
                                onOpenCart={() => {
                                  void refreshCartAndOrders();
                                  setCartOpen(true);
                                }}
                                busyDishId={busyDishId}
                              />
                            );
                          }
                          return null;
                        })}
                      </div>
                      );
                    })}
                    {(status === "submitted" ||
                      (status === "streaming" &&
                        messages[messages.length - 1]?.role === "user")) && (
                      <div className="msg msg-assistant typing-bubble" aria-live="polite">
                        <span className="typing-dot" />
                        <span className="typing-dot" />
                        <span className="typing-dot" />
                        <span style={{ fontSize: 12, color: "var(--text-muted)", marginLeft: 4 }}>
                          Genie is thinking...
                        </span>
                      </div>
                    )}
                    {error && <div className="error-box">{error.message}</div>}
                    {voiceError && <div className="error-box">{voiceError}</div>}
                    {cartActionError && (
                      <div className="error-box" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span>{cartActionError}</span>
                        <button type="button" className="btn btn-sm" onClick={() => setCartActionError(null)}>
                          Dismiss
                        </button>
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  <div className="quick-actions-strip">
                    {weatherBadge && (
                      <span className="voice-status-pill" title="Local weather">
                        {weatherBadge}
                      </span>
                    )}
                    {contextualChips.map((qa) => (
                      <button
                        key={`ctx-${qa.label}`}
                        type="button"
                        className="filter-pill"
                        disabled={isBusy}
                        onClick={() => void sendText(qa.prompt)}
                      >
                        {qa.label}
                      </button>
                    ))}
                    {CHAT_QUICK_ACTIONS.map((qa) => (
                      <button
                        key={qa.label}
                        type="button"
                        className="filter-pill"
                        disabled={isBusy}
                        onClick={() => void sendText(qa.prompt)}
                      >
                        {qa.label}
                      </button>
                    ))}
                    {(isRecording || isTranscribing || isSpeaking) && (
                      <span className="voice-status-pill">
                        {isRecording ? "Listening..." : isTranscribing ? "Transcribing..." : "Speaking..."}
                        {isSpeaking && (
                          <button
                            type="button"
                            onClick={stopSpeaking}
                            style={{ border: "none", background: "transparent", color: "inherit", fontWeight: 700, cursor: "pointer" }}
                          >
                            Stop
                          </button>
                        )}
                      </span>
                    )}
                  </div>

                  <form className="chat-input-bar" onSubmit={onSubmit}>
                    <button
                      type="button"
                      className="chat-cart-btn"
                      aria-label="Open Cart and Orders"
                      onClick={() => {
                        void refreshCartAndOrders();
                        setCartOpen(true);
                      }}
                    >
                      <ShoppingBag size={15} strokeWidth={2} />
                      <span className="cart-btn-label">Cart</span>
                      {(cart?.itemCount ?? 0) > 0 && (
                        <span className="cart-badge">{cart?.itemCount}</span>
                      )}
                    </button>
                    <div className="composer-pill">
                      <input
                        className="chat-text-input"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder={
                          isRecording
                            ? "Listening (English / Hinglish)... tap mic to stop"
                            : isTranscribing
                              ? "Transcribing voice..."
                              : "Type or speak in English / Hinglish..."
                        }
                      />
                      <div className="composer-actions">
                        <button
                          type="button"
                          className={`icon-circle-btn ${voiceRepliesEnabled ? "active" : ""}`}
                          onClick={() => {
                            if (voiceRepliesEnabled) {
                              stopSpeaking();
                              setVoiceRepliesEnabled(false);
                            } else {
                              setVoiceRepliesEnabled(true);
                            }
                          }}
                          aria-label={voiceRepliesEnabled ? "Mute spoken replies" : "Enable spoken replies"}
                          title={isSpeaking ? "Speaking..." : voiceRepliesEnabled ? "Spoken replies On" : "Spoken replies Off"}
                        >
                          {voiceRepliesEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                        </button>
                        <button
                          type="button"
                          className={`mic-circle-btn ${isRecording ? "recording" : ""}`}
                          onClick={toggleRecording}
                          disabled={isBusy || isTranscribing}
                          aria-label={isRecording ? "Stop recording" : "Start voice input"}
                          title={isRecording ? "Stop recording" : "Speak in English or Hinglish"}
                        >
                          <Mic size={16} />
                        </button>
                        <button
                          type="submit"
                          className="send-circle-btn"
                          disabled={!input.trim() || isBusy || isRecording || isTranscribing}
                          aria-label="Send"
                        >
                          <Send size={15} />
                        </button>
                    </div>
                    </div>
                  </form>
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {/* Floating Session Allergy Notification */}
      {unsavedAllergens.length > 0 && !allergyToastDismissed && (
        <div className="allergy-toast" role="status">
          <div>
            <div style={{ fontWeight: 600, color: "var(--text)" }}>
              Session allergy: {unsavedAllergens.join(", ")}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Active for this chat
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void handleSaveSessionAllergens()}
            >
              Save
            </button>
            <button
              type="button"
              aria-label="Dismiss notification"
              style={{
                border: "none",
                background: "transparent",
                color: "var(--text-muted)",
                fontSize: 15,
                lineHeight: 1,
                padding: "2px 4px",
              }}
              onClick={() => setAllergyToastDismissed(true)}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Floating Side Live Order Tracker */}
      {activeOrder && !orderPopupHidden && !cartOpen && (
        <div
          className="floating-order-card"
          onClick={() => {
            void refreshCartAndOrders();
            setCartOpen(true);
          }}
          title="Click to view full order details"
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="live-dot" />
              <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>
                Live Order
              </span>
            </div>
            <button
              type="button"
              className="floating-order-close"
              aria-label="Hide order tracker"
              onClick={(e) => {
                e.stopPropagation();
                setOrderPopupHidden(true);
              }}
            >
              ×
            </button>
          </div>

          <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>
            {activeOrder.restaurantName}
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 }}>
            <span className="pill pill-accent" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
              {activeOrder.status.replace(/_/g, " ")}
            </span>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
              {activeOrder.etaMinutes} min · ₹{activeOrder.totalRupees}
            </span>
          </div>

          <div className="timeline-track">
            {ORDER_STEPS.map((s, i) => {
              const activeIdx = ORDER_STEPS.indexOf(
                activeOrder.status as (typeof ORDER_STEPS)[number]
              );
              const cls = i < activeIdx ? "done" : i === activeIdx ? "current" : "";
              const shortLabels: Record<(typeof ORDER_STEPS)[number], string> = {
                PLACED: "Placed",
                ACCEPTED: "Accepted",
                PREPARING: "Prep",
                OUT_FOR_DELIVERY: "On way",
                DELIVERED: "Done",
              };
              return (
                <div key={s} className={`timeline-node ${cls}`}>
                  <div className="timeline-bar" />
                  <span className="timeline-label" style={{ fontSize: 9.5 }}>
                    {shortLabels[s]}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Cart & Order Tracking Pop-up Drawer */}
      {cartOpen && (
        <div className="drawer-backdrop" onClick={() => setCartOpen(false)}>
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 className="serif" style={{ margin: 0, fontSize: 22 }}>
                Cart &amp; Orders
              </h3>
              <button type="button" className="btn btn-sm" onClick={() => setCartOpen(false)}>
                Close
              </button>
            </div>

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
                    Your cart is empty. Ask Genie to add dishes!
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

                    <div className="drawer-address-box">
                      {editingDrawerAddr ? (
                        <div style={{ display: "flex", gap: 6, width: "100%" }}>
                          <input
                            value={drawerAddrDraft}
                            onChange={(e) => setDrawerAddrDraft(e.target.value)}
                            placeholder="Enter delivery address"
                            style={{ flex: 1, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--border-warm)", fontSize: 12.5 }}
                          />
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={savingDrawerAddr}
                            onClick={() => void handleSaveDrawerAddress()}
                          >
                            {savingDrawerAddr ? "..." : "Save"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setEditingDrawerAddr(false)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                            Deliver to: <strong style={{ color: "var(--text)" }}>{user.address}</strong>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setDrawerAddrDraft(user.address);
                              setEditingDrawerAddr(true);
                            }}
                          >
                            Edit
                          </button>
                        </>
                      )}
                    </div>

                    {cart.items.map((item) => (
                      <div key={item.dishId} className="cart-item">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text)" }}>
                            {item.name}
                          </div>
                          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                            ₹{item.unitPriceRupees} each · ₹{item.lineTotalPaise / 100}
                          </div>
                        </div>
                        <div className="qty-stepper" aria-label={`Quantity for ${item.name}`}>
                          <button
                            type="button"
                            className="qty-stepper-btn"
                            aria-label={item.quantity === 1 ? `Remove ${item.name}` : `Decrease ${item.name}`}
                            onClick={() => handleUpdateQty(item.dishId, item.quantity - 1)}
                          >
                            {item.quantity === 1 ? "×" : "−"}
                          </button>
                          <span className="qty-stepper-val">{item.quantity}</span>
                          <button
                            type="button"
                            className="qty-stepper-btn"
                            aria-label={`Increase ${item.name}`}
                            onClick={() => handleUpdateQty(item.dishId, item.quantity + 1)}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    ))}

                    <div className="checkout-summary-box">
                      <div className="totals-row">
                        <span>Subtotal ({cart.itemCount} items)</span>
                        <span>₹{cart.subtotalPaise / 100}</span>
                      </div>
                      <div className="totals-row">
                        <span>Delivery Fee</span>
                        <span>{cart.deliveryFeePaise === 0 ? "Free" : `₹${cart.deliveryFeePaise / 100}`}</span>
                      </div>
                      <div className="totals-row">
                        <span>Taxes</span>
                        <span>₹{cart.taxPaise / 100}</span>
                      </div>
                      <div className="totals-row total">
                        <span>To Pay</span>
                        <span>₹{cart.totalRupees}</span>
                      </div>
                    </div>

                    {cart.requiresHighValueConfirmation && (
                      <div className="pill pill-danger" style={{ textAlign: "center" }}>
                        Total exceeds ₹2,000 — requires second confirmation
                      </div>
                    )}

                    <div style={{ display: "grid", gap: 8, marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ width: "100%" }}
                        disabled={isBusy}
                        onClick={() => {
                          setCartOpen(false);
                          void sendText("Preview my order");
                        }}
                      >
                        Preview &amp; Checkout (₹{cart.totalRupees})
                      </button>

                      {cart.restaurant && !groupOrder && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ width: "100%" }}
                          disabled={groupBusy}
                          onClick={() => void handleStartGroupOrder()}
                        >
                          {groupBusy ? "Creating Group Link..." : "Start Group Order (Share Link)"}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>

            {groupOrder && (
              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">Group Order ({groupOrder.itemCount} items)</h2>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleCopyGroupLink(groupOrder.shareCode)}
                  >
                    {groupCopied ? "Copied!" : "Copy Link"}
                  </button>
                </div>
                <div className="cart-body">
                  {groupError && <div className="error-box">{groupError}</div>}
                  <div style={{ fontSize: 12, color: "var(--text-muted)", wordBreak: "break-all" }}>
                    Share: /group/{groupOrder.shareCode}
                  </div>
                  {groupOrder.participants.map((p, idx) => (
                    <div key={`${p.participantName}-${idx}`} className="cart-item" style={{ alignItems: "flex-start" }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{p.participantName}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          {p.items.map((i) => `${i.dishName} ×${i.quantity}`).join(", ")}
                        </div>
                      </div>
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>₹{p.subtotalRupees}</span>
                    </div>
                  ))}
                  <div className="totals-row total">
                    <span>Group Total</span>
                    <span>₹{groupOrder.totalRupees}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={groupBusy || groupOrder.itemCount === 0}
                    onClick={() => void handleImportGroupOrder(groupOrder.shareCode)}
                  >
                    {groupBusy ? "Importing..." : "Lock & Import to Cart"}
                  </button>
                </div>
              </section>
            )}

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
                    const shortLabels: Record<(typeof ORDER_STEPS)[number], string> = {
                      PLACED: "Placed",
                      ACCEPTED: "Accepted",
                      PREPARING: "Prep",
                      OUT_FOR_DELIVERY: "On way",
                      DELIVERED: "Done",
                    };
                    return (
                      <div key={order.id} className="order-track-card">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <strong style={{ fontSize: 14 }}>{order.restaurantName}</strong>
                          <span
                            className={`pill ${order.status === "CANCELLED" ? "pill-danger" : "pill-accent"}`}
                          >
                            {order.status.replace(/_/g, " ")}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                          ₹{order.totalRupees} · ETA {order.etaMinutes} min · {order.deliveryAddress}
                        </div>
                        {order.items && order.items.length > 0 && (
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 4 }}>
                            {order.items.map((i) => `${i.dishName} ×${i.quantity}`).join(", ")}
                          </div>
                        )}

                        {order.status !== "CANCELLED" && (
                          <div className="timeline-track" style={{ marginTop: 10 }}>
                            {ORDER_STEPS.map((s, i) => {
                              const cls = i < stepIdx ? "done" : i === stepIdx ? "current" : "";
                              return (
                                <div key={s} className={`timeline-node ${cls}`}>
                                  <div className="timeline-bar" />
                                  <span className="timeline-label">{shortLabels[s]}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {order.status !== "CANCELLED" &&
                          order.status !== "OUT_FOR_DELIVERY" &&
                          order.status !== "DELIVERED" && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ marginTop: 10 }}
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
        </div>
      )}
    </div>
  );
}
