// Панель «Инструменты» справа от открытой сессии: скиллы и MCP сессии с переключателями. Включить - /api/tools/grant,
// выключить - /api/tools/revoke (ядро, где он есть) или сообщение хаб-сессии от владельца. Нажатие - слово владельца.
import { model, match, timesRu } from "./pure.js";

const FRESH = 30000;
const DAYS = 7;
let hub = null, canRevoke = null;
const kits = new Map();      // сессия -> { at, data }
const busy = new Map();      // `${сессия}|${id}` -> "on" | "off": нажато, снимок ещё не пришёл
const note = new Map();      // сессия -> текст последнего ответа
const query = new Map();     // сессия -> строка поиска в «Можно добавить»

async function revokeKnown() {
  if (canRevoke !== null) return canRevoke;
  try {
    const r = await fetch("/api/marketplaces", { cache: "no-store" });
    canRevoke = r.ok && (await r.json()).revoke === true;
  } catch { canRevoke = false; }
  return canRevoke;
}

function loadKit(name) {
  const k = kits.get(name);
  if (k && (k.pending || Date.now() - k.at < FRESH)) return;
  kits.set(name, { ...(k || {}), pending: true, at: k?.at || 0 });
  fetch(`/api/session/kit?session=${encodeURIComponent(name)}&days=${DAYS}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((data) => {
      // 503 - хаб ещё читает журнал после старта: спросить снова через пару секунд, а не через FRESH
      kits.set(name, { at: data ? Date.now() : Date.now() - FRESH + 2000, data: data || k?.data || null, pending: false });
      hub.redraw();
    });
}

function when(ts) {
  const d = new Date(ts * 1000), now = new Date();
  if (d.toDateString() === now.toDateString()) return "сегодня";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "вчера";
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

async function toggle(sess, row, on, snap) {
  const key = `${sess.name}|${row.id}`;
  busy.set(key, on ? "on" : "off");
  hub.redraw();
  let text;
  if (on) {
    const r = await hub.post("/api/tools/grant", { session: sess.name, tool: row.id });
    text = r.error ? `Не включил ${row.name}: ${r.error}` : `${row.name} включён. Сессия перезапустится с ним, когда освободится.`;
    if (r.error) busy.delete(key);
  } else if (await revokeKnown()) {
    const r = await hub.post("/api/tools/revoke", { session: sess.name, tool: row.id });
    text = r.error ? `Не выключил ${row.name}: ${r.error}` : `${row.name} выключен. Сессия перезапустится без него, когда освободится.`;
    if (r.error) busy.delete(key);
  } else {
    const hubS = (snap.sessions || []).find((s) => s.kind === "hub");
    if (!hubS) {
      busy.delete(key);
      text = `Не выключил ${row.name}: нет хаб-сессии. В терминале: hub tools revoke ${sess.name} ${row.id}`;
    } else {
      const r = await hub.send({ session: hubS.name, text: `Сними инструмент ${row.id} с сессии ${sess.name} (кнопка панели «Инструменты»): hub tools revoke ${sess.name} ${row.id}` });
      text = r.ok ? `Попросил хаб-сессию выключить ${row.name}: это сделает её ход.` : `Не выключил ${row.name}: ${r.error || "хаб не ответил"}`;
      if (!r.ok) busy.delete(key);
    }
  }
  note.set(sess.name, text);
  kits.delete(sess.name);
  hub.redraw();
}

function sw(sess, row, on, snap, locked) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "atl-sw" + (on ? " on" : "");
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", String(on));
  b.setAttribute("aria-label", `${row.name}: ${on ? "выключить" : "включить"}`);
  b.disabled = !!locked;
  if (!locked) b.addEventListener("click", () => toggle(sess, row, !on, snap));
  return b;
}

function line(sess, row, snap, { on, locked, sub }) {
  const st = busy.get(`${sess.name}|${row.id}`);
  const r = document.createElement("div");
  r.className = "atl-row" + (st ? " atl-wait" : "");
  r.title = row.about ? `${row.id}\n${row.about}` : row.id;
  const n = document.createElement("div");
  n.className = "atl-n";
  const b = document.createElement("b");
  b.textContent = row.name;
  if (row.risky && !on) {
    const k = document.createElement("span");
    k.className = "atl-risk";
    k.textContent = "запускает код";
    b.append(" ", k);
  }
  const s = document.createElement("small");
  s.textContent = st ? (st === "on" ? "включаю…" : "выключаю…") : sub;
  if (!st && on && !locked && row.count === 0) s.className = "atl-zero";
  n.append(b, s);
  r.append(n, sw(sess, row, st ? st === "on" : on, snap, locked || !!st));
  return r;
}

const used = (row, kit) => (!kit ? "" : row.count ? `${timesRu(row.count)}, ${when(row.last)}`
  : row.last ? `за ${DAYS} дней не использован, последний раз ${when(row.last)}` : "не использован");

function group(title, rows, make) {
  const f = document.createDocumentFragment();
  if (!rows.length) return f;
  const h = document.createElement("div");
  h.className = "atl-grp";
  h.textContent = title;
  f.append(h, ...rows.map(make));
  return f;
}

// поле поиска живёт между снимками: пересоздавать его - терять фокус и курсор
function parts(root, name) {
  if (root._atl) return root._atl;
  const top = document.createElement("div");
  const d = document.createElement("details");
  d.className = "atl-add";
  const s = document.createElement("summary");
  const inp = document.createElement("input");
  inp.type = "search";
  inp.placeholder = "Найти в каталоге";
  inp.className = "atl-q";
  inp.addEventListener("input", () => { query.set(name, inp.value); hub.redraw(); });
  const list = document.createElement("div");
  d.append(s, inp, list);
  const box = document.createElement("div");
  box.className = "atl";
  box.append(top, d);
  root.append(box);
  root._atl = { top, d, s, inp, list };
  return root._atl;
}

function render(root, snap, ctx) {
  const sess = ctx.session;
  if (!sess) return;
  loadKit(sess.name);
  const k = kits.get(sess.name);
  const kit = k?.data || null;
  const tools = sess.tools || [];
  for (const [key, want] of busy) {   // снимок уже показывает итог нажатия: ожидание снято
    const [s, id] = key.split("|");
    if (s === sess.name && tools.includes(id) === (want === "on")) busy.delete(key);
  }
  const m = model(tools, snap.catalog || {}, kit);
  const p = parts(root, sess.name);
  const box = document.createDocumentFragment();
  const h = document.createElement("div");
  h.className = "atl-head";
  const t = document.createElement("h3");
  t.textContent = "Инструменты";
  h.append(t);
  if (ctx.close) {   // ядро не рисует × у панели session.aside: закрывает её сам плагин (ctx.close)
    const x = document.createElement("button");
    x.type = "button";
    x.className = "atl-x";
    x.textContent = "×";
    x.title = "Закрыть панель";
    x.setAttribute("aria-label", "Закрыть панель");
    x.addEventListener("click", () => ctx.close());
    h.append(x);
  }
  const sub = document.createElement("div");
  sub.className = "atl-sub";
  sub.textContent = `Включено ${m.skills.length + m.mcp.length}` + (kit ? ` · за ${DAYS} дней использовано ${m.used}` : "");
  box.append(h, sub);
  if (note.get(sess.name)) {
    const n = document.createElement("div");
    n.className = "atl-note";
    n.textContent = note.get(sess.name);
    box.append(n);
  }
  box.append(group("Скиллы", m.skills, (r) => line(sess, r, snap, { on: true, sub: used(r, kit) })));
  box.append(group("MCP", m.mcp, (r) => line(sess, r, snap, { on: true, sub: used(r, kit) })));
  if (!m.skills.length && !m.mcp.length) {
    const e = document.createElement("div");
    e.className = "atl-sub";
    e.textContent = "Своих инструментов нет, только общие.";
    box.append(e);
  }
  box.append(group("У всех сессий", m.base, (r) => line(sess, r, snap, { on: true, locked: true,
    sub: `общий, не снять${kit && r.count ? " · " + timesRu(r.count) : ""}` })));
  p.top.replaceChildren(box);
  const q = query.get(sess.name) || "";
  p.s.textContent = `Можно добавить (${m.add.length})`;
  p.list.replaceChildren(...m.add.filter((r) => match(r, q)).map((r) => line(sess, r, snap, { on: false, sub: r.kind === "mcp" ? "MCP" : "скилл" })));
}

export default function register(h) {
  hub = h;
  hub.addStyle("web/style.css");
  hub.addSlot("session.aside", { id: "agent-tools", title: "Инструменты", render });
}
