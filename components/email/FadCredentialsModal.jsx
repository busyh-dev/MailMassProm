import React, { useEffect, useMemo, useState } from 'react';
import { X, Send, Eye, Paperclip, Trash2, RotateCcw, KeyRound, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabaseClient';
import { useEmailAccounts } from '../../hooks/useEmailAccounts';
import { DEFAULT_FAD_TEMPLATE, parseFadFromNote, renderFadEmail, renderFadSubject } from '../../lib/fadEmail';

const LS_KEY = 'fad_credentials_template_v1';
const IDB_NAME = 'fad_credentials';
const MAX_FILE = 20 * 1024 * 1024;
const MAX_TOTAL = 25 * 1024 * 1024;
const CHUNK = 10;

// --- IndexedDB per gli allegati fissi (restano finché non vengono eliminati) ---
const idb = () =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('attachments', { keyPath: 'name' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const idbAll = async () => {
  try {
    const db = await idb();
    return await new Promise((res, rej) => {
      const r = db.transaction('attachments').objectStore('attachments').getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => rej(r.error);
    });
  } catch { return []; }
};
const idbPut = async (item) => {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('attachments', 'readwrite');
    tx.objectStore('attachments').put(item);
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
};
const idbDel = async (name) => {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('attachments', 'readwrite');
    tx.objectStore('attachments').delete(name);
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
};

const fileToBase64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(file);
  });

const fmtMB = (b) => `${(b / 1024 / 1024).toFixed(2)} MB`;

const Field = ({ label, children, hint }) => (
  <div>
    <label className="block text-[11px] font-bold uppercase tracking-wide text-gray-600 dark:text-gray-300 mb-1">{label}</label>
    {children}
    {hint && <p className="text-[11px] text-gray-500 mt-1">{hint}</p>}
  </div>
);
const inputCls =
  'w-full px-3 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100';

export default function FadCredentialsModal({ show, onClose, selectedContactIds = [] }) {
  const { accounts } = useEmailAccounts();
  const [tpl, setTpl] = useState(DEFAULT_FAD_TEMPLATE);
  const [attachments, setAttachments] = useState([]); // {name,size,type,content}
  const [recipients, setRecipients] = useState([]);
  const [accountEmail, setAccountEmail] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  // carica template salvato + allegati
  useEffect(() => {
    if (!show) return;
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (saved) setTpl({ ...DEFAULT_FAD_TEMPLATE, ...saved });
    } catch {}
    idbAll().then(setAttachments);
  }, [show]);

  // carica i contatti selezionati dal DB (con note → credenziali)
  useEffect(() => {
    if (!show || !selectedContactIds.length) return;
    (async () => {
      const out = [];
      for (let i = 0; i < selectedContactIds.length; i += 100) {
        const ids = selectedContactIds.slice(i, i + 100);
        const { data } = await supabase.from('contacts').select('id, email, name, note').in('id', ids);
        out.push(...(data || []));
      }
      setRecipients(out.map((c) => ({ ...c, fad: parseFadFromNote(c.note) })));
    })();
  }, [show, selectedContactIds]);

  useEffect(() => {
    if (!accountEmail && accounts?.length) {
      setAccountEmail((accounts.find((a) => a.is_default) || accounts[0]).email);
    }
  }, [accounts, accountEmail]);

  const valid = useMemo(() => recipients.filter((r) => r.email && r.fad?.username && r.fad?.password), [recipients]);
  const missing = recipients.length - valid.length;
  const totalSize = attachments.reduce((s, a) => s + (a.size || 0), 0);

  if (!show) return null;

  const set = (k) => (e) => setTpl((p) => ({ ...p, [k]: e.target.value }));

  const saveTemplate = () => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(tpl));
      toast.success('💾 Template di sistema salvato');
    } catch {
      toast.error('Impossibile salvare il template');
    }
  };

  const resetTemplate = () => {
    setTpl((p) => ({
      ...DEFAULT_FAD_TEMPLATE,
      courseTitle: p.courseTitle,
      startDate: p.startDate,
      endDate: p.endDate,
      platformLink: p.platformLink,
    }));
    toast.success('Testi ripristinati ai valori predefiniti');
  };

  const addAttachment = async (e, replaceName) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > MAX_FILE) return toast.error('File troppo grande (max 20 MB): per file più grandi inserisci il link nel testo');
    const others = attachments.filter((a) => a.name !== replaceName);
    if (others.reduce((s, a) => s + a.size, 0) + f.size > MAX_TOTAL) return toast.error('Allegati oltre i 25 MB in tutto');
    try {
      const item = { name: f.name, size: f.size, type: f.type, content: await fileToBase64(f) };
      if (replaceName && replaceName !== f.name) await idbDel(replaceName);
      await idbPut(item);
      setAttachments(await idbAll());
    } catch {
      toast.error('Impossibile salvare l\'allegato');
    }
  };

  const removeAttachment = async (name) => {
    await idbDel(name);
    setAttachments(await idbAll());
  };

  const toContactPayload = (r) => ({ id: r.id, email: r.email, name: r.name, fad: r.fad });

  const preview = () => {
    const sample = valid[0] || { email: 'mario.rossi@example.com', name: 'Mario Rossi', fad: { username: 'mrossi', password: 'Abc12345!' } };
    return { html: renderFadEmail(tpl, sample, { hasAttachments: attachments.length > 0 }), subject: renderFadSubject(tpl, sample) };
  };

  const send = async () => {
    const account = (accounts || []).find((a) => a.email === accountEmail);
    if (!account) return toast.error('Seleziona un account mittente');
    if (!valid.length) return toast.error('Nessun contatto selezionato con username e password');
    if (!tpl.courseTitle.trim() && /\{titolo_corso\}/.test(tpl.subject + tpl.intro)) {
      return toast.error('Inserisci il titolo del corso');
    }
    const provider = account.provider === 'resend' ? 'resend' : 'smtp';
    const apiKey = account.api_key || localStorage.getItem('resend_api_key');
    if (provider === 'resend' && !apiKey) return toast.error('API key Resend mancante');
    if (provider === 'smtp' && !account.smtp) return toast.error('Configurazione SMTP mancante per questo account');
    if (!confirm(`Inviare le credenziali FAD a ${valid.length} contatti? Ciascuno riceverà solo la propria email.`)) return;

    setSending(true);
    setProgress({ done: 0, total: valid.length });
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Utente non autenticato');

      const sample = valid[0];
      const { data: camp, error: campErr } = await supabase
        .from('campaigns')
        .insert([{
          user_id: user.id,
          campaign_name: `Credenziali FAD - ${tpl.courseTitle || 'Corso'} (${new Date().toLocaleDateString('it-IT')})`,
          subject: renderFadSubject(tpl, sample),
          email_content: renderFadEmail(tpl, { ...sample, name: '{nome}', fad: { username: '{username}', password: '********' } }, { hasAttachments: attachments.length > 0 }),
          recipient_list: valid.map((r) => r.email),
          total_recipients: valid.length,
          sender_email: account.email,
          attachments: attachments.map((a) => ({ filename: a.name, content: a.content })),
          total_attachment_size: totalSize,
          status: 'sending',
          tracking_enabled: true,
          open_tracking: true,
          click_tracking: false,
          tags: ['fad_credentials'],
        }])
        .select()
        .single();
      if (campErr) throw new Error(`Impossibile creare la campagna: ${campErr.message}`);

      let sent = 0;
      const failed = [];
      for (let i = 0; i < valid.length; i += CHUNK) {
        const chunk = valid.slice(i, i + CHUNK);
        const resp = await fetch('/api/send-fad-credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id: user.id,
            from: account.email,
            provider,
            smtp: provider === 'smtp' ? account.smtp : undefined,
            apiKey: provider === 'resend' ? apiKey : undefined,
            template: tpl,
            contacts: chunk.map(toContactPayload),
            campaign_id: camp.id,
          }),
        });
        const text = await resp.text();
        let result;
        try { result = JSON.parse(text); } catch { throw new Error(`Errore server (${resp.status})`); }
        if (!result.success) throw new Error(result.message || 'Errore invio');
        sent += result.sent || 0;
        (result.errors || []).forEach((e) => failed.push(e));
        setProgress({ done: Math.min(i + CHUNK, valid.length), total: valid.length });
      }

      await supabase
        .from('campaigns')
        .update({
          status: sent === 0 ? 'failed' : 'sent',
          sent_at: new Date().toISOString(),
          sent_count: sent,
          failed_count: failed.length,
          total_recipients: valid.length,
        })
        .eq('id', camp.id);

      if (failed.length) {
        console.warn('Errori invio FAD:', failed);
        toast.error(`⚠️ ${sent} inviate, ${failed.length} fallite (es. ${failed[0].email}: ${failed[0].error})`, { duration: 8000 });
      } else {
        toast.success(`✅ Credenziali inviate a ${sent} contatti`);
      }
      if (sent > 0) onClose?.();
    } catch (err) {
      toast.error(`❌ ${err.message}`);
    } finally {
      setSending(false);
    }
  };

  const pv = showPreview ? preview() : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-white dark:bg-slate-900 w-full max-w-4xl rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-800 flex flex-col max-h-[92vh] overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 rounded-xl"><KeyRound className="w-5 h-5" /></div>
            <div>
              <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100">Invio credenziali Corso FAD</h3>
              <p className="text-xs text-gray-500">
                {valid.length} destinatari con credenziali su {recipients.length} selezionati — ognuno riceve solo la propria email
              </p>
            </div>
          </div>
          <button onClick={onClose} disabled={sending} className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {missing > 0 && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{missing} contatti selezionati non hanno username/password (importali con «Credenziali Corso FAD») e verranno saltati.</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Account mittente">
              <select value={accountEmail} onChange={(e) => setAccountEmail(e.target.value)} className={inputCls}>
                {(accounts || []).map((a) => <option key={a.id || a.email} value={a.email}>{a.email}</option>)}
              </select>
            </Field>
            <Field label="Titolo del corso ({titolo_corso})">
              <input value={tpl.courseTitle} onChange={set('courseTitle')} className={inputCls} placeholder="Es. Formazione Lavoratori - Rischio Basso" />
            </Field>
            <Field label="Data inizio ({data_inizio})">
              <input value={tpl.startDate} onChange={set('startDate')} className={inputCls} placeholder="gg/mm/aaaa" />
            </Field>
            <Field label="Data fine ({data_fine})" hint="Il periodo compare solo se inizio e fine sono compilati.">
              <input value={tpl.endDate} onChange={set('endDate')} className={inputCls} placeholder="gg/mm/aaaa" />
            </Field>
            <div className="md:col-span-2">
              <Field label="Link piattaforma (compare nel riquadro credenziali)">
                <input value={tpl.platformLink} onChange={set('platformLink')} className={inputCls} placeholder="https://..." />
              </Field>
            </div>
          </div>

          <div className="border border-gray-200 dark:border-slate-700 rounded-xl p-4 space-y-4">
            <h4 className="text-sm font-bold text-gray-900 dark:text-gray-100">Testi dell'email</h4>
            <p className="text-[11px] text-gray-500">
              Segnaposto: {'{nome} {cognome} {username} {password} {titolo_corso} {data_inizio} {data_fine}'}. Per il grassetto scrivi **così**.
            </p>
            <Field label="Oggetto"><input value={tpl.subject} onChange={set('subject')} className={inputCls} /></Field>
            <Field label="Saluto"><input value={tpl.greeting} onChange={set('greeting')} className={inputCls} /></Field>
            <Field label="Frase iniziale"><textarea rows={3} value={tpl.intro} onChange={set('intro')} className={inputCls} /></Field>
            <Field label="Periodo di svolgimento (compare solo se il corso ha data di inizio e di fine)">
              <input value={tpl.period} onChange={set('period')} className={inputCls} />
            </Field>
            <Field label="Avviso in evidenza (riquadro rosso)"><textarea rows={2} value={tpl.warning} onChange={set('warning')} className={inputCls} /></Field>
            <Field label="Modalità di accesso e svolgimento (elenco numerato: un punto per ogni riga)">
              <textarea rows={9} value={tpl.steps} onChange={set('steps')} className={inputCls} />
            </Field>
            <Field label="Frase di chiusura del corso"><textarea rows={2} value={tpl.closing} onChange={set('closing')} className={inputCls} /></Field>

            <Field label="Allegati fissi delle email FAD (guida in PDF, video…)" hint="Restano fissi in ogni invio finché non li elimini o li sostituisci. Massimo 20 MB per file e 25 MB in tutto: per un video più grande inserisci il link nel testo.">
              <div className="border border-gray-200 dark:border-slate-700 rounded-lg divide-y divide-gray-100 dark:divide-slate-700">
                {attachments.length === 0 && <div className="px-3 py-2 text-xs text-gray-500">Nessun allegato</div>}
                {attachments.map((a) => (
                  <div key={a.name} className="px-3 py-2 flex items-center gap-3 text-xs">
                    <Paperclip className="w-3.5 h-3.5 text-blue-600" />
                    <span className="flex-1 truncate font-semibold text-blue-700">{a.name}</span>
                    <span className="text-gray-500">{fmtMB(a.size)}</span>
                    <label className="px-2 py-1 border border-gray-300 rounded-md cursor-pointer font-semibold">
                      Sostituisci
                      <input type="file" className="hidden" onChange={(e) => addAttachment(e, a.name)} />
                    </label>
                    <button onClick={() => removeAttachment(a.name)} title="Elimina"><Trash2 className="w-4 h-4 text-red-500" /></button>
                  </div>
                ))}
              </div>
              <label className="inline-flex items-center gap-2 mt-2 px-3 py-1.5 text-xs font-semibold border border-gray-300 rounded-lg cursor-pointer">
                <Paperclip className="w-3.5 h-3.5" /> Aggiungi allegato
                <input type="file" className="hidden" onChange={(e) => addAttachment(e)} />
              </label>
              <span className="ml-2 text-[11px] text-gray-500">Totale: {fmtMB(totalSize)}</span>
            </Field>

            <Field label="Riga sugli allegati (compare nell'email solo se hai inserito almeno un allegato)">
              <textarea rows={2} value={tpl.attachmentsLine} onChange={set('attachmentsLine')} className={inputCls} />
            </Field>
            <Field label="Assistenza tecnica"><textarea rows={2} value={tpl.support} onChange={set('support')} className={inputCls} /></Field>

            <div className="flex gap-2">
              <button onClick={resetTemplate} className="px-3 py-2 text-xs font-semibold border border-gray-300 dark:border-slate-600 rounded-lg flex items-center gap-1.5">
                <RotateCcw className="w-3.5 h-3.5" /> Ripristina predefiniti
              </button>
              <button onClick={saveTemplate} className="px-3 py-2 text-xs font-semibold bg-blue-600 text-white rounded-lg">
                Salva template di sistema
              </button>
            </div>
          </div>

          {pv && (
            <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <div className="px-3 py-2 text-xs bg-gray-50 dark:bg-slate-800"><b>Oggetto:</b> {pv.subject}</div>
              <iframe title="Anteprima" srcDoc={pv.html} sandbox="" className="w-full h-[480px] bg-white" />
            </div>
          )}

          {sending && (
            <div>
              <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
                <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              </div>
              <p className="text-xs text-gray-500 mt-1">Invio in corso: {progress.done} di {progress.total}…</p>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-100 dark:border-slate-800 flex justify-end gap-2">
          <button onClick={() => setShowPreview((v) => !v)} className="px-4 py-2 text-sm font-semibold border border-gray-300 dark:border-slate-600 rounded-xl flex items-center gap-2">
            <Eye className="w-4 h-4" /> {showPreview ? 'Nascondi anteprima' : 'Anteprima'}
          </button>
          <button
            onClick={send}
            disabled={sending || !valid.length}
            className="px-5 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl flex items-center gap-2"
          >
            <Send className="w-4 h-4" /> {sending ? 'Invio…' : `Invia a ${valid.length} contatti`}
          </button>
        </div>
      </div>
    </div>
  );
}
