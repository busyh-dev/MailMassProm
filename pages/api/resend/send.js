import { createClient } from "@supabase/supabase-js";
import { matchAttachmentsForContact } from "../../../lib/matchAttachments";
import { applyFadTokens, resolveFadForContact, isFadCampaignTags } from "../../../lib/fadEmail";
import { getPublicBaseUrl } from "../../../lib/trackingUrl";

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '50mb',
    },
    responseLimit: false,
  },
};

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// ✅ Inietta pixel apertura e traccia i link
const injectTracking = (html, campaignId, recipientEmail, baseUrl) => {
  if (!campaignId || !html) {
    console.log('⚠️ injectTracking: campaignId o html mancante', { campaignId });
    return html;
  }

  const effectiveBaseUrl = (baseUrl || getPublicBaseUrl()).replace(/\/+$/, '');
  const encodedEmail = encodeURIComponent(recipientEmail);

  // ✅ Pixel apertura 1x1 trasparente con fallback compatibilità client di posta
  const openPixelUrl = `${effectiveBaseUrl}/api/track/open?campaign_id=${encodeURIComponent(campaignId)}&recipient=${encodedEmail}`;
  const trackingPixel = `<img src="${openPixelUrl}" width="1" height="1" border="0" style="width:1px !important; min-width:1px !important; height:1px !important; min-height:1px !important; border:0 !important; margin:0 !important; padding:0 !important; opacity:0.01 !important;" alt="" />`;

  // ✅ Riscrivi i link per tracciare i click (escludi tracking e unsubscribe)
  let trackedHtml = html.replace(
    /href="(https?:\/\/[^"]+)"/g,
    (match, url) => {
      if (url.includes('/api/track') || url.includes('unsubscribe')) return match;
      const encodedUrl = encodeURIComponent(url);
      return `href="${effectiveBaseUrl}/api/track/click?campaign_id=${encodeURIComponent(campaignId)}&recipient=${encodedEmail}&url=${encodedUrl}"`;
    }
  );

  // ✅ Aggiungi pixel prima di </body> o alla fine
  if (trackedHtml.includes('</body>')) {
    trackedHtml = trackedHtml.replace('</body>', `${trackingPixel}</body>`);
  } else {
    trackedHtml += trackingPixel;
  }

  return trackedHtml;
};

// ✅ Genera token disiscrizione e sostituisce i placeholder nell'HTML
const injectUnsubscribeLinks = async (html, contactId, contactEmail, campaignId, baseUrl) => {
  const effectiveBaseUrl = (baseUrl || getPublicBaseUrl()).replace(/\/+$/, '');

  // Genera token univoco per questo contatto
  const token = crypto.randomUUID();

  // Salva il token nel database
  const { error } = await supabase.from('unsubscribe_tokens').insert({
    contact_id: contactId,
    campaign_id: campaignId || null,
    token: token,
  });

  if (error) {
    console.error('❌ Errore salvataggio token disiscrizione:', error);
  }

  const unsubscribeUrl = `${baseUrl}/unsubscribe?token=${token}`;
  const browserUrl = `${baseUrl}/api/view-in-browser?campaign_id=${campaignId}&email=${encodeURIComponent(contactEmail)}`;
  const preferencesUrl = `${baseUrl}/preferences?email=${encodeURIComponent(contactEmail)}&token=${token}`;

  // Sostituisce i placeholder nell'HTML
  let finalHtml = html;
  finalHtml = finalHtml.replace(/\{\{UNSUBSCRIBE_LINK\}\}/g, unsubscribeUrl);
  finalHtml = finalHtml.replace(/\{\{BROWSER_LINK\}\}/g, browserUrl);
  finalHtml = finalHtml.replace(/\{\{PREFERENCES_LINK\}\}/g, preferencesUrl);

  // Sostituisce anche nome e email del contatto se presenti
  finalHtml = finalHtml.replace(/\{\{EMAIL\}\}/g, contactEmail);

  return finalHtml;
};

// ✅ Filtra solo allegati con effettivo contenuto (base64) o path/url valido per Resend API
const filterValidAttachments = (attachmentsList) => {
  if (!Array.isArray(attachmentsList)) return [];
  return attachmentsList
    .filter(att => att && ((att.content && typeof att.content === 'string' && att.content.length > 0) || att.path || att.url))
    .map(att => {
      const sanitized = { filename: att.filename || att.name || 'allegato' };
      if (att.content) sanitized.content = att.content;
      if (att.path || att.url) sanitized.path = att.path || att.url;
      return sanitized;
    });
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  const {
    apiKey,
    user_id,
    from,
    to,
    subject,
    html,
    cc,
    bcc,
    attachments,
    campaign_id,
    contacts,
    dynamicAttachments,
    matchMode,
    fadCredentials,
  } = req.body;

  if (!apiKey || !from || !to || !subject || !html) {
    return res.status(400).json({
      success: false,
      message: "Parametri mancanti: apiKey, from, to, subject, html sono obbligatori",
    });
  }

  try {
    const baseUrl = getPublicBaseUrl(req);
    const recipients = Array.isArray(to) ? to : [to];

    // Recupera allegati dal database se non inviati nel payload per evitare superamento limiti Vercel
    let rawAttachments = Array.isArray(attachments) ? attachments : [];
    let isDynamic = dynamicAttachments;
    let effectiveMatchMode = matchMode || 'auto';

    if (rawAttachments.length === 0 && campaign_id) {
      try {
        const { data: dbCamp } = await supabase
          .from('campaigns')
          .select('attachments, tags')
          .eq('id', campaign_id)
          .maybeSingle();
        
        if (dbCamp?.attachments) {
          rawAttachments = Array.isArray(dbCamp.attachments)
            ? dbCamp.attachments
            : JSON.parse(dbCamp.attachments || '[]');
          
          let dbTags = dbCamp.tags;
          if (typeof dbTags === 'string') {
            try { dbTags = JSON.parse(dbTags); } catch { dbTags = dbTags ? [dbTags] : []; }
          }
          if (Array.isArray(dbTags)) {
            if (isDynamic === undefined && (dbTags.includes('dyn_att:true') || dbTags.includes('dynamic_attachments'))) {
              isDynamic = true;
            }
            const mm = dbTags.find(t => String(t).startsWith('match_mode:'));
            if (mm) {
              effectiveMatchMode = mm.replace('match_mode:', '');
            }
          }
        }
      } catch (dbAttErr) {
        console.warn('⚠️ Impossibile recuperare allegati dal DB:', dbAttErr.message);
      }
    }

    // ✅ Se abbiamo la lista contatti con ID, invia email personalizzate per ognuno
    if (contacts && Array.isArray(contacts) && contacts.length > 0) {
      let sentCount = 0;
      let errors = [];

      // 🔐 Credenziali FAD: ogni destinatario riceve SOLO le proprie
      let isFad = fadCredentials === true;
      if (fadCredentials === undefined && campaign_id) {
        try {
          const { data: tagRow } = await supabase.from('campaigns').select('tags').eq('id', campaign_id).maybeSingle();
          isFad = isFadCampaignTags(tagRow?.tags);
        } catch (_) {}
      }

      for (const contact of contacts) {
        try {
          let baseHtml = html;
          let contactSubject = subject;
          if (isFad) {
            let fadContact = contact;
            if (!resolveFadForContact(fadContact)) {
              const { data: dbC } = await supabase
                .from('contacts')
                .select('id, email, name, note')
                .eq('user_id', user_id)
                .ilike('email', contact.email)
                .maybeSingle();
              if (dbC) fadContact = { ...contact, ...dbC, name: contact.name || dbC.name };
            }
            if (!resolveFadForContact(fadContact)) {
              throw new Error('Credenziali FAD mancanti per questo contatto (email non inviata)');
            }
            baseHtml = applyFadTokens(html, fadContact, { asHtml: true });
            contactSubject = applyFadTokens(subject, fadContact, { asHtml: false });
          }

          // 1. Inietta link disiscrizione personalizzati
          let personalizedHtml = await injectUnsubscribeLinks(
            baseHtml,
            contact.id,
            contact.email,
            campaign_id,
            baseUrl
          );

          // 2. Inietta tracking
          personalizedHtml = injectTracking(personalizedHtml, campaign_id, contact.email, baseUrl);

          // 3. Smistamento Allegati Dinamici (Attestati Nominativi)
          let recipientAttachments = rawAttachments;
          const hasCfNamedAttachments = rawAttachments.some(att => {
            const fname = (att.filename || att.name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            return /[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]/i.test(fname) || fname.length >= 11;
          });
          const shouldMatchDynamically = isDynamic || (rawAttachments.length > 1 && hasCfNamedAttachments);

          if (shouldMatchDynamically && rawAttachments.length > 0) {
            recipientAttachments = matchAttachmentsForContact(contact, rawAttachments, { matchMode: effectiveMatchMode });
          }

          const validRecipientAttachments = filterValidAttachments(recipientAttachments);

          // 4. Invia email
          const response = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from,
              to: [contact.email],
              subject: contactSubject,
              html: personalizedHtml,
              cc: cc || [],
              bcc: bcc || [],
              ...(validRecipientAttachments.length > 0 ? { attachments: validRecipientAttachments } : {}),
            }),
          });

          let data;
          const resText = await response.text();
          try {
            data = JSON.parse(resText);
          } catch (_) {
            data = { message: resText || `Errore HTTP ${response.status}` };
          }

          if (!response.ok) {
            console.error(`❌ Errore invio a ${contact.email}:`, data);
            errors.push({ email: contact.email, error: data.message });
          } else {
            sentCount++;
          }

          // ✅ Piccola pausa per evitare rate limiting (50ms tra un invio e l'altro)
          await new Promise(resolve => setTimeout(resolve, 50));

        } catch (contactError) {
          console.error(`❌ Errore contatto ${contact.email}:`, contactError);
          errors.push({ email: contact.email, error: contactError.message });
        }
      }

      return res.status(200).json({
        success: true,
        sent: sentCount,
        errors: errors.length > 0 ? errors : undefined,
        total: contacts.length,
      });
    }

    // ✅ Fallback: invio normale senza token personalizzati (comportamento precedente)
    const recipientForTracking = recipients.length === 1 ? recipients[0] : 'bulk';
    
    // Per invio bulk senza contatti, sostituisce i placeholder con link generici
    let finalHtml = html;
    if (recipients.length === 1) {
      // Se c'è un solo destinatario, cerca il contatto nel DB per generare il token
      const { data: contactData } = await supabase
        .from('contacts')
        .select('id, email')
        .eq('email', recipients[0])
        .single();

      if (contactData) {
        finalHtml = await injectUnsubscribeLinks(
          html,
          contactData.id,
          contactData.email,
          campaign_id,
          baseUrl
        );
      } else {
        // Rimuovi i placeholder se non troviamo il contatto
        finalHtml = html
          .replace(/\{\{UNSUBSCRIBE_LINK\}\}/g, '#')
          .replace(/\{\{BROWSER_LINK\}\}/g, '#')
          .replace(/\{\{PREFERENCES_LINK\}\}/g, '#');
      }
    } else {
      // Invio bulk — rimuovi placeholder
      finalHtml = html
        .replace(/\{\{UNSUBSCRIBE_LINK\}\}/g, '#')
        .replace(/\{\{BROWSER_LINK\}\}/g, '#')
        .replace(/\{\{PREFERENCES_LINK\}\}/g, '#');
    }

    const trackedHtml = injectTracking(finalHtml, campaign_id, recipientForTracking, baseUrl);

    const validBulkAttachments = filterValidAttachments(rawAttachments);

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: recipients,
        subject,
        html: trackedHtml,
        cc: cc || [],
        bcc: bcc || [],
        ...(validBulkAttachments.length > 0 ? { attachments: validBulkAttachments } : {}),
      }),
    });

    let data;
    const resText = await response.text();
    try {
      data = JSON.parse(resText);
    } catch (_) {
      data = { message: resText || `Errore HTTP ${response.status}` };
    }

    if (!response.ok) {
      console.error("❌ Errore Resend:", data);
      return res.status(response.status).json({
        success: false,
        message: data.message || "Errore durante l'invio con Resend",
        error: data,
      });
    }

    return res.status(200).json({
      success: true,
      data,
      sent: recipients.length,
    });

  } catch (error) {
    console.error("❌ Errore send Resend:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Errore durante l'invio",
    });
  }
}
