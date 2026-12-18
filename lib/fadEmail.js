/**
 * Credenziali FAD: template email (stile PromoFAD) e utilità di rendering.
 * Usato sia dal client (anteprima) sia dalle API di invio (server).
 */

export const FAD_NOTE_REGEX = /<!--FAD:([\s\S]*?)-->/;

export const DEFAULT_FAD_TEMPLATE = {
  subject: 'Credenziali di accesso Corso FAD - {titolo_corso}',
  greeting: 'Gentile {nome} {cognome}',
  intro:
    "Le comunichiamo che è stato abilitato l'accesso al Corso **{titolo_corso}** in modalità **FAD e-learning**, ai sensi del D.Lgs. 81/08 e dell'Accordo Stato-Regioni del 17/04/2025.",
  period: 'Il corso potrà essere svolto **dal {data_inizio} al {data_fine}**.',
  platformLink: '',
  warning:
    'ATTENZIONE: la password va inserita esattamente come indicata sopra, rispettando maiuscole, minuscole e punteggiatura.',
  steps: [
    'Apri il link della piattaforma, inserisca username e password nella schermata di accesso e confermi.',
    'Al primo accesso la piattaforma chiede di completare i dati anagrafici mancanti e di confermare la propria identità: li inserisca per poter proseguire.',
    'Nella sezione "I Miei Corsi" (o nella dashboard) trova il corso a cui è iscritto: clicchi su "Accedi al corso".',
    'Il corso si apre a schermo intero. Nel menu a lato sono elencate le lezioni nell\'ordine previsto: parta dalla prima e prosegua con la freccia "Avanti". Ogni attività si sblocca quando la precedente è stata completata.',
    "Slide, video e documenti vanno visualizzati fino alla fine: l'avanzamento viene registrato in automatico dalla piattaforma.",
    "**IMPORTANTE:** per uscire dal corso usi sempre il tasto \"Esci dall'attività\", in alto. La piattaforma salva l'avanzamento e mostra il riepilogo dei progressi: se esce chiudendo la finestra l'avanzamento potrebbe non essere registrato.",
    'Completate tutte le lezioni si sblocca il test finale: clicchi su "Inizia il test", risponda a tutte le domande e concluda con "Invia tutto e termina".',
  ].join('\n'),
  closing:
    "Il corso è concluso quando il test finale viene superato almeno con la sufficienza. A conclusione potrà scaricare l'attestato dall'area del corso.",
  attachmentsLine:
    'In allegato a questa email sono consultabili la **guida in PDF** e il **video della piattaforma**.',
  support:
    'Per qualsiasi problema di accesso o di funzionamento della piattaforma può cliccare su **Helpdesk** all\'interno della piattaforma oppure contattare il numero **0932 862613**.',
  // dati del corso (valori per i segnaposto)
  courseTitle: '',
  startDate: '',
  endDate: '',
};

export function escapeHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Estrae { username, password } dalla nota del contatto (<!--FAD:{...}-->) */
export function parseFadFromNote(note) {
  if (!note || typeof note !== 'string') return null;
  const m = note.match(FAD_NOTE_REGEX);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1]);
    return obj && (obj.username || obj.password) ? obj : null;
  } catch {
    return null;
  }
}

export function buildFadNote(prevNote, fad) {
  const clean = String(prevNote || '').replace(new RegExp(FAD_NOTE_REGEX.source, 'g'), '').trim();
  const tag = `<!--FAD:${JSON.stringify(fad)}-->`;
  return clean ? `${clean}\n${tag}` : tag;
}

/** Sostituisce i {segnaposto}; i valori sono sempre sanificati in HTML */
function fillPlaceholders(text, vars) {
  return String(text || '').replace(/\{(\w+)\}/g, (m, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] ?? '' : m
  );
}

/** Testo → HTML: escape + **grassetto** */
function inline(text, vars) {
  const filled = fillPlaceholders(escapeHtml(text), mapValues(vars, escapeHtml));
  return filled.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function mapValues(obj, fn) {
  const out = {};
  for (const k of Object.keys(obj)) out[k] = fn(obj[k]);
  return out;
}

export function buildFadVars(template, contact) {
  const fullName = (contact.name || '').trim();
  let nome = contact.firstName || contact.first_name || '';
  let cognome = contact.lastName || contact.last_name || '';
  if (!nome && !cognome && fullName) {
    const parts = fullName.split(/\s+/);
    nome = parts[0] || '';
    cognome = parts.slice(1).join(' ');
  }
  const fad = contact.fad || {};
  return {
    nome,
    cognome,
    nominativo: `${nome} ${cognome}`.trim() || fullName,
    email: contact.email || '',
    username: fad.username || '',
    password: fad.password || '',
    titolo_corso: template.courseTitle || '',
    data_inizio: template.startDate || '',
    data_fine: template.endDate || '',
    link_piattaforma: template.platformLink || '',
    assistenza: template.supportEmail || '',
  };
}

export function renderFadSubject(template, contact) {
  const t = { ...DEFAULT_FAD_TEMPLATE, ...(template || {}) };
  return fillPlaceholders(t.subject, buildFadVars(t, contact)).replace(/\s+/g, ' ').trim();
}

/**
 * Genera l'HTML completo dell'email di credenziali per un singolo contatto.
 * @param {object} opts.hasAttachments  mostra la "riga sugli allegati" solo se ci sono allegati
 */
export function renderFadEmail(template, contact, { hasAttachments = false } = {}) {
  const t = { ...DEFAULT_FAD_TEMPLATE, ...(template || {}) };
  const vars = buildFadVars(t, contact);
  const p = (html) => `<p style="margin:0 0 14px 0;line-height:1.55;">${html}</p>`;

  const steps = String(t.steps || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `<li style="margin:0 0 8px 0;line-height:1.5;">${inline(s, vars)}</li>`)
    .join('');

  const showPeriod = !!(t.startDate && t.endDate && t.period);
  const link = (t.platformLink || '').trim();
  const safeLink = /^https?:\/\//i.test(link) ? escapeHtml(link) : '';

  const credBox = `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:6px 0 18px 0;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;">
      <tr><td style="padding:14px 18px;font-size:15px;line-height:1.8;color:#0f172a;">
        ${safeLink ? `<div><strong>Link piattaforma:</strong> <a href="${safeLink}" style="color:#1d4ed8;">${safeLink}</a></div>` : ''}
        <div><strong>Username:</strong> <span style="font-family:Consolas,monospace;background:#e2e8f0;padding:2px 8px;border-radius:4px;">${escapeHtml(vars.username)}</span></div>
        <div><strong>Password:</strong> <span style="font-family:Consolas,monospace;background:#e2e8f0;padding:2px 8px;border-radius:4px;">${escapeHtml(vars.password)}</span></div>
      </td></tr>
    </table>`;

  const warning = t.warning
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 18px 0;border:1px solid #fca5a5;border-radius:8px;background:#fef2f2;">
         <tr><td style="padding:12px 16px;font-size:14px;line-height:1.5;color:#991b1b;">${inline(t.warning, vars).replace(/^(ATTENZIONE)/, '<strong>$1</strong>')}</td></tr>
       </table>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f1f5f9;padding:24px 0;">
<tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="620" style="max-width:620px;width:100%;background:#ffffff;border-radius:10px;border:1px solid #e2e8f0;">
<tr><td style="padding:28px 32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#0f172a;">
${p(inline(t.greeting, vars) + ',')}
${p(inline(t.intro, vars))}
${showPeriod ? p(inline(t.period, vars)) : ''}
${credBox}
${warning}
${steps ? `<p style="margin:0 0 8px 0;font-weight:bold;">Modalità di accesso e svolgimento</p><ol style="margin:0 0 16px 0;padding-left:22px;">${steps}</ol>` : ''}
${t.closing ? p(inline(t.closing, vars)) : ''}
${hasAttachments && t.attachmentsLine ? p(inline(t.attachmentsLine, vars)) : ''}
${t.support ? p(inline(t.support, vars)) : ''}
</td></tr></table>
</td></tr></table>
</body></html>`;
  return html;
}

// ---------------------------------------------------------------------------
// Personalizzazione per-destinatario nelle campagne normali (segnaposto)
// ---------------------------------------------------------------------------

export const FAD_TOKENS = ['nome', 'cognome', 'nominativo', 'username', 'password'];
export const FAD_TAG = 'fad_credentials';

/** Credenziali del contatto: campo `fad`, oppure tag <!--FAD:{...}--> nella nota */
export function resolveFadForContact(contact) {
  if (!contact) return null;
  if (contact.fad && contact.fad.username && contact.fad.password) return contact.fad;
  const fromNote = parseFadFromNote(contact.note);
  return fromNote && fromNote.username && fromNote.password ? fromNote : null;
}

export function isFadCampaignTags(tags) {
  let t = tags;
  if (typeof t === 'string') {
    try { t = JSON.parse(t); } catch { t = t ? [t] : []; }
  }
  return Array.isArray(t) && t.includes(FAD_TAG);
}

/**
 * Sostituisce {username} {password} {nome} {cognome} {nominativo} con i dati del
 * singolo contatto. Con asHtml=true i valori vengono sanificati (corpo email).
 */
export function applyFadTokens(text, contact, { asHtml = true } = {}) {
  const vars = buildFadVars({}, { ...contact, fad: resolveFadForContact(contact) || {} });
  return String(text || '').replace(/\{(nome|cognome|nominativo|username|password)\}/g, (_, key) => {
    const v = vars[key] ?? '';
    return asHtml ? escapeHtml(v) : v;
  });
}
