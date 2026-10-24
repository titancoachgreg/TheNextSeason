import { Router, type IRouter } from "express";
import healthRouter from "./health";
import workspaceRouter from "./workspace";
import catchesRouter from "./catches";
import statsRouter from "./stats";
import storageRouter from "./storage";
import locationsRouter from "./locations";
import accountRouter from "./account";

const router: IRouter = Router();

router.use(healthRouter);
router.use(accountRouter);
router.use(workspaceRouter);
router.use(catchesRouter);
router.use(statsRouter);
router.use(storageRouter);
router.use(locationsRouter);

export default router;
