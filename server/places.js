const GOOGLE_PLACES_URL = "https://places.googleapis.com/v1/places:searchNearby";
const FIELD_MASK =
  "places.id,places.displayName,places.location,places.primaryType,places.formattedAddress";

const dailyUsage = { date: "", count: 0 };

function canCallGooglePlaces() {
  const limit = Number(process.env.GOOGLE_PLACES_DAILY_LIMIT || 200);
  const today = new Date().toISOString().slice(0, 10);
  if (dailyUsage.date !== today) {
    dailyUsage.date = today;
    dailyUsage.count = 0;
  }
  return dailyUsage.count < limit;
}

export async function fetchGooglePlacesRestaurants(lat, lng, radiusKm = 5) {
  const apiKey = process.env.GOOGLE_PLACES_SERVER_KEY;
  if (!apiKey || !canCallGooglePlaces()) {
    return [];
  }

  dailyUsage.count += 1;
  const response = await fetch(GOOGLE_PLACES_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": FIELD_MASK
    },
    body: JSON.stringify({
      includedTypes: ["restaurant", "cafe", "fast_food_restaurant"],
      maxResultCount: 20,
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: Math.min(50_000, Math.round(radiusKm * 1000))
        }
      }
    }),
    signal: AbortSignal.timeout(10_000)
  });

  if (!response.ok) {
    throw new Error(`Google Places HTTP ${response.status}`);
  }

  const data = await response.json();
  const places = Array.isArray(data?.places) ? data.places : [];

  return places
    .filter((p) => p?.id && p?.displayName?.text && p?.location)
    .map((p) => ({
      osm_id: `google/${p.id}`,
      name: String(p.displayName.text).trim().slice(0, 255),
      source: "google",
      cuisine: p.primaryType
        ? String(p.primaryType).replace(/_/g, " ").trim().slice(0, 120)
        : "Restaurant",
      address: p.formattedAddress ? String(p.formattedAddress).trim() : null,
      latitude: Number(p.location.latitude),
      longitude: Number(p.location.longitude)
    }));
}
