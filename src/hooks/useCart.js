import { useEffect, useMemo, useState } from "react";

export const CART_STORAGE_KEY = "flashfeast_cart_v1";

export function makeCartKey(restaurantId, itemId) {
  return `${String(restaurantId || "default")}::${String(itemId)}`;
}

export function applyCartDelta(cartMap, item, delta) {
  const key = makeCartKey(item.restaurantId, item.id);
  const existing = cartMap[key];
  const currentQty = existing ? existing.quantity : 0;
  const nextQty = Math.max(0, currentQty + delta);

  const next = { ...cartMap };
  if (nextQty === 0) {
    delete next[key];
    return next;
  }

  next[key] = {
    key,
    itemId: item.id,
    restaurantId: String(item.restaurantId || "default"),
    kitchen: item.kitchen,
    name: item.name,
    price: Number(item.price),
    image: item.image,
    quantity: nextQty
  };
  return next;
}

export function deriveCartTotals(cartMap) {
  const items = Object.values(cartMap).filter((entry) => entry && entry.quantity > 0);
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const delivery = items.length ? (subtotal > 799 ? 0 : 49) : 0;
  const serviceFee = items.length ? 19 : 0;
  const total = subtotal + delivery + serviceFee;
  const activeRestaurantId = items[0]?.restaurantId || null;
  const activeRestaurantName = items[0]?.kitchen || "";

  return {
    items,
    itemCount,
    subtotal,
    delivery,
    serviceFee,
    total,
    activeRestaurantId,
    activeRestaurantName
  };
}

function readSavedCart() {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function useCart() {
  const [cartMap, setCartMap] = useState(() => readSavedCart());
  const [pendingSwitch, setPendingSwitch] = useState(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartMap));
    } catch {
      // Ignore storage quota errors
    }
  }, [cartMap]);

  const totals = useMemo(() => deriveCartTotals(cartMap), [cartMap]);

  const getItemQuantity = (item) => {
    const key = makeCartKey(item.restaurantId, item.id);
    return cartMap[key]?.quantity || 0;
  };

  const updateCartItem = (item, delta) => {
    setCartMap((current) => {
      const currentTotals = deriveCartTotals(current);
      const targetRestaurantId = String(item.restaurantId || "default");

      if (
        delta > 0 &&
        currentTotals.activeRestaurantId &&
        currentTotals.activeRestaurantId !== targetRestaurantId
      ) {
        setPendingSwitch({
          item,
          delta,
          currentRestaurantName: currentTotals.activeRestaurantName,
          nextRestaurantName: item.kitchen
        });
        return current;
      }

      return applyCartDelta(current, item, delta);
    });
  };

  const confirmRestaurantSwitch = () => {
    if (!pendingSwitch) return;
    const { item, delta } = pendingSwitch;
    setCartMap(applyCartDelta({}, item, delta));
    setPendingSwitch(null);
  };

  const dismissRestaurantSwitch = () => {
    setPendingSwitch(null);
  };

  const clearCart = () => {
    setCartMap({});
    setPendingSwitch(null);
  };

  return {
    cartMap,
    ...totals,
    pendingSwitch,
    getItemQuantity,
    updateCartItem,
    confirmRestaurantSwitch,
    dismissRestaurantSwitch,
    clearCart
  };
}
