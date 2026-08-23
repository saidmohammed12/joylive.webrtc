const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

/* =================================================
   STATIC FILES
================================================= */

app.use(express.static(__dirname));

/* =================================================
   SOCKET.IO
================================================= */

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const PORT = process.env.PORT || 3000;

/*
====================================================
JOYLIVE LIVE SERVER
====================================================

يدعم:
- إنشاء البث
- دخول المشاهدين
- طلب الصعود
- قبول / رفض الطلب
- WebRTC Offer / Answer
- ICE
- الدردشة
- الهدايا
- التحكم في المايك
- التحكم في الكاميرا
- إزالة المشارك
- إنهاء البث
====================================================
*/

const rooms = new Map();

/*
room = {
    host: socketId,
    hostName: "JoyLive",
    viewers: Set(),
    speakers: Set(),
    requests: Set()
}
*/


/* =================================================
   HOME
================================================= */

app.get("/", (req, res) => {

    res.sendFile(
        __dirname + "/live.html"
    );

});


/* =================================================
   HEALTH CHECK
================================================= */

app.get("/health", (req, res) => {

    res.json({
        status: "ok",
        service: "JoyLive WebRTC",
        message: "السيرفر يعمل بنجاح."
    });

});


/* =================================================
   CONNECTION
================================================= */

io.on("connection", (socket) => {

    console.log(
        "CONNECTED:",
        socket.id
    );


    /* =================================================
       CREATE ROOM
    ================================================= */

    socket.on("create-room", (data) => {

        const roomId =
            typeof data === "string"
                ? data
                : data?.roomId;

        const hostName =
            typeof data === "object"
                ? (data.hostName || "JoyLive")
                : "JoyLive";


        if (!roomId) {

            socket.emit(
                "room-error",
                "رقم البث غير موجود."
            );

            return;
        }


        if (rooms.has(roomId)) {

            socket.emit(
                "room-error",
                "هذا البث موجود بالفعل."
            );

            return;
        }


        rooms.set(roomId, {

            host: socket.id,

            hostName: hostName,

            viewers: new Set(),

            speakers: new Set(),

            requests: new Set()

        });


        socket.join(roomId);

        socket.data.role = "host";

        socket.data.roomId = roomId;

        socket.data.userName = hostName;


        socket.emit(
            "room-created",
            {
                roomId: roomId
            }
        );


        console.log(
            "ROOM CREATED:",
            roomId,
            "HOST:",
            socket.id
        );

    });


    /* =================================================
       JOIN ROOM
    ================================================= */

    socket.on("join-room", (data) => {

        const roomId =
            typeof data === "string"
                ? data
                : data?.roomId;

        const userName =
            typeof data === "object"
                ? (data.userName || "عضو JoyLive")
                : "عضو JoyLive";


        if (!roomId) {

            socket.emit(
                "room-error",
                "رقم البث غير موجود."
            );

            return;
        }


        const room =
            rooms.get(roomId);


        if (!room) {

            socket.emit(
                "room-error",
                "البث غير موجود أو انتهى."
            );

            return;
        }


        socket.join(roomId);

        socket.data.role = "viewer";

        socket.data.roomId = roomId;

        socket.data.userName = userName;


        room.viewers.add(
            socket.id
        );


        /* إبلاغ المضيفة */

        io.to(room.host).emit(
            "viewer-joined",
            {
                viewerId: socket.id,
                userName: userName
            }
        );


        /* إرسال معلومات البث للعضو */

        socket.emit(
            "joined-room",
            {
                roomId: roomId,
                hostId: room.host,
                hostName: room.hostName
            }
        );


        sendViewerCount(roomId);


        console.log(
            "VIEWER JOINED:",
            socket.id,
            "ROOM:",
            roomId
        );

    });


    /* =================================================
       VIEWER COUNT
    ================================================= */

    function sendViewerCount(roomId) {

        const room =
            rooms.get(roomId);

        if (!room) {
            return;
        }


        const count =
            room.viewers.size + 1;


        io.to(roomId).emit(
            "viewer-count",
            {
                count: count
            }
        );

    }


    /* =================================================
       CLIMB REQUEST
    ================================================= */

    socket.on("climb-request", (data) => {

        const roomId =
            socket.data.roomId;

        const room =
            rooms.get(roomId);


        if (!room) {
            return;
        }


        if (
            socket.data.role !== "viewer"
        ) {

            socket.emit(
                "room-error",
                "فقط المشاهد يستطيع طلب الصعود."
            );

            return;
        }


        if (
            room.requests.has(
                socket.id
            )
        ) {

            socket.emit(
                "room-error",
                "لديك طلب قيد الانتظار."
            );

            return;
        }


        room.requests.add(
            socket.id
        );


        const userName =
            data?.userName ||
            socket.data.userName ||
            "عضو JoyLive";


        io.to(room.host).emit(
            "climb-request",
            {
                viewerId: socket.id,
                userName: userName
            }
        );


        socket.emit(
            "climb-request-sent"
        );


        console.log(
            "CLIMB REQUEST:",
            socket.id,
            "ROOM:",
            roomId
        );

    });


    /* =================================================
       ACCEPT CLIMB
    ================================================= */

    socket.on("climb-accept", (data) => {

        const roomId =
            socket.data.roomId;

        const room =
            rooms.get(roomId);


        if (!room) {
            return;
        }


        if (
            socket.id !== room.host
        ) {
            return;
        }


        const viewerId =
            data?.viewerId;


        if (!viewerId) {
            return;
        }


        if (
            !room.requests.has(
                viewerId
            )
        ) {
            return;
        }


        room.requests.delete(
            viewerId
        );


        room.speakers.add(
            viewerId
        );


        io.to(viewerId).emit(
            "climb-accepted",
            {
                hostId: room.host
            }
        );


        io.to(roomId).emit(
            "speaker-joined",
            {
                userId: viewerId,
                userName:
                    room.viewers.has(viewerId)
                        ? "عضو"
                        : "عضو"
            }
        );


        console.log(
            "CLIMB ACCEPTED:",
            viewerId
        );

    });


    /* =================================================
       REJECT CLIMB
    ================================================= */

    socket.on("climb-reject", (data) => {

        const roomId =
            socket.data.roomId;

        const room =
            rooms.get(roomId);


        if (!room) {
            return;
        }


        if (
            socket.id !== room.host
        ) {
            return;
        }


        const viewerId =
            data?.viewerId;


        if (!viewerId) {
            return;
        }


        room.requests.delete(
            viewerId
        );


        io.to(viewerId).emit(
            "climb-rejected"
        );


        console.log(
            "CLIMB REJECTED:",
            viewerId
        );

    });


    /* =================================================
       REMOVE SPEAKER
    ================================================= */

    socket.on("remove-speaker", (data) => {

        const roomId =
            socket.data.roomId;

        const room =
            rooms.get(roomId);


        if (!room) {
            return;
        }


        if (
            socket.id !== room.host
        ) {
            return;
        }


        const userId =
            data?.userId;


        if (!userId) {
            return;
        }


        room.speakers.delete(
            userId
        );


        io.to(userId).emit(
            "removed-from-mic"
        );


        io.to(roomId).emit(
            "speaker-left",
            {
                userId: userId
            }
        );


        console.log(
            "SPEAKER REMOVED:",
            userId
        );

    });


    /* =================================================
       MUTE SPEAKER
    ================================================= */

    socket.on("mute-speaker", (data) => {

        const roomId =
            socket.data.roomId;

        const room =
            rooms.get(roomId);


        if (!room) {
            return;
        }


        if (
            socket.id !== room.host
        ) {
            return;
        }


        const userId =
            data?.userId;


        if (!userId) {
            return;
        }


        io.to(userId).emit(
            "force-mute"
        );

    });


    /* =================================================
       WEBRTC OFFER
    ================================================= */

    socket.on("offer", (data) => {

        if (
            !data ||
            !data.target ||
            !data.offer
        ) {
            return;
        }


        io.to(data.target).emit(
            "offer",
            {
                offer: data.offer,
                from: socket.id
            }
        );

    });


    /* =================================================
       WEBRTC ANSWER
    ================================================= */

    socket.on("answer", (data) => {

        if (
            !data ||
            !data.target ||
            !data.answer
        ) {
            return;
        }


        io.to(data.target).emit(
            "answer",
            {
                answer: data.answer,
                from: socket.id
            }
        );

    });


    /* =================================================
       ICE CANDIDATE
    ================================================= */

    socket.on("ice-candidate", (data) => {

        if (
            !data ||
            !data.target ||
            !data.candidate
        ) {
            return;
        }


        io.to(data.target).emit(
            "ice-candidate",
            {
                candidate: data.candidate,
                from: socket.id
            }
        );

    });


    /* =================================================
       CHAT
    ================================================= */

    socket.on("chat", (data) => {

        const roomId =
            socket.data.roomId;


        if (!roomId) {
            return;
        }


        const text =
            String(
                data?.text || ""
            ).trim();


        if (!text) {
            return;
        }


        io.to(roomId).emit(
            "chat",
            {
                userId: socket.id,

                userName:
                    socket.data.userName ||
                    "عضو",

                text: text
            }
        );

    });


    /* =================================================
       GIFTS
    ================================================= */

    socket.on("gift", (data) => {

        const roomId =
            socket.data.roomId;


        if (!roomId) {
            return;
        }


        const gift =
            data?.gift || "🎁";


        let quantity =
            parseInt(
                data?.quantity
            ) || 1;


        quantity =
            Math.max(
                1,
                Math.min(
                    600,
                    quantity
                )
            );


        io.to(roomId).emit(
            "gift",
            {
                userId: socket.id,

                userName:
                    socket.data.userName ||
                    "عضو",

                gift: gift,

                quantity: quantity
            }
        );

    });


    /* =================================================
       END ROOM
    ================================================= */

    socket.on("end-room", (data) => {

        const roomId =
            typeof data === "string"
                ? data
                : data?.roomId;


        const room =
            rooms.get(roomId);


        if (!room) {
            return;
        }


        if (
            socket.id !== room.host
        ) {
            return;
        }


        io.to(roomId).emit(
            "room-ended"
        );


        rooms.delete(
            roomId
        );


        console.log(
            "ROOM ENDED:",
            roomId
        );

    });


    /* =================================================
       DISCONNECT
    ================================================= */

    socket.on("disconnect", () => {

        console.log(
            "DISCONNECTED:",
            socket.id
        );


        const roomId =
            socket.data.roomId;


        if (!roomId) {
            return;
        }


        const room =
            rooms.get(roomId);


        if (!room) {
            return;
        }


        /* المضيفة خرجت */

        if (
            room.host === socket.id
        ) {

            io.to(roomId).emit(
                "room-ended"
            );


            rooms.delete(
                roomId
            );


            console.log(
                "HOST LEFT:",
                roomId
            );


            return;
        }


        /* حذف المشاهد */

        room.viewers.delete(
            socket.id
        );


        /* حذف الطلب */

        room.requests.delete(
            socket.id
        );


        /* حذف المتحدث */

        if (
            room.speakers.has(
                socket.id
            )
        ) {

            room.speakers.delete(
                socket.id
            );


            io.to(roomId).emit(
                "speaker-left",
                {
                    userId:
                        socket.id
                }
            );

        }


        /* إبلاغ المضيفة */

        io.to(room.host).emit(
            "viewer-left",
            {
                viewerId:
                    socket.id
            }
        );


        sendViewerCount(
            roomId
        );

    });

});


/* =================================================
   SERVER
================================================= */

server.listen(
    PORT,
    "0.0.0.0",
    () => {

        console.log(
            `JoyLive server running on port ${PORT}`
        );

    }
);
