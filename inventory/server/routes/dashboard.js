'use strict';

const express = require('express');
const db = require('../db');
const products = require('../services/products');
const sales = require('../services/sales');
const stock = require('../services/stock');
const storage = require('../services/storage');
const time = require('../lib/time');

const router = express.Router();

async function sparkline(days) {
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;
  const dates = time.lastShopDates(days, tz);
  const rows = await db.all(
    `SELECT sale_date AS date, SUM(total) AS revenue, SUM(quantity) AS quantity
       FROM sales WHERE cancelled = 0 AND sale_date >= ? GROUP BY sale_date`,
    dates[0],
  );
  const map = new Map(rows.map((r) => [r.date, r]));
  return dates.map((date) => ({
    date,
    revenue: products.round2(map.get(date)?.revenue || 0),
    quantity: map.get(date)?.quantity || 0,
  }));
}

router.get('/', async (req, res, next) => {
  try {
  const stats = await products.stats();
  const lowList = await db.all(
    'SELECT * FROM products WHERE stock < min_stock ORDER BY (min_stock - stock) DESC, stock ASC LIMIT 6',
  );
  const photoMap = await products.photosForMany(lowList.map((p) => p.id));
  const settings = await db.getSettings();

  res.json({
    stats,
    todaySales: await sales.todaySales(8),
    recentSales: await sales.recentSales(8),
    recentStock: await stock.recent(6),
    lowStock: lowList.map((p) => products.serialize(p, photoMap.get(p.id) || [], settings)),
    trend: await sparkline(14),
    topProducts: (await sales.summary({})).topProducts,
    alerts: await db.all('SELECT * FROM low_stock_alerts ORDER BY created_at DESC LIMIT 5'),
    storage: storage.storageStatus(),
    shop: {
      name: settings['shop']?.name || 'StockRoom',
      timezone: settings['shop']?.timezone || time.DEFAULT_TZ,
      currency: settings['shop']?.currency || 'INR',
    },
  });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
