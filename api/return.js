// api/return.js — Saferpay riporta qui il browser dopo il pagamento.
//
// L'indirizzo contiene l'id dell'ordine firmato (?o=...&s=...), come consiglia Saferpay
// (niente sessione via cookie per riconoscere chi torna). Il token Saferpay si ritrova nel
// database (o, se il database non c'e', nel cookie di riserva).
// Poi: Assert, Capture se serve, email (se la notifica non le ha gia' mandate), e redirect a
//   donazioni -> RETURN_PAGE_URL          (pagina "Danke")
//   soci      -> MEMBER_RETURN_PAGE_URL   (pagina "Willkommen")
// con ?status=success|incomplete|error.

const secure = require('../lib/secure');
const orders = require('../lib/orders');
const { redirect, query } = require('../lib/http');

module.exports = async (req, res) => {
    const q = query(req);
    const orderId = String(q.o || '');
    const sig = String(q.s || '');

    const type = orders.typeFromOrderId(orderId);
    if (!orders.isOrderId(orderId) || !secure.verify(orderId, sig)) {
        console.warn('Return: id ordine o firma non validi', orderId);
        redirect(res, orders.landingUrl(type, 'de', 'error'));
        return;
    }

    const clear = [orders.clearCookie(orderId)];
    let record = null;
    try {
        record = await orders.loadOrder(orderId, req);
    } catch (err) {
        console.error('Return: lettura ordine fallita', err.message);
    }
    if (!record) {
        console.error(`Return: ordine ${orderId} non trovato (database e cookie)`);
        redirect(res, orders.landingUrl(type, 'de', 'error'), clear);
        return;
    }

    const result = await orders.finalizeOrder({ orderId, record, req, source: 'return' });
    const lang = result.ctx ? result.ctx.lang : 'de';
    console.log(`Return ${orderId}: ${result.status}`);
    redirect(res, orders.landingUrl(type, lang, result.status), clear);
};
