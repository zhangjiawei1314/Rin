import { Hono } from "hono";
import { eq } from "drizzle-orm";
import type { AppContext } from "../core/hono-types";
import { profileAsync } from "../core/server-timing";
import { adminOnly } from "../core/route-boundaries";
import { BadRequestError } from "../errors";
import { customRoutes } from "../db/schema";

function normalizePath(raw: unknown): string {
  const path = typeof raw === "string" ? raw.trim() : "";
  if (!path) {
    throw new BadRequestError("path is required");
  }
  return path.startsWith("/") ? path : `/${path}`;
}

// GET /custom-routes - Public: route definitions are needed on first render of
// the SPA; only path/component/requireLogin are exposed, which are not secrets.
export function CustomRoutesService(): Hono {
  const app = new Hono();

  app.get("/", async (c: AppContext) => {
    const db = c.get("db");
    const rows = await profileAsync(c, "custom_routes_list", () =>
      db.select().from(customRoutes).orderBy(customRoutes.id)
    );
    return c.json(rows.map((row) => ({
      id: row.id,
      path: row.path,
      component: row.component,
      title: row.title,
      requireLogin: row.requireLogin === 1,
      enabled: row.enabled === 1,
      updatedBy: row.updatedBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })));
  });

  // POST /custom-routes - Admin only: create or update a single route.
  // `path` must be unique; conflicts return 409 instead of silently replacing.
  app.post("/", adminOnly(async (c: AppContext) => {
    const db = c.get("db");
    const body = await profileAsync(c, "custom_routes_parse", () => c.req.json()) as Record<string, unknown>;

    const path = normalizePath(body.path);
    const component = typeof body.component === "string" ? body.component.trim() : "";
    if (!component) {
      throw new BadRequestError("component is required");
    }
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : path;
    const requireLogin = body.requireLogin ? 1 : 0;
    const enabled = body.enabled === false ? 0 : 1;
    const operator = c.get("username") ?? "";
    const targetId = typeof body.id === "number" && Number.isFinite(body.id) ? body.id : null;

    const existing = await profileAsync(c, "custom_routes_lookup", () =>
      db.select().from(customRoutes).where(eq(customRoutes.path, path)).limit(1)
    );
    const duplicate = existing[0];

    if (targetId !== null) {
      // 编辑模式：按 id 定位记录，路径变化时仍需保证不与其他记录冲突
      const current = await profileAsync(c, "custom_routes_lookup_id", () =>
        db.select().from(customRoutes).where(eq(customRoutes.id, targetId)).limit(1)
      );
      if (current.length === 0) {
        throw new BadRequestError("Route not found");
      }
      if (duplicate && duplicate.id !== targetId) {
        throw new BadRequestError(`访问路径 ${path} 已存在`);
      }
      await profileAsync(c, "custom_routes_update", () =>
        db.update(customRoutes)
          .set({ path, component, title, requireLogin, enabled, updatedBy: operator, updatedAt: new Date() })
          .where(eq(customRoutes.id, targetId))
      );
      const rows = await db.select().from(customRoutes).where(eq(customRoutes.id, targetId));
      return c.json(rows[0]);
    }

    if (duplicate) {
      throw new BadRequestError(`访问路径 ${path} 已存在`);
    }

    const inserted = await profileAsync(c, "custom_routes_insert", () =>
      db.insert(customRoutes).values({
        path,
        component,
        title,
        requireLogin,
        enabled,
        updatedBy: operator,
      }).returning()
    );
    return c.json(inserted?.[0] ?? null);
  }, { format: "json" }));

  // DELETE /custom-routes/:id - Admin only
  app.delete("/:id", adminOnly(async (c: AppContext) => {
    const db = c.get("db");
    const id = Number.parseInt(c.req.param("id") ?? "", 10);
    if (Number.isNaN(id) || id <= 0) {
      throw new BadRequestError("Invalid id");
    }
    await profileAsync(c, "custom_routes_delete", () =>
      db.delete(customRoutes).where(eq(customRoutes.id, id))
    );
    return c.json({ success: true });
  }, { format: "json" }));

  return app;
}
