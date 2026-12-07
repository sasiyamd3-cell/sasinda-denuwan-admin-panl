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
const SAVED_APPS_FILE = path.join(__dirname, 'saved-apps.json');

const DEFAULT_TEN_APPS = [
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

// History log for analytics chart (last 30 checks)
const analyticsHistory = [];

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

const loadSavedApps = async () => {
    try {
        if (await fs.pathExists(SAVED_APPS_FILE)) {
            const data = await fs.readJson(SAVED_APPS_FILE);
            if (Array.isArray(data) && data.length > 0) {
                return data.slice(0, 10).map((item, idx) => ({
                    name: item.name || `App ${String(idx + 1).padStart(2, '0')}`,
                    url: normalizeUrl(item.url)
                }));
            }
        }
    } catch {}
    await fs.writeJson(SAVED_APPS_FILE, DEFAULT_TEN_APPS, { spaces: 2 });
    return DEFAULT_TEN_APPS;
};

const saveSavedApps = async (appsList) => {
    const clean = appsList.slice(0, 10).map((item, idx) => ({
        name: String(item.name || `App ${String(idx + 1).padStart(2, '0')}`).trim(),
        url: normalizeUrl(item.url)
    }));
    await fs.writeJson(SAVED_APPS_FILE, clean, { spaces: 2 });
    return clean;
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

            // App responded HTTP 200 (e.g., "/" health text)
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
        } catch (err) {
            // Try next endpoint
        }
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

const runFullTenAppCheck = async () => {
    const appsConfig = await loadSavedApps();
    const results = await Promise.all(
        appsConfig.map((entry, i) => fetchSingleAppStatus(entry, i))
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

    const point = {
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        allBotCount,
        onlineBotCount,
        offlineBotCount
    };

    analyticsHistory.push(point);
    if (analyticsHistory.length > 30) analyticsHistory.shift();

    return {
        timestamp: new Date().toISOString(),
        totalApps: results.length,
        reachableApps,
        allBotCount,
        onlineBotCount,
        offlineBotCount,
        apps: results,
        analyticsHistory
    };
};

// Saved 10 URLs ගන්න
app.get('/api/saved-apps', authCheck, async (req, res) => {
    try {
        const apps = await loadSavedApps();
        res.json({ apps });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 10 URLs Backend file එකේ Save කරන්න
app.post('/api/saved-apps', authCheck, async (req, res) => {
    try {
        const incoming = Array.isArray(req.body?.apps) ? req.body.apps : [];
        if (incoming.length === 0) {
            return res.status(400).json({ error: 'Apps array is required' });
        }
        const saved = await saveSavedApps(incoming);
        res.json({ ok: true, apps: saved });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Backend හරහා App 10 check කරලා counts + analytics return කරන endpoint එක
app.get('/api/dashboard', authCheck, async (req, res) => {
    try {
        const data = await runFullTenAppCheck();
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
    console.log(`🚀 MIYORA 10-App Admin Panel running on port ${PORT}`);
});
