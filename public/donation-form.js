/*
 * Orchestra Aurea — form di donazione (pagina dedicata, schermata unica)
 * ======================================================================
 * Servito da https://spenden.orchestra-aurea.ch/donation-form.js, oppure incollato
 * per intero in un Code Embed di Webflow (vedi README.md: "Due modi di inserirlo").
 *
 * COME SI USA
 *   Nella pagina Webflow del form (una per lingua) si mette un solo elemento:
 *       <div data-oa-donation-form></div>
 *   Il form compare lì dentro. Il livello di partenza arriva dall'indirizzo:
 *       /spenden/formular?level=PULSE      (PULSE | FLOW | RESONANCE | ECHO)
 *   quindi i bottoni della pagina Spenden sono normali link Webflow verso la pagina
 *   del form, uno per livello. In alternativa: <div data-oa-donation-form data-level="FLOW">.
 *
 * CONFIGURAZIONE (attributi data-* sul tag <script>; ignorati se lo script e' incollato
 * in un embed senza tag: allora valgono i default qui sotto o gli attributi sul <div>)
 *   data-endpoint   URL di /api/session           (default: spenden.orchestra-aurea.ch)
 *   data-terms-de   URL pagina T&C in tedesco     (default: /de/agb)
 *   data-terms-en   URL pagina T&C in inglese     (default: /en/agb)
 *   data-terms-it   URL pagina T&C in italiano    (default: /it/agb)
 *   data-privacy-de/-en/-it  URL pagina Datenschutz (default: /de|en|it/datenschutz)
 *   data-back-de/-en/-it  URL della pagina con i piani di donazione (default: /de|en|it/spenden),
 *                         usato dal link "Cambia livello" accanto al titolo del form
 *   I link ai termini e alla privacy aprono il testo SOTTO il form (letto dalla pagina Webflow,
 *   elemento .section-txt, stesso dominio); in tutti gli altri casi si apre la pagina in una nuova scheda.
 *   Gli stessi attributi si possono mettere sul <div data-oa-donation-form>.
 *
 * STILE
 *   Usa le variabili del sito Webflow (--color--ink, --color--gold-deep, --color--sand,
 *   --color--paper, --font-family, scale tipografiche). Se mancano (anteprima fuori da
 *   Webflow) valgono i colori di fallback scritti qui.
 *
 * TESTI
 *   Le tre frasi su Saferpay (saferpayInfo, cardStorageInfo, noAdditionalCharges)
 *   e la dicitura dei termini sono quelle del form attuale. Correzioni ortografiche
 *   rispetto all'originale (umlaut tedeschi, "Città", "né") elencate in README.md.
 */
(function () {
  'use strict';

  if (window.__oaDonationLoaded) return;
  window.__oaDonationLoaded = true;

  // ---- CONFIGURAZIONE ---------------------------------------------------
  var scriptEl = document.currentScript;
  var rootEl = document.querySelector('[data-oa-donation-form]'); // dove compare il form
  function attr(name) {
    var v = rootEl && rootEl.getAttribute(name);
    if (v) return v;
    return scriptEl && scriptEl.getAttribute(name) ? scriptEl.getAttribute(name) : '';
  }
  var CONFIG = {
    endpoint: attr('data-endpoint') || 'https://spenden.orchestra-aurea.ch/api/session',
    terms: {
      de: attr('data-terms-de') || '/de/agb',
      en: attr('data-terms-en') || '/en/agb',
      it: attr('data-terms-it') || '/it/agb'
    },
    privacy: {
      de: attr('data-privacy-de') || '/de/datenschutz',
      en: attr('data-privacy-en') || '/en/datenschutz',
      it: attr('data-privacy-it') || '/it/datenschutz'
    },
    back: {
      de: attr('data-back-de') || '/de/spenden',
      en: attr('data-back-en') || '/en/spenden',
      it: attr('data-back-it') || '/it/spenden'
    },
    storageKey: 'oa_donation_draft'
  };

  // Livelli e soglie. Il livello effettivo dipende dall'importo: sopra la soglia di un
  // livello si "sale", sotto la soglia di quello scelto si "scende" (fino a ECHO).
  // ATTENZIONE: stesse soglie di api/session.js (il server ricalcola il livello da solo).
  var LEVELS = {
    PULSE: { min: 100 },
    FLOW: { min: 500 },
    RESONANCE: { min: 1000 },
    ECHO: { min: 1, free: true }
  };
  var TIERS_DESC = ['RESONANCE', 'FLOW', 'PULSE']; // dal piu' alto al piu' basso
  var RANK = { ECHO: 0, PULSE: 1, FLOW: 2, RESONANCE: 3 };
  var MIN_AMOUNT = 1; // importo minimo assoluto (CHF)
  var PRESET_STEPS = [0, 50, 100, 150];

  // ---- TESTI --------------------------------------------------------------
  var LABELS = {
    it: {
      proceedDonationPayment: 'Procedi al pagamento della donazione',
      plan: 'Livello',
      changePlan: 'Cambia livello',
      yourDetails: 'I tuoi dati',
      requiredNote: '* Campi obbligatori',
      firstName: 'Nome',
      lastName: 'Cognome',
      address: 'Indirizzo',
      postalCode: 'CAP',
      city: 'Città',
      email: 'Email',
      phone: 'Telefono',
      message: 'Messaggio (facoltativo)',
      mentionConsent: 'Accetto che il mio nome sia citato sul sito di Orchestra Aurea tra le sostenitrici e i sostenitori. Posso revocare il consenso in qualsiasi momento.',
      mentionName: 'Nome da citare',
      chooseContribution: 'Scegli il tuo contributo',
      customAmount: 'Oppure scrivi il tuo importo',
      customAmountFree: 'Scrivi il tuo importo',
      minimumForSelection: 'Minimo per questa selezione',
      tierFrom: 'Livello {tier} da CHF {min}',
      tierUp: 'Con questa donazione passi al livello {tier} e hai diritto a tutti i suoi vantaggi.',
      tierDown: 'Con questo importo la donazione rientra nel livello {tier}.',
      tierEcho: 'Con questo importo la donazione diventa ECHO, un contributo a tua misura.',
      newsletterPrefix: 'Acconsento a ricevere la newsletter di Orchestra Aurea e dichiaro di aver letto l\'',
      privacyLink: 'Informativa sulla Privacy',
      newsletterSuffix: '.',
      docBack: 'Torna al form',
      docError: 'Impossibile caricare il testo. Aprilo in una nuova scheda:',
      saferpayInfo: 'I pagamenti sono elaborati in sicurezza da Saferpay (Worldline).',
      cardStorageInfo: 'L\'organizzazione non memorizza né processa i dettagli delle carte di pagamento.',
      noAdditionalCharges: 'Non verranno aggiunti costi aggiuntivi per i pagamenti con carta.',
      acceptTermsPrefix: 'Accetto i',
      termsAndConditions: 'Termini e Condizioni',
      completeFields: 'Compila tutti i campi obbligatori prima di continuare.',
      validEmail: 'Inserisci un indirizzo email valido.',
      validPhone: 'Controlla il numero di telefono.',
      country: 'Paese',
      validCountry: 'Scegli il tuo Paese.',
      tooMany: 'Troppi tentativi. Riprova più tardi.',
      mentionNameMissing: 'Indica con quale nome possiamo citarti.',
      noAmountSelected: 'Non hai selezionato nessun importo: scegli il tuo contributo.',
      atLeastAmount: 'Inserisci almeno CHF {min}.',
      amountTooHigh: 'Per importi superiori a CHF {max} contattaci direttamente.',
      acceptTermsError: 'Accetta i Termini e Condizioni prima di procedere.',
      unableToStartPayment: 'Impossibile avviare il pagamento. Riprova.',
      noRedirectUrl: 'Nessun URL di reindirizzamento ricevuto. Riprova.',
      connectionError: 'Errore di connessione. Riprova.',
      redirecting: 'Reindirizzamento…',
      proceedPayment: 'Procedi al pagamento'
    },
    en: {
      proceedDonationPayment: 'Proceed to donation payment',
      plan: 'Tier',
      changePlan: 'Change tier',
      yourDetails: 'Your details',
      requiredNote: '* Required fields',
      firstName: 'First name',
      lastName: 'Last name',
      address: 'Address',
      postalCode: 'Postal code',
      city: 'City',
      email: 'Email',
      phone: 'Phone',
      message: 'Message (optional)',
      mentionConsent: 'I agree that my name may be listed on the Orchestra Aurea website among its supporters. I can withdraw this consent at any time.',
      mentionName: 'Name to be listed',
      chooseContribution: 'Choose your contribution',
      customAmount: 'Or enter your own amount',
      customAmountFree: 'Enter your amount',
      minimumForSelection: 'Minimum for this selection',
      tierFrom: '{tier} tier from CHF {min}',
      tierUp: 'With this donation you move up to the {tier} tier and receive all of its benefits.',
      tierDown: 'With this amount your donation falls under the {tier} tier.',
      tierEcho: 'With this amount your donation becomes ECHO, a contribution of your own choosing.',
      newsletterPrefix: 'I agree to receive the Orchestra Aurea newsletter and I have read the ',
      privacyLink: 'Privacy Policy',
      newsletterSuffix: '.',
      docBack: 'Back to the form',
      docError: 'The text could not be loaded. Open it in a new tab:',
      saferpayInfo: 'Payments are securely processed by Saferpay (Worldline).',
      cardStorageInfo: 'The organization does not store or process payment card details.',
      noAdditionalCharges: 'No additional charges will be added for card payments.',
      acceptTermsPrefix: 'I accept the',
      termsAndConditions: 'Terms & Conditions',
      completeFields: 'Please complete all required fields before continuing.',
      validEmail: 'Please enter a valid email address.',
      validPhone: 'Please check the phone number.',
      country: 'Country',
      validCountry: 'Please choose your country.',
      tooMany: 'Too many attempts. Please try again later.',
      mentionNameMissing: 'Please tell us the name under which we may list you.',
      noAmountSelected: 'You haven\'t selected an amount yet. Please choose your contribution.',
      atLeastAmount: 'Please enter at least CHF {min}.',
      amountTooHigh: 'For amounts above CHF {max} please contact us directly.',
      acceptTermsError: 'Please accept the Terms & Conditions before proceeding.',
      unableToStartPayment: 'Unable to start payment. Please try again.',
      noRedirectUrl: 'No redirect URL was returned. Please try again.',
      connectionError: 'Connection error. Please try again.',
      redirecting: 'Redirecting…',
      proceedPayment: 'Proceed to payment'
    },
    de: {
      proceedDonationPayment: 'Zur Spendenzahlung fortfahren',
      plan: 'Stufe',
      changePlan: 'Stufe ändern',
      yourDetails: 'Ihre Angaben',
      requiredNote: '* Pflichtfelder',
      firstName: 'Vorname',
      lastName: 'Nachname',
      address: 'Adresse',
      postalCode: 'PLZ',
      city: 'Ort',
      email: 'E-Mail',
      phone: 'Telefon',
      message: 'Mitteilung (optional)',
      mentionConsent: 'Ich bin einverstanden, dass mein Name auf der Website von Orchestra Aurea als Gönnerin oder Gönner genannt wird. Diese Zustimmung kann ich jederzeit widerrufen.',
      mentionName: 'Name für die Nennung',
      chooseContribution: 'Wählen Sie Ihren Beitrag',
      customAmount: 'Oder eigenen Betrag eingeben',
      customAmountFree: 'Betrag eingeben',
      minimumForSelection: 'Mindestbetrag für diese Auswahl',
      tierFrom: 'Stufe {tier} ab CHF {min}',
      tierUp: 'Mit diesem Betrag gelangen Sie in die Stufe {tier} und erhalten alle ihre Vorteile.',
      tierDown: 'Mit diesem Betrag gehört Ihre Spende zur Stufe {tier}.',
      tierEcho: 'Mit diesem Betrag wird Ihre Spende zu ECHO, einem Beitrag nach Ihrem Mass.',
      newsletterPrefix: 'Ich bin mit dem Empfang des Newsletters von Orchestra Aurea einverstanden und habe die ',
      privacyLink: 'Datenschutzerklärung',
      newsletterSuffix: ' gelesen.',
      docBack: 'Zurück zum Formular',
      docError: 'Der Text konnte nicht geladen werden. In neuem Tab öffnen:',
      saferpayInfo: 'Zahlungen werden sicher von Saferpay (Worldline) verarbeitet.',
      cardStorageInfo: 'Die Organisation speichert oder verarbeitet keine Kartendaten.',
      noAdditionalCharges: 'Für Kartenzahlungen fallen keine zusätzlichen Gebühren an.',
      acceptTermsPrefix: 'Ich akzeptiere die',
      termsAndConditions: 'Allgemeinen Geschäftsbedingungen',
      completeFields: 'Bitte füllen Sie alle Pflichtfelder aus, bevor Sie fortfahren.',
      validEmail: 'Bitte geben Sie eine gültige E-Mail-Adresse ein.',
      validPhone: 'Bitte prüfen Sie die Telefonnummer.',
      country: 'Land',
      validCountry: 'Bitte wählen Sie Ihr Land.',
      tooMany: 'Zu viele Versuche. Bitte versuchen Sie es später erneut.',
      mentionNameMissing: 'Bitte geben Sie an, unter welchem Namen wir Sie nennen dürfen.',
      noAmountSelected: 'Sie haben noch keinen Betrag ausgewählt. Bitte wählen Sie Ihren Beitrag.',
      atLeastAmount: 'Bitte geben Sie einen Betrag von mindestens CHF {min} ein.',
      amountTooHigh: 'Für Beträge über CHF {max} kontaktieren Sie uns bitte direkt.',
      acceptTermsError: 'Bitte akzeptieren Sie die Allgemeinen Geschäftsbedingungen, bevor Sie fortfahren.',
      unableToStartPayment: 'Zahlung konnte nicht gestartet werden. Bitte versuchen Sie es erneut.',
      noRedirectUrl: 'Keine Weiterleitungs-URL erhalten. Bitte versuchen Sie es erneut.',
      connectionError: 'Verbindungsfehler. Bitte versuchen Sie es erneut.',
      redirecting: 'Weiterleitung…',
      proceedPayment: 'Zur Zahlung fortfahren'
    }
  };

  // ---- LINGUA -------------------------------------------------------------
  // 1) attributo lang di <html> (Webflow lo imposta per ogni locale, es. "de-CH")
  // 2) prefisso del percorso (/en/..., /it/...)
  // 3) tedesco (lingua principale del sito)
  function detectLang() {
    var fromHtml = (document.documentElement.lang || '').slice(0, 2).toLowerCase();
    if (LABELS[fromHtml]) return fromHtml;
    var fromPath = (location.pathname.split('/')[1] || '').slice(0, 2).toLowerCase();
    if (LABELS[fromPath]) return fromPath;
    return 'de';
  }
  var lang = detectLang();
  var t = LABELS[lang];
  var LOCALES = { de: 'de-CH', en: 'en-GB', it: 'it-CH' };

  // Paesi (ISO 3166-1): stesso elenco di lib/countries.js. I nomi vengono dal browser
  // (Intl.DisplayNames) nella lingua della pagina; in cima i Paesi piu' probabili.
  var COUNTRIES = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
    'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG ' +
    'UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' ');
  var TOP_COUNTRIES = ['CH', 'LI', 'DE', 'AT', 'IT', 'FR'];

  function countryName(code) {
    try {
      if (window.Intl && Intl.DisplayNames) {
        return new Intl.DisplayNames([LOCALES[lang]], { type: 'region' }).of(code) || code;
      }
    } catch (e) { /* vecchio browser */ }
    return code;
  }


  // ---- STATO --------------------------------------------------------------
  function emptyDetails() {
    return { firstName: '', lastName: '', address: '', postalCode: '', city: '', country: 'CH', email: '', phone: '' };
  }
  var state = {
    level: 'ECHO',
    selectedAmount: null,
    customAmount: '',
    details: emptyDetails(),
    newsletter: false,
    message: '',
    mention: false,
    mentionName: '',
    mentionNameEdited: false,
    termsAccepted: false,
    submitting: false
  };

  // ---- BOZZA (sessionStorage) --------------------------------------------
  // Rete di sicurezza: se il browser naviga via (es. apertura dei T&C nella stessa
  // scheda su mobile), i dati compilati si ripristinano alla riapertura.
  // Solo nella scheda (sessionStorage) e per al massimo 60 minuti.
  var DRAFT_TTL = 60 * 60 * 1000;
  function saveDraft() {
    try {
      sessionStorage.setItem(CONFIG.storageKey, JSON.stringify({
        savedAt: Date.now(),
        level: state.level,
        selectedAmount: state.selectedAmount,
        customAmount: state.customAmount,
        details: state.details,
        newsletter: state.newsletter,
        message: state.message,
        mention: state.mention,
        mentionName: state.mentionName,
        mentionNameEdited: state.mentionNameEdited
      }));
    } catch (e) { /* storage non disponibile: nessun problema */ }
  }
  function loadDraft() {
    try {
      var raw = sessionStorage.getItem(CONFIG.storageKey);
      var d = raw ? JSON.parse(raw) : null;
      if (d && !(d.savedAt && Date.now() - d.savedAt < DRAFT_TTL)) { clearDraft(); return null; }
      return d;
    } catch (e) { return null; }
  }
  function clearDraft() {
    try { sessionStorage.removeItem(CONFIG.storageKey); } catch (e) { /* ignore */ }
  }
  // Pagamento riuscito (la pagina "Danke" ha ?status=success): la bozza non serve più.
  if (/[?&]status=success\b/.test(location.search)) clearDraft();


  // ---- STILE --------------------------------------------------------------
  // Colori e font vengono dalle variabili del sito Webflow; il secondo valore di ogni
  // var() e' il fallback quando la pagina non e' su Webflow (anteprima locale).
  var CSS = '' +
    '.oa-root{--oa-ink:var(--color--ink,#1c1a17);--oa-gold:var(--color--gold-deep,#8a6a2a);' +
    '--oa-sand:var(--color--sand,#ebddc1);--oa-paper:var(--color--paper,#fff);--oa-bg:var(--color--paper-warm,#f9f5ec);--oa-error:#8f2d1f;' +
    '--oa-pad:clamp(1rem,4vw,2rem);' +
    'box-sizing:border-box;width:100%;max-width:40rem;margin:0 auto;color:var(--oa-ink);' +
    'font-family:var(--font-family,"Switzer Variable",Helvetica,Arial,sans-serif);' +
    'font-size:var(--_typography---text-body--body-size,1rem);line-height:var(--_typography---line-height--lh-body,1.5)}' +
    '.oa-root *{box-sizing:border-box}' +
    // Titolo del form (piano + link per cambiarlo) sul fondo della pagina; sotto, il riquadro colorato.
    // Lo spazio tra titolo e riquadro e' uguale al padding interno del riquadro.
    '.oa-root .oa-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:.5rem 1.5rem;margin:0 0 var(--oa-pad)}' +
    '.oa-root .oa-card{padding:var(--oa-pad);border-radius:8px;background:var(--oa-bg)}' +
    '.oa-root .oa-back{color:var(--oa-gold);font-size:1rem;line-height:1.3;text-decoration:underline;text-underline-offset:.2em}' +
    '.oa-root .oa-back::before{content:"\\2190\\00a0";text-decoration:none;display:inline-block}' +
    '.oa-root .oa-back:hover{color:var(--oa-ink)}' +
    '.oa-root .oa-label{margin:0;color:var(--oa-gold);font-size:var(--_typography---text-fixed-size--text-label,1rem);' +
    'line-height:1.3;font-weight:500;letter-spacing:.05em;text-transform:uppercase}' +
    '.oa-root .oa-section-title{margin:0 0 .75rem;color:var(--oa-gold);font-size:var(--_typography---text-fixed-size--text-label,1rem);' +
    'line-height:1.3;font-weight:500;letter-spacing:.05em;text-transform:uppercase}' +
    '.oa-root .oa-section+.oa-section{margin-top:2rem}' +
    '.oa-root .oa-presets{display:grid;grid-template-columns:repeat(4,1fr);gap:.5rem;margin-bottom:1rem}' +
    '.oa-root .oa-preset{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.125rem;min-height:4.25rem;' +
    'border:1px solid var(--oa-gold);border-radius:8px;background:var(--oa-paper);color:var(--oa-gold);cursor:pointer;' +
    'font:inherit;font-size:1.125rem;font-weight:500;transition:all .4s ease}' +
    '.oa-root .oa-preset span:first-child{font-size:1rem;font-weight:400;letter-spacing:.05em}' +
    '.oa-root .oa-preset:hover{background:var(--oa-sand);background:color-mix(in srgb,var(--oa-sand) 60%,var(--oa-paper))}' +
    '.oa-root .oa-preset.oa-selected{background:var(--oa-gold);color:var(--oa-paper)}' +
    '.oa-root .oa-input{display:block;width:100%;height:auto;margin:0;padding:.75rem 1rem;border:1px solid var(--oa-gold);border-radius:8px;' +
    'background:var(--oa-paper);color:var(--oa-ink);font:inherit;font-size:1rem;line-height:1.4;-webkit-appearance:none;appearance:none}' +
    '.oa-root .oa-req{color:var(--oa-gold)}' +
    '.oa-root .oa-req-note{margin:-.25rem 0 0}' +
    '.oa-root .oa-input::placeholder{color:var(--oa-ink);opacity:.6}' +
    '.oa-root textarea.oa-input{min-height:6.5rem;resize:vertical}' +
    '.oa-root .oa-mention-name{margin-top:.75rem}' +
    '.oa-root .oa-amount-input{font-weight:500}' +
    '.oa-root .oa-amount-input{-moz-appearance:textfield}' +
    '.oa-root .oa-amount-input::-webkit-outer-spin-button,.oa-root .oa-amount-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}' +
    '.oa-root .oa-amount-input::placeholder{color:var(--oa-gold);opacity:1;font-size:.9375rem;font-weight:400;letter-spacing:.05em;text-transform:uppercase}' +
    '@media (max-width:480px){.oa-root .oa-amount-input::placeholder{font-size:.8125rem;letter-spacing:.03em}}' +
    '.oa-root select.oa-input{padding-right:2.75rem;cursor:pointer;background-image:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2714%27 height=%279%27 viewBox=%270 0 14 9%27%3E%3Cpath d=%27M1 1l6 6 6-6%27 fill=%27none%27 stroke=%27%238a6a2a%27 stroke-width=%272%27/%3E%3C/svg%3E");' +
    'background-repeat:no-repeat;background-position:right 1rem center}' +
    '.oa-root .oa-fields{display:grid;gap:.75rem}' +
    '.oa-root .oa-row{display:grid;grid-template-columns:1fr 2fr;gap:.75rem}' +
    '.oa-root .oa-note{margin:.75rem 0 0;color:var(--oa-ink);font-size:1rem;line-height:1.5}' +
    // Avviso di cambio livello: riquadro ben visibile (pubblico over 50)
    '.oa-root .oa-note.oa-tier-change{margin-top:1rem;padding:1rem 1.25rem;border:1px solid var(--oa-gold);border-left-width:6px;border-radius:8px;' +
    'background:var(--oa-sand);color:var(--oa-ink);font-size:1.125rem;font-weight:500;line-height:1.45}' +
    '.oa-root .oa-check{display:flex;align-items:flex-start;gap:.75rem;margin:1rem 0 0;color:var(--oa-ink);font-size:1rem;line-height:1.5;cursor:pointer}' +
    '.oa-root .oa-check input{flex:none;width:1.25rem;height:1.25rem;margin:.15rem 0 0;accent-color:var(--oa-gold)}' +
    '.oa-root .oa-check a{color:inherit;text-decoration:underline}' +
    '.oa-root .oa-check a:hover{color:var(--oa-gold)}' +
    '.oa-root .oa-error{margin:1rem 0 0;color:var(--oa-error);font-size:1rem;line-height:1.5;font-weight:500}' +
    '.oa-root .oa-actions{margin-top:2rem}' +
    '.oa-root .oa-pay{display:block;width:100%;min-width:200px;padding:.875rem 2rem;border:1px solid var(--oa-gold);border-radius:8px;' +
    'background:var(--oa-gold);color:var(--oa-paper);font:inherit;font-size:1rem;font-weight:400;' +
    'letter-spacing:.05em;text-transform:uppercase;text-align:center;cursor:pointer;transition:all .4s ease}' +
    '.oa-root .oa-pay:hover:not(:disabled){background:var(--oa-paper);color:var(--oa-gold)}' +
    '.oa-root .oa-pay:disabled{opacity:.5;cursor:not-allowed}' +
    '.oa-root :focus-visible{outline:2px solid var(--oa-gold);outline-offset:2px}' +
    // Campi di testo: niente contorno nero; al focus lo sfondo diventa sand e il bordo oro (2px).
    '.oa-root .oa-input:focus,.oa-root .oa-input:focus-visible{outline:none;background:var(--oa-sand);border-color:var(--oa-gold);box-shadow:0 0 0 1px var(--oa-gold)}' +
    // Pannello in-page per T&C / Datenschutz (testo preso dalla pagina Webflow, con le classi del sito)
    '.oa-root .oa-doc{margin-top:2.5rem;padding:clamp(1rem,4vw,1.5rem);border:1px solid var(--oa-sand);border-radius:8px;background:var(--oa-paper)}' +
    '.oa-root .oa-doc-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:.75rem 1rem;margin-bottom:1.25rem}' +
    '.oa-root .oa-doc-head .oa-section-title{flex:1 1 12rem;min-width:0;margin:0}' +
    '.oa-root .oa-doc-title:focus{outline:none}' +
    '.oa-root .oa-doc-body{display:flex;flex-direction:column;gap:1rem;color:var(--oa-ink)}' +
    '.oa-root .oa-doc-body a{color:inherit;text-decoration:underline}' +
    '.oa-root .oa-doc-close{flex:none;max-width:100%;padding:.5rem 1rem;border:1px solid var(--oa-gold);border-radius:8px;background:transparent;color:var(--oa-gold);font:inherit;font-size:1rem;line-height:1.4;cursor:pointer}' +
    '.oa-root .oa-doc-close:hover{background:var(--oa-sand)}' +
    '.oa-root .oa-doc>.oa-doc-close{margin-top:1.5rem}' +
    '.oa-root .oa-hidden{display:none!important}' +
    '@media (max-width:30rem){.oa-root .oa-presets{grid-template-columns:repeat(2,1fr)}.oa-root .oa-pay{padding:.875rem 1rem;letter-spacing:.03em}}';

  // ---- MARKUP ---------------------------------------------------------------
  var MARKUP = '' +
    '<div class="oa-head">' +
      '<p class="oa-label" id="oa-subtitle"></p>' +
      '<a class="oa-back" id="oa-back" href="#"></a>' +
    '</div>' +
    '<div class="oa-card">' +
    '<form class="oa-form" id="oa-form" novalidate autocomplete="on">' +
      // 1. Importo
      '<section class="oa-section">' +
        '<h2 class="oa-section-title" id="oa-amount-title"></h2>' +
        '<div class="oa-presets" id="oa-presets"></div>' +
        '<input class="oa-input oa-amount-input" id="oa-amount" type="number" inputmode="decimal" step="1" min="1">' +
        '<p class="oa-note" id="oa-min-note" role="status" aria-live="polite"></p>' +
      '</section>' +
      // 2. Dati
      '<section class="oa-section">' +
        '<h2 class="oa-section-title" id="oa-details-title"></h2>' +
        '<p class="oa-note oa-req-note" id="oa-req-note"></p>' +
        '<div class="oa-fields">' +
          '<input class="oa-input" id="oa-firstName" name="firstName" type="text" autocomplete="given-name" required>' +
          '<input class="oa-input" id="oa-lastName" name="lastName" type="text" autocomplete="family-name" required>' +
          '<input class="oa-input" id="oa-address" name="address" type="text" autocomplete="street-address" required>' +
          '<div class="oa-row">' +
            '<input class="oa-input" id="oa-postalCode" name="postalCode" type="text" autocomplete="postal-code" required>' +
            '<input class="oa-input" id="oa-city" name="city" type="text" autocomplete="address-level2" required>' +
          '</div>' +
          '<select class="oa-input" id="oa-country" name="country" autocomplete="country" required></select>' +
          '<input class="oa-input" id="oa-email" name="email" type="email" autocomplete="email" required>' +
          '<input class="oa-input" id="oa-phone" name="phone" type="tel" autocomplete="tel" required>' +
          '<textarea class="oa-input" id="oa-message" name="message" maxlength="500" rows="3"></textarea>' +
        '</div>' +
        '<label class="oa-check"><input type="checkbox" id="oa-newsletter"><span><span id="oa-newsletter-prefix"></span><a id="oa-privacy-link" href="#" target="_blank" rel="noopener noreferrer"></a><span id="oa-newsletter-suffix"></span></span></label>' +
        '<div id="oa-mention-wrap" class="oa-hidden">' +
          '<label class="oa-check"><input type="checkbox" id="oa-mention"><span id="oa-mention-text"></span></label>' +
          '<input class="oa-input oa-mention-name oa-hidden" id="oa-mention-name" name="mentionName" type="text" maxlength="100" autocomplete="name">' +
        '</div>' +
      '</section>' +
      // 3. Testi Saferpay + termini + pagamento
      '<section class="oa-section">' +
        '<p class="oa-note" id="oa-saferpay"></p>' +
        '<p class="oa-note" id="oa-charges"></p>' +
        '<label class="oa-check"><input type="checkbox" id="oa-terms"><span><span id="oa-terms-prefix"></span> <a id="oa-terms-link" href="#" target="_blank" rel="noopener noreferrer"></a>.<span class="oa-req" aria-hidden="true"> *</span></span></label>' +
        '<p class="oa-error oa-hidden" id="oa-error" role="alert"></p>' +
        '<div class="oa-actions"><button type="submit" class="oa-pay" id="oa-pay"></button></div>' +
      '</section>' +
    '</form>' +
    // Pannello documento (T&C / Datenschutz): sotto tutto il form
    '<section class="oa-doc oa-hidden" id="oa-doc" aria-labelledby="oa-doc-title">' +
      '<div class="oa-doc-head">' +
        '<h2 class="oa-section-title oa-doc-title" id="oa-doc-title" tabindex="-1"></h2>' +
        '<button type="button" class="oa-doc-close" id="oa-doc-close-top"></button>' +
      '</div>' +
      '<div class="oa-doc-body" id="oa-doc-body"></div>' +
      '<button type="button" class="oa-doc-close" id="oa-doc-close-bottom"></button>' +
    '</section>' +
    '</div>';

  // ---- AVVIO ----------------------------------------------------------------
  function init() {
    var styleEl = document.createElement('style');
    styleEl.setAttribute('data-oa-donation', '');
    styleEl.textContent = CSS;
    document.head.appendChild(styleEl);

    rootEl.classList.add('oa-root');
    rootEl.innerHTML = MARKUP;

    function $(id) { return rootEl.querySelector('#' + id); }
    var el = {
      form: $('oa-form'), subtitle: $('oa-subtitle'), back: $('oa-back'),
      amountTitle: $('oa-amount-title'), presets: $('oa-presets'), amount: $('oa-amount'), minNote: $('oa-min-note'),
      detailsTitle: $('oa-details-title'),
      firstName: $('oa-firstName'), lastName: $('oa-lastName'), address: $('oa-address'),
      postalCode: $('oa-postalCode'), city: $('oa-city'), country: $('oa-country'), email: $('oa-email'), phone: $('oa-phone'),
      message: $('oa-message'), reqNote: $('oa-req-note'), mentionWrap: $('oa-mention-wrap'), mention: $('oa-mention'), mentionText: $('oa-mention-text'), mentionName: $('oa-mention-name'),
      newsletter: $('oa-newsletter'), newsletterPrefix: $('oa-newsletter-prefix'), privacyLink: $('oa-privacy-link'), newsletterSuffix: $('oa-newsletter-suffix'),
      saferpay: $('oa-saferpay'), charges: $('oa-charges'),
      terms: $('oa-terms'), termsPrefix: $('oa-terms-prefix'), termsLink: $('oa-terms-link'),
      error: $('oa-error'), pay: $('oa-pay'),
      doc: $('oa-doc'), docTitle: $('oa-doc-title'), docBody: $('oa-doc-body'),
      docCloseTop: $('oa-doc-close-top'), docCloseBottom: $('oa-doc-close-bottom')
    };
    var detailKeys = ['firstName', 'lastName', 'address', 'postalCode', 'city', 'email', 'phone'];

    // Testi statici (cambiano solo con la lingua)
    el.form.setAttribute('aria-label', t.proceedDonationPayment);
    el.back.textContent = t.changePlan;
    el.back.setAttribute('href', CONFIG.back[lang]);
    el.amountTitle.textContent = t.chooseContribution;
    el.detailsTitle.textContent = t.yourDetails;
    detailKeys.forEach(function (k) {
      el[k].setAttribute('placeholder', t[k] + ' *');
      el[k].setAttribute('aria-label', t[k]);
    });
    el.reqNote.textContent = t.requiredNote;
    el.country.setAttribute('aria-label', t.country);
    // Menu Paese
    (function fillCountries() {
      var collator = window.Intl && Intl.Collator ? new Intl.Collator(LOCALES[lang]) : null;
      function add(code) {
        var o = document.createElement('option');
        o.value = code;
        o.textContent = countryName(code);
        el.country.appendChild(o);
      }
      TOP_COUNTRIES.forEach(add);
      var sep = document.createElement('option');
      sep.disabled = true;
      sep.textContent = '──────────';
      el.country.appendChild(sep);
      COUNTRIES.filter(function (c) { return TOP_COUNTRIES.indexOf(c) < 0; })
        .map(function (c) { return { c: c, n: countryName(c) }; })
        .sort(function (a, b) { return collator ? collator.compare(a.n, b.n) : (a.n < b.n ? -1 : 1); })
        .forEach(function (x) { add(x.c); });
    })();

    el.message.setAttribute('placeholder', t.message);
    el.message.setAttribute('aria-label', t.message);
    el.mentionText.textContent = t.mentionConsent;
    el.mentionName.setAttribute('placeholder', t.mentionName + ' *');
    el.mentionName.setAttribute('aria-label', t.mentionName);
    el.newsletterPrefix.textContent = t.newsletterPrefix;
    el.privacyLink.textContent = t.privacyLink;
    el.privacyLink.setAttribute('href', CONFIG.privacy[lang]);
    el.newsletterSuffix.textContent = t.newsletterSuffix;
    el.docCloseTop.textContent = t.docBack;
    el.docCloseBottom.textContent = t.docBack;
    // Le due frasi su Saferpay restano nello stesso blocco, nello stesso ordine.
    el.saferpay.innerHTML = '';
    el.saferpay.appendChild(document.createTextNode(t.saferpayInfo));
    el.saferpay.appendChild(document.createElement('br'));
    el.saferpay.appendChild(document.createTextNode(t.cardStorageInfo));
    el.charges.textContent = t.noAdditionalCharges;
    el.termsPrefix.textContent = t.acceptTermsPrefix;
    el.termsLink.textContent = t.termsAndConditions;
    el.termsLink.setAttribute('href', CONFIG.terms[lang]);

    // ---- LOGICA -------------------------------------------------------------
    function currentAmount() {
      if (state.selectedAmount != null) return state.selectedAmount;
      var n = parseFloat(String(state.customAmount).replace(',', '.'));
      // arrotondato ai centesimi come fa il server: 99.999 -> 100.00 (livello PULSE)
      return isFinite(n) ? Math.round(n * 100) / 100 : 0;
    }
    // Livello in cui cade un importo. Senza importo, resta quello da cui si e' partiti.
    function tierFor(amount) {
      for (var i = 0; i < TIERS_DESC.length; i++) {
        if (amount >= LEVELS[TIERS_DESC[i]].min) return TIERS_DESC[i];
      }
      return 'ECHO';
    }
    function effectiveLevel() {
      var a = currentAmount();
      return a > 0 ? tierFor(a) : state.level;
    }
    function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()); }
    // Stesse regole del form soci e del server: cifre, spazi, + ( ) . / -, almeno 6 cifre.
    function validPhone(v) {
      v = v.trim();
      return /^[+0-9 ()./-]{6,30}$/.test(v) && (v.match(/\d/g) || []).length >= 6;
    }
    // La menzione sul sito vale solo da PULSE in su (ECHO non viene nominato).
    function mentionAllowed() { return RANK[effectiveLevel()] >= RANK.PULSE; }
    function defaultMentionName() {
      return (state.details.firstName.trim() + ' ' + state.details.lastName.trim()).trim();
    }
    function renderMention() {
      var allowed = mentionAllowed();
      el.mentionWrap.classList.toggle('oa-hidden', !allowed);
      el.mentionName.classList.toggle('oa-hidden', !(allowed && state.mention));
      if (!state.mentionNameEdited) {
        state.mentionName = defaultMentionName();
        if (document.activeElement !== el.mentionName) el.mentionName.value = state.mentionName;
      }
    }
    function fmt(template, vars) {
      return template.replace(/\{(\w+)\}/g, function (_, k) { return vars[k]; });
    }

    function showError(msg) {
      el.error.textContent = msg;
      el.error.classList.remove('oa-hidden');
    }
    function clearError() {
      el.error.textContent = '';
      el.error.classList.add('oa-hidden');
    }

    function renderPresets() {
      el.presets.innerHTML = '';
      var level = LEVELS[state.level];
      if (level.free) {
        el.presets.classList.add('oa-hidden');
        return;
      }
      el.presets.classList.remove('oa-hidden');
      PRESET_STEPS.forEach(function (step) {
        var value = level.min + step;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'oa-preset' + (state.selectedAmount === value ? ' oa-selected' : '');
        btn.setAttribute('aria-pressed', state.selectedAmount === value ? 'true' : 'false');
        var a = document.createElement('span'); a.textContent = 'CHF';
        var b = document.createElement('span'); b.textContent = String(value);
        btn.appendChild(a); btn.appendChild(b);
        btn.addEventListener('click', function () {
          state.selectedAmount = value;
          state.customAmount = '';
          el.amount.value = '';
          saveDraft();
          clearError();
          render();
        });
        el.presets.appendChild(btn);
      });
    }

    // Testo sotto il campo importo: indicazione di partenza, oppure avviso di cambio livello.
    function tierNote(eff) {
      if (eff === state.level) {
        return LEVELS[state.level].free
          ? t.minimumForSelection + ': CHF ' + MIN_AMOUNT
          : fmt(t.tierFrom, { tier: state.level, min: LEVELS[state.level].min });
      }
      if (eff === 'ECHO') return t.tierEcho;
      return RANK[eff] > RANK[state.level] ? fmt(t.tierUp, { tier: eff }) : fmt(t.tierDown, { tier: eff });
    }

    function render() {
      var eff = effectiveLevel();
      el.subtitle.textContent = t.plan + ': ' + eff;
      el.amount.min = String(MIN_AMOUNT);
      // senza le cifre proposte (livello libero) "Oppure" non avrebbe senso
      var amountLabel = LEVELS[state.level].free ? t.customAmountFree : t.customAmount;
      el.amount.setAttribute('placeholder', amountLabel);
      el.amount.setAttribute('aria-label', amountLabel);
      el.minNote.textContent = tierNote(eff);
      el.minNote.classList.toggle('oa-tier-change', eff !== state.level);
      renderPresets();
      renderMention();
      el.pay.textContent = state.submitting
        ? t.redirecting
        : t.proceedPayment + (currentAmount() > 0 ? ' CHF ' + currentAmount() : '');
      el.pay.disabled = state.submitting;
    }

    function fillInputsFromState() {
      detailKeys.forEach(function (k) { el[k].value = state.details[k] || ''; });
      el.country.value = state.details.country || 'CH';
      if (!el.country.value) el.country.value = 'CH';
      state.details.country = el.country.value;
      el.amount.value = state.selectedAmount != null ? '' : state.customAmount;
      el.newsletter.checked = !!state.newsletter;
      el.message.value = state.message || '';
      el.mention.checked = !!state.mention;
      el.mentionName.value = state.mentionName || '';
      el.terms.checked = !!state.termsAccepted;
    }

    // Livello richiesto dall'indirizzo (?level=FLOW) o dall'attributo data-level del <div>.
    function requestedLevel() {
      var m = /[?&]level=([^&#]*)/i.exec(location.search);
      var raw = m ? decodeURIComponent(m[1]) : rootEl.getAttribute('data-level');
      var key = String(raw || '').toUpperCase();
      return LEVELS[key] ? key : null;
    }

    function start() {
      var requested = requestedLevel();
      var draft = loadDraft();
      state.submitting = false;
      state.termsAccepted = false;
      state.level = requested || (draft && LEVELS[draft.level] ? draft.level : 'ECHO');
      // Dati personali e newsletter si riprendono dalla bozza; l'importo solo se e' dello stesso livello.
      state.details = draft && draft.details ? Object.assign(emptyDetails(), draft.details) : emptyDetails();
      state.newsletter = draft ? !!draft.newsletter : false;
      state.message = draft && draft.message ? String(draft.message) : '';
      state.mention = draft ? !!draft.mention : false;
      state.mentionNameEdited = draft ? !!draft.mentionNameEdited : false;
      state.mentionName = draft && draft.mentionName ? String(draft.mentionName) : '';
      if (draft && draft.level === state.level) {
        state.selectedAmount = draft.selectedAmount;
        state.customAmount = draft.customAmount || '';
      } else {
        state.selectedAmount = null;
        state.customAmount = '';
      }
      fillInputsFromState();
      clearError();
      render();
    }

    function submit(event) {
      event.preventDefault();
      if (state.submitting) return;
      clearError();

      var amount = currentAmount();
      var d = state.details;

      if (!(amount >= MIN_AMOUNT)) {
        // Nessuna cifra scelta (ne' preset ne' campo libero) -> invito a scegliere; cifra troppo bassa -> minimo.
        var nothingChosen = state.selectedAmount == null && !String(state.customAmount).trim();
        showError(nothingChosen ? t.noAmountSelected : fmt(t.atLeastAmount, { min: MIN_AMOUNT }));
        // il focus va sulla prima cifra proposta (o sul campo libero, nel livello senza cifre proposte)
        var firstPreset = el.presets.querySelector('.oa-preset');
        (nothingChosen && firstPreset ? firstPreset : el.amount).focus();
        return;
      }
      for (var i = 0; i < detailKeys.length; i++) {
        if (!d[detailKeys[i]].trim()) {
          showError(t.completeFields);
          el[detailKeys[i]].focus();
          return;
        }
      }
      if (!validEmail(d.email)) {
        showError(t.validEmail);
        el.email.focus();
        return;
      }
      if (!validPhone(d.phone)) {
        showError(t.validPhone);
        el.phone.focus();
        return;
      }
      var mentionOn = mentionAllowed() && state.mention;
      if (mentionOn && !state.mentionName.trim()) {
        showError(t.mentionNameMissing);
        el.mentionName.focus();
        return;
      }
      if (!state.termsAccepted) {
        showError(t.acceptTermsError);
        el.terms.focus();
        return;
      }

      state.submitting = true;
      render();

      fetch(CONFIG.endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amount,
          currency: 'CHF',
          membership: effectiveLevel(),
          lang: lang,
          donor: {
            firstName: d.firstName.trim(),
            lastName: d.lastName.trim(),
            address: d.address.trim(),
            postalCode: d.postalCode.trim(),
            city: d.city.trim(),
            country: d.country || 'CH',
            email: d.email.trim(),
            phone: d.phone.trim(),
            newsletter: !!state.newsletter
          },
          message: state.message.trim().slice(0, 500),
          mention: mentionOn ? { consent: true, name: state.mentionName.trim().slice(0, 100) } : { consent: false },
          termsAccepted: true
        })
      })
        .then(function (response) {
          return response.json().then(function (payload) { return { ok: response.ok, payload: payload }; });
        })
        .then(function (result) {
          if (!result.ok) {
            var p = result.payload || {};
            if (p.code === 'AMOUNT_TOO_HIGH') showError(fmt(t.amountTooHigh, { max: p.max }));
            else if (p.code === 'AMOUNT_TOO_LOW') showError(fmt(t.atLeastAmount, { min: p.min }));
            else if (p.code === 'INVALID_PHONE') { showError(t.validPhone); el.phone.focus(); }
            else if (p.code === 'INVALID_COUNTRY') { showError(t.validCountry); el.country.focus(); }
            else if (p.code === 'RATE_LIMIT') showError(t.tooMany);
            else if (p.code === 'INVALID_MENTION') { showError(t.mentionNameMissing); el.mentionName.focus(); }
            else showError(t.unableToStartPayment);
            state.submitting = false;
            render();
            return;
          }
          if (result.payload && result.payload.redirectUrl) {
            window.location.href = result.payload.redirectUrl;
            return; // si resta in stato "Reindirizzamento…"
          }
          showError(t.noRedirectUrl);
          state.submitting = false;
          render();
        })
        .catch(function () {
          showError(t.connectionError);
          state.submitting = false;
          render();
        });
    }

    // ---- EVENTI -------------------------------------------------------------
    el.country.addEventListener('change', function (e) { state.details.country = e.target.value; saveDraft(); });
    detailKeys.forEach(function (k) {
      el[k].addEventListener('input', function (e) {
        state.details[k] = e.target.value;
        if (k === 'firstName' || k === 'lastName') renderMention();
        saveDraft();
      });
    });
    el.amount.addEventListener('input', function (e) {
      state.customAmount = e.target.value;
      state.selectedAmount = null;
      saveDraft();
      clearError();
      render();
    });
    el.newsletter.addEventListener('change', function (e) { state.newsletter = e.target.checked; saveDraft(); });
    el.message.addEventListener('input', function (e) { state.message = e.target.value; saveDraft(); });
    el.mention.addEventListener('change', function (e) { state.mention = e.target.checked; saveDraft(); renderMention(); });
    el.mentionName.addEventListener('input', function (e) {
      state.mentionName = e.target.value;
      state.mentionNameEdited = e.target.value.trim() !== '' && e.target.value.trim() !== defaultMentionName();
      saveDraft();
    });
    el.terms.addEventListener('change', function (e) { state.termsAccepted = e.target.checked; });
    el.form.addEventListener('submit', submit);

    // Link T&C e Datenschutz: il testo si apre sotto il form (preso dalla pagina Webflow stessa).
    // Il link resta un normale link: clic centrale / Ctrl / Cmd, JavaScript spento, pagina non
    // raggiungibile o altro dominio -> si apre la pagina in una nuova scheda.
    var docCache = {};
    var docOpen = null; // { link, origin }
    function reducedMotion() {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
    // Scroll lento e controllato (lo smooth nativo del browser non ha una durata regolabile).
    // Porta l'elemento a meta' schermo, cosi' si capisce che il form e' ancora sopra.
    var SCROLL_MIN_MS = 1000, SCROLL_MAX_MS = 1800;
    var scrollRaf = 0;
    function stopScroll() {
      if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
      window.removeEventListener('wheel', stopScroll);
      window.removeEventListener('touchstart', stopScroll);
      window.removeEventListener('keydown', stopScroll);
    }
    function jumpTo(y) {
      try { window.scrollTo({ top: y, behavior: 'instant' }); } catch (e) { window.scrollTo(0, y); }
    }
    function scrollToMiddle(node) {
      stopScroll();
      var rect = node.getBoundingClientRect();
      var maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      var from = window.pageYOffset;
      var to = Math.min(maxY, Math.max(0, from + rect.top - window.innerHeight / 2 + Math.min(rect.height, 80) / 2));
      var dist = Math.abs(to - from);
      if (reducedMotion() || dist < 4 || !window.requestAnimationFrame) { jumpTo(to); return; }
      var dur = Math.min(SCROLL_MAX_MS, Math.max(SCROLL_MIN_MS, 500 + dist * 0.9));
      var t0 = 0;
      function step(now) {
        if (!t0) t0 = now;
        var k = Math.min(1, (now - t0) / dur);
        var e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; // easeInOutCubic
        jumpTo(from + (to - from) * e);
        if (k < 1) { scrollRaf = requestAnimationFrame(step); } else { stopScroll(); }
      }
      // se la persona scrolla da sola, smettiamo di guidare lo scroll
      window.addEventListener('wheel', stopScroll, { passive: true });
      window.addEventListener('touchstart', stopScroll, { passive: true });
      window.addEventListener('keydown', stopScroll);
      scrollRaf = requestAnimationFrame(step);
    }
    function sameOrigin(url) {
      try { return new URL(url, location.href).origin === location.origin; } catch (e) { return false; }
    }
    function sanitize(root) {
      Array.prototype.slice.call(root.querySelectorAll('script,style,iframe,object,embed,link,meta,form')).forEach(function (n) { n.remove(); });
      Array.prototype.slice.call(root.querySelectorAll('*')).forEach(function (n) {
        Array.prototype.slice.call(n.attributes).forEach(function (a) {
          var name = a.name.toLowerCase();
          if (name.indexOf('on') === 0 || name === 'id' || name === 'data-w-id' ||
              ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(a.value))) {
            n.removeAttribute(a.name);
          }
        });
      });
    }
    function fetchDoc(url) {
      if (docCache[url]) return Promise.resolve(docCache[url]);
      return fetch(url, { credentials: 'same-origin' }).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.text();
      }).then(function (html) {
        var page = new DOMParser().parseFromString(html, 'text/html');
        var txt = page.querySelector('.section-txt');
        if (!txt || !txt.children.length) throw new Error('nessun contenuto');
        var h = page.querySelector('.section_label h1, .section_label h2');
        sanitize(txt);
        docCache[url] = { title: h ? h.textContent.trim() : '', html: txt.innerHTML };
        return docCache[url];
      });
    }
    function setExpanded(link) {
      [el.termsLink, el.privacyLink].forEach(function (l) {
        l.setAttribute('aria-expanded', l === link ? 'true' : 'false');
      });
    }
    function closeDoc() {
      if (!docOpen) return;
      var o = docOpen;
      docOpen = null;
      el.doc.classList.add('oa-hidden');
      setExpanded(null);
      o.link.focus({ preventScroll: true });
      scrollToMiddle(o.origin);
    }
    function showDoc(link, origin, title, html) {
      el.docTitle.textContent = title || link.textContent;
      el.docBody.innerHTML = html;
      el.doc.classList.remove('oa-hidden');
      docOpen = { link: link, origin: origin };
      setExpanded(link);
      scrollToMiddle(el.docTitle);
      el.docTitle.focus({ preventScroll: true });
    }
    function toggleDoc(link, origin) {
      if (docOpen && docOpen.link === link) { closeDoc(); return; }
      var url = link.href;
      link.setAttribute('aria-busy', 'true');
      fetchDoc(url).then(function (d) {
        link.removeAttribute('aria-busy');
        showDoc(link, origin, d.title, d.html);
      }).catch(function () {
        // Niente popup bloccati: si mostra un messaggio con un vero link da cliccare.
        link.removeAttribute('aria-busy');
        var p = document.createElement('p');
        p.appendChild(document.createTextNode(t.docError + ' '));
        var a = document.createElement('a');
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = link.textContent;
        p.appendChild(a);
        showDoc(link, origin, link.textContent, '');
        el.docBody.appendChild(p);
      });
    }
    [[el.termsLink, el.terms], [el.privacyLink, el.newsletter]].forEach(function (pair) {
      var link = pair[0], origin = pair[1];
      link.setAttribute('aria-controls', 'oa-doc');
      link.setAttribute('aria-expanded', 'false');
      link.addEventListener('click', function (e) {
        saveDraft();
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // comportamento normale del link
        e.preventDefault();
        if (!sameOrigin(link.href)) { window.open(link.href, '_blank', 'noopener'); return; }
        toggleDoc(link, origin);
      });
    });
    el.docCloseTop.addEventListener('click', closeDoc);
    el.docCloseBottom.addEventListener('click', closeDoc);
    el.doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDoc(); });

    start();
  }

  // Si avvia solo se la pagina contiene <div data-oa-donation-form>. Sulle altre pagine
  // (es. "Danke") lo script serve solo a svuotare la bozza, gia' fatto sopra.
  if (rootEl) {
    init();
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      rootEl = document.querySelector('[data-oa-donation-form]');
      if (rootEl) init();
    });
  }
})();
