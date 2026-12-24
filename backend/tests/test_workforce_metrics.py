from datetime import date
from lib.workforce_metrics import retention


def test_retention_counts_once_across_sites_and_separates_incomplete_records():
    active = dict(worker_id="a", start_date="2026-01-01", status="Active")
    left = dict(active, status="Completed", end_date="2026-01-01")
    rows = [active, active, left, dict(left, worker_id="b"),
            dict(active, worker_id="c", start_date="2026-04-01"),
            dict(active, worker_id=None), dict(left, end_date=None), {},
            dict(active, start_date="2026-05-01")]
    assert retention(rows, date(2026, 4, 1)) == {
        "since": "2026-01-01", "today": "2026-04-01", "retained": 1,
        "initial": 2, "current": 2, "excluded": 3}
