import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

export const ALL_RESTAURANTS_ID = "all";
export const ALL_CATEGORIES = "All";

export function filterMenuItems(items, { selectedRestaurantId = ALL_RESTAURANTS_ID, activeCategory = ALL_CATEGORIES, query = "" }) {
  const needle = query.trim().toLowerCase();

  return items.filter((item) => {
    const matchesRestaurant =
      selectedRestaurantId === ALL_RESTAURANTS_ID ||
      String(item.restaurantId) === String(selectedRestaurantId);
    const matchesCategory =
      activeCategory === ALL_CATEGORIES || item.category === activeCategory;
    if (!matchesRestaurant || !matchesCategory) {
      return false;
    }
    if (!needle) {
      return true;
    }
    const searchText = `${item.name} ${item.kitchen} ${item.category}`.toLowerCase();
    return searchText.includes(needle);
  });
}

function readInitialFilterParams() {
  if (typeof window === "undefined") {
    return { restaurant: ALL_RESTAURANTS_ID, category: ALL_CATEGORIES };
  }
  const params = new URLSearchParams(window.location.search);
  return {
    restaurant: params.get("restaurant") || ALL_RESTAURANTS_ID,
    category: params.get("category") || ALL_CATEGORIES
  };
}

export function useMenuFilters(localRestaurants, localMenu) {
  const initial = useMemo(() => readInitialFilterParams(), []);
  const [selectedRestaurantId, setSelectedRestaurantId] = useState(initial.restaurant);
  const [activeCategory, setActiveCategory] = useState(initial.category);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const chipRefs = useRef(new Map());

  // Keep selected restaurant and category synced to URL query params so reload preserves filters
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (selectedRestaurantId && selectedRestaurantId !== ALL_RESTAURANTS_ID) {
      url.searchParams.set("restaurant", selectedRestaurantId);
    } else {
      url.searchParams.delete("restaurant");
    }
    if (activeCategory && activeCategory !== ALL_CATEGORIES) {
      url.searchParams.set("category", activeCategory);
    } else {
      url.searchParams.delete("category");
    }
    window.history.replaceState({}, "", url.toString());
  }, [selectedRestaurantId, activeCategory]);

  // If restaurants loaded and URL had a restaurant id that no longer exists nearby, reset cleanly
  useEffect(() => {
    if (!localRestaurants.length || selectedRestaurantId === ALL_RESTAURANTS_ID) {
      return;
    }
    const stillExists = localRestaurants.some(
      (r) => String(r.restaurantKey) === String(selectedRestaurantId)
    );
    if (!stillExists) {
      setSelectedRestaurantId(ALL_RESTAURANTS_ID);
    }
  }, [localRestaurants, selectedRestaurantId]);

  const prevRestaurantIdRef = useRef(selectedRestaurantId);

  // Smoothly scroll the active restaurant chip horizontally inside the chip bar (never scroll page vertically)
  useEffect(() => {
    const changed = prevRestaurantIdRef.current !== selectedRestaurantId;
    prevRestaurantIdRef.current = selectedRestaurantId;

    if (!changed && selectedRestaurantId === ALL_RESTAURANTS_ID) {
      return;
    }

    const activeChip = chipRefs.current.get(String(selectedRestaurantId));
    const container = activeChip?.parentElement;
    if (activeChip && container && typeof container.scrollTo === "function") {
      const targetLeft =
        activeChip.offsetLeft - container.clientWidth / 2 + activeChip.clientWidth / 2;
      container.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    }
  }, [selectedRestaurantId, localRestaurants.length]);

  const restaurantOptions = useMemo(
    () => [
      { id: ALL_RESTAURANTS_ID, name: "All nearby" },
      ...localRestaurants.map((item) => ({
        id: String(item.restaurantKey),
        name: item.name
      }))
    ],
    [localRestaurants]
  );

  const selectedRestaurantProfile = useMemo(
    () =>
      localRestaurants.find(
        (restaurant) => String(restaurant.restaurantKey) === String(selectedRestaurantId)
      ) || null,
    [localRestaurants, selectedRestaurantId]
  );

  // Categories available (reflecting current restaurant selection if one is chosen, plus all)
  const categories = useMemo(() => {
    const baseItems =
      selectedRestaurantId === ALL_RESTAURANTS_ID
        ? localMenu
        : localMenu.filter((item) => String(item.restaurantId) === String(selectedRestaurantId));
    const unique = [ALL_CATEGORIES, ...new Set(baseItems.map((item) => item.category))];
    return unique;
  }, [localMenu, selectedRestaurantId]);

  const filteredMenu = useMemo(
    () =>
      filterMenuItems(localMenu, {
        selectedRestaurantId,
        activeCategory,
        query: deferredQuery
      }),
    [localMenu, selectedRestaurantId, activeCategory, deferredQuery]
  );

  const registerChipRef = (id) => (node) => {
    if (node) {
      chipRefs.current.set(String(id), node);
    } else {
      chipRefs.current.delete(String(id));
    }
  };

  return {
    selectedRestaurantId,
    setSelectedRestaurantId,
    activeCategory,
    setActiveCategory,
    query,
    setQuery,
    restaurantOptions,
    selectedRestaurantProfile,
    categories,
    filteredMenu,
    registerChipRef
  };
}
