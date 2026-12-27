import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ingestPdfFile } from "./ingest/ingest.js";
import { loadSource, type LoadedSource } from "./ingest/store.js";
import { normalizeFamilies, type Family } from "./teaching/style.js";

/** `<repo>/sources`, or $WHITEBOARD_DIR. Absolute, so it does not depend on the directory you launch from. */
export function defaultDataDir(env: Record<string, string | undefined> = process.env): string {
  return env.WHITEBOARD_DIR || fileURLToPath(new URL("../../../sources", import.meta.url));
}

export interface MaterialMeta {
  /** Folder name of the textbook inside its course. */
  id: string;
  /** Original filename, shown in the UI. */
  file: string;
  addedAt: string;
}

export interface CourseMeta {
  /** Folder name of the course. */
  id: string;
  name: string;
  createdAt: string;
  materials: MaterialMeta[];
  /** Subject families whose teaching rules lectures use. Empty means core rules only. */
  families: Family[];
  /** Last added, unless the user picked another. Absent when the course is empty. */
  activeMaterial?: string;
}

export class LibraryError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const ID = /^\w[\w.-]*$/;
const PDF_NAME = "original.pdf";

export function slug(text: string, fallback: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || fallback
  );
}

function unique(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Courses on disk. The folders are the source of truth, so one dropped in by hand shows up:
 *
 *   <dir>/courses/<course>/course.json            optional: { name, createdAt, activeMaterial }
 *   <dir>/courses/<course>/<textbook>/index.json  the split textbook (+ chapter-NNN.txt, original.pdf)
 *   <dir>/state.json                              which course is open
 */
export class Library {
  readonly coursesDir: string;
  private readonly stateFile: string;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(readonly dir: string = defaultDataDir()) {
    this.coursesDir = join(dir, "courses");
    this.stateFile = join(dir, "state.json");
  }

  /** Serializes read-modify-write on one course, so two uploads cannot lose each other's entry. */
  private lock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
    this.locks.set(key, run.catch(() => {}));
    return run;
  }

  courseDir(id: string): string {
    if (!ID.test(id)) throw new LibraryError(404, "No such course");
    return join(this.coursesDir, id);
  }

  private checkMaterial(id: string): string {
    if (!ID.test(id)) throw new LibraryError(404, "No such material");
    return id;
  }

  materialDir(courseId: string, materialId: string): string {
    return join(this.courseDir(courseId), this.checkMaterial(materialId));
  }

  pdfPath(courseId: string, materialId: string): string {
    return join(this.materialDir(courseId, materialId), PDF_NAME);
  }

  async get(id: string): Promise<CourseMeta | null> {
    let dir: string;
    try {
      dir = this.courseDir(id);
    } catch {
      return null;
    }
    const st = await stat(dir).catch(() => null);
    if (!st?.isDirectory()) return null;

    let saved: { name?: string; createdAt?: string; activeMaterial?: string; families?: unknown } = {};
    try {
      saved = JSON.parse(await readFile(join(dir, "course.json"), "utf8"));
    } catch {
      /* optional file */
    }
    const entries = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory() && ID.test(d.name));
    const found = await Promise.all(
      entries.map(async (d): Promise<MaterialMeta | null> => {
        const src = await loadSource(dir, d.name).catch(() => null);
        if (!src) return null;
        const added = (await stat(join(src.dir, "index.json"))).mtime.toISOString();
        return { id: d.name, file: src.index.file, addedAt: added };
      }),
    );
    const materials = found.filter((m): m is MaterialMeta => m !== null).sort((a, b) => a.addedAt.localeCompare(b.addedAt));
    const active = materials.some((m) => m.id === saved.activeMaterial) ? saved.activeMaterial : materials.at(-1)?.id;
    return {
      id,
      name: saved.name || id,
      createdAt: saved.createdAt ?? st.mtime.toISOString(),
      materials,
      families: normalizeFamilies(saved.families),
      activeMaterial: active,
    };
  }

  private async save(c: CourseMeta): Promise<void> {
    await writeFile(
      join(this.courseDir(c.id), "course.json"),
      JSON.stringify({ name: c.name, createdAt: c.createdAt, activeMaterial: c.activeMaterial, families: c.families }, null, 2),
    );
  }

  /** Newest first. */
  async list(): Promise<CourseMeta[]> {
    const dirs = await readdir(this.coursesDir, { withFileTypes: true }).catch(() => []);
    const all = await Promise.all(dirs.filter((d) => d.isDirectory()).map((d) => this.get(d.name)));
    return all.filter((c): c is CourseMeta => c !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async create(rawName: unknown, rawFamilies?: unknown): Promise<CourseMeta> {
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name || name.length > 80) throw new LibraryError(400, "Course name must be 1 to 80 characters");
    const families = rawFamilies === undefined ? [] : checkFamilies(rawFamilies);
    return this.lock("*", async () => {
      await mkdir(this.coursesDir, { recursive: true });
      const id = unique(slug(name, "course"), new Set(await readdir(this.coursesDir)));
      await mkdir(join(this.coursesDir, id));
      const course: CourseMeta = { id, name, createdAt: new Date().toISOString(), materials: [], families };
      await this.save(course);
      return course;
    });
  }

  /** Splits `pdfFile` into chapters inside the course, then moves the PDF next to them. Makes it the active material. */
  async addMaterial(courseId: string, pdfFile: string, filename: string): Promise<{ course: CourseMeta; material: MaterialMeta }> {
    return this.lock(courseId, async () => {
      const course = await this.get(courseId);
      if (!course) throw new LibraryError(404, "No such course");
      const taken = new Set(await readdir(this.courseDir(courseId)));
      const id = unique(slug(filename.replace(/\.pdf$/i, ""), "textbook"), taken);
      const dir = this.materialDir(courseId, id);
      try {
        const loaded = await ingestPdfFile(pdfFile, this.courseDir(courseId), id);
        loaded.index.file = filename; // show what the user uploaded, not our temp file name
        await writeFile(join(dir, "index.json"), JSON.stringify(loaded.index, null, 2));
        await rename(pdfFile, join(dir, PDF_NAME));
      } catch (e) {
        await rm(dir, { recursive: true, force: true });
        throw new LibraryError(422, (e as Error).message);
      }
      const fresh = (await this.get(courseId))!;
      fresh.activeMaterial = id;
      await this.save(fresh);
      return { course: fresh, material: fresh.materials.find((m) => m.id === id)! };
    });
  }

  async setActiveMaterial(courseId: string, materialId: string): Promise<CourseMeta> {
    return this.lock(courseId, async () => {
      const course = await this.get(courseId);
      if (!course) throw new LibraryError(404, "No such course");
      if (!course.materials.some((m) => m.id === materialId)) throw new LibraryError(404, "No such material");
      course.activeMaterial = materialId;
      await this.save(course);
      return course;
    });
  }

  /** Unknown family ids are rejected, so a typo cannot silently drop a family. */
  async setFamilies(courseId: string, raw: unknown): Promise<CourseMeta> {
    const families = checkFamilies(raw);
    return this.lock(courseId, async () => {
      const course = await this.get(courseId);
      if (!course) throw new LibraryError(404, "No such course");
      course.families = families;
      await this.save(course);
      return course;
    });
  }

  async source(courseId: string, materialId: string): Promise<LoadedSource | null> {
    return loadSource(this.courseDir(courseId), this.checkMaterial(materialId));
  }

  async hasPdf(courseId: string, materialId: string): Promise<boolean> {
    return stat(this.pdfPath(courseId, materialId)).then(() => true, () => false);
  }

  async activeCourseId(): Promise<string | null> {
    try {
      const id = (JSON.parse(await readFile(this.stateFile, "utf8")) as { course?: string }).course ?? null;
      return id && (await this.get(id)) ? id : null;
    } catch {
      return null;
    }
  }

  async setActiveCourse(id: string): Promise<void> {
    if (!(await this.get(id))) throw new LibraryError(404, "No such course");
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.stateFile, JSON.stringify({ course: id }));
  }
}

/** `raw` as families, or a 400 unless it is a list of known, distinct subject families. */
function checkFamilies(raw: unknown): Family[] {
  if (!Array.isArray(raw) || raw.length !== normalizeFamilies(raw).length || new Set(raw).size !== raw.length) {
    throw new LibraryError(400, "families must be a list of known subject families");
  }
  return normalizeFamilies(raw);
}
