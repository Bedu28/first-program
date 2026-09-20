import { Routes, Route } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import ShopkeeperLayout from './components/ShopkeeperLayout';
import Home from './pages/Home';
import Search from './pages/Search';
import ShopDetail from './pages/ShopDetail';
import ProductDetail from './pages/ProductDetail';
import Cart from './pages/Cart';
import Checkout from './pages/Checkout';
import Orders from './pages/Orders';
import Messages from './pages/Messages';
import Profile from './pages/Profile';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/shopkeeper/Dashboard';
import Products from './pages/shopkeeper/Products';
import ShopOrders from './pages/shopkeeper/Orders';
import ShopMessages from './pages/shopkeeper/Messages';
import ShopSettings from './pages/shopkeeper/Settings';
import CreateShop from './pages/shopkeeper/CreateShop';

function App() {
  const { loading, isCustomer, isShopkeeper } = useAuth();

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <div>Loading...</div>
      </div>
    );
  }

  return (
    <Routes>
      {/* Public routes */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      
      {/* Customer routes */}
      <Route path="/" element={isCustomer ? <Layout /> : <Home />} />
      {isCustomer && (
        <>
          <Route path="/" element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="search" element={<Search />} />
            <Route path="shop/:id" element={<ShopDetail />} />
            <Route path="product/:id" element={<ProductDetail />} />
            <Route path="cart" element={<Cart />} />
            <Route path="checkout" element={<Checkout />} />
            <Route path="orders" element={<Orders />} />
            <Route path="messages" element={<Messages />} />
            <Route path="profile" element={<Profile />} />
          </Route>
        </>
      )}
      
      {/* Shopkeeper routes */}
      {isShopkeeper && (
        <Route path="/shopkeeper" element={<ShopkeeperLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="products" element={<Products />} />
          <Route path="orders" element={<ShopOrders />} />
          <Route path="messages" element={<ShopMessages />} />
          <Route path="settings" element={<ShopSettings />} />
          <Route path="create-shop" element={<CreateShop />} />
        </Route>
      )}
    </Routes>
  );
}

export default App;
