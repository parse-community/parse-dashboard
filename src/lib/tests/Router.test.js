/**
 * @jest-environment jsdom
 */
/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import './polyfillTextEncoder';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Link,
  Navigate,
  NavigationType,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigationType,
} from 'react-router';
import { withRouter } from '../withRouter';
import generatePath from '../generatePath';
import SidebarSubItem from '../../components/Sidebar/SidebarSubItem.react';

// The dashboard uses react-router in declarative mode: a BrowserRouter whose
// basename is the mount path (window.PARSE_DASHBOARD_PATH, which the server
// always ends with a slash), index routes that redirect with <Navigate>, Link
// and NavLink, and navigate() passed to class components by withRouter. These
// tests pin the navigation targets that the dashboard passes to the router.
global.IS_REACT_ACT_ENVIRONMENT = true;

const MOUNT_PATH = '/dashboard/';
const currentApp = { slug: 'my-app' };
const filters = JSON.stringify([{ field: 'name', constraint: 'eq', compareTo: 'Alice' }]);

let container;
let root;
let router;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  router = {};
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  window.history.replaceState(null, '', '/');
});

// Render at a URL of the jsdom window, which BrowserRouter reads on creation
function render(element, url = '/') {
  window.history.replaceState(null, '', url);
  act(() => {
    root.render(element);
  });
}

// Click with the primary button; returns the event to inspect defaultPrevented
function click(element) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  act(() => {
    element.dispatchEvent(event);
  });
  return event;
}

// Records the router location and the type of the last navigation
function LocationProbe() {
  router.location = useLocation();
  router.navigationType = useNavigationType();
  return null;
}

// A class component that navigates like the data browser, with the props that
// withRouter adds
class Page extends React.Component {
  render() {
    router.props = this.props;
    return <div>{this.props.name}</div>;
  }
}
const RoutedPage = withRouter(Page);

// The route tree of Dashboard.js, reduced to the routes that these tests visit
function DashboardRouter() {
  return (
    <BrowserRouter basename={MOUNT_PATH}>
      <LocationProbe />
      <Routes>
        <Route path="/apps">
          <Route index element={<RoutedPage name="apps" />} />
          <Route path=":appId">
            <Route element={<Outlet />}>
              <Route index element={<Navigate replace to="browser" />} />
              <Route path="browser/:className" element={<RoutedPage name="browser" />} />
              <Route path="browser" element={<RoutedPage name="browser" />} />
            </Route>
          </Route>
        </Route>
        <Route index element={<Navigate replace to="/apps" />} />
        <Route path="*" element={<RoutedPage name="404" />} />
      </Routes>
    </BrowserRouter>
  );
}

describe('Router', () => {
  describe('index routes', () => {
    it('redirects the dashboard root to /apps under the mount path', () => {
      render(<DashboardRouter />, '/dashboard/');
      expect(window.location.pathname).toBe('/dashboard/apps');
      expect(router.location.pathname).toBe('/apps');
      expect(router.navigationType).toBe(NavigationType.Replace);
      expect(container.textContent).toBe('apps');
    });

    it('redirects an app to its data browser', () => {
      render(<DashboardRouter />, '/dashboard/apps/my-app');
      expect(window.location.pathname).toBe('/dashboard/apps/my-app/browser');
      expect(router.navigationType).toBe(NavigationType.Replace);
      expect(router.props.params).toEqual({ appId: 'my-app' });
      expect(container.textContent).toBe('browser');
    });
  });

  describe('navigate() through withRouter', () => {
    it('navigates to an app page built by generatePath', () => {
      render(<DashboardRouter />, '/dashboard/apps');
      act(() => {
        router.props.navigate(generatePath(currentApp, 'browser/_User'));
      });
      expect(window.location.pathname).toBe('/dashboard/apps/my-app/browser/_User');
      expect(router.navigationType).toBe(NavigationType.Push);
      expect(router.props.location.pathname).toBe('/apps/my-app/browser/_User');
      expect(router.props.params).toEqual({ appId: 'my-app', className: '_User' });
    });

    it('navigates to a saved filter of a class', () => {
      // CategoryList passes a link relative to the app, which the data browser
      // turns into an app path with generatePath before it navigates
      const url = `browser/_User?filters=${encodeURIComponent(filters)}&filterId=f1`;
      render(<DashboardRouter />, '/dashboard/apps/my-app/browser/_User');
      act(() => {
        router.props.navigate(generatePath(currentApp, url));
      });
      expect(window.location.pathname).toBe('/dashboard/apps/my-app/browser/_User');
      expect(router.navigationType).toBe(NavigationType.Push);
      const query = new URLSearchParams(router.props.location.search);
      expect(query.get('filters')).toBe(filters);
      expect(query.get('filterId')).toBe('f1');
      expect(new URLSearchParams(window.location.search).get('filters')).toBe(filters);
    });

    it('returns to a stored location', () => {
      // The data browser stores the pathname and search of the router location
      // and navigates to them when the app is opened again
      render(
        <DashboardRouter />,
        `/dashboard/apps/my-app/browser/_User?filters=${encodeURIComponent(filters)}`
      );
      const stored = `${router.props.location.pathname}${router.props.location.search}`;
      act(() => {
        router.props.navigate('/apps');
      });
      expect(window.location.pathname).toBe('/dashboard/apps');
      expect(container.textContent).toBe('apps');
      act(() => {
        router.props.navigate(stored);
      });
      expect(window.location.pathname).toBe('/dashboard/apps/my-app/browser/_User');
      expect(new URLSearchParams(router.props.location.search).get('filters')).toBe(filters);
    });

    it('replaces the current entry when navigating to /apps with replace', () => {
      render(<DashboardRouter />, '/dashboard/apps/my-app/browser/_User');
      act(() => {
        router.props.navigate('/apps', { replace: true });
      });
      expect(window.location.pathname).toBe('/dashboard/apps');
      expect(router.navigationType).toBe(NavigationType.Replace);
      expect(container.textContent).toBe('apps');
    });
  });

  describe('the path of an app whose name has special characters', () => {
    // A percent escape, the start of a query and of a fragment, and characters that the browser takes for path separators
    const names = ['50%20 off? #1', 'A/B\\C'];

    it.each(names)('leads to the app %s', name => {
      render(<DashboardRouter />, '/dashboard/apps');
      act(() => {
        router.props.navigate(generatePath({ slug: name }, 'browser/_User'));
      });
      expect(router.props.params).toEqual({ appId: name, className: '_User' });
      expect(container.textContent).toBe('browser');
    });

    it('is escaped under the mount path as well', () => {
      // generatePath reads the mount path when it is loaded
      window.PARSE_DASHBOARD_PATH = MOUNT_PATH;
      let generatePathUnderMount;
      jest.isolateModules(() => {
        generatePathUnderMount = require('../generatePath').default;
      });
      delete window.PARSE_DASHBOARD_PATH;

      expect(generatePathUnderMount({ slug: names[0] }, 'browser/_User', true)).toBe(
        '/dashboard/apps/50%2520%20off%3F%20%231/browser/_User'
      );
    });
  });

  describe('links', () => {
    it('renders links to dashboard paths under the mount path', () => {
      render(
        <BrowserRouter basename={MOUNT_PATH}>
          <Link to="/apps">Apps</Link>
          <Link to={{ pathname: '/apps' }}>Logo</Link>
          <Link to="/apps/my-app/browser">Browser</Link>
          <SidebarSubItem name="User" link={generatePath(currentApp, 'browser/_User')} />
          <Link to={generatePath(currentApp, 'push/abc123')}>Push</Link>
        </BrowserRouter>,
        '/dashboard/apps'
      );
      const hrefs = [...container.querySelectorAll('a')].map(a => a.getAttribute('href'));
      expect(hrefs).toEqual([
        '/dashboard/apps',
        '/dashboard/apps',
        '/dashboard/apps/my-app/browser',
        '/dashboard/apps/my-app/browser/_User',
        '/dashboard/apps/my-app/push/abc123',
      ]);
    });

    it('navigates within the dashboard when a sidebar link is clicked', () => {
      render(
        <BrowserRouter basename={MOUNT_PATH}>
          <LocationProbe />
          <SidebarSubItem name="User" link={generatePath(currentApp, 'browser/_User')} />
        </BrowserRouter>,
        '/dashboard/apps/my-app/browser/_Role'
      );
      const event = click(container.querySelector('a'));
      expect(event.defaultPrevented).toBe(true);
      expect(window.location.pathname).toBe('/dashboard/apps/my-app/browser/_User');
      expect(router.location.pathname).toBe('/apps/my-app/browser/_User');
      expect(router.navigationType).toBe(NavigationType.Push);
    });

    it('resolves a relative link against the app route', () => {
      const to = `browser/_User?filters=${encodeURIComponent(filters)}`;
      render(
        <BrowserRouter basename={MOUNT_PATH}>
          <Routes>
            <Route path="/apps/:appId" element={<Link to={to}>User</Link>} />
          </Routes>
        </BrowserRouter>,
        '/dashboard/apps/my-app'
      );
      expect(container.querySelector('a').getAttribute('href')).toBe(`/dashboard/apps/my-app/${to}`);
    });

    it('marks the NavLink of the current component as active', () => {
      // The component explorer (PIG) links each component with a NavLink to /<name>
      function ComponentList() {
        return ['Button', 'Toolbar'].map(name => (
          <NavLink
            className={({ isActive }) => (isActive ? 'active' : undefined)}
            key={name}
            to={`/${name}`}
          >
            {name}
          </NavLink>
        ));
      }
      render(
        <BrowserRouter>
          <Routes>
            <Route path="*" element={<ComponentList />} />
          </Routes>
        </BrowserRouter>,
        '/Toolbar'
      );
      const links = () => [...container.querySelectorAll('a')];
      expect(links().map(a => a.getAttribute('href'))).toEqual(['/Button', '/Toolbar']);
      expect(links().map(a => a.className)).toEqual(['', 'active']);
      expect(links().map(a => a.getAttribute('aria-current'))).toEqual([null, 'page']);
      click(links()[0]);
      expect(window.location.pathname).toBe('/Button');
      expect(links().map(a => a.className)).toEqual(['active', '']);
    });
  });
});
