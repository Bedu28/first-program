import { Outlet, Link, useLocation } from 'react-router-dom';
import { Home, Search, ShoppingCart, MessageSquare, User, Menu, X } from 'lucide-react';
import { useState } from 'react';
import { useCart } from '../context/CartContext';

export default function Layout() {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const { totalItems } = useCart();

  const navItems = [
    { path: '/', icon: Home, label: 'Home' },
    { path: '/search', icon: Search, label: 'Search' },
    { path: '/orders', icon: ShoppingCart, label: 'Orders' },
    { path: '/messages', icon: MessageSquare, label: 'Messages' },
    { path: '/profile', icon: User, label: 'Profile' },
  ];

  return (
    <div className="app-layout">
      <header className="header">
        <div className="container header-content">
          <Link to="/" className="logo">
            <span className="logo-icon">🛒</span>
            <span className="logo-text">NearbyKart</span>
          </Link>
          
          <button 
            className="mobile-menu-btn"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </header>

      <main className="main-content">
        <Outlet />
      </main>

      <nav className={`bottom-nav ${menuOpen ? 'open' : ''}`}>
        {navItems.map(({ path, icon: Icon, label }) => {
          const isActive = location.pathname === path;
          return (
            <Link
              key={path}
              to={path}
              className={`nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              <div className="nav-icon-wrapper">
                <Icon size={20} />
                {path === '/cart' && totalItems > 0 && (
                  <span className="badge-count">{totalItems}</span>
                )}
              </div>
              <span className="nav-label">{label}</span>
            </Link>
          );
        })}
      </nav>

      <style>{`
        .app-layout {
          min-height: 100vh;
          display: flex;
          flex-direction: column;
        }
        
        .header {
          background: white;
          border-bottom: 1px solid #e5e7eb;
          position: sticky;
          top: 0;
          z-index: 100;
        }
        
        .header-content {
          display: flex;
          align-items: center;
          justify-content: space-between;
          height: 60px;
        }
        
        .logo {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          font-size: 1.25rem;
          font-weight: 700;
          color: #2563eb;
        }
        
        .logo-icon {
          font-size: 1.5rem;
        }
        
        .mobile-menu-btn {
          display: none;
          background: none;
          border: none;
          color: #374151;
        }
        
        .main-content {
          flex: 1;
          padding-bottom: 80px;
        }
        
        .bottom-nav {
          position: fixed;
          bottom: 0;
          left: 0;
          right: 0;
          background: white;
          border-top: 1px solid #e5e7eb;
          display: flex;
          justify-content: space-around;
          padding: 0.5rem 0;
          z-index: 100;
        }
        
        .nav-item {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 0.25rem;
          padding: 0.5rem 1rem;
          color: #6b7280;
          text-decoration: none;
          transition: color 0.2s;
        }
        
        .nav-item.active {
          color: #2563eb;
        }
        
        .nav-icon-wrapper {
          position: relative;
        }
        
        .badge-count {
          position: absolute;
          top: -4px;
          right: -8px;
          background: #ef4444;
          color: white;
          font-size: 0.625rem;
          font-weight: 600;
          padding: 0.125rem 0.375rem;
          border-radius: 9999px;
          min-width: 16px;
          text-align: center;
        }
        
        .nav-label {
          font-size: 0.75rem;
        }
        
        @media (max-width: 640px) {
          .mobile-menu-btn {
            display: block;
          }
          
          .bottom-nav {
            transform: translateY(100%);
            transition: transform 0.3s;
          }
          
          .bottom-nav.open {
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  );
}
