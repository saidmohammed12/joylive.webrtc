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


/* =========================
   SEND TO ROOM
========================= */

function sendToRoom(room, sender, message) {

  room.forEach((client) => {

    if (
      client !== sender &&
      client.readyState === WebSocket.OPEN
    ) {

      client.send(
        JSON.stringify(message)
      );

    }

  });

}


/* =========================
   CONNECTION
========================= */

wss.on("connection", (socket) => {

  let roomId = null;

  console.log(
    "WebSocket client connected"
  );


  /* =========================
     MESSAGE
  ========================= */

  socket.on("message", (data) => {

    try {

      const message =
        JSON.parse(data.toString());


      /* =========================
         JOIN ROOM
      ========================= */

      if (message.type === "join") {

        roomId =
          String(
            message.room ||
            "joylive-room-1"
          );


        if (!rooms.has(roomId)) {

          rooms.set(
            roomId,
            new Set()
          );

        }


        const room =
          rooms.get(roomId);


        room.add(socket);


        console.log(
          `Client joined room: ${roomId}`
        );


        sendToRoom(
          room,
          socket,
          {
            type: "user-joined"
          }
        );


        return;

      }


      /* =========================
         REQUIRE ROOM
      ========================= */

      if (!roomId) {
        return;
      }


      const room =
        rooms.get(roomId);


      if (!room) {
        return;
      }


      /* =========================
         GIFT
      ========================= */

      if (message.type === "gift") {

        let quantity =
          Number(message.quantity);


        /*
         * حماية الكمية
         * الحد الأدنى 1
         * الحد الأقصى 600
         */

        if (
          !Number.isFinite(quantity)
        ) {

          quantity = 1;

        }


        quantity =
          Math.floor(quantity);


        if (quantity < 1) {
          quantity = 1;
        }


        if (quantity > 600) {
          quantity = 600;
        }


        const gift =
          String(
            message.gift ||
            "🎁 هدية"
          );


        console.log(
          `Gift: ${gift} x${quantity}`
        );


        sendToRoom(
          room,
          socket,
          {
            type: "gift",
            gift: gift,
            quantity: quantity
          }
        );


        return;

      }


      /* =========================
         CLIMB REQUEST
      ========================= */

      if (
        message.type ===
        "climb-request"
      ) {

        console.log(
          "Climb request received"
        );


        sendToRoom(
          room,
          socket,
          {
            type: "climb-request",
            user:
              String(
                message.user ||
                "عضو JoyLive"
              )
          }
        );


        return;

      }


      /* =========================
         CLIMB ACCEPTED
      ========================= */

      if (
        message.type ===
        "climb-accepted"
      ) {

        console.log(
          "Climb request accepted"
        );


        sendToRoom(
          room,
          socket,
          {
            type: "climb-accepted"
          }
        );


        return;

      }


      /* =========================
         CLIMB REJECTED
      ========================= */

      if (
        message.type ===
        "climb-rejected"
      ) {

        console.log(
          "Climb request rejected"
        );


        sendToRoom(
          room,
          socket,
          {
            type: "climb-rejected"
          }
        );


        return;

      }


      /* =========================
         CHAT
      ========================= */

      if (message.type === "chat") {

        const text =
          String(
            message.text || ""
          ).trim();


        if (!text) {
          return;
        }


        sendToRoom(
          room,
          socket,
          {
            type: "chat",
            text: text
          }
        );


        return;

      }


      /* =========================
         WEBRTC SIGNALING
      ========================= */

      if (
        message.type === "offer" ||
        message.type === "answer" ||
        message.type === "candidate"
      ) {

        sendToRoom(
          room,
          socket,
          message
        );


        return;

      }


      /* =========================
         OTHER MESSAGES
      ========================= */

      sendToRoom(
        room,
        socket,
        message
      );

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


    const room =
      rooms.get(roomId);


    if (!room) {
      return;
    }


    room.delete(socket);


    sendToRoom(
      room,
      socket,
      {
        type: "user-left"
      }
    );


    if (room.size === 0) {

      rooms.delete(roomId);


      console.log(
        `Room deleted: ${roomId}`
      );

    }

  });


  /* =========================
     ERROR
  ========================= */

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

httpServer.listen(
  PORT,
  "0.0.0.0",
  () => {

    console.log(
      `JoyLive WebRTC server running on port ${PORT}`
    );

    console.log(
      `Port: ${PORT}`
    );

  }
);
