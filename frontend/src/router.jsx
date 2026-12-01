import { useEffect, useState } from "react";

const ROUTES = {
  "/": "landing",
  "/register": "registration",
  "/login": "login",
  "/collector": "collector",
  "/enrollment": "enrollment",
  "/verification": "verification",
  "/continuous": "continuous",
  "/study": "study",
  "/risk-pilot": "riskPilot",
  "/dashboard": "riskPilot",
};

const NAV_ROUTE_CHANGE = "bb:routechange";

export function resolveRoute(pathname) {
  return ROUTES[pathname] ?? null;
}

export function useLocation() {
  const [pathname, setPathname] = useState(window.location.pathname);

  useEffect(() => {
    const onChange = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onChange);
    window.addEventListener(NAV_ROUTE_CHANGE, onChange);
    return () => {
      window.removeEventListener("popstate", onChange);
      window.removeEventListener(NAV_ROUTE_CHANGE, onChange);
    };
  }, []);

  return { pathname, route: resolveRoute(pathname) };
}

export function navigate(to, { replace = false, state = {} } = {}) {
  if (to === window.location.pathname + window.location.search + window.location.hash && !replace) return;
  history[replace ? "replaceState" : "pushState"](state, "", to);
  window.dispatchEvent(new Event(NAV_ROUTE_CHANGE));
}

export function Link({ to, className, children, onClick, target, ...rest }) {
  return (
    <a
      href={to}
      className={className}
      target={target}
      onClick={(event) => {
        if (onClick) onClick(event);
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey ||
            event.altKey || (target && target !== "_self")) return;
        event.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
