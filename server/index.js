import express from "express";
import cors from "cors";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { query } from "./db.js";
import { fetchOverpassRestaurants } from "./overpass.js";
import { fetchGooglePlacesRestaurants } from "./places.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load env
dotenv.config({ path: path.resolve(__dirname, "../.env.local") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// --- Database Health Check ---
app.get("/api/health", async (req, res) => {
  try {
    await query("SELECT 1;");
    res.json({ status: "ok" });
  } catch (error) {
    console.error("Health check error:", error.message);
    res.status(500).json({ status: "error" });
  }
});

function requireAdminToken(req, res, next) {
  const expected = process.env.ADMIN_API_TOKEN;
  if (!expected) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const authHeader = req.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const providedDigest = crypto.createHash("sha256").update(match[1]).digest();
  const expectedDigest = crypto.createHash("sha256").update(expected).digest();
  if (!crypto.timingSafeEqual(providedDigest, expectedDigest)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return next();
}

// --- API Routes for Deployments ---
app.use("/api/deployments", requireAdminToken);

// 1. View deployment history with timestamps
app.get("/api/deployments", async (req, res) => {
  try {
    const result = await query(`
      SELECT *
      FROM deployments
      ORDER BY deployed_at DESC;
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching deployments:", error);
    res.status(500).json({ error: error.message });
  }
});

// 2. Find failed deployments
app.get("/api/deployments/failures", async (req, res) => {
  try {
    const result = await query(`
      SELECT app, version, environment, duration_sec,
             deployed_at, source_account
      FROM deployments
      WHERE status = 'failure'
      ORDER BY deployed_at DESC;
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching failure records:", error);
    res.status(500).json({ error: error.message });
  }
});

// 3. Calculate actual success rate per application and environment
app.get("/api/deployments/stats", async (req, res) => {
  try {
    const result = await query(`
      SELECT
          app,
          environment,
          COUNT(*) AS total_deployments,
          COUNT(*) FILTER (
              WHERE status = 'success'
          ) AS successful_deployments,
          ROUND(
              100.0 * COUNT(*) FILTER (
                  WHERE status = 'success'
              ) / NULLIF(COUNT(*), 0),
              2
          ) AS success_rate
      FROM deployments
      WHERE status IN ('success', 'failure')
      GROUP BY app, environment;
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error calculating success rate:", error);
    res.status(500).json({ error: error.message });
  }
});

// 4. Find deployments initiated by each account
app.get("/api/deployments/by-account", async (req, res) => {
  try {
    const result = await query(`
      SELECT
          source_account,
          COUNT(*) AS total_deployments,
          COUNT(*) FILTER (
              WHERE status = 'failure'
          ) AS failed_deployments
      FROM deployments
      GROUP BY source_account
      ORDER BY total_deployments DESC;
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching account deployments:", error);
    res.status(500).json({ error: error.message });
  }
});

// 5. Record a new deployment
app.post("/api/deployments", async (req, res) => {
  try {
    const {
      app: appName = "FlashFeast",
      environment = "production",
      version,
      status,
      duration_sec,
      failures_per_release = 0,
      success_rate,
      source_account
    } = req.body;

    if (!version || !status || !source_account) {
      return res.status(400).json({
        error: "Missing required fields: version, status, source_account"
      });
    }

    const insertQuery = `
      INSERT INTO deployments (
          app,
          environment,
          version,
          status,
          duration_sec,
          failures_per_release,
          success_rate,
          source_account
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *;
    `;

    const result = await query(insertQuery, [
      appName,
      environment,
      version,
      status,
      duration_sec ?? null,
      failures_per_release,
      success_rate ?? null,
      source_account
    ]);

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error("Error recording deployment:", error);
    res.status(500).json({ error: error.message });
  }
});

// --- Simple In-Memory Rate Limiter ---
function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (entry.count >= max) {
      return res.status(429).json({
        error: "Too many requests. Please wait a moment and try again."
      });
    }
    entry.count += 1;
    return next();
  };
}

const nearbyRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
const geocodeRateLimiter = createRateLimiter({ windowMs: 60_000, max: 15 });

const OVERPASS_COOLDOWN_MS = Number(process.env.OVERPASS_COOLDOWN_MS || 5 * 60 * 1000);
let overpassCooldownUntil = 0;

async function upsertRestaurants(rows, { source, expiresHours = null }) {
  if (!rows.length) return;
  await query(
    `INSERT INTO restaurants (osm_id, name, source, cuisine, address, latitude, longitude, expires_at)
     SELECT
       u.osm_id,
       u.name,
       $7::varchar,
       u.cuisine,
       u.address,
       u.latitude,
       u.longitude,
       CASE WHEN $8::int IS NULL THEN NULL ELSE NOW() + make_interval(hours => $8::int) END
     FROM UNNEST(
       $1::text[],
       $2::varchar[],
       $3::varchar[],
       $4::text[],
       $5::double precision[],
       $6::double precision[]
     ) AS u(osm_id, name, cuisine, address, latitude, longitude)
     ON CONFLICT (osm_id) DO UPDATE SET
       name = EXCLUDED.name,
       source = EXCLUDED.source,
       cuisine = EXCLUDED.cuisine,
       address = EXCLUDED.address,
       latitude = EXCLUDED.latitude,
       longitude = EXCLUDED.longitude,
       expires_at = EXCLUDED.expires_at,
       updated_at = CURRENT_TIMESTAMP`,
    [
      rows.map((r) => r.osm_id),
      rows.map((r) => r.name),
      rows.map((r) => r.cuisine),
      rows.map((r) => r.address),
      rows.map((r) => r.latitude),
      rows.map((r) => r.longitude),
      source,
      expiresHours
    ]
  );
}

async function queryNearbyFromDb(lat, lng, radiusKm) {
  const latDelta = radiusKm / 111.045;
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const lngDelta = radiusKm / (111.045 * cosLat);

  const nearbyRes = await query(
    `SELECT * FROM (
       SELECT
         id,
         osm_id,
         name,
         source,
         cuisine,
         address,
         latitude,
         longitude,
         ROUND((
           6371 * 2 * ASIN(SQRT(
             POWER(SIN(RADIANS(latitude - $1) / 2), 2) +
             COS(RADIANS($1)) * COS(RADIANS(latitude)) *
             POWER(SIN(RADIANS(longitude - $2) / 2), 2)
           ))
         )::numeric, 2)::double precision AS distance_km
       FROM restaurants
       WHERE (expires_at IS NULL OR expires_at > NOW())
         AND latitude BETWEEN $3 AND $4
         AND longitude BETWEEN $5 AND $6
     ) AS candidates
     WHERE distance_km <= $7
     ORDER BY distance_km ASC
     LIMIT 30`,
    [lat, lng, lat - latDelta, lat + latDelta, lng - lngDelta, lng + lngDelta, radiusKm]
  );
  return nearbyRes.rows;
}

// --- Nearby Restaurants (Fresh Cache -> Overpass -> Stale Cache -> Google Places -> 503) ---
app.get("/api/restaurants/nearby", nearbyRateLimiter, async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const radiusKm = req.query.radius_km === undefined ? 5 : Number(req.query.radius_km);

  if (
    req.query.lat === undefined ||
    req.query.lng === undefined ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return res.status(400).json({ error: "Invalid lat or lng parameter." });
  }

  if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 10) {
    return res.status(400).json({ error: "Invalid radius_km (must be between 0 and 10)." });
  }

  const cellKey = `${lat.toFixed(2)}:${lng.toFixed(2)}`;
  let usedCacheOnly = false;
  let overpassError = null;

  try {
    // Purge expired Google Places rows
    await query(
      `DELETE FROM restaurants
       WHERE source = 'google'
         AND expires_at IS NOT NULL
         AND expires_at <= NOW()`
    );

    const cellRes = await query(
      `SELECT cell_key
       FROM restaurant_fetch_cells
       WHERE cell_key = $1
         AND fetched_at > NOW() - INTERVAL '7 days'
         AND radius_km >= $2`,
      [cellKey, radiusKm]
    );

    if (cellRes.rows.length === 0) {
      if (Date.now() < overpassCooldownUntil) {
        usedCacheOnly = true;
        overpassError = "Overpass in cooldown";
      } else {
        try {
          const fetched = await fetchOverpassRestaurants(lat, lng, radiusKm);
          await upsertRestaurants(fetched, { source: "osm", expiresHours: null });
          await query(
            `INSERT INTO restaurant_fetch_cells (cell_key, latitude, longitude, radius_km, fetched_at)
             VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
             ON CONFLICT (cell_key) DO UPDATE SET
               radius_km = GREATEST(restaurant_fetch_cells.radius_km, EXCLUDED.radius_km),
               fetched_at = CURRENT_TIMESTAMP`,
            [cellKey, Number(lat.toFixed(2)), Number(lng.toFixed(2)), radiusKm]
          );
        } catch (err) {
          usedCacheOnly = true;
          overpassError = err.message || "Overpass request failed";
          overpassCooldownUntil = Date.now() + OVERPASS_COOLDOWN_MS;
          console.warn("Overpass fetch failed; entering 5m cooldown:", overpassError);
        }
      }
    }

    let rows = await queryNearbyFromDb(lat, lng, radiusKm);

    // If Overpass failed/cooled-down and cache has no rows, fall back to Google Places (New)
    // without marking restaurant_fetch_cells so Overpass is retried later.
    if (rows.length === 0 && usedCacheOnly) {
      try {
        const googleRows = await fetchGooglePlacesRestaurants(lat, lng, radiusKm);
        if (googleRows.length > 0) {
          await upsertRestaurants(googleRows, { source: "google", expiresHours: 24 });
          rows = await queryNearbyFromDb(lat, lng, radiusKm);
        }
      } catch (googleErr) {
        console.warn("Google Places fallback failed:", googleErr.message);
      }
    }

    if (usedCacheOnly && rows.length === 0) {
      return res.status(503).json({
        error: "Unable to load nearby restaurants right now. Please try again shortly."
      });
    }

    return res.json({
      restaurants: rows,
      radius_km: radiusKm,
      cached: usedCacheOnly,
      stale: usedCacheOnly && rows.some((r) => r.source === "osm"),
      ...(overpassError && rows.some((r) => r.source === "osm")
        ? { warning: "Showing cached results because live Overpass lookup failed." }
        : {})
    });
  } catch (error) {
    console.error("Error querying nearby restaurants:", error.message);
    return res.status(500).json({ error: "Failed to fetch nearby restaurants." });
  }
});

// --- Geocoding Fallback (OpenStreetMap Nominatim) ---
app.get("/api/geocode", geocodeRateLimiter, async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q.length < 2 || q.length > 200) {
    return res.status(400).json({ error: "Please enter a valid area or city name (2-200 characters)." });
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": "FlashFeast/1.0 (https://flash-feast.com)",
        "Accept-Language": "en"
      },
      signal: AbortSignal.timeout(10_000)
    });

    if (!response.ok) {
      return res.status(502).json({ error: "Location search service returned an error. Please try again." });
    }

    const data = await response.json();
    const results = (Array.isArray(data) ? data : [])
      .map((item) => ({
        display_name: item.display_name,
        latitude: Number(item.lat),
        longitude: Number(item.lon)
      }))
      .filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude));

    return res.json({ results });
  } catch (error) {
    console.error("Geocode error:", error.message);
    return res.status(503).json({ error: "Location search timed out. Please try again." });
  }
});

// --- Reverse Geocoding (Nominatim, cached by ~1.1km grid cell) ---
const reverseGeocodeCache = new Map();

app.get("/api/reverse-geocode", geocodeRateLimiter, async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);

  if (
    req.query.lat === undefined ||
    req.query.lng === undefined ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return res.status(400).json({ error: "Invalid lat or lng parameter." });
  }

  const cacheKey = `${lat.toFixed(2)}:${lng.toFixed(2)}`;
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 7 * 24 * 60 * 60 * 1000) {
    return res.json({ area: cached.area, cached: true });
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=14`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": "FlashFeast/1.0 (contact@flash-feast.com)",
        Referer: "https://flash-feast.com/",
        "Accept-Language": "en"
      },
      signal: AbortSignal.timeout(10_000)
    });

    if (!response.ok) {
      return res.json({ area: "Your location", cached: false });
    }

    const data = await response.json();
    const addr = data?.address || {};
    const area =
      addr.suburb ||
      addr.neighbourhood ||
      addr.city_district ||
      addr.town ||
      addr.city ||
      addr.state ||
      "Your location";

    reverseGeocodeCache.set(cacheKey, { area, ts: Date.now() });
    return res.json({ area, cached: false });
  } catch {
    return res.json({ area: "Your location", cached: false });
  }
});

// --- Serve Static Frontend in Production ---
const distPath = path.resolve(__dirname, "../dist");
app.use(express.static(distPath));

// For SPA routing: serve index.html for all other unmatched requests
app.use((req, res) => {
  res.sendFile(path.join(distPath, "index.html"));
});

// Start listening if run directly
if (process.env.NODE_ENV !== "test") {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`🚀 FlashFeast Unified Server listening on http://0.0.0.0:${PORT}`);
    console.log(`📦 Serving React frontend from: ${distPath}`);
    console.log(`🔌 Neon Postgres connected via node-postgres pool`);
  });
}

export default app;
