import type { BreadcrumbSink } from "./integrations.js";
import type { Uninstall } from "./handlers.js";

/**
 * The parts of a React Navigation container ref used here. Matches
 * `createNavigationContainerRef()` / `useNavigationContainerRef()` from
 * `@react-navigation/native`, and `useNavigationContainerRef()` from `expo-router`.
 */
export interface NavigationContainerRefLike {
  addListener(type: "state", callback: () => void): () => void;
  getCurrentRoute(): { name: string; key?: string } | undefined;
  isReady?(): boolean;
}

export interface NavigationTrackingClient extends Pick<BreadcrumbSink, "addBreadcrumb"> {
  setTag(key: string, value: string): void;
}

/**
 * Add a `navigation` breadcrumb on every screen change and keep a `screen` tag
 * with the current route name, so each event shows where the user was.
 */
export function trackNavigation(client: NavigationTrackingClient, ref: NavigationContainerRefLike): Uninstall {
  let current: string | undefined;

  const update = () => {
    let route: { name: string } | undefined;
    try {
      route = ref.getCurrentRoute();
    } catch {
      return; // container not mounted yet
    }
    if (!route || route.name === current) return;
    const from = current;
    current = route.name;
    client.setTag("screen", route.name);
    client.addBreadcrumb(from ? `${from} → ${route.name}` : route.name, {
      type: "navigation",
      category: "navigation",
      level: "info",
      data: from ? { from, to: route.name } : { to: route.name },
    });
  };

  const unsubscribe = ref.addListener("state", update);
  if (!ref.isReady || ref.isReady()) update();
  return unsubscribe;
}
