import React, { useState } from 'react';
import { Download, Upload, FileSpreadsheet, Trash2, CheckCircle2, AlertCircle, ArrowLeft } from 'lucide-react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabaseClient';
import { buildFadNote } from '../../lib/fadEmail';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function downloadFadTemplate(format = 'xlsx') {
  const rows = [
    { nome: 'Mario', cognome: 'Rossi', email: 'mario.rossi@example.com', username: 'mrossi', password: 'Abc12345!' },
    { nome: 'Anna', cognome: 'Bianchi', email: 'anna.bianchi@example.com', username: 'abianchi', password: 'Xyz67890!' },
  ];
  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Credenziali FAD');
    XLSX.writeFile(wb, 'modello_credenziali_fad.xlsx');
  } else {
    const blob = new Blob(['﻿' + Papa.unparse(rows)], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'modello_credenziali_fad.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
  toast.success('📥 Modello credenziali FAD scaricato');
}

export default function FadImportPanel({ onBack, onClose, onContactsImported }) {
  const [rows, setRows] = useState([]);
  const [fileName, setFileName] = useState('');
  const [listName, setListName] = useState('Corso FAD');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);

  const processData = (data = []) => {
    const processed = data
      .map((row, i) => {
        const keys = Object.keys(row);
        const get = (...names) => {
          for (const n of names) {
            const k = keys.find((k2) => norm(k2) === norm(n));
            if (k && row[k] !== undefined && row[k] !== null) return String(row[k]).trim();
          }
          return '';
        };
        const email = get('email', 'mail', 'e-mail', 'indirizzoemail').toLowerCase();
        return {
          id: `fad-${i}`,
          firstName: get('nome', 'firstname'),
          lastName: get('cognome', 'lastname'),
          email,
          username: get('username', 'user', 'utente', 'login'),
          password: get('password', 'pwd', 'pass'),
          validEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
          selected: true,
        };
      })
      .filter((r) => r.email || r.username || r.firstName || r.lastName);
    setRows(processed);
    if (!processed.length) toast.error('⚠️ Nessuna riga valida. Colonne attese: nome, cognome, email, username, password');
    else toast.success(`✅ Caricate ${processed.length} righe`);
  };

  const handleFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const wb = XLSX.read(evt.target.result, { type: 'array' });
          processData(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false }));
        } catch {
          toast.error('❌ Errore nella lettura del file Excel');
        }
      };
      reader.readAsArrayBuffer(f);
    } else {
      Papa.parse(f, {
        header: true,
        skipEmptyLines: true,
        complete: (r) => processData(r.data),
        error: () => toast.error('❌ Errore nella lettura del file CSV'),
      });
    }
  };

  const isRowOk = (r) => r.validEmail && r.username && r.password;
  const selected = rows.filter((r) => r.selected);
  const importable = selected.filter(isRowOk);

  const runImport = async () => {
    if (!importable.length) return toast.error('⚠️ Nessuna riga valida selezionata (servono email, username e password)');
    setBusy(true);
    setProgress(0);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Utente non autenticato');

      const { data: existing } = await supabase.from('contacts').select('id, email, note').eq('user_id', user.id);
      const byEmail = new Map((existing || []).map((c) => [String(c.email || '').toLowerCase().trim(), c]));

      const ids = [];
      const imported = [];
      let errors = 0;
      let firstErr = '';

      for (let i = 0; i < importable.length; i++) {
        const r = importable[i];
        const fad = { username: r.username, password: r.password };
        const fullName = `${r.firstName} ${r.lastName}`.trim() || r.email;
        const prev = byEmail.get(r.email);
        const now = new Date().toISOString();
        if (prev) {
          const note = buildFadNote(prev.note, fad);
          const { error } = await supabase.from('contacts').update({ note, updated_at: now }).eq('id', prev.id);
          if (error) { errors++; firstErr = firstErr || error.message; }
          else { ids.push(String(prev.id)); imported.push({ ...prev, note }); }
        } else {
          const contact = {
            id: crypto.randomUUID(),
            user_id: user.id,
            name: fullName,
            email: r.email,
            status: 'active',
            note: buildFadNote('', fad),
            created_at: now,
            updated_at: now,
          };
          const { error } = await supabase.from('contacts').insert(contact);
          if (error) { errors++; firstErr = firstErr || error.message; }
          else { ids.push(String(contact.id)); imported.push({ ...contact, firstName: r.firstName, lastName: r.lastName }); byEmail.set(r.email, contact); }
        }
        setProgress(Math.round(((i + 1) / importable.length) * 100));
      }

      if (ids.length && listName.trim()) {
        const listId = crypto.randomUUID();
        const { error: listErr } = await supabase.from('contact_lists').insert({
          id: listId,
          user_id: user.id,
          name: listName.trim(),
          description: `Credenziali FAD (${ids.length} discenti)`,
          contact_count: ids.length,
          contact_ids: ids,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        if (listErr) toast.error(`⚠️ Lista non creata: ${listErr.message}`);
        else {
          try {
            await supabase.from('list_contacts').insert(
              ids.map((cId) => ({ id: crypto.randomUUID(), listId, contactId: cId, addedAt: new Date().toISOString() }))
            );
          } catch {}
        }
      }

      if (ids.length) toast.success(`✅ Importati ${ids.length} contatti con credenziali FAD${errors ? ` (${errors} errori)` : ''}`);
      if (errors) toast.error(`⚠️ ${errors} righe non importate${firstErr ? `: ${firstErr}` : ''}`);
      if (onContactsImported) onContactsImported(imported);
      if (ids.length) onClose?.();
    } catch (err) {
      toast.error(`❌ ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-6 overflow-y-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-indigo-50/60 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/80 rounded-xl">
        <div>
          <h4 className="font-bold text-sm text-indigo-900 dark:text-indigo-200">🔐 Importazione Credenziali FAD</h4>
          <p className="text-xs text-indigo-700 dark:text-indigo-300 mt-1">
            Colonne: <b>nome</b>, <b>cognome</b>, <b>email</b>, <b>username</b>, <b>password</b>. Poi, dalla scheda Contatti, seleziona i discenti e usa «Invia credenziali FAD».
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={onBack} className="px-3 py-2 text-xs font-semibold rounded-lg border border-gray-300 dark:border-slate-600 flex items-center gap-1.5">
            <ArrowLeft className="w-3.5 h-3.5" /> Indietro
          </button>
          <button onClick={() => downloadFadTemplate('xlsx')} className="px-3 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> Modello Excel
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold mb-1">File Excel / CSV</label>
          <label className="flex items-center gap-2 px-3 py-2.5 border-2 border-dashed border-indigo-300 rounded-xl cursor-pointer text-xs">
            <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
            <span className="truncate">{fileName || 'Scegli un file .xlsx / .xls / .csv'}</span>
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleFile} />
          </label>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Nome lista contatti (vuoto = non creare)</label>
          <input
            value={listName}
            onChange={(e) => setListName(e.target.value)}
            className="w-full px-3 py-2.5 text-sm border border-gray-300 dark:border-slate-600 rounded-xl bg-white dark:bg-slate-800"
          />
        </div>
      </div>

      {rows.length > 0 && (
        <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-hidden">
          <div className="max-h-72 overflow-auto">
            <table className="min-w-full text-xs">
              <thead className="bg-gray-50 dark:bg-slate-800 sticky top-0">
                <tr>
                  <th className="px-2 py-2 w-8">
                    <input
                      type="checkbox"
                      checked={selected.length === rows.length}
                      onChange={(e) => setRows((p) => p.map((r) => ({ ...r, selected: e.target.checked })))}
                    />
                  </th>
                  <th className="px-2 py-2 text-left">Nome</th>
                  <th className="px-2 py-2 text-left">Cognome</th>
                  <th className="px-2 py-2 text-left">Email</th>
                  <th className="px-2 py-2 text-left">Username</th>
                  <th className="px-2 py-2 text-left">Password</th>
                  <th className="px-2 py-2 w-8" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100 dark:border-slate-700">
                    <td className="px-2 py-1.5 text-center">
                      <input type="checkbox" checked={r.selected} onChange={() => setRows((p) => p.map((x) => (x.id === r.id ? { ...x, selected: !x.selected } : x)))} />
                    </td>
                    <td className="px-2 py-1.5">{r.firstName}</td>
                    <td className="px-2 py-1.5">{r.lastName}</td>
                    <td className={`px-2 py-1.5 ${r.validEmail ? '' : 'text-red-600 font-semibold'}`}>{r.email || '—'}</td>
                    <td className={`px-2 py-1.5 font-mono ${r.username ? '' : 'text-red-600'}`}>{r.username || 'mancante'}</td>
                    <td className={`px-2 py-1.5 font-mono ${r.password ? '' : 'text-red-600'}`}>{r.password || 'mancante'}</td>
                    <td className="px-2 py-1.5">
                      <button onClick={() => setRows((p) => p.filter((x) => x.id !== r.id))} title="Rimuovi">
                        <Trash2 className="w-3.5 h-3.5 text-red-500" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 text-xs bg-gray-50 dark:bg-slate-800 flex items-center gap-2">
            {importable.length === selected.length ? (
              <CheckCircle2 className="w-4 h-4 text-green-600" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600" />
            )}
            {importable.length} importabili su {selected.length} selezionate (servono email valida, username e password)
          </div>
        </div>
      )}

      {busy && (
        <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
          <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
        </div>
      )}

      <div className="flex justify-end">
        <button
          disabled={busy || !importable.length}
          onClick={runImport}
          className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-2"
        >
          <Upload className="w-4 h-4" />
          {busy ? 'Importazione…' : `Importa ${importable.length} contatti`}
        </button>
      </div>
    </div>
  );
}
