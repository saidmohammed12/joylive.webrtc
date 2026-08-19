const WebSocket = require("ws");

const PORT = process.env.PORT || 3000;

const server = new WebSocket.Server({
  port: PORT
});

const rooms = new Map();

server.on("connection", (socket) => {

  let roomId = null;

  socket.on("message", (data) => {

    try {

      const message = JSON.parse(data);

      if (message.type === "join") {

        roomId = message.room;

        if (!rooms.has(roomId)) {
          rooms.set(roomId, new Set());
        }

        const room = rooms.get(roomId);

        room.add(socket);

        room.forEach(client => {

          if (client !== socket &&
              client.readyState === WebSocket.OPEN) {

            client.send(JSON.stringify({
              type: "user-joined"
            }));

          }

        });

        return;
      }

      if (!roomId) {
        return;
      }

      const room = rooms.get(roomId);

      if (!room) {
        return;
      }

      room.forEach(client => {

        if (client !== socket &&
            client.readyState === WebSocket.OPEN) {

          client.send(JSON.stringify(message));

        }

      });

    } catch (error) {

      console.error(
        "Message error:",
        error
      );

    }

  });

  socket.on("close", () => {

    if (!roomId) {
      return;
    }

    const room = rooms.get(roomId);

    if (!room) {
      return;
    }

    room.delete(socket);

    room.forEach(client => {

      if (client.readyState === WebSocket.OPEN) {

        client.send(JSON.stringify({
          type: "user-left"
        }));

      }

    });

    if (room.size === 0) {
      rooms.delete(roomId);
    }

  });

});

console.log(
  `JoyLive WebRTC server running on port ${PORT}`
);
