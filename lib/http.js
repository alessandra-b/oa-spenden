// lib/http.js — piccoli aiuti comuni alle function (CORS, errori, cookie, indirizzo base).

const config = require('./config');

// CORS per le chiamate dal sito Webflow. credentials=true serve a /api/session e
// /api/membership (cookie di riserva quando il database non c'e').
function setCors(req, res, { methods = 'POST, OPTIONS', credentials = true } = {}) {
    res.setHeader('Access-Control-Allow-Methods', methods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');

    const allowed = config.allowedOrigins();
    const origin = String(req.headers.origin || '').replace(/\/+$/, '');
    if (allowed.length === 0) {
        // Nessuna origine configurata: nessun sito puo' chiamare l'API dal browser.
        console.warn('ALLOWED_ORIGIN non impostata: richieste dal browser rifiutate');
        return;
    }
    if (origin && allowed.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        if (credentials) res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
}

// Rifiuta le richieste fatte dal browser da un sito non autorizzato (il CORS da solo impedisce
// di leggere la risposta, non che il server la elabori). Senza intestazione Origin (chiamate
// server-to-server) si lascia passare: per quelle valgono i limiti di frequenza.
function originAllowed(req) {
    const origin = String(req.headers.origin || '').replace(/\/+$/, '');
    if (!origin) return true;
    return config.allowedOrigins().includes(origin) || origin === config.backendUrl();
}

// Email normalizzata per chiavi e confronti (spazi e maiuscole non contano).
function normEmail(value) {
    return String(value || '').trim().toLowerCase();
}

// Toglie dai messaggi di log gli indirizzi email (i messaggi d'errore dei provider possono citarli).
function redact(text) {
    return String(text == null ? '' : text).replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi, '[email]');
}

function fail(res, status, error, extra) {
    res.status(status).json(Object.assign({ error }, extra || {}));
}

function parseCookies(header) {
    const cookies = {};
    if (!header) return cookies;
    String(header).split(';').forEach((pair) => {
        const idx = pair.indexOf('=');
        if (idx === -1) return;
        const key = pair.slice(0, idx).trim();
        try {
            cookies[key] = decodeURIComponent(pair.slice(idx + 1).trim());
        } catch (e) {
            cookies[key] = pair.slice(idx + 1).trim();
        }
    });
    return cookies;
}

// Indirizzo del backend per i link (ritorno, notifica, conferma newsletter): sempre quello
// canonico di BACKEND_URL, mai ricavato dalle intestazioni Host / X-Forwarded-* della richiesta.
function baseUrl() {
    return config.backendUrl();
}

function clientIp(req) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return fwd || String(req.headers['x-real-ip'] || '') || 'unknown';
}

function query(req) {
    if (req.query) return req.query;
    try {
        return Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    } catch (e) {
        return {};
    }
}

function redirect(res, url, cookies) {
    if (cookies && cookies.length) res.setHeader('Set-Cookie', cookies);
    res.setHeader('Cache-Control', 'no-store');
    res.writeHead(302, { Location: url });
    res.end();
}

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isValidEmail = (v) => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) && v.trim().length <= 100;
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

// Testo su piu' righe (es. messaggio del donatore): toglie i caratteri di controllo ma tiene gli a capo.
const cleanMultiline = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

// Telefono: cifre, spazi, + ( ) . / -, almeno 6 cifre (stessa regola dei form).
function isValidPhone(value) {
    const v = String(value || '').trim();
    return /^[+0-9 ()./-]{6,30}$/.test(v) && (v.match(/\d/g) || []).length >= 6;
}

module.exports = { setCors, originAllowed, normEmail, redact, fail, parseCookies, baseUrl, clientIp, query, redirect, isNonEmptyString, isValidEmail, isValidPhone, clean, cleanMultiline };
