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
    errorBackBtn: $("errorBackBtn"),
    errorRetryBtn: $("errorRetryBtn"),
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
    user: null,
    busy: false,
    loggingOut: false,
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

  function showErrorScreen(title, message, code) {
    if (el.errorTitle)
      el.errorTitle.textContent = title || "Something went wrong";
    if (el.errorMsg)
      el.errorMsg.textContent = message || "Unable to complete authentication.";
    if (el.errorCode) {
      el.errorCode.textContent = code ? "Error code: " + code : "";
      el.errorCode.hidden = !code;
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
      kind === "success" ? "&#10003;" : kind === "info" ? "&#9432;" : "!";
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

    var remove = function () {
      if (!item.parentNode) return;
      item.classList.add("closing");
      setTimeout(function () {
        if (item.parentNode) item.parentNode.removeChild(item);
      }, 220);
    };
    item.querySelector(".sp-close").addEventListener("click", remove);
    el.sidePopupStack.appendChild(item);
    setTimeout(remove, 5500);
  }

  /* ------------------------------------------------------------------ */
  /* Profile menu & website details                                      */
  /* ------------------------------------------------------------------ */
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
      var settings = window.AUTH_SETTINGS || {};
      var suffix = settings.loginIdDomain ? "@" + settings.loginIdDomain : "";
      var displayId =
        suffix && label.toLowerCase().endsWith(suffix.toLowerCase())
          ? label.slice(0, label.length - suffix.length)
          : label;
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
        setTimeout(function () {
          state.busy = false;
          state.user = cred.user;
          updateProfileDetails(cred.user);
          resetLoginInputs();
          if (
            window.CraneApp &&
            typeof window.CraneApp.resetAll === "function"
          ) {
            window.CraneApp.resetAll();
          }
          showScreen("app");
        }, minWait(t0));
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
      }, minWait(t0));
    };

    if (state.auth) {
      state.auth
        .signOut()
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

    if (el.returnLoginBtn) {
      el.returnLoginBtn.addEventListener("click", function () {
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
        if (state.busy) return; // handled by active login/logout transition
        var delay = firstResolved ? 0 : minWait(t0);
        firstResolved = true;
        setTimeout(function () {
          state.user = user;
          updateProfileDetails(user);
          if (user) {
            showScreen("app");
          } else if (
            !state.loggingOut &&
            screens.logout.hidden &&
            screens.error.hidden
          ) {
            showScreen("login");
          }
        }, delay);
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
