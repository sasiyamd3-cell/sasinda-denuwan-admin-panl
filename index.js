import express from 'express';
import path, { dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || 'miyora2026';

const authCheck = (req, res, next) => {
    const pass = req.headers['x-admin-pass'] || req.query.pass;
    if (!pass || pass !== ADMIN_PASS) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
};

const normalizeUrl = (raw = '') => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        return new URL(withProto).toString().replace(/\/+$/, '');
    } catch {
        return null;
    }
};

// තනි App URL එකකින් එහි run වෙන sessions ගණන ගන්නා helper
const checkSingleAppSessions = async (rawUrl, idx) => {
    const cleanUrl = normalizeUrl(rawUrl);
    if (!cleanUrl) {
        return {
            index: idx + 1,
            url: rawUrl,
            online: false,
            runningSessions: 0,
            startingSessions: 0,
            error: 'Invalid URL'
        };
    }

    const endpoints = [
        `${cleanUrl}/api/sessions-count`,
        `${cleanUrl}/api/status`,
        `${cleanUrl}/sessions`
    ];

    for (const ep of endpoints) {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 7000);

            const res = await fetch(ep, {
                signal: controller.signal,
                headers: { accept: 'application/json' }
            });
            clearTimeout(timer);

            if (!res.ok) continue;

            const data = await res.json();
            const running = Number(
                data.runningSessions ??
                data.sessionsCount ??
                data.onlineBots ??
                data.onlineBotCount ??
                0
            );
            const starting = Number(data.startingSessions ?? data.startingBots ?? 0);

            return {
                index: idx + 1,
                url: cleanUrl,
                appName: data.appName || `App ${idx + 1}`,
                online: true,
                runningSessions: Number.isFinite(running) ? running : 0,
                startingSessions: Number.isFinite(starting) ? starting : 0,
                error: null
            };
        } catch {
            // Try next endpoint
        }
    }

    return {
        index: idx + 1,
        url: cleanUrl,
        appName: `App ${idx + 1}`,
        online: false,
        runningSessions: 0,
        startingSessions: 0,
        error: 'Unreachable / Timeout'
    };
};

app.post('/api/check-bulk', authCheck, async (req, res) => {
    try {
        const urls = Array.isArray(req.body?.urls) ? req.body.urls : [];
        const cleanList = urls
            .map((u) => String(u || '').trim())
            .filter(Boolean)
            .slice(0, 200); // 110+ URLs support

        if (cleanList.length === 0) {
            return res.status(400).json({ error: 'Paste at least 1 App URL' });
        }

        const results = [];
        const batchSize = 15;

        for (let i = 0; i < cleanList.length; i += batchSize) {
            const chunk = cleanList.slice(i, i + batchSize);
            const chunkRes = await Promise.all(
                chunk.map((u, offset) => checkSingleAppSessions(u, i + offset))
            );
            results.push(...chunkRes);
        }

        let allRunningSessionsCount = 0;
        let allStartingSessionsCount = 0;
        let reachCount = 0;

        for (const r of results) {
            allRunningSessionsCount += r.runningSessions;
            allStartingSessionsCount += r.startingSessions;
            if (r.online) reachCount++;
        }

        res.json({
            totalAppsChecked: results.length,
            reachableApps: reachCount,
            allRunningSessionsCount,
            allStartingSessionsCount,
            allCount: allRunningSessionsCount,
            apps: results
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
    console.log(`🚀 Bulk URL Session Counter running on port ${PORT}`);
});
