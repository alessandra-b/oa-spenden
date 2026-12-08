// lib/orders.js — ciclo di vita di un pagamento (donazione o quota sociale).
//
//  startPayment   -> Saferpay Initialize; salva token + dati cifrati (database, o cookie di riserva)
//  finalizeOrder  -> chiamato sia dal ritorno del browser (api/return) sia dalla notifica di
//                    Saferpay (api/notify): Assert, Capture se serve, poi le email.
//                    Le due chiamate possono arrivare quasi insieme: Saferpay incassa una volta
//                    sola (la seconda Capture risponde "gia' incassato") e ogni email parte una
//                    volta sola (blocco breve durante l'invio, stato definitivo dopo il successo).
//                    Importo, valuta e ordine vengono confrontati con Saferpay prima dell'incasso.

const crypto = require('crypto');
const config = require('./config');
const secure = require('./secure');
const store = require('./store');
const saferpay = require('./saferpay');
const brevo = require('./brevo');
const mails = require('./mails');
const newsletter = require('./newsletter');
const webflow = require('./webflow');
const { parseCookies, baseUrl, redact } = require('./http');

const ORDER_TTL = 6 * 24 * 3600;      // Assert e' possibile fino a 120 ore dopo l'avvio
const DONE_TTL = 60 * 24 * 3600;      // ricordo delle attivita' gia' fatte
const LOCK_TTL = 120;                 // blocco mentre un'attivita' e' in corso
const COOKIE_PREFIX = 'oa_o_';
const ORDER_ID = /^OA[DM]-\d{8}-[A-F0-9]{8}$/;

function newOrderId(type) {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' })
        .format(new Date()).replace(/-/g, '');
    return `OA${type === 'member' ? 'M' : 'D'}-${d}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function isOrderId(value) {
    return ORDER_ID.test(String(value || ''));
}

function typeFromOrderId(orderId) {
    return String(orderId || '').startsWith('OAM-') ? 'member' : 'donation';
}

// ---- Avvio ----------------------------------------------------------------------------

// ctx: { type, lang, amount, level?, year?, person:{...}, newsletter }
// Restituisce { redirectUrl, cookies } (cookies solo se il database non c'e' o non risponde).
async function startPayment(req, { ctx, description, billingAddress }) {
    const orderId = newOrderId(ctx.type);
    const sig = secure.sign(orderId);
    const base = baseUrl();

    const data = await saferpay.initialize({
        orderId,
        amountCents: Math.round(ctx.amount * 100),
        description,
        lang: ctx.lang,
        returnUrl: `${base}/api/return?o=${orderId}&s=${sig}`,
        notifyUrl: store.enabled() ? `${base}/api/notify?o=${orderId}&s=${sig}` : null,
        billingAddress
    });
    if (!data || !data.RedirectUrl || !data.Token) {
        throw new saferpay.SaferpayError('Initialize senza RedirectUrl/Token');
    }

    // Il token Saferpay sta anche DENTRO il contesto cifrato: alla conclusione si controlla che
    // il token letto (database o cookie) sia proprio quello di questo ordine.
    const fullCtx = Object.assign({}, ctx, { orderId, token: data.Token, createdAt: new Date().toISOString() });
    const record = { token: data.Token, ctx: secure.encrypt(fullCtx) };
    let saved = false;
    if (store.enabled()) {
        try {
            await store.setJson(`order:${orderId}`, record, ORDER_TTL);
            saved = true;
        } catch (err) {
            console.error('Database non raggiungibile, uso il cookie di riserva:', err.message);
        }
    }
    const cookies = saved ? [] : [
        `${COOKIE_PREFIX}${orderId}=${record.token}~${record.ctx}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=7200`
    ];
    await saveState(orderId, 'initialized');
    console.log(`Pagamento avviato ${orderId} (${ctx.type}, ${ctx.amount} CHF, ${saved ? 'database' : 'cookie'})`);
    return { orderId, redirectUrl: data.RedirectUrl, cookies };
}

// ---- Lettura ----------------------------------------------------------------------------

async function loadOrder(orderId, req) {
    if (store.enabled()) {
        try {
            const rec = await store.getJson(`order:${orderId}`);
            if (rec && rec.token) return rec;
        } catch (err) {
            console.error('Lettura ordine dal database fallita:', err.message);
            if (!req) throw Object.assign(err, { transient: true });
        }
    }
    if (req) {
        const raw = parseCookies(req.headers.cookie)[`${COOKIE_PREFIX}${orderId}`];
        if (raw && raw.includes('~')) {
            const i = raw.indexOf('~');
            return { token: raw.slice(0, i), ctx: raw.slice(i + 1) };
        }
    }
    return null;
}

function clearCookie(orderId) {
    return `${COOKIE_PREFIX}${orderId}=; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

// ---- Stato dell'ordine (per controlli e recuperi) -----------------------------------------
// initialized | authorized | captured | pending | review | error  (60 giorni, senza dati personali)

async function saveState(orderId, status, note) {
    if (!store.enabled()) return;
    try {
        await store.setJson(`state:${orderId}`, { status, note: note || '', at: new Date().toISOString() }, DONE_TTL);
    } catch (err) {
        console.error(`Stato ${orderId} non salvato:`, err.message);
    }
}

// ---- Conclusione ------------------------------------------------------------------------

const INCOMPLETE_ERRORS = ['TRANSACTION_ABORTED', 'TRANSACTION_NOT_STARTED'];

function txStatus(data) {
    return (data && data.Transaction && data.Transaction.Status) || (data && data.Status) || '';
}

// Confronta la transazione di Saferpay con l'ordine deciso dal server: id ordine, valuta, centesimi.
// Restituisce null se tutto coincide, altrimenti la descrizione della differenza.
function mismatch(tx, ctx) {
    const t = (tx && tx.Transaction) || {};
    const amount = t.Amount || {};
    const expected = String(Math.round(Number(ctx.amount) * 100));
    const problems = [];
    if (String(amount.Value || '') !== expected) problems.push(`importo ${amount.Value || '(mancante)'} invece di ${expected} centesimi`);
    if (String(amount.CurrencyCode || '') !== 'CHF') problems.push(`valuta ${amount.CurrencyCode || '(mancante)'} invece di CHF`);
    if (t.OrderId && t.OrderId !== ctx.orderId) problems.push(`ordine ${t.OrderId} invece di ${ctx.orderId}`);
    return problems.length ? problems.join('; ') : null;
}

// Avviso all'associazione per i pagamenti da controllare a mano nel backoffice Saferpay.
async function alertAdmin(orderId, kind, ctx, tx, detail) {
    if (!brevo.configured()) return true;
    return once(orderId, `alert-${kind}`, async () => {
        const mail = mails.paymentAlertEmail({ orderId, kind, ctx, tx, detail });
        await brevo.sendEmail({
            from: { email: config.mail.from(), name: config.mail.fromName() },
            to: [{ email: config.mail.admin() }],
            subject: mail.subject, html: mail.html, text: mail.text, tags: ['oa-payment-alert']
        });
    });
}

// Restituisce { status: 'success'|'incomplete'|'error', ctx, retry }
//   retry = true se qualcosa e' fallito per un motivo temporaneo (la notifica risponde 500
//   e Saferpay riprova piu' tardi).
async function finalizeOrder({ orderId, record, req, source }) {
    const ctx = secure.decrypt(record.ctx);
    if (!ctx || ctx.orderId !== orderId || (ctx.token && ctx.token !== record.token)) {
        console.error(`${source}: dati dell'ordine ${orderId} illeggibili o non coerenti`);
        return { status: 'error', ctx: null, retry: false };
    }

    let tx;
    try {
        tx = await saferpay.assert(record.token);
    } catch (err) {
        console.error(`${source}: Assert ${orderId} fallita`, err.name, err.message);
        if (INCOMPLETE_ERRORS.includes(err.name)) return { status: 'incomplete', ctx, retry: false };
        return { status: 'error', ctx, retry: Boolean(err.transient) };
    }

    let status = txStatus(tx);
    const transactionId = tx.Transaction && tx.Transaction.Id;

    // Prima di incassare (e prima di qualsiasi conferma): importo, valuta e ordine devono coincidere.
    if (status === 'AUTHORIZED' || status === 'CAPTURED') {
        const diff = mismatch(tx, ctx);
        if (diff) {
            console.error(`ATTENZIONE ${orderId}: ${diff} (stato ${status}). Nessun incasso automatico e nessuna conferma.`);
            await saveState(orderId, 'review', diff);
            const sent = await alertAdmin(orderId, 'mismatch', ctx, tx, diff);
            return { status: 'error', ctx, retry: !sent };
        }
    }

    if (status === 'AUTHORIZED' && transactionId) {
        await saveState(orderId, 'authorized');
        try {
            const cap = await saferpay.capture(transactionId);
            status = txStatus(cap) || 'CAPTURED';
            console.log(`${source}: Capture ${orderId} -> ${status}`);
        } catch (err) {
            // Di solito: l'altra chiamata (ritorno o notifica) ha appena incassato. Si rilegge lo stato.
            console.warn(`${source}: Capture ${orderId} non eseguita (${err.name}), rileggo lo stato`);
            try {
                tx = await saferpay.assert(record.token);
                status = txStatus(tx);
            } catch (err2) {
                console.error(`${source}: seconda Assert ${orderId} fallita`, err2.name, err2.message);
                return { status: 'error', ctx, retry: true };
            }
            if (status === 'AUTHORIZED') {
                // Autorizzato ma non incassato: la notifica risponde 500 e Saferpay riprova piu' tardi
                // (nuova Assert + Capture). Nessuna conferma finche' l'incasso non e' avvenuto.
                console.error(`${source}: ${orderId} ancora AUTHORIZED dopo la Capture fallita (${err.name})`);
                await saveState(orderId, 'authorized', `Capture fallita: ${err.name}`);
                return { status: 'error', ctx, retry: true };
            }
        }
    }

    if (status === 'CAPTURED') {
        await saveState(orderId, 'captured');
        const followUps = await runFollowUps({ orderId, ctx, tx, req, source });
        return { status: 'success', ctx, retry: !followUps.ok };
    }
    if (status === 'PENDING') {
        // Esito non ancora definitivo: niente conferme; l'associazione controlla nel backoffice.
        await saveState(orderId, 'pending');
        const sent = await alertAdmin(orderId, 'pending', ctx, tx, 'Stato PENDING');
        return { status: 'incomplete', ctx, retry: !sent };
    }
    console.warn(`${source}: ${orderId} stato finale ${status || '(vuoto)'}`);
    await saveState(orderId, 'error', status || 'stato vuoto');
    return { status: 'error', ctx, retry: false };
}

// ---- Attivita' una volta sola ------------------------------------------------------------
// Ogni attivita' (email, liste, CMS) per un ordine si fa una volta sola, anche se ritorno del
// browser e notifica di Saferpay arrivano insieme o la notifica viene ripetuta:
//   done:<attivita>:<ordine>  stato definitivo (60 giorni), scritto SOLO dopo il successo;
//   lock:<attivita>:<ordine>  blocco breve (2 minuti) mentre l'attivita' e' in corso.
// Se la funzione si interrompe a meta', il blocco scade e la notifica successiva riprova.
// Restituisce true = fatto (ora o prima); false = da riprovare (in corso altrove o fallito).

async function once(orderId, task, fn) {
    const doneKey = `done:${task}:${orderId}`;
    const lockKey = `lock:${task}:${orderId}`;
    const run = async () => {
        try {
            return { ok: true, result: await fn() };
        } catch (err) {
            console.error(`${task} ${orderId} fallito:`, redact(err.message));
            return { ok: false };
        }
    };
    if (!store.enabled()) return (await run()).ok;

    let locked;
    try {
        if (await store.getJson(doneKey)) return true;
        locked = await store.claim(lockKey, LOCK_TTL);
    } catch (err) {
        // Database non raggiungibile: meglio mandare l'email senza il controllo dei doppioni che
        // non mandarla affatto. In questo caso la notifica non trova l'ordine, quindi l'attivita'
        // parte una volta sola, dal ritorno del browser.
        console.error(`Database non raggiungibile per ${task} ${orderId}, eseguo senza controllo doppioni:`, err.message);
        return (await run()).ok;
    }
    if (!locked) return false; // in corso in un'altra chiamata: la notifica riprovera'

    const r = await run();
    if (r.ok) {
        const id = r.result && (r.result.messageId || r.result.id);
        await store.setJson(doneKey, { at: new Date().toISOString(), id: id || null }, DONE_TTL)
            .catch((err) => console.error(`Stato definitivo ${task} ${orderId} non salvato:`, err.message));
    }
    await store.release(lockKey).catch(() => {});
    return r.ok;
}

async function runFollowUps({ orderId, ctx, tx }) {
    if (!brevo.configured()) {
        console.error(`BREVO_API_KEY mancante: nessuna email per ${orderId}`);
        return { ok: true }; // inutile far riprovare Saferpay finche' manca la configurazione
    }
    const paidAt = new Date();
    const isMember = ctx.type === 'member';
    const statutesUrl = isMember ? config.statutesUrl(ctx.lang) : '';
    const person = ctx.person;
    const from = { email: config.mail.from(), name: config.mail.fromName() };
    const name = mails.fullName(person);
    const results = [];

    // Lista Gönner sul sito: voce in bozza, prima delle email cosi' l'avviso all'associazione
    // puo' dire se la voce c'e' o se va inserita a mano. Un errore di Webflow non blocca nulla:
    // viene scritto nell'avviso («da inserire a mano») e la voce resta controllata dal Vorstand.
    let supporter = null;
    if (!isMember && ctx.mention && ctx.mention.consent) {
        supporter = { requested: true, name: ctx.mention.name };
        await once(orderId, 'goenner', async () => {
            try {
                Object.assign(supporter, await webflow.upsertSupporter({
                    name: ctx.mention.name, lastName: person.lastName, email: person.email, level: ctx.level
                }));
            } catch (err) {
                console.error(`Gönner ${orderId}:`, redact(err.message));
                supporter.action = 'error';
            }
        });
    }

    // Lista Brevo dei donatori (separata dalla newsletter). Se fallisce, si riprova alla
    // notifica successiva (l'errore non e' piu' nascosto).
    if (!isMember) {
        results.push(once(orderId, 'brevo-donor', () => brevo.addToList('donors', {
            email: person.email, firstName: person.firstName, lastName: person.lastName, lang: ctx.lang,
            extra: {
                TELEFON: { value: person.phone },
                SPENDEN_STUFE: { value: ctx.level },
                LETZTE_SPENDE: { value: paidAt.toISOString().slice(0, 10), type: 'date' }
            },
            update: ['SPENDEN_STUFE', 'LETZTE_SPENDE']
        })));
    }

    results.push(
        once(orderId, 'person', () => {
            const mail = isMember
                ? mails.memberEmail({ ctx, tx, paidAt, statutesUrl })
                : mails.donationEmail({ ctx, tx, paidAt });
            const attachments = isMember && statutesUrl && /\.pdf(\?|$)/i.test(statutesUrl)
                ? [{ url: statutesUrl, name: 'Statuten-Orchestra-Aurea.pdf' }]
                : undefined;
            return brevo.sendEmail({
                from,
                to: [{ email: person.email, name }],
                replyTo: { email: config.mail.admin(), name: config.mail.fromName() },
                subject: mail.subject,
                html: mail.html,
                text: mail.text,
                attachments,
                tags: [isMember ? 'oa-member' : 'oa-donation']
            });
        }),
        once(orderId, 'admin', () => {
            const mail = mails.adminEmail({ ctx, tx, paidAt, statutesUrl, newsletterRequested: !!ctx.newsletter, supporter });
            return brevo.sendEmail({
                from,
                to: [{ email: config.mail.admin() }],
                replyTo: { email: person.email, name },
                subject: mail.subject,
                html: mail.html,
                text: mail.text,
                tags: [isMember ? 'oa-member-admin' : 'oa-donation-admin']
            });
        })
    );
    if (ctx.newsletter) {
        results.push(once(orderId, 'newsletter', () => newsletter.requestOptIn({
            email: person.email,
            firstName: person.firstName,
            lastName: person.lastName,
            lang: ctx.lang,
            source: ctx.type,
            base: baseUrl()
        })));
    }
    const done = await Promise.all(results);
    return { ok: done.every(Boolean) };
}

// ---- Pagina di destinazione --------------------------------------------------------------

function landingUrl(type, lang, status) {
    const tpl = type === 'member' ? config.memberReturnPageUrl() : config.returnPageUrl();
    const base = tpl.replace('{lang}', config.normalizeLang(lang));
    return `${base}${base.includes('?') ? '&' : '?'}status=${encodeURIComponent(status)}`;
}

module.exports = {
    startPayment, loadOrder, finalizeOrder, clearCookie, landingUrl,
    isOrderId, typeFromOrderId, newOrderId, COOKIE_PREFIX
};
