(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var token = null;
  var session = null;
  var qrTimer = null;
  var clockTimer = null;
  var failures = 0;
  var windowEnd = 0;
  var ttlMs = 5000;
  var refreshBusy = false;

  try {
    token = sessionStorage.getItem('adminToken') || localStorage.getItem('adminToken');
    if (token) localStorage.setItem('adminToken', token);
  } catch (e) { token = null; }

  function show(view) {
    $('loginView').hidden = view !== 'login';
    $('setupView').hidden = view !== 'setup';
    $('displayView').hidden = view !== 'display';
    $('account').hidden = view === 'login';
  }

  function api(path, options) {
    options = options || {};
    var headers = { Accept: options.accept || 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
    }).then(function (response) {
      if (response.status === 401 && token) {
        signOut();
        throw new Error('Your administrator session expired. Sign in again.');
      }
      if (!response.ok) {
        return response.json().then(function (data) {
          var error = data && data.error;
          var detail = error && error.details && error.details[0];
          var requestError = new Error(detail && detail.message ? detail.message : (error && error.message) || 'Request failed (' + response.status + ').');
          requestError.code = error && error.code;
          throw requestError;
        }, function () { throw new Error('Request failed (' + response.status + ').'); });
      }
      if (options.text) return response.text();
      return response.json();
    }).catch(function (error) {
      if (error instanceof TypeError) throw new Error('Cannot reach the attendance server. Check this computer’s network connection.');
      throw error;
    });
  }

  function signOut() {
    stopQr();
    token = null;
    session = null;
    try {
      sessionStorage.removeItem('adminToken');
      localStorage.removeItem('adminToken');
    } catch (e) { /* storage may be unavailable */ }
    show('login');
  }

  function stopQr() {
    if (qrTimer) clearTimeout(qrTimer);
    if (clockTimer) clearInterval(clockTimer);
    qrTimer = null;
    clockTimer = null;
    refreshBusy = false;
  }

  function showSetup() {
    show('setup');
    $('setupError').textContent = '';
    $('startSession').disabled = false;
  }

  function openDisplay(item) {
    session = item;
    stopQr();
    $('sessionStatus').textContent = 'CONNECTING';
    $('qrImage').hidden = true;
    $('qrMessage').hidden = false;
    $('qrMessage').textContent = 'Loading current QR code…';
    $('qrError').textContent = '';
    show('display');
    refreshQr();
  }

  function refreshQr() {
    if (!session || refreshBusy) return;
    refreshBusy = true;
    var sentAt = Date.now();
    api('/api/qr/current?sessionId=' + encodeURIComponent(session.sessionId))
      .then(function (result) {
        var receivedAt = Date.now();
        var serverTime = Date.parse(result.serverTime);
        var offset = serverTime - (sentAt + receivedAt) / 2;
        windowEnd = Date.parse(result.expiresAt) - offset;
        ttlMs = result.ttlSeconds * 1000;
        return api('/api/qr/image', { method: 'POST', body: { qrToken: result.token }, text: true });
      })
      .then(function (svg) {
        failures = 0;
        $('qrImage').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        $('qrImage').hidden = false;
        $('qrMessage').hidden = true;
        $('sessionStatus').textContent = 'SESSION ACTIVE';
        $('qrError').textContent = '';
        if (clockTimer) clearInterval(clockTimer);
        updateCountdown();
        clockTimer = setInterval(updateCountdown, 100);
        qrTimer = setTimeout(function () {
          refreshBusy = false;
          refreshQr();
        }, Math.max(100, windowEnd - Date.now() + 50));
      })
      .catch(function (error) {
        if (error.code === 'SESSION_NOT_ACTIVE' || error.code === 'SESSION_ENDED' || error.code === 'SESSION_EXPIRED') {
          $('sessionStatus').textContent = 'SESSION ENDED';
          $('qrMessage').textContent = 'This session is no longer active. Return to sessions to start another.';
          $('qrMessage').hidden = false;
          $('qrImage').hidden = true;
          $('qrError').textContent = error.message;
          stopQr();
          return;
        }
        failures += 1;
        $('sessionStatus').textContent = 'RECONNECTING';
        $('qrMessage').textContent = 'Reconnecting to attendance server…';
        $('qrMessage').hidden = false;
        $('qrError').textContent = error.message;
        qrTimer = setTimeout(function () {
          refreshBusy = false;
          refreshQr();
        }, Math.min(3000, 500 * Math.pow(2, Math.max(0, failures - 1))));
      })
      .then(function () { refreshBusy = false; });
  }

  function updateCountdown() {
    var remaining = Math.max(0, windowEnd - Date.now());
    var seconds = Math.ceil(remaining / 1000);
    $('countdown').textContent = String(seconds);
    $('expiryLabel').textContent = seconds > 0 ? 'Current code expires in ' + seconds + ' seconds' : 'Refreshing QR code…';
    var ratio = ttlMs > 0 ? Math.max(0, Math.min(1, remaining / ttlMs)) : 0;
    $('progress').style.width = (ratio * 100) + '%';
    var color = seconds > 2 ? 'var(--ok)' : 'var(--warn)';
    $('countdown').style.color = color;
    $('progress').style.background = color;
    $('qrImage').style.opacity = seconds > 0 ? '1' : '0.2';
  }

  function startSession() {
    $('startSession').disabled = true;
    $('setupError').textContent = '';
    api('/api/sessions').then(function (result) {
      var active = (result.sessions || []).find(function (item) {
        return item.sessionStatus === 'active' && Date.parse(item.expiresAt) > Date.now();
      });
      if (active) {
        openDisplay(active);
        return null;
      }
      return api('/api/admin/classrooms').then(function (roomResult) {
        var room = (roomResult.classrooms || [])[0];
        if (!room) {
          return api('/api/admin/classrooms', {
            method: 'POST',
            body: { classroomId: 'MAIN', name: 'Main Classroom', department: 'General' },
          }).then(function (created) {
            return created.classroom;
          });
        }
        return room;
      }).then(function (room) {
        var start = new Date();
        return api('/api/sessions/create', {
          method: 'POST',
          body: {
            department: room.department,
            classroomId: room.classroomId,
            startTime: start.toISOString(),
            endTime: new Date(start.getTime() + 60 * 60000).toISOString(),
          },
        }).then(function (created) {
          return api('/api/sessions/start', { method: 'POST', body: { sessionId: created.session.sessionId } })
            .catch(function (error) {
              return api('/api/sessions/end', { method: 'POST', body: { sessionId: created.session.sessionId } })
                .then(function () { throw error; }, function (cleanupError) {
                  throw new Error(error.message + ' Could not clean up the unfinished session: ' + cleanupError.message);
                });
            });
        });
      });
    }).then(function (result) {
      if (result && result.session) openDisplay(result.session);
    }).catch(function (error) {
      $('setupError').textContent = error.message;
    }).then(function () { $('startSession').disabled = false; });
  }

  function endSession() {
    if (!session || !window.confirm('End this attendance session? Its QR code will stop immediately.')) return;
    $('endSession').disabled = true;
    api('/api/sessions/end', { method: 'POST', body: { sessionId: session.sessionId } })
      .then(showSetup)
      .catch(function (error) { $('endError').textContent = error.message; })
      .then(function () { $('endSession').disabled = false; });
  }

  $('loginForm').addEventListener('submit', function (event) {
    event.preventDefault();
    $('loginError').textContent = '';
    api('/api/admin/login', {
      method: 'POST',
      body: { username: $('username').value, password: $('password').value },
    }).then(function (result) {
      token = result.token;
      try { localStorage.setItem('adminToken', token); } catch (e) { /* storage may be unavailable */ }
      $('whoName').textContent = result.admin.username;
      $('password').value = '';
      startSession();
    }).catch(function (error) { $('loginError').textContent = error.message; });
  });
  $('startSession').addEventListener('click', startSession);
  $('backSetup').addEventListener('click', function () {
    stopQr();
    showSetup();
  });
  $('endSession').addEventListener('click', endSession);
  $('signOut').addEventListener('click', signOut);

  if (token) {
    $('whoName').textContent = 'Administrator';
    startSession();
  } else {
    show('login');
  }
})();
