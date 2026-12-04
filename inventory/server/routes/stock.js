'use strict';

const express = require('express');
const stock = require('../services/stock');
const products = require('../services/products');
const { integer, bad } = require('../lib/validate');

const router = express.Router();

router.get('/', async (req, res) => {
  res.json(await stock.stockOverview(req.query));
});

router.get('/recent', async (req, res, next) => {
  try {
    res.json({ items: await stock.recent(req.query.limit) });
  } catch (error) {
    next(error);
  }
});

router.get('/history', async (req, res) => {
  res.json(await stock.list(req.query));
});

router.get('/history/summary', async (req, res) => {
  res.json(await stock.summary(req.query));
});

/**
 * Bulk restock in one request: { lines: [{ productId, quantity, note }] }
 * Each line is validated and applied on its own; per-line results are returned
 * so the UI can report exactly what succeeded and which lines failed.
 */
router.post('/bulk', async (req, res, next) => {
  try {
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!lines.length) throw bad('Add at least one product to restock.');
    if (lines.length > 100) throw bad('Restock at most 100 products at a time.');
    const results = [];
    for (const line of lines) {
      try {
        const productId = integer(line.productId, 'Product');
        const quantity = integer(line.quantity, 'Quantity', { min: 1, max: 1e6 });
        const product = await products.addStock(productId, {
          quantity,
          note: line.note || 'Bulk restock',
          actor: req.user?.username,
        });
        results.push({ productId, ok: true, name: product.name, stock: product.stock, added: quantity });
      } catch (error) {
        results.push({ productId: line?.productId ?? null, ok: false, error: error.message });
      }
    }
    res.json({
      ok: results.every((r) => r.ok),
      results,
      applied: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
