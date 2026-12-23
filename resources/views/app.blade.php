<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Procurement System</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&amp;display=swap" rel="stylesheet">
@vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
<body>

<!-- LOGIN -->
<div id="loginView" class="login-wrap glass-login">
  <div class="login-bg-orb orb-a"></div>
  <div class="login-bg-orb orb-b"></div>
  <div class="login-card glass-login-card">
    <div class="login-header glass-login-header">
      <div class="login-brand-mark">
        <div class="logo-badge glass-logo-badge" id="loginLogoBadge">CIN</div>
      </div>
      <p class="login-eyebrow">Enterprise Procure-to-Receipt</p>
      <h1>Procurement System</h1>
    </div>

    <form id="loginForm" class="glass-login-form" novalidate>
      <div class="form-group">
        <div class="input-wrapper">
          <input type="email" id="loginEmail" name="email" required autocomplete="username" autocapitalize="none" spellcheck="false" placeholder=" ">
          <label for="loginEmail">Email</label>
          <span class="focus-border"></span>
        </div>
      </div>

      <div class="form-group">
        <div class="input-wrapper password-wrapper">
          <input type="password" id="loginPassword" name="password" required autocomplete="current-password" placeholder=" ">
          <label for="loginPassword">Password</label>
          <button type="button" class="password-toggle" id="loginPasswordToggle" aria-label="Tampilkan password" aria-pressed="false">
            <span class="eye-icon"></span>
          </button>
          <span class="focus-border"></span>
        </div>
      </div>

      <div id="loginError" class="form-error glass-form-error"></div>
      <button type="submit" class="btn login-btn-glass btn-block" id="loginSubmitBtn">
        <span class="btn-text">Masuk</span>
      </button>
    </form>

    <div class="demo-box glass-demo-box">
      <p><strong>Akun demo</strong> <span class="muted">(klik untuk mengisi)</span></p>
      <div id="demoAccounts" class="demo-accounts"></div>
    </div>

    <p class="login-foot login-foot-meta">© 2026 Procurement System • Dikembangkan oleh <strong>Cipta Imaji Nusantara</strong></p>
  </div>
</div>

<!-- APP -->
<div id="appView" class="app-shell hidden">
  <aside class="sidebar" id="sidebar">
    <div class="side-brand">
      <div class="side-brand-left">
        <div class="logo-badge light side-logo" id="sideLogoBadge">CIN</div>
        <div class="side-brand-text">
          <strong>Procurement</strong>
          <span>Enterprise Suite</span>
        </div>
      </div>
      <button class="side-collapse-btn" id="sidebarToggle" type="button" title="Ciutkan / Lebarkan sidebar" aria-label="Toggle sidebar">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 18l-6-6 6-6"/></svg>
      </button>
    </div>


    <div class="side-nav-wrap">
      <nav id="mainNav"></nav>
    </div>

    <div class="side-foot">
      <div class="side-foot-company" id="sideCompany">Procurement System</div>
      <div class="side-foot-sub">PR • RFQ • PO • GRN</div>
    </div>
  </aside>
  <div class="main-col">
    <header class="topbar">
      <div><h2 id="pageTitle">Dashboard</h2><p id="pageSub"></p></div>
      <div class="topbar-center">
        <button class="header-widget calendar-widget" id="calendarWidget" type="button" title="Kalender">
          <span class="hw-icon">📅</span>
          <span class="hw-text">
            <strong id="headerDateText">-</strong>
            <small id="headerClockText">-</small>
          </span>
        </button>
        <div class="header-widget weather-widget" id="weatherWidget" title="Cuaca">
          <span class="hw-icon" id="weatherIcon">⛅</span>
          <span class="hw-text">
            <strong id="weatherTemp">Cuaca</strong>
            <small id="weatherDesc">Memuat...</small>
          </span>
        </div>
        <div id="calendarPopup" class="calendar-popup hidden"></div>
      </div>
      <div class="top-actions">
        <div class="bell-wrap">
          <button id="bellBtn" class="icon-btn glass-icon-btn" title="Notifikasi">🔔<span id="bellBadge" class="badge-count hidden">0</span></button>
          <div id="bellPanel" class="bell-panel hidden"></div>
        </div>
        <div class="user-chip header-user-glass" id="headerUserChip">
          <div class="header-avatar" id="headerAvatar">U</div>
          <div class="header-user-meta">
            <strong id="userName"></strong>
            <small id="userRole"></small>
          </div>
          <div class="header-user-status" title="Online"></div>
        </div>
        <button id="logoutBtn" class="btn btn-ghost btn-sm logout-glass">Keluar</button>
      </div>
    </header>
    <main id="page" class="page"></main>
    <footer class="app-footer">
      <span>© 2026 <strong>Procurement System</strong></span>
      <span class="app-footer-sep">•</span>
      <span>Dikembangkan oleh <strong>Cipta Imaji Nusantara</strong></span>
      <span class="app-footer-sep">•</span>
      <span class="muted">PR → RFQ → PO → GRN → MR</span>
    </footer>
  </div>
</div>

<div id="modalRoot"></div>
<div id="toastRoot"></div>
<div id="printArea" class="print-area"></div>

<div id="themeFab" class="theme-fab" title="Ubah warna style">
  <button type="button" id="themeFabBtn" class="theme-fab-btn">🎨</button>
  <div id="themePanel" class="theme-panel hidden">
    <div class="theme-panel-head"><strong>Warna Style</strong><small id="themeNameLabel">Orange</small></div>
    <div class="theme-swatches">
      <button type="button" class="theme-swatch" data-theme="orange" style="--sw:#f28c28"></button>
      <button type="button" class="theme-swatch" data-theme="blue" style="--sw:#2f6fda"></button>
      <button type="button" class="theme-swatch" data-theme="green" style="--sw:#1f9d63"></button>
      <button type="button" class="theme-swatch" data-theme="teal" style="--sw:#0f8b8d"></button>
      <button type="button" class="theme-swatch" data-theme="purple" style="--sw:#7c5cff"></button>
      <button type="button" class="theme-swatch" data-theme="slate" style="--sw:#475569"></button>
    </div>
  </div>
</div>

</body>
</html>
