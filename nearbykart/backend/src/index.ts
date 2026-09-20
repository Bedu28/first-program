import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { Server } from 'socket.io';
import authRoutes from './routes/auth.js';
import shopRoutes from './routes/shops.js';
import productRoutes from './routes/products.js';
import orderRoutes from './routes/orders.js';
import messageRoutes from './routes/messages.js';

dotenv.config();

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    methods: ['GET', 'POST']
  }
});

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/shops', shopRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/messages', messageRoutes);

// Categories route (simple)
app.get('/api/categories', async (req, res) => {
  const categories = [
    { id: '1', name: 'Grocery', icon: '🛒' },
    { id: '2', name: 'Medicines', icon: '💊' },
    { id: '3', name: 'Electronics', icon: '📱' },
    { id: '4', name: 'Stationery', icon: '✏️' },
    { id: '5', name: 'Clothing', icon: '👕' },
    { id: '6', name: 'Hardware', icon: '🔧' },
    { id: '7', name: 'Cosmetics', icon: '💄' },
    { id: '8', name: 'Bakery', icon: '🥖' },
    { id: '9', name: 'Fruits & Vegetables', icon: '🥬' },
    { id: '10', name: 'Household Items', icon: '🧹' },
    { id: '11', name: 'Other', icon: '📦' }
  ];
  res.json({ categories });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'NearbyKart API is running' });
});

// Error handling middleware
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error'
  });
});

// Socket.IO for real-time chat and notifications
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('join_conversation', (conversationId: string) => {
    socket.join(`conversation:${conversationId}`);
    console.log(`User joined conversation: ${conversationId}`);
  });

  socket.on('send_message', async (data: { conversation_id: string; message_text: string; sender_id: string }) => {
    // Broadcast to all in conversation room
    io.to(`conversation:${data.conversation_id}`).emit('new_message', data);
  });

  socket.on('order_update', (data: { order_id: string; status: string; customer_id: string }) => {
    io.to(`user:${data.customer_id}`).emit('order_status_changed', data);
  });

  socket.on('join_user', (userId: string) => {
    socket.join(`user:${userId}`);
    console.log(`User ${userId} connected for notifications`);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

const PORT = process.env.PORT || 5000;

httpServer.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════╗
║   NearbyKart API Server                    ║
║   Tagline: "Find It Nearby."               ║
╠════════════════════════════════════════════╣
║   Server running on port ${PORT}              ║
║   Environment: ${process.env.NODE_ENV || 'development'}                     ║
║   API: http://localhost:${PORT}/api          ║
╚════════════════════════════════════════════╝
  `);
});

export { io };
