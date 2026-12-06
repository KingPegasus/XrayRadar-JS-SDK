import { createContext, useContext, type ReactNode } from "react";
import { getClient, type ReactNativeClient } from "./client.js";

const XrayRadarContext = createContext<ReactNativeClient | null>(null);

export interface XrayRadarProviderProps {
  children: ReactNode;
  client?: ReactNativeClient | null;
}

/** Optional: expose a client through `useXrayRadar()`. Without it, the hook returns the global client. */
export function XrayRadarProvider({ children, client }: XrayRadarProviderProps): ReactNode {
  return <XrayRadarContext.Provider value={client ?? getClient()}>{children}</XrayRadarContext.Provider>;
}

export function useXrayRadar(): ReactNativeClient | null {
  return useContext(XrayRadarContext) ?? getClient();
}
