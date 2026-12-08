// test/backend.test.js — test automatici del backend (node --test test/)
// Saferpay, Brevo e Redis sono finti (test/mocks.js): nessun pagamento o email reale.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMocks, mockReq, mockRes, setEnv, REDIS } = require('./mocks');

const session = require('../api/session');
const membership = require('../api/membership');
const memberPay = require('./legacy-membership-pay'); // vecchio percorso con pagamento (ordini OAM-)
const ret = require('../api/return');
const notify = require('../api/notify');
const nlApi = require('../api/newsletter');
const brevo = require('../lib/brevo');
const secure = require('../lib/secure');

const MEMBER = {
    firstName: 'Anna', lastName: 'Muster', address: 'Bahnhofstrasse 1', postalCode: '6003', city: 'Luzern',
    country: 'CH', birthDate: '1958-04-23', email: 'anna@example.ch', phone: '+41 79 123 45 67', newsletter: true
};
const DONOR = { firstName: 'Bruno', lastName: 'Rossi', address: 'Via Roma 2', postalCode: '6900', city: 'Lugano', email: 'bruno@example.ch', phone: '+41 91 123 45 67', newsletter: false };

function memberBody(over) {
    return Object.assign({ lang: 'de', member: Object.assign({}, MEMBER), statutesAccepted: true, termsAccepted: true }, over || {});
}

async function call(handler, reqOpts) {
    const res = mockRes();
    await handler(mockReq(reqOpts), res);
    return res;
}

function returnQuery(redirectUrl) {
    // ReturnUrl passato a Saferpay -> query dell'indirizzo di ritorno
    return Object.fromEntries(new URL(redirectUrl).searchParams);
}

function lastInit(state) {
    const calls = state.saferpay.calls.filter((c) => c.path.endsWith('/Initialize'));
    return calls[calls.length - 1].body;
}

function pay(state, token, status = 'AUTHORIZED') {
    state.saferpay.tx[token].status = status;
}

test.beforeEach(() => brevo.resetCache());

// ---------------------------------------------------------------------------------------

test('membership GET: quota, anno associativo (dal 1 agosto) e statuti dalle variabili', async () => {
    setEnv({ STATUTEN_URL: 'https://cdn.example/statuten.pdf' });
    createMocks();
    const res = await call(membership, { method: 'GET', query: { lang: 'it' } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.fee, 100);
    assert.equal(res.body.currency, 'CHF');
    assert.match(res.body.year, /^\d{4}\/\d{2}$/);
    assert.equal(res.body.statutesUrl, 'https://cdn.example/statuten.pdf');
    assert.equal(membership.associationYear(new Date('2026-07-31T12:00:00Z')), '2025/26');
    assert.equal(membership.associationYear(new Date('2026-08-01T12:00:00Z')), '2026/27');
});

test('membership POST: controlli sui dati (telefono obbligatorio)', async () => {
    setEnv();
    createMocks();
    const cases = [
        [{ member: Object.assign({}, MEMBER, { email: 'x' }) }, 'INVALID_EMAIL'],
        [{ member: Object.assign({}, MEMBER, { birthDate: '1960-02-30' }) }, 'INVALID_BIRTHDATE'],
        [{ member: Object.assign({}, MEMBER, { birthDate: '2999-01-01' }) }, 'INVALID_BIRTHDATE'],
        [{ member: Object.assign({}, MEMBER, { country: 'XX' }) }, 'INVALID_COUNTRY'],
        [{ member: Object.assign({}, MEMBER, { phone: 'abc' }) }, 'INVALID_PHONE'],
        [{ member: Object.assign({}, MEMBER, { phone: '' }) }, 'MISSING_DETAILS'],
        [{ member: Object.assign({}, MEMBER, { city: ' ' }) }, 'MISSING_DETAILS'],
        [{ statutesAccepted: false }, 'STATUTES_NOT_ACCEPTED'],
        [{ termsAccepted: false }, 'TERMS_NOT_ACCEPTED'],
        [{ mention: { consent: true, name: ' ' } }, 'INVALID_MENTION']
    ];
    for (const [over, code] of cases) {
        const res = await call(membership, { body: memberBody(over) });
        assert.equal(res.statusCode, 400, code);
        assert.equal(res.body.code, code);
    }
});

test('richiesta di adesione: nessun pagamento, conferma + avviso + newsletter, bozza Gönner senza livello', async () => {
    setEnv(Object.assign({ STATUTEN_URL: 'https://cdn.example/statuten.pdf', WEBFLOW_API_TOKEN: 'wf-test' }, REDIS));
    const state = createMocks();
    const res = await call(membership, { body: memberBody({ lang: 'it', mention: { consent: true, name: 'Anna Muster' } }) });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.match(res.body.reference, /^OAA-\d{8}-[A-F0-9]{8}$/);
    assert.equal(state.saferpay.calls.length, 0, 'nessun pagamento');
    const person = state.brevo.emails.find((e) => e.tags.includes('oa-application'));
    const admin = state.brevo.emails.find((e) => e.tags.includes('oa-application-admin'));
    assert.match(person.subject, /richiesta di adesione/);
    assert.match(person.htmlContent, /polizza di versamento QR/);
    assert.match(person.htmlContent, /1° agosto al 31 luglio/);
    assert.match(person.htmlContent, /Anna Muster/);
    assert.equal(person.attachment[0].name, 'Statuten-Orchestra-Aurea.pdf');
    assert.match(admin.subject, /^Neue Mitgliedschaftsanfrage: Anna Muster/);
    assert.equal(admin.to[0].email, 'members@orchestra-aurea.ch');
    assert.equal(admin.sender.email, 'members@orchestra-aurea.ch');
    assert.equal(person.sender.email, 'members@orchestra-aurea.ch');
    assert.equal(person.replyTo.email, 'members@orchestra-aurea.ch');
    assert.match(admin.htmlContent, /QR-Einzahlungsschein/);
    assert.match(admin.htmlContent, /Mitglied bis/);
    assert.match(admin.htmlContent, /\+41 79 123 45 67/);
    assert.equal(state.webflow.items.length, 1);
    const item = state.webflow.items[0];
    assert.equal(item.isDraft, true);
    assert.equal(item.fieldData['rang-rank'], 0);
    assert.equal(item.fieldData['stufe-tier'], undefined);
    const appList = state.brevo.lists.find((l) => l.name === 'Mitgliedschaftsanfragen Orchestra Aurea');
    assert.ok(appList, 'lista richieste creata');
    const applicant = state.brevo.contacts.find((c) => c.listIds.includes(appList.id));
    assert.equal(applicant.attributes.TELEFON, '+41 79 123 45 67');
    assert.equal(applicant.attributes.ANFRAGE_REFERENZ, res.body.reference);
    assert.equal(applicant.emailBlacklisted, undefined);
    const nl = state.brevo.emails.find((e) => e.tags.includes('oa-newsletter-optin'));
    assert.ok(nl, 'conferma newsletter richiesta');
});

test('richiesta di adesione: campo trappola e limite di richieste', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const bot = await call(membership, { body: memberBody({ website: 'http://spam' }) });
    assert.equal(bot.statusCode, 200);
    assert.equal(state.brevo.emails.length, 0, 'bot: nessuna email');
    let last;
    for (let i = 0; i < 6; i++) last = await call(membership, { body: memberBody({ member: Object.assign({}, MEMBER, { email: `p${i}@example.ch` }) }) });
    assert.equal(last.statusCode, 429);
    assert.equal(last.body.code, 'RATE_LIMIT');
});

test('membership con database: notifica + ritorno quasi insieme -> un solo incasso, email una volta', async () => {
    setEnv(Object.assign({ STATUTEN_URL: 'https://cdn.example/statuten.pdf', MEMBERSHIP_FEE_CHF: '100' }, REDIS));
    const state = createMocks();

    const start = await call(memberPay, { body: memberBody({ lang: 'it', amount: 1 /* ignorato */ }) });
    assert.equal(start.statusCode, 200);
    assert.ok(start.body.redirectUrl.startsWith('https://test.saferpay.com/'));
    assert.equal(start.headers['set-cookie'], undefined, 'con il database nessun cookie');

    const init = lastInit(state);
    assert.equal(init.Payment.Amount.Value, '10000', 'importo deciso dal server');
    assert.equal(init.Payer.BillingAddress.CountryCode, 'CH');
    assert.equal(init.Payer.LanguageCode, 'it');
    assert.match(init.Payment.OrderId, /^OAM-\d{8}-[A-F0-9]{8}$/);
    assert.match(init.ReturnUrl.Url, /^https:\/\/spenden\.orchestra-aurea\.ch\/api\/return\?o=OAM-/);
    assert.match(init.Notification.SuccessNotifyUrl, /^https:\/\/spenden\.orchestra-aurea\.ch\/api\/notify\?o=OAM-/);
    assert.equal(init.RequestHeader.SpecVersion, '1.51');

    // dati personali cifrati nel database
    const stored = [...state.redis.data.keys()].find((k) => k.startsWith('order:'));
    assert.ok(stored);
    assert.ok(!state.redis.data.get(stored).v.includes('Muster'), 'nel database i dati sono cifrati');

    pay(state, 'tok1');
    const q = returnQuery(init.Notification.SuccessNotifyUrl);
    const [n, r] = await Promise.all([
        call(notify, { method: 'GET', query: q }),
        call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) })
    ]);
    assert.equal(n.statusCode, 200, 'notify ok');
    assert.equal(r.statusCode, 302);
    assert.equal(r.headers.location, 'https://neu.orchestra-aurea.ch/it/willkommen?status=success');

    const captures = state.saferpay.calls.filter((c) => c.path.endsWith('/Capture'));
    assert.ok(captures.length >= 1 && captures.length <= 2);
    assert.equal(state.saferpay.tx.tok1.status, 'CAPTURED');

    const toMember = state.brevo.emails.filter((e) => e.to[0].email === 'anna@example.ch' && e.tags.includes('oa-member'));
    const toAdmin = state.brevo.emails.filter((e) => e.to[0].email === 'info@orchestra-aurea.ch');
    const optIn = state.brevo.emails.filter((e) => e.tags.includes('oa-newsletter-optin'));
    assert.equal(toMember.length, 1, 'email al socio una volta');
    assert.equal(toAdmin.length, 1, 'email a info@ una volta');
    assert.equal(optIn.length, 1, 'conferma newsletter una volta');

    // contenuti
    assert.equal(toMember[0].sender.email, 'info@orchestra-aurea.ch');
    assert.match(toMember[0].subject, /Orchestra Aurea/);
    assert.match(toMember[0].htmlContent, /Gentile Anna Muster,/);
    assert.match(toMember[0].htmlContent, /CHF 100\.00/);
    assert.match(toMember[0].htmlContent, /23 aprile 1958/);
    assert.deepEqual(toMember[0].attachment, [{ url: 'https://cdn.example/statuten.pdf', name: 'Statuten-Orchestra-Aurea.pdf' }]);
    assert.equal(toAdmin[0].replyTo.email, 'anna@example.ch');
    assert.match(toAdmin[0].subject, /^Neues Mitglied: Anna Muster/);
    assert.match(toAdmin[0].htmlContent, /\+41 79 123 45 67/);
    assert.match(toAdmin[0].htmlContent, /TX1/);
    assert.match(toAdmin[0].htmlContent, /Italienisch/);
    assert.equal(optIn[0].sender.email, 'newsletter@orchestra-aurea.ch');

    // notifica ripetuta da Saferpay: nessun doppione
    const again = await call(notify, { method: 'GET', query: q });
    assert.equal(again.statusCode, 200);
    assert.equal(state.brevo.emails.length, 3);
});

test('notifica: firma sbagliata -> 400, ordine sconosciuto -> 200', async () => {
    setEnv(REDIS);
    createMocks();
    const bad = await call(notify, { method: 'GET', query: { o: 'OAM-20261030-ABCDEF12', s: 'x' } });
    assert.equal(bad.statusCode, 400);
    const unknown = await call(notify, { method: 'GET', query: { o: 'OAM-20261030-ABCDEF12', s: secure.sign('OAM-20261030-ABCDEF12') } });
    assert.equal(unknown.statusCode, 200);
});

test('notifica: Brevo giu\' -> 500 (Saferpay riprova), al nuovo tentativo partono solo le email mancanti', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const start = await call(memberPay, { body: memberBody({ member: Object.assign({}, MEMBER, { newsletter: false }) }) });
    assert.equal(start.statusCode, 200);
    const init = lastInit(state);
    pay(state, 'tok1');
    state.brevo.failEmails = 1; // la prima email fallisce
    const q = returnQuery(init.Notification.SuccessNotifyUrl);
    const first = await call(notify, { method: 'GET', query: q });
    assert.equal(first.statusCode, 500);
    assert.equal(state.brevo.emails.length, 1);
    const second = await call(notify, { method: 'GET', query: q });
    assert.equal(second.statusCode, 200);
    assert.equal(state.brevo.emails.length, 2, 'ora anche la seconda email e\' partita');
    const third = await call(notify, { method: 'GET', query: q });
    assert.equal(third.statusCode, 200);
    assert.equal(state.brevo.emails.length, 2, 'nessun doppione');
});

test('senza database: cookie di riserva, ritorno incassa e manda le email; nessuna notifica registrata', async () => {
    setEnv();
    const state = createMocks();
    const start = await call(memberPay, { body: memberBody({ lang: 'en' }) });
    assert.equal(start.statusCode, 200);
    const cookie = start.headers['set-cookie'][0];
    assert.match(cookie, /^oa_o_OAM-[^=]+=tok1~/);
    assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
    const init = lastInit(state);
    assert.equal(init.Notification, undefined);
    pay(state, 'tok1');
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url), headers: { cookie: cookie.split(';')[0] } });
    assert.equal(r.statusCode, 302);
    assert.equal(r.headers.location, 'https://neu.orchestra-aurea.ch/en/willkommen?status=success');
    assert.match(r.headers['set-cookie'][0], /Max-Age=0/);
    assert.equal(state.brevo.emails.length, 3);
    const m = state.brevo.emails.find((e) => e.tags.includes('oa-member'));
    assert.match(m.htmlContent, /Dear Anna Muster,/);
    assert.match(m.htmlContent, /reply to this email/);
    assert.equal(m.attachment, undefined, 'senza STATUTEN_URL nessun allegato');
});

test('pagamento annullato -> incomplete, nessuna email', async () => {
    setEnv(REDIS);
    const state = createMocks();
    await call(memberPay, { body: memberBody() });
    const init = lastInit(state);
    pay(state, 'tok1', 'ABORTED');
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.equal(r.headers.location, 'https://neu.orchestra-aurea.ch/de/willkommen?status=incomplete');
    assert.equal(state.brevo.emails.length, 0);
});

test('ritorno con firma alterata -> error', async () => {
    setEnv(REDIS);
    const state = createMocks();
    await call(memberPay, { body: memberBody() });
    const q = returnQuery(lastInit(state).ReturnUrl.Url);
    q.s = q.s.slice(0, -2) + 'xx';
    const r = await call(ret, { method: 'GET', query: q });
    assert.equal(r.headers.location, 'https://neu.orchestra-aurea.ch/de/willkommen?status=error');
});

test('donazione: livello ricalcolato, email al donatore e a info@, pagina Danke', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const start = await call(session, { body: { amount: 520, currency: 'CHF', membership: 'PULSE', lang: 'de', donor: DONOR, termsAccepted: true } });
    assert.equal(start.statusCode, 200);
    const init = lastInit(state);
    assert.equal(init.Payment.Amount.Value, '52000');
    assert.equal(init.Payment.Description, 'Orchestra Aurea Spende (FLOW)');
    assert.match(init.Payment.OrderId, /^OAD-/);
    pay(state, 'tok1');
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.equal(r.headers.location, 'https://neu.orchestra-aurea.ch/de/danke?status=success');
    const donor = state.brevo.emails.find((e) => e.tags.includes('oa-donation'));
    const admin = state.brevo.emails.find((e) => e.tags.includes('oa-donation-admin'));
    assert.match(donor.htmlContent, /Guten Tag Bruno Rossi/);
    assert.match(donor.htmlContent, /Förderstufe FLOW zugeordnet/);
    assert.match(donor.htmlContent, /Ihr Orchestra-Aurea-Team/);
    assert.match(donor.htmlContent, /CHF 520\.00/);
    assert.match(admin.subject, /^Neue Spende: CHF 520\.00 \(FLOW\) von Bruno Rossi/);
    assert.equal(state.brevo.emails.length, 2, 'niente newsletter se non richiesta');
    // la notifica arrivata dopo non manda altro
    await call(notify, { method: 'GET', query: returnQuery(init.Notification.SuccessNotifyUrl) });
    assert.equal(state.brevo.emails.length, 2);
});

test('donazione: controlli invariati (minimo, massimo, termini)', async () => {
    setEnv();
    createMocks();
    let res = await call(session, { body: { amount: 0.5, donor: DONOR, termsAccepted: true } });
    assert.equal(res.body.code, 'AMOUNT_TOO_LOW');
    res = await call(session, { body: { amount: 200000, donor: DONOR, termsAccepted: true } });
    assert.equal(res.body.code, 'AMOUNT_TOO_HIGH');
    assert.equal(res.body.max, 100000);
    res = await call(session, { body: { amount: 50, donor: DONOR, termsAccepted: false } });
    assert.equal(res.body.code, 'TERMS_NOT_ACCEPTED');
});

test('donazione: telefono obbligatorio e valido, menzione solo con nome', async () => {
    setEnv();
    createMocks();
    let res = await call(session, { body: { amount: 50, donor: Object.assign({}, DONOR, { phone: '' }), termsAccepted: true } });
    assert.equal(res.body.code, 'MISSING_DONOR');
    res = await call(session, { body: { amount: 50, donor: Object.assign({}, DONOR, { phone: 'abc' }), termsAccepted: true } });
    assert.equal(res.body.code, 'INVALID_PHONE');
    res = await call(session, { body: { amount: 150, donor: DONOR, termsAccepted: true, mention: { consent: true, name: '  ' } } });
    assert.equal(res.body.code, 'INVALID_MENTION');
    // ECHO: la menzione si ignora (nessun errore anche senza nome)
    res = await call(session, { body: { amount: 50, donor: DONOR, termsAccepted: true, mention: { consent: true } } });
    assert.equal(res.statusCode, 200);
});

test('donazione PULSE con menzione: bozza nella lista Gönner, messaggio e telefono nelle email', async () => {
    setEnv(Object.assign({ WEBFLOW_API_TOKEN: 'wf-test' }, REDIS));
    const state = createMocks();
    const start = await call(session, { body: {
        amount: 150, lang: 'it', donor: DONOR, termsAccepted: true,
        message: 'Bravi!\nContinuate così.', mention: { consent: true, name: 'Famiglia Rossi' }
    } });
    assert.equal(start.statusCode, 200);
    const init = lastInit(state);
    pay(state, 'tok1');
    await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.equal(state.webflow.items.length, 1);
    const item = state.webflow.items[0];
    assert.equal(item.isDraft, true);
    assert.equal(item.fieldData.name, 'Famiglia Rossi');
    assert.equal(item.fieldData['stufe-tier'], 'opt-pulse');
    assert.equal(item.fieldData['rang-rank'], 1);
    assert.equal(item.fieldData['nachname-surname'], 'Rossi');
    assert.match(item.fieldData['referenz-reference'], /^oa1-[0-9a-f]{32}$/);
    assert.ok(!JSON.stringify(item).includes('bruno@example.ch'), 'email mai nel CMS');
    assert.equal(item.cmsLocaleIds.length, 3);
    const donor = state.brevo.emails.find((e) => e.tags.includes('oa-donation'));
    const admin = state.brevo.emails.find((e) => e.tags.includes('oa-donation-admin'));
    assert.match(donor.htmlContent, /Famiglia Rossi/);
    assert.match(donor.htmlContent, /\+41 91 123 45 67/);
    assert.match(donor.htmlContent, /Bravi!<br>Continuate così\./);
    assert.match(admin.htmlContent, /Entwurf in der Gönner-Liste erstellt/);
    assert.match(admin.htmlContent, /Mitteilung/);
    assert.match(admin.htmlContent, /Telefon/);
    // lista Brevo dei donatori, separata dalla newsletter, senza riattivare i disiscritti
    const donorList = state.brevo.lists.find((l) => l.name === 'Spender Orchestra Aurea');
    assert.ok(donorList, 'lista donatori creata');
    const contact = state.brevo.contacts.find((c) => c.listIds.includes(donorList.id));
    assert.equal(contact.email, 'bruno@example.ch');
    assert.equal(contact.attributes.SPENDEN_STUFE, 'PULSE');
    assert.equal(contact.attributes.TELEFON, '+41 91 123 45 67');
    assert.match(contact.attributes.LETZTE_SPENDE, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(contact.emailBlacklisted, undefined);
    assert.ok(!state.brevo.lists.some((l) => l.name === 'Newsletter Orchestra Aurea'), 'nessuna iscrizione alla newsletter');
    // seconda donazione della stessa persona, livello piu' alto: aggiorna, non duplica
    const start2 = await call(session, { body: { amount: 600, lang: 'it', donor: DONOR, termsAccepted: true, mention: { consent: true, name: 'Altro nome' } } });
    assert.equal(start2.statusCode, 200);
    const init2 = lastInit(state);
    pay(state, 'tok2');
    await call(ret, { method: 'GET', query: returnQuery(init2.ReturnUrl.Url) });
    assert.equal(state.webflow.items.length, 1);
    assert.equal(item.fieldData['stufe-tier'], 'opt-flow');
    assert.equal(item.fieldData['rang-rank'], 2);
    assert.equal(item.fieldData.name, 'Famiglia Rossi', 'il nome gia\' controllato non si cambia');
});

test('donazione: errore di Webflow non blocca il pagamento, avviso chiede inserimento a mano', async () => {
    setEnv(Object.assign({ WEBFLOW_API_TOKEN: 'wf-test' }, REDIS));
    const state = createMocks();
    state.webflow.fail = true;
    await call(session, { body: { amount: 1200, lang: 'de', donor: DONOR, termsAccepted: true, mention: { consent: true, name: 'Bruno Rossi' } } });
    const init = lastInit(state);
    pay(state, 'tok1');
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.equal(r.headers.location, 'https://neu.orchestra-aurea.ch/de/danke?status=success');
    const admin = state.brevo.emails.find((e) => e.tags.includes('oa-donation-admin'));
    assert.match(admin.htmlContent, /von Hand eintragen/);
});

test('donazione senza consenso: nessuna chiamata a Webflow', async () => {
    setEnv(Object.assign({ WEBFLOW_API_TOKEN: 'wf-test' }, REDIS));
    const state = createMocks();
    await call(session, { body: { amount: 150, lang: 'de', donor: DONOR, termsAccepted: true } });
    const init = lastInit(state);
    pay(state, 'tok1');
    await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.equal(state.webflow.calls.length, 0);
    const admin = state.brevo.emails.find((e) => e.tags.includes('oa-donation-admin'));
    assert.match(admin.htmlContent, /möchte anonym bleiben/);
});

test('allegato statuti non scaricabile: l\'email parte comunque senza allegato', async () => {
    setEnv(Object.assign({ STATUTEN_URL: 'https://cdn.example/statuten.pdf' }, REDIS));
    const state = createMocks();
    state.brevo.rejectAttachments = true;
    await call(memberPay, { body: memberBody({ member: Object.assign({}, MEMBER, { newsletter: false }) }) });
    const init = lastInit(state);
    pay(state, 'tok1');
    await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    const m = state.brevo.emails.find((e) => e.tags.includes('oa-member'));
    assert.ok(m, 'email al socio partita');
    assert.equal(m.attachment, undefined);
    assert.match(m.htmlContent, /statuten\.pdf/);
});

test('newsletter dal footer: email di conferma, pagina di conferma, contatto in Brevo', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const res = await call(nlApi, { body: { email: 'carla@example.it', lang: 'it' } });
    assert.equal(res.statusCode, 200);
    assert.equal(state.brevo.emails.length, 1);
    const mail = state.brevo.emails[0];
    assert.equal(mail.sender.email, 'newsletter@orchestra-aurea.ch');
    assert.match(mail.subject, /newsletter/i);
    assert.equal(state.brevo.contacts.length, 0, 'prima della conferma nessun contatto');
    const link = mail.htmlContent.match(/href="(https:\/\/spenden\.orchestra-aurea\.ch\/api\/newsletter\?t=[^"]+)"/)[1].replace(/&amp;/g, '&');
    const t = decodeURIComponent(new URL(link).searchParams.get('t'));

    const page = await call(nlApi, { method: 'GET', query: { t } });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /Conferma l’iscrizione/);
    assert.match(page.body, /carla@example\.it/);
    assert.match(page.body, /method="post"/);
    assert.equal(state.brevo.contacts.length, 0, 'aprire il link non basta: serve il bottone');

    const done = await call(nlApi, { method: 'POST', body: { t } });
    assert.equal(done.statusCode, 200);
    assert.match(done.body, /Grazie!/);
    assert.equal(state.brevo.contacts.length, 1);
    const c = state.brevo.contacts[0];
    assert.equal(c.email, 'carla@example.it');
    assert.deepEqual(c.listIds, [100]);
    assert.equal(c.updateEnabled, true);
    assert.equal(c.emailBlacklisted, false);
    assert.equal(c.attributes.SPRACHE, 'it');
    assert.equal(state.brevo.lists[0].name, 'Newsletter Orchestra Aurea');
});

test('newsletter: nomi attributi localizzati (NOME/COGNOME) e lista da variabile', async () => {
    setEnv(Object.assign({ BREVO_NEWSLETTER_LIST_ID: '7' }, REDIS));
    const state = createMocks();
    const token = secure.signToken({ e: 'd@example.ch', f: 'Dora', l: 'Keller', lg: 'de', src: 'member' }, 3600);
    const done = await call(nlApi, { method: 'POST', body: { t: token } });
    assert.equal(done.statusCode, 200);
    const c = state.brevo.contacts[0];
    assert.deepEqual(c.listIds, [7]);
    assert.equal(c.attributes.NOME, 'Dora');
    assert.equal(c.attributes.COGNOME, 'Keller');
});

test('newsletter: token scaduto o falso, bot, limite richieste', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const expired = secure.signToken({ e: 'x@example.ch', lg: 'de' }, -10);
    let r = await call(nlApi, { method: 'GET', query: { t: expired } });
    assert.equal(r.statusCode, 400);
    assert.match(r.body, /Link ungültig/);
    r = await call(nlApi, { method: 'GET', query: { t: 'abc.def' } });
    assert.equal(r.statusCode, 400);
    r = await call(nlApi, { body: { email: 'bot@example.ch', website: 'http://spam' } });
    assert.equal(r.statusCode, 200);
    assert.equal(state.brevo.emails.length, 0, 'il bot non fa partire email');
    for (let i = 0; i < 3; i++) await call(nlApi, { body: { email: 'same@example.ch', lang: 'de' } });
    r = await call(nlApi, { body: { email: 'same@example.ch', lang: 'de' } });
    assert.equal(r.statusCode, 429);
    r = await call(nlApi, { body: { email: 'nope', lang: 'de' } });
    assert.equal(r.statusCode, 400);
});

test('database non raggiungibile all\'avvio: si ripiega sul cookie', async () => {
    setEnv(REDIS);
    const state = createMocks();
    state.redis.down = true;
    const start = await call(memberPay, { body: memberBody() });
    assert.equal(start.statusCode, 200);
    assert.match(start.headers['set-cookie'][0], /^oa_o_OAM-/);
});

test('database archiviato (non raggiungibile): cookie di riserva, incasso ed email partono una volta', async () => {
    setEnv(REDIS);
    const state = createMocks();
    state.redis.down = true;
    const start = await call(memberPay, { body: memberBody() });
    assert.equal(start.statusCode, 200);
    const cookie = start.headers['set-cookie'][0].split(';')[0];
    assert.match(cookie, /^oa_o_OAM-/);
    const init = lastInit(state);
    pay(state, 'tok1');
    // la notifica non trova l'ordine (database giu'): 500, Saferpay riprovera'; nessuna email
    const n = await call(notify, { method: 'GET', query: Object.fromEntries(new URL(init.Notification.SuccessNotifyUrl).searchParams) });
    assert.equal(n.statusCode, 500);
    assert.equal(state.brevo.emails.length, 0);
    // il ritorno del browser usa il cookie: incassa e manda le email senza il controllo doppioni
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url), headers: { cookie } });
    assert.equal(r.statusCode, 302);
    assert.match(r.headers.location, /status=success$/);
    assert.equal(state.brevo.emails.length, 3, 'conferma socio, avviso, newsletter');
    assert.equal(state.saferpay.tx.tok1.status, 'CAPTURED');
    // una nuova notifica non manda niente in piu'
    await call(notify, { method: 'GET', query: Object.fromEntries(new URL(init.Notification.SuccessNotifyUrl).searchParams) });
    assert.equal(state.brevo.emails.length, 3);
});

test('keepalive: senza CRON_SECRET non fa nulla, con CRON_SECRET risponde solo a Vercel', async () => {
    const keepalive = require('../api/keepalive');
    setEnv(REDIS);
    const state = createMocks();
    const off = await call(keepalive, { method: 'GET' });
    assert.equal(off.statusCode, 503);
    assert.equal(state.redis.calls.length, 0, 'nessun accesso al database');
    process.env.CRON_SECRET = 'segreto';
    const no = await call(keepalive, { method: 'GET' });
    assert.equal(no.statusCode, 401);
    const yes = await call(keepalive, { method: 'GET', headers: { authorization: 'Bearer segreto' } });
    assert.equal(yes.statusCode, 200);
    delete process.env.CRON_SECRET;
});

test('CORS: solo le origini configurate', async () => {
    setEnv();
    createMocks();
    const ok = await call(membership, { method: 'OPTIONS' });
    assert.equal(ok.statusCode, 204);
    assert.equal(ok.headers['access-control-allow-origin'], 'https://neu.orchestra-aurea.ch');
    assert.equal(ok.headers['access-control-allow-credentials'], 'true');
    const other = await call(membership, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
    assert.equal(other.headers['access-control-allow-origin'], undefined);
});

test('pagina Willkommen: MEMBER_RETURN_PAGE_URL esplicita e ricavata', async () => {
    const config = require('../lib/config');
    setEnv({ RETURN_PAGE_URL: 'https://www.orchestra-aurea.ch/{lang}/danke' });
    assert.equal(config.memberReturnPageUrl(), 'https://www.orchestra-aurea.ch/{lang}/willkommen');
    setEnv({ RETURN_PAGE_URL: 'https://x.vercel.app/test-danke.html?lang={lang}' });
    assert.equal(config.memberReturnPageUrl(), 'https://x.vercel.app/test-danke.html?lang={lang}');
    setEnv({ MEMBER_RETURN_PAGE_URL: 'https://a.b/{lang}/w' });
    assert.equal(config.memberReturnPageUrl(), 'https://a.b/{lang}/w');
    assert.equal(config.siteUrl(), 'https://neu.orchestra-aurea.ch');
});

test('cifratura: senza OA_SECRET la chiave si ricava dalla password Saferpay', async () => {
    setEnv();
    delete process.env.OA_SECRET;
    const enc = secure.encrypt({ a: 1 });
    assert.deepEqual(secure.decrypt(enc), { a: 1 });
    assert.equal(secure.decrypt(enc.slice(0, -3) + 'AAA'), null);
});

// ---- Revisione tecnica 08.12.2026 -------------------------------------------------------

async function startDonation(state, over) {
    const body = Object.assign({ amount: 520, currency: 'CHF', lang: 'de', donor: DONOR, termsAccepted: true }, over || {});
    const res = await call(session, { body });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return lastInit(state);
}

test('importo diverso da quello dell\'ordine: nessun incasso, nessuna conferma, avviso a info@ (una volta)', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const init = await startDonation(state);
    pay(state, 'tok1');
    state.saferpay.tx.tok1.amount = '100'; // CHF 1.00 invece di 520.00
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.equal(r.headers.location, 'https://neu.orchestra-aurea.ch/de/danke?status=error');
    assert.equal(state.saferpay.tx.tok1.status, 'AUTHORIZED', 'nessuna Capture');
    assert.equal(state.saferpay.calls.filter((c) => c.path.endsWith('/Capture')).length, 0);
    assert.equal(state.brevo.emails.length, 1);
    assert.match(state.brevo.emails[0].subject, /^ACHTUNG/);
    assert.equal(state.brevo.emails[0].to[0].email, 'info@orchestra-aurea.ch');
    const n = await call(notify, { method: 'GET', query: returnQuery(init.Notification.SuccessNotifyUrl) });
    assert.equal(n.statusCode, 200, 'Saferpay non deve riprovare');
    assert.equal(state.brevo.emails.length, 1, 'nessun secondo avviso');
});

test('valuta diversa: nessun incasso', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const init = await startDonation(state);
    pay(state, 'tok1');
    state.saferpay.tx.tok1.currency = 'EUR';
    await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.equal(state.saferpay.tx.tok1.status, 'AUTHORIZED');
});

test('Capture fallita e transazione ancora AUTHORIZED: notifica 500, al nuovo tentativo incassa e conferma', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const init = await startDonation(state);
    pay(state, 'tok1');
    state.saferpay.failNext['/Payment/v1/Transaction/Capture'] = { status: 400, body: { ErrorName: 'GENERAL_ERROR', Behavior: 'DO_NOT_RETRY' } };
    const q = returnQuery(init.Notification.SuccessNotifyUrl);
    const first = await call(notify, { method: 'GET', query: q });
    assert.equal(first.statusCode, 500);
    assert.equal(state.brevo.emails.length, 0, 'nessuna conferma prima dell\'incasso');
    const second = await call(notify, { method: 'GET', query: q });
    assert.equal(second.statusCode, 200);
    assert.equal(state.saferpay.tx.tok1.status, 'CAPTURED');
    assert.equal(state.brevo.emails.length, 2);
});

test('errore di rete verso Saferpay: stessa richiesta ripetuta con lo stesso RequestId', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const init = await startDonation(state);
    pay(state, 'tok1');
    state.saferpay.failNext['/Payment/v1/PaymentPage/Assert'] = { network: true, times: 1 };
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.match(r.headers.location, /status=success$/);
    const asserts = state.saferpay.calls.filter((c) => c.path.endsWith('/Assert'));
    assert.equal(asserts.length, 2);
    assert.equal(asserts[0].body.RequestHeader.RequestId, asserts[1].body.RequestHeader.RequestId);
    assert.deepEqual(asserts.map((c) => c.body.RequestHeader.RetryIndicator), [0, 1]);
});

test('stato PENDING: nessuna conferma, un avviso a info@', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const init = await startDonation(state);
    pay(state, 'tok1', 'PENDING');
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.match(r.headers.location, /status=incomplete$/);
    assert.equal(state.brevo.emails.length, 1);
    assert.match(state.brevo.emails[0].subject, /PENDING/);
    await call(notify, { method: 'GET', query: returnQuery(init.Notification.SuccessNotifyUrl) });
    assert.equal(state.brevo.emails.length, 1);
});

test('email in corso in un\'altra chiamata (blocco attivo): la notifica chiede di riprovare, poi parte una volta', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const init = await startDonation(state);
    const orderId = init.Payment.OrderId;
    pay(state, 'tok1');
    state.redis.data.set(`lock:person:${orderId}`, { v: '1', exp: Date.now() + 60000 });
    const q = returnQuery(init.Notification.SuccessNotifyUrl);
    const first = await call(notify, { method: 'GET', query: q });
    assert.equal(first.statusCode, 500);
    assert.equal(state.brevo.emails.filter((e) => e.tags.includes('oa-donation')).length, 0);
    state.redis.data.delete(`lock:person:${orderId}`); // blocco scaduto (chiamata interrotta)
    const second = await call(notify, { method: 'GET', query: q });
    assert.equal(second.statusCode, 200);
    assert.equal(state.brevo.emails.filter((e) => e.tags.includes('oa-donation')).length, 1);
});

test('ordine con token non coerente con i dati cifrati: error, nessun incasso', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const init = await startDonation(state);
    const key = `order:${init.Payment.OrderId}`;
    const rec = JSON.parse(state.redis.data.get(key).v);
    state.saferpay.tx.tok9 = { id: 'TX9', status: 'AUTHORIZED', amount: '52000', orderId: init.Payment.OrderId };
    rec.token = 'tok9';
    state.redis.data.get(key).v = JSON.stringify(rec);
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.match(r.headers.location, /status=error$/);
    assert.equal(state.saferpay.tx.tok9.status, 'AUTHORIZED');
});

test('donazione: paese dal form (default CH), controllato e passato a Saferpay', async () => {
    setEnv(REDIS);
    const state = createMocks();
    let init = await startDonation(state);
    assert.equal(init.Payer.BillingAddress.CountryCode, 'CH');
    init = await startDonation(state, { donor: Object.assign({}, DONOR, { country: 'de' }) });
    assert.equal(init.Payer.BillingAddress.CountryCode, 'DE');
    const bad = await call(session, { body: { amount: 50, donor: Object.assign({}, DONOR, { country: 'XX' }), termsAccepted: true } });
    assert.equal(bad.body.code, 'INVALID_COUNTRY');
});

test('donazione: limite di avvii per indirizzo IP, origine non autorizzata rifiutata', async () => {
    setEnv(REDIS);
    const state = createMocks();
    for (let i = 0; i < 10; i++) await startDonation(state, { donor: Object.assign({}, DONOR, { email: `d${i}@example.ch` }) });
    const over = await call(session, { body: { amount: 50, donor: DONOR, termsAccepted: true } });
    assert.equal(over.statusCode, 429);
    const evil = await call(session, { body: { amount: 50, donor: DONOR, termsAccepted: true }, headers: { origin: 'https://evil.example', 'x-forwarded-for': '198.51.100.1' } });
    assert.equal(evil.statusCode, 403);
    // il contatore nasce con la scadenza
    const rl = [...state.redis.data.entries()].find(([k]) => k.startsWith('rl:pay:ip:'));
    assert.ok(rl[1].exp > Date.now());
});

test('indirizzi di ritorno e notifica: sempre BACKEND_URL, mai dalle intestazioni della richiesta', async () => {
    setEnv(REDIS);
    const state = createMocks();
    await call(session, { body: { amount: 50, donor: DONOR, termsAccepted: true }, headers: { 'x-forwarded-host': 'evil.example', host: 'evil.example' } });
    const init = lastInit(state);
    assert.match(init.ReturnUrl.Url, /^https:\/\/spenden\.orchestra-aurea\.ch\/api\/return\?/);
    assert.match(init.Notification.SuccessNotifyUrl, /^https:\/\/spenden\.orchestra-aurea\.ch\/api\/notify\?/);
});

test('newsletter: link cifrato (email non leggibile), utilizzabile una volta, senza Referer, consenso registrato', async () => {
    setEnv(REDIS);
    const state = createMocks();
    await call(nlApi, { body: { email: ' Carla@Example.it ', lang: 'it' } });
    const mail = state.brevo.emails[0];
    const link = mail.htmlContent.match(/href="(https:\/\/spenden\.orchestra-aurea\.ch\/api\/newsletter\?t=[^"]+)"/)[1].replace(/&amp;/g, '&');
    const t = decodeURIComponent(new URL(link).searchParams.get('t'));
    assert.match(t, /^v2\./);
    assert.ok(!Buffer.from(t.slice(3), 'base64url').toString('latin1').includes('carla'), 'email non in chiaro');
    const page = await call(nlApi, { method: 'GET', query: { t } });
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    // il bottone della pagina di conferma: con no-referrer il browser manda Origin: null
    const done = await call(nlApi, { method: 'POST', body: { t }, headers: { origin: 'null' } });
    assert.equal(done.statusCode, 200);
    assert.equal(state.brevo.contacts[0].email, 'carla@example.it');
    assert.match(state.brevo.contacts[0].attributes.NL_OPTIN_DATUM, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(state.brevo.contacts[0].attributes.NL_QUELLE, 'footer');
    const again = await call(nlApi, { method: 'POST', body: { t } });
    assert.equal(again.statusCode, 200);
    const subscribeCalls = state.brevo.calls.filter((c) => c.method === 'POST' && c.path === '/contacts');
    assert.equal(subscribeCalls.length, 1, 'il secondo clic non riscrive il contatto');
    const evil = await call(nlApi, { method: 'POST', body: { email: 'x@example.ch' }, headers: { origin: 'https://evil.example' } });
    assert.equal(evil.statusCode, 403);
});

test('Brevo: un contatto esistente non viene sovrascritto dai dati di un form, i campi vuoti si completano', async () => {
    setEnv(REDIS);
    const state = createMocks();
    state.brevo.contacts.push({ email: 'bruno@example.ch', attributes: { NOME: 'Bruno', COGNOME: '', TELEFON: '+41 91 000 00 00' }, listIds: [5] });
    const init = await startDonation(state, { donor: Object.assign({}, DONOR, { firstName: 'Falso', phone: '+41 79 999 99 99' }) });
    pay(state, 'tok1');
    const r = await call(ret, { method: 'GET', query: returnQuery(init.ReturnUrl.Url) });
    assert.match(r.headers.location, /status=success$/);
    const c = state.brevo.contacts.find((x) => x.email === 'bruno@example.ch');
    assert.equal(c.attributes.NOME, 'Bruno');
    assert.equal(c.attributes.TELEFON, '+41 91 000 00 00');
    assert.equal(c.attributes.COGNOME, 'Rossi', 'campo vuoto completato');
    assert.equal(c.attributes.SPRACHE, 'de', 'attributo mancante completato');
    assert.equal(c.attributes.SPENDEN_STUFE, 'FLOW', 'livello dell\'ultima donazione aggiornato');
    assert.equal(c.listIds.length, 2, 'aggiunto alla lista donatori');
});

test('richiesta di adesione ripetuta entro 30 minuti: stessa referenza, nessun nuovo invio', async () => {
    setEnv(REDIS);
    const state = createMocks();
    const a = await call(membership, { body: memberBody() });
    const n = state.brevo.emails.length;
    const b = await call(membership, { body: memberBody() });
    assert.equal(b.statusCode, 200);
    assert.equal(b.body.reference, a.body.reference);
    assert.equal(state.brevo.emails.length, n);
});

test('richiesta di adesione: se l\'avviso all\'associazione fallisce si puo\' riprovare subito', async () => {
    setEnv(REDIS);
    const state = createMocks();
    state.brevo.failEmails = 1; // avviso all'associazione: errore temporaneo
    const a = await call(membership, { body: memberBody() });
    assert.equal(a.statusCode, 502);
    const b = await call(membership, { body: memberBody() });
    assert.equal(b.statusCode, 200);
    assert.ok(state.brevo.emails.some((e) => e.tags.includes('oa-application-admin')));
});

test('CORS: senza ALLOWED_ORIGIN nessun sito autorizzato (niente *)', async () => {
    setEnv({ ALLOWED_ORIGIN: '' });
    createMocks();
    const r = await call(membership, { method: 'OPTIONS' });
    assert.equal(r.headers['access-control-allow-origin'], undefined);
});
