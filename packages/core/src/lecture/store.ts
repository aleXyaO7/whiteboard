import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LectureBlock } from "./blocks.js";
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
  /** A lecture from the /lecture command: the finished board, played back as it was written. */
  live?: { prompt: string; blocks: LectureBlock[] };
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
  /** From the /lecture command, not a planned chapter. */
  live?: boolean;
  /** What makes two lectures "the same one": the chapter, or the wording of a /lecture request. */
  key: string;
  createdAt: string;
}

/** One lecture is kept per key: a chapter (`ref:<material>:<chapter>`) or a /lecture request (`live:<words>`). */
export function lectureKey(plan: Pick<LecturePlan, "live" | "source">): string {
  if (!plan.live) return `ref:${plan.source.ref}`;
  return "live:" + plan.live.prompt.slice(0, 200).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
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
    await this.replaceOthers(plan);
    return plan;
  }

  /** The lecture to keep out of several with one key: the one taught the furthest, then the newest. */
  private static best(plans: LecturePlan[]): LecturePlan {
    const taught = (p: LecturePlan) => Object.keys(p.delivered ?? {}).length;
    return [...plans].sort((a, b) => taught(b) - taught(a) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0]!;
  }

  /** Puts a lecture aside in `.lectures/replaced/` (not deleted) so it no longer shows up. */
  async supersede(id: string): Promise<void> {
    if (!ID.test(id)) return;
    const dir = join(this.dir, "replaced");
    await mkdir(dir, { recursive: true });
    await rename(this.file(id), join(dir, `${id}.json`)).catch(() => {});
  }

  /** Several lectures of one chapter or request (older versions of the app made one per click): keeps one. */
  private async dedupe(plans: LecturePlan[]): Promise<LecturePlan[]> {
    const groups = new Map<string, LecturePlan[]>();
    for (const p of plans) groups.set(lectureKey(p), [...(groups.get(lectureKey(p)) ?? []), p]);
    const keep: LecturePlan[] = [];
    for (const group of groups.values()) {
      const best = LectureStore.best(group);
      keep.push(best);
      for (const p of group) if (p !== best) await this.supersede(p.id);
    }
    return keep;
  }

  /** The saved lecture for this key, if any. */
  async findByKey(key: string): Promise<LecturePlan | null> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    const plans = (
      await Promise.all(names.filter((n) => n.endsWith(".json") && ID.test(n.slice(0, -5))).map((n) => this.get(n.slice(0, -5)).catch(() => null)))
    ).filter((p): p is LecturePlan => p !== null && lectureKey(p) === key);
    return plans.length ? LectureStore.best(plans) : null;
  }

  /** Writes a new lecture and sets aside the older ones with its key: regenerating replaces. */
  private async replaceOthers(plan: LecturePlan): Promise<void> {
    const key = lectureKey(plan);
    const names = await readdir(this.dir).catch(() => [] as string[]);
    for (const n of names) {
      const id = n.slice(0, -5);
      if (!n.endsWith(".json") || !ID.test(id) || id === plan.id) continue;
      const other = await this.get(id).catch(() => null);
      if (other && lectureKey(other) === key) await this.supersede(id);
    }
  }

  /** Saves a finished /lecture board so it can be played back later. */
  async createLive(courseId: string, prompt: string, blocks: LectureBlock[]): Promise<LecturePlan> {
    const now = new Date().toISOString();
    const first = blocks.find((b) => b.kind === "title" && b.body.trim());
    const title = (first && first.kind === "title" ? first.body : prompt).replace(/\s+/g, " ").trim().slice(0, 120) || "Lecture";
    const plan: LecturePlan = {
      id: `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`,
      courseId,
      title,
      source: { ref: "live", material: "", chapterTitle: prompt.slice(0, 200), startPage: 0, endPage: 0 },
      segments: [{ id: "s1", title, goal: prompt.slice(0, 200), pages: { start: 0, end: 0 }, board: [] }],
      current: "s1",
      live: { prompt, blocks },
      createdAt: now,
      updatedAt: now,
    };
    await this.write(plan);
    await this.replaceOthers(plan);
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
    const all = plans.filter((p): p is LecturePlan => p !== null);
    return (await this.dedupe(all))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((p) => ({ id: p.id, title: p.title, source: p.source, segments: p.segments.length, current: p.current, ...(p.live ? { live: true } : {}), key: lectureKey(p), createdAt: p.createdAt }));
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
