import {expect,it} from "vitest";
import {correction} from "./offline";

it.each([["check-in","Present"],["report-absent","Absent"],["check-out/half-day","Half-day"],["check-out","Present"]])("routes %s to review on the original shift day", (name,status)=>{
  const body=correction({day:"2026-12-23",name,at:"2026-12-24T01:00:00Z",assignment:"private"});
  expect(body).toMatchObject({kind:"Correction",status,attendance_date:"2026-12-23"});
  expect(body.reason).toContain("unverified");
  expect(JSON.stringify(body)).not.toContain("private");
});
