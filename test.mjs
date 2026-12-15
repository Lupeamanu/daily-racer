import assert from "node:assert";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { makeTrack, makeScenery, seedFor } from "./track.js";
import { clipNear, project, toCam } from "./view.js";
import { W, code, encodeInputs, decodeInputs, replay, bot, medals } from "./sim.js";
import worker from "./worker/index.js";

// track
const a = makeTrack(seedFor("2026-12-15")), b = makeTrack(seedFor("2026-12-15"));
assert.deepStrictEqual(a, b, "same date must give same track");
assert.notDeepStrictEqual(a, makeTrack(seedFor("2026-12-16")), "different dates differ");
assert.strictEqual(a.length, 240);
assert.ok(a.flat().every((v) => v > 0 && v < 1000), "track stays inside the world");

// view math
const quad = (z0, z1) => [{ x: -1, z: z0 }, { x: 1, z: z0 }, { x: 1, z: z1 }, { x: -1, z: z1 }];
assert.deepStrictEqual(clipNear(quad(5, 10), 1), quad(5, 10), "in front: unchanged");
assert.strictEqual(clipNear(quad(-10, -5), 1).length, 0, "behind: dropped");
const cut = clipNear(quad(-5, 10), 1);
assert.ok(cut.length === 4 && cut.every((p) => p.z >= 1), "straddling: clipped to near plane");
const cam = { x: 0, y: 0, a: 0, h: 30, f: 160, cx: 160, hy: 80 };
assert.strictEqual(project(toCam([50, 0], cam), cam)[0], 160, "straight ahead is screen center");
assert.ok(toCam([0, 10], cam).x > 0, "+y is the driver's right when facing +x");

// inputs encoding
const codes = Array.from({ length: 500 }, (_, i) => code({ gas: i % 7 < 5, brake: i % 11 === 0, steer: (i % 3) - 1 }));
assert.deepStrictEqual(decodeInputs(encodeInputs(codes)), codes, "inputs round-trip");
assert.strictEqual(decodeInputs("x5"), null, "bad input string rejected");
assert.strictEqual(decodeInputs("a999999"), null, "over-long run rejected");

// sim: bot finishes, replay is deterministic, cheese and tampering don't win
const botIn = bot(a), r1 = replay(a, botIn), r2 = replay(a, botIn);
assert.ok(r1.finished && r1.frames === r2.frames && r1.splits.length === 12, "bot finishes 3 laps, deterministically");
const circle = encodeInputs(Array(3600).fill(code({ gas: true, brake: false, steer: 1 })));
assert.ok(!replay(a, circle).finished, "driving in circles never finishes");
assert.ok(!replay(a, botIn.slice(0, botIn.length / 2).replace(/[a-l]$/, "")).finished, "truncated run doesn't finish");
const m = medals(r1.frames);
assert.ok(m.gold < m.silver && m.silver < m.bronze, "medal order");

// scenery stays off the road
const sc = makeScenery(seedFor("2026-12-15"), a);
assert.ok(sc.length > 50 && sc.some((s) => s.kind === "sign"), "trees and signs placed");
assert.ok(sc.every((s) => a.every(([x, y]) => Math.hypot(x - s.x, y - s.y) > W / 2 + 7)), "scenery off the road");

// worker, against a real in-memory SQLite standing in for D1
const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("./worker/schema.sql", import.meta.url), "utf8"));
const stmt = (sql, args = []) => ({
  bind: (...x) => stmt(sql, x),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  exec: () => db.prepare(sql).run(...args),
});
const env = { ALLOWED_ORIGIN: "https://example.github.io", DB: { prepare: (sql) => stmt(sql), batch: async (ss) => ss.map((s) => s.exec()) } };
const call = async (path, body) => {
  const res = await worker.fetch(new Request(`http://w${path}`, body ? { method: "POST", body: JSON.stringify(body) } : {}), env);
  return [res.status, await res.json()];
};
const today = new Date().toISOString().slice(0, 10), tp = makeTrack(seedFor(today)), tbot = bot(tp);
const tFrames = replay(tp, tbot, false).frames;
const me = { date: today, pid: crypto.randomUUID(), secret: crypto.randomUUID(), name: "Ace", inputs: tbot };
let [st, j] = await call("/runs", me);
assert.strictEqual(st, 200); assert.strictEqual(j.frames, tFrames); assert.strictEqual(j.rank, 1);
const runId = j.id;
[st, j] = await call("/runs", { ...me, inputs: "e60" + tbot }); // slower: 1 s standing still
assert.strictEqual(j.frames, tFrames, "slower run keeps best"); assert.strictEqual(j.id, runId, "run id stays stable");
assert.strictEqual((await call("/runs", { ...me, secret: crypto.randomUUID() }))[0], 403, "wrong secret rejected");
assert.strictEqual((await call("/runs", { ...me, name: "<script>" }))[0], 400, "bad name rejected");
assert.strictEqual((await call("/runs", { ...me, date: "2020-01-01" }))[0], 400, "old date rejected");
assert.strictEqual((await call("/runs", { ...me, inputs: tbot.slice(0, 100) }))[0], 422, "unfinished run rejected");
const friend = { ...me, pid: crypto.randomUUID(), secret: crypto.randomUUID(), name: "Pal", inputs: "e30" + tbot };
assert.strictEqual((await call("/runs", friend))[1].rank, 2);
[st, j] = await call(`/board?date=${today}&me=${me.pid}&friends=${friend.pid}`);
assert.deepStrictEqual(j.top.map((r) => [r.name, r.rank]), [["Ace", 1], ["Pal", 2]]);
assert.strictEqual(j.friends.length, 2);
[st, j] = await call(`/runs/${runId}`);
assert.ok(st === 200 && j.inputs === tbot && j.name === "Ace", "ghost run fetchable");
console.log("ok");
