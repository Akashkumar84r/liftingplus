/* Authentication, Screens (Login, Buffer, Error, Logout Thank-You),
 * Side Popup Notifications, and Profile Menu controller.
 */
(function () {
  "use strict";

  var $ = function (id) {
    return document.getElementById(id);
  };

  var screens = {
    login: $("authLoginScreen"),
    buffer: $("authBufferScreen"),
    error: $("authErrorScreen"),
    confirm: $("authConfirmScreen"),
    logout: $("authLogoutScreen"),
    app: $("appShell"),
  };

  var el = {
    loginForm: $("loginForm"),
    loginId: $("loginId"),
    loginPassword: $("loginPassword"),
    togglePw: $("togglePw"),
    loginSubmit: $("loginSubmit"),
    loginConfigNote: $("loginConfigNote"),
    bufferTitle: $("bufferTitle"),
    bufferMsg: $("bufferMsg"),
    errorTitle: $("errorTitle"),
    errorMsg: $("errorMsg"),
    errorCode: $("errorCode"),
    errorBadge: $("errorBadge"),
    errorBackBtn: $("errorBackBtn"),
    errorRetryBtn: $("errorRetryBtn"),
    confirmProceedBtn: $("confirmProceedBtn"),
    confirmCancelBtn: $("confirmCancelBtn"),
    returnLoginBtn: $("returnLoginBtn"),
    sidePopupStack: $("sidePopupStack"),
    profileWrap: $("profileWrap"),
    profileBtn: $("profileBtn"),
    profileMenu: $("profileMenu"),
    profileAvatarTxt: $("profileAvatarTxt"),
    profileBtnName: $("profileBtnName"),
    profileUser: $("profileUser"),
    profileSub: $("profileSub"),
    profileStats: $("profileStats"),
    profileAuthBtn: $("profileAuthBtn"),
  };

  var state = {
    firebaseReady: false,
    auth: null,
    db: null,
    user: null,
    busy: false,
    loggingOut: false,
    kickedOut: false,
    pendingUser: null,
    sessionUnsub: null,
    lastAction: null,
  };

  /* ------------------------------------------------------------------ */
  /* Screen switching                                                    */
  /* ------------------------------------------------------------------ */
  function showScreen(name) {
    Object.keys(screens).forEach(function (k) {
      if (screens[k]) screens[k].hidden = k !== name;
    });
    if (name !== "app") {
      closeProfileMenu();
      var mini = $("miniBar");
      if (mini) mini.hidden = true;
    } else if (
      window.CraneApp &&
      typeof window.CraneApp.onShow === "function"
    ) {
      window.CraneApp.onShow();
    }
  }

  function showBuffer(title, message) {
    if (el.bufferTitle) el.bufferTitle.textContent = title || "Please wait...";
    if (el.bufferMsg)
      el.bufferMsg.textContent = message || "Processing your request.";
    showScreen("buffer");
  }

  function showErrorScreen(title, message, code, variant) {
    var isWarn = variant === "warning";
    if (el.errorBadge) {
      el.errorBadge.className =
        "auth-status-badge " + (isWarn ? "warning" : "error");
      el.errorBadge.innerHTML = isWarn ? "&#9888;" : "!";
    }
    if (el.errorTitle)
      el.errorTitle.textContent = title || "Something went wrong";
    if (el.errorMsg)
      el.errorMsg.textContent = message || "Unable to complete authentication.";
    if (el.errorCode) {
      el.errorCode.className = "error-code" + (isWarn ? " warning" : "");
      el.errorCode.textContent = code
        ? isWarn
          ? code
          : "Error code: " + code
        : "";
      el.errorCode.hidden = !code;
    }
    if (el.errorRetryBtn) {
      el.errorRetryBtn.hidden = isWarn;
    }
    showScreen("error");
  }

  /* ------------------------------------------------------------------ */
  /* Side popup notifications                                            */
  /* ------------------------------------------------------------------ */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[c];
    });
  }

  function showSidePopup(title, message, kind) {
    if (!el.sidePopupStack) return;
    var item = document.createElement("div");
    item.className = "side-popup " + (kind || "error");
    item.setAttribute("role", "alert");
    var icon =
      kind === "success"
        ? "&#10003;"
        : kind === "info"
          ? "&#9432;"
          : kind === "warning"
            ? "&#9888;"
            : "!";
    item.innerHTML =
      '<div class="sp-icon" aria-hidden="true">' +
      icon +
      "</div>" +
      '<div class="sp-body"><strong>' +
      esc(title) +
      "</strong><p>" +
      esc(message) +
      "</p></div>" +
      '<button type="button" class="sp-close" aria-label="Dismiss notification">&times;</button>';

    var autoTimer = null;
    var remove = function (tx, ty) {
      if (!item.parentNode) return;
      clearTimeout(autoTimer);
      item.classList.remove("is-swiping");
      if (tx != null || ty != null) {
        item.style.opacity = "0";
        item.style.transform =
          "translate3d(" + (tx || 0) + "px," + (ty || 0) + "px,0)";
      } else {
        item.classList.add("closing");
      }
      setTimeout(function () {
        if (item.parentNode) item.parentNode.removeChild(item);
      }, 220);
    };
    item.querySelector(".sp-close").addEventListener("click", function () {
      remove();
    });

    // Mobile swipe-to-dismiss (left, right, or upward)
    var sw = null;
    item.addEventListener("pointerdown", function (ev) {
      if (window.innerWidth > 900) return;
      if (ev.button && ev.button !== 0) return;
      if (ev.target && ev.target.closest && ev.target.closest(".sp-close"))
        return;
      clearTimeout(autoTimer);
      sw = {
        id: ev.pointerId,
        x0: ev.clientX,
        y0: ev.clientY,
        lastX: ev.clientX,
        lastY: ev.clientY,
        lastT: performance.now(),
        vx: 0,
        vy: 0,
        axis: null,
        dx: 0,
        dy: 0,
      };
      try {
        item.setPointerCapture(ev.pointerId);
      } catch (_) {}
    });

    item.addEventListener("pointermove", function (ev) {
      if (!sw || ev.pointerId !== sw.id) return;
      var rx = ev.clientX - sw.x0,
        ry = ev.clientY - sw.y0;
      if (!sw.axis) {
        if (Math.abs(rx) < 6 && Math.abs(ry) < 6) return;
        if (Math.abs(rx) >= Math.abs(ry)) sw.axis = "x";
        else if (ry < 0) sw.axis = "y";
        else return;
        item.classList.add("is-swiping");
      }
      var now = performance.now(),
        dt = now - sw.lastT;
      if (dt > 4) {
        sw.vx = 0.65 * ((ev.clientX - sw.lastX) / dt) + 0.35 * sw.vx;
        sw.vy = 0.65 * ((ev.clientY - sw.lastY) / dt) + 0.35 * sw.vy;
        sw.lastX = ev.clientX;
        sw.lastY = ev.clientY;
        sw.lastT = now;
      }
      if (sw.axis === "x") {
        sw.dx = rx;
        sw.dy = 0;
        var w = item.offsetWidth || 300;
        item.style.transform = "translate3d(" + rx.toFixed(1) + "px,0,0)";
        item.style.opacity = String(
          Math.max(0.15, 1 - Math.abs(rx) / (w * 0.75)).toFixed(3),
        );
      } else {
        sw.dx = 0;
        sw.dy = Math.min(0, ry);
        var h = item.offsetHeight || 64;
        item.style.transform = "translate3d(0," + sw.dy.toFixed(1) + "px,0)";
        item.style.opacity = String(
          Math.max(0.15, 1 - Math.abs(sw.dy) / (h * 1.1)).toFixed(3),
        );
      }
    });

    var endSwipe = function (ev) {
      if (!sw || ev.pointerId !== sw.id) return;
      var s = sw;
      sw = null;
      try {
        if (item.hasPointerCapture(ev.pointerId))
          item.releasePointerCapture(ev.pointerId);
      } catch (_) {}
      item.classList.remove("is-swiping");
      if (s.axis === "x") {
        var w = item.offsetWidth || 300;
        if (Math.abs(s.dx) > w * 0.28 || Math.abs(s.vx) > 0.35) {
          remove((s.dx >= 0 ? 1 : -1) * Math.max(w * 1.1, 260), 0);
          return;
        }
      } else if (s.axis === "y") {
        if (-s.dy > 28 || s.vy < -0.28) {
          remove(0, -((item.offsetHeight || 70) + 40));
          return;
        }
      }
      item.style.transform = "";
      item.style.opacity = "";
      autoTimer = setTimeout(remove, 4500);
    };
    item.addEventListener("pointerup", endSwipe);
    item.addEventListener("pointercancel", endSwipe);

    el.sidePopupStack.appendChild(item);
    autoTimer = setTimeout(remove, 5500);
  }

  /* ------------------------------------------------------------------ */
  /* Profile menu & website details                                      */
  /* ------------------------------------------------------------------ */
  function formatUserDisplay(user) {
    var label = (user && (user.email || user.uid)) || "Operator";
    var settings = window.AUTH_SETTINGS || {};
    var suffix = settings.loginIdDomain ? "@" + settings.loginIdDomain : "";
    return suffix && label.toLowerCase().endsWith(suffix.toLowerCase())
      ? label.slice(0, label.length - suffix.length)
      : label;
  }

  function updateProfileDetails(user) {
    var D = window.CRANE_DATA || {
      cranes: [],
      configs: [],
      rows: [],
      meta: {},
    };
    if (el.profileStats) {
      var units = D.meta && D.meta.units ? D.meta.units : "m, t, deg";
      el.profileStats.innerHTML =
        "<div><span>Fleet coverage</span><b>" +
        (D.cranes ? D.cranes.length : 0) +
        " cranes</b></div>" +
        "<div><span>Configurations</span><b>" +
        (D.configs ? D.configs.length : 0) +
        "</b></div>" +
        "<div><span>Chart points</span><b>" +
        (D.rows ? D.rows.length.toLocaleString() : 0) +
        "</b></div>" +
        "<div><span>Units</span><b>" +
        esc(units) +
        "</b></div>";
    }

    if (user) {
      var label = user.email || user.uid || "Operator";
      var displayId = formatUserDisplay(user);
      if (el.profileUser) el.profileUser.textContent = displayId;
      if (el.profileBtnName) el.profileBtnName.textContent = displayId;
      if (el.profileSub) el.profileSub.textContent = label + " · Firebase Auth";
      if (el.profileAvatarTxt)
        el.profileAvatarTxt.textContent = displayId.slice(0, 1).toUpperCase();
      if (el.profileAuthBtn) {
        el.profileAuthBtn.textContent = "Log out";
        el.profileAuthBtn.className = "btn danger-outline full";
      }
    } else {
      if (el.profileUser) el.profileUser.textContent = "Guest (Signed out)";
      if (el.profileBtnName) el.profileBtnName.textContent = "Guest";
      if (el.profileSub)
        el.profileSub.textContent = "Sign in to access lift planner";
      if (el.profileAvatarTxt) el.profileAvatarTxt.textContent = "C";
      if (el.profileAuthBtn) {
        el.profileAuthBtn.textContent = "Sign in";
        el.profileAuthBtn.className = "btn full";
      }
    }
  }

  var profileCloseTimer = null;

  function closeProfileMenu() {
    if (!el.profileMenu || !el.profileBtn) return;
    if (el.profileMenu.hidden) return;
    el.profileMenu.classList.remove("is-open");
    el.profileBtn.setAttribute("aria-expanded", "false");
    clearTimeout(profileCloseTimer);
    profileCloseTimer = setTimeout(function () {
      if (!el.profileMenu.classList.contains("is-open")) {
        el.profileMenu.hidden = true;
      }
    }, 220);
  }

  function positionProfileMenu() {
    if (!el.profileMenu || !el.profileBtn) return;
    var r = el.profileBtn.getBoundingClientRect();
    var vw = window.innerWidth,
      vh = window.innerHeight;
    var w = Math.min(310, vw - 20);
    el.profileMenu.style.width = w + "px";
    if (vw <= 900) {
      el.profileMenu.style.left =
        Math.max(10, Math.min(r.right - w, vw - w - 10)) + "px";
      el.profileMenu.style.top = r.bottom + 8 + "px";
      el.profileMenu.style.bottom = "auto";
    } else {
      el.profileMenu.style.left =
        Math.max(10, Math.min(r.left, vw - w - 10)) + "px";
      if (r.top > 340) {
        el.profileMenu.style.bottom = vh - r.top + 8 + "px";
        el.profileMenu.style.top = "auto";
      } else {
        el.profileMenu.style.top = r.bottom + 8 + "px";
        el.profileMenu.style.bottom = "auto";
      }
    }
  }

  function toggleProfileMenu(ev) {
    if (ev) ev.stopPropagation();
    if (!el.profileMenu || !el.profileBtn) return;
    var next =
      el.profileMenu.hidden || !el.profileMenu.classList.contains("is-open");
    if (next) {
      clearTimeout(profileCloseTimer);
      Array.prototype.forEach.call(
        document.querySelectorAll(".csel.open"),
        function (w) {
          w.classList.remove("open");
          var p = w.querySelector(".csel-panel");
          if (p) p.hidden = true;
        },
      );
      el.profileMenu.hidden = false;
      positionProfileMenu();
      el.profileBtn.setAttribute("aria-expanded", "true");
      requestAnimationFrame(function () {
        el.profileMenu.classList.add("is-open");
      });
    } else {
      closeProfileMenu();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Firebase setup & error mapping                                      */
  /* ------------------------------------------------------------------ */
  function isConfigReady(cfg) {
    if (!cfg || !cfg.apiKey || !cfg.authDomain || !cfg.projectId) return false;
    return !/^YOUR_/i.test(cfg.apiKey) && cfg.apiKey.trim().length > 8;
  }

  function resolveEmail(rawId) {
    var v = String(rawId || "").trim();
    if (!v) return "";
    if (v.indexOf("@") !== -1) return v;
    var domain =
      (window.AUTH_SETTINGS && window.AUTH_SETTINGS.loginIdDomain) ||
      "craneplanner.local";
    return v + "@" + domain;
  }

  function friendlyAuthError(err) {
    var code = (err && err.code) || "auth/unknown";
    var msg = (err && err.message) || "Authentication failed.";
    var map = {
      "auth/invalid-email": {
        title: "Invalid Login ID / Email",
        msg: "Please enter a valid email address or operator login ID.",
        fatal: false,
      },
      "auth/user-not-found": {
        title: "Account not found",
        msg: "No user matches that login ID or email address.",
        fatal: false,
      },
      "auth/wrong-password": {
        title: "Incorrect password",
        msg: "The password you entered is incorrect. Please try again.",
        fatal: false,
      },
      "auth/invalid-credential": {
        title: "Invalid credentials",
        msg: "The login ID/email or password is incorrect.",
        fatal: false,
      },
      "auth/user-disabled": {
        title: "Account disabled",
        msg: "This account has been disabled by your administrator.",
        fatal: true,
      },
      "auth/too-many-requests": {
        title: "Too many attempts",
        msg: "Access has been temporarily locked due to repeated failed attempts. Try again later.",
        fatal: true,
      },
      "auth/network-request-failed": {
        title: "Network error",
        msg: "Could not reach Google Firebase Authentication. Check your internet connection and retry.",
        fatal: true,
      },
      "auth/operation-not-allowed": {
        title: "Sign-in method disabled",
        msg: "Email/Password sign-in is not enabled in your Firebase Authentication console.",
        fatal: true,
      },
      "auth/invalid-api-key": {
        title: "Invalid Firebase API key",
        msg: "The apiKey in js/firebase-config.js is invalid. Verify your Firebase project settings.",
        fatal: true,
      },
    };
    var entry = map[code];
    return {
      code: code,
      title: entry ? entry.title : "Authentication error",
      msg: entry ? entry.msg : msg,
      fatal: entry ? entry.fatal : false,
    };
  }

  function minWait(startMs) {
    var target =
      (window.AUTH_SETTINGS && window.AUTH_SETTINGS.bufferMinMs) || 550;
    var elapsed = Date.now() - startMs;
    return Math.max(0, target - elapsed);
  }

  function initFirebase() {
    var cfg = window.FIREBASE_CONFIG;
    if (!isConfigReady(cfg)) {
      if (el.loginConfigNote) el.loginConfigNote.hidden = false;
      state.firebaseReady = false;
      return false;
    }
    if (
      typeof window.firebase === "undefined" ||
      typeof window.firebase.auth !== "function"
    ) {
      showSidePopup(
        "Firebase SDK unavailable",
        "Could not load Google Firebase scripts. Check network access or serve over HTTP(S).",
        "error",
      );
      showErrorScreen(
        "Authentication service unavailable",
        "Google Firebase scripts failed to load. Make sure you have internet access and open the site over http:// or https://.",
        "firebase/sdk-missing",
      );
      return false;
    }
    try {
      if (!window.firebase.apps.length) {
        window.firebase.initializeApp(cfg);
      }
      state.auth = window.firebase.auth();
      state.db =
        typeof window.firebase.firestore === "function"
          ? window.firebase.firestore()
          : null;
      state.firebaseReady = true;
      if (el.loginConfigNote) el.loginConfigNote.hidden = true;
      return true;
    } catch (e) {
      showSidePopup(
        "Firebase init failed",
        e.message || "Check js/firebase-config.js.",
        "error",
      );
      showErrorScreen(
        "Firebase initialization error",
        e.message || "Invalid Firebase configuration.",
        e.code || "firebase/init-error",
      );
      return false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Single-device session lock (latest login kicks out old device)      */
  /* ------------------------------------------------------------------ */
  var SID_PREFIX = "cp_sid_";

  function sessionStorageKey(uid) {
    return SID_PREFIX + String(uid || "");
  }

  function createSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return (
      "sid_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).slice(2, 12)
    );
  }

  function getStoredSessionId(uid) {
    try {
      return window.localStorage.getItem(sessionStorageKey(uid)) || "";
    } catch (_) {
      return "";
    }
  }

  function setStoredSessionId(uid, sid) {
    try {
      window.localStorage.setItem(sessionStorageKey(uid), sid);
    } catch (_) {}
  }

  function clearStoredSessionId(uid) {
    try {
      if (uid) window.localStorage.removeItem(sessionStorageKey(uid));
    } catch (_) {}
  }

  function stopSessionWatch() {
    if (typeof state.sessionUnsub === "function") {
      try {
        state.sessionUnsub();
      } catch (_) {}
      state.sessionUnsub = null;
    }
  }

  function claimSession(uid, sid) {
    setStoredSessionId(uid, sid);
    if (!state.db) return Promise.resolve({ active: false });
    return state.db
      .collection("sessions")
      .doc(uid)
      .set({
        activeSessionId: sid,
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp(),
        device: navigator.userAgent ? navigator.userAgent.slice(0, 120) : "web",
      })
      .then(function () {
        return { active: true };
      })
      .catch(function (err) {
        if (window.console && console.warn) {
          console.warn("Single-device session claim failed:", err);
        }
        showSidePopup(
          "Single-device lock inactive",
          "Enable Cloud Firestore & rules in Firebase Console to enforce single-device login.",
          "warning",
        );
        return { active: false, err: err };
      });
  }

  function kickOutOldDevice(uid) {
    if (state.kickedOut || state.loggingOut) return;
    stopSessionWatch();
    clearStoredSessionId(uid);
    state.kickedOut = true;
    state.busy = true;
    state.user = null;
    updateProfileDetails(null);
    resetLoginInputs();
    if (window.CraneApp && typeof window.CraneApp.resetAll === "function") {
      window.CraneApp.resetAll();
    }

    var finishKick = function () {
      state.busy = false;
      showSidePopup(
        "Logged in on another device",
        "You were signed out because this account was just signed in elsewhere.",
        "warning",
      );
      showErrorScreen(
        "Signed out — New device login",
        "Your account was logged in on another device or browser. Only one active device is allowed at a time, so this device has been signed out.",
        "Active session moved to another device",
        "warning",
      );
    };

    if (state.auth && state.auth.currentUser) {
      state.auth.signOut().then(finishKick, finishKick);
    } else {
      finishKick();
    }
  }

  function watchSession(user, mySid) {
    stopSessionWatch();
    if (!state.db || !user) return;
    var uid = user.uid;
    state.sessionUnsub = state.db
      .collection("sessions")
      .doc(uid)
      .onSnapshot(
        function (doc) {
          if (state.loggingOut || state.kickedOut || !doc || !doc.exists)
            return;
          var data = doc.data() || {};
          if (data.activeSessionId && data.activeSessionId !== mySid) {
            kickOutOldDevice(uid);
          }
        },
        function (err) {
          if (window.console && console.warn) {
            console.warn("Session watcher error:", err);
          }
        },
      );
  }

  function checkExistingSession(uid) {
    if (!state.db || !uid) return Promise.resolve({ hasOther: false });
    var mySid = getStoredSessionId(uid);
    var ref = state.db.collection("sessions").doc(uid);
    var inspect = function (doc) {
      if (doc && doc.exists) {
        var data = doc.data() || {};
        if (data.activeSessionId && data.activeSessionId !== mySid) {
          return { hasOther: true };
        }
      }
      return { hasOther: false };
    };
    return ref
      .get({ source: "server" })
      .then(inspect)
      .catch(function () {
        return ref
          .get()
          .then(inspect)
          .catch(function () {
            return { hasOther: false };
          });
      });
  }

  function completeSignIn(user, t0) {
    var sid = createSessionId();
    return claimSession(user.uid, sid).then(function () {
      setTimeout(
        function () {
          state.busy = false;
          state.pendingUser = null;
          state.user = user;
          updateProfileDetails(user);
          resetLoginInputs();
          if (
            window.CraneApp &&
            typeof window.CraneApp.resetAll === "function"
          ) {
            window.CraneApp.resetAll();
          }
          watchSession(user, sid);
          showScreen("app");
          showSidePopup(
            "Login successful",
            "Signed in as " + formatUserDisplay(user) + ".",
            "success",
          );
        },
        minWait(t0 || Date.now()),
      );
    });
  }

  function verifyAndWatchSession(user) {
    if (!user) return Promise.resolve(false);
    if (!state.db) return Promise.resolve(true);

    var uid = user.uid;
    var mySid = getStoredSessionId(uid);
    var docRef = state.db.collection("sessions").doc(uid);

    var checkDoc = function (doc) {
      if (doc && doc.exists) {
        var data = doc.data() || {};
        if (data.activeSessionId && data.activeSessionId !== mySid) {
          kickOutOldDevice(uid);
          return false;
        }
        if (!data.activeSessionId) {
          if (!mySid) mySid = createSessionId();
          return claimSession(uid, mySid).then(function () {
            watchSession(user, mySid);
            return true;
          });
        }
        watchSession(user, mySid);
        return true;
      }
      if (!mySid) mySid = createSessionId();
      return claimSession(uid, mySid).then(function () {
        watchSession(user, mySid);
        return true;
      });
    };

    return docRef
      .get({ source: "server" })
      .then(checkDoc)
      .catch(function () {
        return docRef
          .get()
          .then(checkDoc)
          .catch(function () {
            if (mySid) watchSession(user, mySid);
            return true;
          });
      });
  }

  /* ------------------------------------------------------------------ */
  /* Auth actions                                                        */
  /* ------------------------------------------------------------------ */
  function resetLoginInputs() {
    if (el.loginId) el.loginId.value = "";
    if (el.loginPassword) {
      el.loginPassword.value = "";
      el.loginPassword.classList.add("pw-masked");
    }
    if (el.togglePw) {
      el.togglePw.textContent = "Show";
      el.togglePw.setAttribute("aria-label", "Show password");
    }
  }

  function handleLoginSubmit(ev) {
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
    if (state.busy) return;

    var rawId = el.loginId ? el.loginId.value.trim() : "";
    var pw = el.loginPassword ? el.loginPassword.value : "";

    if (!rawId) {
      showSidePopup(
        "Missing Login ID",
        "Please enter your Login ID or Email ID.",
        "error",
      );
      if (el.loginId) el.loginId.focus();
      return;
    }
    if (!pw) {
      showSidePopup(
        "Missing Password",
        "Please enter your password to continue.",
        "error",
      );
      if (el.loginPassword) el.loginPassword.focus();
      return;
    }

    if (!state.firebaseReady && !initFirebase()) {
      showSidePopup(
        "Firebase not configured",
        "Add your Firebase credentials in js/firebase-config.js to enable login.",
        "error",
      );
      showErrorScreen(
        "Firebase setup required",
        "Firebase credentials have not been added to js/firebase-config.js yet. Follow the Firebase setup steps to configure Email/Password login.",
        "firebase/not-configured",
      );
      return;
    }

    var email = resolveEmail(rawId);
    state.busy = true;
    state.lastAction = "login";
    var t0 = Date.now();
    showBuffer(
      "Signing you in...",
      "Verifying credentials with Google Firebase",
    );

    state.auth
      .signInWithEmailAndPassword(email, pw)
      .then(function (cred) {
        state.kickedOut = false;
        var user = cred.user;
        return checkExistingSession(user.uid).then(function (res) {
          if (res && res.hasOther) {
            setTimeout(function () {
              state.pendingUser = user;
              showSidePopup(
                "Active session found",
                "Logging in here will log out your previous device.",
                "warning",
              );
              showScreen("confirm");
            }, minWait(t0));
            return;
          }
          return completeSignIn(user, t0);
        });
      })
      .catch(function (err) {
        setTimeout(function () {
          state.busy = false;
          var info = friendlyAuthError(err);
          showSidePopup(info.title, info.msg, "error");
          if (info.fatal) {
            showErrorScreen(info.title, info.msg, info.code);
          } else {
            showScreen("login");
            if (el.loginPassword) el.loginPassword.focus();
          }
        }, minWait(t0));
      });
  }

  function handleLogout() {
    if (state.busy) return;
    closeProfileMenu();
    stopSessionWatch();
    var uid = state.user ? state.user.uid : "";
    var mySid = uid ? getStoredSessionId(uid) : "";
    clearStoredSessionId(uid);
    state.kickedOut = false;
    state.busy = true;
    state.loggingOut = true;
    state.lastAction = "logout";
    var t0 = Date.now();
    showBuffer("Signing out...", "Closing your session securely");

    var finishLogout = function () {
      setTimeout(function () {
        state.busy = false;
        state.loggingOut = false;
        state.user = null;
        updateProfileDetails(null);
        resetLoginInputs();
        if (window.CraneApp && typeof window.CraneApp.resetAll === "function") {
          window.CraneApp.resetAll();
        }
        showScreen("logout");
        showSidePopup(
          "Logout successful",
          "You have been signed out safely.",
          "success",
        );
      }, minWait(t0));
    };

    var clearRemote = Promise.resolve();
    if (state.db && uid && mySid) {
      var ref = state.db.collection("sessions").doc(uid);
      clearRemote = ref
        .get()
        .then(function (doc) {
          if (
            doc &&
            doc.exists &&
            (doc.data() || {}).activeSessionId === mySid
          ) {
            return ref.delete();
          }
        })
        .catch(function () {});
    }

    if (state.auth) {
      clearRemote
        .then(function () {
          return state.auth.signOut();
        })
        .then(finishLogout)
        .catch(function (err) {
          setTimeout(function () {
            state.busy = false;
            state.loggingOut = false;
            var info = friendlyAuthError(err);
            showSidePopup(info.title, info.msg, "error");
            showErrorScreen(info.title, info.msg, info.code);
          }, minWait(t0));
        });
    } else {
      finishLogout();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Initialization & event listeners                                    */
  /* ------------------------------------------------------------------ */
  function bindEvents() {
    if (el.loginSubmit)
      el.loginSubmit.addEventListener("click", handleLoginSubmit);
    [el.loginId, el.loginPassword].forEach(function (inp) {
      if (!inp) return;
      inp.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") handleLoginSubmit(ev);
      });
    });

    if (el.togglePw && el.loginPassword) {
      el.togglePw.addEventListener("click", function () {
        var masked = el.loginPassword.classList.toggle("pw-masked");
        el.togglePw.textContent = masked ? "Show" : "Hide";
        el.togglePw.setAttribute(
          "aria-label",
          masked ? "Show password" : "Hide password",
        );
      });
    }

    if (el.errorBackBtn) {
      el.errorBackBtn.addEventListener("click", function () {
        state.kickedOut = false;
        showScreen("login");
        if (el.loginId) el.loginId.focus();
      });
    }

    if (el.errorRetryBtn) {
      el.errorRetryBtn.addEventListener("click", function () {
        if (initFirebase()) {
          showScreen("login");
          showSidePopup("Ready", "Connection checked. Please sign in.", "info");
        } else {
          showSidePopup(
            "Still unavailable",
            "Firebase configuration or network is still not ready.",
            "error",
          );
        }
      });
    }

    if (el.confirmProceedBtn) {
      el.confirmProceedBtn.addEventListener("click", function () {
        var user = state.pendingUser || (state.auth && state.auth.currentUser);
        if (!user) {
          state.busy = false;
          state.pendingUser = null;
          showScreen("login");
          return;
        }
        var t0 = Date.now();
        showBuffer(
          "Switching device...",
          "Signing out previous device and starting your session",
        );
        completeSignIn(user, t0).catch(function (err) {
          state.busy = false;
          state.pendingUser = null;
          var info = friendlyAuthError(err);
          showSidePopup(info.title, info.msg, "error");
          showErrorScreen(info.title, info.msg, info.code);
        });
      });
    }

    if (el.confirmCancelBtn) {
      el.confirmCancelBtn.addEventListener("click", function () {
        state.pendingUser = null;
        state.loggingOut = true;
        var finishCancel = function () {
          state.busy = false;
          state.loggingOut = false;
          state.user = null;
          updateProfileDetails(null);
          resetLoginInputs();
          showScreen("login");
          showSidePopup(
            "Sign-in cancelled",
            "Your previous device remains signed in.",
            "info",
          );
          if (el.loginId) el.loginId.focus();
        };
        if (state.auth && state.auth.currentUser) {
          state.auth.signOut().then(finishCancel, finishCancel);
        } else {
          finishCancel();
        }
      });
    }

    if (el.returnLoginBtn) {
      el.returnLoginBtn.addEventListener("click", function () {
        state.kickedOut = false;
        showScreen("login");
        if (el.loginId) el.loginId.focus();
      });
    }

    if (el.profileBtn) {
      el.profileBtn.addEventListener("click", toggleProfileMenu);
    }

    if (el.profileAuthBtn) {
      el.profileAuthBtn.addEventListener("click", function () {
        if (state.user) handleLogout();
        else {
          closeProfileMenu();
          showScreen("login");
        }
      });
    }

    document.addEventListener("click", function (ev) {
      if (el.profileWrap && !el.profileWrap.contains(ev.target)) {
        closeProfileMenu();
      }
    });

    document.addEventListener("contextmenu", function (ev) {
      ev.preventDefault();
    });

    document.addEventListener("selectstart", function (ev) {
      if (
        !ev.target ||
        !ev.target.closest ||
        !ev.target.closest("input, textarea")
      ) {
        ev.preventDefault();
      }
    });

    document.addEventListener("keydown", function (ev) {
      var k = String(ev.key || "").toLowerCase();
      if (
        ev.key === "F5" ||
        k === "f5" ||
        ((ev.ctrlKey || ev.metaKey) && k === "r")
      ) {
        ev.preventDefault();
        return;
      }
      if (ev.key === "Escape") closeProfileMenu();
    });
    window.addEventListener("resize", closeProfileMenu);
    window.addEventListener(
      "scroll",
      function (ev) {
        if (!el.profileMenu || el.profileMenu.hidden) return;
        if (ev.target && ev.target.closest && ev.target.closest("#profileMenu"))
          return;
        closeProfileMenu();
      },
      true,
    );
  }

  function start() {
    bindEvents();
    updateProfileDetails(null);

    if (!initFirebase()) {
      // No Firebase config yet or SDK blocked: land on Login screen unless SDK error screen was shown
      if (screens.error && screens.error.hidden) {
        showScreen("login");
      }
      return;
    }

    var t0 = Date.now();
    showBuffer(
      "Checking session...",
      "Connecting to Google Firebase Authentication",
    );
    var firstResolved = false;

    state.auth.onAuthStateChanged(
      function (user) {
        if (state.busy) return; // handled by active login/logout/kick transition
        var delay = firstResolved ? 0 : minWait(t0);
        firstResolved = true;
        if (user) {
          state.kickedOut = false;
          verifyAndWatchSession(user).then(function (ok) {
            if (!ok) return;
            setTimeout(function () {
              if (state.kickedOut || state.loggingOut) return;
              state.user = user;
              updateProfileDetails(user);
              showScreen("app");
            }, minWait(t0));
          });
        } else {
          stopSessionWatch();
          setTimeout(function () {
            state.user = null;
            updateProfileDetails(null);
            if (
              !state.kickedOut &&
              !state.loggingOut &&
              screens.logout.hidden &&
              screens.error.hidden &&
              screens.confirm.hidden
            ) {
              showScreen("login");
            }
          }, delay);
        }
      },
      function (err) {
        var info = friendlyAuthError(err);
        showSidePopup(info.title, info.msg, "error");
        showErrorScreen(info.title, info.msg, info.code);
      },
    );
  }

  window.CraneAuth = {
    showSidePopup: showSidePopup,
    showErrorScreen: showErrorScreen,
  };

  start();
})();
