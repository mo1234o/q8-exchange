// Shared front-end logic for Q8 Exchange

const BANKS = [
  // English
  'Ahlibank',
  'Attijari Bank',
  'Bank Transfer',
  'Bank Transfer (Middle East)',
  'Boubyan Bank (K.S.C) (Boubyan)',
  'Burgan Bank (K.S.C) (Burgan)',
  'Gulf Bank (K.S.C) (GBK)',
  'International Wire (SWIFT)',
  'Kuwait Finance House (KFH)',
  'National Bank of Kuwait (K.S.C) (NBK)',
  'LinkAja',
  'Payme.io',
  'PayPal',
  'Perfect Money',
  'Revolut',
  'Skrill (Moneybookers)',
  'Wise (formerly TransferWise)',
  // Arabic (Kuwait common)
  'بيت التمويل الكويتي (KFH)',
  'البنك الوطني (NBK)',
  'بنك بوبيان',
  'بنك برقان',
  'بنك الخليج',
  'الأهلي بنك',
  'تحويل بنكي محلي',
  'حوالة دولية (SWIFT)'
];

// Kuwait-only banks list (exact names per requirement)
const KUWAIT_BANKS = [
  'Ahlibank',
  'Attijari Bank',
  'Bank Transfer',
  'Bank Transfer (Middle East)',
  'Boubyan Bank (K.S.C) (Boubyan)',
  'Burgan Bank (K.S.C) (Burgan)',
  'Gulf Bank (K.S.C) (GBK)',
  'International Wire (SWIFT)',
  'Kuwait Finance House (KFH)',
  'LinkAja',
  'National Bank of Kuwait (K.S.C) (NBK)',
  'Payme.io',
  'PayPal',
  'Perfect Money',
  'Revolut',
  'Skrill (Moneybookers)',
  'Wise (formerly TransferWise)'
];

// Helpers
const qs = (sel) => document.querySelector(sel);
const qsa = (sel) => Array.from(document.querySelectorAll(sel));
const CURRENCY_SYMBOL = { BTC: '₿', ETH: 'Ξ', USDT: '₮', KWD: 'د.ك' };
const CURRENCY_DECIMALS = { BTC: 8, ETH: 8, USDT: 8, KWD: 3 };
const fmt = (n, d=6) => Number(n || 0).toFixed(d);
const fmtByCur = (n, cur) => {
  const dec = CURRENCY_DECIMALS[cur] ?? 6;
  const num = Number(n || 0);
  if (!isFinite(num)) return (0).toFixed(dec);
  return num.toFixed(dec);
};

function populateBanksList(containerId = 'banksList', options = {}) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  const list = options.onlyKuwait ? KUWAIT_BANKS : BANKS;
  list.forEach((name) => {
    const id = `bank_${name.replace(/[^a-z0-9]+/gi, '_')}`;
    const div = document.createElement('div');
    div.className = 'payment-method-card';
    div.innerHTML = `
      <div class="d-flex align-items-center">
        <input type="radio" name="payment_method" value="${name}" class="me-3">
        <div>
          <h6 class="mb-1">${name}</h6>
        </div>
      </div>`;
    div.addEventListener('click', (ev) => {
      qsa('.payment-method-card').forEach(c => c.classList.remove('selected'));
      div.classList.add('selected');
      div.querySelector('input[type=radio]').checked = true;
      const bankInput = document.getElementById('bank');
      if (bankInput) bankInput.value = name;
    });
    container.appendChild(div);
  });
}

async function fetchRate(from, to, amount) {
  const url = `/api/rates?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&amount=${encodeURIComponent(amount)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('rate fetch failed');
  return await res.json();
}

function startCountdown(seconds = 60*60 - 6) {
  const el = document.getElementById('countdown');
  if (!el) return;
  let left = seconds;
  const timer = setInterval(() => {
    const m = Math.floor(left / 60).toString().padStart(2,'0');
    const s = (left % 60).toString().padStart(2,'0');
    el.textContent = `${m}:${s}`;
    if (left <= 0) { clearInterval(timer); el.textContent = 'انتهت المهلة الزمنية'; }
    left--;
  }, 1000);
}

function handleIndexPage() {
  const sendAmount = qs('#sendAmount');
  const fromSel = qs('#fromCurrency');
  const toSel = qs('#toCurrency');
  const receiveAmount = qs('#receiveAmount');
  const rateInput = qs('#currentRate');
  const summaryBox = qs('#summaryBox');
  const swapBtn = qs('#swapBtn');

  if (!sendAmount || !fromSel || !toSel) return;

  // decorate select options with symbols once
  [fromSel, toSel].forEach(sel => {
    Array.from(sel.options).forEach(opt => {
      const code = opt.value;
      const sym = CURRENCY_SYMBOL[code] ? ` (${CURRENCY_SYMBOL[code]})` : '';
      opt.textContent = `${code}${sym}`;
    });
  });

  // normalize input to avoid scientific notation like 1e-8
  const normalizeInput = () => {
    const v = String(sendAmount.value || '').trim();
    if (!v) return;
    if (/e/i.test(v)) {
      const amount = Number(v);
      sendAmount.value = fmtByCur(amount, fromSel.value);
    }
  };

  const update = async () => {
    const amount = parseFloat(sendAmount.value) || 0;
    const from = fromSel.value;
    const to = toSel.value;
    if (amount <= 0) { summaryBox.style.display = 'none'; receiveAmount.value=''; return; }
    try {
      const data = await fetchRate(from, to, amount);
      receiveAmount.value = fmtByCur(data.total, to);
      rateInput.value = data.rate;
      summaryBox.style.display = 'block';
      qs('#summaryAmount').textContent = `${fmtByCur(amount, from)} ${from} ${CURRENCY_SYMBOL[from] ? '('+CURRENCY_SYMBOL[from]+')' : ''}`;
      qs('#summaryRate').textContent = `1 ${from} ${CURRENCY_SYMBOL[from] ? '('+CURRENCY_SYMBOL[from]+')' : ''} = ${fmt(data.rate, 6)} ${to} ${CURRENCY_SYMBOL[to] ? '('+CURRENCY_SYMBOL[to]+')' : ''}`;
      qs('#summaryNetworkFee').textContent = `${fmtByCur(data.network_fee, data.network_fee_currency)} ${data.network_fee_currency}`;
      qs('#summaryProcessingFee').textContent = `${fmtByCur(data.processing_fee, to)} ${to}`;
      qs('#summaryTotal').textContent = `${fmtByCur(data.total, to)} ${to} ${CURRENCY_SYMBOL[to] ? '('+CURRENCY_SYMBOL[to]+')' : ''}`;
    } catch (e) {
      console.error(e);
    }
  };

  // periodic refresh
  let timer = setInterval(update, 2000);
  ['input','change'].forEach(evt => {
    sendAmount.addEventListener(evt, () => { normalizeInput(); update(); });
    fromSel.addEventListener(evt, update);
    toSel.addEventListener(evt, update);
  });

  if (swapBtn) {
    swapBtn.addEventListener('click', () => {
      const tmp = fromSel.value; fromSel.value = toSel.value; toSel.value = tmp; update();
    });
  }

  const form = document.getElementById('exchangeForm');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const state = {
      from: fromSel.value,
      to: toSel.value,
      amount: parseFloat(sendAmount.value) || 0,
      rate: parseFloat(rateInput.value) || 0,
      total: parseFloat(receiveAmount.value) || 0
    };
    sessionStorage.setItem('q8_state', JSON.stringify(state));
    window.location.href = '/payment.html';
  });

  // initial
  update();
}

function handlePaymentPage() {
  const form = document.getElementById('paymentForm');
  const saved = sessionStorage.getItem('q8_state');
  if (!saved) { window.location.href = '/'; return; }
  const state = JSON.parse(saved);
  // Only show Kuwait banks if destination is KWD
  populateBanksList('banksList', { onlyKuwait: state.to === 'KWD' });

  // Fill compact summary with symbols
  const fromSym = CURRENCY_SYMBOL[state.from] ? ` (${CURRENCY_SYMBOL[state.from]})` : '';
  const toSym = CURRENCY_SYMBOL[state.to] ? ` (${CURRENCY_SYMBOL[state.to]})` : '';
  const payFromEl = qs('#paySummaryFrom');
  const payToEl = qs('#paySummaryTo');
  const payAmtEl = qs('#paySummaryAmount');
  if (payFromEl) payFromEl.textContent = `${state.from}${fromSym}`;
  if (payToEl) payToEl.textContent = `${state.to}${toSym}`;
  if (payAmtEl) payAmtEl.textContent = `${fmtByCur(state.total, state.to)} ${state.to}${toSym}`;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bank = (qs('#bank').value || '').trim();
    const recipient_name = (qs('#recipientName').value || '').trim();
    const account_number = (qs('#accountNumber').value || '').trim();
    const qrFile = qs('#qrFile')?.files?.[0] || null;
    if (!bank) { alert('الرجاء اختيار البنك'); return; }

    try {
      const fd = new FormData();
      fd.set('from', state.from);
      fd.set('to', state.to);
      fd.set('amount', String(state.amount));
      fd.set('rate', String(state.rate));
      fd.set('bank', bank);
      fd.set('recipient_name', recipient_name);
      fd.set('account_number', account_number);
      if (qrFile) fd.append('qr', qrFile);

      const res = await fetch('/api/order', {
        method: 'POST',
        body: fd
      });
      if (!res.ok) throw new Error('order failed');
      const order = await res.json();
      sessionStorage.setItem('q8_order', JSON.stringify(order));
      window.location.href = `/confirm.html?id=${order.id}`;
    } catch (err) {
      console.error(err);
      alert('تعذر إنشاء الطلب. حاول مرة أخرى.');
    }
  });
}

function handleConfirmPage() {
  startCountdown();
  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  const localOrder = sessionStorage.getItem('q8_order');

  const render = (order) => {
    const addr = order.walletAddress;
    const from = order.from;
    const sym = CURRENCY_SYMBOL[from] ? ` (${CURRENCY_SYMBOL[from]})` : '';
    const amount = order.amount;
    document.getElementById('walletAddress').textContent = addr;
    document.getElementById('amountToSend').textContent = `${fmtByCur(amount, from)} ${from}${sym}`;
    document.getElementById('sendInstruction').textContent = `أرسل ${from}${sym} إلى هذا العنوان`;
    document.getElementById('addressLabel').textContent = `عنوان ${from}${sym}`;
    document.getElementById('walletHint').textContent = (from === 'BTC') ? 'Bitcoin' : (from === 'ETH' ? 'MetaMask' : 'ERC20');

    // If QR path exists, render image in QR placeholder (prefer uploaded, else auto-generated)
    const imgPath = order.qrPath || order.autoQrPath;
    if (imgPath) {
      const qrContainer = document.querySelector('.qr-code');
      if (qrContainer) {
        qrContainer.innerHTML = `<img src="${imgPath}" alt="QR" style="width:200px;height:200px;object-fit:contain;border-radius:10px;">`;
      }
    }

    document.getElementById('copyAddressBtn').addEventListener('click', (e) => {
      e.preventDefault();
      navigator.clipboard.writeText(addr).then(()=> alert('تم نسخ العنوان!'));
    });
    document.getElementById('copyAmountBtn').addEventListener('click', (e) => {
      e.preventDefault();
      navigator.clipboard.writeText(`${amount}`).then(()=> alert('تم نسخ المبلغ!'));
    });
  };

  if (localOrder) {
    try {
      const order = JSON.parse(localOrder);
      render(order);
    } catch {}
  }

  if (id) {
    fetch(`/api/order/${encodeURIComponent(id)}`).then(r=>r.json()).then((order)=>{
      render(order);
    }).catch(()=>{});
  }
}

// Router based on page
window.addEventListener('DOMContentLoaded', () => {
  const path = location.pathname;
  if (path.endsWith('/') || path.endsWith('/index.html')) handleIndexPage();
  else if (path.endsWith('/payment.html')) handlePaymentPage();
  else if (path.endsWith('/confirm.html')) handleConfirmPage();
  else if (path.endsWith('/admin.html')) handleAdminPage();
  else if (path.endsWith('/admin-login.html')) handleAdminPage();
});

async function handleAdminPage() {
  const refreshBtn = document.getElementById('refreshBtn');
  const coinsEl = document.getElementById('coinsTableBody');
  const ordersEl = document.getElementById('ordersTableBody');
  const loginUserInput = document.getElementById('adminUser');
  const loginPassInput = document.getElementById('adminPass');
  const loginBtn = document.getElementById('loginBtn');
  const logoutBtn = document.getElementById('logoutBtn');

  async function loadCoins() {
    try {
      const res = await fetch('/api/coins/all');
      const data = await res.json();
      coinsEl.innerHTML = data.coins.map(c => {
        const code = (c.symbol || '').toUpperCase();
        const sym = CURRENCY_SYMBOL[code] ? ` (${CURRENCY_SYMBOL[code]})` : '';
        return `
          <tr><td>${code}${sym}</td><td>${fmt(c.usd, 2)} USD</td><td>${c.kwd ? fmt(c.kwd, 3) : '-'} KWD</td></tr>
        `;
      }).join('');
    } catch (e) {
      coinsEl.innerHTML = '<tr><td colspan="3">فشل تحميل الأسعار</td></tr>';
    }
  }

  async function loadOrders() {
    try {
      const res = await fetch('/api/admin/orders');
      if (res.status === 401) {
        // Not logged in -> redirect to login page
        window.location.href = '/admin-login.html';
        return;
      }
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      if (!Array.isArray(data.orders) || data.orders.length === 0) {
        ordersEl.innerHTML = '<tr><td colspan="7">لا توجد طلبات بعد</td></tr>';
        return;
      }
      ordersEl.innerHTML = data.orders.map(o => `
        <tr>
          <td>${o.id}</td>
          <td>${o.from} → ${o.to}</td>
          <td>${fmt(o.amount, 8)}</td>
          <td>${o.bank}</td>
          <td>${o.recipient_name}</td>
          <td>${o.account_number}</td>
          <td>${new Date(o.createdAt).toLocaleString()}</td>
        </tr>
      `).join('');
    } catch (e) {
      ordersEl.innerHTML = '<tr><td colspan="7">فشل تحميل الطلبات</td></tr>';
    }
  }

  async function loadAll() {
    await Promise.all([loadCoins(), loadOrders()]);
  }

  if (refreshBtn) refreshBtn.addEventListener('click', loadAll);
  loadAll();

  // Session login/logout
  async function doLogin() {
    const username = (loginUserInput?.value || '').trim();
    const password = (loginPassInput?.value || '').trim();
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (!res.ok) throw new Error('login failed');
      await res.json();
      window.location.href = '/admin.html';
    } catch(e) { alert('فشل تسجيل الدخول'); }
  }
  async function doLogout() {
    try {
      await fetch('/api/admin/logout', { method: 'POST' });
      alert('تم تسجيل الخروج');
      window.location.href = '/admin-login.html';
    } catch {}
  }
  if (loginBtn) loginBtn.addEventListener('click', doLogin);
  if (logoutBtn) logoutBtn.addEventListener('click', doLogout);
}
