// lib/mails.js — testi e impaginazione delle email (DE / EN / IT).
//
// Email ai soci e ai donatori: nella lingua del sito da cui hanno pagato.
// Email all'associazione (info@): sempre in tedesco, con tutti i dati.
// Impaginazione semplice a tabelle (compatibile con Outlook), testo minimo 16px.

const config = require('./config');

const LOCALES = { de: 'de-CH', en: 'en-GB', it: 'it-CH' };
const COLORS = { bg: '#f9f5ec', card: '#ffffff', ink: '#1c1a17', gold: '#8a6a2a', line: '#ebddc1' };
const FONT = 'Helvetica, Arial, sans-serif';

// ---- Formati ----------------------------------------------------------------------

function esc(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function money(amount) {
    return 'CHF ' + new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

function longDate(date, lang) {
    return new Intl.DateTimeFormat(LOCALES[lang] || 'de-CH', {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Zurich'
    }).format(date);
}

function dateTime(date) {
    return new Intl.DateTimeFormat('de-CH', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich'
    }).format(date) + ' Uhr';
}

function birthDate(iso, lang) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return '';
    return new Intl.DateTimeFormat(LOCALES[lang] || 'de-CH', {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
    }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

function countryName(code, lang) {
    try {
        return new Intl.DisplayNames([LOCALES[lang] || 'de-CH'], { type: 'region' }).of(code) || code;
    } catch (e) {
        return code;
    }
}

function fullName(p) {
    return [p.firstName, p.lastName].filter(Boolean).join(' ');
}

function addressLines(p, lang) {
    const lines = [p.address, [p.postalCode, p.city].filter(Boolean).join(' ')];
    if (p.country) lines.push(countryName(p.country, lang));
    return lines.filter(Boolean);
}

function paymentMethod(tx) {
    const means = tx && tx.PaymentMeans;
    return (means && means.Brand && (means.Brand.Name || means.Brand.PaymentMethod)) || '';
}

// ---- Testi ------------------------------------------------------------------------

const T = {
    de: {
        greeting: (name) => `Guten Tag ${name}`,
        greetingAnon: 'Guten Tag',
        regards: 'Freundliche Grüsse',
        application: {
            subject: 'Ihre Anmeldung beim Verein Orchestra Aurea',
            thanks: 'Vielen Dank für Ihre Anmeldung! Wir freuen uns über Ihr Interesse am Verein Orchestra Aurea.',
            next: (fee, year) => `Der Vorstand prüft Ihre Anmeldung. Nach der Aufnahme erhalten Sie per Post die Rechnung über den Jahresbeitrag von ${fee} für das Vereinsjahr ${year} mit QR-Einzahlungsschein. Mit der Zahlung werden Sie Mitglied. Das Vereinsjahr dauert vom 1. August bis 31. Juli.`,
            mention: (n) => `Sie haben zugestimmt, auf unserer Website als Vereinsmitglied genannt zu werden, als «${n}». Der Eintrag erscheint nach Ihrer Aufnahme. Wenn Sie Ihre Zustimmung widerrufen möchten, antworten Sie einfach auf diese E-Mail.`,
            reference: 'Anmeldung'
        },
        member: {
            subject: 'Willkommen im Verein Orchestra Aurea',
            welcome: (year) => `Herzlich willkommen im Verein Orchestra Aurea! Wir haben Ihren Jahresbeitrag ${year} erhalten. Damit sind Sie Mitglied des Vereins.`,
            benefits: 'Als Mitglied werden Sie zur jährlichen Mitgliederversammlung eingeladen, bestimmen über die Entwicklung des Vereins mit und erfahren als Erste von unseren Projekten.',
            statutesAttached: 'Im Anhang finden Sie die Statuten des Vereins.',
            statutesLink: 'Statuten herunterladen (PDF)',
            statutesOnRequest: 'Die Statuten des Vereins senden wir Ihnen gerne zu: Antworten Sie einfach auf diese E-Mail.',
            correction: 'Stimmt etwas nicht? Antworten Sie einfach auf diese E-Mail, wir korrigieren es gerne.',
            signature: 'Ihr Orchestra-Aurea-Team'
        },
        donation: {
            subject: 'Vielen Dank für Ihre Spende',
            thanks: 'Herzlichen Dank für Ihre Spende an Orchestra Aurea. Wir freuen uns über Ihre Unterstützung und danken Ihnen für Ihr Interesse an unserer Arbeit.',
            tierText: (tier) => `Ihre Spende ist der Förderstufe ${tier} zugeordnet. Informationen dazu finden Sie auf unserer Website:`,
            echoText: 'Ihre Spende ist der Förderstufe ECHO zugeordnet.',
            tierLink: 'Förderstufen ansehen',
            mention: (n) => `Sie haben zugestimmt, auf unserer Website als Gönnerin oder Gönner genannt zu werden, als «${n}». Wir veröffentlichen den Eintrag nach einer kurzen Prüfung. Wenn Sie Ihre Zustimmung widerrufen möchten, antworten Sie einfach auf diese E-Mail.`,
            message: 'Ihre Mitteilung',
            keep: 'Diese E-Mail dient als Bestätigung Ihrer Zahlung. Bei Fragen antworten Sie einfach auf diese E-Mail.',
            signature: 'Ihr Orchestra-Aurea-Team'
        },
        labels: {
            details: 'Ihre Angaben', payment: 'Zahlung', name: 'Name', address: 'Adresse', birthDate: 'Geburtsdatum',
            email: 'E-Mail', phone: 'Telefon', fee: (y) => `Jahresbeitrag ${y}`, amount: 'Betrag', tier: 'Stufe',
            date: 'Datum', method: 'Zahlungsart', reference: 'Referenz'
        },
        newsletter: {
            subject: 'Bitte bestätigen Sie Ihre Newsletter-Anmeldung',
            intro: 'Vielen Dank für Ihr Interesse am Newsletter von Orchestra Aurea. Bitte klicken Sie unten, um Ihre Anmeldung zu bestätigen.',
            button: 'Anmeldung bestätigen',
            validity: 'Der Link ist 7 Tage gültig. Falls Sie sich nicht angemeldet haben, ignorieren Sie diese E-Mail einfach: Sie erhalten dann keine weiteren Nachrichten von uns.',
            fallback: 'Funktioniert der Button nicht? Kopieren Sie diesen Link in Ihren Browser:',
            signature: 'Ihr Orchestra-Aurea-Team'
        },
        pages: {
            confirmTitle: 'Newsletter-Anmeldung bestätigen',
            confirmText: (email) => `Bitte bestätigen Sie, dass Sie den Newsletter von Orchestra Aurea an ${email} erhalten möchten.`,
            confirmButton: 'Anmeldung bestätigen',
            doneTitle: 'Vielen Dank!',
            doneText: 'Ihre Anmeldung ist bestätigt. Sie erhalten ab jetzt den Newsletter von Orchestra Aurea.',
            invalidTitle: 'Link ungültig',
            invalidText: 'Dieser Link ist ungültig oder abgelaufen. Bitte melden Sie sich auf unserer Website erneut an.',
            errorTitle: 'Etwas ist schiefgelaufen',
            errorText: 'Ihre Anmeldung konnte nicht bestätigt werden. Bitte versuchen Sie es später erneut.',
            toSite: 'Zur Website'
        }
    },
    en: {
        greeting: (name) => `Dear ${name},`,
        greetingAnon: 'Hello,',
        regards: 'Kind regards,',
        application: {
            subject: 'Your application to the Orchestra Aurea association',
            thanks: 'Thank you for your application! We are delighted by your interest in the Orchestra Aurea association.',
            next: (fee, year) => `The board will review your application. Once you are admitted, you will receive by post the invoice for the annual fee of ${fee} for the association year ${year}, with a QR payment slip. Your membership begins with the payment. The association year runs from 1 August to 31 July.`,
            mention: (n) => `You agreed to be listed on our website as a member of the association, as «${n}». The entry will appear after your admission. If you wish to withdraw your consent, simply reply to this email.`,
            reference: 'Application'
        },
        member: {
            subject: 'Welcome to the Orchestra Aurea association',
            welcome: (year) => `Welcome to the Orchestra Aurea association! We have received your annual membership fee for ${year}, and you are now a member of the association.`,
            benefits: 'As a member, you are invited to the annual general meeting, have a say in the association’s development and are the first to hear about our projects.',
            statutesAttached: 'Please find the Articles of Association attached.',
            statutesLink: 'Download the Articles of Association (PDF)',
            statutesOnRequest: 'We will gladly send you the Articles of Association: simply reply to this email.',
            correction: 'Is something incorrect? Simply reply to this email and we will correct it.',
            signature: 'The Orchestra Aurea team'
        },
        donation: {
            subject: 'Thank you for your donation',
            thanks: 'Thank you for your donation to Orchestra Aurea. We appreciate your support and your interest in our work.',
            tierText: (tier) => `Your donation falls within the ${tier} support tier. Further information is available on our website:`,
            echoText: 'Your donation falls within the ECHO support tier.',
            tierLink: 'Support tiers',
            mention: (n) => `You agreed to be listed on our website as a supporter, as «${n}». We will publish the entry after a short review. If you wish to withdraw your consent, simply reply to this email.`,
            message: 'Your message',
            keep: 'This email serves as confirmation of your payment. If you have any questions, simply reply to this email.',
            signature: 'The Orchestra Aurea team'
        },
        labels: {
            details: 'Your details', payment: 'Payment', name: 'Name', address: 'Address', birthDate: 'Date of birth',
            email: 'Email', phone: 'Phone', fee: (y) => `Annual fee ${y}`, amount: 'Amount', tier: 'Tier',
            date: 'Date', method: 'Payment method', reference: 'Reference'
        },
        newsletter: {
            subject: 'Please confirm your newsletter subscription',
            intro: 'Thank you for your interest in the Orchestra Aurea newsletter. Please click below to confirm your subscription.',
            button: 'Confirm subscription',
            validity: 'The link is valid for 7 days. If you did not sign up, simply ignore this email: you will not receive any further messages from us.',
            fallback: 'If the button does not work, copy this link into your browser:',
            signature: 'The Orchestra Aurea team'
        },
        pages: {
            confirmTitle: 'Confirm your newsletter subscription',
            confirmText: (email) => `Please confirm your subscription to the Orchestra Aurea newsletter at ${email}.`,
            confirmButton: 'Confirm subscription',
            doneTitle: 'Thank you!',
            doneText: 'Your subscription is confirmed. You will now receive the Orchestra Aurea newsletter.',
            invalidTitle: 'Invalid link',
            invalidText: 'This link is invalid or has expired. Please sign up again on our website.',
            errorTitle: 'Something went wrong',
            errorText: 'Your subscription could not be confirmed. Please try again later.',
            toSite: 'Go to the website'
        }
    },
    it: {
        greeting: (name) => `Gentile ${name},`,
        greetingAnon: 'Buongiorno,',
        regards: 'Cordiali saluti',
        application: {
            subject: 'La Sua richiesta di adesione all’associazione Orchestra Aurea',
            thanks: 'La ringraziamo per la Sua richiesta di adesione. Siamo lieti del Suo interesse per l’associazione Orchestra Aurea.',
            next: (fee, year) => `Il comitato direttivo esaminerà la Sua richiesta. Dopo l’ammissione riceverà per posta la fattura della quota annuale di ${fee} per l’anno associativo ${year}, con la polizza di versamento QR. Con il pagamento entra a far parte dell’associazione. L’anno associativo va dal 1° agosto al 31 luglio.`,
            mention: (n) => `Ha accettato che il Suo nome sia citato sul nostro sito come membro dell’associazione, come «${n}». Il nome comparirà dopo l’ammissione. Se desidera revocare il consenso, risponda semplicemente a questa email.`,
            reference: 'Richiesta'
        },
        member: {
            subject: 'Iscrizione all’associazione Orchestra Aurea confermata',
            welcome: (year) => `Le diamo il benvenuto nell’associazione Orchestra Aurea! Abbiamo ricevuto la Sua quota annuale ${year}: da questo momento fa parte dell’associazione.`,
            benefits: 'Riceverà l’invito all’assemblea annuale dei soci, potrà partecipare alle decisioni sullo sviluppo dell’associazione e conoscerà in anteprima i nostri progetti.',
            statutesAttached: 'In allegato trova lo statuto dell’associazione.',
            statutesLink: 'Scarichi lo statuto (PDF)',
            statutesOnRequest: 'Saremo lieti di inviarLe lo statuto dell’associazione: basta rispondere a questa email.',
            correction: 'Qualcosa non è corretto? Risponda semplicemente a questa email e lo correggeremo.',
            signature: 'Il team di Orchestra Aurea'
        },
        donation: {
            subject: 'Grazie per la Sua donazione',
            thanks: 'La ringraziamo per la Sua donazione a Orchestra Aurea. Apprezziamo il Suo sostegno e La ringraziamo per l’interesse verso la nostra attività.',
            tierText: (tier) => `La Sua donazione rientra nel livello di sostegno ${tier}. Trova maggiori informazioni sul nostro sito:`,
            echoText: 'La Sua donazione rientra nel livello di sostegno ECHO.',
            tierLink: 'Livelli di sostegno',
            mention: (n) => `Ha accettato che il Suo nome sia citato sul nostro sito tra le sostenitrici e i sostenitori, come «${n}». Pubblicheremo il nome dopo una breve verifica. Se desidera revocare il consenso, risponda semplicemente a questa email.`,
            message: 'Il Suo messaggio',
            keep: 'Questa email vale come conferma del Suo pagamento. Per qualsiasi domanda, risponda semplicemente a questa email.',
            signature: 'Il team di Orchestra Aurea'
        },
        labels: {
            details: 'I Suoi dati', payment: 'Pagamento', name: 'Nome', address: 'Indirizzo', birthDate: 'Data di nascita',
            email: 'Email', phone: 'Telefono', fee: (y) => `Quota annuale ${y}`, amount: 'Importo', tier: 'Livello',
            date: 'Data', method: 'Metodo di pagamento', reference: 'Riferimento'
        },
        newsletter: {
            subject: 'Confermi la Sua iscrizione alla newsletter',
            intro: 'La ringraziamo per l’interesse verso la newsletter di Orchestra Aurea. Per confermare la Sua iscrizione, clicchi qui sotto.',
            button: 'Confermi l’iscrizione',
            validity: 'Il link è valido 7 giorni. Se non ha richiesto l’iscrizione, ignori semplicemente questa email: non riceverà altri messaggi da noi.',
            fallback: 'Se il pulsante non funziona, copi questo link nel browser:',
            signature: 'Il team di Orchestra Aurea'
        },
        pages: {
            confirmTitle: 'Conferma l’iscrizione alla newsletter',
            confirmText: (email) => `Conferma che desideri ricevere la newsletter di Orchestra Aurea all’indirizzo ${email}.`,
            confirmButton: 'Conferma l’iscrizione',
            doneTitle: 'Grazie!',
            doneText: 'La tua iscrizione è confermata. Da ora riceverai la newsletter di Orchestra Aurea.',
            invalidTitle: 'Link non valido',
            invalidText: 'Questo link non è valido o è scaduto. Iscriviti di nuovo sul nostro sito.',
            errorTitle: 'Qualcosa è andato storto',
            errorText: 'Non è stato possibile confermare l’iscrizione. Riprova più tardi.',
            toSite: 'Vai al sito'
        }
    }
};

function texts(lang) {
    return T[config.normalizeLang(lang)];
}

// ---- Impaginazione HTML ------------------------------------------------------------

function p(text, extra) {
    return `<p style="margin:0 0 16px;font-family:${FONT};font-size:16px;line-height:1.55;color:${COLORS.ink};${extra || ''}">${text}</p>`;
}

function link(href, label) {
    return `<a href="${esc(href)}" style="color:${COLORS.gold};text-decoration:underline;">${esc(label)}</a>`;
}

function button(href, label) {
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr>` +
        `<td style="border-radius:8px;background:${COLORS.gold};">` +
        `<a href="${esc(href)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;line-height:1.2;color:#ffffff;text-decoration:none;letter-spacing:.05em;text-transform:uppercase;border-radius:8px;">${esc(label)}</a>` +
        `</td></tr></table>`;
}

// rows: [[label, valore (testo semplice, \n = a capo)]]
function table(title, rows) {
    const body = rows.filter((r) => r && r[1]).map(([label, value]) =>
        `<tr><td class="oa-l" valign="top" width="40%" style="width:40%;padding:8px 16px 8px 0;font-family:${FONT};font-size:16px;line-height:1.45;color:${COLORS.gold};border-top:1px solid ${COLORS.line};word-break:break-word;overflow-wrap:anywhere;">${esc(label)}</td>` +
        `<td class="oa-v" valign="top" style="padding:8px 0;font-family:${FONT};font-size:16px;line-height:1.45;color:${COLORS.ink};border-top:1px solid ${COLORS.line};word-break:break-word;overflow-wrap:anywhere;">${esc(value).replace(/\n/g, '<br>')}</td></tr>`
    ).join('');
    return `<p style="margin:24px 0 8px;font-family:${FONT};font-size:16px;line-height:1.3;color:${COLORS.gold};letter-spacing:.05em;text-transform:uppercase;font-weight:bold;">${esc(title)}</p>` +
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;margin:0 0 24px;border-bottom:1px solid ${COLORS.line};">${body}</table>`;
}

// Logo come nella navbar del sito: 180 px di larghezza. PNG (le email non mostrano SVG),
// disegnato a doppia risoluzione per gli schermi retina, su fondo bianco come la card.
const LOGO = { file: 'email/orchestra-aurea-logo.png', width: 180, height: 43 };

function logoHtml(lang) {
    const site = `${config.siteUrl()}/${config.normalizeLang(lang)}/`;
    return `<a href="${esc(site)}" style="text-decoration:none;border:0;">` +
        `<img src="${esc(config.assetsUrl() + '/' + LOGO.file)}" width="${LOGO.width}" height="${LOGO.height}" alt="Orchestra Aurea" ` +
        `style="display:block;width:${LOGO.width}px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;font-family:${FONT};font-size:16px;color:${COLORS.ink};"></a>`;
}

function layout(lang, subject, inner) {
    const a = config.association;
    const site = config.siteUrl();
    return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title>` +
        // Telefoni: etichetta sopra il valore e margini piu' stretti. I programmi che ignorano
        // questo stile mostrano comunque due colonne con il testo che va a capo.
        `<style>@media only screen and (max-width:480px){` +
        `.oa-outer{padding:16px 8px!important}.oa-pad{padding-left:20px!important;padding-right:20px!important}` +
        `.oa-l,.oa-v{display:block!important;width:100%!important;box-sizing:border-box}` +
        `.oa-l{padding:10px 0 0!important}.oa-v{padding:2px 0 10px!important;border-top:0!important}}</style></head>` +
        `<body style="margin:0;padding:0;background:${COLORS.bg};">` +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.bg};"><tr><td class="oa-outer" align="center" style="padding:32px 12px;">` +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${COLORS.card};border-radius:8px;">` +
        `<tr><td class="oa-pad" style="padding:32px 32px 8px;">${logoHtml(lang)}</td></tr>` +
        `<tr><td class="oa-pad" style="padding:16px 32px 16px;">${inner}</td></tr>` +
        `</table>` +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;"><tr><td class="oa-pad" style="padding:20px 32px;font-family:${FONT};font-size:16px;line-height:1.5;color:${COLORS.ink};">` +
        `${esc(a.name)}<br>${esc(a.address)}<br><span style="white-space:nowrap;">${link('mailto:' + a.email, a.email)}</span> · <span style="white-space:nowrap;">${link(site, site.replace(/^https?:\/\//, ''))}</span>` +
        `</td></tr></table>` +
        `</td></tr></table></body></html>`;
}

function textFooter() {
    const a = config.association;
    return `\n--\n${a.name}\n${a.address}\n${a.email} · ${config.siteUrl()}\n`;
}

function textTable(title, rows) {
    return `\n${title.toUpperCase()}\n` + rows.filter((r) => r && r[1])
        .map(([l, v]) => `${l}: ${String(v).replace(/\n/g, ', ')}`).join('\n') + '\n';
}

// ---- Email al socio -----------------------------------------------------------------

function memberEmail({ ctx, tx, paidAt, statutesUrl }) {
    const lang = config.normalizeLang(ctx.lang);
    const t = texts(lang);
    const p0 = ctx.person;
    const L = t.labels;
    const details = [
        [L.name, fullName(p0)],
        [L.address, addressLines(p0, lang).join('\n')],
        [L.birthDate, birthDate(p0.birthDate, lang)],
        [L.email, p0.email],
        [L.phone, p0.phone]
    ];
    const payment = [
        [L.fee(ctx.year), money(ctx.amount)],
        [L.date, longDate(paidAt, lang)],
        [L.method, paymentMethod(tx)],
        [L.reference, ctx.orderId]
    ];
    const statutesHtml = statutesUrl
        ? p(`${esc(t.member.statutesAttached)} ${link(statutesUrl, t.member.statutesLink)}`)
        : p(esc(t.member.statutesOnRequest));
    const html = layout(lang, t.member.subject,
        p(esc(t.greeting(fullName(p0), p0.firstName))) +
        p(esc(t.member.welcome(ctx.year))) +
        p(esc(t.member.benefits)) +
        statutesHtml +
        table(L.details, details) +
        table(L.payment, payment) +
        p(esc(t.member.correction)) +
        p(`${esc(t.regards)}<br>${esc(t.member.signature)}`, 'margin-bottom:0;'));
    const text = `${t.greeting(fullName(p0), p0.firstName)}\n\n${t.member.welcome(ctx.year)}\n\n${t.member.benefits}\n\n` +
        (statutesUrl ? `${t.member.statutesAttached}\n${t.member.statutesLink}: ${statutesUrl}\n` : `${t.member.statutesOnRequest}\n`) +
        textTable(L.details, details) + textTable(L.payment, payment) +
        `\n${t.member.correction}\n\n${t.regards}\n${t.member.signature}\n` + textFooter();
    return { subject: t.member.subject, html, text };
}

// ---- Email al donatore --------------------------------------------------------------

function donationEmail({ ctx, tx, paidAt }) {
    const lang = config.normalizeLang(ctx.lang);
    const t = texts(lang);
    const p0 = ctx.person;
    const L = t.labels;
    const tiersUrl = `${config.siteUrl()}/${lang}/spenden`;
    const payment = [
        [L.amount, money(ctx.amount)],
        [L.tier, ctx.level],
        [L.date, longDate(paidAt, lang)],
        [L.method, paymentMethod(tx)],
        [L.reference, ctx.orderId]
    ];
    const details = [
        [L.name, fullName(p0)],
        [L.address, addressLines(p0, lang).join('\n')],
        [L.email, p0.email],
        [L.phone, p0.phone],
        [t.donation.message, ctx.message]
    ];
    const mentionText = ctx.mention && ctx.mention.consent ? t.donation.mention(ctx.mention.name) : '';
    const tierHtml = ctx.level === 'ECHO'
        ? p(esc(t.donation.echoText))
        : p(`${esc(t.donation.tierText(ctx.level))} ${link(tiersUrl, t.donation.tierLink)}`);
    const html = layout(lang, t.donation.subject,
        p(esc(t.greeting(fullName(p0), p0.firstName))) +
        p(esc(t.donation.thanks)) +
        tierHtml +
        (mentionText ? p(esc(mentionText)) : '') +
        table(L.payment, payment) +
        table(L.details, details) +
        p(esc(t.donation.keep)) +
        p(`${esc(t.regards)}<br>${esc(t.donation.signature)}`, 'margin-bottom:0;'));
    const text = `${t.greeting(fullName(p0), p0.firstName)}\n\n${t.donation.thanks}\n\n` +
        (ctx.level === 'ECHO' ? `${t.donation.echoText}\n` : `${t.donation.tierText(ctx.level)} ${tiersUrl}\n`) +
        (mentionText ? `\n${mentionText}\n` : '') +
        textTable(L.payment, payment) + textTable(L.details, details) +
        `\n${t.donation.keep}\n\n${t.regards}\n${t.donation.signature}\n` + textFooter();
    return { subject: t.donation.subject, html, text };
}

// ---- Email all'associazione (sempre in tedesco) -------------------------------------

const LANG_NAMES = { de: 'Deutsch', en: 'Englisch', it: 'Italienisch' };

// Riga «Nennung auf der Website» nell'avviso all'associazione.
function supporterText(ctx, s) {
    if (!ctx.mention || !ctx.mention.consent) return ctx.level === 'ECHO' ? 'Nein (ECHO wird nicht genannt)' : 'Nein – möchte anonym bleiben';
    const who = `«${ctx.mention.name}»`;
    if (!s || !s.action) return `Ja, als ${who}`;
    if (s.action === 'created') return `Ja, als ${who} – Entwurf in der Gönner-Liste erstellt: bitte im CMS prüfen und veröffentlichen`;
    if (s.action === 'upgraded') return `Ja, als ${who} – bestehender Eintrag in der Gönner-Liste auf ${ctx.level} hochgestuft`;
    if (s.action === 'unchanged') return `Ja, als ${who} – bereits in der Gönner-Liste (gleiche oder höhere Stufe)`;
    return `Ja, als ${who} – Eintrag konnte nicht automatisch erstellt werden: bitte im CMS von Hand eintragen`;
}

function adminEmail({ ctx, tx, paidAt, statutesUrl, newsletterRequested, supporter }) {
    const p0 = ctx.person;
    const isMember = ctx.type === 'member';
    const subject = isMember
        ? `Neues Mitglied: ${fullName(p0)}`
        : `Neue Spende: ${money(ctx.amount)} (${ctx.level}) von ${fullName(p0)}`;
    const intro = isMember
        ? 'Über die Website hat sich ein neues Mitglied angemeldet und den Jahresbeitrag bezahlt. Die Bestätigung wurde automatisch an die Person geschickt.'
        : 'Über die Website ist eine neue Spende eingegangen. Die Dankes-E-Mail wurde automatisch an die Person geschickt.';
    const person = [
        ['Vorname', p0.firstName],
        ['Nachname', p0.lastName],
        ['Adresse', addressLines(p0, 'de').join('\n')],
        isMember ? ['Geburtsdatum', birthDate(p0.birthDate, 'de')] : null,
        ['E-Mail', p0.email],
        ['Telefon', p0.phone || '–'],
        ['Sprache', LANG_NAMES[ctx.lang] || ctx.lang],
        ['Newsletter', newsletterRequested ? 'Ja – Bestätigungs-E-Mail (Double-Opt-In) verschickt' : 'Nein'],
        isMember ? null : ['Nennung auf der Website', supporterText(ctx, supporter)],
        isMember || !ctx.message ? null : ['Mitteilung', ctx.message]
    ];
    const payment = [
        [isMember ? `Jahresbeitrag ${ctx.year}` : 'Betrag', money(ctx.amount)],
        isMember ? null : ['Stufe', ctx.level],
        ['Bezahlt am', dateTime(paidAt)],
        ['Zahlungsart', paymentMethod(tx)],
        ['Referenz', ctx.orderId],
        ['Saferpay-Transaktion', tx && tx.Transaction && tx.Transaction.Id],
        isMember ? ['Statuten mitgeschickt', statutesUrl ? 'Ja' : 'Nein (STATUTEN_URL auf Vercel fehlt)'] : null
    ];
    const html = layout('de', subject,
        p(esc(intro)) +
        table(isMember ? 'Mitglied' : 'Spender/in', person) +
        table('Zahlung', payment) +
        p('Mit «Antworten» schreiben Sie direkt an die Person.', 'margin-bottom:0;'));
    const text = `${intro}\n` + textTable(isMember ? 'Mitglied' : 'Spender/in', person) + textTable('Zahlung', payment) + textFooter();
    return { subject, html, text };
}

// ---- Richiesta di adesione (senza pagamento) ----------------------------------------

function applicationEmail({ ctx, statutesUrl }) {
    const lang = config.normalizeLang(ctx.lang);
    const t = texts(lang);
    const p0 = ctx.person;
    const L = t.labels;
    const A = t.application;
    const details = [
        [L.name, fullName(p0)],
        [L.address, addressLines(p0, lang).join('\n')],
        [L.birthDate, birthDate(p0.birthDate, lang)],
        [L.email, p0.email],
        [L.phone, p0.phone],
        [A.reference, ctx.reference]
    ];
    const mentionText = ctx.mention && ctx.mention.consent ? A.mention(ctx.mention.name) : '';
    const statutesHtml = statutesUrl
        ? p(`${esc(t.member.statutesAttached)} ${link(statutesUrl, t.member.statutesLink)}`)
        : p(esc(t.member.statutesOnRequest));
    const html = layout(lang, A.subject,
        p(esc(t.greeting(fullName(p0), p0.firstName))) +
        p(esc(A.thanks)) +
        p(esc(A.next(money(ctx.fee), ctx.year))) +
        (mentionText ? p(esc(mentionText)) : '') +
        statutesHtml +
        table(L.details, details) +
        p(esc(t.member.correction)) +
        p(`${esc(t.regards)}<br>${esc(t.member.signature)}`, 'margin-bottom:0;'));
    const text = `${t.greeting(fullName(p0), p0.firstName)}\n\n${A.thanks}\n\n${A.next(money(ctx.fee), ctx.year)}\n\n` +
        (mentionText ? `${mentionText}\n\n` : '') +
        (statutesUrl ? `${t.member.statutesAttached}\n${t.member.statutesLink}: ${statutesUrl}\n` : `${t.member.statutesOnRequest}\n`) +
        textTable(L.details, details) +
        `\n${t.member.correction}\n\n${t.regards}\n${t.member.signature}\n` + textFooter();
    return { subject: A.subject, html, text };
}

function applicationAdminEmail({ ctx, supporter }) {
    const p0 = ctx.person;
    const subject = `Neue Mitgliedschaftsanfrage: ${fullName(p0)}`;
    const intro = `Über die Website ist eine Anfrage für die Mitgliedschaft eingegangen. Die Person hat eine Eingangsbestätigung erhalten. ` +
        `Nächste Schritte: Aufnahme prüfen; nach der Aufnahme die Rechnung über ${money(ctx.fee)} (Vereinsjahr ${ctx.year}) mit QR-Einzahlungsschein per Post schicken.`;
    let mentionRow = 'Nein';
    if (ctx.mention && ctx.mention.consent) {
        const who = `«${ctx.mention.name}»`;
        const a = supporter && supporter.action;
        mentionRow = a === 'created'
            ? `Ja, als ${who} – Entwurf in der Gönner-Liste erstellt. Nach Zahlungseingang «Mitglied bis» setzen (z. B. 31.07.) und veröffentlichen.`
            : a === 'unchanged'
                ? `Ja, als ${who} – bereits in der Gönner-Liste. Nach Zahlungseingang «Mitglied bis» setzen.`
                : `Ja, als ${who} – Eintrag konnte nicht automatisch erstellt werden: nach der Aufnahme im CMS von Hand eintragen.`;
    }
    const person = [
        ['Vorname', p0.firstName],
        ['Nachname', p0.lastName],
        ['Adresse', addressLines(p0, 'de').join('\n')],
        ['Geburtsdatum', birthDate(p0.birthDate, 'de')],
        ['E-Mail', p0.email],
        ['Telefon', p0.phone],
        ['Sprache', LANG_NAMES[ctx.lang] || ctx.lang],
        ['Newsletter', ctx.newsletter ? 'Ja – Bestätigungs-E-Mail (Double-Opt-In) verschickt' : 'Nein'],
        ['Nennung auf der Website', mentionRow],
        ['Referenz', ctx.reference]
    ];
    const html = layout('de', subject,
        p(esc(intro)) +
        table('Anfrage', person) +
        p('Mit «Antworten» schreiben Sie direkt an die Person.', 'margin-bottom:0;'));
    const text = `${intro}\n` + textTable('Anfrage', person) + textFooter();
    return { subject, html, text };
}

// ---- Avviso all'associazione: pagamento da controllare (sempre in tedesco) -------------------

function paymentAlertEmail({ orderId, kind, ctx, tx, detail }) {
    const t = (tx && tx.Transaction) || {};
    const amount = t.Amount || {};
    const p0 = (ctx && ctx.person) || {};
    const title = kind === 'mismatch'
        ? 'ACHTUNG: Zahlung stimmt nicht mit der Bestellung überein'
        : 'Zahlung noch nicht abgeschlossen (PENDING)';
    const intro = kind === 'mismatch'
        ? 'Saferpay meldet für diese Zahlung andere Daten als vom Server festgelegt. Es wurde nichts automatisch eingezogen und keine Bestätigung verschickt. Bitte die Transaktion im Saferpay-Backoffice prüfen und bei Bedarf stornieren oder manuell abschliessen.'
        : 'Saferpay meldet den Status PENDING: Die Zahlung ist noch nicht endgültig. Es wurde keine Bestätigung verschickt. Bitte den Status im Saferpay-Backoffice prüfen.';
    const rows = [
        ['Referenz', orderId],
        ['Saferpay-Transaktion', t.Id || ''],
        ['Status bei Saferpay', t.Status || ''],
        ['Erwarteter Betrag', ctx ? money(ctx.amount) : ''],
        ['Betrag bei Saferpay', amount.Value ? `${(Number(amount.Value) / 100).toFixed(2)} ${amount.CurrencyCode || ''}` : '(fehlt)'],
        ['Abweichung', detail || ''],
        ['Name', fullName(p0)],
        ['E-Mail', p0.email || '']
    ];
    const subject = `${title}: ${orderId}`;
    const html = layout('de', subject, p(esc(intro)) + table('Zahlung', rows));
    const text = `${intro}\n` + textTable('Zahlung', rows) + textFooter();
    return { subject, html, text };
}

// ---- Conferma newsletter (double opt-in) ---------------------------------------------

function newsletterEmail({ lang, name, firstName, confirmUrl }) {
    const t = texts(lang);
    const html = layout(config.normalizeLang(lang), t.newsletter.subject,
        p(esc(name ? t.greeting(name, firstName) : t.greetingAnon)) +
        p(esc(t.newsletter.intro)) +
        button(confirmUrl, t.newsletter.button) +
        p(esc(t.newsletter.validity)) +
        p(`${esc(t.newsletter.fallback)}<br><span style="word-break:break-all;">${link(confirmUrl, confirmUrl)}</span>`) +
        p(`${esc(t.regards)}<br>${esc(t.newsletter.signature)}`, 'margin-bottom:0;'));
    const text = `${name ? t.greeting(name, firstName) : t.greetingAnon}\n\n${t.newsletter.intro}\n\n${confirmUrl}\n\n${t.newsletter.validity}\n\n${t.regards}\n${t.newsletter.signature}\n` + textFooter();
    return { subject: t.newsletter.subject, html, text };
}

// ---- Pagine HTML della conferma newsletter (servite da /api/newsletter) -------------

function page(lang, { title, text, form, siteLink }) {
    const l = config.normalizeLang(lang);
    const t = texts(l);
    const site = `${config.siteUrl()}/${l}/`;
    return `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<meta name="robots" content="noindex,nofollow"><title>${esc(title)} – Orchestra Aurea</title>` +
        `<style>body{margin:0;background:${COLORS.bg};color:${COLORS.ink};font-family:"Switzer Variable",${FONT};font-size:1.125rem;line-height:1.55}` +
        `main{box-sizing:border-box;max-width:36rem;margin:0 auto;padding:clamp(2rem,8vw,5rem) 1.25rem}` +
        `.brand{margin:0 0 2.5rem}.brand img{display:block;width:180px;height:auto}` +
        `h1{margin:0 0 1rem;color:${COLORS.gold};font-size:1rem;letter-spacing:.05em;text-transform:uppercase;font-weight:500}` +
        `p{margin:0 0 1.5rem}` +
        `.btn{display:inline-block;padding:.875rem 2rem;border:1px solid ${COLORS.gold};border-radius:8px;background:${COLORS.gold};color:#fff;font:inherit;font-size:1rem;letter-spacing:.05em;text-transform:uppercase;text-decoration:none;cursor:pointer}` +
        `.btn:hover{background:#fff;color:${COLORS.gold}}.link{color:${COLORS.gold}}` +
        `.btn:focus-visible,.link:focus-visible{outline:2px solid ${COLORS.gold};outline-offset:2px}</style></head>` +
        `<body><main><p class="brand"><a href="${esc(site)}"><img src="${esc(config.assetsUrl())}/email/orchestra-aurea-logo.svg" width="180" height="43" alt="Orchestra Aurea"></a></p><h1>${esc(title)}</h1><p>${esc(text)}</p>` +
        (form ? `<form method="post" action="${esc(form.action)}"><input type="hidden" name="t" value="${esc(form.token)}"><button class="btn" type="submit">${esc(form.button)}</button></form>` : '') +
        (siteLink ? `<p><a class="link" href="${esc(site)}">${esc(t.pages.toSite)}</a></p>` : '') +
        `</main></body></html>`;
}

module.exports = { LOGO, memberEmail, donationEmail, adminEmail, paymentAlertEmail, applicationEmail, applicationAdminEmail, newsletterEmail, page, texts, money, fullName };
