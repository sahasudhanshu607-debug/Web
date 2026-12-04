'use strict';

/**
 * Low stock watchlist. StockRoom does not send SMS, WhatsApp or voice calls —
 * low stock is surfaced in the app (sidebar badge, dashboard card, this page)
 * and through the /api/reports/low-stock.csv export.
 */

const express = require('express');
const db = require('../db');
const products = require('../services/products');
const storage = require('../services/storage');

const router = express.Router();

router.get('/', async (req, res) => {
  const settings = await db.getSettings();
  const lowRows = await db.all(
    'SELECT * FROM products WHERE stock < min_stock ORDER BY (min_stock - stock) DESC, stock ASC',
  );
  const photoMap = await products.photosForMany(lowRows.map((r) => r.id));

  const serialize = (row) => products.serialize(row, photoMap.get(row.id) || [], settings);

  res.json({
    lowStock: lowRows.map(serialize),
    totals: {
      low: lowRows.length,
      out: lowRows.filter((r) => r.stock <= 0).length,
      unitsShort: lowRows.reduce((sum, r) => sum + Math.max(r.min_stock - r.stock, 0), 0),
      value: products.round2(lowRows.reduce((sum, r) => sum + r.stock * r.purchase_price, 0)),
    },
    thresholdDefault: settings['shop']?.default_min_stock ?? 12,
    storage: storage.storageStatus(),
  });
});

module.exports = router;
