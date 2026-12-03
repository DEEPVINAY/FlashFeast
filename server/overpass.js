const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];

function formatOsmAddress(tags = {}) {
  if (tags["addr:full"]) return String(tags["addr:full"]).trim();
  const parts = [
    [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ").trim(),
    tags["addr:suburb"] || tags["addr:neighbourhood"],
    tags["addr:city"]
  ]
    .map((p) => (p ? String(p).trim() : ""))
    .filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

async function querySingleMirror(endpoint, overpassQuery) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": "FlashFeast/1.0 (contact@flash-feast.com)",
      Referer: "https://flash-feast.com/"
    },
    body: `data=${encodeURIComponent(overpassQuery)}`,
    signal: AbortSignal.timeout(10_000)
  });

  if (response.status === 429 || response.status >= 500 || !response.ok) {
    throw new Error(`Overpass ${endpoint} HTTP ${response.status}`);
  }

  return response.json();
}

export async function fetchOverpassRestaurants(lat, lng, radiusKm = 5) {
  const radiusMeters = Math.round(radiusKm * 1000);
  const overpassQuery = `[out:json][timeout:10];nwr["amenity"~"restaurant|fast_food|cafe"]["name"](around:${radiusMeters},${lat},${lng});out center 60;`;

  const payload = await Promise.any(
    OVERPASS_ENDPOINTS.map((endpoint) => querySingleMirror(endpoint, overpassQuery))
  );

  const elements = Array.isArray(payload?.elements) ? payload.elements : [];
  const seen = new Set();
  const items = [];

  for (const el of elements) {
    const name = el?.tags?.name ? String(el.tags.name).trim() : "";
    if (!name) continue;

    const elLat = el.type === "node" ? el.lat : el.center?.lat;
    const elLon = el.type === "node" ? el.lon : el.center?.lon;
    if (!Number.isFinite(elLat) || !Number.isFinite(elLon)) continue;

    const osmId = `${el.type}/${el.id}`;
    if (seen.has(osmId)) continue;
    seen.add(osmId);

    const rawCuisine = el.tags.cuisine || el.tags.amenity || "Restaurant";
    const cuisine = String(rawCuisine).split(";")[0].replace(/_/g, " ").trim().slice(0, 120);

    items.push({
      osm_id: osmId,
      name: name.slice(0, 255),
      cuisine: cuisine || "Restaurant",
      address: formatOsmAddress(el.tags),
      latitude: elLat,
      longitude: elLon
    });
  }

  return items;
}
