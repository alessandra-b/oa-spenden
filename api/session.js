// api/session.js — avvia il pagamento di una DONAZIONE (chiamata da donation-form.js).
//
// Il server ricontrolla tutto: importo, livello (ricalcolato dall'importo), dati, termini.
// Poi chiama Saferpay e risponde con l'indirizzo della pagina di pagamento.
// Ritorno del browser: api/return.js. Notifica server-to-server: api/notify.js.

const config = require('../lib/config');
const saferpay = require('../lib/saferpay');
const orders = require('../lib/orders');
const store = require('../lib/store');
const secure = require('../lib/secure');
const { isCountry } = require('../lib/countries');
const { setCors, originAllowed, fail, isNonEmptyString, isValidEmail, isValidPhone, clean, cleanMultiline, clientIp, normEmail, redact } = require('../lib/http');

// Limiti contro l'uso abusivo (ogni avvio crea una transazione Saferpay e una voce nel database).
const LIMIT_IP_PER_HOUR = 10;
const LIMIT_EMAIL_PER_DAY = 10;

// Il livello dipende SOLO dall'importo (CHF): >= 1000 RESONANCE, >= 500 FLOW, >= 100 PULSE,
// altrimenti ECHO. Stesse soglie di public/donation-form.js.
const TIERS_DESC = [['RESONANCE', 1000], ['FLOW', 500], ['PULSE', 100]];
const MIN_AMOUNT = 1;

function tierFor(amount) {
    const hit = TIERS_DESC.find(([, min]) => amount >= min);
    return hit ? hit[0] : 'ECHO';
}

module.exports = async (req, res) => {
    setCors(req, res);
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    if (req.method !== 'POST') { fail(res, 405, 'Method not allowed'); return; }
    if (!originAllowed(req)) { fail(res, 403, 'Forbidden.', { code: 'ORIGIN' }); return; }

    try {
        const body = req.body || {};
        const donor = body.donor || {};

        const rawAmount = Number(body.amount);
        if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
            fail(res, 400, 'Invalid amount.', { code: 'INVALID_AMOUNT' }); return;
        }
        const amount = Math.round(rawAmount * 100) / 100;
        if (amount < MIN_AMOUNT) {
            fail(res, 400, 'Amount below minimum.', { code: 'AMOUNT_TOO_LOW', min: MIN_AMOUNT }); return;
        }
        const maxAmount = config.maxDonation();
        if (amount > maxAmount) {
            fail(res, 400, 'Amount above maximum.', { code: 'AMOUNT_TOO_HIGH', max: maxAmount }); return;
        }
        if (String(body.currency || 'CHF').toUpperCase() !== 'CHF') {
            fail(res, 400, 'Invalid currency.', { code: 'INVALID_CURRENCY' }); return;
        }
        if (body.termsAccepted !== true) {
            fail(res, 400, 'Terms must be accepted.', { code: 'TERMS_NOT_ACCEPTED' }); return;
        }
        const required = ['firstName', 'lastName', 'address', 'postalCode', 'city', 'email', 'phone'];
        if (!required.every((key) => isNonEmptyString(donor[key]))) {
            fail(res, 400, 'Missing donor details.', { code: 'MISSING_DONOR' }); return;
        }
        if (!isValidEmail(donor.email)) {
            fail(res, 400, 'Invalid email.', { code: 'INVALID_EMAIL' }); return;
        }
        if (!isValidPhone(donor.phone)) {
            fail(res, 400, 'Invalid phone.', { code: 'INVALID_PHONE' }); return;
        }
        // Paese: dal form (selezione, default CH). Le versioni precedenti del form non lo mandano.
        const country = String(donor.country || 'CH').trim().toUpperCase();
        if (!isCountry(country)) {
            fail(res, 400, 'Invalid country.', { code: 'INVALID_COUNTRY' }); return;
        }
        if (!saferpay.configured()) {
            console.error('Mancano le variabili SAFERPAY_* su Vercel');
            fail(res, 500, 'Server configuration incomplete.', { code: 'CONFIG' }); return;
        }
        if (store.enabled()) {
            try {
                const ipHits = await store.hit(`rl:pay:ip:${secure.hash(clientIp(req))}`, 3600);
                const mailHits = await store.hit(`rl:pay:em:${secure.hash(normEmail(donor.email))}`, 86400);
                if (ipHits > LIMIT_IP_PER_HOUR || mailHits > LIMIT_EMAIL_PER_DAY) {
                    console.warn('Donazione: troppe richieste', ipHits, mailHits);
                    fail(res, 429, 'Too many requests.', { code: 'RATE_LIMIT' }); return;
                }
            } catch (err) {
                // Database non raggiungibile: la donazione non si blocca per questo.
                console.error('Donazione: limite non verificabile (database)', err.message);
            }
        }

        const lang = config.normalizeLang(body.lang);
        const level = tierFor(amount);
        // Menzione sul sito (lista Gönner): solo da PULSE in su e solo con un nome.
        const mentionIn = body.mention && typeof body.mention === 'object' ? body.mention : {};
        let mention = { consent: false };
        if (mentionIn.consent === true && level !== 'ECHO') {
            const mentionName = clean(mentionIn.name, 100);
            if (!mentionName) { fail(res, 400, 'Missing mention name.', { code: 'INVALID_MENTION' }); return; }
            mention = { consent: true, name: mentionName };
        }
        const person = {
            firstName: clean(donor.firstName, 100),
            lastName: clean(donor.lastName, 100),
            address: clean(donor.address, 100),
            postalCode: clean(donor.postalCode, 20),
            city: clean(donor.city, 100),
            country,
            email: clean(donor.email, 100),
            phone: clean(donor.phone, 30)
        };

        const result = await orders.startPayment(req, {
            ctx: { type: 'donation', lang, amount, level, person, newsletter: donor.newsletter === true, message: cleanMultiline(body.message, 500), mention },
            description: `Orchestra Aurea Spende (${level})`,
            billingAddress: {
                FirstName: person.firstName,
                LastName: person.lastName,
                Street: person.address,
                Zip: person.postalCode,
                City: person.city,
                CountryCode: country,
                Email: person.email,
                Phone: person.phone
            }
        });

        if (result.cookies.length) res.setHeader('Set-Cookie', result.cookies);
        res.status(200).json({ redirectUrl: result.redirectUrl });
    } catch (err) {
        // Nel log solo nome e messaggio dell'errore (niente risposta completa del provider, niente email).
        console.error('Errore in /api/session', err.name, redact(err.message));
        if (err instanceof saferpay.SaferpayError) {
            fail(res, 502, 'Payment provider error.', { code: 'PROVIDER' }); return;
        }
        fail(res, 500, 'Internal error.', { code: 'INTERNAL' });
    }
};
