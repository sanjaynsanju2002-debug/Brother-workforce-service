from datetime import date, datetime, timedelta
import pytest
from lib import shift_reminders as s

def test_night_shift_carries_start_date_and_reminder_windows():
    cfg = s.defaults()
    day = date(2026, 12, 16)
    start, end = s.shift_window(day, "Night", cfg)
    assert start.hour == 22 and end.hour == 6 and end.date() == day + timedelta(days=1)
    assert s.reminder_stage(start + timedelta(minutes=29), (start,end), cfg) is None
    assert s.reminder_stage(start + timedelta(minutes=30), (start,end), cfg) == "first"
    assert s.reminder_stage(end - timedelta(hours=1), (start,end), cfg) == "second"
    assert s.reminder_stage(end, (start,end), cfg) is None
    assert s.selected_day(end-timedelta(minutes=30), (start,end)) == day
    assert s.selected_day(end, (start,end)) == end.date()

def test_workdays_holidays_and_overrides():
    cfg = s.defaults()
    cfg["workdays"] = [0,1,2,3,4]
    p = {"shift":"Rotational"}
    saturday = date(2026,12,19)
    assert s.duty_for(p, saturday, cfg, None) == "Off"
    assert s.duty_for(p, saturday, cfg, {"duty":"Morning"}) == "Morning"
    assert s.duty_for(p, date(2026,12,16), cfg, {"duty":"Leave"}) == "Leave"
    cfg["holidays"] = ["2026-12-16"]
    assert s.duty_for(p, date(2026,12,16), cfg, None) == "Off"
    assert s.duty_for(p, date(2026,12,17), cfg, None) == "Rotational"
    assert s.duty_for(p, date(2026,12,17), None, None) == "Unconfigured"

def test_invalid_config_and_bulk_range():
    cfg=s.defaults();cfg["shifts"]["General"]["end"]="09:00"
    with pytest.raises(ValueError):s.CompanySchedule.model_validate(cfg)
    with pytest.raises(ValueError):s.BulkDuty(assignment_ids=["1"], start_date="2026-12-01",end_date="2026-12-08",duty="Night")

def test_employee_choice_does_not_override_company_holiday():
    day = date(2026,12,16)
    cfg = s.defaults()
    cfg["holidays"] = [day.isoformat()]
    assert s.duty_for({"shift":"General"},day,cfg,{"duty":"Night","source":"employee"}) == "Off"
    assert s.duty_for({"shift":"General"},day,cfg,{"duty":"Night","source":"admin"}) == "Night"
