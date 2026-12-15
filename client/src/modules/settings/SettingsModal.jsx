import { useState, useEffect, lazy, Suspense } from 'react';
import { X, Key, Lock, Shield, User, Users, Music, Smartphone, ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';

const AccessCodeManager = lazy(() => import('../access-codes/AccessCodeManager'));
const UserManager = lazy(() => import('../users/UserManager'));
const PreferencesPanel = lazy(() => import('./PreferencesPanel'));
const LibraryPanel = lazy(() => import('./LibraryPanel'));
const ChangePasswordForm = lazy(() => import('../auth/ChangePasswordForm'));
const MobileAppDownload = lazy(() => import('./MobileAppDownload'));
const SecurityPanel = lazy(() => import('./SecurityPanel'));

export default function SettingsModal({ user, onClose }) {
  const [activeSection, setActiveSection] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);

  const getNavItems = () => {
    const items = [
      { id: 'preferences', label: 'Preferences', icon: Music },
      { id: 'change-password', label: 'Change Password', icon: Lock },
      { id: 'mobile-app', label: 'Mobile App', icon: Smartphone },
    ];
    if (user?.role === 'admin') {
      items.push({ id: 'library', label: 'Library *', icon: Music });
      items.push({ id: 'security', label: 'Security *', icon: ShieldCheck });
      items.push({ id: 'user-management', label: 'User Management *', icon: Users });
      items.push({ id: 'access-codes', label: 'Access Codes *', icon: Key });
    }
    return items;
  };

  const navItems = getNavItems();

  useEffect(() => {
    if (!activeSection && navItems.length > 0) {
      setActiveSection(navItems[0].id);
    }
  }, []);

  const handleSelect = (id) => {
    setActiveSection(id);
    setMobileOpen(true);
  };

  return (
    <div className="sm-modal-overlay" onClick={onClose}>
      <div
        className="w-full h-full md:w-[90vw] md:h-[85vh] md:max-w-5xl bg-light shadow-2xl flex flex-col overflow-hidden border-2 border-accent2 md:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar with title and close */}
        <div className="flex items-center justify-between px-4 md:px-6 py-3 border-b border-accent2/30 shrink-0">
          <h2 className="text-dark font-bold text-lg flex items-center gap-2">
            <Shield size={20} />
            Settings
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-accent1 hover:text-dark hover:bg-accent2/20 transition-colors"
            title="Close settings"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex flex-1 overflow-hidden">
          {/* Desktop sidebar navigation */}
          <nav className="hidden md:flex flex-col w-60 shrink-0 border-r border-accent2/30 p-2 gap-1 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleSelect(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold text-left transition-colors ${
                    isActive
                      ? 'bg-accent1 text-light shadow-md'
                      : 'text-accent1 hover:bg-accent1/10'
                  }`}
                >
                  <Icon size={16} />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Mobile settings links — full page */}
            <div className={`md:hidden flex-1 overflow-y-auto p-3 ${mobileOpen ? 'hidden' : ''}`}>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => handleSelect(item.id)}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-dark font-semibold hover:bg-accent1/10 transition-colors"
                  >
                    <Icon size={18} className="text-accent1 shrink-0" />
                    <span className="flex-1 text-left">{item.label}</span>
                    <ChevronRight size={18} className="text-accent1/50 shrink-0" />
                  </button>
                );
              })}
            </div>

            {/* Panel area — mobile: shown after drilling in; desktop: always */}
            <div className={`flex-1 flex flex-col overflow-hidden ${mobileOpen ? '' : 'hidden md:flex'}`}>
              {/* Mobile back arrow */}
              <div className="md:hidden flex items-center px-2 pt-2 shrink-0">
                <button
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-accent1 hover:bg-accent1/10 font-semibold text-sm"
                >
                  <ChevronLeft size={18} />
                  Settings
                </button>
              </div>
              {/* Scrollable content */}
              <div className="flex-1 overflow-y-auto p-4 md:p-6">
                <Suspense fallback={<div className="p-6 text-accent1 text-sm">Loading...</div>}>
                  {activeSection === 'change-password' && <ChangePasswordForm />}
                  {activeSection === 'preferences' && <PreferencesPanel />}
                  {activeSection === 'library' && <LibraryPanel />}
                  {activeSection === 'security' && <SecurityPanel />}
                  {activeSection === 'user-management' && <UserManager />}
                  {activeSection === 'access-codes' && <AccessCodeManager />}
                  {activeSection === 'mobile-app' && <MobileAppDownload />}
                </Suspense>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
