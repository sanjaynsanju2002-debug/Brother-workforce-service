"""Company attendance schedules. All shift dates and times are India time."""
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field, ConfigDict, model_validator

IST = ZoneInfo("Asia/Kolkata")
Shift = Literal["General", "Morning", "Afternoon", "Night"]
Duty = Literal["General", "Morning", "Afternoon", "Night", "Off", "Leave", "Default"]
DEFAULT_TIMES = {"General": ("09:00", "18:00"), "Morning": ("06:00", "14:00"),
                 "Afternoon": ("14:00", "22:00"), "Night": ("22:00", "06:00")}

class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")

class ShiftHours(Model):
    start: str = Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    end: str = Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    @model_validator(mode="after")
    def different(self):
        if self.start == self.end:
            raise ValueError("Shift start and end must differ")
        return self

class CompanySchedule(Model):
    shifts: dict[Shift, ShiftHours]
    workdays: list[int] = Field(min_length=0, max_length=7)
    holidays: list[date] = Field(default_factory=list, max_length=366)
    first_after_minutes: int = Field(default=30, ge=0, le=180)
    second_before_minutes: int = Field(default=60, ge=1, le=180)
    allow_self_select: bool = True
    @model_validator(mode="after")
    def valid(self):
        if set(self.shifts) != set(DEFAULT_TIMES) or any(d not in range(7) for d in self.workdays):
            raise ValueError("Set all four shifts and valid working days")
        for shift in self.shifts.values():
            duration = (minutes(shift.end) - minutes(shift.start)) % 1440
            if duration <= self.first_after_minutes + self.second_before_minutes:
                raise ValueError("Both reminders must fit in each shift, in order")
        return self

def minutes(hm):
    h, m = map(int, hm.split(":"))
    return 60*h + m

def defaults():
    return CompanySchedule(shifts={n: ShiftHours(start=s, end=e) for n,(s,e) in DEFAULT_TIMES.items()},
                           workdays=list(range(7))).model_dump(mode="json")

class BulkDuty(Model):
    assignment_ids: list[str] = Field(min_length=1, max_length=200)
    start_date: date
    end_date: date
    duty: Duty
    @model_validator(mode="after")
    def valid(self):
        if not 0 <= (self.end_date - self.start_date).days <= 6:
            raise ValueError("Choose a range of at most seven days")
        return self

class SelfShift(Model):
    shift: Shift
    attendance_date: date

def duty_for(person, day, config, override):
    # Explicit manager assignments may override a normal holiday or working day.
    if override and override.get("source") != "employee" and override.get("duty") != "Default":
        return override["duty"]
    # Employee selections must not override a subsequently configured holiday.
    if config and (day.weekday() not in config["workdays"] or day.isoformat() in config["holidays"]):
        return "Off"
    if override and override.get("source") == "employee":
        return override["duty"]
    if not config:
        return "Unconfigured"
    return person.get("shift") or "General"

def shift_window(day, duty, config):
    if not config or duty not in DEFAULT_TIMES:
        return None
    hours = config["shifts"][duty]
    start = datetime.combine(day, time.fromisoformat(hours["start"]), IST)
    end = datetime.combine(day, time.fromisoformat(hours["end"]), IST)
    if end <= start:
        end += timedelta(days=1)
    return start, end

def reminder_stage(now, window, config):
    if not window:
        return None
    start, end = window
    if not start <= now < end:
        return None
    if now >= end - timedelta(minutes=config["second_before_minutes"]):
        return "second"
    if now >= start + timedelta(minutes=config["first_after_minutes"]):
        return "first"
    return None

def selected_day(now, yesterday_window):
    if yesterday_window and yesterday_window[0] <= now < yesterday_window[1]:
        return now.date() - timedelta(days=1)
    return now.date()
