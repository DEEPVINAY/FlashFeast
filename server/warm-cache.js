import { pool, query } from "./db.js";
import { fetchOverpassRestaurants } from "./overpass.js";

const WARM_CITIES = [
  { city: "Hyderabad", lat: 17.385, lng: 78.4867 },
  { city: "Pune", lat: 18.5204, lng: 73.8567 },
  { city: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  { city: "Mumbai", lat: 19.076, lng: 72.8777 },
  { city: "Delhi", lat: 28.6139, lng: 77.209 },
  { city: "Chennai", lat: 13.0827, lng: 80.2707 },
  { city: "Kolkata", lat: 22.5726, lng: 88.3639 }
];

const RADIUS_KM = 5;
const DELAY_MS = 2500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function warmCache() {
  console.log(`Warming restaurant cache for ${WARM_CITIES.length} cities (radius ${RADIUS_KM} km)...`);

  for (let i = 0; i < WARM_CITIES.length; i += 1) {
    const { city, lat, lng } = WARM_CITIES[i];
    const cellKey = `${lat.toFixed(2)}:${lng.toFixed(2)}`;

    try {
      const fetched = await fetchOverpassRestaurants(lat, lng, RADIUS_KM);
      if (fetched.length > 0) {
        await query(
          `INSERT INTO restaurants (osm_id, name, cuisine, address, latitude, longitude)
           SELECT * FROM UNNEST(
             $1::text[],
             $2::varchar[],
             $3::varchar[],
             $4::text[],
             $5::double precision[],
             $6::double precision[]
           )
           ON CONFLICT (osm_id) DO UPDATE SET
             name = EXCLUDED.name,
             cuisine = EXCLUDED.cuisine,
             address = EXCLUDED.address,
             latitude = EXCLUDED.latitude,
             longitude = EXCLUDED.longitude,
             updated_at = CURRENT_TIMESTAMP`,
          [
            fetched.map((r) => r.osm_id),
            fetched.map((r) => r.name),
            fetched.map((r) => r.cuisine),
            fetched.map((r) => r.address),
            fetched.map((r) => r.latitude),
            fetched.map((r) => r.longitude)
          ]
        );
      }

      await query(
        `INSERT INTO restaurant_fetch_cells (cell_key, latitude, longitude, radius_km, fetched_at)
         VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
         ON CONFLICT (cell_key) DO UPDATE SET
           radius_km = GREATEST(restaurant_fetch_cells.radius_km, EXCLUDED.radius_km),
           fetched_at = CURRENT_TIMESTAMP`,
        [cellKey, Number(lat.toFixed(2)), Number(lng.toFixed(2)), RADIUS_KM]
      );

      console.log(`✅ ${city}: cached ${fetched.length} restaurants`);
    } catch (err) {
      console.warn(`⚠️ ${city}: Overpass failed (${err.message})`);
    }

    if (i < WARM_CITIES.length - 1) {
      await sleep(DELAY_MS);
    }
  }

  await pool.end();
  console.log("Cache warm-up complete.");
}

warmCache();
