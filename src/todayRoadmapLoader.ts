import {
  api,
  type ApiCapabilities,
  type ApiRequestOptions,
  type Project,
  type RoadmapSnapshot,
  type TodayRoadmaps,
} from "./api";

const CAPABILITY_TTL_MS = 60_000;
const RESULT_FRESH_MS = 45_000;
const RESULT_STALE_MS = 5 * 60_000;
const FALLBACK_CONCURRENCY = 3;
const MAX_RESULT_CACHE_ENTRIES = 24;
const MAX_PROJECT_CACHE_ENTRIES = 80;

type RoadmapProject = Pick<Project, "id" | "name" | "color">;

export type TodayRoadmapLoadProgress = {
  snapshots: RoadmapSnapshot[];
  completedProjects: number;
  totalProjects: number;
  failedProjects: number;
  complete: boolean;
  cached: boolean;
};

export type TodayRoadmapLoadRequest = {
  userId: string;
  date: string;
  projects: readonly RoadmapProject[];
  revision: number;
  priorityProjectIds?: readonly string[];
  signal?: AbortSignal;
  force?: boolean;
  onProgress?(progress: TodayRoadmapLoadProgress): void;
};

type LoaderDependencies = {
  capabilities(options?: ApiRequestOptions): Promise<ApiCapabilities>;
  todayRoadmaps(
    date: string,
    options?: ApiRequestOptions,
  ): Promise<TodayRoadmaps>;
  roadmap(
    projectId: string,
    options?: ApiRequestOptions,
  ): Promise<RoadmapSnapshot>;
  now(): number;
};

type TimedValue<T> = {
  value: T;
  loadedAt: number;
};

type ResultCacheValue = TodayRoadmapLoadProgress & {
  complete: true;
};

type Flight = {
  listeners: Set<(progress: TodayRoadmapLoadProgress) => void>;
  promise: Promise<TodayRoadmapLoadProgress>;
};

function abortError() {
  return new DOMException("The operation was aborted", "AbortError");
}

function trimOldest<Key, Value>(cache: Map<Key, Value>, maximum: number) {
  while (cache.size > maximum) {
    const oldest = cache.keys().next().value as Key | undefined;
    if (oldest === undefined) return;
    cache.delete(oldest);
  }
}

function projectSignature(projects: readonly RoadmapProject[]) {
  return JSON.stringify(
    [...projects]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((project) => [project.id, project.name, project.color]),
  );
}

export function todayRoadmapLoadKey(
  request: Pick<
    TodayRoadmapLoadRequest,
    "userId" | "date" | "projects" | "revision"
  >,
) {
  return [
    request.userId,
    request.date,
    request.revision,
    projectSignature(request.projects),
  ].join("::");
}

function projectCacheKey(
  userId: string,
  revision: number,
  project: RoadmapProject,
) {
  return JSON.stringify([
    userId,
    revision,
    project.id,
    project.name,
    project.color,
  ]);
}

function snapshotsInProjectOrder(
  projects: readonly RoadmapProject[],
  snapshots: ReadonlyMap<string, RoadmapSnapshot>,
) {
  return projects.flatMap((project) => {
    const snapshot = snapshots.get(project.id);
    return snapshot ? [snapshot] : [];
  });
}

async function runWithConcurrency<Item>(
  items: readonly Item[],
  concurrency: number,
  worker: (item: Item) => Promise<void>,
) {
  let nextIndex = 0;
  const workerCount = Math.min(
    items.length,
    Math.max(1, Math.floor(concurrency)),
  );
  await Promise.all(Array.from({ length: workerCount }, async () => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  }));
}

function prioritizedProjects(
  projects: readonly RoadmapProject[],
  priorityProjectIds: readonly string[],
) {
  const rank = new Map(priorityProjectIds.map((id, index) => [id, index]));
  return projects
    .map((project, index) => ({ project, index }))
    .sort((left, right) => {
      const leftRank = rank.get(left.project.id) ?? Number.MAX_SAFE_INTEGER;
      const rightRank = rank.get(right.project.id) ?? Number.MAX_SAFE_INTEGER;
      return leftRank - rightRank || left.index - right.index;
    })
    .map(({ project }) => project);
}

export function createTodayRoadmapLoader(dependencies: LoaderDependencies) {
  const resultCache = new Map<string, TimedValue<ResultCacheValue>>();
  const projectCache = new Map<string, TimedValue<RoadmapSnapshot>>();
  const flights = new Map<string, Flight>();
  let capabilityCache: TimedValue<ApiCapabilities> | null = null;
  let capabilityFlight: Promise<ApiCapabilities> | null = null;

  async function capabilities() {
    const now = dependencies.now();
    if (
      capabilityCache
      && now - capabilityCache.loadedAt <= CAPABILITY_TTL_MS
    ) {
      return capabilityCache.value;
    }
    if (capabilityFlight) return capabilityFlight;
    capabilityFlight = dependencies.capabilities().then((value) => {
      capabilityCache = { value, loadedAt: dependencies.now() };
      return value;
    }).finally(() => {
      capabilityFlight = null;
    });
    return capabilityFlight;
  }

  function peek(request: TodayRoadmapLoadRequest) {
    const entry = resultCache.get(todayRoadmapLoadKey(request));
    if (!entry) return null;
    if (dependencies.now() - entry.loadedAt > RESULT_STALE_MS) {
      resultCache.delete(todayRoadmapLoadKey(request));
      return null;
    }
    return { ...entry.value, cached: true } satisfies TodayRoadmapLoadProgress;
  }

  async function performLoad(
    request: TodayRoadmapLoadRequest,
    emit: (progress: TodayRoadmapLoadProgress) => void,
  ): Promise<TodayRoadmapLoadProgress> {
    const key = todayRoadmapLoadKey(request);
    const cachedResult = resultCache.get(key);
    if (
      !request.force
      && cachedResult
      && dependencies.now() - cachedResult.loadedAt <= RESULT_FRESH_MS
    ) {
      const progress = {
        ...cachedResult.value,
        cached: true,
      } satisfies TodayRoadmapLoadProgress;
      emit(progress);
      return progress;
    }

    if (!request.projects.length) {
      const empty: ResultCacheValue = {
        snapshots: [],
        completedProjects: 0,
        totalProjects: 0,
        failedProjects: 0,
        complete: true,
        cached: false,
      };
      resultCache.set(key, { value: empty, loadedAt: dependencies.now() });
      emit(empty);
      return empty;
    }

    const available = await capabilities();
    if (!available.roadmap) {
      const unsupported: ResultCacheValue = {
        snapshots: [],
        completedProjects: request.projects.length,
        totalProjects: request.projects.length,
        failedProjects: 0,
        complete: true,
        cached: false,
      };
      resultCache.set(key, {
        value: unsupported,
        loadedAt: dependencies.now(),
      });
      emit(unsupported);
      return unsupported;
    }

    if (available.roadmap_today) {
      const response = await dependencies.todayRoadmaps(request.date, {
        expectedOwnerId: request.userId,
      });
      const result: ResultCacheValue = {
        snapshots: response.roadmaps,
        completedProjects: request.projects.length,
        totalProjects: request.projects.length,
        failedProjects: 0,
        complete: true,
        cached: false,
      };
      resultCache.set(key, { value: result, loadedAt: dependencies.now() });
      trimOldest(resultCache, MAX_RESULT_CACHE_ENTRIES);
      emit(result);
      return result;
    }

    const snapshots = new Map<string, RoadmapSnapshot>();
    const pendingProjects: RoadmapProject[] = [];
    let completedProjects = 0;
    let failedProjects = 0;
    let firstError: unknown = null;
    const now = dependencies.now();

    for (const project of prioritizedProjects(
      request.projects,
      request.priorityProjectIds ?? [],
    )) {
      const cacheKey = projectCacheKey(
        request.userId,
        request.revision,
        project,
      );
      const cached = projectCache.get(cacheKey);
      if (cached && now - cached.loadedAt <= RESULT_STALE_MS) {
        snapshots.set(project.id, cached.value);
      }
      if (
        !request.force
        && cached
        && now - cached.loadedAt <= RESULT_FRESH_MS
      ) {
        completedProjects += 1;
      } else {
        pendingProjects.push(project);
      }
    }

    if (snapshots.size) {
      emit({
        snapshots: snapshotsInProjectOrder(request.projects, snapshots),
        completedProjects,
        totalProjects: request.projects.length,
        failedProjects,
        complete: false,
        cached: true,
      });
    }

    await runWithConcurrency(
      pendingProjects,
      FALLBACK_CONCURRENCY,
      async (project) => {
        try {
          const snapshot = await dependencies.roadmap(project.id, {
            expectedOwnerId: request.userId,
          });
          snapshots.set(project.id, snapshot);
          projectCache.set(
            projectCacheKey(request.userId, request.revision, project),
            { value: snapshot, loadedAt: dependencies.now() },
          );
          trimOldest(projectCache, MAX_PROJECT_CACHE_ENTRIES);
        } catch (error) {
          firstError ??= error;
          failedProjects += 1;
        } finally {
          completedProjects += 1;
          emit({
            snapshots: snapshotsInProjectOrder(request.projects, snapshots),
            completedProjects,
            totalProjects: request.projects.length,
            failedProjects,
            complete: false,
            cached: false,
          });
        }
      },
    );

    if (!snapshots.size && firstError) throw firstError;

    const result: TodayRoadmapLoadProgress = {
      snapshots: snapshotsInProjectOrder(request.projects, snapshots),
      completedProjects,
      totalProjects: request.projects.length,
      failedProjects,
      complete: true,
      cached: false,
    };
    if (!failedProjects) {
      resultCache.set(key, {
        value: result as ResultCacheValue,
        loadedAt: dependencies.now(),
      });
      trimOldest(resultCache, MAX_RESULT_CACHE_ENTRIES);
    }
    emit(result);
    return result;
  }

  function load(request: TodayRoadmapLoadRequest) {
    if (request.signal?.aborted) {
      return Promise.reject(abortError());
    }
    const key = todayRoadmapLoadKey(request);
    const flightKey = `${key}::${request.force ? "force" : "default"}`;
    let flight = flights.get(flightKey);
    if (!flight) {
      const listeners = new Set<(
        progress: TodayRoadmapLoadProgress,
      ) => void>();
      const emit = (progress: TodayRoadmapLoadProgress) => {
        listeners.forEach((listener) => listener(progress));
      };
      const promise = performLoad(request, emit).finally(() => {
        flights.delete(flightKey);
        listeners.clear();
      });
      flight = { listeners, promise };
      flights.set(flightKey, flight);
    }

    const listener = (progress: TodayRoadmapLoadProgress) => {
      if (!request.signal?.aborted) request.onProgress?.(progress);
    };
    flight.listeners.add(listener);

    return new Promise<TodayRoadmapLoadProgress>((resolve, reject) => {
      const currentFlight = flight as Flight;
      const cleanup = () => {
        currentFlight.listeners.delete(listener);
        request.signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(abortError());
      };
      request.signal?.addEventListener("abort", onAbort, { once: true });
      currentFlight.promise.then(
        (result) => {
          cleanup();
          resolve(result);
        },
        (error) => {
          cleanup();
          reject(error);
        },
      );
    });
  }

  return { load, peek };
}

export const todayRoadmapLoader = createTodayRoadmapLoader({
  capabilities: (options) => api.cachedCapabilities(options),
  todayRoadmaps: (date, options) => api.todayRoadmaps(date, options),
  roadmap: (projectId, options) => api.roadmap(projectId, options),
  now: () => Date.now(),
});
