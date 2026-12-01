import threading
import time

from server.jobs import JobManager


def wait(job, timeout=5):
    end = time.time() + timeout
    while job.finished_at is None and time.time() < end:
        time.sleep(0.01)
    assert job.finished_at is not None, "job did not finish"


def test_many_simultaneous_clicks_share_one_job():
    calls, gate = [], threading.Event()

    def runner(g, y, set_step):
        calls.append((g, y))
        gate.wait(2)
        return "computed"

    m, results = JobManager(runner), []
    threads = [threading.Thread(target=lambda: results.append(m.submit("gulkana", 2015))) for _ in range(30)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len({job.id for job, _ in results}) == 1            # everyone got the SAME job
    assert [c for _, c in results].count(True) == 1            # and exactly one request created it
    gate.set()
    wait(results[0][0])
    assert calls == [("gulkana", 2015)]                        # the pipeline ran once


def test_key_is_freed_after_success_and_after_failure():
    outcome = {"fail": True}

    def runner(g, y, set_step):
        if outcome["fail"]:
            raise RuntimeError("boom")
        return "computed"

    m = JobManager(runner)
    j1, _ = m.submit("gulkana", 2010)
    wait(j1)
    assert j1.status == "failed" and "boom" in j1.error
    outcome["fail"] = False
    j2, created = m.submit("gulkana", 2010)                    # retry creates a NEW job
    assert created and j2.id != j1.id
    wait(j2)
    assert j2.status == "ready" and j2.source == "computed"


def test_only_one_job_runs_at_a_time():
    running, peak, lock = 0, 0, threading.Lock()

    def runner(g, y, set_step):
        nonlocal running, peak
        with lock:
            running += 1
            peak = max(peak, running)
        time.sleep(0.05)
        with lock:
            running -= 1
        return "computed"

    m = JobManager(runner)
    jobs = [m.submit("gulkana", y)[0] for y in range(2003, 2009)]
    [wait(j) for j in jobs]
    assert peak == 1                                           # heavy steps are serialised


def test_step_updates_are_visible():
    seen, job_id, ready = [], [], threading.Event()

    def runner(g, y, set_step):
        ready.wait(2)                                          # wait until the test knows the job id
        set_step("fetching")
        seen.append(m.get(job_id[0]).step)
        return "computed"

    m = JobManager(runner)
    j, _ = m.submit("gulkana", 2020)
    job_id.append(j.id)
    ready.set()
    wait(j)
    assert seen == ["fetching"] and j.step == "ready"
