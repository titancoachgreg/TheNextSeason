import { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { DeleteUploadedPhotoBody, RequestUploadUrlBody, RequestUploadUrlResponse } from "@workspace/api-zod";
import { Router, type IRouter } from "express";
import { db, fishingCatchesTable, fishingGroupMembersTable } from "@workspace/db";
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
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }

  try {
    const { name, size, contentType } = parsed.data;
    const uploadURL = await objectStorage.getObjectEntityUploadURL(context.group.id, userId);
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

router.delete("/storage/uploads", async (req, res): Promise<void> => {
  const parsed = DeleteUploadedPhotoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Photo not found" });
    return;
  }

  const { objectPath, catchId } = parsed.data;
  if (!objectPath.startsWith("/objects/uploads/") || objectPath.includes("..") || objectPath.includes("\\")) {
    res.status(400).json({ error: "Photo path is invalid" });
    return;
  }

  let catchToUpdate: { id: string; createdByUserId: string } | undefined;
  if (catchId) {
    [catchToUpdate] = await db
      .select({ id: fishingCatchesTable.id, createdByUserId: fishingCatchesTable.createdByUserId })
      .from(fishingCatchesTable)
      .where(
        and(
          eq(fishingCatchesTable.id, catchId),
          eq(fishingCatchesTable.groupId, context.group.id),
          eq(fishingCatchesTable.photoPath, objectPath),
        ),
      )
      .limit(1);
    if (!catchToUpdate) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    if (catchToUpdate.createdByUserId !== userId && context.membership.role === "member") {
      res.status(403).json({ error: "You can only remove photos from catches you recorded" });
      return;
    }
  } else {
    const newUploadPrefix = `/objects/uploads/${context.group.id}/${userId}/`;
    const legacyUploadPattern = /^\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!objectPath.startsWith(newUploadPrefix) && !legacyUploadPattern.test(objectPath)) {
      res.status(403).json({ error: "You can only remove photos you uploaded" });
      return;
    }
    const [reference] = await db
      .select({ id: fishingCatchesTable.id })
      .from(fishingCatchesTable)
      .where(eq(fishingCatchesTable.photoPath, objectPath))
      .limit(1);
    if (reference) {
      res.status(409).json({ error: "Photo is already attached to a catch" });
      return;
    }
  }

  if (catchToUpdate) {
    await db
      .update(fishingCatchesTable)
      .set({ photoPath: null, updatedAt: new Date() })
      .where(eq(fishingCatchesTable.id, catchToUpdate.id));
  }

  const [remainingReference] = catchToUpdate
    ? await db
        .select({ id: fishingCatchesTable.id })
        .from(fishingCatchesTable)
        .where(eq(fishingCatchesTable.photoPath, objectPath))
        .limit(1)
    : [];
  if (!remainingReference) {
    try {
      await objectStorage.deleteObjectEntityFile(objectPath);
    } catch (error) {
      if (!(error instanceof ObjectNotFoundError)) {
        if (catchToUpdate) {
          req.log.warn({ err: error, catchId: catchToUpdate.id }, "Photo detached but object cleanup failed");
        } else {
          req.log.error({ err: error }, "Error deleting uncommitted catch photo");
          res.status(500).json({ error: "Failed to remove photo" });
          return;
        }
      }
    }
  }

  res.status(204).end();
});

router.get("/storage/objects/*path", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  if (!userId) {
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
    .innerJoin(fishingGroupMembersTable, eq(fishingGroupMembersTable.groupId, fishingCatchesTable.groupId))
    .where(
      and(
        eq(fishingGroupMembersTable.userId, userId),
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
