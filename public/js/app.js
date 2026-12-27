// State Management
const state = {
  books: [],
  bundle: null,
  cart: [],
  appliedCoupon: null,
  user: null,
  myBooks: [],
  reviews: [],
  activeFilter: 'all',
  searchQuery: '',
  currentReviewIndex: 0
};
window.state = state;

// Category Color & Icon Mappings for CSS Book Covers
const categoryMeta = {
  'web-development': { color1: '#1e3a8a', color2: '#3b82f6', icon: 'fa-code' },
  'programming-languages': { color1: '#312e81', color2: '#6366f1', icon: 'fa-terminal' },
  'data-science': { color1: '#064e3b', color2: '#10b981', icon: 'fa-chart-pie' },
  'database': { color1: '#701a75', color2: '#d946ef', icon: 'fa-database' },
  'ai': { color1: '#581c87', color2: '#a855f7', icon: 'fa-brain' },
  'computer-science': { color1: '#134e4a', color2: '#14b8a6', icon: 'fa-microchip' },
  'mobile-development': { color1: '#831843', color2: '#ec4899', icon: 'fa-mobile-alt' },
  'productivity': { color1: '#14532d', color2: '#22c55e', icon: 'fa-table' }
};

// API Helper
async function api(path, options = {}) {
  const defaultOptions = {
    credentials: 'same-origin'
  };

  const isMutation = options.method && options.method.toUpperCase() !== 'GET' && options.method.toUpperCase() !== 'HEAD';
  const defaultHeaders = isMutation ? { 'Content-Type': 'application/json' } : {};

  if (options.body && typeof options.body !== 'string') {
    options.body = JSON.stringify(options.body);
  }

  const merged = { ...defaultOptions, ...options };
  merged.headers = { ...defaultHeaders, ...(options.headers || {}) };

  try {
    const response = await fetch(path, merged);
    const data = await response.json().catch(() => ({}));
    
    if (!response.ok) {
      throw new Error(data.error || `Request failed with status ${response.status}`);
    }
    return data;
  } catch (error) {
    console.error(`API [${path}] Error:`, error);
    throw error;
  }
}

// ==========================================
// Meta Pixel Tracking Helper (Pixel ID: 1066027616254815)
// ==========================================
const MetaPixel = {
  PIXEL_ID: '1066027616254815',
  lastInitiateCheckoutSignature: null,

  getTestEventCode() {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('test_event_code') || params.get('meta_test_code') || null;
    } catch (e) {
      return null;
    }
  },

  normalizeAdvancedMatching(data) {
    if (!data || typeof data !== 'object') return {};
    const out = {};

    // 1. Email (em): lowercase, trimmed, valid format
    if (data.email && typeof data.email === 'string') {
      const em = data.email.trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        out.em = em;
      }
    }

    // 2. Phone (ph): digits only, country code (India 91 if 10 digits), no leading zeros
    if (data.phone) {
      let ph = String(data.phone).replace(/\D/g, '').replace(/^0+/, '');
      if (ph.length === 10) {
        ph = '91' + ph;
      }
      if (ph.length >= 10 && ph.length <= 15) {
        out.ph = ph;
      }
    }

    // 3. First Name (fn) and Last Name (ln): lowercase, letters only
    if (data.name && typeof data.name === 'string') {
      const parts = data.name.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (parts.length > 0) {
        const fn = parts[0].replace(/[^a-z]/g, '');
        if (fn) out.fn = fn;
        if (parts.length > 1) {
          const ln = parts.slice(1).join('').replace(/[^a-z]/g, '');
          if (ln) out.ln = ln;
        }
      }
    }

    return out;
  },

  setCustomerData(customerInfo) {
    if (!customerInfo || typeof customerInfo !== 'object') return;

    let existing = {};
    try {
      existing = JSON.parse(localStorage.getItem('codelibrary_customer_data') || '{}');
    } catch (e) {}

    const merged = {
      name: (customerInfo.name || existing.name || '').trim(),
      email: (customerInfo.email || existing.email || '').trim().toLowerCase(),
      phone: (customerInfo.phone || existing.phone || '').trim()
    };

    try {
      localStorage.setItem('codelibrary_customer_data', JSON.stringify(merged));
    } catch (e) {}

    const advancedMatching = this.normalizeAdvancedMatching(merged);
    if (typeof window.fbq === 'function' && Object.keys(advancedMatching).length > 0) {
      try {
        window.fbq('init', this.PIXEL_ID, advancedMatching);
      } catch (err) {
        // Safe non-blocking
      }
    }
  },

  track(eventName, params = {}, options = {}) {
    if (typeof window.fbq !== 'function') {
      return;
    }

    const testCode = this.getTestEventCode();
    const finalOptions = { ...options };
    if (testCode && !finalOptions.test_event_code) {
      finalOptions.test_event_code = testCode;
    }

    try {
      if (Object.keys(finalOptions).length > 0) {
        window.fbq('track', eventName, params, finalOptions);
      } else {
        window.fbq('track', eventName, params);
      }
    } catch (err) {
      console.warn('[Meta Pixel] Error tracking event ' + eventName, err);
    }
  },

  trackViewContent(book) {
    if (!book) return;
    const priceInInr = Number(((book.price || 0) / 100).toFixed(2));
    this.track('ViewContent', {
      content_name: book.title || 'eBook',
      content_category: book.category || 'programming',
      content_ids: [String(book.id || book.slug || 'ebook')],
      content_type: 'product',
      value: priceInInr,
      currency: 'INR'
    });
  },

  trackInitiateCheckout(items, totalAmountInPaise) {
    const cartItems = Array.isArray(items) && items.length > 0 ? items : (state.cart || []);
    if (cartItems.length === 0) return;

    // Deduplicate rapid duplicate InitiateCheckout calls for the same cart
    const signature = cartItems.map(i => i.id || i.slug).sort().join(',') + '_' + totalAmountInPaise;
    if (this.lastInitiateCheckoutSignature === signature) {
      return;
    }
    this.lastInitiateCheckoutSignature = signature;

    const valueInInr = Number(((totalAmountInPaise || 0) / 100).toFixed(2));
    const contentIds = cartItems.map(item => String(item.id || item.slug || 'item'));

    this.track('InitiateCheckout', {
      content_name: cartItems.length === 1 ? (cartItems[0].title || 'eBook') : 'CodeLibrary Cart Checkout',
      content_ids: contentIds,
      contents: cartItems.map(item => ({
        id: String(item.id || item.slug || 'item'),
        title: item.title || 'eBook',
        quantity: 1,
        item_price: Number(((item.price || 0) / 100).toFixed(2))
      })),
      content_type: 'product',
      num_items: cartItems.length,
      value: valueInInr,
      currency: 'INR'
    });
  },

  trackPurchase(verifiedOrder) {
    if (!verifiedOrder || !verifiedOrder.order_id) return;

    // Strict deduplication: prevent duplicate Purchase events on refresh or revisit
    const storageKey = 'meta_pixel_purchase_' + verifiedOrder.order_id;
    try {
      if (localStorage.getItem(storageKey) || sessionStorage.getItem(storageKey)) {
        return;
      }
    } catch (e) {}

    const valueInInr = Number(((verifiedOrder.amount || 0) / 100).toFixed(2));
    const items = Array.isArray(verifiedOrder.items) && verifiedOrder.items.length > 0 
      ? verifiedOrder.items 
      : [{ id: verifiedOrder.product_id || 'ebook', title: verifiedOrder.description || 'eBook', price: verifiedOrder.amount }];

    const contentIds = items.map(i => String(i.id || i.slug || 'ebook'));

    this.track('Purchase', {
      content_type: 'product',
      content_ids: contentIds,
      contents: items.map(item => ({
        id: String(item.id || item.slug || 'ebook'),
        title: item.title || 'eBook',
        quantity: 1,
        item_price: Number(((item.price || verifiedOrder.amount || 0) / 100).toFixed(2))
      })),
      num_items: items.length,
      value: valueInInr,
      currency: 'INR'
    }, {
      eventID: verifiedOrder.order_id
    });

    try {
      localStorage.setItem(storageKey, String(Date.now()));
      sessionStorage.setItem(storageKey, String(Date.now()));
    } catch (e) {}
  }
};
window.MetaPixel = MetaPixel;

// Navigation listener for SPA PageView deduplication
let lastTrackedPath = window.location.pathname + window.location.search;
window.addEventListener('popstate', () => {
  const currentPath = window.location.pathname + window.location.search;
  if (currentPath !== lastTrackedPath) {
    lastTrackedPath = currentPath;
    MetaPixel.track('PageView');
  }
});

// App Initialization
document.addEventListener('DOMContentLoaded', async () => {
  loadTheme();
  loadCart();
  initFilters();
  initNavigation();
  initSearch();
  initFAQ();
  initContact();
  initBundleActions();
  initReviewsCarousel();
  initCouponListeners();
  initCustomerAuthListeners();
  
  await Promise.all([
    fetchBooks(),
    fetchBundle(),
    fetchReviews(),
    fetchSettings(),
    checkAuthStatus()
  ]);
});

// Dynamic Settings Fetching & DOM Hydration
async function fetchSettings() {
  try {
    const data = await api('/api/settings');
    if (!data) return;
    state.settings = data;
    applySettingsToDOM(data);
  } catch (err) {
    console.warn('Could not fetch dynamic settings:', err);
  }
}

function applySettingsToDOM(settings) {
  if (!settings) return;
  const { contact, social } = settings;

  if (contact) {
    const waPhone = (contact.whatsapp || '+91 7808202338').replace(/[^0-9]/g, '');
    const waMsg = contact.whatsapp_message || 'Hello CodeLibrary Support, I need help with my eBook/order.';
    const waUrl = contact.whatsapp_url || `https://wa.me/${waPhone}?text=${encodeURIComponent(waMsg)}`;

    // Update all WhatsApp links across the page
    document.querySelectorAll('a[href*="wa.me"]').forEach(link => {
      link.href = waUrl;
    });

    // Keep floating WhatsApp support button tooltip synced with active number
    const floatingWaBtn = document.getElementById('floating-whatsapp-btn');
    if (floatingWaBtn) {
      const displayNum = contact.whatsapp || '+91 7808202338';
      floatingWaBtn.href = waUrl;
      floatingWaBtn.title = `Need Help? Chat with CodeLibrary on WhatsApp (${displayNum})`;
      floatingWaBtn.setAttribute('aria-label', `Need Help? Chat with CodeLibrary on WhatsApp (${displayNum})`);
    }

    // Update Contact section elements
    const waEl = document.getElementById('contact-info-whatsapp');
    if (waEl) {
      waEl.textContent = (contact.whatsapp || '+91 7808202338') + ' →';
      waEl.href = waUrl;
    }

    const emailEl = document.getElementById('contact-info-email');
    if (emailEl && contact.support_email) {
      emailEl.textContent = contact.support_email;
      emailEl.href = `mailto:${contact.support_email}`;
    }
  }

  if (social) {
    renderSocialMediaLinks(social);
  }
}

function renderSocialMediaLinks(social) {
  const container = document.getElementById('footer-social-links');
  if (!container || !social) return;

  const socialMeta = {
    whatsapp: { icon: 'fab fa-whatsapp', color: '#25D366', label: 'WhatsApp' },
    instagram: { icon: 'fab fa-instagram', color: '#E1306C', label: 'Instagram' },
    facebook: { icon: 'fab fa-facebook', color: '#1877F2', label: 'Facebook' },
    youtube: { icon: 'fab fa-youtube', color: '#FF0000', label: 'YouTube' },
    twitter: { icon: 'fab fa-x-twitter', color: 'var(--text-primary)', label: 'X (Twitter)' },
    telegram: { icon: 'fab fa-telegram', color: '#26A5E4', label: 'Telegram' },
    linkedin: { icon: 'fab fa-linkedin', color: '#0A66C2', label: 'LinkedIn' },
    pinterest: { icon: 'fab fa-pinterest', color: '#E60023', label: 'Pinterest' },
    discord: { icon: 'fab fa-discord', color: '#5865F2', label: 'Discord' }
  };

  const activeLinks = [];
  for (const [key, item] of Object.entries(social)) {
    if (item && item.enabled && item.url && item.url.trim()) {
      const meta = socialMeta[key] || { icon: 'fas fa-link', color: 'var(--accent-blue)', label: key };
      activeLinks.push(`
        <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(meta.label)}" aria-label="${escapeHtml(meta.label)}" style="display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 50%; background: var(--bg-card); border: 1px solid var(--border); color: ${meta.color}; font-size: 1.1rem; text-decoration: none;">
          <i class="${meta.icon}"></i>
        </a>
      `);
    }
  }

  container.innerHTML = activeLinks.join('');
}

// Theme Management
function loadTheme() {
  const saved = localStorage.getItem('codelibrary_theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcon(saved);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('codelibrary_theme', next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  const icon = document.querySelector('#btn-theme-toggle i');
  if (icon) {
    icon.className = theme === 'dark' ? 'fas fa-sun' : 'fas fa-moon';
  }
}

document.getElementById('btn-theme-toggle')?.addEventListener('click', toggleTheme);

// Data Fetching
let isFetchingBooks = false;

async function fetchBooks(maxRetries = 3, force = false) {
  // If books are already loaded and force is not requested, ensure rendered and return
  if (!force && Array.isArray(state.books) && state.books.length > 0) {
    renderBooks();
    renderBundle();
    if (typeof initStandingBooksShowcase === 'function') {
      initStandingBooksShowcase();
    }
    return;
  }

  // Prevent concurrent duplicate fetch requests
  if (isFetchingBooks) return;
  isFetchingBooks = true;

  let attempt = 0;
  let lastError = null;

  try {
    while (attempt < maxRetries) {
      try {
        const res = await fetch('/api/books', {
          headers: { 'Accept': 'application/json' },
          cache: 'no-cache'
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        }

        const data = await res.json();
        const booksList = Array.isArray(data) ? data : (data && Array.isArray(data.books) ? data.books : []);

        if (booksList.length > 0) {
          state.books = booksList;
          state.activeFilter = (state.activeFilter || 'all').toLowerCase().trim();
          renderBooks();
          renderBundle();
          if (typeof initStandingBooksShowcase === 'function') {
            initStandingBooksShowcase();
          }
          return;
        } else {
          throw new Error('No books found in catalog response');
        }
      } catch (err) {
        lastError = err;
        attempt++;
        if (attempt < maxRetries) {
          const delay = Math.pow(2, attempt - 1) * 500;
          await new Promise(r => setTimeout(r, delay));
        }
      }
    }

    console.error('Failed to load books after retries:', lastError);
    // Only display error state if we have NO books loaded
    if (!state.books || state.books.length === 0) {
      const grid = document.getElementById('books-grid');
      if (grid) {
        grid.innerHTML = `
          <div class="error-state" style="grid-column: 1/-1; text-align: center; padding: 3rem 1rem;">
            <i class="fas fa-exclamation-triangle" style="font-size: 2.5rem; color: #ef4444; margin-bottom: 1rem;"></i>
            <h3>Could not load books</h3>
            <p>Please check your internet or server connection.</p>
            <button class="btn btn-secondary mt-4" onclick="fetchBooks(3, true)">Retry Loading</button>
          </div>
        `;
      }
    } else {
      renderBooks();
    }
  } finally {
    isFetchingBooks = false;
  }
}

window.fetchBooks = fetchBooks;
window.renderBooks = renderBooks;

async function fetchBundle() {
  try {
    let data;
    try {
      const res = await fetch('/api/bundles/complete-programming-bundle?t=' + Date.now(), {
        headers: { 'Accept': 'application/json' },
        cache: 'no-store'
      });
      if (res.ok) {
        data = await res.json();
      }
    } catch (e) {
      const all = await api('/api/bundles?t=' + Date.now());
      if (Array.isArray(all) && all.length > 0) {
        data = all.find(b => b.slug === 'complete-programming-bundle') || all[0];
      }
    }
    if (data && data.price != null) {
      state.bundle = data;
      renderBundle();
    }
  } catch (err) {
    console.warn('Could not fetch bundle details:', err);
  }
}

function renderBundle() {
  if (state.bundle && state.bundle.price != null) {
    const bundlePriceFormatted = formatCurrency(state.bundle.price);

    // 1. Home page bundle / collection amount
    const heroBundlePriceEl = document.getElementById('hero-bundle-price');
    if (heroBundlePriceEl) {
      heroBundlePriceEl.textContent = bundlePriceFormatted;
    }

    // 2. Main Bundle section current price (ID and class)
    const currentPriceEls = document.querySelectorAll('.bundle-card .current-price, #bundle-current-price');
    currentPriceEls.forEach(el => {
      el.textContent = bundlePriceFormatted;
    });

    // Calculate total original price of individual books and dynamic savings
    const totalOriginal = (Array.isArray(state.books) && state.books.length > 0)
      ? state.books.reduce((acc, b) => acc + (b.price || 0), 0)
      : 199900; // 19 books total original value (₹1,999)

    const oldPriceEls = document.querySelectorAll('.bundle-card .old-price, #bundle-old-price');
    oldPriceEls.forEach(el => {
      el.textContent = formatCurrency(totalOriginal);
    });

    if (totalOriginal > state.bundle.price) {
      const discountPercent = Math.max(0, Math.round(((totalOriginal - state.bundle.price) / totalOriginal) * 100));
      const saveBadgeEls = document.querySelectorAll('.bundle-card .save-badge, #bundle-save-badge');
      saveBadgeEls.forEach(el => {
        el.textContent = `Save ${discountPercent}%`;
      });
    }

    const bundleTitleEl = document.querySelector('.bundle-card .bundle-title');
    if (bundleTitleEl && state.bundle.title) {
      bundleTitleEl.textContent = state.bundle.title;
    }

    // 3. Bundle page bottom / CTA price
    const bundleCtaPriceEl = document.getElementById('bundle-cta-price');
    if (bundleCtaPriceEl) {
      bundleCtaPriceEl.textContent = `• ${bundlePriceFormatted}`;
    }
  }

  // 4. Render the 10-12 real eBook 3D layered cover stack
  renderBundleStack();

  // Sync any active cart items to current bundle price (4. Cart & 5. Checkout)
  syncCartWithLivePrices();
}

function renderBundleStack() {
  const container = document.getElementById('bundle-book-stack');
  if (!container) return;

  if (!Array.isArray(state.books) || state.books.length === 0) {
    return; // Preserve existing pre-rendered HTML
  }

  // Filter books with valid covers
  const booksWithCovers = state.books.filter(b => b.cover_image || b.cover);
  if (booksWithCovers.length === 0) return;

  // Split into 5 back layer books and 6 front layer books
  const backBooks = booksWithCovers.slice(5, 10);
  const frontBooks = booksWithCovers.slice(0, 6);

  let html = '';

  // Back row (5 books)
  backBooks.forEach((book, idx) => {
    const coverUrl = book.cover_image || book.cover;
    const webpUrl = coverUrl ? coverUrl.replace(/\.(png|jpe?g)$/i, '.webp') : '';
    const x = 10 + idx * 65;
    const y = idx === 0 || idx === 4 ? 5 : 0;
    const rot = -10 + idx * 5;
    html += `
      <div class="bundle-stack-book back-layer" style="--book-x: ${x}px; --book-y: ${y}px; --book-rot: ${rot}deg; z-index: ${idx + 1};" title="${escapeHtml(book.title)}" onclick="if(typeof openBookDetail==='function') openBookDetail('${escapeHtml(book.slug || book.id)}')">
        <picture>
          <source srcset="${escapeHtml(webpUrl)}" type="image/webp">
          <img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(book.title)}" class="bundle-stack-img" width="95" height="140" loading="lazy" decoding="async">
        </picture>
      </div>
    `;
  });

  // Front row (6 books)
  frontBooks.forEach((book, idx) => {
    const coverUrl = book.cover_image || book.cover;
    const webpUrl = coverUrl ? coverUrl.replace(/\.(png|jpe?g)$/i, '.webp') : '';
    const x = 25 + idx * 55;
    const y = 60 + Math.abs(idx - 2.5) * 3;
    const rot = -8 + idx * 3.2;
    html += `
      <div class="bundle-stack-book front-layer" style="--book-x: ${x}px; --book-y: ${y.toFixed(0)}px; --book-rot: ${rot.toFixed(1)}deg; z-index: ${idx + 10};" title="${escapeHtml(book.title)}" onclick="if(typeof openBookDetail==='function') openBookDetail('${escapeHtml(book.slug || book.id)}')">
        <picture>
          <source srcset="${escapeHtml(webpUrl)}" type="image/webp">
          <img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(book.title)}" class="bundle-stack-img" width="105" height="155" loading="lazy" decoding="async">
        </picture>
      </div>
    `;
  });

  if (html) {
    container.innerHTML = html;
  }
}

function syncCartWithLivePrices() {
  if (!state.cart || state.cart.length === 0) return;
  let changed = false;
  state.cart.forEach(item => {
    const isBundle = item.type === 'bundle' || item.id === 'bundle' || item.slug === 'complete-programming-bundle' || (state.bundle && item.id === state.bundle.id);
    if (isBundle && state.bundle && state.bundle.price != null) {
      if (item.price !== state.bundle.price || (state.bundle.title && item.title !== state.bundle.title)) {
        item.price = state.bundle.price;
        if (state.bundle.title) item.title = state.bundle.title;
        changed = true;
      }
    }
  });
  if (changed) {
    localStorage.setItem('codelibrary_cart', JSON.stringify(state.cart));
    renderCart();
  }
}

async function fetchReviews() {
  try {
    const data = await api('/api/reviews');
    state.reviews = Array.isArray(data) ? data : [];
    renderReviews();
  } catch (err) {
    console.warn('Could not fetch reviews:', err);
  }
}

window.state = state;

// Rendering Books Grid
function renderBooks() {
  const grid = document.getElementById('books-grid');
  if (!grid) return;

  state.activeFilter = (state.activeFilter || 'all').toLowerCase().trim();
  const activeFilter = state.activeFilter;

  // Sync category filter buttons visual active state
  const filterBtns = document.querySelectorAll('.filter-btn');
  if (filterBtns.length > 0) {
    filterBtns.forEach(btn => {
      const btnFilter = (btn.getAttribute('data-filter') || '').toLowerCase().trim();
      btn.classList.toggle('active', btnFilter === activeFilter);
    });
  }

  if (!state.books || state.books.length === 0) {
    grid.innerHTML = `
      <div class="loading-state">
        <div class="spinner"></div>
        <p>Loading programming eBooks catalog...</p>
      </div>
    `;
    return;
  }

  const filtered = state.books.filter(b => {
    const bookCategory = (b.category || '').toLowerCase().trim();
    const matchesCategory = activeFilter === 'all' || activeFilter === '' || bookCategory === activeFilter;
    const q = (state.searchQuery || '').toLowerCase().trim();
    const matchesSearch = !q || 
      (b.title && b.title.toLowerCase().includes(q)) || 
      (bookCategory && bookCategory.includes(q)) || 
      (b.short_description && b.short_description.toLowerCase().includes(q));
    return matchesCategory && matchesSearch;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-results" style="grid-column: 1/-1; text-align: center; padding: 3rem 1rem;">
        <i class="fas fa-search" style="font-size: 2.5rem; opacity: 0.4; margin-bottom: 1rem;"></i>
        <h3>No programming eBooks match your search</h3>
        <p>Try searching for another programming language, topic, or resetting category filters.</p>
        <button class="btn btn-secondary mt-4" onclick="resetFilters()">Reset All Filters</button>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map((book, idx) => {
    const meta = categoryMeta[book.category] || { color1: '#1e293b', color2: '#3b82f6', icon: 'fa-book' };
    const priceDisplay = `₹${(book.price / 100).toFixed(0)}`;
    const ratingDisplay = (book.rating || 4.8).toFixed(1);
    const inCart = state.cart.some(item => item.id === book.id || item.slug === book.slug);
    const coverUrl = book.cover_image || book.cover;
    const webpUrl = coverUrl ? coverUrl.replace(/\.(png|jpe?g)$/i, '.webp') : '';

    // First 4 books are above the fold: high priority, sync decoding, eager load
    const isAboveFold = idx < 4;
    const imgAttrs = isAboveFold
      ? 'fetchpriority="high" decoding="sync"'
      : 'loading="lazy" decoding="async" fetchpriority="low"';

    const coverHtml = coverUrl ? `
      <div class="book-cover-wrap">
        <picture>
          <source srcset="${escapeHtml(webpUrl)}" type="image/webp">
          <img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(book.title)}" class="book-cover-img" width="118" height="175" ${imgAttrs} onerror="this.closest('.book-cover-wrap').innerHTML='<div class=\\'book-cover-placeholder\\' style=\\'background: linear-gradient(135deg, ${meta.color1}, ${meta.color2});\\'><div class=\\'book-cover-icon\\'><i class=\\'fas ${meta.icon}\\'></i></div><div class=\\'book-cover-title\\'>${escapeHtml(book.title)}</div><div class=\\'book-cover-badge\\'>CodeLibrary</div></div>'">
        </picture>
      </div>
    ` : `
      <div class="book-cover-placeholder" style="background: linear-gradient(135deg, ${meta.color1}, ${meta.color2});">
        <div class="book-cover-icon"><i class="fas ${meta.icon}"></i></div>
        <div class="book-cover-title">${escapeHtml(book.title)}</div>
        <div class="book-cover-badge">CodeLibrary</div>
      </div>
    `;

    return `
      <div class="book-card" data-id="${escapeHtml(book.id)}" data-slug="${escapeHtml(book.slug)}">
        ${coverHtml}
        <div class="book-info">
          <div class="book-category-tag">${formatCategory(book.category)}</div>
          <h3 class="book-title">${escapeHtml(book.title)}</h3>
          <div class="book-meta-row">
            <div class="book-rating"><i class="fas fa-star"></i> <span>${ratingDisplay}</span></div>
            <div class="book-price">${priceDisplay}</div>
          </div>
          <div class="book-actions">
            <button class="btn btn-secondary btn-sm" data-action="view-details" data-slug="${escapeHtml(book.slug)}" data-id="${escapeHtml(book.id)}">
              <i class="fas fa-info-circle"></i> Details
            </button>
            <button class="btn btn-primary btn-sm ${inCart ? 'in-cart' : ''}" data-action="add-to-cart" data-id="${escapeHtml(book.id)}" title="${inCart ? 'In cart (click to remove)' : 'Add to cart'}">
              <i class="fas ${inCart ? 'fa-check' : 'fa-cart-plus'}"></i> ${inCart ? '✓ Added to Cart' : 'Add to Cart'}
            </button>
          </div>
          <button class="btn btn-outline btn-block btn-buy-direct" data-action="buy-now" data-id="${escapeHtml(book.id)}">
            Buy Now &rarr;
          </button>
        </div>
      </div>
    `;
  }).join('');
}

// Book Detail Modal
window.openBookDetail = async function(slugOrId) {
  if (!slugOrId) return;
  try {
    const book = await api(`/api/books/${slugOrId}`);
    if (!book) return;

    const meta = categoryMeta[book.category] || { color1: '#1e293b', color2: '#3b82f6', icon: 'fa-book' };
    const priceDisplay = `₹${(book.price / 100).toFixed(0)}`;
    const ratingDisplay = (book.rating || 4.8).toFixed(1);
    const inCart = state.cart.some(item => item.id === book.id || item.slug === book.slug);
    const learnList = Array.isArray(book.what_you_learn) ? book.what_you_learn : [];
    const topicsList = Array.isArray(book.topics) ? book.topics : [];
    const coverUrl = book.cover_image || book.cover;
    const webpUrl = coverUrl ? coverUrl.replace(/\.(png|jpe?g)$/i, '.webp') : '';

    const detailCoverHtml = coverUrl ? `
      <div class="book-detail-cover-wrap">
        <picture>
          <source srcset="${escapeHtml(webpUrl)}" type="image/webp">
          <img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(book.title)}" class="book-detail-cover-img" width="220" height="330" fetchpriority="high" decoding="sync" onerror="this.closest('.book-detail-cover-wrap').innerHTML='<div class=\\'book-cover-placeholder large\\' style=\\'background: linear-gradient(135deg, ${meta.color1}, ${meta.color2});\\'><div class=\\'book-cover-icon\\'><i class=\\'fas ${meta.icon}\\'></i></div><div class=\\'book-cover-title\\'>${escapeHtml(book.title)}</div><div class=\\'book-cover-badge\\'>Official Edition</div></div>'">
        </picture>
      </div>
    ` : `
      <div class="book-cover-placeholder large" style="background: linear-gradient(135deg, ${meta.color1}, ${meta.color2});">
        <div class="book-cover-icon"><i class="fas ${meta.icon}"></i></div>
        <div class="book-cover-title">${escapeHtml(book.title)}</div>
        <div class="book-cover-badge">Official Edition</div>
      </div>
    `;

    const body = document.getElementById('book-detail-body');
    body.innerHTML = `
      <div class="book-detail-layout">
        <div class="book-detail-visual">
          ${detailCoverHtml}
        </div>
        <div class="book-detail-info">
          <div class="book-category-tag">${formatCategory(book.category)}</div>
          <h2 class="book-detail-title">${escapeHtml(book.title)}</h2>
          
          <div class="book-detail-pricing-row">
            <div class="book-price large">${priceDisplay}</div>
            <div class="book-rating"><i class="fas fa-star"></i> <strong>${ratingDisplay} / 5.0</strong> (Verified Rating)</div>
          </div>

          <p class="book-full-desc">${escapeHtml(book.description || book.short_description || '')}</p>

          ${learnList.length > 0 ? `
            <div class="detail-section">
              <h4><i class="fas fa-check-circle"></i> What You Will Learn</h4>
              <ul class="learn-list">
                ${learnList.map(item => `<li><i class="fas fa-arrow-right"></i> ${escapeHtml(item)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}

          ${topicsList.length > 0 ? `
            <div class="detail-section">
              <h4><i class="fas fa-list-ul"></i> Topics Covered</h4>
              <div class="topics-tags">
                ${topicsList.map(t => `<span class="topic-tag">${escapeHtml(t)}</span>`).join('')}
              </div>
            </div>
          ` : ''}

          <div class="detail-actions">
            <button class="btn ${inCart ? 'btn-primary in-cart' : 'btn-secondary'} btn-large" data-action="add-to-cart" data-id="${escapeHtml(book.id)}" onclick="addToCart('${escapeHtml(book.id)}', 'book'); openBookDetail('${escapeHtml(book.slug || book.id)}');">
              <i class="fas ${inCart ? 'fa-check' : 'fa-cart-plus'}"></i> ${inCart ? '✓ Added to Cart' : 'Add to Cart'}
            </button>
            <button class="btn btn-primary btn-large btn-glow" data-action="buy-now" data-id="${escapeHtml(book.id)}" onclick="buyNow('${escapeHtml(book.id)}', 'book')">
              Buy Now &rarr;
            </button>
          </div>
        </div>
      </div>
    `;

    openModal('book-detail-modal');
    MetaPixel.trackViewContent(book);
  } catch (err) {
    showToast('Failed to load book details', 'error');
  }
};

// Filter Management
function initFilters() {
  state.activeFilter = (state.activeFilter || 'all').toLowerCase().trim();
  const filterBtns = document.querySelectorAll('.filter-btn');
  filterBtns.forEach(btn => {
    const btnFilter = (btn.getAttribute('data-filter') || '').toLowerCase().trim();
    btn.classList.toggle('active', btnFilter === state.activeFilter);
    btn.addEventListener('click', (e) => {
      const targetBtn = e.target.closest('.filter-btn') || e.target;
      filterBtns.forEach(b => b.classList.remove('active'));
      targetBtn.classList.add('active');
      state.activeFilter = (targetBtn.getAttribute('data-filter') || 'all').toLowerCase().trim();
      renderBooks();
    });
  });

  const searchInput = document.getElementById('catalog-search-input');
  const clearBtn = document.getElementById('catalog-search-clear');
  
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      if (clearBtn) {
        clearBtn.style.display = state.searchQuery ? 'block' : 'none';
      }
      renderBooks();
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      state.searchQuery = '';
      clearBtn.style.display = 'none';
      renderBooks();
    });
  }
}

window.filterCategory = function(cat) {
  state.activeFilter = cat;
  const buttons = document.querySelectorAll('.filter-btn');
  buttons.forEach(b => {
    b.classList.toggle('active', b.getAttribute('data-filter') === cat);
  });
  renderBooks();
  const target = document.getElementById('ebooks');
  if (target) {
    window.scrollTo({ top: target.offsetTop - 70, behavior: 'smooth' });
  }
};

window.resetFilters = function() {
  state.activeFilter = 'all';
  state.searchQuery = '';
  const searchInput = document.getElementById('catalog-search-input');
  if (searchInput) searchInput.value = '';
  const buttons = document.querySelectorAll('.filter-btn');
  buttons.forEach(b => b.classList.toggle('active', b.getAttribute('data-filter') === 'all'));
  renderBooks();
};

// Search Modal Overlay
function initSearch() {
  const openBtn = document.getElementById('btn-search-open');
  const searchInput = document.getElementById('search-input');
  const resultsContainer = document.getElementById('search-results');

  if (openBtn) {
    openBtn.addEventListener('click', () => {
      openModal('search-modal');
      setTimeout(() => searchInput?.focus(), 100);
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase().trim();
      if (!q) {
        resultsContainer.innerHTML = '<p class="text-secondary text-center">Type a language (e.g. Python, React, Java) or topic...</p>';
        return;
      }

      const matches = state.books.filter(b => 
        b.title.toLowerCase().includes(q) ||
        (b.category && b.category.toLowerCase().includes(q)) ||
        (b.short_description && b.short_description.toLowerCase().includes(q))
      );

      if (matches.length === 0) {
        resultsContainer.innerHTML = '<p class="text-secondary text-center">No matching programming eBooks found.</p>';
        return;
      }

      resultsContainer.innerHTML = matches.map(b => `
        <div class="search-result-item" onclick="closeModals(); openBookDetail('${b.slug}')">
          <div class="result-title">${escapeHtml(b.title)}</div>
          <div class="result-meta">${formatCategory(b.category)} • <strong>₹${(b.price / 100).toFixed(0)}</strong></div>
        </div>
      `).join('');
    });
  }
}

// Cart Functionality
function loadCart() {
  try {
    const saved = localStorage.getItem('codelibrary_cart');
    const rawCart = saved ? JSON.parse(saved) : [];
    if (Array.isArray(rawCart)) {
      const seen = new Set();
      state.cart = rawCart.filter(item => {
        const key = item.id || item.slug;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } else {
      state.cart = [];
    }
  } catch (e) {
    state.cart = [];
  }
  updateCartBadge();
}

function saveCart() {
  localStorage.setItem('codelibrary_cart', JSON.stringify(state.cart));
  updateCartBadge();
  renderCart();
  renderBooks();
}

window.addToCart = async function(id, type = 'book') {
  if (type === 'bundle') {
    if (!state.bundle || state.bundle.price == null) {
      await fetchBundle();
    }
    // Check if bundle is already in cart -> toggle remove!
    const bundleIndex = state.cart.findIndex(i => i.type === 'bundle' || i.id === (state.bundle?.id || 'bundle'));
    if (bundleIndex !== -1) {
      state.cart.splice(bundleIndex, 1);
      if (state.cart.length === 0) {
        state.appliedCoupon = null;
      } else if (state.appliedCoupon) {
        await recalculateAppliedCoupon();
      }
      showToast('Complete Programming Bundle removed from cart', 'info');
    } else {
      // If bundle is added, replace individual books with bundle to save money
      state.cart = [{
        id: state.bundle?.id || 'bundle',
        type: 'bundle',
        slug: state.bundle?.slug || 'complete-programming-bundle',
        title: state.bundle?.title || 'Complete Programming Bundle (All 19 eBooks)',
        price: state.bundle?.price != null ? state.bundle.price : 0
      }];
      showToast('Complete Programming Bundle added to cart!', 'success');
    }
  } else {
    // Check if bundle is already in cart
    if (state.cart.some(i => i.type === 'bundle')) {
      showToast('You already have the Complete Bundle in cart, which includes this book!', 'info');
      return;
    }

    const book = state.books.find(b => b.id === id || b.slug === id);
    if (!book) return;

    // Toggle behavior: If eBook is already in cart, remove it; otherwise, add it
    const existingIndex = state.cart.findIndex(i => i.id === book.id || i.slug === book.slug);
    if (existingIndex !== -1) {
      state.cart.splice(existingIndex, 1);
      if (state.cart.length === 0) {
        state.appliedCoupon = null;
      } else if (state.appliedCoupon) {
        await recalculateAppliedCoupon();
      }
      showToast(`"${book.title}" removed from cart`, 'info');
    } else {
      state.cart.push({
        id: book.id,
        type: 'book',
        slug: book.slug,
        title: book.title,
        price: book.price,
        category: book.category,
        cover_image: book.cover_image || book.cover
      });
      showToast(`"${book.title}" added to cart!`, 'success');
    }
  }

  saveCart();
};

window.removeFromCart = async function(id) {
  state.cart = state.cart.filter(item => item.id !== id && item.slug !== id);
  if (state.cart.length === 0) {
    state.appliedCoupon = null;
  } else if (state.appliedCoupon) {
    await recalculateAppliedCoupon();
  }
  saveCart();
  showToast('Item removed from cart', 'info');
};

async function recalculateAppliedCoupon() {
  if (!state.appliedCoupon || state.cart.length === 0) return;
  try {
    const res = await api('/api/payment/validate-coupon', {
      method: 'POST',
      body: {
        code: state.appliedCoupon.code,
        items: state.cart
      }
    });
    if (res.valid) {
      state.appliedCoupon = res;
    } else {
      state.appliedCoupon = null;
      showCouponMessage(`Coupon removed: ${res.message || 'Criteria no longer met'}`, 'error');
    }
  } catch (err) {
    state.appliedCoupon = null;
  }
}

function updateCartBadge() {
  const badge = document.getElementById('cart-badge-count');
  if (badge) {
    badge.textContent = state.cart.length;
    badge.style.display = state.cart.length > 0 ? 'flex' : 'none';
  }
}

window.showCart = function() {
  renderCart();
  openModal('cart-modal');
};

document.getElementById('btn-cart-open')?.addEventListener('click', window.showCart);

function renderCart() {
  const container = document.getElementById('cart-items');
  const subtotalEl = document.getElementById('cart-subtotal-price');
  const discountLine = document.getElementById('cart-discount-line');
  const discountAmountEl = document.getElementById('cart-discount-amount');
  const totalEl = document.getElementById('cart-total-price');
  const couponInputContainer = document.getElementById('coupon-input-container');
  const couponAppliedBadge = document.getElementById('coupon-applied-badge');
  const appliedCodeEl = document.getElementById('applied-coupon-code');
  const appliedSavedEl = document.getElementById('applied-coupon-saved');

  if (!container) return;

  if (state.cart.length === 0) {
    state.appliedCoupon = null;
    container.innerHTML = `
      <div class="empty-cart">
        <i class="fas fa-shopping-bag"></i>
        <p>Your shopping cart is empty.</p>
        <button class="btn btn-secondary btn-sm mt-4" onclick="closeModals(); window.location.href='#ebooks';">Browse eBooks</button>
      </div>
    `;
    if (subtotalEl) subtotalEl.textContent = '₹0';
    if (discountLine) discountLine.style.display = 'none';
    if (totalEl) totalEl.textContent = '₹0';
    if (couponInputContainer) couponInputContainer.style.display = 'flex';
    if (couponAppliedBadge) couponAppliedBadge.style.display = 'none';
    return;
  }

  let subtotalPaise = 0;
  container.innerHTML = state.cart.map(item => {
    subtotalPaise += item.price;
    const priceStr = `₹${(item.price / 100).toFixed(0)}`;
    const book = state.books.find(b => b.id === item.id || b.slug === item.slug);
    const category = item.category || book?.category || '';
    const meta = categoryMeta[category] || { color1: '#1e293b', color2: '#3b82f6', icon: 'fa-book' };
    const coverUrl = item.cover_image || book?.cover_image || book?.cover || '';
    const webpUrl = coverUrl ? coverUrl.replace(/\.(png|jpe?g)$/i, '.webp') : '';

    let coverHtml = '';
    if (item.type === 'bundle') {
      coverHtml = `
        <div class="cart-item-cover-wrap bundle-cover">
          <div class="cart-item-placeholder bundle-placeholder">
            <i class="fas fa-layer-group"></i>
            <span class="cart-placeholder-tag">Bundle</span>
          </div>
        </div>
      `;
    } else if (coverUrl) {
      coverHtml = `
        <div class="cart-item-cover-wrap">
          <picture>
            <source srcset="${escapeHtml(webpUrl)}" type="image/webp">
            <img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(item.title)}" class="cart-item-img" width="70" height="105" loading="lazy" decoding="async" onerror="this.closest('.cart-item-cover-wrap').innerHTML='<div class=\\'cart-item-placeholder\\' style=\\'background: linear-gradient(135deg, ${meta.color1}, ${meta.color2});\\'><i class=\\'fas ${meta.icon}\\'></i></div>'">
          </picture>
        </div>
      `;
    } else {
      coverHtml = `
        <div class="cart-item-cover-wrap">
          <div class="cart-item-placeholder" style="background: linear-gradient(135deg, ${meta.color1}, ${meta.color2});">
            <i class="fas ${meta.icon}"></i>
          </div>
        </div>
      `;
    }

    return `
      <div class="cart-item" data-id="${escapeHtml(item.id)}">
        ${coverHtml}
        <div class="cart-item-info">
          <div class="cart-item-title">${escapeHtml(item.title)}</div>
          <div class="cart-item-badge">${item.type === 'bundle' ? '19 eBooks Bundle' : (formatCategory(category) || 'Single eBook')}</div>
          <div class="cart-item-price">${priceStr}</div>
        </div>
        <button class="cart-remove-btn" onclick="removeFromCart('${escapeHtml(item.id)}')" aria-label="Remove ${escapeHtml(item.title)} from Cart" title="Remove from Cart">
          <i class="fas fa-trash-alt"></i> Remove
        </button>
      </div>
    `;
  }).join('');

  if (subtotalEl) subtotalEl.textContent = `₹${(subtotalPaise / 100).toFixed(0)}`;

  let discountPaise = 0;
  if (state.appliedCoupon && state.appliedCoupon.valid) {
    discountPaise = state.appliedCoupon.discount_amount || 0;
    if (discountLine) discountLine.style.display = 'flex';
    if (discountAmountEl) discountAmountEl.textContent = `-₹${(discountPaise / 100).toFixed(0)}`;
    if (couponInputContainer) couponInputContainer.style.display = 'none';
    if (couponAppliedBadge) {
      couponAppliedBadge.style.display = 'flex';
      if (appliedCodeEl) appliedCodeEl.textContent = state.appliedCoupon.code;
      if (appliedSavedEl) appliedSavedEl.textContent = `Saved ₹${(discountPaise / 100).toFixed(0)}`;
    }
  } else {
    if (discountLine) discountLine.style.display = 'none';
    if (couponInputContainer) couponInputContainer.style.display = 'flex';
    if (couponAppliedBadge) couponAppliedBadge.style.display = 'none';
  }

  const finalPaise = Math.max(0, subtotalPaise - discountPaise);
  if (totalEl) totalEl.textContent = `₹${(finalPaise / 100).toFixed(0)}`;
}

// Coupon Actions
window.applyCoupon = async function() {
  const input = document.getElementById('cart-coupon-input');
  const btn = document.getElementById('btn-apply-coupon');
  
  if (!input) return;
  const code = (input.value || '').trim().toUpperCase();
  if (!code) {
    showCouponMessage('Please enter a coupon code', 'error');
    return;
  }

  if (!state.cart || state.cart.length === 0) {
    showCouponMessage('Add items to cart before applying coupon', 'error');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Applying...';
  }

  try {
    const res = await api('/api/payment/validate-coupon', {
      method: 'POST',
      body: {
        code,
        items: state.cart
      }
    });

    if (res.valid) {
      state.appliedCoupon = res;
      showCouponMessage(`Coupon "${code}" applied successfully!`, 'success');
      showToast(`Coupon "${code}" applied! You saved ₹${(res.discount_amount / 100).toFixed(0)}`, 'success');
      renderCart();
    } else {
      state.appliedCoupon = null;
      showCouponMessage(res.message || 'Invalid coupon code', 'error');
      renderCart();
    }
  } catch (err) {
    state.appliedCoupon = null;
    showCouponMessage(err.message || 'Failed to apply coupon', 'error');
    renderCart();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Apply';
    }
  }
};

window.removeCoupon = function() {
  state.appliedCoupon = null;
  const input = document.getElementById('cart-coupon-input');
  if (input) input.value = '';
  const msgEl = document.getElementById('coupon-message');
  if (msgEl) {
    msgEl.textContent = '';
    msgEl.style.display = 'none';
  }
  showToast('Coupon removed', 'info');
  renderCart();
};

function showCouponMessage(msg, type = 'error') {
  const msgEl = document.getElementById('coupon-message');
  if (!msgEl) return;
  msgEl.textContent = msg;
  msgEl.className = `coupon-status-msg ${type}`;
  msgEl.style.display = 'block';
}

function initCouponListeners() {
  document.getElementById('btn-apply-coupon')?.addEventListener('click', window.applyCoupon);
  document.getElementById('cart-coupon-input')?.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      window.applyCoupon();
    }
  });
  document.getElementById('btn-remove-coupon')?.addEventListener('click', window.removeCoupon);
}

// Checkout & Razorpay Integration
document.getElementById('btn-cart-checkout')?.addEventListener('click', () => {
  if (state.cart.length === 0) {
    showToast('Your cart is empty', 'warning');
    return;
  }
  executeCheckout();
});

window.buyNow = async function(id, type = 'book') {
  if (type === 'bundle') {
    if (!state.bundle || state.bundle.price == null) {
      await fetchBundle();
    }
    state.cart = [{
      id: state.bundle?.id || 'bundle',
      type: 'bundle',
      slug: state.bundle?.slug || 'complete-programming-bundle',
      title: state.bundle?.title || 'Complete Programming Bundle (All 19 eBooks)',
      price: state.bundle?.price != null ? state.bundle.price : 0
    }];
  } else {
    const book = state.books.find(b => b.id === id || b.slug === id);
    if (book) {
      if (!state.cart.some(i => i.id === book.id || i.slug === book.slug)) {
        state.cart.push({
          id: book.id,
          type: 'book',
          slug: book.slug,
          title: book.title,
          price: book.price,
          category: book.category,
          cover_image: book.cover_image || book.cover
        });
      }
    }
  }
  saveCart();
  renderCart();
  closeModals();
  openModal('cart-modal');
  
  // Focus name input for convenient customer entry
  setTimeout(() => {
    document.getElementById('checkout-name')?.focus();
  }, 200);
};

// Global Delegated Click Listeners
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;

  const action = btn.dataset.action;
  const id = btn.dataset.id;
  const slug = btn.dataset.slug;

  if (action === 'view-details') {
    e.preventDefault();
    window.openBookDetail(slug || id);
  } else if (action === 'add-to-cart') {
    e.preventDefault();
    window.addToCart(id || slug, 'book');
  } else if (action === 'buy-now') {
    e.preventDefault();
    window.buyNow(id || slug, 'book');
  } else if (action === 'add-bundle-cart') {
    e.preventDefault();
    window.addToCart(state.bundle?.id || 'bundle', 'bundle');
  } else if (action === 'buy-bundle') {
    e.preventDefault();
    window.buyNow(state.bundle?.id || 'bundle', 'bundle');
  }
});

async function executeCheckout() {
  const nameInput = document.getElementById('checkout-name');
  const emailInput = document.getElementById('checkout-email');
  const phoneInput = document.getElementById('checkout-phone');

  const customerName = nameInput ? nameInput.value.trim() : '';
  const customerEmail = emailInput ? emailInput.value.trim() : '';
  const customerPhone = phoneInput ? phoneInput.value.trim() : '';

  if (!customerName) {
    showToast('Please enter your Full Name to proceed', 'warning');
    nameInput?.focus();
    return;
  }

  if (!customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    showToast('Please enter a valid Email Address for your eBook delivery', 'warning');
    emailInput?.focus();
    return;
  }

  if (!customerPhone || customerPhone.length < 6) {
    showToast('Please enter your Mobile Number', 'warning');
    phoneInput?.focus();
    return;
  }

  const btn = document.getElementById('btn-cart-checkout');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Initializing Payment...';
  }

  try {
    const firstItem = state.cart[0];
    const product_type = state.cart.length === 1 ? firstItem.type : 'cart';
    const product_id = state.cart.length === 1 ? firstItem.id : 'cart';

    const orderData = await api('/api/payment/create-order', {
      method: 'POST',
      body: {
        customer_name: customerName,
        customer_email: customerEmail,
        customer_phone: customerPhone,
        product_type,
        product_id,
        coupon_code: state.appliedCoupon ? state.appliedCoupon.code : null,
        items: state.cart
      }
    });

    // Set customer data for Meta Pixel Manual Advanced Matching
    MetaPixel.setCustomerData({
      name: customerName,
      email: customerEmail,
      phone: customerPhone
    });

    // Track InitiateCheckout via Meta Pixel
    MetaPixel.trackInitiateCheckout(state.cart, orderData.amount);

    // Launch Razorpay
    const rzpKey = (orderData.razorpay_key_id || '').trim();
    if (typeof Razorpay !== 'undefined' && rzpKey && !rzpKey.includes('xxxx') && !rzpKey.includes('placeholder')) {
      const options = {
        key: rzpKey,
        amount: orderData.amount,
        currency: 'INR',
        name: 'CodeLibrary',
        description: orderData.description,
        order_id: orderData.razorpay_order_id,
        handler: async function (response) {
          await verifyAndCompleteOrder(response, orderData.order_id);
        },
        prefill: {
          name: customerName,
          email: customerEmail,
          contact: customerPhone
        },
        theme: {
          color: '#3b82f6'
        },
        modal: {
          ondismiss: function() {
            if (btn) {
              btn.disabled = false;
              btn.innerHTML = 'Proceed to Pay &rarr;';
            }
          }
        }
      };
      const rzp = new Razorpay(options);
      rzp.on('payment.failed', function (response) {
        console.error('Razorpay payment failed:', response.error);
        showToast(response.error?.description || response.error?.reason || 'Payment could not be processed. Please try again.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = 'Proceed to Pay &rarr;';
        }
      });
      rzp.open();
    } else {
      showToast('Payment gateway is currently unavailable. Please contact support.', 'error');
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Proceed to Pay &rarr;';
      }
    }
  } catch (err) {
    showToast(err.message || 'Payment initialization failed', 'error');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Proceed to Pay &rarr;';
    }
  }
}

let pendingSaveOrder = null;

async function verifyAndCompleteOrder(paymentResponse, clientOrderId) {
  try {
    const verifyResult = await api('/api/payment/verify', {
      method: 'POST',
      body: {
        razorpay_order_id: paymentResponse.razorpay_order_id,
        razorpay_payment_id: paymentResponse.razorpay_payment_id,
        razorpay_signature: paymentResponse.razorpay_signature,
        order_id: clientOrderId
      }
    });

    if (verifyResult.success) {
      // Set customer data for Meta Pixel Manual Advanced Matching
      MetaPixel.setCustomerData({
        name: verifyResult.customer_name,
        email: verifyResult.customer_email,
        phone: verifyResult.customer_phone
      });

      // Track Purchase event via Meta Pixel (ONLY after server verified payment)
      MetaPixel.trackPurchase(verifyResult);

      // Clear shopping cart
      state.cart = [];
      state.appliedCoupon = null;
      saveCart();
      renderCart();
      closeModals();

      // Populate Order Success Modal
      document.getElementById('success-order-id').textContent = verifyResult.order_id;
      document.getElementById('success-customer-name').textContent = verifyResult.customer_name || 'Customer';
      document.getElementById('success-customer-email').textContent = verifyResult.customer_email || 'Email on file';
      document.getElementById('success-amount-paid').textContent = `₹${((verifyResult.amount || 0) / 100).toFixed(2)}`;

      const invoiceBtn = document.getElementById('btn-success-invoice');
      if (invoiceBtn && verifyResult.invoice_url) {
        invoiceBtn.href = verifyResult.invoice_url;
      }

      // Populate Download / Drive items list
      const itemsListContainer = document.getElementById('success-items-list');
      if (itemsListContainer) {
        const items = verifyResult.items || [];
        if (items.length === 0) {
          itemsListContainer.innerHTML = '<p style="color: var(--text-secondary); font-size: 0.85rem;">eBook access unlocked.</p>';
        } else {
          itemsListContainer.innerHTML = items.map(item => {
            const driveTargetUrl = item.google_drive_url || item.download_url;
            return `
              <div style="display: flex; justify-content: space-between; align-items: center; background: var(--bg-secondary); border: 1px solid var(--border); padding: 0.85rem 1rem; border-radius: 8px; flex-wrap: wrap; gap: 0.6rem;">
                <div>
                  <div style="font-weight: 700; color: var(--text-primary); font-size: 0.95rem;">${escapeHtml(item.title)}</div>
                  <div style="font-size: 0.8rem; color: var(--text-secondary); display: flex; align-items: center; gap: 0.35rem;">
                    <i class="fab fa-google-drive" style="color: #2563eb;"></i> Notes Folder Access
                  </div>
                </div>
                <div style="display: flex; gap: 0.45rem; align-items: center; flex-wrap: wrap;">
                  <a href="${escapeHtml(driveTargetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.45rem 0.85rem; font-size: 0.83rem;">
                    <i class="fab fa-google-drive"></i> Open Google Drive Folder
                  </a>
                  <a href="${escapeHtml(item.download_url)}" target="_blank" class="btn btn-outline btn-sm" style="display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.45rem 0.75rem; font-size: 0.83rem;" title="Direct PDF Download">
                    <i class="fas fa-download"></i> Download PDF
                  </a>
                </div>
              </div>
            `;
          }).join('');
        }
      }

      // If buyer is a guest (not currently logged in), offer optional account creation to save the order
      const saveAccountCard = document.getElementById('thankyou-save-account-card');
      if (saveAccountCard) {
        if (!state.user) {
          saveAccountCard.style.display = 'block';
          pendingSaveOrder = {
            order_id: verifyResult.order_id,
            download_token: verifyResult.download_token,
            email: verifyResult.customer_email,
            name: verifyResult.customer_name
          };

          const saveBtn = document.getElementById('btn-thankyou-save-account');
          if (saveBtn) {
            saveBtn.onclick = () => {
              openAuthModal('register', pendingSaveOrder);
            };
          }
        } else {
          saveAccountCard.style.display = 'none';
          pendingSaveOrder = null;
        }
      }

      openModal('thankyou-modal');
      showToast('🎉 Payment verified! Your eBooks and invoice are ready.', 'success');
    }
  } catch (err) {
    showToast(err.message || 'Payment verification failed', 'error');
  } finally {
    const btn = document.getElementById('btn-cart-checkout');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Proceed to Pay &rarr;';
    }
  }
}

// Bundle Section Actions
function initBundleActions() {
  document.getElementById('btn-buy-bundle')?.addEventListener('click', () => {
    buyNow(state.bundle?.id || 'bundle', 'bundle');
  });

  document.getElementById('btn-add-bundle-cart')?.addEventListener('click', () => {
    addToCart(state.bundle?.id || 'bundle', 'bundle');
  });
}

// Reviews Carousel
function initReviewsCarousel() {
  document.getElementById('review-prev')?.addEventListener('click', () => {
    navigateReview(-1);
  });
  document.getElementById('review-next')?.addEventListener('click', () => {
    navigateReview(1);
  });
}

function renderReviews() {
  const track = document.getElementById('reviews-track');
  const dotsContainer = document.getElementById('review-dots');
  if (!track || state.reviews.length === 0) return;

  track.innerHTML = state.reviews.map(r => `
    <div class="review-card">
      <div class="review-stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div>
      <p class="review-text">"${escapeHtml(r.review)}"</p>
      <div class="review-author">
        <div class="author-avatar"><i class="fas fa-user"></i></div>
        <div class="author-name">${escapeHtml(r.name)}</div>
      </div>
    </div>
  `).join('');

  if (dotsContainer) {
    dotsContainer.innerHTML = state.reviews.map((_, i) => `
      <span class="carousel-dot ${i === 0 ? 'active' : ''}" onclick="goToReview(${i})"></span>
    `).join('');
  }

  updateReviewCarouselPosition();
}

function navigateReview(direction) {
  if (state.reviews.length === 0) return;
  state.currentReviewIndex = (state.currentReviewIndex + direction + state.reviews.length) % state.reviews.length;
  updateReviewCarouselPosition();
}

window.goToReview = function(index) {
  state.currentReviewIndex = index;
  updateReviewCarouselPosition();
};

function updateReviewCarouselPosition() {
  const track = document.getElementById('reviews-track');
  if (!track) return;
  track.style.transform = `translateX(-${state.currentReviewIndex * 100}%)`;

  const dots = document.querySelectorAll('.carousel-dot');
  dots.forEach((dot, idx) => {
    dot.classList.toggle('active', idx === state.currentReviewIndex);
  });
}

// FAQ Accordion
function initFAQ() {
  const items = document.querySelectorAll('.faq-item');
  items.forEach(item => {
    const question = item.querySelector('.faq-question');
    question.addEventListener('click', () => {
      const isOpen = item.classList.contains('active');
      items.forEach(i => i.classList.remove('active'));
      if (!isOpen) {
        item.classList.add('active');
      }
    });
  });
}

// Contact Form
function initContact() {
  document.getElementById('contact-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('contact-name').value;
    const email = document.getElementById('contact-email').value;
    const message = document.getElementById('contact-message').value;
    const btn = document.getElementById('btn-contact-submit');

    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending...';

    try {
      const res = await api('/api/contact', {
        method: 'POST',
        body: { name, email, message }
      });
      showToast(res.message || 'Message sent successfully!', 'success');
      e.target.reset();
    } catch (err) {
      showToast(err.message || 'Failed to send message', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<span>Send Message</span> <i class="fas fa-paper-plane"></i>';
    }
  });
}

// Navigation & Mobile Menu
function initNavigation() {
  const header = document.getElementById('main-header');
  const links = document.querySelectorAll('.nav-links a');

  window.addEventListener('scroll', () => {
    if (window.scrollY > 40) {
      header.classList.add('scrolled');
    } else {
      header.classList.remove('scrolled');
    }
  });

  // Mobile menu toggle
  const mobileBtn = document.getElementById('btn-mobile-menu');
  const mobileMenu = document.getElementById('mobile-menu');
  const closeMobile = document.querySelector('.close-menu');

  mobileBtn?.addEventListener('click', () => mobileMenu.classList.add('active'));
  closeMobile?.addEventListener('click', () => mobileMenu.classList.remove('active'));

  document.querySelectorAll('.mobile-nav-links a').forEach(a => {
    a.addEventListener('click', () => mobileMenu.classList.remove('active'));
  });
}

// Modal Helpers
function openModal(id) {
  closeModals();
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.add('active');
    document.body.classList.add('modal-open');
  }
}
window.openModal = openModal;

window.closeModals = function() {
  document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
  document.body.classList.remove('modal-open');
};

document.querySelectorAll('.close-modal').forEach(btn => {
  btn.addEventListener('click', window.closeModals);
});

document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) window.closeModals();
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.closeModals();
});

// Legal Policies Modal
window.showLegalModal = function(type) {
  const titleEl = document.getElementById('legal-modal-title');
  const bodyEl = document.getElementById('legal-modal-body');

  const policies = {
    terms: {
      title: 'Terms & Conditions',
      content: `
        <p>By purchasing and downloading digital eBooks from CodeLibrary, you agree to the following terms:</p>
        <ul>
          <li>All eBooks are copyrighted materials intended solely for personal educational use.</li>
          <li>Redistribution, public sharing, reproduction, or resale without written permission is strictly prohibited.</li>
          <li>Purchasing grants lifetime non-exclusive digital access for personal learning on your devices.</li>
        </ul>
      `
    },
    privacy: {
      title: 'Privacy Policy',
      content: `
        <p>CodeLibrary respects your privacy and is committed to protecting your personal data:</p>
        <ul>
          <li>We collect your name and email address strictly to deliver and manage your eBook licenses and access tokens.</li>
          <li>We never sell, rent, or trade your personal data to third parties.</li>
          <li>All payments are securely processed through Razorpay PCI-DSS certified infrastructure.</li>
        </ul>
      `
    },
    refund: {
      title: 'Refund Policy',
      content: `
        <p>At CodeLibrary, your satisfaction is our priority:</p>
        <ul>
          <li>Because our products are digital downloads delivered immediately upon purchase, please contact our support team at support@codelibrary.in within 7 days of purchase if you encounter technical difficulties with file formatting.</li>
          <li>We guarantee prompt customer assistance and replacement file support.</li>
        </ul>
      `
    }
  };

  const selected = policies[type] || policies.terms;
  titleEl.textContent = selected.title;
  bodyEl.innerHTML = selected.content;
  openModal('legal-modal');
};

// Toast Notifications
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  
  const iconMap = {
    success: 'fa-check-circle',
    error: 'fa-exclamation-circle',
    warning: 'fa-exclamation-triangle',
    info: 'fa-info-circle'
  };

  toast.innerHTML = `
    <i class="fas ${iconMap[type] || 'fa-info-circle'}"></i>
    <span>${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Utility Helpers
function formatCurrency(amountInPaise) {
  if (amountInPaise == null || isNaN(amountInPaise)) return '₹0';
  const rupees = Math.round(Number(amountInPaise) / 100);
  return '₹' + rupees.toLocaleString('en-IN');
}

function formatCategory(cat) {
  if (!cat) return 'Programming';
  return cat.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Customer Authentication & Library Controller
async function checkAuthStatus() {
  try {
    const res = await fetch('/api/auth/me', {
      headers: { 'Accept': 'application/json' },
      credentials: 'same-origin'
    });
    if (res.ok) {
      const data = await res.json();
      state.user = data.user || data;
      if (state.user) {
        MetaPixel.setCustomerData({
          name: state.user.name,
          email: state.user.email,
          phone: state.user.phone
        });
      }
    } else {
      state.user = null;
    }
  } catch (err) {
    state.user = null;
  }
  updateAuthUI();
}

function updateAuthUI() {
  const navUserText = document.getElementById('nav-user-text');
  const btnAuthOpen = document.getElementById('btn-auth-open');
  const btnLibraryOpen = document.getElementById('btn-library-open');
  const mobileUserText = document.getElementById('mobile-user-text');
  const mobileLibraryItem = document.getElementById('mobile-library-item');

  if (state.user) {
    const displayName = state.user.name ? state.user.name.split(' ')[0] : 'Account';
    if (navUserText) navUserText.textContent = displayName;
    if (btnAuthOpen) {
      btnAuthOpen.title = `Signed in as ${state.user.email}`;
    }
    if (btnLibraryOpen) {
      btnLibraryOpen.style.display = 'inline-flex';
    }
    if (mobileUserText) mobileUserText.textContent = `${displayName} (Sign Out)`;
    if (mobileLibraryItem) mobileLibraryItem.style.display = 'block';
  } else {
    if (navUserText) navUserText.textContent = 'Sign In';
    if (btnAuthOpen) {
      btnAuthOpen.title = 'Account / Sign In';
    }
    if (btnLibraryOpen) {
      btnLibraryOpen.style.display = 'none';
    }
    if (mobileUserText) mobileUserText.textContent = 'Sign In / Account';
    if (mobileLibraryItem) mobileLibraryItem.style.display = 'none';
  }
}

window.handleNavAuthClick = function() {
  if (state.user) {
    openLibraryModal();
  } else {
    openAuthModal('login');
  }
};

window.handleMobileAuthClick = function() {
  closeModals();
  const mobileMenu = document.getElementById('mobile-menu');
  if (mobileMenu) mobileMenu.classList.remove('active');
  
  if (state.user) {
    handleCustomerLogout();
  } else {
    openAuthModal('login');
  }
};

window.openAuthModal = function(tab = 'login', saveOrderData = null) {
  closeModals();
  const errorEl = document.getElementById('auth-error-msg');
  if (errorEl) {
    errorEl.style.display = 'none';
    errorEl.textContent = '';
  }

  if (saveOrderData) {
    pendingSaveOrder = saveOrderData;
    const subtitle = document.getElementById('auth-modal-subtitle');
    if (subtitle) subtitle.textContent = 'Create an account or Sign In to save your purchased eBooks';
    
    const loginEmail = document.getElementById('customer-login-email');
    const regEmail = document.getElementById('customer-reg-email');
    const regName = document.getElementById('customer-reg-name');
    if (loginEmail && saveOrderData.email) loginEmail.value = saveOrderData.email;
    if (regEmail && saveOrderData.email) regEmail.value = saveOrderData.email;
    if (regName && saveOrderData.name) regName.value = saveOrderData.name;
  } else {
    const subtitle = document.getElementById('auth-modal-subtitle');
    if (subtitle) subtitle.textContent = 'Access your purchased eBooks anytime';
  }

  switchAuthTab(tab);
  openModal('auth-modal');
};

window.switchAuthTab = function(tab) {
  const tabLogin = document.getElementById('tab-btn-login');
  const tabReg = document.getElementById('tab-btn-register');
  const formLogin = document.getElementById('customer-login-form');
  const formReg = document.getElementById('customer-register-form');
  const errorEl = document.getElementById('auth-error-msg');
  if (errorEl) {
    errorEl.style.display = 'none';
    errorEl.textContent = '';
  }

  if (tab === 'register') {
    tabLogin?.classList.remove('active');
    if (tabLogin) {
      tabLogin.style.background = 'transparent';
      tabLogin.style.color = 'var(--text-secondary)';
    }
    tabReg?.classList.add('active');
    if (tabReg) {
      tabReg.style.background = 'var(--bg-card)';
      tabReg.style.color = 'var(--text-primary)';
    }
    if (formLogin) formLogin.style.display = 'none';
    if (formReg) formReg.style.display = 'block';
  } else {
    tabReg?.classList.remove('active');
    if (tabReg) {
      tabReg.style.background = 'transparent';
      tabReg.style.color = 'var(--text-secondary)';
    }
    tabLogin?.classList.add('active');
    if (tabLogin) {
      tabLogin.style.background = 'var(--bg-card)';
      tabLogin.style.color = 'var(--text-primary)';
    }
    if (formReg) formReg.style.display = 'none';
    if (formLogin) formLogin.style.display = 'block';
  }
};

window.toggleAuthPassword = function(inputId, btnEl) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const isPass = input.type === 'password';
  input.type = isPass ? 'text' : 'password';
  const icon = btnEl ? btnEl.querySelector('i') : null;
  if (icon) {
    icon.className = isPass ? 'fas fa-eye-slash' : 'fas fa-eye';
  }
};

let isAuthSubmitting = false;

window.handleCustomerLogin = async function(e) {
  if (e && typeof e.preventDefault === 'function') {
    e.preventDefault();
  }
  if (isAuthSubmitting) return;

  const emailEl = document.getElementById('customer-login-email');
  const passEl = document.getElementById('customer-login-password');
  const email = emailEl ? emailEl.value.trim() : '';
  const password = passEl ? passEl.value : '';
  const btn = document.getElementById('btn-customer-login-submit');
  const errorEl = document.getElementById('auth-error-msg');

  if (!email || !password) {
    if (errorEl) {
      errorEl.textContent = 'Please enter both email and password';
      errorEl.style.display = 'block';
    }
    return;
  }

  isAuthSubmitting = true;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Signing In...';
  }
  if (errorEl) errorEl.style.display = 'none';

  try {
    const payload = { email, password };
    if (pendingSaveOrder) {
      payload.order_id = pendingSaveOrder.order_id;
      payload.download_token = pendingSaveOrder.download_token;
    }

    const res = await api('/api/auth/login', {
      method: 'POST',
      body: payload
    });

    state.user = res.user;
    if (state.user) {
      MetaPixel.setCustomerData({
        name: state.user.name,
        email: state.user.email,
        phone: state.user.phone
      });
    }
    updateAuthUI();
    closeModals();
    showToast(`Welcome back, ${state.user.name || 'Student'}!`, 'success');

    if (pendingSaveOrder) {
      showToast('🎉 Your purchase has been saved to My Library!', 'success');
      pendingSaveOrder = null;
      const saveCard = document.getElementById('thankyou-save-account-card');
      if (saveCard) saveCard.style.display = 'none';
    }
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = err.message || 'Invalid email or password';
      errorEl.style.display = 'block';
    }
  } finally {
    isAuthSubmitting = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>Sign In</span> <i class="fas fa-sign-in-alt"></i>';
    }
  }
};

window.handleCustomerRegister = async function(e) {
  if (e && typeof e.preventDefault === 'function') {
    e.preventDefault();
  }
  if (isAuthSubmitting) return;

  const nameEl = document.getElementById('customer-reg-name');
  const emailEl = document.getElementById('customer-reg-email');
  const passEl = document.getElementById('customer-reg-password');
  const name = nameEl ? nameEl.value.trim() : '';
  const email = emailEl ? emailEl.value.trim() : '';
  const password = passEl ? passEl.value : '';
  const btn = document.getElementById('btn-customer-reg-submit');
  const errorEl = document.getElementById('auth-error-msg');

  if (!name || !email || !password) {
    if (errorEl) {
      errorEl.textContent = 'Please fill out all fields';
      errorEl.style.display = 'block';
    }
    return;
  }

  if (password.length < 6) {
    if (errorEl) {
      errorEl.textContent = 'Password must be at least 6 characters long';
      errorEl.style.display = 'block';
    }
    return;
  }

  isAuthSubmitting = true;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Creating Account...';
  }
  if (errorEl) errorEl.style.display = 'none';

  try {
    const payload = { name, email, password };
    if (pendingSaveOrder) {
      payload.order_id = pendingSaveOrder.order_id;
      payload.download_token = pendingSaveOrder.download_token;
    }

    const res = await api('/api/auth/register', {
      method: 'POST',
      body: payload
    });

    state.user = res.user;
    if (state.user) {
      MetaPixel.setCustomerData({
        name: state.user.name,
        email: state.user.email,
        phone: state.user.phone
      });
    }
    updateAuthUI();
    closeModals();
    showToast(`Account created! Welcome, ${state.user.name}!`, 'success');

    if (pendingSaveOrder) {
      showToast('🎉 Your purchase has been saved to My Library!', 'success');
      pendingSaveOrder = null;
      const saveCard = document.getElementById('thankyou-save-account-card');
      if (saveCard) saveCard.style.display = 'none';
    }
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = err.message || 'Could not create account';
      errorEl.style.display = 'block';
    }
  } finally {
    isAuthSubmitting = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>Create Account</span> <i class="fas fa-user-plus"></i>';
    }
  }
};

function initCustomerAuthListeners() {
  document.getElementById('btn-auth-open')?.addEventListener('click', window.handleNavAuthClick);
  document.getElementById('btn-library-open')?.addEventListener('click', window.openLibraryModal);

  document.getElementById('customer-login-form')?.addEventListener('submit', window.handleCustomerLogin);
  document.getElementById('customer-register-form')?.addEventListener('submit', window.handleCustomerRegister);
}

window.handleCustomerLogout = async function() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (e) {}
  state.user = null;
  state.myBooks = [];
  try {
    localStorage.removeItem('codelibrary_customer_data');
  } catch (e) {}
  updateAuthUI();
  closeModals();
  showToast('You have been signed out.', 'info');
};

window.openLibraryModal = async function() {
  if (!state.user) {
    openAuthModal('login');
    return;
  }

  closeModals();
  const container = document.getElementById('library-books-container');
  const welcomeEl = document.getElementById('library-user-welcome');
  if (welcomeEl) {
    welcomeEl.textContent = `Welcome, ${state.user.name} (${state.user.email}) — Your purchased eBooks & notes`;
  }

  if (container) {
    container.innerHTML = `
      <div style="text-align: center; padding: 3rem 1rem; color: var(--text-secondary);">
        <i class="fas fa-spinner fa-spin" style="font-size: 2rem; color: var(--accent-blue); margin-bottom: 1rem;"></i>
        <p>Loading your personal library...</p>
      </div>
    `;
  }

  openModal('library-modal');

  try {
    const data = await api('/api/auth/my-books');
    state.myBooks = Array.isArray(data.books) ? data.books : (Array.isArray(data) ? data : []);

    if (!container) return;

    if (state.myBooks.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 3rem 1rem;">
          <div style="font-size: 3rem; color: var(--text-secondary); opacity: 0.5; margin-bottom: 1rem;">
            <i class="fas fa-book-open"></i>
          </div>
          <h3 style="font-size: 1.2rem; font-weight: 700; color: var(--text-primary); margin-bottom: 0.5rem;">Your Library is Empty</h3>
          <p style="color: var(--text-secondary); font-size: 0.9rem; max-width: 420px; margin: 0 auto 1.5rem;">
            You haven't purchased any eBooks yet on this account. Explore our catalog of programming guides to get started!
          </p>
          <a href="#ebooks" class="btn btn-primary" onclick="closeModals();">
            <i class="fas fa-book-reader"></i> Explore eBooks &rarr;
          </a>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 1rem; max-height: 480px; overflow-y: auto; padding-right: 0.25rem;">
        ${state.myBooks.map((book, idx) => {
          const driveTargetUrl = book.google_drive_url || book.download_url;
          const dateStr = book.granted_at ? new Date(book.granted_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Purchased';
          
          return `
            <div style="display: flex; align-items: center; justify-content: space-between; background: var(--bg-card); border: 1px solid var(--border); border-radius: 12px; padding: 1rem 1.25rem; gap: 1rem; flex-wrap: wrap; box-shadow: var(--neu-flat-sm);">
              <div style="display: flex; align-items: center; gap: 1rem; min-width: 220px; flex: 1;">
                ${book.cover_image ? `
                  <img src="${escapeHtml(book.cover_image)}" alt="${escapeHtml(book.title)}" style="width: 50px; height: 68px; object-fit: cover; border-radius: 6px; box-shadow: 0 4px 10px rgba(0,0,0,0.15);" onerror="this.style.display='none'">
                ` : `
                  <div style="width: 50px; height: 68px; background: var(--gradient-1); border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 1.2rem;">
                    <i class="fas fa-file-pdf"></i>
                  </div>
                `}
                <div>
                  <div style="font-weight: 800; font-size: 1rem; color: var(--text-primary);">${escapeHtml(book.title)}</div>
                  <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.15rem;">
                    <span style="display: inline-block; background: var(--bg-secondary); padding: 0.15rem 0.5rem; border-radius: 4px; font-weight: 600; text-transform: capitalize;">${escapeHtml(formatCategory(book.category))}</span>
                    <span style="margin-left: 0.5rem; opacity: 0.85;">Unlocked on ${dateStr}</span>
                  </div>
                </div>
              </div>

              <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                <a href="${escapeHtml(driveTargetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.5rem 1rem; font-size: 0.85rem;">
                  <i class="fab fa-google-drive"></i> Open Google Drive Folder
                </a>
                <a href="${escapeHtml(book.download_url)}" target="_blank" class="btn btn-outline btn-sm" style="display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.5rem 0.85rem; font-size: 0.85rem;">
                  <i class="fas fa-download"></i> Download PDF
                </a>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } catch (err) {
    if (container) {
      container.innerHTML = `
        <div style="text-align: center; padding: 2.5rem 1rem; color: #ef4444;">
          <i class="fas fa-exclamation-circle" style="font-size: 2rem; margin-bottom: 0.75rem;"></i>
          <p>Could not load your library: ${escapeHtml(err.message)}</p>
          <button class="btn btn-secondary mt-4" onclick="openLibraryModal()">Retry</button>
        </div>
      `;
    }
  }
};

