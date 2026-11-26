import { NavLink, Outlet } from 'react-router-dom';

const links = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/sites', label: 'Sites' },
  { to: '/monitoring', label: 'Image Monitoring' },
  { to: '/hazards', label: 'Hazards' },
  { to: '/safety', label: 'Safety Intelligence' },
];

export default function Layout() {
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true">
            CRP
          </div>
          <h1 className="brand-title">Construction Risk Intelligence</h1>
          <span className="milestone-chip">M2 · SAFETY INTELLIGENCE</span>
        </div>
        <nav className="main-nav" aria-label="Primary">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
      <footer className="app-footer">
        Milestone 2 · YOLOv8 perception → Safety + Site Risk Agents → MongoDB → React
      </footer>
    </div>
  );
}
