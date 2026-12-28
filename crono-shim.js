/* Cronoprogramma - collegamento a Supabase TCS
 * Espone window.google.script.run con la stessa interfaccia usata in origine
 * con Apps Script (withSuccessHandler / withFailureHandler / nomeFunzione),
 * così le pagine restano quasi invariate.
 * La chiave "anon" è pubblica per progetto: la sicurezza è nelle policy RLS
 * e nelle funzioni del database (solo i responsabili possono scrivere).
 */
(function () {
  var SUPABASE_URL = 'https://yidtynjmmxwzteylmhdw.supabase.co';
  var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpZHR5bmptbXh3enRleWxtaGR3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0MDIwODksImV4cCI6MjEwNjk3ODA4OX0.Rk7Sex-KYefskxPmY0_mtTgjR_1Jbo36C063Ia1t0Qk';
  // URL dell'app web Apps Script che invia le email (vedi mail/Mail.gs). Vuoto = invio email disattivato.
  var MAIL_URL = 'https://script.google.com/macros/s/AKfycbwy8OEG8Y2x5quLcBjZwwO4Doivtwt2N17y5-EDYNpEkjCaYsBB_z0RMMkiazcepa01bA/exec';

  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });
  window.sb = sb;

  function fail(error) {
    if (!error) return;
    throw new Error(error.message || String(error));
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function addDays(s, n) {
    var d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return fmt(d);
  }
  function mondayOf(s) {
    var d = s ? new Date(s + 'T12:00:00') : new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return fmt(d);
  }
  function rpc(name, args) {
    return sb.rpc(name, args).then(function (r) { fail(r.error); return r.data; });
  }
  function insertRow(table, row) {
    return sb.from(table).insert(row).select('id').single().then(function (r) {
      fail(r.error); return { success: true, id: r.data.id };
    });
  }
  function updateRow(table, id, row) {
    return sb.from(table).update(row).eq('id', id).then(function (r) { fail(r.error); return { success: true }; });
  }
  function deleteRow(table, id) {
    return sb.from(table).delete().eq('id', id).then(function (r) { fail(r.error); return { success: true }; });
  }
  function s(v) { return v == null ? '' : String(v); }

  var API = {
    // ── lettura ──
    getAllData: function (weekMonday) {
      var monday = weekMonday || mondayOf();
      return rpc('cr_get_all', { p_monday: monday }).then(function (d) {
        d.monday = monday;
        d.weekDates = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(monday, i); });
        return d;
      });
    },
    getElencoDipendenti: function () { return rpc('cr_elenco_dipendenti', {}); },
    getWorkerWeek: function (dipendenteId, weekMonday) {
      return rpc('cr_settimana_dipendente', { p_id: dipendenteId, p_monday: weekMonday || mondayOf() });
    },
    // commesse = servizi GeoBadge già sincronizzati (tabella gb_servizi)
    getCommesse: function () {
      var out = [], seen = {}, from = 0, size = 1000;
      function page() {
        return sb.from('gb_servizi').select('cliente,descrizione,azienda').order('descrizione')
          .range(from, from + size - 1).then(function (r) {
            fail(r.error);
            (r.data || []).forEach(function (x) {
              var c = s(x.descrizione).trim();
              if (c && !seen[c]) { seen[c] = 1; out.push({ commessa: c, cliente: s(x.cliente), azienda: s(x.azienda) }); }
            });
            if ((r.data || []).length === size) { from += size; return page(); }
            return out;
          });
      }
      return page();
    },

    // ── dipendenti e mezzi: stessa lista della dashboard Rapportini (tabelle operai / mezzi) ──
    addDipendente: function (d) {
      return rpc('cr_add_dipendente', { p: { nome: s(d.nome), ruolo: s(d.ruolo), telefono: s(d.telefono), email: s(d.email) } });
    },
    updateDipendente: function (id, nome, ruolo, telefono, email) {
      if (id && typeof id === 'object') { var d = id; id = d.id; nome = d.nome; ruolo = d.ruolo; telefono = d.telefono; email = d.email; }
      return rpc('cr_update_dipendente', { p: { id: id, nome: s(nome), ruolo: s(ruolo), telefono: s(telefono), email: s(email) } });
    },
    deleteDipendente: function (id) { return rpc('cr_delete_dipendente', { p_id: id }); },

    addMezzo: function (d) { return rpc('cr_add_mezzo', { p: { nome: s(d.nome), targa: s(d.targa), note: s(d.note) } }); },
    // aggiorna solo i campi presenti (es. {id, inRiparazione:true})
    updateMezzo: function (d) {
      var p = { id: d.id };
      if (d.nome !== undefined) p.nome = s(d.nome);
      if (d.targa !== undefined) p.targa = s(d.targa);
      if (d.note !== undefined) p.note = s(d.note);
      if (d.inRiparazione !== undefined) p.inRiparazione = !!d.inRiparazione;
      return rpc('cr_update_mezzo', { p: p });
    },
    deleteMezzo: function (id) { return rpc('cr_delete_mezzo', { p_id: id }); },

    // ── cantieri ──
    addCantiere: function (d) {
      return insertRow('cr_cantieri', {
        nome: s(d.nome), commessa: s(d.commessa), mezzo: s(d.mezzo),
        attivita: s(d.attivita), stato: s(d.stato) || 'attivo', note: s(d.note)
      });
    },
    updateCantiere: function (d) { return rpc('cr_update_cantiere', { p: d }); },
    deleteCantiere: function (id) { return deleteRow('cr_cantieri', id); },

    // ── pianificazione ──
    addPianificazione: function (d) {
      return rpc('cr_add_pianificazione', { p_dip: d.dipendenteId, p_can: d.cantiereId, p_data: d.data });
    },
    removePianificazione: function (id) { return deleteRow('cr_pianificazione', id); },

    // ── assenze (ferie / malattia) ──
    addAssenza: function (d) { return rpc('cr_add_assenza', { p_dip: d.dipendenteId, p_tipo: d.tipo, p_data: d.data }); },
    removeAssenza: function (id) { return deleteRow('cr_assenze', id); },

    // ── reperibilità ──
    addReperibilita: function (d) { return rpc('cr_add_reperibilita', { p_dip: d.dipendenteId, p_data: d.data }); },
    removeReperibilita: function (id) { return deleteRow('cr_reperibilita', id); },
    copyCell: function (cantiereId, fromDate, toDate) {
      return rpc('cr_copy_cell', { p_can: cantiereId, p_from: fromDate, p_to: toDate });
    },
    copyWeek: function (fromMonday, toMonday) {
      return rpc('cr_copy_week', { p_from: fromMonday, p_to: toMonday });
    },

    // ── email settimanali (tramite Apps Script, che verifica il login Supabase) ──
    inviaNotificheSettimana: function (weekMonday) {
      if (!MAIL_URL) return Promise.reject(new Error('Invio email non ancora configurato (manca MAIL_URL in crono-shim.js)'));
      return sb.auth.getSession().then(function (r) {
        var tok = r.data && r.data.session && r.data.session.access_token;
        if (!tok) throw new Error('Sessione scaduta, rifai il login');
        return fetch(MAIL_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ token: tok, monday: weekMonday })
        });
      }).then(function (resp) { return resp.json(); }).then(function (j) {
        if (!j.success) throw new Error(j.error || 'Invio fallito');
        return j;
      });
    }
  };

  function makeRunner() {
    var ok = function () {}, ko = function (e) { console.error(e); };
    var o = {
      withSuccessHandler: function (f) { ok = f; return o; },
      withFailureHandler: function (f) { ko = f; return o; }
    };
    Object.keys(API).forEach(function (name) {
      o[name] = function () {
        var args = arguments;
        Promise.resolve().then(function () { return API[name].apply(null, args); })
          .then(function (r) { ok(r); }, function (e) { ko(e instanceof Error ? e : new Error((e && e.message) || String(e))); });
      };
    });
    return o;
  }
  window.google = { script: {} };
  Object.defineProperty(window.google.script, 'run', { get: makeRunner });

  window.CronoAuth = {
    session: function () { return sb.auth.getSession().then(function (r) { return r.data.session; }); },
    login: function (email, password) {
      return sb.auth.signInWithPassword({ email: email, password: password }).then(function (r) { fail(r.error); return r.data.session; });
    },
    logout: function () { return sb.auth.signOut(); },
    // true se l'utente loggato è nella tabella responsabili
    isResponsabile: function () {
      return sb.rpc('is_responsabile').then(function (r) { fail(r.error); return r.data === true; });
    }
  };
})();
