(function () {
  'use strict';
  var PAGE = 100;
  var $ = function (id) { return document.getElementById(id); };
  var token = null;
  var page = 1, total = 0, loaded = [], tz;

  try {
    token = sessionStorage.getItem('adminToken') || localStorage.getItem('adminToken');
    if (token) localStorage.setItem('adminToken', token);
  } catch (e) { token = null; }

  function show(view) {
    $('loginView').hidden = view !== 'login';
    $('reportView').hidden = view !== 'report';
    $('who').hidden = view !== 'report';
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
      .then(function (res) {
        if (res.status === 401 && token) { signOut(); throw new Error('Your session has ended. Please sign in again.'); }
        if (opts.raw) {
          if (!res.ok) throw new Error('Could not download the report.');
          return res;
        }
        return res.json().then(function (j) {
          if (!res.ok) {
            var e = j && j.error, d = e && e.details && e.details[0];
            throw new Error(d && d.message ? d.message : (e && e.message) || 'Something went wrong.');
          }
          return j;
        });
      }, function () { throw new Error('Cannot reach the server. Check your internet connection.'); });
  }

  function today() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function query(extra) {
    var q = {};
    var map = { from: 'from', to: 'to', facultyId: 'facultyId', department: 'department', classroomId: 'classroomId', status: 'status' };
    Object.keys(map).forEach(function (k) { var v = $(k).value.trim(); if (v) q[map[k]] = v; });
    Object.keys(extra || {}).forEach(function (k) { q[k] = extra[k]; });
    return Object.keys(q).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(q[k]); }).join('&');
  }

  // Times are shown in the college's timezone (sent by the server), the same as the Excel file.
  function time(iso) {
    return iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: tz }) : '—';
  }
  function worked(m) { return m == null ? '—' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }

  function cell(tr, text, cls) {
    var td = document.createElement('td');
    if (cls) { var s = document.createElement('span'); s.className = cls; s.textContent = text; td.appendChild(s); }
    else td.textContent = text;
    tr.appendChild(td);
  }

  function render() {
    var body = $('rows');
    body.textContent = '';
    if (loaded.length === 0) {
      var tr = document.createElement('tr'), td = document.createElement('td');
      td.colSpan = 9; td.className = 'empty'; td.textContent = 'No attendance records match these filters.';
      tr.appendChild(td); body.appendChild(tr);
    }
    loaded.forEach(function (r) {
      var tr = document.createElement('tr');
      cell(tr, r.facultyId); cell(tr, r.facultyName); cell(tr, r.department); cell(tr, r.attendanceDate);
      cell(tr, time(r.checkInTime)); cell(tr, time(r.checkOutTime)); cell(tr, worked(r.workMinutes));
      cell(tr, r.attendanceStatusLabel, 'pill ' + (r.attendanceStatus === 'COMPLETED' ? 'done' : 'open'));
      cell(tr, r.classroomId + (r.checkOutClassroomId && r.checkOutClassroomId !== r.classroomId ? ' → ' + r.checkOutClassroomId : ''));
      body.appendChild(tr);
    });
    var done = loaded.filter(function (r) { return r.attendanceStatus === 'COMPLETED'; }).length;
    $('summary').textContent = total === 0 ? '' :
      'Showing ' + loaded.length + ' of ' + total + ' record' + (total === 1 ? '' : 's') +
      ' · Completed: ' + done + ' · Still checked in: ' + (loaded.length - done);
    $('more').hidden = loaded.length >= total;
  }

  function search(next) {
    $('error').textContent = '';
    page = next;
    $('search').disabled = true;
    api('/api/admin/attendance?' + query({ page: next, limit: PAGE }))
      .then(function (j) {
        total = j.total;
        tz = j.timezone || tz;
        loaded = next === 1 ? j.attendance : loaded.concat(j.attendance);
        render();
      })
      .catch(function (e) { $('error').textContent = e.message; })
      .then(function () { $('search').disabled = false; });
  }

  function download() {
    $('error').textContent = '';
    $('download').disabled = true;
    api('/api/admin/attendance/export?' + query(), { raw: true })
      .then(function (res) { return res.blob(); })
      .then(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'attendance-' + today() + '.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      })
      .catch(function (e) { $('error').textContent = e.message; })
      .then(function () { $('download').disabled = false; });
  }

  function signOut() {
    token = null;
    try {
      sessionStorage.removeItem('adminToken');
      localStorage.removeItem('adminToken');
    } catch (e) { /* ignore */ }
    loaded = []; total = 0;
    show('login');
  }

  function start() {
    show('report');
    $('from').value = today(); $('to').value = today();
    api('/api/admin/classrooms').then(function (j) {
      j.departments.forEach(function (d) {
        var o = document.createElement('option'); o.value = d; o.textContent = d; $('department').appendChild(o);
      });
    }).catch(function () { /* the filter just stays on "All departments" */ });
    loadWindows();
    findFaculty();
    search(1);
  }


  // ---------- faculty master ----------
  function parseCsv(text) {
    var rows = [], row = [], cell = '', q = false, i, ch;
    text = text.replace(/^﻿/, '');
    for (i = 0; i < text.length; i++) {
      ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') q = false;
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
        row = [];
      } else cell += ch;
    }
    row.push(cell);
    if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
    return rows;
  }

  function csvToFaculty(text) {
    var rows = parseCsv(text);
    if (rows.length < 2) throw new Error('The file has no data rows.');
    var head = rows[0].map(function (h) { return h.trim().toLowerCase().replace(/[^a-z]/g, ''); });
    function col(names) {
      for (var n = 0; n < names.length; n++) { var k = head.indexOf(names[n]); if (k >= 0) return k; }
      return -1;
    }
    var cId = col(['facultyid', 'id', 'employeeid']), cName = col(['name', 'facultyname', 'fullname']),
        cDept = col(['department', 'dept']), cMail = col(['email', 'emailid']), cDes = col(['designation']);
    if (cId < 0 || cName < 0 || cDept < 0) throw new Error('The first row must have the columns: Faculty ID, Name, Department.');
    return rows.slice(1).map(function (r) {
      var o = { facultyId: (r[cId] || '').trim(), facultyName: (r[cName] || '').trim(), department: (r[cDept] || '').trim() };
      if (cMail >= 0 && (r[cMail] || '').trim()) o.email = r[cMail].trim();
      if (cDes >= 0 && (r[cDes] || '').trim()) o.designation = r[cDes].trim();
      return o;
    });
  }

  function importFaculty() {
    var f = $('facultyFile').files[0];
    if (!f) { $('importMsg').textContent = 'Choose a CSV file first.'; return; }
    $('importMsg').textContent = 'Uploading…';
    f.text().then(function (text) {
      var list = csvToFaculty(text);
      if (list.length > 2000) throw new Error('Please upload at most 2000 rows at a time.');
      return api('/api/admin/faculty-master/import', { method: 'POST', body: { rows: list } });
    }).then(function (r) {
      var msg = 'Added ' + r.created + ', updated ' + r.updated + (r.rejected.length ? ', skipped ' + r.rejected.length : '') + '.';
      if (r.rejected.length) msg += ' First problem: row ' + r.rejected[0].row + ' – ' + r.rejected[0].reason;
      $('importMsg').textContent = msg;
      findFaculty();
    }).catch(function (e) { $('importMsg').textContent = e.message; });
  }

  function sampleCsv() {
    var blob = new Blob(['﻿Faculty ID,Name,Department\r\nFAC101,Dr. A. Example,CSE\r\n'], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'faculty-list-sample.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function findFaculty() {
    var q = $('facultySearch').value.trim();
    api('/api/admin/faculty-master?limit=100' + (q ? '&search=' + encodeURIComponent(q) : '')).then(function (r) {
      var body = $('facultyRows');
      body.textContent = '';
      if (!r.faculty.length) {
        var tr0 = document.createElement('tr'), td0 = document.createElement('td');
        td0.colSpan = 6; td0.className = 'empty'; td0.textContent = 'No faculty found.';
        tr0.appendChild(td0); body.appendChild(tr0); return;
      }
      r.faculty.forEach(function (f) {
        var tr = document.createElement('tr');
        [f.facultyId, f.facultyName, f.department, f.registration.replace(/_/g, ' ')].forEach(function (t) {
          var td = document.createElement('td'); td.textContent = t; tr.appendChild(td);
        });
        var st = document.createElement('td'), pill = document.createElement('span');
        pill.className = 'pill ' + (f.active ? 'done' : 'off'); pill.textContent = f.active ? 'Active' : 'Inactive';
        st.appendChild(pill); tr.appendChild(st);
        var act = document.createElement('td'), b = document.createElement('button');
        b.className = 'secondary small'; b.type = 'button'; b.textContent = f.active ? 'Deactivate' : 'Activate';
        b.addEventListener('click', function () {
          if (f.active && !window.confirm('Deactivate ' + f.facultyName + '? They will no longer be able to register or mark attendance.')) return;
          api('/api/admin/faculty-master/' + encodeURIComponent(f.facultyId), { method: 'PATCH', body: { active: !f.active } })
            .then(findFaculty).catch(function (e) { $('importMsg').textContent = e.message; });
        });
        act.appendChild(b); tr.appendChild(act);
        body.appendChild(tr);
      });
      if (r.total > r.faculty.length) {
        var tr2 = document.createElement('tr'), td2 = document.createElement('td');
        td2.colSpan = 6; td2.className = 'empty'; td2.textContent = 'Showing the first ' + r.faculty.length + ' of ' + r.total + '. Use the search box to narrow down.';
        tr2.appendChild(td2); body.appendChild(tr2);
      }
    }).catch(function (e) { $('importMsg').textContent = e.message; });
  }

  function loadWindows() {
    api('/api/admin/attendance-settings').then(function (r) {
      var s = r.settings;
      $('tzName').textContent = r.timezone;
      $('winEnabled').checked = !!s.enabled;
      $('ciStart').value = s.checkInStart || ''; $('ciEnd').value = s.checkInEnd || '';
      $('coStart').value = s.checkOutStart || ''; $('coEnd').value = s.checkOutEnd || '';
    }).catch(function (e) { $('winMsg').textContent = e.message; });
  }

  function saveWindows() {
    $('winMsg').textContent = 'Saving…';
    api('/api/admin/attendance-settings', {
      method: 'PUT',
      body: {
        enabled: $('winEnabled').checked,
        checkInStart: $('ciStart').value || null, checkInEnd: $('ciEnd').value || null,
        checkOutStart: $('coStart').value || null, checkOutEnd: $('coEnd').value || null,
      },
    }).then(function () { $('winMsg').textContent = 'Saved. New scans follow these times.'; })
      .catch(function (e) { $('winMsg').textContent = e.message; });
  }

  $('loginForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('loginError').textContent = '';
    api('/api/admin/login', { method: 'POST', body: { username: $('username').value, password: $('password').value } })
      .then(function (j) {
        token = j.token;
        try {
          sessionStorage.setItem('adminToken', token);
          localStorage.setItem('adminToken', token);
        } catch (e) { /* works without storage */ }
        $('whoName').textContent = j.admin.username;
        $('password').value = '';
        start();
      })
      .catch(function (e) { $('loginError').textContent = e.message; });
  });
  $('importFaculty').addEventListener('click', importFaculty);
  $('sampleCsv').addEventListener('click', sampleCsv);
  $('facultyFind').addEventListener('click', findFaculty);
  $('saveWindows').addEventListener('click', saveWindows);
  $('search').addEventListener('click', function () { search(1); });
  $('more').addEventListener('click', function () { search(page + 1); });
  $('download').addEventListener('click', download);
  $('print').addEventListener('click', function () { window.print(); });
  $('signOut').addEventListener('click', signOut);
  $('today').addEventListener('click', function () { $('from').value = today(); $('to').value = today(); search(1); });
  $('clear').addEventListener('click', function () {
    ['from', 'to', 'facultyId', 'department', 'classroomId', 'status'].forEach(function (k) { $(k).value = ''; });
    search(1);
  });
  $('filters').addEventListener('submit', function (ev) { ev.preventDefault(); search(1); });

  if (token) { $('whoName').textContent = 'Administrator'; start(); } else { show('login'); }
})();
