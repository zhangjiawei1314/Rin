import { useContext, useEffect, useState } from "react";
import { Redirect, Route } from "wouter";
import type { Profile } from "../state/profile";
import { ProfileContext } from "../state/profile";
import { getAuthToken } from "../utils/auth";
import { buildLoginPath } from "../utils/auth-redirect";
import type { CustomRoute } from "@rin/api";
import { client } from "./runtime";
import { renderDynamicComponent } from "../components/custom-routes/rendered-components";
import { AntdProvider } from "../components/ui/antd-provider";

/**
 * 配置中心 —— 动态路由注册表（基于数据库持久化）。
 * 从 /api/custom-routes 读取管理员在“配置中心 → 配置页面”中维护的路由，
 * 并在 Wouter 的 Switch 中动态注册对应的 Route，放在 CatchAll 之前即可生效。
 *
 * 由于数据存储在 D1 数据库 `custom_routes` 表里，所有浏览器会话、
 * 所有用户都可以看到并访问这些路由；刷新后也会重新从服务端拉取，
 * 不会“刷新就没了”。
 */
export function CustomRouteRegistry() {
  const profile = useContext(ProfileContext);
  const [routes, setRoutes] = useState<CustomRoute[]>([]);

  useEffect(() => {
    let cancelled = false;
    client.customRoutes.list()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.warn("[CustomRouteRegistry] failed to load custom routes:", error.value);
          return;
        }
        setRoutes((data ?? []).filter((r) => r.enabled));
      })
      .catch((err: unknown) => {
        console.warn("[CustomRouteRegistry] failed to load custom routes:", err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep this registry mounted at a stable position inside the parent <Switch>
  // (wouter v3's Switch skips non-matching children, so an empty fragment is safe).
  if (routes.length === 0) {
    return <></>;
  }

  return (
    <>
      {routes.map((route) => (
        <CustomRouteSlot key={route.id} route={route} profile={profile} />
      ))}
    </>
  );
}

function CustomRouteSlot({
  route,
  profile,
}: {
  route: CustomRoute;
  profile: Profile | null | undefined;
}) {
  const loggedIn = Boolean(profile?.id) || Boolean(getAuthToken());

  // 需要登录且未登录时：直接重定向到登录页，登录后回到当前路径
  if (route.requireLogin && !loggedIn) {
    return (
      <Route path={route.path}>
        <Redirect to={buildLoginPath(route.path)} />
      </Route>
    );
  }

  return (
    <Route path={route.path}>
      <AntdProvider>
        <div>
          {renderDynamicComponent(route.component)}
        </div>
      </AntdProvider>
    </Route>
  );
}
