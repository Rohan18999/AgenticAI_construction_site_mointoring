import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import Icon from './Icon.jsx';

const GROUPS = [
  {
    label: 'Overview',
    links: [{ to: '/', label: 'Dashboard', icon: 'dashboard', end: true }],
  },
  {
    label: 'Field operations',
    links: [
      { to: '/sites', label: 'Sites', icon: 'building' },
      { to: '/monitoring', label: 'Media monitoring', icon: 'camera' },
      { to: '/hazards', label: 'Hazards', icon: 'alert' },
    ],
  },
  {
    label: 'Intelligence',
    links: [
      { to: '/safety', label: 'Safety intelligence', icon: 'shield' },
      { to: '/compliance', label: 'Compliance & insurance', icon: 'clipboard' },
      { to: '/insurance', label: 'Insurance analytics', icon: 'layers' },
    ],
  },
  {
    label: 'Actions & alerts',
    links: [
      { to: '/workflows', label: 'Mitigation register', icon: 'check' },
      { to: '/notifications', label: 'Notifications', icon: 'bolt' },
    ],
  },
  {
    label: 'Command',
    links: [
      { to: '/executive', label: 'Executive command', icon: 'activity' },
      { to: '/reports', label: 'Reports', icon: 'fileText' },
    ],
  },
];

const TITLES = {
  '/': 'Risk overview',
  '/sites': 'Construction sites',
  '/monitoring': 'Media monitoring',
  '/hazards': 'Hazard register',
  '/safety': 'Safety intelligence',
  '/compliance': 'Compliance & insurance',
  '/insurance': 'Insurance analytics',
  '/workflows': 'Mitigation register',
  '/notifications': 'Notifications',
  '/executive': 'Executive command center',
  '/reports': 'Report center',
};

function pageTitle(pathname) {
  if (pathname.startsWith('/hazards/')) return 'Hazard detail';
  return TITLES[pathname] || 'Risk overview';
}

export default function Layout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();

  return (
    <div className="app-shell">
      <aside className={`sidebar${open ? ' is-open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            <Icon name="shield" size={20} />
          </div>
          <div className="brand-copy">
            <strong>Sentinel</strong>
            <span>Construction risk intelligence</span>
          </div>
          <button
            type="button"
            className="icon-button sidebar-close"
            onClick={() => setOpen(false)}
            aria-label="Close navigation"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Primary">
          {GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <span className="nav-group-label">{group.label}</span>
              {group.links.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.end}
                  className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                  onClick={() => setOpen(false)}
                >
                  <Icon name={link.icon} size={18} />
                  <span>{link.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="system-status">
            <span className="status-dot" aria-hidden="true" />
            <div>
              <strong>Perception service</strong>
              <span>YOLOv8 · image &amp; video</span>
            </div>
          </div>
          <div className="sidebar-meta">
            <span>Milestone 4</span>
            <span>v1.3</span>
          </div>
        </div>
      </aside>

      {open ? (
        <button
          type="button"
          className="sidebar-scrim"
          onClick={() => setOpen(false)}
          aria-label="Close navigation"
        />
      ) : null}

      <div className="app-frame">
        <header className="topbar">
          <button
            type="button"
            className="icon-button mobile-menu"
            onClick={() => setOpen(true)}
            aria-label="Open navigation"
          >
            <Icon name="menu" size={20} />
          </button>
          <div className="topbar-crumb">
            <span>Platform</span>
            <Icon name="chevronRight" size={14} />
            <strong>{pageTitle(location.pathname)}</strong>
          </div>
          <div className="topbar-actions">
            <span className="env-pill">
              <span className="status-dot" aria-hidden="true" />
              Live monitoring
            </span>
            <span className="milestone-chip">M4 · Intelligence</span>
          </div>
        </header>

        <main className="app-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
