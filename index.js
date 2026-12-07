import express from 'express';
import path, { dirname } from 'path';
import { fileURLToPath } from 'url';
import { MongoClient } from 'mongodb';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const MONGO_URI =
    process.env.MONGO_URI ||
    'mongodb+srv://herovimuvimu_db_user:6aKwpHpZM34o2Kf0@cluster0.v4q1fn8.mongodb.net/MAIRADB';
const SETTINGS_MONGO_URI = process.env.SETTINGS_MONGO_URI || MONGO_URI;
const ADMIN_PASS = process.env.ADMIN_PASS || 'miyora2026';

const mainClient = new MongoClient(MONGO_URI, { maxPoolSize: 5 });
const settingsClient = new MongoClient(SETTINGS_MONGO_URI, { maxPoolSize: 5 });

let mainDb;
let settingsDb;

const connectDbs = async () => {
    if (!mainDb) {
        await mainClient.connect();
        mainDb = mainClient.db('MAIRADB');
    }
    if (!settingsDb) {
        await settingsClient.connect();
        settingsDb = settingsClient.db('MIYORA_SETTINGS');
    }
};

const authCheck = (req, res, next) => {
    const pass = req.headers['x-admin-pass'] || req.query.pass;
    if (!pass || pass !== ADMIN_PASS) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
};

const getStatusCollections = async (db) => {
    const cols = await db.listCollections().toArray();
    return cols
        .map((c) => c.name)
        .filter((name) => /^status\d+$/i.test(name))
        .sort((a, b) => {
            const nA = parseInt(a.replace(/\D/g, ''), 10) || 0;
            const nB = parseInt(b.replace(/\D/g, ''), 10) || 0;
            return nA - nB;
        });
};

app.get('/api/overview', authCheck, async (req, res) => {
    try {
        await connectDbs();

        const statusColNames = await getStatusCollections(mainDb);
        const logsCol = mainDb.collection('miyora_request_logs');
        const settingsCol = settingsDb.collection('miyora_bot_settings');

        const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const staleCutoff = new Date(Date.now() - 12 * 60 * 1000);

        const [settingsDocs, requests24h, totalRequests, topCommands, hourlyStats] = await Promise.all([
            settingsCol.find({}).toArray(),
            logsCol.countDocuments({ createdAt: { $gte: last24h } }),
            logsCol.countDocuments(),
            logsCol.aggregate([
                { $group: { _id: '$command', count: { $sum: 1 } } },
                { $sort: { count: -1 } },
                { $limit: 7 }
            ]).toArray(),
            logsCol.aggregate([
                { $match: { createdAt: { $gte: last24h } } },
                { $group: { _id: '$hourBucket', count: { $sum: 1 } } },
                { $sort: { _id: 1 } }
            ]).toArray()
        ]);

        const settingsMap = new Map(
            settingsDocs.map((d) => [String(d.ownerNumber || '').replace(/\D/g, ''), d.settings || {}])
        );

        let allBotCount = 0;
        let onlineBotCount = 0;
        const appStats = [];
        const sessions = [];

        for (const colName of statusColNames) {
            const docs = await mainDb
                .collection(colName)
                .find({}, { projection: { sid: 0 } })
                .toArray();

            let colOnline = 0;

            for (const doc of docs) {
                const ownerNumber = String(doc.ownerNumber || '').replace(/\D/g, '');
                const st = settingsMap.get(ownerNumber) || {};

                const mapObj = doc.sasiya_deta_map || {};
                const hasRecentHeartbeat = Object.values(mapObj).some(
                    (dt) => dt && new Date(dt) >= staleCutoff
                );

                const isOnline = doc.status === 1 || hasRecentHeartbeat;
                if (isOnline) {
                    colOnline++;
                    onlineBotCount++;
                }

                sessions.push({
                    appCollection: colName,
                    ownerNumber,
                    status: isOnline ? 1 : 0,
                    botName: st.name || 'MIYORA MD',
                    mode: st.mode || 'public',
                    prefix: st.prefix || '.',
                    lastSeen: doc.lastSeen || null
                });
            }

            allBotCount += docs.length;
            appStats.push({
                appName: colName,
                totalBots: docs.length,
                onlineBots: colOnline,
                offlineBots: Math.max(0, docs.length - colOnline)
            });
        }

        res.json({
            allBotCount,
            onlineBotCount,
            offlineBotCount: Math.max(0, allBotCount - onlineBotCount),
            requests24h,
            totalRequests,
            appStats,
            sessions,
            topCommands,
            hourlyStats
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/session/:colName/:ownerNumber', authCheck, async (req, res) => {
    try {
        await connectDbs();
        const colName = String(req.params.colName || '').trim();
        const ownerNumber = String(req.params.ownerNumber || '').replace(/\D/g, '');

        if (!/^status\d+$/i.test(colName) || !ownerNumber) {
            return res.status(400).json({ error: 'Invalid request' });
        }

        await mainDb.collection(colName).deleteMany({ ownerNumber });
        res.json({ ok: true, colName, deleted: ownerNumber });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
    console.log(`🚀 MIYORA Admin Panel live on port ${PORT}`);
});
