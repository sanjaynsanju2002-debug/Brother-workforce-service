import {expect,it} from "vitest";
import {matchesProfile,sharedPhone,upcoming} from "./recruitmentTools";

it("searches skill and qualification without ranking or merging profiles",()=>{
  const p={id:"a",full_name:"Demo",mobile:"+91 00000 00000",education:"ITI",skills:"welding",status:"Available"};
  expect(matchesProfile(p,"Welding ITI")).toBe(true);
  expect(matchesProfile({...p,status:"Archived"},"ITI")).toBe(false);
  expect(sharedPhone([p,{...p,id:"b",mobile:"0000000000"}],p)).toBe(1);
  expect(sharedPhone([p],p)).toBe(0);
});
it("includes the seventh day across month end and skips closed cases",()=>{
  const row={stage:"Interview",follow_up_date:"2027-01-03",interview_date:"2027-01-02",joining_date:""};
  expect(upcoming([row,{...row,stage:"Joined"}],"2026-12-27").map(x=>x.label)).toEqual(["Interview"]);
});
