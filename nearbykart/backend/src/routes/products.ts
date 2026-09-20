import { Router, Response } from 'express';
import pool from '../config/database.js';
import { authenticate, authorize, AuthRequest } from '../middleware/auth.js';

const router = Router();

// Search products with filters
router.get('/search', async (req: AuthRequest, res: Response) => {
  try {
    const { q, category_id, shop_id, latitude, longitude, radius = 10, min_price, max_price, availability, delivery_available, sort = 'relevance' } = req.query;
    
    let query = `
      SELECT p.*, s.name as shop_name, s.latitude as shop_latitude, s.longitude as shop_longitude,
             c.name as category_name, ds.delivery_available as shop_delivery_available, ds.delivery_charge,
             CASE 
               WHEN $5 IS NOT NULL AND $6 IS NOT NULL 
               THEN ROUND((6371 * acos(cos(radians($5)) * cos(radians(s.latitude)) * cos(radians(s.longitude) - radians($6)) + sin(radians($5)) * sin(radians(s.latitude))))::numeric, 2)
               ELSE NULL
             END as distance_km
      FROM products p
      JOIN shops s ON p.shop_id = s.id
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN delivery_settings ds ON s.id = ds.shop_id
      WHERE p.is_active = true AND s.is_active = true
    `;
    
    const params: any[] = [];
    let paramIndex = 0;
    
    if (q) {
      params[++paramIndex] = `%${q}%`;
      query += ` AND (p.name ILIKE $${paramIndex} OR p.description ILIKE $${paramIndex})`;
    }
    
    if (category_id) {
      params[++paramIndex] = category_id;
      query += ` AND p.category_id = $${paramIndex}`;
    }
    
    if (shop_id) {
      params[++paramIndex] = shop_id;
      query += ` AND p.shop_id = $${paramIndex}`;
    }
    
    if (latitude && longitude) {
      params[++paramIndex] = parseFloat(latitude as string);
      params[++paramIndex] = parseFloat(longitude as string);
      
      if (radius) {
        query += ` HAVING distance_km <= $${++paramIndex}`;
        params[paramIndex] = parseFloat(radius as string);
      }
    }
    
    if (min_price) {
      params[++paramIndex] = parseFloat(min_price as string);
      query += ` AND p.price >= $${paramIndex}`;
    }
    
    if (max_price) {
      params[++paramIndex] = parseFloat(max_price as string);
      query += ` AND p.price <= $${paramIndex}`;
    }
    
    if (availability) {
      params[++paramIndex] = availability;
      query += ` AND p.availability_status = $${paramIndex}`;
    }
    
    if (delivery_available === 'true') {
      query += ` AND ds.delivery_available = true`;
    }
    
    // Sorting
    const sortOptions: { [key: string]: string } = {
      relevance: 'p.name',
      price_asc: 'p.price ASC',
      price_desc: 'p.price DESC',
      nearest: 'distance_km ASC NULLS LAST',
      recently_updated: 'p.updated_at DESC'
    };
    
    query += ` ORDER BY ${sortOptions[sort as string] || 'p.name'}`;
    
    const result = await pool.query(query, params);
    res.json({ products: result.rows });
  } catch (error) {
    console.error('Product search error:', error);
    res.status(500).json({ error: 'Failed to search products' });
  }
});

// Get product by ID
router.get('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    
    const result = await pool.query(
      `SELECT p.*, s.name as shop_name, s.address_line1, s.latitude, s.longitude, s.phone as shop_phone,
              c.name as category_name, ds.delivery_available, ds.delivery_charge, ds.estimated_delivery_time_minutes
       FROM products p
       JOIN shops s ON p.shop_id = s.id
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN delivery_settings ds ON s.id = ds.shop_id
       WHERE p.id = $1`,
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }
    
    res.json({ product: result.rows[0] });
  } catch (error) {
    console.error('Product fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

// Create product (shopkeeper only)
router.post('/', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { shop_id, category_id, name, description, image_url, price, discount_price, unit, stock_quantity, availability_status } = req.body;
    
    // Verify shop ownership
    const shopCheck = await pool.query('SELECT shopkeeper_id FROM shops WHERE id = $1', [shop_id]);
    if (shopCheck.rows.length === 0 || shopCheck.rows[0].shopkeeper_id !== req.user?.id) {
      return res.status(403).json({ error: 'Not authorized to add products to this shop' });
    }
    
    const result = await pool.query(
      `INSERT INTO products (shop_id, category_id, name, description, image_url, price, discount_price, unit, stock_quantity, availability_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [shop_id, category_id, name, description, image_url, price, discount_price, unit, stock_quantity || 0, availability_status || 'available']
    );
    
    res.status(201).json({ product: result.rows[0] });
  } catch (error) {
    console.error('Product creation error:', error);
    res.status(500).json({ error: 'Failed to create product' });
  }
});

// Update product
router.put('/:id', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    
    // Verify ownership
    const productCheck = await pool.query(
      `SELECT s.shopkeeper_id FROM products p JOIN shops s ON p.shop_id = s.id WHERE p.id = $1`,
      [id]
    );
    
    if (productCheck.rows.length === 0 || productCheck.rows[0].shopkeeper_id !== req.user?.id) {
      return res.status(403).json({ error: 'Not authorized to update this product' });
    }
    
    const fields = [];
    const values = [];
    let index = 1;
    
    const allowedFields = ['name', 'description', 'image_url', 'price', 'discount_price', 'unit', 'stock_quantity', 'availability_status', 'category_id'];
    
    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        fields.push(`${field} = $${index}`);
        values.push(updates[field]);
        index++;
      }
    }
    
    if (fields.length > 0) {
      fields.push(`updated_at = CURRENT_TIMESTAMP`);
      values.push(id);
      
      const result = await pool.query(
        `UPDATE products SET ${fields.join(', ')} WHERE id = $${index} RETURNING *`,
        values
      );
      
      res.json({ product: result.rows[0] });
    } else {
      res.json({ message: 'No updates provided' });
    }
  } catch (error) {
    console.error('Product update error:', error);
    res.status(500).json({ error: 'Failed to update product' });
  }
});

// Delete product
router.delete('/:id', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    
    // Verify ownership
    const productCheck = await pool.query(
      `SELECT s.shopkeeper_id FROM products p JOIN shops s ON p.shop_id = s.id WHERE p.id = $1`,
      [id]
    );
    
    if (productCheck.rows.length === 0 || productCheck.rows[0].shopkeeper_id !== req.user?.id) {
      return res.status(403).json({ error: 'Not authorized to delete this product' });
    }
    
    await pool.query('UPDATE products SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
    
    res.json({ message: 'Product deleted successfully' });
  } catch (error) {
    console.error('Product deletion error:', error);
    res.status(500).json({ error: 'Failed to delete product' });
  }
});

// Bulk update availability (for shopkeepers)
router.post('/bulk-availability', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { products } = req.body; // Array of { id, availability_status, stock_quantity }
    
    if (!Array.isArray(products)) {
      return res.status(400).json({ error: 'Products array required' });
    }
    
    for (const product of products) {
      // Verify ownership for each product
      const productCheck = await pool.query(
        `SELECT s.shopkeeper_id FROM products p JOIN shops s ON p.shop_id = s.id WHERE p.id = $1`,
        [product.id]
      );
      
      if (productCheck.rows.length === 0 || productCheck.rows[0].shopkeeper_id !== req.user?.id) {
        continue; // Skip unauthorized products
      }
      
      await pool.query(
        `UPDATE products SET availability_status = $1, stock_quantity = COALESCE($2, stock_quantity), updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
        [product.availability_status, product.stock_quantity, product.id]
      );
    }
    
    res.json({ message: 'Products updated successfully' });
  } catch (error) {
    console.error('Bulk update error:', error);
    res.status(500).json({ error: 'Failed to update products' });
  }
});

export default router;
