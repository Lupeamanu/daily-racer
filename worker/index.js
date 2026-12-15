// Leaderboard API. Every submitted run is re-simulated here; the stored time is the server's.
import { makeTrack, seedFor } from "../track.js";
import { replay } from "../sim.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAME = /^[A-Za-z0-9 _-]{1,16}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RANK = "(SELECT COUNT(*) FROM runs x WHERE x.date = r.date AND x.frames < r.frames) + 1 AS rank";

const sha256 = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");

// Players' local dates span UTC-12..UTC+14, so accept UTC today ±1 day.
const dateOk = (d) => DATE.test(d) &&
  Math.abs(Date.parse(d) - Date.parse(new Date().toISOString().slice(0, 10))) <= 864e5;

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const cors = {
      "Access-Control-Allow-Origin": origin === env.ALLOWED_ORIGIN || local ? origin : env.ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "Content-Type",
      Vary: "Origin",
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(req.url), db = env.DB;
    try {
      if (req.method === "POST" && url.pathname === "/runs") {
        const b = await req.json().catch(() => null);
        const name = typeof b?.name === "string" ? b.name.trim() : "";
        if (!b || !dateOk(b.date) || !UUID.test(b.pid) || !UUID.test(b.secret) || !NAME.test(name) ||
            typeof b.inputs !== "string" || b.inputs.length > 20000) return json({ error: "bad request" }, 400);
        const hash = await sha256(b.secret);
        const p = await db.prepare("SELECT secret_hash FROM players WHERE pid = ?").bind(b.pid).first();
        if (p && p.secret_hash !== hash) return json({ error: "forbidden" }, 403);
        const res = replay(makeTrack(seedFor(b.date)), b.inputs, false);
        if (!res?.finished) return json({ error: "run did not finish on replay" }, 422);
        await db.batch([
          db.prepare("INSERT INTO players (pid, secret_hash, name) VALUES (?, ?, ?) " +
            "ON CONFLICT (pid) DO UPDATE SET name = excluded.name").bind(b.pid, hash, name),
          // keep the run id stable so shared ghost links keep working; only a faster run replaces it
          db.prepare("INSERT INTO runs (id, date, pid, frames, inputs, created) VALUES (?, ?, ?, ?, ?, ?) " +
            "ON CONFLICT (date, pid) DO UPDATE SET frames = excluded.frames, inputs = excluded.inputs, " +
            "created = excluded.created WHERE excluded.frames < runs.frames")
            .bind(crypto.randomUUID(), b.date, b.pid, res.frames, b.inputs, Date.now()),
        ]);
        const run = await db.prepare(`SELECT r.id, r.frames, ${RANK} FROM runs r WHERE r.date = ? AND r.pid = ?`)
          .bind(b.date, b.pid).first();
        return json(run);
      }

      if (req.method === "GET" && url.pathname === "/board") {
        const date = url.searchParams.get("date") || "";
        if (!DATE.test(date)) return json({ error: "bad request" }, 400);
        const ids = [...(url.searchParams.get("friends") || "").split(","), url.searchParams.get("me")]
          .filter((x) => UUID.test(x || "")).slice(0, 90);
        const cols = `r.id, r.pid, p.name, r.frames, ${RANK} FROM runs r JOIN players p ON p.pid = r.pid`;
        const top = await db.prepare(`SELECT ${cols} WHERE r.date = ? ORDER BY r.frames, r.created LIMIT 50`)
          .bind(date).all();
        const friends = ids.length
          ? await db.prepare(`SELECT ${cols} WHERE r.date = ? AND r.pid IN (${ids.map(() => "?").join(",")}) ` +
              "ORDER BY r.frames, r.created").bind(date, ...ids).all()
          : { results: [] };
        return json({ top: top.results, friends: friends.results });
      }

      const m = url.pathname.match(/^\/runs\/([0-9a-f-]{36})$/);
      if (req.method === "GET" && m) {
        const run = await db.prepare("SELECT r.id, r.pid, p.name, r.date, r.frames, r.inputs FROM runs r " +
          "JOIN players p ON p.pid = r.pid WHERE r.id = ?").bind(m[1]).first();
        return run ? json(run) : json({ error: "not found" }, 404);
      }
      return json({ error: "not found" }, 404);
    } catch {
      return json({ error: "server error" }, 500);
    }
  },
};
