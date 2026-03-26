const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

// Room storage: roomCode -> { users: [socketId, socketId], usernames: {} }
let rooms = {};

function generateRoomCode() {
  // Generate a 6-char hex code like "A3F8B1"
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

io.on("connection", (socket) => {
  const username = "AGENT_" + Math.floor(Math.random() * 10000);
  console.log(`[+] ${username} connected (${socket.id})`);

  socket.emit("assign_username", username);

  // CREATE ROOM
  socket.on("create_room", () => {
    let code = generateRoomCode();
    // Make sure code is unique
    while (rooms[code]) {
      code = generateRoomCode();
    }

    rooms[code] = {
      users: [socket.id],
      usernames: { [socket.id]: username }
    };

    socket.join(code);
    socket.roomCode = code;

    socket.emit("room_created", { code });
    socket.emit("receive_message", {
      user: "SYSTEM",
      text: `SECURE ROOM INITIALIZED. ACCESS CODE: ${code}`,
      type: "system"
    });
    socket.emit("receive_message", {
      user: "SYSTEM",
      text: "WAITING FOR SECOND AGENT TO CONNECT...",
      type: "system"
    });

    console.log(`[ROOM] ${username} created room ${code}`);
  });

  // JOIN ROOM
  socket.on("join_room", (code) => {
    const upperCode = code.toUpperCase();
    const room = rooms[upperCode];

    if (!room) {
      socket.emit("room_error", { text: "INVALID ACCESS CODE. ROOM NOT FOUND." });
      return;
    }

    if (room.users.length >= 2) {
      socket.emit("room_error", { text: "ROOM CAPACITY REACHED. ACCESS DENIED." });
      return;
    }

    if (room.users.includes(socket.id)) {
      socket.emit("room_error", { text: "ALREADY INSIDE THIS ROOM." });
      return;
    }

    room.users.push(socket.id);
    room.usernames[socket.id] = username;

    socket.join(upperCode);
    socket.roomCode = upperCode;

    // Notify both users
    const partnerSocketId = room.users.find(id => id !== socket.id);
    const partnerName = room.usernames[partnerSocketId];

    socket.emit("room_joined", { code: upperCode, partnerName });
    socket.emit("receive_message", {
      user: "SYSTEM",
      text: `ROOM ${upperCode} ACCESSED. SECURE TUNNEL ESTABLISHED.`,
      type: "system"
    });

    // Notify existing user
    io.to(partnerSocketId).emit("partner_joined", { partnerName: username });
    io.to(partnerSocketId).emit("receive_message", {
      user: "SYSTEM",
      text: `SECOND AGENT CONNECTED. CHANNEL IS NOW LIVE.`,
      type: "system"
    });

    console.log(`[ROOM] ${username} joined room ${upperCode}`);
  });

  // SEND MESSAGE (to room)
  socket.on("send_message", (msg) => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) {
      socket.emit("receive_message", {
        user: "SYSTEM",
        text: "NO ACTIVE ROOM. CREATE OR JOIN ONE FIRST.",
        type: "system"
      });
      return;
    }

    const room = rooms[code];
    if (room.users.length < 2) {
      socket.emit("receive_message", {
        user: "SYSTEM",
        text: "WAITING FOR PARTNER. MESSAGE NOT DELIVERED.",
        type: "system"
      });
      return;
    }

    // Send to partner
    const partnerSocketId = room.users.find(id => id !== socket.id);
    if (partnerSocketId) {
      io.to(partnerSocketId).emit("receive_message", {
        user: room.usernames[socket.id],
        text: msg,
        type: "other"
      });
    }

    // Echo back to sender
    socket.emit("receive_message", {
      user: "You",
      text: msg,
      type: "me"
    });
  });

  // TYPING INDICATOR
  socket.on("typing", (isTyping) => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;

    const room = rooms[code];
    const partnerSocketId = room.users.find(id => id !== socket.id);
    if (partnerSocketId) {
      io.to(partnerSocketId).emit("partner_typing", isTyping);
    }
  });

  // LEAVE ROOM
  socket.on("leave_room", () => {
    handleLeaveRoom(socket);
  });

  // DISCONNECT
  socket.on("disconnect", () => {
    handleLeaveRoom(socket);
    console.log(`[-] ${username} disconnected`);
  });
});

function handleLeaveRoom(socket) {
  const code = socket.roomCode;
  if (!code || !rooms[code]) return;

  const room = rooms[code];
  const leavingUsername = room.usernames[socket.id];

  // Notify partner
  const partnerSocketId = room.users.find(id => id !== socket.id);
  if (partnerSocketId) {
    io.to(partnerSocketId).emit("receive_message", {
      user: "SYSTEM",
      text: `${leavingUsername} DISCONNECTED. SECURE CHANNEL TERMINATED.`,
      type: "system"
    });
    io.to(partnerSocketId).emit("partner_disconnected");
  }

  // Clean up room
  room.users = room.users.filter(id => id !== socket.id);
  delete room.usernames[socket.id];
  socket.leave(code);
  socket.roomCode = null;

  // Delete room if empty
  if (room.users.length === 0) {
    delete rooms[code];
    console.log(`[ROOM] Room ${code} destroyed (empty)`);
  }
}

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`[SERVER] Running on port ${PORT}`);
});
