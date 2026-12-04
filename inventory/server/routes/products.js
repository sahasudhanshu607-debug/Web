'use strict';

const express = require('express');
const config = require('../config');
const db = require('../db');
const products = require('../services/products');
const sales = require('../services/sales');
const storage = require('../services/storage');
const { handleUpload } = require('../lib/upload');
const { id } = require('../lib/validate');

const router = express.Router();

router.get('/', async (req, res) => {
  res.json(await products.listProducts(req.query));
});

router.get('/meta/sku-suggestion', async (req, res, next) => {
  try {
    res.json({ sku: await products.suggestSku() });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res) => {
  res.json(await products.getProduct(id(req.params.id)));
});

router.get('/:id/history', async (req, res) => {
  res.json(await sales.productHistory(id(req.params.id), req.query));
});

router.post('/', handleUpload, async (req, res, next) => {
  try {
    const product = await products.createProduct(req.body, req.files || []);
    res.status(201).json(product);
  } catch (error) {
    next(error);
  }
});

function parseRemoveIds(body) {
  if (Array.isArray(body.removePhotoIds)) return body.removePhotoIds;
  if (typeof body.removePhotoIds === 'string' && body.removePhotoIds.trim()) {
    if (body.removePhotoIds.trim().startsWith('[')) {
      try {
        return JSON.parse(body.removePhotoIds);
      } catch {
        return [];
      }
    }
    return body.removePhotoIds.split(',');
  }
  return [];
}

router.patch('/:id', handleUpload, async (req, res, next) => {
  try {
    req.body.removePhotoIds = parseRemoveIds(req.body);
    const product = await products.updateProduct(id(req.params.id), req.body, req.files || []);
    res.json(product);
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const result = await products.deleteProduct(id(req.params.id), {
      confirmName: req.body?.confirmName ?? req.query.confirmName,
      actor: req.user?.username,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

/* --------------------------------- stock --------------------------------- */

router.post('/:id/stock', async (req, res, next) => {
  try {
    const productId = id(req.params.id);
    if (req.body.action === 'set') {
      const product = await products.correctStock(productId, {
        target: req.body.quantity,
        note: req.body.note,
        actor: req.user?.username,
      });
      res.json(product);
      return;
    }
    const product = await products.addStock(productId, {
      quantity: req.body.quantity,
      note: req.body.note,
      actor: req.user?.username,
    });
    res.json(product);
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/threshold', async (req, res, next) => {
  try {
    res.json(await products.setMinStock(id(req.params.id), req.body.minStock));
  } catch (error) {
    next(error);
  }
});

/* --------------------------------- photos -------------------------------- */

router.post('/:id/photos', handleUpload, async (req, res, next) => {
  try {
    const productId = id(req.params.id);
    products.getProduct(productId); // 404 when missing
    const files = req.files || [];
    if (!files.length) {
      res.status(400).json({ error: 'Choose at least one photo to upload.' });
      return;
    }
    const existing = Number((await db.get('SELECT COUNT(*) AS n FROM product_photos WHERE product_id = ?', productId)).n);
    if (existing + files.length > config.MAX_PHOTOS_PER_PRODUCT) {
      res.status(400).json({
        error: `A product can have at most ${config.MAX_PHOTOS_PER_PRODUCT} photos (currently ${existing}).`,
      });
      return;
    }
    await products.attachPhotos(productId, files);
    res.status(201).json(products.getProduct(productId));
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/photos/:photoId/primary', async (req, res, next) => {
  try {
    const productId = id(req.params.id);
    const photoId = id(req.params.photoId, 'photoId');
    const photo = await db.get('SELECT * FROM product_photos WHERE id = ? AND product_id = ?', photoId, productId);
    if (!photo) return res.status(404).json({ error: 'Photo not found' });
    const others = await db.all(
      'SELECT id FROM product_photos WHERE product_id = ? AND id != ? ORDER BY sort_order ASC, id ASC',
      productId,
      photoId,
    );
    await db.run('UPDATE product_photos SET sort_order = 0 WHERE id = ?', photoId);
    for (const [index, p] of others.entries()) {
      await db.run('UPDATE product_photos SET sort_order = ? WHERE id = ?', index + 1, p.id);
    }
    res.json(await products.getProduct(productId));
  } catch (error) {
    next(error);
  }
});

router.delete('/:id/photos/:photoId', async (req, res, next) => {
  try {
    const productId = id(req.params.id);
    const photoId = id(req.params.photoId, 'photoId');
    const photo = await db.get('SELECT * FROM product_photos WHERE id = ? AND product_id = ?', photoId, productId);
    if (!photo) return res.status(404).json({ error: 'Photo not found' });
    const count = Number((await db.get('SELECT COUNT(*) AS n FROM product_photos WHERE product_id = ?', productId)).n);
    if (count <= 1) {
      return res.status(400).json({ error: 'A product needs at least one photo. Upload a replacement first.' });
    }
    await db.run('DELETE FROM product_photos WHERE id = ?', photoId);
    const used = await db.get('SELECT id FROM sales WHERE photo_key = ? LIMIT 1', photo.storage_key);
    if (!used) await storage.remove(photo.storage_key);
    res.json(await products.getProduct(productId));
  } catch (error) {
    next(error);
  }
});

module.exports = router;
