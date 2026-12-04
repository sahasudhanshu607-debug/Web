'use strict';

const express = require('express');
const sales = require('../services/sales');
const { id } = require('../lib/validate');

const router = express.Router();

router.get('/', (req, res) => {
  res.json(sales.listSales(req.query));
});

router.get('/summary', (req, res) => {
  res.json(sales.summary(req.query));
});

router.get('/register', (req, res) => {
  res.json(sales.dailyRegister(req.query));
});

router.get('/export.csv', (req, res, next) => {
  try {
    const result = require('../services/reports').salesCsv(req.query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.content);
  } catch (error) {
    next(error);
  }
});

router.get('/:id', (req, res) => {
  res.json(sales.getSale(id(req.params.id)));
});

router.post('/', async (req, res, next) => {
  try {
    const result = await sales.createSale(req.body, { req, actor: req.user?.username });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    res.json(await sales.updateSale(id(req.params.id), req.body, { req, actor: req.user?.username }));
  } catch (error) {
    next(error);
  }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const result = await sales.cancelSale(id(req.params.id), {
      req,
      actor: req.user?.username,
      reason: req.body?.reason,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/restore', async (req, res, next) => {
  try {
    res.json(await sales.restoreSale(id(req.params.id), { req, actor: req.user?.username }));
  } catch (error) {
    next(error);
  }
});

module.exports = router;
