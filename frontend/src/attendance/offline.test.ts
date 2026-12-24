// @vitest-environment happy-dom
import {expect,it} from "vitest";
import {correction} from "./offline";

it.each([["check-in","Present"],["report-absent","Absent"],["check-out/half-day","Half-day"],["check-out","Present"]])("routes %s to review on the original shift day", (name,status)=>{
  const body=correction({day:"2026-12-23",name,at:"2026-12-24T01:00:00Z",assignment:"private"});
  expect(body).toMatchObject({kind:"Correction",status,attendance_date:"2026-12-23"});
  expect(body.reason).toContain("unverified");
  expect(JSON.stringify(body)).not.toContain("private");
});

import {proximity,persist,recover,discard} from "./offline";
it("keeps drafts scoped to the assignment and clears after review",()=>{
 const x={day:"2026-12-23",name:"check-in",assignment:"one",at:new Date().toISOString()};
 expect(persist(x)).toBe(true);
 expect(recover("two")).toBeUndefined();
 expect(recover("one")).toEqual(x);
 discard("one");
 expect(recover("one")).toBeUndefined();
});
it("accounts for location uncertainty",()=>{
 const site={latitude:12,longitude:76,radius:100};
 expect(proximity(site,{...site,accuracy:10})).toContain("Inside");
 expect(proximity(site,{...site,accuracy:200})).toContain("accuracy");
 expect(proximity(site,{...site,latitude:13,accuracy:10})).toContain("Outside");
});
