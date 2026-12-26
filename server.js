const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const QRCode = require("qrcode");
const { nanoid } = require("nanoid");
const fs = require("fs");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "rooms.json");
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/$/, "");
const rooms = new Map();
fs.mkdirSync(DATA_DIR, { recursive: true });

try {
  const saved = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  for (const [id, room] of Object.entries(saved)) rooms.set(id, room);
} catch (_) {}

function persist() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(Object.fromEntries(rooms)), "utf8");
}
function cleanRoom(room) {
  return {
    id: room.id, name: room.name, accepting: room.accepting,
    perUserLimit: room.perUserLimit, current: room.current,
    queue: room.queue, createdAt: room.createdAt
  };
}
function emitRoom(room) {
  io.to(room.id).emit("room:update", cleanRoom(room));
  persist();
}
function validYouTube(input) {
  try {
    const u = new URL(input);
    let id = "";
    if (u.hostname === "youtu.be") id = u.pathname.slice(1);
    else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(u.hostname)) {
      if (u.pathname === "/watch") id = u.searchParams.get("v") || "";
      else if (u.pathname.startsWith("/embed/") || u.pathname.startsWith("/shorts/")) id = u.pathname.split("/")[2] || "";
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch (_) { return null; }
}
function getRoom(id) { return rooms.get(String(id || "").toUpperCase()); }

app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_, res) => res.json({ ok: true, rooms: rooms.size }));
app.get("/api/rooms/:id/qr", async (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: "ไม่พบห้องนี้" });
  const baseUrl = PUBLIC_URL || `${req.protocol}://${req.get("host")}`;
  const png = await QRCode.toBuffer(`${baseUrl}/join/${room.id}`, { type: "png", width: 420, margin: 1 });
  res.type("png").send(png);
});
app.get("/api/rooms/:id", (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: "ไม่พบห้องนี้" });
  res.json(cleanRoom(room));
});
app.post("/api/rooms", async (req, res) => {
  const name = String(req.body.name || "Karaoke Party").trim().slice(0, 50) || "Karaoke Party";
  const id = nanoid(6).toUpperCase();
  const hostToken = nanoid(32);
  const room = { id, name, hostToken, accepting: true, perUserLimit: 3, current: null, queue: [], createdAt: Date.now() };
  rooms.set(id, room);
  persist();
  const baseUrl = PUBLIC_URL || `${req.protocol}://${req.get("host")}`;
  const joinUrl = `${baseUrl}/join/${id}`;
  const qr = await QRCode.toDataURL(joinUrl, { width: 420, margin: 1, color: { dark: "#10121b", light: "#ffffff" } });
  res.json({ room: cleanRoom(room), hostToken, joinUrl, qr });
});

io.on("connection", socket => {
  socket.on("room:join", ({ roomId, nickname, hostToken } = {}, ack = () => {}) => {
    const room = getRoom(roomId);
    if (!room) return ack({ ok: false, error: "ไม่พบห้องนี้" });
    const isHost = !!hostToken && hostToken === room.hostToken;
    const name = String(nickname || (isHost ? "เจ้าของห้อง" : "")).trim().slice(0, 24);
    if (!isHost && !name) return ack({ ok: false, error: "กรุณาใส่ชื่อเล่น" });
    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.nickname = name;
    socket.data.isHost = isHost;
    ack({ ok: true, isHost, room: cleanRoom(room) });
    socket.emit("room:update", cleanRoom(room));
  });

  socket.on("song:add", ({ url, title } = {}, ack = () => {}) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return ack({ ok: false, error: "กรุณาเข้าห้องก่อน" });
    if (!room.accepting) return ack({ ok: false, error: "ห้องนี้หยุดรับเพลงชั่วคราว" });
    const videoId = validYouTube(String(url || ""));
    if (!videoId) return ack({ ok: false, error: "ลิงก์ YouTube ไม่ถูกต้อง กรุณาใช้ลิงก์วิดีโอปกติ" });
    const user = socket.data.nickname;
    const count = room.queue.filter(s => s.user === user).length + (room.current?.user === user ? 1 : 0);
    if (count >= room.perUserLimit) return ack({ ok: false, error: `จองได้ไม่เกิน ${room.perUserLimit} เพลงต่อคน` });
    const song = { id: nanoid(8), videoId, url: `https://www.youtube.com/watch?v=${videoId}`, title: String(title || "").trim().slice(0, 100), user, addedAt: Date.now() };
    room.queue.push(song);
    if (!room.current) room.current = room.queue.shift();
    emitRoom(room);
    ack({ ok: true });
  });

  socket.on("host:action", ({ action, songId, value } = {}, ack = () => {}) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !socket.data.isHost) return ack({ ok: false, error: "เฉพาะเจ้าของห้องเท่านั้น" });
    if (action === "next") {
      room.current = room.queue.shift() || null;
    } else if (action === "toggle-intake") {
      room.accepting = !!value;
    } else if (action === "limit") {
      room.perUserLimit = Math.max(1, Math.min(5, Number(value) || 3));
    } else if (action === "remove") {
      room.queue = room.queue.filter(s => s.id !== songId);
    } else if (action === "move-up" || action === "move-down") {
      const i = room.queue.findIndex(s => s.id === songId);
      const j = action === "move-up" ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < room.queue.length) [room.queue[i], room.queue[j]] = [room.queue[j], room.queue[i]];
    } else if (action === "clear") {
      room.queue = [];
    } else if (action === "replay") {
      if (room.current) room.current = { ...room.current, id: nanoid(8) };
    }
    emitRoom(room);
    ack({ ok: true });
  });
});

const webRoot = path.join(__dirname, "public");
app.get("/join/:id", (_, res) => res.sendFile(path.join(webRoot, "index.html")));
app.get("/room/:id", (_, res) => res.sendFile(path.join(webRoot, "index.html")));
server.listen(PORT, "0.0.0.0", () => console.log(`Karaoke Party running on ${PORT}`));
