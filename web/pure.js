// Разбор без DOM: какие инструменты у сессии, какие у всех, что можно добавить, сколько раз использованы.

export function pluginOf(id) {
  return id.startsWith("core:") ? id.slice(5) : id.split("@")[0];
}

const calls = (u) => (u ? (u.tool || 0) + (u.command || 0) + (u.file || 0) : 0);

function keysOf(id, kind) {
  if (kind === "mcp") return (k) => k.startsWith(`mcp:${id}/`);
  const p = pluginOf(id);
  return (k) => k.startsWith(`skill:${p}:`) || k.startsWith(`mcp:plugin:${p}:`);
}

function tally(hit, uses) {
  let count = 0, last = 0;
  for (const [k, u] of Object.entries(uses || {})) {
    if (!hit(k)) continue;
    count += calls(u);
    last = Math.max(last, u?.last || 0);
  }
  return { count, last };
}

// count — вызовы самой сессии и её исполнителей (hub task run), ex — из них у исполнителей
export function usage(id, kind, own, executors) {
  const hit = keysOf(id, kind);
  const a = tally(hit, own), b = tally(hit, executors);
  return { count: a.count + b.count, ex: b.count, last: Math.max(a.last, b.last) };
}

function loaded(id, kind, kit) {
  if (!kit) return false;
  if (kind === "mcp") return (kit.mcp || []).some((m) => m.name === id);
  const p = pluginOf(id);
  return (kit.skills || []).some((s) => s.plugin === p) || (kit.mcp || []).some((m) => m.name.startsWith(`plugin:${p}:`));
}

// tools: id сессии; catalog: снимок; kit: ответ /api/session/kit (может быть null, пока не пришёл)
export function model(tools, catalog, kit) {
  const own = kit?.used?.own || {}, executors = kit?.used?.executors || {};
  const mine = new Set(tools || []);
  const row = (id) => {
    const c = catalog[id] || {};
    const kind = c.kind === "mcp" ? "mcp" : "skill";
    return { id, name: pluginOf(id), kind, about: c.description || "", risky: (c.risk || []).length > 0, ...usage(id, kind, own, executors) };
  };
  const byName = (a, b) => a.name.localeCompare(b.name);
  const granted = [...mine].map(row).sort((a, b) => b.count - a.count || byName(a, b));
  const rest = Object.keys(catalog).filter((id) => !mine.has(id)).map(row);
  const base = rest.filter((r) => loaded(r.id, r.kind, kit?.kit)).sort(byName);
  const baseIds = new Set(base.map((r) => r.id));
  const add = rest.filter((r) => !baseIds.has(r.id)).sort(byName);
  return {
    skills: granted.filter((r) => r.kind === "skill"),
    mcp: granted.filter((r) => r.kind === "mcp"),
    base,
    add,
    used: granted.filter((r) => r.count > 0).length,
  };
}

export function timesRu(n) {
  const a = n % 10, b = n % 100;
  const w = a === 1 && b !== 11 ? "раз" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "раза" : "раз";
  return `${n} ${w}`;
}

export function match(row, q) {
  if (!q) return true;
  const s = q.toLowerCase();
  return row.id.toLowerCase().includes(s) || row.about.toLowerCase().includes(s);
}
