const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { Chess } = require("chess.js");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const rooms = new Map();

app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true, rooms: rooms.size }));

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function publicState(room) {
  return { code: room.code, pgn: room.chess.pgn(), fen: room.chess.fen(), started: room.players.w && room.players.b };
}

io.on("connection", socket => {
  socket.on("createRoom", ({ seconds } = {}) => {
    const code = makeCode();
    const room = {
      code,
      chess: new Chess(),
      players: { w: socket.id, b: null },
      seconds: Math.max(60, Math.min(900, Number(seconds) || 300))
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.color = "w";
    socket.emit("roomCreated", { code, color: "w", seconds: room.seconds });
  });

  socket.on("joinRoom", ({ code } = {}) => {
    code = String(code || "").toUpperCase();
    const room = rooms.get(code);
    if (!room) return socket.emit("roomError", { message: "Комната с таким кодом не найдена." });
    if (room.players.b || room.players.w === socket.id)
      return socket.emit("roomError", { message: "Комната уже заполнена." });
    room.players.b = socket.id;
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.color = "b";
    socket.emit("roomJoined", { code, color: "b", started: true, seconds: room.seconds, pgn: room.chess.pgn() });
    io.to(code).emit("opponentJoined", { code });
    io.to(code).emit("gameState", publicState(room));
  });

  socket.on("makeMove", ({ code, from, to, promotion } = {}) => {
    const room = rooms.get(String(code || "").toUpperCase());
    if (!room || socket.data.roomCode !== room.code)
      return socket.emit("roomError", { message: "Ты не состоишь в этой комнате." });
    if (!room.players.w || !room.players.b)
      return socket.emit("roomError", { message: "Ожидаем второго игрока." });
    const color = socket.data.color;
    if (room.chess.turn() !== color)
      return socket.emit("roomError", { message: "Сейчас ход соперника." });
    let move;
    try { move = room.chess.move({ from, to, promotion: promotion || "q" }); } catch (_) {}
    if (!move) return socket.emit("roomError", { message: "Недопустимый ход." });
    io.to(room.code).emit("gameState", publicState(room));
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    // Keep the room reserved so a random third player cannot take the seat.
    socket.to(code).emit("opponentDisconnected");
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => console.log(`CHESS server listening on ${PORT}`));
