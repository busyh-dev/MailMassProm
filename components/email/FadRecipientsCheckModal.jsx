import React, { useMemo } from 'react';

// Evita che un errore di rendering di questa finestra mandi in crash l'intera dashboard
class FadBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { console.error('FadRecipientsCheckModal error:', err); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4">
        <div className="bg-white rounded-xl p-6 max-w-md text-sm">
          <p className="font-semibold text-red-700 mb-2">Impossibile mostrare la verifica credenziali</p>
          <p className="text-gray-600 mb-4">{String(this.state.err?.message || this.state.err)}</p>
          <button className="px-4 py-2 bg-gray-200 rounded-lg" onClick={() => { this.setState({ err: null }); this.props.onClose?.(); }}>Chiudi</button>
        </div>
      </div>
    );
  }
}
import { X, CheckCircle2, AlertTriangle } from 'lucide-react';
import { resolveFadForContact, applyFadTokens } from '../../lib/fadEmail';

/**
 * Verifica che ogni destinatario abbia le proprie credenziali (username/password)
 * prima di autorizzare l'invio della campagna con credenziali personalizzate.
 */
function FadRecipientsCheckInner({ isOpen, onClose, onVerified, contacts = [], subject = '', bodyHtml = '' }) {
  const rows = useMemo(
    () =>
      (Array.isArray(contacts) ? contacts : [])
        .filter((c) => c && typeof c === 'object')
        .map((c, i) => {
          let fad = null;
          try { fad = resolveFadForContact(c); } catch { fad = null; }
          return {
            id: String(c.id || c.email || i),
            name: String(typeof c.name === 'string' ? c.name : (typeof c.nominativo === 'string' ? c.nominativo : '')),
            email: String(typeof c.email === 'string' ? c.email : ''),
            fad,
          };
        }),
    [contacts]
  );
  if (!isOpen) return null;

  const ok = rows.filter((r) => r.fad);
  const missing = rows.filter((r) => !r.fad);
  const canAuthorize = rows.length > 0 && missing.length === 0;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4">
      <div className="bg-white dark:bg-slate-900 w-full max-w-3xl rounded-2xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">🔐 Verifica credenziali destinatari</h3>
            <p className="text-xs text-gray-500">
              {ok.length} con credenziali · {missing.length} senza · totale {rows.length}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-gray-700"><X className="w-5 h-5" /></button>
        </div>

        <div className="overflow-auto flex-1">
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-gray-500">Nessun destinatario selezionato.</p>
          ) : (
            <table className="min-w-full text-xs">
              <thead className="bg-gray-50 dark:bg-slate-800 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left">Contatto</th>
                  <th className="px-3 py-2 text-left">Email</th>
                  <th className="px-3 py-2 text-left">Username</th>
                  <th className="px-3 py-2 text-left">Password</th>
                  <th className="px-3 py-2 w-8" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={`border-t border-gray-100 dark:border-slate-700 ${r.fad ? '' : 'bg-red-50 dark:bg-red-950/30'}`}>
                    <td className="px-3 py-1.5">{r.name}</td>
                    <td className="px-3 py-1.5">{r.email}</td>
                    <td className="px-3 py-1.5 font-mono">{r.fad?.username || <span className="text-red-600">mancante</span>}</td>
                    <td className="px-3 py-1.5 font-mono">{r.fad ? '••••••••' : <span className="text-red-600">mancante</span>}</td>
                    <td className="px-3 py-1.5">
                      {r.fad ? <CheckCircle2 className="w-4 h-4 text-green-600" /> : <AlertTriangle className="w-4 h-4 text-red-600" />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {canAuthorize && (
          <div className="border-t border-gray-100 dark:border-slate-800 px-5 py-3 max-h-56 overflow-auto bg-gray-50 dark:bg-slate-800/50">
            <p className="text-[11px] font-bold uppercase text-gray-500 mb-1">
              Anteprima per {rows[0].name || rows[0].email}
            </p>
            <p className="text-xs mb-1"><b>Oggetto:</b> {applyFadTokens(String(subject || ''), rows[0], { asHtml: false })}</p>
            <div
              className="text-sm bg-white dark:bg-slate-900 rounded-lg p-3 border border-gray-200 dark:border-slate-700"
              dangerouslySetInnerHTML={{ __html: applyFadTokens(typeof bodyHtml === 'string' ? bodyHtml : '', rows[0], { asHtml: true }) }}
            />
          </div>
        )}

        <div className="px-5 py-4 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <p className="text-xs text-gray-600 dark:text-gray-300">
            {missing.length > 0
              ? 'Togli dai destinatari i contatti senza credenziali, oppure importale dal file Excel (Gestione Importazioni → Credenziali Corso FAD).'
              : 'Ogni contatto riceverà solo la propria username e password.'}
          </p>
          <div className="flex gap-2 shrink-0">
            <button onClick={() => { onVerified?.(false); onClose(); }} className="px-4 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg">
              Chiudi
            </button>
            <button
              disabled={!canAuthorize}
              onClick={() => { onVerified?.(true); onClose(); }}
              className="px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg"
            >
              Autorizza Invio
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function FadRecipientsCheckModal(props) {
  if (!props.isOpen) return null;
  return (
    <FadBoundary onClose={props.onClose}>
      <FadRecipientsCheckInner {...props} />
    </FadBoundary>
  );
}
