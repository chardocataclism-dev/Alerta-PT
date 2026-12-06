// Alerta PT — servidor de alerta de queda para PTs do Rubinot
// Sem dependências: roda com `node server.js` (Node 18+).
//
// Como funciona:
//  - Cada jogador abre a página e envia um "sinal de vida" (POST /beat) a cada ~1,5 s.
//  - Cada jogador também fica ouvindo a sala por SSE (GET /events).
//  - Se alguém fica mais de TIMEOUT_MS sem mandar sinal, o servidor marca como CAIU
//    e avisa todo mundo da sala. Quando o sinal volta, avisa que VOLTOU.
//  - Fechar a aba / clicar em "Sair" avisa o servidor (POST /sair) e NÃO dispara alarme.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 3000;
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS) || 4000; // sem sinal por esse tempo = caiu
const REMOVE_DOWN_AFTER_MS = 15 * 60 * 1000; // quem ficou caído 15 min sai da lista
const MAX_ROOMS = 500;
const MAX_MEMBERS = 30;

const INDEX_HTML = fs.readFileSync(path.join(__dirname, "public", "index.html"));
const LOGO_PNG = fs.readFileSync(path.join(__dirname, "public", "logo.png"));
const EXT_PNG = fs.readFileSync(path.join(__dirname, "public", "extensao.png"));

// ---------- Streamers apoiados (lista em streamers.json) ----------
// Selo "AO VIVO": precisa das variáveis TWITCH_CLIENT_ID e TWITCH_CLIENT_SECRET
// (app gratuito criado em dev.twitch.tv/console). Sem elas, a lista aparece sem o selo.
const STREAMERS = (() => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, "streamers.json"), "utf8"));
    return [...new Set((j.streamers || []).map((s) =>
      String(s).toLowerCase().replace(/^.*twitch\.tv\//, "").replace(/[^a-z0-9_]/g, "")).filter(Boolean))].slice(0, 100);
  } catch (e) {
    console.error("Não consegui ler streamers.json:", e.message);
    return [];
  }
})();
const TWITCH_ID = process.env.TWITCH_CLIENT_ID || "";
const TWITCH_SECRET = process.env.TWITCH_CLIENT_SECRET || "";
const TWITCH_AUTH = process.env.TWITCH_AUTH_URL || "https://id.twitch.tv/oauth2/token";
const TWITCH_API = process.env.TWITCH_API_URL || "https://api.twitch.tv/helix";
const STREAMERS_CACHE_MS = 60 * 1000;

let twitchToken = null, twitchTokenExp = 0;
let perfis = { at: 0, map: {} };
let cacheStreamers = { at: 0, data: null };
let buscando = null;

async function tokenTwitch() {
  if (twitchToken && Date.now() < twitchTokenExp - 60000) return twitchToken;
  const r = await fetch(TWITCH_AUTH, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: TWITCH_ID, client_secret: TWITCH_SECRET, grant_type: "client_credentials" }),
  });
  if (!r.ok) throw new Error("token twitch " + r.status);
  const j = await r.json();
  twitchToken = j.access_token;
  twitchTokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  return twitchToken;
}

async function helix(caminho) {
  const t = await tokenTwitch();
  const r = await fetch(TWITCH_API + caminho, { headers: { "Client-Id": TWITCH_ID, Authorization: "Bearer " + t } });
  if (r.status === 401) twitchToken = null;
  if (!r.ok) throw new Error("helix " + r.status);
  return r.json();
}

function listaBase() {
  return STREAMERS.map((login) => {
    const p = perfis.map[login];
    return {
      login,
      nome: (p && p.display_name) || login,
      avatar: (p && /^https:\/\//.test(p.profile_image_url || "") && p.profile_image_url) || null,
      url: "https://www.twitch.tv/" + login,
      live: false, titulo: "", jogo: "", viewers: 0,
    };
  });
}

async function atualizarStreamers() {
  if (!TWITCH_ID || !TWITCH_SECRET || !STREAMERS.length) {
    return { aoVivoAtivo: false, streamers: listaBase() };
  }
  const agora = Date.now();
  if (agora - perfis.at > 6 * 3600 * 1000) {
    const u = await helix("/users?" + STREAMERS.map((l) => "login=" + l).join("&"));
    perfis = { at: agora, map: Object.fromEntries((u.data || []).map((x) => [String(x.login).toLowerCase(), x])) };
  }
  const s = await helix("/streams?" + STREAMERS.map((l) => "user_login=" + l).join("&"));
  const vivos = Object.fromEntries((s.data || []).map((x) => [String(x.user_login).toLowerCase(), x]));
  return {
    aoVivoAtivo: true,
    streamers: listaBase().map((b) => {
      const st = vivos[b.login];
      return st ? { ...b, live: true, titulo: String(st.title || "").slice(0, 140), jogo: st.game_name || "", viewers: st.viewer_count || 0 } : b;
    }),
  };
}

async function statusStreamers() {
  if (cacheStreamers.data && Date.now() - cacheStreamers.at < STREAMERS_CACHE_MS) return cacheStreamers.data;
  if (!buscando) {
    buscando = atualizarStreamers()
      .then((data) => { cacheStreamers = { at: Date.now(), data }; return data; })
      .catch((e) => {
        console.error("Twitch:", e.message);
        return cacheStreamers.data || { aoVivoAtivo: false, streamers: listaBase() };
      })
      .finally(() => { buscando = null; });
  }
  return buscando;
}

/** rooms: Map<sala, { members: Map<id, Member>, streams: Set<res> }> */
const rooms = new Map();

function cleanRoom(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
}
function cleanName(s) {
  return String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 30) || "Sem nome";
}
function cleanId(s) {
  return String(s || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40);
}

function getRoom(sala, create) {
  let room = rooms.get(sala);
  if (!room && create) {
    if (rooms.size >= MAX_ROOMS) return null;
    room = { members: new Map(), streams: new Set() };
    rooms.set(sala, room);
  }
  return room;
}

function snapshot(room) {
  const now = Date.now();
  return [...room.members.values()].map((m) => ({
    id: m.id,
    nome: m.nome,
    status: m.status,
    desde: m.status === "caiu" ? now - m.downAt : 0,
  }));
}

function send(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (_) {}
}

function broadcast(room, event, data) {
  for (const res of room.streams) send(res, event, data);
}

function broadcastState(room) {
  broadcast(room, "estado", { membros: snapshot(room), timeout: TIMEOUT_MS });
}

// Registra um sinal de vida. Retorna false se a sala estiver cheia.
function beat(sala, id, nome) {
  const room = getRoom(sala, true);
  if (!room) return false;
  let m = room.members.get(id);
  const now = Date.now();
  if (!m) {
    if (room.members.size >= MAX_MEMBERS) return false;
    m = { id, nome, status: "online", last: now, downAt: 0 };
    room.members.set(id, m);
    broadcast(room, "entrou", { id, nome });
    broadcastState(room);
    return true;
  }
  m.last = now;
  if (m.nome !== nome) {
    m.nome = nome;
    broadcastState(room);
  }
  if (m.status === "caiu") {
    const ficouFora = now - m.downAt;
    m.status = "online";
    m.downAt = 0;
    broadcast(room, "voltou", { id, nome: m.nome, ficouFora });
    broadcastState(room);
  }
  return true;
}

function leave(sala, id) {
  const room = getRoom(sala, false);
  if (!room) return;
  const m = room.members.get(id);
  if (!m) return;
  room.members.delete(id);
  broadcast(room, "saiu", { id, nome: m.nome });
  broadcastState(room);
}

// Vigia: a cada 500 ms, procura quem parou de mandar sinal.
setInterval(() => {
  const now = Date.now();
  for (const [sala, room] of rooms) {
    let changed = false;
    for (const m of room.members.values()) {
      if (m.status === "online" && now - m.last > TIMEOUT_MS) {
        m.status = "caiu";
        m.downAt = m.last; // momento do último sinal recebido
        broadcast(room, "caiu", { id: m.id, nome: m.nome });
        changed = true;
      } else if (m.status === "caiu" && now - m.downAt > REMOVE_DOWN_AFTER_MS) {
        room.members.delete(m.id);
        changed = true;
      }
    }
    if (changed) broadcastState(room);
    if (room.members.size === 0 && room.streams.size === 0) rooms.delete(sala);
  }
}, 500);

// "Pulso" do servidor a cada 2 s: mantém a conexão aberta e permite que cada
// navegador perceba quando a PRÓPRIA internet caiu (para não confundir com queda dos outros).
setInterval(() => {
  for (const room of rooms.values()) {
    for (const res of room.streams) {
      try {
        res.write(`event: pulso\ndata: ${Date.now()}\n\n`);
      } catch (_) {}
    }
  }
}, 2000);

function readBody(req, limit = 2048) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > limit) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch (_) {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
    return res.end(INDEX_HTML);
  }

  if (req.method === "GET" && url.pathname === "/logo.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
    return res.end(LOGO_PNG);
  }

  if (req.method === "GET" && url.pathname === "/extensao.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
    return res.end(EXT_PNG);
  }

  if (req.method === "GET" && url.pathname === "/api/streamers") {
    const data = await statusStreamers();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
    return res.end(JSON.stringify(data));
  }

  if (req.method === "GET" && url.pathname === "/saude") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }

  if (req.method === "GET" && url.pathname === "/events") {
    const sala = cleanRoom(url.searchParams.get("sala"));
    const id = cleanId(url.searchParams.get("id"));
    const nome = cleanName(url.searchParams.get("nome"));
    if (!sala || !id) {
      res.writeHead(400);
      return res.end();
    }
    if (!beat(sala, id, nome)) {
      res.writeHead(429);
      return res.end();
    }
    const room = getRoom(sala, false);
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 2000\n\n");
    room.streams.add(res);
    send(res, "estado", { membros: snapshot(room), timeout: TIMEOUT_MS });
    req.on("close", () => room.streams.delete(res));
    return;
  }

  if (req.method === "POST" && (url.pathname === "/beat" || url.pathname === "/sair")) {
    const body = await readBody(req);
    const sala = cleanRoom(body.sala);
    const id = cleanId(body.id);
    if (!sala || !id) {
      res.writeHead(400);
      return res.end();
    }
    if (url.pathname === "/beat") {
      const ok = beat(sala, id, cleanName(body.nome));
      res.writeHead(ok ? 204 : 429);
    } else {
      leave(sala, id);
      res.writeHead(204);
    }
    return res.end();
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("não encontrado");
});

server.listen(PORT, () => {
  console.log(`Alerta PT rodando em http://localhost:${PORT} (queda após ${TIMEOUT_MS / 1000}s sem sinal)`);
});
