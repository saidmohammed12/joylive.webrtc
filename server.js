
"use strict";

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mysql = require("mysql2/promise");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;

/* =====================================
   DATABASE CONFIGURATION
===================================== */

const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    timezone: "Z"
});

/*
  Set HOST_SHARE_PERCENT in Render environment.
  Do not choose a percentage until you decide
  the host's share.
*/
const HOST_SHARE_PERCENT =
    Number(process.env.HOST_SHARE_PERCENT);

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    },
    transports: ["websocket", "polling"]
});

app.use(express.json());
app.use(express.static(__dirname));

app.get("/", (req, res) => {
    res.sendFile(__dirname + "/live.html");
});

app.get("/health", (req, res) => {
    res.json({
        success: true,
        service: "JoyLive",
        status: "online"
    });
});

/* =====================================
   DATABASE INITIALIZATION
===================================== */

async function initializeDatabase() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS joy_gift_transactions (
            id BIGINT NOT NULL AUTO_INCREMENT,
            sender_id INT NOT NULL,
            receiver_id INT NOT NULL,
            room_id VARCHAR(100) NOT NULL,
            gift_key VARCHAR(100) NOT NULL,
            gift_name VARCHAR(150) NOT NULL,
            quantity INT NOT NULL,
            unit_price BIGINT NOT NULL,
            total_price BIGINT NOT NULL,
            host_earned BIGINT NOT NULL DEFAULT 0,
            platform_earned BIGINT NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            INDEX idx_sender (sender_id),
            INDEX idx_receiver (receiver_id),
            INDEX idx_room (room_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    console.log("JoyLive database initialized");
}

/* =====================================
   ROOMS
===================================== */

const rooms = new Map();

const socketRooms = new Map();

function getRoomId(data) {
    return String(
        data?.roomId ||
        data?.room ||
        ""
    ).trim().slice(0, 100);
}

function removeFromRoom(socket) {
    const roomId = socketRooms.get(socket.id);

    if (!roomId) return;

    const room = rooms.get(roomId);

    if (room) {
        room.viewers.delete(socket.id);
        room.speakers.delete(socket.id);

        if (room.host === socket.id) {
            io.to(roomId).emit("room-ended");

            for (const id of room.viewers) {
                socketRooms.delete(id);
            }

            rooms.delete(roomId);
        } else {
            io.to(roomId).emit("viewer-count", {
                count: room.viewers.size + 1
            });
        }
    }

    socket.leave(roomId);
    socketRooms.delete(socket.id);
}

function broadcastViewerCount(roomId) {
    const room = rooms.get(roomId);

    if (!room) return;

    io.to(roomId).emit("viewer-count", {
        count: room.viewers.size + 1
    });
}

/* =====================================
   SOCKET CONNECTION
===================================== */

io.on("connection", (socket) => {

    console.log("Connected:", socket.id);

    /* CREATE ROOM */

    socket.on("create-room", (data = {}) => {
        const roomId = getRoomId(data);

        const userId = Number(data.userId);
        const hostName = String(
            data.hostName || "JoyLive Host"
        ).slice(0, 80);

        if (!roomId || !Number.isInteger(userId) || userId < 1) {
            socket.emit("server-error", {
                message: "Invalid room or user"
            });
            return;
        }

        removeFromRoom(socket);

        const oldRoom = rooms.get(roomId);

        if (oldRoom) {
            socket.emit("server-error", {
                message: "This room already exists"
            });
            return;
        }

        rooms.set(roomId, {
            host: socket.id,
            hostUserId: userId,
            hostName: hostName,
            viewers: new Set(),
            speakers: new Set(),
            requests: new Map()
        });

        socket.join(roomId);
        socketRooms.set(socket.id, roomId);

        socket.emit("room-created", {
            roomId,
            hostName
        });

        broadcastViewerCount(roomId);

        console.log("Room created:", roomId);
    });

    /* JOIN ROOM */

    socket.on("join-room", (data = {}) => {
        const roomId = getRoomId(data);
        const room = rooms.get(roomId);

        if (!room) {
            socket.emit("server-error", {
                message: "Room not found"
            });
            return;
        }

        removeFromRoom(socket);

        room.viewers.add(socket.id);

        socket.join(roomId);
        socketRooms.set(socket.id, roomId);

        socket.emit("host-info", {
            hostName: room.hostName,
            hostSocketId: room.host
        });

        io.to(room.host).emit("viewer-joined", {
            viewerId: socket.id
        });

        broadcastViewerCount(roomId);

        console.log("Viewer joined:", roomId);
    });

    /* LEAVE ROOM */

    socket.on("leave-room", () => {
        removeFromRoom(socket);
    });

    /* =================================
       CHAT
    ================================= */

    socket.on("chat", (data = {}) => {
        const roomId = socketRooms.get(socket.id);

        if (!roomId) return;

        const room = rooms.get(roomId);

        if (!room) return;

        const message = String(
            data.message || ""
        ).trim().slice(0, 500);

        if (!message) return;

        const userName =
            socket.id === room.host
                ? room.hostName
                : String(data.userName || "عضو").slice(0, 80);

        socket.to(roomId).emit("chat", {
            userName,
            message
        });
    });

    /* =================================
       GIFT SYSTEM
    ================================= */

    socket.on("gift", async (data = {}) => {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || !roomId) {
            socket.emit("gift-error", {
                message: "أنت لست داخل غرفة بث"
            });
            return;
        }

        const giftKey = String(
            data.giftKey || ""
        ).trim().slice(0, 100);

        const quantity = Number(data.quantity);

        if (
            !giftKey ||
            !Number.isInteger(quantity) ||
            quantity < 1 ||
            quantity > 600
        ) {
            socket.emit("gift-error", {
                message: "بيانات الهدية غير صحيحة"
            });
            return;
        }

        /*
          IMPORTANT SECURITY NOTICE:

          The current HTML sends userId from the browser.
          That is NOT a verified identity.

          Do not activate real-money/coin transfers in
          production until socket identity is connected
          to your real login/session authentication.
        */

        const senderId = Number(
            socket.handshake.auth?.userId
        );

        if (!Number.isInteger(senderId) || senderId < 1) {
            socket.emit("gift-error", {
                message: "يجب تسجيل الدخول الموثق قبل إرسال الهدايا"
            });
            return;
        }

        const receiverId = Number(room.hostUserId);

        if (
            !Number.isInteger(receiverId) ||
            receiverId < 1 ||
            senderId === receiverId
        ) {
            socket.emit("gift-error", {
                message: "لا يمكن إرسال الهدية إلى هذا الحساب"
            });
            return;
        }

        if (
            !Number.isFinite(HOST_SHARE_PERCENT) ||
            HOST_SHARE_PERCENT < 0 ||
            HOST_SHARE_PERCENT > 100
        ) {
            socket.emit("gift-error", {
                message: "نسبة أرباح المضيف غير مضبوطة في إعدادات السيرفر"
            });
            return;
        }

        let connection;

        try {
            connection = await pool.getConnection();
            await connection.beginTransaction();

            /*
              Read gift price from database.
              Never trust price sent by the browser.
            */

            const [giftRows] = await connection.execute(
                `SELECT gift_key, gift_name, price
                 FROM joy_gift_settings
                 WHERE gift_key = ? AND enabled = 1
                 LIMIT 1
                 FOR UPDATE`,
                [giftKey]
            );

            if (!giftRows.length) {
                throw new Error("هذه الهدية غير متاحة");
            }

            const gift = giftRows[0];

            const unitPrice = Number(gift.price);

            if (
                !Number.isSafeInteger(unitPrice) ||
                unitPrice <= 0
            ) {
                throw new Error("سعر الهدية غير صحيح");
            }

            const totalPrice = unitPrice * quantity;

            if (!Number.isSafeInteger(totalPrice)) {
                throw new Error("قيمة الهدية كبيرة جداً");
            }

            /*
              Create wallets if they do not exist.
            */

            await connection.execute(
                `INSERT IGNORE INTO joy_coin_wallets
                 (user_id, balance, total_earned, total_spent)
                 VALUES (?, 0, 0, 0)`,
                [senderId]
            );

            await connection.execute(
                `INSERT IGNORE INTO joy_coin_wallets
                 (user_id, balance, total_earned, total_spent)
                 VALUES (?, 0, 0, 0)`,
                [receiverId]
            );

            /*
              Lock both wallets in ascending user ID order
              to reduce deadlock risk.
            */

            const ids = [senderId, receiverId].sort(
                (a, b) => a - b
            );

            const lockedWallets = {};

            for (const id of ids) {
                const [rows] = await connection.execute(
                    `SELECT user_id, balance
                     FROM joy_coin_wallets
                     WHERE user_id = ?
                     FOR UPDATE`,
                    [id]
                );

                if (!rows.length) {
                    throw new Error("تعذر العثور على المحفظة");
                }

                lockedWallets[id] = rows[0];
            }

            const senderBalance = Number(
                lockedWallets[senderId].balance
            );

            if (
                !Number.isSafeInteger(senderBalance) ||
                senderBalance < totalPrice
            ) {
                throw new Error("رصيدك من العملات غير كافٍ");
            }

            /*
              Calculate host share.
            */

            const hostEarned = Math.floor(
                totalPrice * HOST_SHARE_PERCENT / 100
            );

            const platformEarned =
                totalPrice - hostEarned;

            /*
              Deduct sender coins.
            */

            const [deductResult] = await connection.execute(
                `UPDATE joy_coin_wallets
                 SET balance = balance - ?,
                     total_spent = total_spent + ?,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE user_id = ?
                   AND balance >= ?`,
                [
                    totalPrice,
                    totalPrice,
                    senderId,
                    totalPrice
                ]
            );

            if (deductResult.affectedRows !== 1) {
                throw new Error("فشل خصم العملات");
            }

            /*
              Add host earnings.
            */

            if (hostEarned > 0) {
                await connection.execute(
                    `UPDATE joy_coin_wallets
                     SET balance = balance + ?,
                         total_earned = total_earned + ?,
                         updated_at = CURRENT_TIMESTAMP
                     WHERE user_id = ?`,
                    [
                        hostEarned,
                        hostEarned,
                        receiverId
                    ]
                );
            }

            /*
              Save transaction record.
            */

            await connection.execute(
                `INSERT INTO joy_gift_transactions
                (
                    sender_id,
                    receiver_id,
                    room_id,
                    gift_key,
                    gift_name,
                    quantity,
                    unit_price,
                    total_price,
                    host_earned,
                    platform_earned
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    senderId,
                    receiverId,
                    roomId,
                    giftKey,
                    gift.gift_name,
                    quantity,
                    unitPrice,
                    totalPrice,
                    hostEarned,
                    platformEarned
                ]
            );

            await connection.commit();

            /*
              Read remaining balance.
            */

            const [balanceRows] = await pool.execute(
                `SELECT balance
                 FROM joy_coin_wallets
                 WHERE user_id = ?
                 LIMIT 1`,
                [senderId]
            );

            const remainingBalance = Number(
                balanceRows[0].balance
            );

            /*
              Send result to sender only after commit.
            */

            socket.emit("gift-success", {
                success: true,
                message: "تم إرسال الهدية وخصم العملات",
                giftName: gift.gift_name,
                quantity,
                totalPrice,
                balance: remainingBalance
            });

            /*
              Broadcast gift after successful transaction.
            */

            io.to(roomId).emit("gift", {
                userName: "عضو",
                giftName: gift.gift_name,
                emoji: data.emoji || "🎁",
                quantity
            });

            console.log(
                "Gift transaction:",
                senderId,
                "->",
                receiverId,
                totalPrice
            );

        } catch (error) {

            if (connection) {
                try {
                    await connection.rollback();
                } catch (rollbackError) {
                    console.error(rollbackError);
                }
            }

            console.error("Gift error:", error);

            socket.emit("gift-error", {
                message: error.message ||
                    "حدث خطأ أثناء إرسال الهدية"
            });

        } finally {
            if (connection) {
                connection.release();
            }
        }
    });

    /* =================================
       CLIMB REQUEST
    ================================= */

    socket.on("climb-request", (data = {}) => {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || room.host === socket.id) return;

        room.requests.set(socket.id, {
            userId: data.userId,
            userName: String(
                data.userName || "عضو"
            ).slice(0, 80)
        });

        io.to(room.host).emit("climb-request", {
            viewerId: socket.id,
            userName: String(
                data.userName || "عضو"
            ).slice(0, 80)
        });
    });

    socket.on("climb-accept", (data = {}) => {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || room.host !== socket.id) return;

        const viewerId = String(data.viewerId || "");

        if (
            !room.viewers.has(viewerId) ||
            !room.requests.has(viewerId)
        ) return;

        room.requests.delete(viewerId);
        room.speakers.add(viewerId);

        io.to(viewerId).emit("climb-accept");

        io.to(viewerId).emit("host-info", {
            hostName: room.hostName
        });

        io.to(room.host).emit("climb-accepted", {
            viewerId
        });
    });

    socket.on("climb-reject", (data = {}) => {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || room.host !== socket.id) return;

        const viewerId = String(data.viewerId || "");

        if (!room.requests.has(viewerId)) return;

        room.requests.delete(viewerId);

        io.to(viewerId).emit("climb-reject");
    });

    socket.on("remove-speaker", (data = {}) => {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || room.host !== socket.id) return;

        const speakerId = String(data.speakerId || "");

        room.speakers.delete(speakerId);

        io.to(speakerId).emit("remove-speaker");
    });

    socket.on("mute-speaker", (data = {}) => {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || room.host !== socket.id) return;

        const speakerId = String(data.speakerId || "");

        if (room.speakers.has(speakerId)) {
            io.to(speakerId).emit("mute-speaker");
        }
    });

    /* =================================
       WEBRTC SIGNALING
    ================================= */

    function relaySignal(eventName, data = {}) {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || !data.target) return;

        const target = String(data.target);

        if (socketRooms.get(target) !== roomId) {
            return;
        }

        io.to(target).emit(eventName, {
            from: socket.id,
            offer: data.offer,
            answer: data.answer,
            candidate: data.candidate
        });
    }

    socket.on("offer", data => {
        relaySignal("offer", data);
    });

    socket.on("answer", data => {
        relaySignal("answer", data);
    });

    socket.on("ice-candidate", data => {
        relaySignal("ice-candidate", data);
    });

    /* =================================
       END ROOM
    ================================= */

    socket.on("end-room", () => {

        const roomId = socketRooms.get(socket.id);
        const room = rooms.get(roomId);

        if (!room || room.host !== socket.id) return;

        io.to(roomId).emit("room-ended");

        for (const id of room.viewers) {
            socketRooms.delete(id);
        }

        rooms.delete(roomId);
        socket.leave(roomId);
        socketRooms.delete(socket.id);

        console.log("Room ended:", roomId);
    });

    /* =================================
       DISCONNECT
    ================================= */

    socket.on("disconnect", () => {

        console.log("Disconnected:", socket.id);

        removeFromRoom(socket);
    });

});

/* =====================================
   START SERVER
===================================== */

async function startServer() {

    try {

        await pool.query("SELECT 1");

        await initializeDatabase();

        server.listen(PORT, () => {
            console.log(
                "JoyLive server running on port " + PORT
            );
        });

    } catch (error) {

        console.error("Server startup error:", error);

        process.exit(1);
    }
}

startServer();
