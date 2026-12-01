"""Job manager: the mutual-exclusion part.

Two users click "2015" at the same moment -> both requests reach submit(). Inside ONE lock we check
`_active` (glacier, year -> job id) and either return the job that already exists or create a new one.
The check and the insert happen under the same lock, so there is no gap for a race condition.

One worker thread executes jobs, so the heavy steps (GEE, TensorFlow) run one at a time.

Limits you should know about:
  * a threading.Lock only protects ONE process -> run uvicorn with --workers 1.
    With several API processes, move the mutex into the database (a unique index on active jobs).
  * jobs live in memory: a restart forgets them (users simply click again; finished packages are on disk).
"""
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, asdict
from typing import Callable, Optional

Runner = Callable[[str, int, Callable[[str], None]], str]   # (glacier, year, set_step) -> "local"|"dagshub"|"computed"


@dataclass
class Job:
    glacier: str
    year: int
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    status: str = "queued"          # queued | running | ready | failed
    step: str = "queued"            # queued, checking_cache, downloading, fetching, inferring, cleaning, clipping, ready
    source: Optional[str] = None    # where the result came from
    error: Optional[str] = None
    created_at: float = field(default_factory=time.time)
    started_at: Optional[float] = None
    finished_at: Optional[float] = None

    def to_dict(self) -> dict:
        d = asdict(self)
        d["job_id"] = d.pop("id")
        return d


class JobManager:
    def __init__(self, runner: Runner, keep_finished: int = 200):
        self._runner = runner
        self._lock = threading.Lock()
        self._jobs: dict = {}
        self._active: dict = {}      # (glacier, year) -> job id    <- this dict IS the mutex table
        self._keep = keep_finished
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="worker")

    def submit(self, glacier: str, year: int):
        """Returns (job, created). created=False means someone else's job for this key is already active."""
        key = (glacier, year)
        with self._lock:
            existing = self._active.get(key)
            if existing:
                return self._jobs[existing], False
            job = Job(glacier=glacier, year=year)
            self._jobs[job.id] = job
            self._active[key] = job.id
            self._prune_locked()
        self._pool.submit(self._run, job)
        return job, True

    def _run(self, job: Job) -> None:
        job.status, job.started_at = "running", time.time()
        try:
            job.source = self._runner(job.glacier, job.year, lambda step: setattr(job, "step", step))
            job.status, job.step = "ready", "ready"
        except Exception as e:                       # the job fails, the worker thread survives
            job.status, job.error = "failed", str(e)
        finally:
            job.finished_at = time.time()
            with self._lock:
                self._active.pop((job.glacier, job.year), None)   # free the key AFTER the status is final

    def get(self, job_id: str) -> Optional[Job]:
        with self._lock:
            return self._jobs.get(job_id)

    def active_years(self, glacier: str) -> set:
        with self._lock:
            return {y for (g, y) in self._active if g == glacier}

    def _prune_locked(self) -> None:
        done = [j for j in self._jobs.values() if j.finished_at]
        for j in sorted(done, key=lambda j: j.finished_at)[:-self._keep]:
            self._jobs.pop(j.id, None)
