import express from 'express';
import fs from 'fs-extra';
import path, { dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || 'miyora2026';

const HISTORY_FILE = path.join(__dirname, 'analytics-history.json');

const RETENTION_MS = 186 * 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

let savedApps = [
    { name: 'App 01', url: 'https://miy-1-7f62e38edf99.herokuapp.com' },
    { name: 'App 02', url: 'https://miy-2-f0e2b58424c5.herokuapp.com' },
    { name: 'App 03', url: 'https://miy-3-14860214841f.herokuapp.com' },
    { name: 'App 04', url: 'https://miy-4-31954e38cdf9.herokuapp.com' },
    { name: 'App 05', url: 'https://miy-5-405d853eecf8.herokuapp.com' },
    { name: 'App 06', url: 'https://miy-6-1aa73bdf1389.herokuapp.com' },
    { name: 'App 07', url: 'https://miy-7-25dda6573dc7.herokuapp.com' },
    { name: 'App 08', url: 'https://miy-8-7f11677e04e5.herokuapp.com' },
    { name: 'App 09', url: 'https://miy-9-4f640b6f64a4.herokuapp.com' },
    { name: 'App 10', url: 'https://miy-10-e22c388b59cf.herokuapp.com' }
];

let historyCache = [];
let lastDiskSaveMinute = 0;

const authCheck = (req, res, next) => {
    const pass = req.headers['x-admin-pass'] || req.query.pass;
    if (!pass || pass !== ADMIN_PASS) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
};

const normalizeUrl = (raw = '') => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        return new URL(withProto).toString().replace(/\/+$/, '');
    } catch {
        return trimmed.replace(/\/+$/, '');
    }
};

const pruneHistory = (list) => {
    const cutoff = Date.now() - RETENTION_MS;
    return (Array.isArray(list) ? list : []).filter((p) => Number(p.ts) >= cutoff);
};

const loadHistoryFromDisk = async () => {
    try {
        if (await fs.pathExists(HISTORY_FILE)) {
            const raw = await fs.readJson(HISTORY_FILE);
            historyCache = pruneHistory(raw);
            return historyCache;
        }
    } catch {}
    historyCache = [];
    return historyCache;
};

const recordMinuteSnapshot = async ({ allBotCount, onlineBotCount, offlineBotCount, reachableApps }) => {
    const now = Date.now();
    const minuteBucket = Math.floor(now / MINUTE_MS) * MINUTE_MS;

    const point = {
        ts: minuteBucket,
        allBotCount,
        onlineBotCount,
        offlineBotCount,
        reachableApps
    };

    const existingIdx = historyCache.findIndex((item) => item.ts === minuteBucket);
    if (existingIdx >= 0) {
        historyCache[existingIdx] = point;
    } else {
        historyCache.push(point);
    }

    historyCache = pruneHistory(historyCache);

    if (lastDiskSaveMinute !== minuteBucket) {
        lastDiskSaveMinute = minuteBucket;
        try {
            await fs.writeJson(HISTORY_FILE, historyCache);
        } catch {}
    }

    return historyCache.length;
};

const filterHistoryByRange = (range = '1m') => {
    const now = Date.now();
    let windowMs = 60 * MINUTE_MS;
    let bucketMs = MINUTE_MS;

    if (range === '7d') {
        windowMs = 7 * 24 * 60 * 60 * 1000;
        bucketMs = 60 * 60 * 1000;
    } else if (range === '2m') {
        windowMs = 60 * 24 * 60 * 60 * 1000;
        bucketMs = 6 * 60 * 60 * 1000;
    } else if (range === '6m') {
        windowMs = 180 * 24 * 60 * 60 * 1000;
        bucketMs = 24 * 60 * 60 * 1000;
    }

    const cutoff = now - windowMs;
    const rawSlice = historyCache.filter((p) => Number(p.ts) >= cutoff);

    if (range === '1m') {
        return rawSlice.map((p) => ({
            ts: p.ts,
            label: new Date(p.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            allBotCount: p.allBotCount,
            onlineBotCount: p.onlineBotCount,
            offlineBotCount: p.offlineBotCount
        }));
    }

    const buckets = new Map();
    for (const p of rawSlice) {
        const bTs = Math.floor(Number(p.ts) / bucketMs) * bucketMs;
        const prev = buckets.get(bTs) || {
            ts: bTs,
            count: 0,
            sumAll: 0,
            sumOnline: 0,
            sumOffline: 0,
            maxOnline: 0
        };
        prev.count += 1;
        prev.sumAll += Number(p.allBotCount || 0);
        prev.sumOnline += Number(p.onlineBotCount || 0);
        prev.sumOffline += Number(p.offlineBotCount || 0);
        prev.maxOnline = Math.max(prev.maxOnline, Number(p.onlineBotCount || 0));
        buckets.set(bTs, prev);
    }

    return Array.from(buckets.values())
        .sort((a, b) => a.ts - b.ts)
        .map((b) => {
            const dt = new Date(b.ts);
            const label =
                range === '7d'
                    ? `${dt.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : dt.toLocaleDateString([], { month: 'short', day: 'numeric' });

            return {
                ts: b.ts,
                label,
                allBotCount: Math.round(b.sumAll / b.count),
                onlineBotCount: Math.round(b.sumOnline / b.count),
                offlineBotCount: Math.round(b.sumOffline / b.count),
                peakOnline: b.maxOnline
            };
        });
};

const fetchSingleAppStatus = async (appEntry, index) => {
    const cleanUrl = normalizeUrl(appEntry.url);
    const appLabel = appEntry.name || `App ${String(index + 1).padStart(2, '0')}`;

    if (!cleanUrl) {
        return {
            index: index + 1,
            appName: appLabel,
            url: appEntry.url || '',
            status: 'Offline',
            reachable: false,
            totalBots: 0,
            onlineBots: 0,
            offlineBots: 0,
            botsList: [],
            error: 'Missing URL'
        };
    }

    const endpoints = [
        `${cleanUrl}/api/sessions-count`,
        `${cleanUrl}/api/status`,
        `${cleanUrl}/sessions`,
        `${cleanUrl}/status`
    ];

    for (const ep of endpoints) {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);

            const resp = await fetch(ep, {
                signal: controller.signal,
                headers: {
                    accept: 'application/json, text/plain, */*',
                    'user-agent': 'Miyora-Admin-Monitor/1.0'
                }
            });
            clearTimeout(timer);

            if (!resp.ok) continue;

            const text = await resp.text();
            let parsed = null;
            try {
                parsed = JSON.parse(text);
            } catch {}

            if (parsed && typeof parsed === 'object') {
                const online = Number(
                    parsed.onlineBots ??
                    parsed.onlineBotCount ??
                    parsed.runningSessions ??
                    parsed.sessionsCount ??
                    0
                );
                const starting = Number(parsed.startingSessions ?? parsed.startingBots ?? 0);
                const totalRaw = Number(
                    parsed.allBotCount ??
                    parsed.totalBots ??
                    parsed.totalActiveSessions ??
                    (online + starting)
                );

                const safeOnline = Number.isFinite(online) ? Math.max(0, online) : 0;
                const safeTotal = Number.isFinite(totalRaw) ? Math.max(safeOnline, totalRaw) : safeOnline;
                const safeOffline = Math.max(0, safeTotal - safeOnline);

                const botsList = Array.isArray(parsed.bots)
                    ? parsed.bots
                    : Array.isArray(parsed.sessions)
                        ? parsed.sessions
                        : [];

                return {
                    index: index + 1,
                    appName: parsed.appName || appLabel,
                    url: cleanUrl,
                    status: 'Online',
                    reachable: true,
                    totalBots: safeTotal,
                    onlineBots: safeOnline,
                    offlineBots: safeOffline,
                    botsList,
                    error: null
                };
            }

            return {
                index: index + 1,
                appName: appLabel,
                url: cleanUrl,
                status: 'Online',
                reachable: true,
                totalBots: 0,
                onlineBots: 0,
                offlineBots: 0,
                botsList: [],
                error: null
            };
        } catch {}
    }

    return {
        index: index + 1,
        appName: appLabel,
        url: cleanUrl,
        status: 'Offline',
        reachable: false,
        totalBots: 0,
        onlineBots: 0,
        offlineBots: 0,
        botsList: [],
        error: 'Unreachable / Timeout'
    };
};

const runFullTenAppCheck = async (range = '1m') => {
    const results = await Promise.all(
        savedApps.map((entry, i) => fetchSingleAppStatus(entry, i))
    );

    let allBotCount = 0;
    let onlineBotCount = 0;
    let offlineBotCount = 0;
    let reachableApps = 0;

    for (const r of results) {
        allBotCount += r.totalBots;
        onlineBotCount += r.onlineBots;
        offlineBotCount += r.offlineBots;
        if (r.reachable) reachableApps++;
    }

    const totalRecordedMinutes = await recordMinuteSnapshot({
        allBotCount,
        onlineBotCount,
        offlineBotCount,
        reachableApps
    });

    const series = filterHistoryByRange(range);
    const peakOnlineInRange = series.reduce((m, x) => Math.max(m, Number(x.onlineBotCount || 0)), 0);
    const avgOnlineInRange = series.length
        ? Math.round(series.reduce((s, x) => s + Number(x.onlineBotCount || 0), 0) / series.length)
        : 0;

    return {
        timestamp: new Date().toISOString(),
        range,
        totalApps: results.length,
        reachableApps,
        allBotCount,
        onlineBotCount,
        offlineBotCount,
        apps: results,
        series,
        rangeSummary: {
            points: series.length,
            peakOnline: peakOnlineInRange,
            avgOnline: avgOnlineInRange,
            totalRecordedMinutes
        }
    };
};

app.get('/api/saved-apps', authCheck, (req, res) => {
    res.json({ apps: savedApps });
});

app.post('/api/saved-apps', authCheck, (req, res) => {
    const incoming = Array.isArray(req.body?.apps) ? req.body.apps : [];
    if (incoming.length === 0) {
        return res.status(400).json({ error: 'Apps array is required' });
    }
    savedApps = incoming.slice(0, 10).map((item, idx) => ({
        name: String(item.name || `App ${String(idx + 1).padStart(2, '0')}`).trim(),
        url: normalizeUrl(item.url)
    }));
    res.json({ ok: true, apps: savedApps });
});

app.get('/api/dashboard', authCheck, async (req, res) => {
    try {
        const allowed = ['1m', '7d', '2m', '6m'];
        const range = allowed.includes(req.query.range) ? req.query.range : '1m';
        const data = await runFullTenAppCheck(range);
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

loadHistoryFromDisk().then(() => {
    setInterval(async () => {
        try {
            await runFullTenAppCheck('1m');
        } catch {}
    }, MINUTE_MS);

    app.listen(PORT, () => {
        console.log(`🚀 MIYORA 10-App Admin Panel (No DB) running on port ${PORT}`);
    });
});
