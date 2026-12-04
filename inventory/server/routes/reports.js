'use strict';

const express = require('express');
const reports = require('../services/reports');

const router = express.Router();

router.get('/', async (req, res) => {
  res.json(await reports.report(req.query));
});

/** Wraps a CSV builder into a download response; errors go to the handler. */
function csvRoute(builder) {
  return async (req, res, next) => {
    try {
      const result = await builder(req.query);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('X-Exported-Rows', String(result.rows));
      res.send(result.content);
    } catch (error) {
      next(error);
    }
  };
}

router.get('/sales.csv', csvRoute(reports.salesCsv));
router.get('/products.csv', csvRoute(reports.productsCsv));
router.get('/stock-history.csv', csvRoute(reports.stockHistoryCsv));
router.get('/low-stock.csv', csvRoute(reports.lowStockCsv));

module.exports = router;
