import { NavLink } from 'react-router-dom';
import {
  BrandLogoIcon,
  DashboardIcon,
  ApiLayersIcon,
  SparklesIcon,
  RulesShieldIcon,
  FlaskIcon,
} from '../common/Icons.jsx';

const NAV = [
  { to: '/',         Icon: DashboardIcon,   label: 'Dashboard'      },
  { to: '/apis',     Icon: ApiLayersIcon,   label: 'API Management' },
  { to: '/analysis', Icon: SparklesIcon,    label: 'Analysis'       },
  { to: '/rules',    Icon: RulesShieldIcon, label: 'Rules'          },
  { to: '/tester',   Icon: FlaskIcon,       label: 'Tester'         },
];

/**
 * Sidebar navigation.
 * Uses React Router NavLink for active-link highlighting.
 */
export default function Sidebar() {
  return (
    <nav className="sidebar" aria-label="Main navigation">
      <div className="sidebar-brand">
        <span className="sidebar-brand-icon">
          <BrandLogoIcon size={18} />
        </span>
        <div>
          <div className="sidebar-brand-text">Semantic API</div>
          <div className="sidebar-brand-sub">Transform Framework</div>
        </div>
      </div>
      <ul className="sidebar-nav" role="list">
        {NAV.map(({ to, Icon, label }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `sidebar-link${isActive ? ' sidebar-link--active' : ''}`
              }
            >
              <span className="sidebar-link-icon"><Icon size={16} /></span>
              <span className="sidebar-link-label">{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="sidebar-footer">
        <div className="sidebar-footer-pill">
          <span className="sidebar-dot" /> Gateway :3001
        </div>
        <span className="sidebar-footer-text">Ollama + Deterministic Rules</span>
      </div>
    </nav>
  );
}
