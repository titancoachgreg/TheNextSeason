import { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { RequestUploadUrlBody, RequestUploadUrlResponse } from "@workspace/api-zod";
import { Router, type IRouter } from "express";
import { db, fishingCatchesTable } from "@workspace/db";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import { findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
router.use(requireAuth);

router.post("/storage/uploads/request-url", async (req, res): Promise<void> => {
  const parsed = RequestUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId) : null;
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }

  try {
    const { name, size, contentType } = parsed.data;
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    res.json(
      RequestUploadUrlResponse.parse({
        uploadURL,
        objectPath,
        metadata: { name, size, contentType },
      }),
    );
  } catch (error) {
    req.log.error({ err: error }, "Error generating upload URL");
    res.status(500).json({ error: "Failed to generate upload URL" });
  }
});

router.get("/storage/objects/*path", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId) : null;
  if (!context) {
    res.status(404).json({ error: "Object not found" });
    return;
  }
  const wildcardPath = Array.isArray(req.params.path)
    ? req.params.path.join("/")
    : req.params.path;
  const objectPath = `/objects/${wildcardPath}`;
  const [catchRecord] = await db
    .select({ id: fishingCatchesTable.id })
    .from(fishingCatchesTable)
    .where(
      and(
        eq(fishingCatchesTable.groupId, context.group.id),
        eq(fishingCatchesTable.photoPath, objectPath),
      ),
    )
    .limit(1);
  if (!catchRecord) {
    res.status(404).json({ error: "Object not found" });
    return;
  }

  try {
    const file = await objectStorage.getObjectEntityFile(objectPath);
    const response = await objectStorage.downloadObject(file, 0);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving private catch photo");
    res.status(500).json({ error: "Failed to serve catch photo" });
  }
});

export default router;
