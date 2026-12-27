import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Block } from "./deliver.js";
import type { PlanDraft, Segment } from "./plan.js";

/** Which chapter a lecture teaches. */
export interface LectureSource {
  /** `<materialId>:<chapterId>`, the same ref chat context uses. */
  ref: string;
  /** Original filename of the textbook. */
  material: string;
  chapterTitle: string;
  startPage: number;
  endPage: number;
}

export interface LecturePlan {
  id: string;
  courseId: string;
  title: string;
  source: LectureSource;
  segments: Segment[];
  /** Id of the segment the student is on. */
  current: string;
  /** Taught segments by id, replayed instead of asking the model again. */
  delivered?: Record<string, Delivery>;
  createdAt: string;
  updatedAt: string;
}

export interface Delivery {
  blocks: Block[];
  at: string;
}

export interface LectureSummary {
  id: string;
  title: string;
  source: LectureSource;
  segments: number;
  current: string;
  createdAt: string;
}

export class LectureError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const ID = /^[a-z0-9]+-[a-f0-9]{8}$/;

/**
 * Read-modify-write locks per lecture file, shared by every store instance: a server
 * may build a new LectureStore per request, and concurrent renames onto one file fail
 * on Windows (EPERM). Entries are removed when their last waiter finishes.
 */
const locks = new Map<string, Promise<unknown>>();

function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  void tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return run;
}

/**
 * Lectures of one course, one JSON file each, in `<courseDir>/.lectures/`.
 * The leading dot keeps the folder out of the course's material list.
 */
export class LectureStore {
  readonly dir: string;

  constructor(courseDir: string) {
    this.dir = join(courseDir, ".lectures");
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private async write(plan: LecturePlan): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file(plan.id)}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(tmp, JSON.stringify(plan, null, 2));
    await rename(tmp, this.file(plan.id));
  }

  async create(courseId: string, source: LectureSource, draft: PlanDraft): Promise<LecturePlan> {
    const now = new Date().toISOString();
    const plan: LecturePlan = {
      id: `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`,
      courseId,
      title: draft.title,
      source,
      segments: draft.segments,
      current: draft.segments[0]!.id,
      createdAt: now,
      updatedAt: now,
    };
    await this.write(plan);
    return plan;
  }

  async get(id: string): Promise<LecturePlan | null> {
    if (!ID.test(id)) return null;
    try {
      return JSON.parse(await readFile(this.file(id), "utf8")) as LecturePlan;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  /** Newest first. Files that do not parse are skipped. */
  async list(): Promise<LectureSummary[]> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    const plans = await Promise.all(
      names
        .filter((n) => n.endsWith(".json") && ID.test(n.slice(0, -5)))
        .map((n) => this.get(n.slice(0, -5)).catch(() => null)),
    );
    return plans
      .filter((p): p is LecturePlan => p !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map(({ id, title, source, segments, current, createdAt }) => ({ id, title, source, segments: segments.length, current, createdAt }));
  }

  async setCurrent(id: string, segmentId: string): Promise<LecturePlan> {
    return withLock(this.file(id), async () => {
      const plan = await this.get(id);
      if (!plan) throw new LectureError(404, "No such lecture");
      if (!plan.segments.some((s) => s.id === segmentId)) throw new LectureError(400, "No such segment");
      plan.current = segmentId;
      plan.updatedAt = new Date().toISOString();
      await this.write(plan);
      return plan;
    });
  }

  /** Saves a taught segment, replacing any earlier teaching of it. */
  async saveDelivery(id: string, segmentId: string, blocks: Block[]): Promise<LecturePlan> {
    return withLock(this.file(id), async () => {
      const plan = await this.get(id);
      if (!plan) throw new LectureError(404, "No such lecture");
      if (!plan.segments.some((s) => s.id === segmentId)) throw new LectureError(400, "No such segment");
      const now = new Date().toISOString();
      plan.delivered = { ...plan.delivered, [segmentId]: { blocks, at: now } };
      plan.updatedAt = now;
      await this.write(plan);
      return plan;
    });
  }
}
