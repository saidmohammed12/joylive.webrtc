const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mysql = require("mysql2");

const app = express();
const server = http.createServer(app);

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

/* =================================================
   ROOMS
================================================= */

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

        const userId =
            typeof data === "object"
                ? parseInt(data.userId || 0)
                : 0;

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

        socket.data.userId = userId;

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

        const userId =
            typeof data === "object"
                ? parseInt(data.userId || 0)
                : 0;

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

        socket.data.userId = userId;

        room.viewers.add(
            socket.id
        );

        io.to(room.host).emit(
            "viewer-joined",
            {
                viewerId: socket.id,
                userName: userName
            }
        );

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
            "USER:",
            userId,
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
                userName: "عضو"
            }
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
       ICE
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
                userId: socket.data.userId,

                socketId: socket.id,

                userName:
                    socket.data.userName ||
                    "عضو",

                text: text
            }
        );

    });

    /* =================================================
       GIFTS + LUCKY 🍀
    ================================================= */

    socket.on("gift", async (data) => {

        const roomId =
            socket.data.roomId;

        if (!roomId) {
            return;
        }

        const giftKey =
            String(
                data?.giftKey ||
                data?.gift ||
                ""
            ).trim();

        if (!giftKey) {
            return;
        }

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

        const userId =
            parseInt(
                socket.data.userId ||
                data?.userId ||
                0
            );

        /*
         * الهدية تظهر في البث
         */

        io.to(roomId).emit(
            "gift",
            {
                userId: userId,

                socketId: socket.id,

                userName:
                    socket.data.userName ||
                    "عضو",

                gift: giftKey,

                quantity: quantity
            }
        );

        /*
         * إذا لم يكن لدينا user_id
         * لا نحسب الحظ
         */

        if (!userId) {
            return;
        }

        try {

            /* =================================================
               قراءة إعدادات الحظ
            ================================================= */

            const [luckySettings] =
                await db.promise().query(`
                    SELECT
                        enabled,
                        min_percent,
                        max_percent
                    FROM joy_lucky_settings
                    WHERE id = 1
                    LIMIT 1
                `);

            if (
                !luckySettings.length ||
                Number(
                    luckySettings[0].enabled
                ) !== 1
            ) {
                return;
            }

            const minPercent =
                Number(
                    luckySettings[0].min_percent
                );

            const maxPercent =
                Number(
                    luckySettings[0].max_percent
                );

            /*
             * قراءة سعر الهدية من قاعدة البيانات
             */

            const [giftRows] =
                await db.promise().query(`
                    SELECT
                        gift_key,
                        gift_name,
                        price,
                        enabled
                    FROM joy_gift_settings
                    WHERE gift_key = ?
                    AND enabled = 1
                    LIMIT 1
                `, [giftKey]);

            if (!giftRows.length) {
                return;
            }

            const giftPrice =
                Number(
                    giftRows[0].price
                );

            if (
                !Number.isFinite(giftPrice) ||
                giftPrice <= 0
            ) {
                return;
            }

            /*
             * القيمة الإجمالية
             */

            const totalPrice =
                giftPrice * quantity;

            /*
             * اختيار نسبة الحظ
             * بين 1% و5% حسب إعدادات الأدمن
             */

            const rewardPercent =
                minPercent +
                Math.random() *
                (
                    maxPercent -
                    minPercent
                );

            const finalPercent =
                Math.round(
                    rewardPercent * 100
                ) / 100;

            /*
             * حساب المردود
             */

            const rewardCoins =
                Math.floor(
                    totalPrice *
                    finalPercent /
                    100
                );

            if (
                rewardCoins <= 0
            ) {
                return;
            }

            /*
             * إضافة المردود إلى محفظة المرسل
             */

            await db.promise().query(`
                INSERT INTO joy_coin_wallets
                (
                    user_id,
                    balance,
                    total_earned,
                    total_spent
                )
                VALUES (?, ?, ?, 0)

                ON DUPLICATE KEY UPDATE

                    balance =
                        balance + VALUES(balance),

                    total_earned =
                        total_earned +
                        VALUES(total_earned)
            `, [
                userId,
                rewardCoins,
                rewardCoins
            ]);

            /*
             * تسجيل عملية الحظ
             */

            await db.promise().query(`
                INSERT INTO joy_lucky_rewards
                (
                    user_id,
                    gift_key,
                    gift_price,
                    reward_percent,
                    reward_coins,
                    room_id
                )
                VALUES (?, ?, ?, ?, ?, ?)
            `, [
                userId,
                giftKey,
                totalPrice,
                finalPercent,
                rewardCoins,
                roomId
            ]);

            /*
             * إرسال نتيجة الحظ إلى المرسل فقط
             */

            socket.emit(
                "lucky-reward",
                {
                    success: true,

                    gift: giftKey,

                    giftPrice: totalPrice,

                    percent: finalPercent,

                    rewardCoins: rewardCoins,

                    message:
                        `🍀 مبروك! حصلت على ${rewardCoins} عملة`
                }
            );

            /*
             * إعلان بسيط في البث
             */

            io.to(roomId).emit(
                "lucky-result",
                {
                    userId: userId,

                    userName:
                        socket.data.userName ||
                        "عضو",

                    rewardCoins:
                        rewardCoins,

                    percent:
                        finalPercent
                }
            );

            console.log(
                "LUCKY:",
                userId,
                giftKey,
                finalPercent + "%",
                rewardCoins
            );

        } catch (error) {

            console.error(
                "LUCKY ERROR:",
                error
            );

        }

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

        /*
         * المضيفة خرجت
         */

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

        /*
         * حذف المشاهد
         */

        room.viewers.delete(
            socket.id
        );

        /*
         * حذف الطلب
         */

        room.requests.delete(
            socket.id
        );

        /*
         * حذف المتحدث
         */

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

        /*
         * إبلاغ المضيفة
         */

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
