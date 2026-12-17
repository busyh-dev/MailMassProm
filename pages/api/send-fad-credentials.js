import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { getPublicBaseUrl } from "../../lib/trackingUrl";
import { renderFadEmail, renderFadSubject } from "../../lib/fadEmail";

export const config = {
  api: {
    bodyParser: { sizeLimit: "4mb" },
    responseLimit: false,
  },
};

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

function addOpenPixel(html, campaignId, recipient, baseUrl) {
  if (!campaignId) return html;
  const url = `${baseUrl}/api/track/open?campaign_id=${encodeURIComponent(campaignId)}&recipient=${encodeURIComponent(recipient)}`;
  const pixel = `<img src="${url}" width="1" height="1" border="0" style="width:1px;height:1px;border:0;opacity:0.01;" alt="" />`;
  return html.includes("</body>") ? html.replace("</body>", `${pixel}</body>`) : html + pixel;
}

/**
 * Invio massivo credenziali FAD: ogni contatto riceve SOLO la propria email
 * con le proprie credenziali (username/password). Chiamata a blocchi dal client.
 * Gli allegati fissi vengono letti dalla campagna (campaign_id), mai dal body.
 */
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, message: "Metodo non consentito" });
  }

  const { user_id, from, provider, smtp, apiKey, template, contacts, campaign_id } = req.body || {};

  if (!user_id || !from || !template || !Array.isArray(contacts) || contacts.length === 0) {
    return res.status(400).json({ success: false, message: "Parametri mancanti (user_id, from, template, contacts)" });
  }
  if (contacts.length > 50) {
    return res.status(400).json({ success: false, message: "Massimo 50 contatti per richiesta" });
  }
  if (provider === "resend") {
    if (!apiKey) return res.status(400).json({ success: false, message: "API key Resend mancante" });
  } else if (!smtp || !smtp.host || !smtp.user || !smtp.pass) {
    return res.status(400).json({ success: false, message: "Configurazione SMTP mancante o incompleta" });
  }

  try {
    // Allegati fissi dalla campagna (verifica che appartenga all'utente)
    let attachments = [];
    if (campaign_id) {
      const { data: camp } = await supabase
        .from("campaigns")
        .select("attachments")
        .eq("id", campaign_id)
        .eq("user_id", user_id)
        .maybeSingle();
      if (camp?.attachments) {
        try {
          attachments = Array.isArray(camp.attachments) ? camp.attachments : JSON.parse(camp.attachments || "[]");
        } catch {
          attachments = [];
        }
      }
    }
    attachments = attachments.filter((a) => a && a.content);

    const transporter =
      provider === "resend"
        ? null
        : nodemailer.createTransport({
            host: smtp.host,
            port: smtp.port || 587,
            secure: smtp.secure || false,
            auth: { user: smtp.user, pass: smtp.pass },
          });

    const baseUrl = getPublicBaseUrl(req);
    let sent = 0;
    const errors = [];

    for (const c of contacts) {
      const email = (c.email || "").trim();
      try {
        if (!email) throw new Error("Email mancante");
        if (!c.fad || !c.fad.username || !c.fad.password) throw new Error("Username/password mancanti");

        const subject = renderFadSubject(template, c);
        const html = addOpenPixel(
          renderFadEmail(template, c, { hasAttachments: attachments.length > 0 }),
          campaign_id,
          email,
          baseUrl
        );

        if (provider === "resend") {
          const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from,
              to: [email],
              subject,
              html,
              attachments: attachments.map((a) => ({ filename: a.filename || a.name || "allegato", content: a.content })),
            }),
          });
          if (!r.ok) {
            const t = await r.text();
            throw new Error(`Resend ${r.status}: ${t.slice(0, 200)}`);
          }
        } else {
          await transporter.sendMail({
            from,
            to: email,
            subject,
            html,
            attachments: attachments.map((a) => ({
              filename: a.filename || a.name || "allegato",
              content: a.content,
              encoding: "base64",
            })),
          });
        }
        sent++;

        if (campaign_id) {
          try {
            await supabase.from("campaign_recipients").upsert(
              {
                id: crypto.randomUUID(),
                campaign_id,
                email,
                name: c.name || email.split("@")[0],
                codice_fiscale: "",
                status: "sent",
                opened: false,
                read: false,
                sent_at: new Date().toISOString(),
              },
              { onConflict: "campaign_id,email" }
            );
          } catch (rErr) {
            console.warn("⚠️ Log recipient FAD:", rErr.message);
          }
        }
      } catch (err) {
        errors.push({ email, error: err.message });
      }
    }

    return res.status(200).json({ success: true, sent, failed: errors.length, errors });
  } catch (error) {
    console.error("❌ send-fad-credentials:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
}
