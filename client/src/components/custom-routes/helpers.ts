export const CUSTOM_ROUTES_CONFIG_KEY = "custom_routes.items";

export interface CustomRouteItem {
  path: string;
  component: string;
  title: string;
  requireLogin: boolean;
  enabled?: boolean;
}

export const AVAILABLE_COMPONENTS = [
  { label: "A组件 (系统欢迎与状态面板)", value: "ComponentA" },
  { label: "B组件 (数据展示卡片)", value: "ComponentB" },
  { label: "C组件 (自定义公告页)", value: "ComponentC" },
  { label: "D组件 (多协作者现画首页动效)", value: "ComponentD" },
];

export function parseCustomRoutes(raw: unknown): CustomRouteItem[] | null {
  let value: unknown = raw;

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (!Array.isArray(value)) return null;

  const items = value
    .map((entry): CustomRouteItem | null => {
      if (!entry || typeof entry !== "object") return null;
      const record = entry as Record<string, unknown>;
      const path = typeof record.path === "string" ? record.path.trim() : "";
      const component = typeof record.component === "string" ? record.component.trim() : "";
      const title = typeof record.title === "string" ? record.title.trim() : "";
      if (!path || !component) return null;
      const requireLogin = Boolean(record.requireLogin);
      const enabled = record.enabled === false ? false : true;
      return { path: path.startsWith("/") ? path : `/${path}`, component, title: title || path, requireLogin, enabled };
    })
    .filter((item): item is CustomRouteItem => item !== null);

  return items.length > 0 ? items : null;
}

export function resolveCustomRoutes(raw: unknown): CustomRouteItem[] {
  const items = parseCustomRoutes(raw) ?? [];
  return items.filter((item) => item.enabled !== false);
}

export function serializeCustomRoutes(items: CustomRouteItem[]): string {
  return JSON.stringify(items);
}
