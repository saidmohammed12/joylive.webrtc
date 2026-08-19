const http = require("http");
const WebSocket = require("ws");

const PORT = process.env.PORT || 10000;

const httpServer = http.createServer((req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/plain; charset=utf-8"
  });

  res.end("JoyLive WebRTC Server is running!");
});

const wss = new WebSocket.Server({
  server: httpServer
});

const rooms = new Map();

wss.on("connection", (socket) => {

  let roomId = null;

  console.log("WebSocket client connected");

  socket.on("message", (data) => {

    try {

      const message = JSON.parse(data.toString());

      /* =========================
         JOIN ROOM
      ========================= */

      if (message.type === "join") {

        roomId = String(
          message.room || "joylive-room-1"
        );

        if (!rooms.has(roomId)) {
          rooms.set(roomId, new Set());
        }

        const room = rooms.get(roomId);

        room.add(socket);

        console.log(
          `Client joined room: ${roomId}`
        );

        /*
         * Notify existing users
         * that a new user joined.
         */

        room.forEach((client) => {

          if (
            client !== socket &&
            client.readyState === WebSocket.OPEN
          ) {

            client.send(
              JSON.stringify({
                type: "user-joined"
              })
            );

          }

        });

        return;
      }

      /* =========================
         REQUIRE ROOM
      ========================= */

      if (!roomId) {
        return;
      }

      const room = rooms.get(roomId);

      if (!room) {
        return;
      }

      /* =========================
         RELAY SIGNAL
      ========================= */

      room.forEach((client) => {

        if (
          client !== socket &&
          client.readyState === WebSocket.OPEN
        ) {

          client.send(
            JSON.stringify(message)
          );

        }

      });

    }

    catch(error) {

      console.error(
        "Message error:",
        error
      );

    }

  });

  /* =========================
     DISCONNECT
  ========================= */

  socket.on("close", () => {

    console.log(
      "WebSocket client disconnected"
    );

    if (!roomId) {
      return;
    }

    const room = rooms.get(roomId);

    if (!room) {
      return;
    }

    room.delete(socket);

    /*
     * Notify remaining users.
     */

    room.forEach((client) => {

      if (
        client.readyState === WebSocket.OPEN
      ) {

        client.send(
          JSON.stringify({
            type: "user-left"
          })
        );

      }

    });

    if (room.size === 0) {

      rooms.delete(roomId);

      console.log(
        `Room deleted: ${roomId}`
      );

    }

  });

  socket.on("error", (error) => {

    console.error(
      "WebSocket error:",
      error
    );

  });

});


/* =========================
   START SERVER
========================= */

httpServer.listen(PORT, "0.0.0.0", () => {

  console.log(
    `JoyLive WebRTC server running on port ${PORT}`
  );

  console.log(
    `Port: ${PORT}`
  );

});
