const express = require('express');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const helmet = require('helmet');
const morgan = require('morgan');
const cors = require('cors');
const session = require('express-session');
const rateLimit = require('express-rate-limit');
const Joi = require('joi');
const QRCode = require('qrcode');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

// In-memory store (replace with DB later if needed)
const orders = {};

// Receiving wallet addresses (demo)
const RECEIVING_WALLETS = {
  BTC: 'bc1qexamplebtcaddressxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  ETH: '0x1111111111111111111111111111111111111111',
  USDT_ERC20: '0xC9DfFD34f2fB2C3b0067E10B57DDcc6754EaBBCB' // from your example
};

// Supported currencies mapping for CoinGecko
const COINS = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  USDT: 'tether'
};
const FIATS = ['kwd', 'usd'];

// Binance symbols for USD pricing
const BINANCE_SYMBOLS = {
  BTC: 'BTCUSDT',
  ETH: 'ETHUSDT',
  USDT: 'USDTUSDT' // always ~1
};

// CORS: allow only configured origin in production
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '';
app.use(cors({ origin: (origin, cb) => {
  if (!origin || !ALLOWED_ORIGIN) return cb(null, true); // local dev or not set
  return cb(null, origin === ALLOWED_ORIGIN);
}, credentials: true }));

// Helmet with a basic CSP
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com"],
      "style-src": ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com", "https://cdnjs.cloudflare.com"],
      "img-src": ["'self'", 'data:', 'blob:'],
      "font-src": ["'self'", "https://fonts.gstatic.com"],
      "connect-src": ["'self'", "https://api.binance.com", "https://api.coingecko.com"]
    }
  }
}));
app.disable('x-powered-by');
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));

// Sessions (for admin login)
const SESSION_SECRET = process.env.SESSION_SECRET || 'replace_this_secret';
app.use(session({
  name: 'q8sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 8 }
}));

// Rate limiting (basic)
const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 120 });
app.use('/api/', apiLimiter);

// Gate admin.html behind session before static files
app.use((req, res, next) => {
  if (req.method === 'GET' && req.path === '/admin.html') {
    if (req.session && req.session.isAdmin) return next();
    return res.redirect('/admin-login.html');
  }
  next();
});

// Serve static frontend
app.use(express.static(path.join(__dirname, 'public')));
// Serve uploads
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);
app.use('/uploads', express.static(uploadsDir));

// Multer storage for optional QR upload
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname || '');
    cb(null, `${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
  }
});
const upload = multer({ storage });

// Simple in-memory caches
const cache = {
  simplePrice: { ts: 0, ttl: 15000, data: null },
  coinsAll: { ts: 0, ttl: 60000, data: null },
  coinsShort: { ts: 0, ttl: 15000, data: null }
};

async function fetchWithRetry(url, options = {}, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await axios.get(url, {
        timeout: 10000,
        headers: { 'User-Agent': 'Q8-Exchange/1.0 (+https://localhost)' },
        ...options
      });
    } catch (e) {
      lastErr = e;
      await new Promise(r => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

// Full coins list (top by market cap) with cache and retry
app.get('/api/coins/all', async (req, res) => {
  const now = Date.now();
  if (cache.coinsAll.data && (now - cache.coinsAll.ts < cache.coinsAll.ttl)) {
    return res.json(cache.coinsAll.data);
  }
  try {
    const { data: market } = await fetchWithRetry('https://api.coingecko.com/api/v3/coins/markets', {
      params: { vs_currency: 'usd', order: 'market_cap_desc', per_page: 50, page: 1, sparkline: false }
    });
    const prices = await fetchPrices();
    const kwdPerUsd = prices[COINS.USDT]?.kwd || 0;
    const rows = market.map(c => ({
      id: c.id,
      symbol: (c.symbol || '').toUpperCase(),
      name: c.name,
      image: c.image,
      usd: c.current_price,
      kwd: kwdPerUsd > 0 ? c.current_price * kwdPerUsd : null,
      change24h: c.price_change_percentage_24h,
      marketCap: c.market_cap
    }));
    const payload = { coins: rows, updatedAt: Date.now() };
    cache.coinsAll = { ts: now, ttl: cache.coinsAll.ttl, data: payload };
    res.json(payload);
  } catch (e) {
    console.error('coins/all failed', e.message);
    if (cache.coinsAll.data) return res.json(cache.coinsAll.data);
    res.status(500).json({ error: 'Failed to fetch all coins' });
  }
});

// Utility: fetch prices from CoinGecko
async function fetchPrices() {
  const now = Date.now();
  if (cache.simplePrice.data && (now - cache.simplePrice.ts < cache.simplePrice.ttl)) {
    return cache.simplePrice.data;
  }
  const ids = Object.values(COINS).join(',');
  const vs = FIATS.join(',');
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=${vs}`;
  try {
    const { data } = await fetchWithRetry(url);
    cache.simplePrice = { ts: now, ttl: cache.simplePrice.ttl, data };
    return data; // { bitcoin: { kwd: x, usd: y }, ethereum: {...}, tether: {...} }
  } catch (e) {
    if (cache.simplePrice.data) return cache.simplePrice.data;
    throw e;
  }
}

// Binance: fetch price in USD (via USDT)
async function fetchBinanceUSD(symbol) {
  if (symbol === 'USDT') return 1;
  const pair = BINANCE_SYMBOLS[symbol];
  if (!pair) throw new Error('Unsupported symbol');
  const url = `https://api.binance.com/api/v3/ticker/price?symbol=${pair}`;
  const { data } = await axios.get(url, { timeout: 8000 });
  const price = parseFloat(data.price);
  if (!isFinite(price)) throw new Error('Invalid price');
  return price; // USD (USDT) value
}

// Network fees (rough demo values)
function getNetworkFee(fromCurrency) {
  switch (fromCurrency) {
    case 'BTC': return { amount: 0.0002, currency: 'BTC' };
    case 'ETH': return { amount: 0.003, currency: 'ETH' };
    case 'USDT': return { amount: 1, currency: 'USDT' }; // ERC20
    case 'KWD':
    default: return { amount: 0, currency: fromCurrency };
  }
}

// GET /api/rates?from=BTC&to=KWD&amount=1
app.get('/api/rates', async (req, res) => {
  try {
    const from = (req.query.from || 'USDT').toUpperCase();
    const to = (req.query.to || 'KWD').toUpperCase();
    const amount = Math.max(0, parseFloat(req.query.amount || '0'));

    if (!['BTC','ETH','USDT','KWD'].includes(from) || !['BTC','ETH','USDT','KWD'].includes(to)) {
      return res.status(400).json({ error: 'Unsupported currency' });
    }

    const prices = await fetchPrices();

    // Helper to get price in KWD
    const priceKWD = (symbol) => {
      if (symbol === 'KWD') return 1;
      const id = COINS[symbol];
      return prices[id]?.kwd || 0;
    };

    // Helper to get price in USD (from Binance when possible)
    const priceUSD = async (symbol) => {
      if (symbol === 'KWD') {
        // derive USD->KWD via tether
        const kwdPerUSDT = prices[COINS.USDT]?.kwd || 0; // ~ KWD per 1 USD
        return kwdPerUSDT > 0 ? 1 / kwdPerUSDT : 0; // USD price of 1 KWD
      }
      if (symbol === 'USDT') return 1;
      try {
        return await fetchBinanceUSD(symbol);
      } catch {
        // fallback to CoinGecko USD
        const id = COINS[symbol];
        return prices[id]?.usd || 0;
      }
    };

    // Compute rate: how many TO per 1 FROM
    let rate = 0;
    if (from === to) {
      rate = 1;
    } else if (from === 'KWD' && to !== 'KWD') {
      // KWD -> Crypto (use USD bridge for robustness)
      const usdPerKwd = await priceUSD('KWD'); // USD per 1 KWD
      const toUsd = await priceUSD(to);
      rate = (usdPerKwd > 0 && toUsd > 0) ? (usdPerKwd / toUsd) : 0;
    } else if (from !== 'KWD' && to === 'KWD') {
      // Crypto -> KWD: crypto USD * (KWD per USD)
      const fromUsd = await priceUSD(from);
      const kwdPerUsd = prices[COINS.USDT]?.kwd || 0; // USDT ~ USD
      rate = (fromUsd > 0 && kwdPerUsd > 0) ? (fromUsd * kwdPerUsd) : 0;
    } else if (from !== 'KWD' && to !== 'KWD') {
      // Crypto -> Crypto via USD
      const fromUsd = await priceUSD(from);
      const toUsd = await priceUSD(to);
      rate = (fromUsd > 0 && toUsd > 0) ? (fromUsd / toUsd) : 0;
    }

    const networkFee = getNetworkFee(from);

    // Processing fee (0.5% of output value in target currency)
    let processingFee = 0;
    let total = 0;

    if (rate <= 0) {
      return res.status(502).json({ error: 'Rate unavailable' });
    }

    // total before fees
    const gross = amount * rate;

    if (to === 'KWD') {
      processingFee = +(gross * 0.005).toFixed(3);
      total = +(gross - processingFee).toFixed(6);
    } else if (to === 'BTC' || to === 'ETH' || to === 'USDT') {
      // Convert processing fee as 0.5% valued in KWD then to target crypto
      const grossKwd = gross * (to === 'KWD' ? 1 : priceKWD(to));
      const feeKwd = grossKwd * 0.005;
      const feeInTo = feeKwd / (to === 'KWD' ? 1 : priceKWD(to));
      processingFee = +feeInTo.toFixed(8);
      total = +(gross - processingFee).toFixed(8);
    }

    res.json({
      from, to, amount,
      rate, // 1 FROM = rate TO
      network_fee: networkFee.amount,
      network_fee_currency: networkFee.currency,
      processing_fee: processingFee,
      total
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Failed to fetch rates' });
  }
});

// Validation schema for order
const orderSchema = Joi.object({
  from: Joi.string().valid('USDT','BTC','ETH','KWD').required(),
  to: Joi.string().valid('USDT','BTC','ETH','KWD').required(),
  amount: Joi.number().min(0).required(),
  rate: Joi.number().min(0).required(),
  bank: Joi.string().min(2).max(100).required(),
  recipient_name: Joi.string().min(2).max(120).required(),
  account_number: Joi.string().min(2).max(120).required()
});

// POST /api/order
// body: { from, to, amount, rate, bank, recipient_name, account_number }
app.post('/api/order', upload.single('qr'), async (req, res) => {
  try {
    const {
      from = 'USDT',
      to = 'KWD',
      amount = 0,
      rate = 0,
      bank = '',
      recipient_name = '',
      account_number = ''
    } = req.body || {};

    // Validate input
    const { error } = orderSchema.validate({ from, to, amount: +amount, rate: +rate, bank, recipient_name, account_number });
    if (error) return res.status(400).json({ error: error.message });

    if (!bank || !recipient_name || !account_number) {
      return res.status(400).json({ error: 'Missing payment details' });
    }

    const id = uuidv4();
    const order = {
      id,
      createdAt: Date.now(),
      from, to,
      amount: parseFloat(amount),
      rate: parseFloat(rate),
      bank, recipient_name, account_number,
      status: 'pending',
      // Choose wallet based on FROM asset being sent by the user
      walletAddress: from === 'BTC' ? RECEIVING_WALLETS.BTC : (from === 'ETH' ? RECEIVING_WALLETS.ETH : RECEIVING_WALLETS.USDT_ERC20),
      // Uploaded QR (optional)
      qrPath: req.file ? `/uploads/${path.basename(req.file.path)}` : null,
      // Auto-generated QR for convenience
      autoQrPath: null
    };

    // Generate QR code (URI schemes)
    const amountStr = order.amount && isFinite(order.amount) ? order.amount : undefined;
    let qrData = order.walletAddress;
    if (order.from === 'BTC') {
      qrData = `bitcoin:${order.walletAddress}` + (amountStr ? `?amount=${amountStr}` : '');
    } else if (order.from === 'ETH' || order.from === 'USDT') {
      // ERC-20 USDT uses ethereum address format
      qrData = `ethereum:${order.walletAddress}`; // optional amount param is non-standard
    }
    try {
      const fileName = `${Date.now()}_${order.id}_qr.png`;
      const filePath = path.join(uploadsDir, fileName);
      await QRCode.toFile(filePath, qrData, { width: 600, margin: 1 });
      order.autoQrPath = `/uploads/${fileName}`;
    } catch (e) {
      console.warn('QR generation failed:', e.message);
    }

    orders[id] = order;

    res.json(order);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Failed to create order' });
  }
});

// GET /api/order/:id
app.get('/api/order/:id', (req, res) => {
  const ord = orders[req.params.id];
  if (!ord) return res.status(404).json({ error: 'Order not found' });
  res.json(ord);
});

// Coins table endpoint (top set) combining Binance USD and CoinGecko KWD
app.get('/api/coins', async (req, res) => {
  const now = Date.now();
  if (cache.coinsShort.data && (now - cache.coinsShort.ts < cache.coinsShort.ttl)) {
    return res.json(cache.coinsShort.data);
  }
  try {
    const symbols = ['BTC','ETH','USDT'];
    const prices = await fetchPrices();
    const kwdPerUsd = prices[COINS.USDT]?.kwd || 0;
    const rows = [];
    for (const sym of symbols) {
      let usd = 0;
      try { usd = await fetchBinanceUSD(sym); } catch { usd = prices[COINS[sym]]?.usd || 0; }
      const kwd = kwdPerUsd > 0 ? usd * kwdPerUsd : (prices[COINS[sym]]?.kwd || 0);
      rows.push({ symbol: sym, usd, kwd });
    }
    const payload = { coins: rows, updatedAt: Date.now() };
    cache.coinsShort = { ts: now, ttl: cache.coinsShort.ttl, data: payload };
    res.json(payload);
  } catch (e) {
    if (cache.coinsShort.data) return res.json(cache.coinsShort.data);
    res.status(500).json({ error: 'Failed to fetch coins' });
  }
});

// Health endpoint
app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: Date.now() });
});

// Admin auth: session-based only
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
function adminAuth(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: 'Unauthorized' });
}

// Admin login/logout
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === ADMIN_USER && password === ADMIN_PASS) {
    req.session.isAdmin = true;
    return res.json({ ok: true });
  }
  return res.status(401).json({ error: 'Invalid credentials' });
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

// Admin endpoints
app.get('/api/admin/orders', adminAuth, (req, res) => {
  const list = Object.values(orders).sort((a,b)=>b.createdAt - a.createdAt);
  res.json({ orders: list });
});

app.listen(PORT, () => {
  console.log(`Q8 Exchange server running on http://localhost:${PORT}`);
});
