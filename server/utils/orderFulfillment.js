const { v4: uuidv4 } = require('uuid');

/**
 * Resolves all purchased books/items for an order (supports 'book', 'bundle', and 'cart' orders)
 * and optionally grants download_access rows idempotently via INSERT OR IGNORE.
 */
function resolveOrderProducts(db, order, options = {}) {
  const { grantAccess = false, customerId = null } = options;
  const effectiveCustomerId = customerId || order.customer_id || 'guest';
  const purchasedProducts = [];

  let rawItems = [];
  try {
    rawItems = order.items_json ? JSON.parse(order.items_json) : [];
  } catch (e) {
    rawItems = [];
  }

  const pushProduct = (book) => {
    if (!book) return;
    if (grantAccess) {
      db.prepare('INSERT OR IGNORE INTO download_access (id, customer_id, book_id, order_id) VALUES (?, ?, ?, ?)').run(
        uuidv4(), effectiveCustomerId, book.id, order.id
      );
    }
    if (!purchasedProducts.some(p => p.id === book.id)) {
      purchasedProducts.push({
        id: book.id,
        title: book.title,
        slug: book.slug,
        category: book.category,
        price: book.price,
        cover_image: book.cover_image,
        google_drive_url: book.google_drive_url || null,
        type: 'book',
        download_url: `/api/orders/${order.id}/download/${book.id}?token=${order.download_token}`
      });
    }
  };

  if (order.order_type === 'book') {
    const book = db.prepare('SELECT id, title, slug, category, price, cover_image, google_drive_url FROM books WHERE id = ? OR slug = ?').get(order.product_id, order.product_id);
    pushProduct(book);
  } else if (order.order_type === 'bundle') {
    const bundle = db.prepare("SELECT id, title, slug, price, books FROM bundles WHERE (id = ? OR slug = ? OR ? = 'bundle')").get(order.product_id, order.product_id, order.product_id);
    if (bundle) {
      let bookIds = [];
      try { bookIds = JSON.parse(bundle.books || '[]'); } catch (e) { bookIds = []; }
      for (const bid of bookIds) {
        const book = db.prepare('SELECT id, title, slug, category, price, cover_image, google_drive_url FROM books WHERE id = ? OR slug = ?').get(bid, bid);
        pushProduct(book);
      }
    }
  } else if (Array.isArray(rawItems) && rawItems.length > 0) {
    for (const item of rawItems) {
      if (item.type === 'bundle') {
        const bundle = db.prepare("SELECT id, title, slug, price, books FROM bundles WHERE (id = ? OR slug = ? OR ? = 'bundle')").get(item.id, item.id, item.id);
        if (bundle) {
          let bookIds = [];
          try { bookIds = JSON.parse(bundle.books || '[]'); } catch (e) { bookIds = []; }
          for (const bid of bookIds) {
            const book = db.prepare('SELECT id, title, slug, category, price, cover_image, google_drive_url FROM books WHERE id = ? OR slug = ?').get(bid, bid);
            pushProduct(book);
          }
        }
      } else {
        const book = db.prepare('SELECT id, title, slug, category, price, cover_image, google_drive_url FROM books WHERE id = ? OR slug = ?').get(item.id, item.id || item.slug);
        pushProduct(book);
      }
    }
  }

  return purchasedProducts;
}

module.exports = { resolveOrderProducts };
