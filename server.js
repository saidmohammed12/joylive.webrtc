
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mysql = require("mysql2");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;

/* =================================================
   DATABASE
================================================= */

const db = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

db.getConnection((error, connection) => {
    if (error) {
        console.error("DATABASE CONNECTION ERROR:", error.message);
        return;
    }

    console.log("DATABASE CONNECTED");
    connection.release();
});

/* =================================================
   EXPRESS
================================================= */

app.use(express.json());
app.use(express.static(__dirname));

app.get("/", (req, res) => {
    res.sendFile(__dirname + "/live.html");
});

app.get("/health", (req, res) => {
    res.json({
        status: "ok",
        service: "JoyLive WebRTC",
        message: "السيرفر يعمل بنجاح."
    });
});

/* =================================================
   SOCKET.IO
================================================= */

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    },
    transports: ["websocket", "polling"],
    pingInterval: 25000,
    pingTimeout: 20000
});

/* =================================================
   ROOMS
================================================= */

const rooms = new Map();

function cleanText(value, maxLength = 100) {
    return String(value || "")
        .trim()
        .slice(0, maxLength);
}

function getRoom(roomId) {
    return rooms.get(String(roomId || ""));
}

function isRoomMember(socket, room) {
    return !!(
        room &&
        socket.data.roomId &&
        socket.data.roomId === room.id
    );
}

function sendViewerCount(roomId) {
    const room = getRoom(roomId);

    if (!room) return;

    const count = room.viewers.size + 1;

    io.to(room.id).emit("viewer-count", {
        count: count
    });
}

function sendRoomError(socket, message) {
    socket.emit("room-error", message);
}

function removeSocketFromRoom(socket) {
    const roomId = socket.data.roomId;

    if (!roomId) return;

    const room = getRoom(roomId);

    if (!room) {
        socket.data.roomId = null;
        return;
    }

    if (room.host === socket.id) {
        io.to(room.id).emit("room-ended");
        rooms.delete(room.id);

        console.log("HOST LEFT:", room.id);

        socket.data.roomId = null;
        return;
    }

    room.viewers.delete(socket.id);
    room.requests.delete(socket.id);

    if (room.speakers.delete(socket.id)) {
        io.to(room.id).emit("speaker-left", {
            userId: socket.id
        });
    }

    if (room.host) {
        io.to(room.host).emit("viewer-left", {
            viewerId: socket.id
        });
    }

    socket.leave(room.id);

    sendViewerCount(room.id);

    socket.data.roomId = null;
    socket.data.role = null;
}

/* =================================================
   CONNECTION
================================================= */

io.on("connection", (socket) => {

    console.log("CONNECTED:", socket.id);

    socket.data.roomId = null;
    socket.data.role = null;
    socket.data.userId = 0;
    socket.data.userName = "عضو JoyLive";

    /* =================================================
       CREATE ROOM
    ================================================= */

    socket.on("create-room", (data) => {

        const roomId = cleanText(
            typeof data === "string" ? data : data?.roomId,
            80
        );

        const hostName = cleanText(
            data?.hostName || "JoyLive",
            60
        );

        const userId = Math.max(
            0,
            parseInt(data?.userId || 0, 10) || 0
        );

        if (!roomId) {
            return sendRoomError(socket, "رقم البث غير موجود.");
        }

        if (rooms.has(roomId)) {
            return sendRoomError(socket, "هذا البث موجود بالفعل.");
        }

        removeSocketFromRoom(socket);

        const room = {
            id: roomId,
            host: socket.id,
            hostName: hostName,
            viewers: new Set(),
            speakers: new Set(),
            requests: new Set()
        };

        rooms.set(roomId, room);

        socket.join(roomId);

        socket.data.role = "host";
        socket.data.roomId = roomId;
        socket.data.userName = hostName;
        socket.data.userId = userId;

        socket.emit("room-created", {
            roomId: roomId
        });

        sendViewerCount(roomId);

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

        const roomId = cleanText(
            typeof data === "string" ? data : data?.roomId,
            80
        );

        const userName = cleanText(
            data?.userName || "عضو JoyLive",
            60
        );

        const userId = Math.max(
            0,
            parseInt(data?.userId || 0, 10) || 0
        );

        if (!roomId) {
            return sendRoomError(socket, "رقم البث غير موجود.");
        }

        const room = getRoom(roomId);

        if (!room) {
            return sendRoomError(socket, "البث غير موجود أو انتهى.");
        }

        if (room.host === socket.id) {
            return sendRoomError(socket, "أنت مضيف هذا البث.");
        }

        removeSocketFromRoom(socket);

        socket.join(roomId);

        socket.data.role = "viewer";
        socket.data.roomId = roomId;
        socket.data.userName = userName;
        socket.data.userId = userId;

        room.viewers.add(socket.id);

        io.to(room.host).emit("viewer-joined", {
            viewerId: socket.id,
            userName: userName
        });

        socket.emit("joined-room", {
            roomId: roomId,
            hostId: room.host,
            hostName: room.hostName
        });

        sendViewerCount(roomId);

        console.log(
            "VIEWER JOINED:",
            socket.id,
            "ROOM:",
            roomId
        );
    });

    /* =================================================
       CLIMB REQUEST
    ================================================= */

    socket.on("climb-request", (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || !isRoomMember(socket, room)) return;

        if (socket.data.role !== "viewer") {
            return sendRoomError(
                socket,
                "فقط المشاهد يستطيع طلب الصعود."
            );
        }

        if (room.speakers.has(socket.id)) {
            return sendRoomError(
                socket,
                "أنت موجود بالفعل مع المضيف."
            );
        }

        if (room.requests.has(socket.id)) {
            return sendRoomError(
                socket,
                "لديك طلب قيد الانتظار."
            );
        }

        room.requests.add(socket.id);

        const userName = cleanText(
            data?.userName || socket.data.userName,
            60
        );

        io.to(room.host).emit("climb-request", {
            viewerId: socket.id,
            userName: userName
        });

        socket.emit("climb-request-sent");
    });

    /* =================================================
       ACCEPT CLIMB
    ================================================= */

    socket.on("climb-accept", (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || socket.id !== room.host) return;

        const viewerId = data?.viewerId;

        if (
            typeof viewerId !== "string" ||
            !room.requests.has(viewerId) ||
            !room.viewers.has(viewerId)
        ) {
            return;
        }

        room.requests.delete(viewerId);
        room.speakers.add(viewerId);

        const speakerSocket = io.sockets.sockets.get(viewerId);

        const speakerName = speakerSocket
            ? speakerSocket.data.userName
            : "عضو JoyLive";

        io.to(viewerId).emit("climb-accepted", {
            hostId: room.host,
            roomId: room.id
        });

        io.to(room.id).emit("speaker-joined", {
            userId: viewerId,
            userName: speakerName
        });

        console.log("SPEAKER ACCEPTED:", viewerId);
    });

    /* =================================================
       REJECT CLIMB
    ================================================= */

    socket.on("climb-reject", (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || socket.id !== room.host) return;

        const viewerId = data?.viewerId;

        if (!room.requests.has(viewerId)) return;

        room.requests.delete(viewerId);

        io.to(viewerId).emit("climb-rejected");
    });

    /* =================================================
       REMOVE SPEAKER
    ================================================= */

    socket.on("remove-speaker", (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || socket.id !== room.host) return;

        const userId = data?.userId;

        if (!room.speakers.has(userId)) return;

        room.speakers.delete(userId);

        io.to(userId).emit("removed-from-mic");

        io.to(room.id).emit("speaker-left", {
            userId: userId
        });
    });

    /* =================================================
       MUTE SPEAKER
    ================================================= */

    socket.on("mute-speaker", (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || socket.id !== room.host) return;

        const userId = data?.userId;

        if (!room.speakers.has(userId)) return;

        io.to(userId).emit("force-mute");
    });

    /* =================================================
       WEBRTC SIGNALING
    ================================================= */

    function relaySignal(eventName, data, fieldName) {

        const room = getRoom(socket.data.roomId);

        if (!room || !isRoomMember(socket, room)) return;

        if (!data || !data.target || !data[fieldName]) return;

        const target = String(data.target);

        const targetSocket = io.sockets.sockets.get(target);

        if (!targetSocket) return;

        if (targetSocket.data.roomId !== room.id) return;

        if (target === socket.id) return;

        io.to(target).emit(eventName, {
            [fieldName]: data[fieldName],
            from: socket.id
        });
    }

    socket.on("offer", (data) => {
        relaySignal("offer", data, "offer");
    });

    socket.on("answer", (data) => {
        relaySignal("answer", data, "answer");
    });

    socket.on("ice-candidate", (data) => {
        relaySignal("ice-candidate", data, "candidate");
    });

    /* =================================================
       CHAT
    ================================================= */

    socket.on("chat", (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || !isRoomMember(socket, room)) return;

        const message = cleanText(data?.text, 500);

        if (!message) return;

        io.to(room.id).emit("chat", {
            userId: socket.data.userId,
            socketId: socket.id,
            userName: socket.data.userName,
            text: message
        });
    });

    /* =================================================
       GIFTS
    ================================================= */

    socket.on("gift", async (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || !isRoomMember(socket, room)) return;

        const giftKey = cleanText(
            data?.giftKey || data?.gift,
            80
        );

        if (!giftKey) return;

        const quantity = Math.max(
            1,
            Math.min(600, parseInt(data?.quantity, 10) || 1)
        );

        // لا نثق في userId القادم من المتصفح.
        // نستخدم فقط هوية الجلسة المسجلة على الاتصال.
        const userId = socket.data.userId;

        try {

            let giftName = giftKey;
            let giftPrice = 0;

            if (userId > 0) {

                const [giftRows] = await db.promise().query(
                    `SELECT gift_key, gift_name, price, enabled
                     FROM joy_gift_settings
                     WHERE gift_key = ? AND enabled = 1
                     LIMIT 1`,
                    [giftKey]
                );

                if (!giftRows.length) {
                    socket.emit("gift-error", {
                        message: "هذه الهدية غير متاحة حالياً."
                    });
                    return;
                }

                giftName = giftRows[0].gift_name;
                giftPrice = Number(giftRows[0].price);

                if (
                    !Number.isFinite(giftPrice) ||
                    giftPrice <= 0
                ) {
                    socket.emit("gift-error", {
                        message: "سعر الهدية غير صالح."
                    });
                    return;
                }
            }

            io.to(room.id).emit("gift", {
                userId: userId,
                socketId: socket.id,
                userName: socket.data.userName,
                gift: giftKey,
                giftName: giftName,
                quantity: quantity
            });

            if (userId <= 0) return;

            /* =========================================
               LUCKY SETTINGS
            ========================================= */

            const [settings] = await db.promise().query(
                `SELECT enabled, min_percent, max_percent
                 FROM joy_lucky_settings
                 WHERE id = 1
                 LIMIT 1`
            );

            if (
                !settings.length ||
                Number(settings[0].enabled) !== 1
            ) {
                return;
            }

            let minPercent = Number(settings[0].min_percent);
            let maxPercent = Number(settings[0].max_percent);

            if (
                !Number.isFinite(minPercent) ||
                !Number.isFinite(maxPercent)
            ) {
                return;
            }

            minPercent = Math.max(0, Math.min(100, minPercent));
            maxPercent = Math.max(0, Math.min(100, maxPercent));

            if (maxPercent < minPercent) {
                [minPercent, maxPercent] = [maxPercent, minPercent];
            }

            const totalPrice = giftPrice * quantity;

            const rewardPercent = minPercent +
                Math.random() * (maxPercent - minPercent);

            const finalPercent = Math.round(
                rewardPercent * 100
            ) / 100;

            const rewardCoins = Math.floor(
                totalPrice * finalPercent / 100
            );

            if (rewardCoins <= 0) return;

            /* =========================================
               WALLET
            ========================================= */

            await db.promise().query(
                `INSERT INTO joy_coin_wallets
                 (user_id, balance, total_earned, total_spent)
                 VALUES (?, ?, ?, 0)
                 ON DUPLICATE KEY UPDATE
                    balance = balance + VALUES(balance),
                    total_earned = total_earned + VALUES(total_earned)`,
                [userId, rewardCoins, rewardCoins]
            );

            /* =========================================
               RECORD LUCKY REWARD
            ========================================= */

            await db.promise().query(
                `INSERT INTO joy_lucky_rewards
                 (user_id, gift_key, gift_price, reward_percent,
                  reward_coins, room_id)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    userId,
                    giftKey,
                    totalPrice,
                    finalPercent,
                    rewardCoins,
                    room.id
                ]
            );

            socket.emit("lucky-reward", {
                success: true,
                gift: giftKey,
                giftPrice: totalPrice,
                percent: finalPercent,
                rewardCoins: rewardCoins,
                message: `🍀 مبروك! حصلت على ${rewardCoins} عملة`
            });

            io.to(room.id).emit("lucky-result", {
                userId: userId,
                userName: socket.data.userName,
                rewardCoins: rewardCoins,
                percent: finalPercent
            });

            console.log(
                "LUCKY:",
                userId,
                giftKey,
                rewardCoins
            );

        } catch (error) {

            console.error("GIFT / LUCKY ERROR:", error.message);

            socket.emit("gift-error", {
                message: "تعذر إتمام معالجة الهدية."
            });
        }
    });

    /* =================================================
       END ROOM
    ================================================= */

    socket.on("end-room", (data) => {

        const room = getRoom(socket.data.roomId);

        if (!room || socket.id !== room.host) return;

        io.to(room.id).emit("room-ended");

        rooms.delete(room.id);

        socket.leave(room.id);
        socket.data.roomId = null;
        socket.data.role = null;

        console.log("ROOM ENDED:", room.id);
    });

    /* =================================================
       LEAVE ROOM
    ================================================= */

    socket.on("leave-room", () => {
        removeSocketFromRoom(socket);
    });

    /* =================================================
       DISCONNECT
    ================================================= */

    socket.on("disconnect", () => {

        console.log("DISCONNECTED:", socket.id);

        removeSocketFromRoom(socket);
    });

});

/* =================================================
   SERVER START
================================================= */

server.listen(PORT, "0.0.0.0", () => {
    console.log(`JoyLive server running on port ${PORT}`);
});
