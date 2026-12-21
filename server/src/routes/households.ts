import { refreshAlerts, settings } from "../alerts";
import { Router } from "express";
import {
  createHousehold,
  deleteHousehold,
  getHouseholds,
  listHouseholds,
  updateHousehold,
} from "../controllers/householdController";

const router = Router();

router.get("/", listHouseholds);

router.post("/", createHousehold);

router.get("/:id", getHouseholds);

router.put("/:id", updateHousehold);
router.patch("/:id/alerts", async (req, res) => {
  try {
    const alerts = await refreshAlerts(req.params.id, settings(req.body));
    return alerts
      ? res.json(alerts)
      : res.status(404).json({ message: "Household not found." });
  } catch (error) {
    return res
      .status(400)
      .json({
        message:
          error instanceof Error ? error.message : "Could not save alerts.",
      });
  }
});

router.delete("/:id", deleteHousehold);

export default router;
