import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { stat } from "node:fs/promises";
import mongoose from "mongoose";
import { ApiError } from "../utils/ApiError.js";

const BUCKET_NAME = "jobMedia";

function bucket() {
  if (!mongoose.connection.db) throw new Error("MongoDB is not connected");
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET_NAME });
}

export async function storeJobUpload({ path, filename, contentType, sha256 }) {
  const [metadata, digest] = await Promise.all([
    stat(path),
    sha256 ? Promise.resolve(sha256) : new Promise((resolve, reject) => {
      const hash = createHash("sha256");
      const input = createReadStream(path);
      input.on("data", chunk => hash.update(chunk));
      input.once("error", reject);
      input.once("end", () => resolve(hash.digest("hex")));
    }),
  ]);
  const id = new mongoose.Types.ObjectId();
  const output = bucket().openUploadStreamWithId(id, filename, {
    contentType,
    metadata: { owner: "job", purpose: "processing-input" },
  });
  await new Promise((resolve, reject) => {
    const input = createReadStream(path);
    input.once("error", reject);
    output.once("error", reject);
    output.once("finish", resolve);
    input.pipe(output);
  });
  return {
    bucket: BUCKET_NAME,
    fileId: id,
    filename,
    contentType,
    size: metadata.size,
    sha256: digest,
  };
}

export async function cloneJobUpload(artifact) {
  if (!artifact?.fileId || artifact.bucket !== BUCKET_NAME) {
    throw new ApiError(409, "The original upload is unavailable. Upload the file again.", "SOURCE_UNAVAILABLE");
  }
  const sourceId = new mongoose.Types.ObjectId(artifact.fileId);
  const exists = await mongoose.connection.db.collection(`${BUCKET_NAME}.files`).findOne({ _id: sourceId }, { projection: { _id: 1 } });
  if (!exists) {
    throw new ApiError(409, "The original upload is unavailable. Upload the file again.", "SOURCE_UNAVAILABLE");
  }
  const id = new mongoose.Types.ObjectId();
  const output = bucket().openUploadStreamWithId(id, artifact.filename, {
    contentType: artifact.contentType, metadata: { owner: "job", purpose: "processing-input" },
  });
  try {
    await pipeline(bucket().openDownloadStream(sourceId), output);
  } catch (error) {
    await bucket().delete(id).catch(() => {});
    throw error;
  }
  return { ...(artifact.toObject?.() || artifact), fileId: id };
}

export async function deleteJobUpload(fileId) {
  if (!fileId) return;
  await bucket().delete(new mongoose.Types.ObjectId(fileId));
}

export async function openJobUploadStream(fileId, range) {
  if (!fileId) throw new Error("Source media unavailable");
  const id = new mongoose.Types.ObjectId(fileId);
  const file = await mongoose.connection.db.collection(`${BUCKET_NAME}.files`).findOne({ _id: id });
  if (!file) throw new Error("Source media unavailable");
  const size = file.length;
  const type = file.contentType || "application/octet-stream";
  if (size === 0) {
    return { stream: null, start: 0, end: -1, size: 0, contentType: type, filename: file.filename };
  }
  let start = 0;
  let end = size - 1;
  if (range && typeof range.start === "number") start = Math.max(0, Math.min(range.start, end));
  if (range && typeof range.end === "number") end = Math.max(start, Math.min(range.end, end));
  return { stream: bucket().openDownloadStream(id, { start, end: end + 1 }), start, end, size, contentType: type, filename: file.filename };
}

export async function reconcileOrphanJobUploads({ olderThanMs = 60 * 60 * 1000 } = {}) {
  const files = mongoose.connection.db.collection(`${BUCKET_NAME}.files`);
  const cutoff = new Date(Date.now() - olderThanMs);
  const cursor = files.find({
    "metadata.owner": "job",
    "metadata.purpose": "processing-input",
    uploadDate: { $lt: cutoff },
  }, { projection: { _id: 1 } });
  let removed = 0;
  for await (const file of cursor) {
    const referenced = await mongoose.connection.db.collection("jobs").findOne(
      { "sourceArtifact.fileId": file._id },
      { projection: { _id: 1 } },
    );
    if (!referenced) {
      await deleteJobUpload(file._id);
      removed++;
    }
  }
  return removed;
}
