import { Router, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import pool from '../config/database.js';
import { authenticate, authorize, AuthRequest } from '../middleware/auth.js';

const router = Router();

// Place an order (customer)
router.post('/', authenticate, authorize('customer'), async (req: AuthRequest, res: Response) => {
  const client = await pool.connect();
  
  try {
    const { shop_id, items, delivery_address, customer_name, customer_phone, notes, payment_method = 'cod' } = req.body;
    
    if (!shop_id || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Shop ID and items are required' });
    }
    
    // Get shop details and delivery settings
    const shopResult = await client.query(
      `SELECT s.*, ds.delivery_available, ds.delivery_charge, ds.minimum_order_amount, ds.estimated_delivery_time_minutes
       FROM shops s
       LEFT JOIN delivery_settings ds ON s.id = ds.shop_id
       WHERE s.id = $1 AND s.is_active = true`,
      [shop_id]
    );
    
    if (shopResult.rows.length === 0) {
      return res.status(404).json({ error: 'Shop not found' });
    }
    
    const shop = shopResult.rows[0];
    
    // Validate items and calculate total
    let subtotal = 0;
    const validatedItems = [];
    
    for (const item of items) {
      const productResult = await client.query(
        'SELECT * FROM products WHERE id = $1 AND shop_id = $2 AND is_active = true',
        [item.product_id, shop_id]
      );
      
      if (productResult.rows.length === 0) {
        return res.status(400).json({ error: `Product ${item.product_id} not available` });
      }
      
      const product = productResult.rows[0];
      
      if (product.availability_status === 'out_of_stock') {
        return res.status(400).json({ error: `${product.name} is out of stock` });
      }
      
      const quantity = item.quantity || 1;
      const totalPrice = product.price * quantity;
      subtotal += totalPrice;
      
      validatedItems.push({
        product_id: product.id,
        product_name: product.name,
        quantity,
        unit_price: product.price,
        total_price: totalPrice
      });
    }
    
    // Check minimum order amount
    if (shop.minimum_order_amount && subtotal < shop.minimum_order_amount) {
      return res.status(400).json({ 
        error: `Minimum order amount is ₹${shop.minimum_order_amount}` 
      });
    }
    
    const deliveryCharge = shop.delivery_available ? (shop.delivery_charge || 0) : 0;
    const totalAmount = subtotal + deliveryCharge;
    
    // Generate order number
    const orderNumber = 'NK' + Date.now() + Math.random().toString(36).substr(2, 5).toUpperCase();
    
    // Create order
    const orderResult = await client.query(
      `INSERT INTO orders (id, order_number, customer_id, shop_id, status, payment_method, subtotal, delivery_charge, total_amount, delivery_address, customer_name, customer_phone, notes, estimated_delivery_time)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW() + ($14 || ' minutes')::interval)
       RETURNING *`,
      [uuidv4(), orderNumber, req.user?.id, shop_id, 'pending', payment_method, subtotal, deliveryCharge, totalAmount, JSON.stringify(delivery_address), customer_name, customer_phone, notes, shop.estimated_delivery_time_minutes || 30]
    );
    
    const order = orderResult.rows[0];
    
    // Create order items
    for (const item of validatedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, total_price)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [order.id, item.product_id, item.product_name, item.quantity, item.unit_price, item.total_price]
      );
    }
    
    // Clear cart items for this shop
    await client.query(
      'DELETE FROM cart_items WHERE customer_id = $1 AND shop_id = $2',
      [req.user?.id, shop_id]
    );
    
    // Create notification for shopkeeper
    await client.query(
      `INSERT INTO notifications (user_id, title, message, type, related_entity_id)
       SELECT shopkeeper_id, $1, $2, 'new_order', $3
       FROM shops WHERE id = $4`,
      ['New Order Received', `Order #${orderNumber} - ₹${totalAmount}`, order.id, shop_id]
    );
    
    await client.commit();
    
    res.status(201).json({ order });
  } catch (error) {
    await client.rollback();
    console.error('Order creation error:', error);
    res.status(500).json({ error: 'Failed to place order' });
  } finally {
    client.release();
  }
});

// Get customer orders
router.get('/my-orders', authenticate, authorize('customer'), async (req: AuthRequest, res: Response) => {
  try {
    const { status } = req.query;
    
    let query = `
      SELECT o.*, s.name as shop_name
      FROM orders o
      JOIN shops s ON o.shop_id = s.id
      WHERE o.customer_id = $1
    `;
    
    const params: any[] = [req.user?.id];
    
    if (status) {
      params.push(status);
      query += ` AND o.status = $${params.length}`;
    }
    
    query += ` ORDER BY o.created_at DESC`;
    
    const result = await pool.query(query, params);
    
    // Get order items for each order
    const ordersWithItems = await Promise.all(
      result.rows.map(async (order) => {
        const itemsResult = await pool.query(
          'SELECT * FROM order_items WHERE order_id = $1',
          [order.id]
        );
        return { ...order, items: itemsResult.rows };
      })
    );
    
    res.json({ orders: ordersWithItems });
  } catch (error) {
    console.error('Orders fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Get shopkeeper orders
router.get('/shop-orders', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { status, shop_id } = req.query;
    
    let query = `
      SELECT o.*, u.full_name as customer_name, u.phone as customer_phone, s.name as shop_name
      FROM orders o
      JOIN users u ON o.customer_id = u.id
      JOIN shops s ON o.shop_id = s.id
      WHERE s.shopkeeper_id = $1
    `;
    
    const params: any[] = [req.user?.id];
    
    if (shop_id) {
      params.push(shop_id);
      query += ` AND o.shop_id = $${params.length}`;
    }
    
    if (status) {
      params.push(status);
      query += ` AND o.status = $${params.length}`;
    }
    
    query += ` ORDER BY o.created_at DESC`;
    
    const result = await pool.query(query, params);
    
    // Get order items for each order
    const ordersWithItems = await Promise.all(
      result.rows.map(async (order) => {
        const itemsResult = await pool.query(
          'SELECT * FROM order_items WHERE order_id = $1',
          [order.id]
        );
        return { ...order, items: itemsResult.rows };
      })
    );
    
    res.json({ orders: ordersWithItems });
  } catch (error) {
    console.error('Shop orders fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Update order status (shopkeeper)
router.put('/:id/status', authenticate, authorize('shopkeeper'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { status, cancellation_reason } = req.body;
    
    // Verify shopkeeper owns this order's shop
    const orderCheck = await pool.query(
      `SELECT o.*, s.shopkeeper_id FROM orders o JOIN shops s ON o.shop_id = s.id WHERE o.id = $1`,
      [id]
    );
    
    if (orderCheck.rows.length === 0 || orderCheck.rows[0].shopkeeper_id !== req.user?.id) {
      return res.status(403).json({ error: 'Not authorized to update this order' });
    }
    
    const validStatuses = ['pending', 'accepted', 'rejected', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    
    const updates: string[] = [`status = $1`];
    const values: any[] = [status];
    let paramIndex = 1;
    
    // Set timestamp based on status
    const statusTimestamps: { [key: string]: string } = {
      accepted: 'accepted_at',
      preparing: 'preparing_at',
      out_for_delivery: 'out_for_delivery_at',
      delivered: 'delivered_at',
      cancelled: 'cancelled_at'
    };
    
    if (statusTimestamps[status]) {
      paramIndex++;
      updates.push(`${statusTimestamps[status]} = CURRENT_TIMESTAMP`);
    }
    
    if (cancellation_reason) {
      paramIndex++;
      updates.push(`cancellation_reason = $${paramIndex}`);
      values.push(cancellation_reason);
    }
    
    paramIndex++;
    updates.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);
    
    const result = await pool.query(
      `UPDATE orders SET ${updates.join(', ')} WHERE id = $${paramIndex} RETURNING *`,
      values
    );
    
    // Create notification for customer
    const order = result.rows[0];
    const statusMessages: { [key: string]: string } = {
      accepted: 'Your order has been accepted',
      rejected: 'Your order has been rejected',
      preparing: 'Your order is being prepared',
      out_for_delivery: 'Your order is out for delivery',
      delivered: 'Your order has been delivered',
      cancelled: 'Your order has been cancelled'
    };
    
    await pool.query(
      `INSERT INTO notifications (user_id, title, message, type, related_entity_id)
       VALUES ($1, $2, $3, 'order_status', $4)`,
      [order.customer_id, 'Order Update', statusMessages[status] || 'Order status updated', order.id]
    );
    
    res.json({ order });
  } catch (error) {
    console.error('Order status update error:', error);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

// Get order details
router.get('/:id', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    
    const result = await pool.query(
      `SELECT o.*, s.name as shop_name, s.address_line1, s.phone as shop_phone,
              u.full_name as customer_name, u.phone as customer_phone
       FROM orders o
       JOIN shops s ON o.shop_id = s.id
       JOIN users u ON o.customer_id = u.id
       WHERE o.id = $1`,
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    const order = result.rows[0];
    
    // Check authorization
    if (req.user?.role === 'customer' && order.customer_id !== req.user?.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    
    if (req.user?.role === 'shopkeeper') {
      const shopCheck = await pool.query('SELECT shopkeeper_id FROM shops WHERE id = $1', [order.shop_id]);
      if (shopCheck.rows.length === 0 || shopCheck.rows[0].shopkeeper_id !== req.user?.id) {
        return res.status(403).json({ error: 'Not authorized' });
      }
    }
    
    // Get order items
    const itemsResult = await pool.query(
      'SELECT * FROM order_items WHERE order_id = $1',
      [id]
    );
    
    res.json({ order: { ...order, items: itemsResult.rows } });
  } catch (error) {
    console.error('Order details error:', error);
    res.status(500).json({ error: 'Failed to fetch order details' });
  }
});

export default router;
