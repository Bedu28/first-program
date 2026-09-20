import { Router, Response } from 'express';
import pool from '../config/database.js';
import { authenticate, AuthRequest } from '../middleware/auth.js';

const router = Router();

// Get or create conversation
router.get('/conversation/:shopId', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const { shopId } = req.params;
    
    // Get shop to find shopkeeper
    const shopResult = await pool.query('SELECT shopkeeper_id FROM shops WHERE id = $1', [shopId]);
    if (shopResult.rows.length === 0) {
      return res.status(404).json({ error: 'Shop not found' });
    }
    
    const shopkeeperId = shopResult.rows[0].shopkeeper_id;
    const customerId = req.user?.id;
    
    // Check if conversation exists
    let result = await pool.query(
      `SELECT c.*, u.full_name as other_user_name
       FROM conversations c
       JOIN users u ON (c.customer_id = u.id OR c.shopkeeper_id = u.id)
       WHERE c.customer_id = $1 AND c.shop_id = $2`,
      [customerId, shopId]
    );
    
    if (result.rows.length === 0) {
      // Create new conversation
      result = await pool.query(
        `INSERT INTO conversations (customer_id, shopkeeper_id, shop_id)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [customerId, shopkeeperId, shopId]
      );
    }
    
    res.json({ conversation: result.rows[0] });
  } catch (error) {
    console.error('Conversation fetch error:', error);
    res.status(500).json({ error: 'Failed to get conversation' });
  }
});

// Get user's conversations
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const { role } = req.user || {};
    const userId = req.user?.id;
    
    let query;
    if (role === 'customer') {
      query = `
        SELECT c.*, s.name as shop_name, u.full_name as shopkeeper_name
        FROM conversations c
        JOIN shops s ON c.shop_id = s.id
        JOIN users u ON c.shopkeeper_id = u.id
        WHERE c.customer_id = $1
        ORDER BY c.last_message_at DESC NULLS LAST`;
    } else {
      query = `
        SELECT c.*, s.name as shop_name, u.full_name as customer_name
        FROM conversations c
        JOIN shops s ON c.shop_id = s.id
        JOIN users u ON c.customer_id = u.id
        WHERE c.shopkeeper_id = $1
        ORDER BY c.last_message_at DESC NULLS LAST`;
    }
    
    const result = await pool.query(query, [userId]);
    res.json({ conversations: result.rows });
  } catch (error) {
    console.error('Conversations fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch conversations' });
  }
});

// Send message
router.post('/send', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const { conversation_id, message_text, message_type = 'text', related_product_id, related_order_id } = req.body;
    
    if (!conversation_id || !message_text) {
      return res.status(400).json({ error: 'Conversation ID and message text required' });
    }
    
    // Verify user is part of conversation
    const convCheck = await pool.query(
      'SELECT customer_id, shopkeeper_id FROM conversations WHERE id = $1',
      [conversation_id]
    );
    
    if (convCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    
    const conv = convCheck.rows[0];
    if (req.user?.id !== conv.customer_id && req.user?.id !== conv.shopkeeper_id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    
    // Insert message
    const messageResult = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, message_text, message_type, related_product_id, related_order_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [conversation_id, req.user?.id, message_text, message_type, related_product_id, related_order_id]
    );
    
    // Update conversation last message
    const isCustomer = req.user?.id === conv.customer_id;
    await pool.query(
      `UPDATE conversations 
       SET last_message = $1, last_message_at = CURRENT_TIMESTAMP, ${isCustomer ? 'shopkeeper_unread_count = shopkeeper_unread_count + 1' : 'customer_unread_count = customer_unread_count + 1'}
       WHERE id = $2`,
      [message_text, conversation_id]
    );
    
    res.json({ message: messageResult.rows[0] });
  } catch (error) {
    console.error('Message send error:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// Get messages for conversation
router.get('/:conversationId/messages', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const { conversationId } = req.params;
    const { limit = 50, before } = req.query;
    
    // Verify access
    const convCheck = await pool.query(
      'SELECT customer_id, shopkeeper_id FROM conversations WHERE id = $1',
      [conversationId]
    );
    
    if (convCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    
    const conv = convCheck.rows[0];
    if (req.user?.id !== conv.customer_id && req.user?.id !== conv.shopkeeper_id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    
    let query = `
      SELECT m.*, u.full_name as sender_name
      FROM messages m
      JOIN users u ON m.sender_id = u.id
      WHERE m.conversation_id = $1
    `;
    
    const params: any[] = [conversationId];
    
    if (before) {
      params.push(before);
      query += ` AND m.created_at < $${params.length}`;
    }
    
    query += ` ORDER BY m.created_at DESC LIMIT $${params.length + 1}`;
    params.push(parseInt(limit as string));
    
    const result = await pool.query(query, params);
    
    // Mark messages as read
    await pool.query(
      `UPDATE messages SET is_read = true, read_at = CURRENT_TIMESTAMP 
       WHERE conversation_id = $1 AND sender_id != $2 AND is_read = false`,
      [conversationId, req.user?.id]
    );
    
    // Clear unread count
    const isCustomer = req.user?.id === conv.customer_id;
    await pool.query(
      `UPDATE conversations SET ${isCustomer ? 'customer_unread_count = 0' : 'shopkeeper_unread_count = 0'}
       WHERE id = $1`,
      [conversationId]
    );
    
    res.json({ messages: result.rows.reverse() });
  } catch (error) {
    console.error('Messages fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
});

export default router;
