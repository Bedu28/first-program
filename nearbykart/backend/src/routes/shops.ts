import { Router, Response } from 'express';
import pool from '../config/database.js';
import { authenticate, authorize, AuthRequest } from '../middleware/auth.js';

const router = Router();

// Get all shops with filters (for customers)
router.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const { latitude, longitude, radius = 10, category, search, delivery_available, open_now } = req.query;
    
    let query = `
      SELECT s.*, u.full_name as owner_name,
             ds.delivery_available, ds.delivery_charge, ds.delivery_radius_km,
             COUNT(DISTINCT p.id) as product_count,
             CASE 
               WHEN $2 IS NOT NULL AND $3 IS NOT NULL 
               THEN ROUND((6371 * acos(cos(radians($2)) * cos(radians(s.latitude)) * cos(radians(s.longitude) - radians($3)) + sin(radians($2)) * sin(radians(s.latitude))))::numeric, 2)
               ELSE NULL
             END as distance_km
      FROM shops s
      JOIN users u ON s.shopkeeper_id = u.id
      LEFT JOIN delivery_settings ds ON s.id = ds.shop_id
      LEFT JOIN products p ON s.id = p.shop_id AND p.is_active = true AND p.availability_status != 'out_of_stock'
      WHERE s.is_active = true
    `;
    
    const params: any[] = [1];
    let paramIndex = 1;
    
    if (latitude && longitude) {
      params[++paramIndex] = parseFloat(latitude as string);
      params[++paramIndex] = parseFloat(longitude as string);
      query += ` HAVING distance_km <= $${++paramIndex}`;
      params[paramIndex] = parseFloat(radius as string);
    }
    
    if (search) {
      params[++paramIndex] = `%${search}%`;
      query += ` AND (s.name ILIKE $${paramIndex} OR s.description ILIKE $${paramIndex})`;
    }
    
    if (delivery_available === 'true') {
      query += ` AND ds.delivery_available = true`;
    }
    
    query += ` GROUP BY s.id, u.full_name, ds.delivery_available, ds.delivery_charge, ds.delivery_radius_km`;
    query += ` ORDER BY distance_km ASC NULLS LAST, s.average_rating DESC`;
    
    const result = await pool.query(query, params.slice(1));
    res.json({ shops: result.rows });
  } catch (error) {
    console.error('Shops fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch shops' });
  }
});

// Get shop by ID
router.get('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    
    const result = await pool.query(
      `SELECT s.*, u.full_name as owner_name,
              ds.delivery_available, ds.delivery_charge, ds.delivery_radius_km, ds.minimum_order_amount, ds.estimated_delivery_time_minutes
       FROM shops s
       JOIN users u ON s.shopkeeper_id = u.id
       LEFT JOIN delivery_settings ds ON s.id = ds.shop_id
       WHERE s.id = $1`,
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Shop not found' });
    }
    
    // Get products for this shop
    const productsResult = await pool.query(
      `SELECT p.*, c.name as category_name
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.shop_id = $1 AND p.is_active = true
       ORDER BY p.availability_status, p.name`,
      [id]
    );
    
    // Get reviews
    const reviewsResult = await pool.query(
      `SELECT r.*, u.full_name as customer_name
       FROM reviews r
       JOIN users u ON r.customer_id = u.id
       WHERE r.shop_id = $1 AND r.is_approved = true
       ORDER BY r.created_at DESC
       LIMIT 10`,
      [id]
    );
    
    res.json({ 
      shop: result.rows[0],
      products: productsResult.rows,
      reviews: reviewsResult.rows
    });
  } catch (error) {
    console.error('Shop details error:', error);
    res.status(500).json({ error: 'Failed to fetch shop details' });
  }
});

// Create shop (shopkeeper only)
router.post('/', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { name, description, image_url, address_line1, address_line2, city, state, postal_code, latitude, longitude, phone, email, opening_time, closing_time, opening_days } = req.body;
    
    if (!name || !latitude || !longitude) {
      return res.status(400).json({ error: 'Name, latitude, and longitude are required' });
    }
    
    const result = await pool.query(
      `INSERT INTO shops (shopkeeper_id, name, description, image_url, address_line1, address_line2, city, state, postal_code, latitude, longitude, phone, email, opening_time, closing_time, opening_days)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [req.user?.id, name, description, image_url, address_line1, address_line2, city, state, postal_code, latitude, longitude, phone, email, opening_time, closing_time, opening_days]
    );
    
    // Create default delivery settings
    await pool.query(
      `INSERT INTO delivery_settings (shop_id) VALUES ($1)`,
      [result.rows[0].id]
    );
    
    res.status(201).json({ shop: result.rows[0] });
  } catch (error) {
    console.error('Shop creation error:', error);
    res.status(500).json({ error: 'Failed to create shop' });
  }
});

// Update shop (shopkeeper only)
router.put('/:id', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    
    // Verify ownership
    const ownershipCheck = await pool.query('SELECT shopkeeper_id FROM shops WHERE id = $1', [id]);
    if (ownershipCheck.rows.length === 0 || ownershipCheck.rows[0].shopkeeper_id !== req.user?.id) {
      return res.status(403).json({ error: 'Not authorized to update this shop' });
    }
    
    const fields = [];
    const values = [];
    let index = 1;
    
    const allowedFields = ['name', 'description', 'image_url', 'address_line1', 'address_line2', 'city', 'state', 'postal_code', 'latitude', 'longitude', 'phone', 'email', 'opening_time', 'closing_time', 'opening_days'];
    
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
        `UPDATE shops SET ${fields.join(', ')} WHERE id = $${index} RETURNING *`,
        values
      );
      
      res.json({ shop: result.rows[0] });
    } else {
      res.json({ message: 'No updates provided' });
    }
  } catch (error) {
    console.error('Shop update error:', error);
    res.status(500).json({ error: 'Failed to update shop' });
  }
});

// Update delivery settings
router.put('/:id/delivery', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { delivery_available, delivery_radius_km, delivery_charge, minimum_order_amount, estimated_delivery_time_minutes } = req.body;
    
    const result = await pool.query(
      `UPDATE delivery_settings 
       SET delivery_available = COALESCE($1, delivery_available),
           delivery_radius_km = COALESCE($2, delivery_radius_km),
           delivery_charge = COALESCE($3, delivery_charge),
           minimum_order_amount = COALESCE($4, minimum_order_amount),
           estimated_delivery_time_minutes = COALESCE($5, estimated_delivery_time_minutes),
           updated_at = CURRENT_TIMESTAMP
       WHERE shop_id = $6
       RETURNING *`,
      [delivery_available, delivery_radius_km, delivery_charge, minimum_order_amount, estimated_delivery_time_minutes, id]
    );
    
    res.json({ delivery_settings: result.rows[0] });
  } catch (error) {
    console.error('Delivery settings update error:', error);
    res.status(500).json({ error: 'Failed to update delivery settings' });
  }
});

// Get shopkeeper's own shops
router.get('/my-shops', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT s.*, ds.delivery_available
       FROM shops s
       LEFT JOIN delivery_settings ds ON s.id = ds.shop_id
       WHERE s.shopkeeper_id = $1
       ORDER BY s.created_at DESC`,
      [req.user?.id]
    );
    
    res.json({ shops: result.rows });
  } catch (error) {
    console.error('My shops fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch shops' });
  }
});

export default router;
