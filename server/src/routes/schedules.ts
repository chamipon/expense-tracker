import { Router } from "express";
import { scheduleService, type Store } from "../schedules";
export * from "../schedules";
export function scheduleRouter(store: Store, clock?: () => string) {
  const router = Router();
  const service = scheduleService(store, clock);
  router.get("/:home", async (req, res) => {
    res.json(await service.list(req.params.home));
  });
  router.all(["/:home", "/:home/:id"], service.change);
  return { router, tick: service.tick };
}
